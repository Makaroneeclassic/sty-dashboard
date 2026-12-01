/**
 * ย้ายข้อมูลระบบหลังบ้านกลางจาก MySQL (office_2) มาที่ PostgreSQL
 *
 *   node scripts/migrate-core.mjs
 *
 * ลำดับตารางเรียงตาม foreign key — ตารางแม่ต้องมาก่อนตารางลูกเสมอ
 * ทุกคำสั่งใช้ ON CONFLICT DO NOTHING จึงรันซ้ำได้ ข้อมูลไม่ซ้ำ
 *
 * ต้องรัน `npx prisma db push` บน PostgreSQL ให้เสร็จก่อน
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { mysqlPool, pgClient, copyTable, printSummary } from './lib/pg-copy.mjs';

/** เรียงตาม foreign key — แก้ลำดับนี้เมื่อเพิ่มตารางใหม่ */
const TABLES = [
  'companies',
  'departments',
  'users',
  'employees',
  'invitations',
  'refresh_tokens',
  'company_holidays',
  'leave_types',
  'leave_balances',
  'leave_requests',
  'calendar_events',
  'documents',
  'marketing_projects',
  'videos',
  'video_performances',
  'line_groups',
  'notification_settings',
  'notification_logs',
  'expense_claims',
  'overtime_requests',
  'payroll_periods',
  'payslips',
  'payslip_lines',
  'purchase_requests',
  'purchase_request_items',
  'purchase_request_events',
  'venues',
  'venue_bookings',
  'inventory_items',
  'stock_movements',
  'business_lines',
  'business_jobs',
  'external_systems',
  'integration_sync_logs',
  'sales_documents',
  'sales_document_items',
  'document_counters',
  'ai_conversations',
  'ai_messages',
  'audit_logs',
];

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

const legacyUrl = process.env.LEGACY_MYSQL_URL;
if (!legacyUrl) {
  console.error('❌ ยังไม่ได้ตั้ง LEGACY_MYSQL_URL ใน .env');
  process.exit(1);
}

console.log('→ ย้ายข้อมูลระบบหลังบ้านกลาง MySQL → PostgreSQL\n');

const source = mysqlPool(legacyUrl);
const target = await pgClient(process.env.DATABASE_URL, ssl());

const results = [];
for (const table of TABLES) {
  const result = await copyTable({ source, target, from: table, to: table });
  results.push(result);
  const status = result.error ? '✗' : '✓';
  console.log(`${status} ${table.padEnd(28)} ${result.copied}/${result.total ?? 0}`);
}

console.log('');
printSummary(results);

// ปิดการเชื่อมต่อทั้งสองฝั่ง
await target.end();
await source.end();
