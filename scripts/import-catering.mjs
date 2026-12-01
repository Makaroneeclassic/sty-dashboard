/**
 * นำเข้าข้อมูลธุรกิจหม้อโปรดจากฐานข้อมูล `catering` เข้ามาที่ cloud db
 *
 *   node scripts/import-catering.mjs [--company RUSTY]
 *
 * ต้องตั้ง CATERING_DATABASE_URL ใน .env ก่อน (ต้องเปิดสิทธิ์ remote ให้ user
 * ที่มีสิทธิ์ SELECT บนฐานข้อมูล catering)
 *
 * ระบบเดิมใช้ snake_case ส่วนที่นี่ใช้ camelCase — การแปลงชื่อคอลัมน์ทำอัตโนมัติ
 * ยกเว้นชื่อที่ต่างกันจริง ๆ ซึ่งระบุไว้ในแผนด้านล่าง
 *
 * ลำดับตารางเรียงตาม foreign key และรันซ้ำได้
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { mysqlPool, pgClient, copyTable, resetSequence, printSummary } from './lib/pg-copy.mjs';

function ssl() {
  const caPath = process.env.DATABASE_CA_CERT;
  if (caPath) {
    try {
      return { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
    } catch {
      /* ตกไปใช้แบบไม่ตรวจใบรับรอง */
    }
  }
  return { rejectUnauthorized: false };
}

/** snake_case -> camelCase สำหรับคอลัมน์ส่วนใหญ่ที่ชื่อตรงกันแค่รูปแบบต่าง */
function autoRename(columns) {
  const map = {};
  for (const col of columns) {
    map[col] = col.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  }
  return map;
}

const companyCode = process.argv.includes('--company')
  ? process.argv[process.argv.indexOf('--company') + 1]
  : 'RUSTY';

const cateringUrl = process.env.CATERING_DATABASE_URL;
if (!cateringUrl) {
  console.error(
    '❌ ยังไม่ได้ตั้ง CATERING_DATABASE_URL ใน .env\n' +
      '\n' +
      '   ฐานข้อมูล catering อยู่ที่ localhost ของเซิร์ฟเวอร์หม้อโปรด ต้องเปิดให้อ่านจากเครื่องนี้ก่อน:\n' +
      "     CREATE USER 'catering_ro'@'%' IDENTIFIED BY '…';\n" +
      "     GRANT SELECT ON catering.* TO 'catering_ro'@'%';\n" +
      '   แล้วเปิดพอร์ต 3306 ให้เฉพาะ IP ของเครื่องนี้'
  );
  process.exit(1);
}

console.log(`→ นำเข้าข้อมูลหม้อโปรดเข้าบริษัท ${companyCode}\n`);

const source = mysqlPool(cateringUrl);
const target = await pgClient(process.env.DATABASE_URL, ssl());

const { rows } = await target.query('SELECT id, name FROM companies WHERE code = $1', [companyCode]);
if (rows.length === 0) {
  console.error(`❌ ไม่พบบริษัทรหัส ${companyCode} — รัน npm run db:seed ก่อน`);
  await target.end();
  await source.end();
  process.exit(1);
}
const companyId = rows[0].id;
console.log(`  บริษัทปลายทาง: ${rows[0].name}\n`);

const withCompany = (row) => ({ ...row, companyId });

/**
 * ล็อตไหนเป็นวัตถุดิบตัวไหน
 *
 * ตาราง stock_movements ของระบบเดิมอ้างถึงล็อตอย่างเดียว ไม่ได้เก็บว่าล็อตนั้นเป็น
 * วัตถุดิบอะไร ส่วนตารางปลายทางบังคับให้มี materialId เพราะการตัดสต๊อกแบบ FEFO
 * ต้องรู้ว่ากำลังตัดของอะไรโดยไม่ต้อง join ทุกครั้ง — ข้อมูลมีอยู่แล้วห่างไปหนึ่งขั้น
 * จึงเติมให้ตอนย้าย แทนที่จะยอมให้คอลัมน์ว่างแล้วโค้ดที่ใช้ต้องเผื่อ null ตลอดไป
 */
const [lotRows] = await source.query('SELECT id, material_id FROM inventory_lots');
const materialOfLot = new Map(lotRows.map((r) => [String(r.id), r.material_id]));
console.log(`  อ่านล็อตวัตถุดิบไว้เทียบ ${materialOfLot.size} ล็อต\n`);

const withMaterialFromLot = (row) => {
  const materialId = materialOfLot.get(String(row.lot_id));
  // ล็อตที่หาไม่เจอแปลว่าข้อมูลต้นทางไม่สมบูรณ์ — ข้ามแถวนั้นแล้วรายงานเป็น "ข้าม"
  // ดีกว่าใส่ค่ามั่วซึ่งจะทำให้ยอดวัตถุดิบผิดโดยไม่มีใครรู้
  if (materialId == null) return null;
  return { ...row, companyId, materialId };
};

/**
 * แผนการย้าย เรียงตาม foreign key
 * `rename` เพิ่มเฉพาะคอลัมน์ที่ชื่อไม่ได้ต่างกันแค่ snake/camel
 * `skip` คือคอลัมน์ที่ปลายทางไม่มี (เช่น FK ไปยังตาราง users ของระบบเดิม)
 */
const PLAN = [
  {
    from: 'customers',
    to: 'ctr_customers',
    columns: ['customer_code', 'customer_type', 'full_name', 'display_name', 'image_url', 'phone_alt', 'line_id', 'tax_id', 'is_vat_registered', 'total_orders', 'lifetime_value', 'last_order_at', 'created_at', 'updated_at', 'deleted_at'],
    transform: withCompany,
  },
  {
    from: 'customer_addresses',
    to: 'ctr_customer_addresses',
    columns: ['customer_id', 'address_type', 'recipient_name', 'recipient_phone', 'address_line1', 'address_line2', 'postal_code', 'delivery_notes', 'is_default', 'created_at', 'updated_at', 'deleted_at'],
  },
  {
    from: 'suppliers',
    to: 'ctr_suppliers',
    columns: ['supplier_code', 'contact_person', 'line_id', 'tax_id', 'payment_terms_days', 'is_active', 'total_purchases', 'on_time_rate', 'defect_rate', 'created_at', 'updated_at', 'deleted_at'],
    transform: withCompany,
  },
  {
    from: 'material_categories',
    to: 'ctr_material_categories',
    columns: ['parent_id', 'sort_order', 'is_active', 'created_at', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'materials',
    to: 'ctr_materials',
    columns: ['category_id', 'base_unit', 'reorder_point', 'reorder_quantity', 'expiry_alert_days', 'default_shelf_life_days', 'is_perishable', 'last_purchase_price', 'avg_cost', 'total_stock', 'total_stock_value', 'image_url', 'is_active', 'created_at', 'updated_at', 'deleted_at'],
    transform: withCompany,
  },
  {
    from: 'inventory_lots',
    to: 'ctr_inventory_lots',
    columns: ['lot_number', 'external_lot_number', 'material_id', 'supplier_id', 'received_date', 'expiry_date', 'manufacture_date', 'initial_quantity', 'remaining_quantity', 'reserved_quantity', 'unit_cost', 'total_cost', 'purchase_order_ref', 'invoice_ref', 'created_at', 'updated_at', 'deleted_at'],
    skip: ['received_by'],
    transform: withCompany,
  },
  {
    from: 'stock_movements',
    to: 'ctr_stock_movements',
    columns: ['lot_id', 'movement_type', 'unit_cost_snapshot', 'reference_type', 'reference_id', 'created_at'],
    skip: ['performed_by'],
    // materialId ไม่มีในต้นทาง — เติมจากล็อต (ดู withMaterialFromLot)
    transform: withMaterialFromLot,
  },
  {
    from: 'menu_categories',
    to: 'ctr_menu_categories',
    columns: ['sort_order', 'is_active', 'created_at', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'menus',
    to: 'ctr_menus',
    columns: ['menu_code', 'category_id', 'image_url', 'unit_price', 'unit_label', 'prep_time_minutes', 'cook_time_minutes', 'serving_size', 'estimated_cost', 'estimated_margin', 'is_active', 'created_at', 'updated_at', 'deleted_at'],
    transform: withCompany,
  },
  {
    from: 'recipes',
    to: 'ctr_recipes',
    columns: ['menu_id', 'yield_quantity', 'preparation_notes', 'cooking_instructions', 'total_cost', 'cost_per_unit', 'effective_from', 'effective_until', 'is_active', 'created_at', 'updated_at'],
    skip: ['created_by'],
    transform: withCompany,
  },
  {
    from: 'recipe_ingredients',
    to: 'ctr_recipe_ingredients',
    columns: ['recipe_id', 'material_id', 'is_optional', 'sort_order'],
  },
  {
    from: 'order_statuses',
    to: 'ctr_order_statuses',
    columns: ['name_th', 'name_en', 'color_hex', 'sort_order', 'is_terminal', 'is_cancellable'],
    transform: withCompany,
  },
  {
    from: 'order_status_transitions',
    to: 'ctr_order_status_transitions',
    columns: ['from_status_id', 'to_status_id', 'requires_note', 'required_role_codes'],
    transform: withCompany,
  },
  {
    from: 'quotations',
    to: 'ctr_quotations',
    columns: ['quotation_number', 'customer_id', 'delivery_address_id', 'current_version', 'event_date', 'event_description', 'discount_amount', 'vat_rate', 'vat_amount', 'total_amount', 'required_deposit', 'deposit_percent', 'valid_until', 'sent_at', 'approved_at', 'rejected_at', 'rejection_reason', 'converted_order_id', 'converted_at', 'conversion_idempotency_key', 'internal_notes', 'created_at', 'updated_at', 'deleted_at'],
    skip: ['created_by', 'current_status_id'],
    // สถานะเดิมเป็น FK ไปยังตาราง lookup — แปลงเป็นรหัสข้อความบนแถวเลย
    transform: (row) => ({ ...withCompany(row), status: 'draft' }),
  },
  {
    from: 'quotation_versions',
    to: 'ctr_quotation_versions',
    columns: ['quotation_id', 'event_date', 'event_description', 'discount_amount', 'vat_rate', 'vat_amount', 'total_amount', 'required_deposit', 'valid_until', 'change_reason', 'created_at'],
    skip: ['created_by', 'status_id'],
    transform: (row) => ({ ...row, status: 'draft' }),
  },
  {
    from: 'quotation_items',
    to: 'ctr_quotation_items',
    columns: ['quotation_version_id', 'menu_id', 'item_name', 'unit_label', 'unit_price', 'discount_amount', 'line_total', 'sort_order'],
  },
  {
    from: 'orders',
    to: 'ctr_orders',
    columns: ['order_number', 'customer_id', 'source_quotation_id', 'current_status_id', 'status_changed_at', 'event_date', 'required_by_time', 'event_description', 'discount_amount', 'vat_rate', 'vat_amount', 'total_amount', 'deposit_amount', 'paid_amount', 'outstanding_amount', 'estimated_material_cost', 'actual_material_cost', 'estimated_profit', 'cancelled_at', 'cancellation_reason', 'internal_notes', 'created_at', 'updated_at', 'deleted_at'],
    skip: ['created_by', 'cancelled_by'],
    transform: withCompany,
  },
  {
    from: 'order_items',
    to: 'ctr_order_items',
    columns: ['order_id', 'menu_id', 'recipe_id', 'item_name', 'unit_label', 'unit_price', 'discount_amount', 'line_total', 'prep_completed_at', 'cook_completed_at', 'qc_passed_at', 'sort_order'],
  },
  {
    from: 'order_status_history',
    to: 'ctr_order_status_history',
    columns: ['order_id', 'from_status_id', 'to_status_id', 'metadata', 'created_at'],
    skip: ['changed_by'],
  },
  {
    from: 'order_materials_usage',
    to: 'ctr_order_materials_usage',
    columns: ['order_id', 'order_item_id', 'lot_id', 'material_id', 'quantity_used', 'unit_cost_at_use', 'total_cost', 'used_at'],
    skip: ['used_by'],
  },
  {
    from: 'waste_logs',
    to: 'ctr_waste_logs',
    columns: ['lot_id', 'material_id', 'waste_type', 'unit_cost_snapshot', 'total_cost', 'order_id', 'occurred_at', 'created_at'],
    skip: ['reported_by'],
    transform: withCompany,
  },
  {
    from: 'production_batches',
    to: 'ctr_production_batches',
    columns: ['batch_code', 'scheduled_date', 'scheduled_time', 'started_at', 'completed_at', 'created_at', 'updated_at'],
    skip: ['kitchen_lead_id', 'created_by'],
    transform: withCompany,
  },
  {
    from: 'production_batch_orders',
    to: 'ctr_production_batch_orders',
    columns: ['batch_id', 'order_id', 'added_at'],
  },
  {
    from: 'payments',
    to: 'ctr_payments',
    columns: ['payment_number', 'order_id', 'payment_type', 'payment_method', 'reference_number', 'bank_name', 'account_last4', 'slip_url', 'paid_at', 'verified_at', 'rejection_reason', 'refunded_payment_id', 'created_at', 'deleted_at'],
    skip: ['verified_by', 'created_by', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'drivers',
    to: 'ctr_drivers',
    columns: ['driver_code', 'full_name', 'license_number', 'license_expiry', 'is_active', 'created_at', 'deleted_at'],
    skip: ['user_id', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'vehicles',
    to: 'ctr_vehicles',
    columns: ['vehicle_code', 'plate_number', 'vehicle_type', 'capacity_kg', 'is_refrigerated', 'is_active', 'created_at', 'deleted_at'],
    skip: ['updated_at'],
    transform: withCompany,
  },
  {
    from: 'deliveries',
    to: 'ctr_deliveries',
    columns: ['delivery_number', 'order_id', 'customer_address_id', 'recipient_name', 'recipient_phone', 'delivery_address', 'delivery_date', 'time_window_start', 'time_window_end', 'estimated_arrival', 'driver_id', 'vehicle_id', 'route_sequence', 'picked_up_at', 'delivered_at', 'failed_at', 'failure_reason', 'photo_food_url', 'photo_delivery_url', 'recipient_signature_url', 'total_items', 'delivery_fee', 'created_at', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'customer_feedback',
    to: 'ctr_customer_feedback',
    columns: ['order_id', 'customer_id', 'food_rating', 'delivery_rating', 'service_rating', 'overall_rating', 'would_reorder', 'is_published', 'responded_at', 'created_at'],
    skip: ['collected_by', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'recurring_order_templates',
    to: 'ctr_recurring_order_templates',
    columns: ['template_code', 'customer_id', 'template_name', 'recurrence_type', 'recurrence_config', 'next_run_date', 'last_run_date', 'items_template', 'default_event_time', 'delivery_address_id', 'auto_create_days_ahead', 'is_active', 'created_at', 'deleted_at'],
    skip: ['created_by', 'updated_at'],
    transform: withCompany,
  },
  {
    from: 'settings',
    to: 'ctr_settings',
    columns: ['setting_key', 'setting_value', 'value_type', 'is_public', 'updated_at'],
    skip: ['updated_by'],
    transform: withCompany,
  },
];

const results = [];
for (const step of PLAN) {
  const result = await copyTable({
    source,
    target,
    from: step.from,
    to: step.to,
    rename: autoRename(step.columns ?? []),
    skipColumns: step.skip ?? [],
    transform: step.transform,
  });
  results.push(result);
  console.log(`${result.error ? '✗' : '✓'} ${step.to.padEnd(32)} ${result.copied}/${result.total ?? 0}`);
}

console.log('\n→ ขยับ sequence ให้ต่อจาก id ที่นำเข้ามา');
for (const step of PLAN) {
  if (step.to === 'ctr_production_batch_orders' || step.to === 'ctr_settings') continue; // ไม่มีคอลัมน์ id
  const moved = await resetSequence(target, step.to);
  if (moved) console.log(`  ✓ ${step.to}`);
}

console.log('');
printSummary(results);

await target.end();
await source.end();
