/**
 * เครื่องมือค้นข้อมูลของผู้ช่วย AI (tool calling แบบ OpenAI)
 *
 * แทนที่จะยัดข้อมูลทั้งระบบลงใน system prompt (lib/ai/context.js ทำได้แค่สรุปตายตัว)
 * โมเดลขอเรียกเครื่องมือเหล่านี้เองเมื่อคำถามต้องใช้ข้อมูลจริง เช่น
 * "ใบเสนอราคาที่ออกไปเดือน ก.ค." → search_sales_documents(quotation, 2026-07-01..31)
 *
 * กฎที่ห้ามหลุด:
 *   1. **อ่านอย่างเดียว** — ไม่มีเครื่องมือไหนเขียนฐานข้อมูล
 *   2. **สิทธิ์เดียวกับ REST API** — เครื่องมือโผล่ให้โมเดลเห็นเฉพาะเมื่อผู้ใช้มีสิทธิ์
 *      และทุก query ผ่าน viewScope() ตัวเดียวกับหน้าจอ แชตจึงไม่ใช่ทางลัดข้ามสิทธิ์
 *   3. **ไม่มีข้อมูลอ่อนไหว** — ไม่แตะเงินเดือน เลขบัตร บัญชีธนาคาร (PDPA §9)
 *      ต้นทุนสินค้าโชว์เฉพาะผู้มีสิทธิ์ product.cost.view
 *   4. **ผลลัพธ์สั้น** — จำกัดจำนวนแถว แต่ยอดรวมคิดจากทุกแถวที่ตรงเงื่อนไข
 *      โมเดลจึงตอบ "ทั้งเดือนมีกี่ใบ รวมเท่าไร" ได้ถูกแม้จะเห็นรายการไม่ครบ
 */

import { prisma } from '@/lib/db';
import { can } from '@/lib/rbac';
import { viewScope } from '@/lib/company-filter';

const BILLING_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note'];
/** เอกสารที่นับเป็นยอดขายจริง — ไม่รวมใบแจ้งหนี้ (จะมีใบเสร็จตามมา นับซ้ำ) และใบเสนอราคา */
const REVENUE_TYPES = ['receipt', 'tax_invoice', 'receipt_tax_invoice'];
const NOT_REVENUE_STATUS = ['draft', 'cancelled'];

const DOC_TYPE_TH = {
  quotation: 'ใบเสนอราคา',
  invoice: 'ใบแจ้งหนี้',
  receipt: 'ใบเสร็จรับเงิน',
  tax_invoice: 'ใบกำกับภาษี',
  receipt_tax_invoice: 'ใบเสร็จ/ใบกำกับภาษี',
  credit_note: 'ใบลดหนี้',
};
const STATUSES = ['draft', 'sent', 'accepted', 'rejected', 'expired', 'converted', 'paid', 'partial', 'cancelled'];

const num = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const clampLimit = (v, def, max) => Math.min(Math.max(Math.floor(Number(v) || def), 1), max);

/**
 * วันที่จากโมเดล → Date (UTC เที่ยงคืน ตรงกับคอลัมน์ @db.Date)
 * โมเดลบางทีส่งปี พ.ศ. มาแม้จะสั่งให้ใช้ ค.ศ. — ปีเกิน 2400 ลบ 543 ให้
 */
function parseDay(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw ?? '').trim());
  if (!m) return null;
  let year = Number(m[1]);
  if (year > 2400) year -= 543;
  const d = new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

function dateRange(field, from, to) {
  const gte = parseDay(from);
  const lte = parseDay(to);
  if (!gte && !lte) return {};
  return { [field]: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } };
}

function docTypeWhere(docType) {
  if (!docType || docType === 'any') return {};
  if (docType === 'billing') return { docType: { in: BILLING_TYPES } };
  if (DOC_TYPE_TH[docType]) return { docType };
  return {};
}

// ---------- เครื่องมือ --------------------------------------------------------

const TOOLS = [
  {
    name: 'search_sales_documents',
    permission: 'sales.view',
    label: 'ค้นเอกสารขาย',
    description:
      'ค้นเอกสารขาย (ใบเสนอราคา ใบแจ้งหนี้ ใบเสร็จ ใบกำกับภาษี ใบลดหนี้) ตามชนิด สถานะ ช่วงวันที่ออกเอกสาร ' +
      'ชื่อลูกค้า หรือเลขที่ — คืนจำนวนทั้งหมด ยอดรวม แยกตามสถานะ และรายการล่าสุดตามที่ขอ',
    parameters: {
      type: 'object',
      properties: {
        doc_type: {
          type: 'string',
          enum: ['quotation', 'invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note', 'billing', 'any'],
          description: 'billing = ทุกชนิดยกเว้นใบเสนอราคา',
        },
        status: { type: 'string', enum: STATUSES },
        date_from: { type: 'string', description: 'วันที่ออกเอกสารเริ่มต้น YYYY-MM-DD (ปี ค.ศ.)' },
        date_to: { type: 'string', description: 'วันที่ออกเอกสารสิ้นสุด YYYY-MM-DD (ปี ค.ศ.) รวมวันนั้น' },
        customer: { type: 'string', description: 'ส่วนหนึ่งของชื่อลูกค้า' },
        doc_number: { type: 'string', description: 'ส่วนหนึ่งของเลขที่เอกสาร เช่น QT-2569' },
        limit: { type: 'integer', description: 'จำนวนรายการที่ต้องการเห็น (ค่าตั้งต้น 20 สูงสุด 50)' },
      },
    },
    async run(session, a) {
      const where = {
        ...(await viewScope(session, 'sales.view')),
        deletedAt: null,
        ...docTypeWhere(a.doc_type),
        ...(STATUSES.includes(a.status) ? { status: a.status } : {}),
        ...dateRange('issueDate', a.date_from, a.date_to),
        ...(a.customer ? { customerName: { contains: String(a.customer), mode: 'insensitive' } } : {}),
        ...(a.doc_number ? { docNumber: { contains: String(a.doc_number), mode: 'insensitive' } } : {}),
      };
      const limit = clampLimit(a.limit, 20, 50);

      const [rows, groups] = await Promise.all([
        prisma.salesDocument.findMany({
          where,
          select: {
            docNumber: true,
            docType: true,
            status: true,
            issueDate: true,
            validUntil: true,
            dueDate: true,
            customerName: true,
            grandTotal: true,
            paidAmount: true,
            company: { select: { code: true } },
            createdBy: { select: { fullName: true } },
          },
          orderBy: [{ issueDate: 'desc' }, { docNumber: 'desc' }],
          take: limit,
        }),
        prisma.salesDocument.groupBy({
          by: ['status'],
          where,
          _count: { _all: true },
          _sum: { grandTotal: true, paidAmount: true },
        }),
      ]);

      const matched = groups.reduce((s, g) => s + g._count._all, 0);
      return {
        matched,
        total_grand_total: num(groups.reduce((s, g) => s + Number(g._sum.grandTotal ?? 0), 0)),
        total_paid: num(groups.reduce((s, g) => s + Number(g._sum.paidAmount ?? 0), 0)),
        by_status: Object.fromEntries(
          groups.map((g) => [g.status, { count: g._count._all, total: num(g._sum.grandTotal) }])
        ),
        showing: rows.length,
        documents: rows.map((r) => ({
          doc_number: r.docNumber,
          type: DOC_TYPE_TH[r.docType] ?? r.docType,
          status: r.status,
          issue_date: day(r.issueDate),
          ...(r.validUntil ? { valid_until: day(r.validUntil) } : {}),
          ...(r.dueDate ? { due_date: day(r.dueDate) } : {}),
          customer: r.customerName,
          grand_total: num(r.grandTotal),
          paid: num(r.paidAmount),
          company: r.company?.code,
          created_by: r.createdBy?.fullName,
        })),
      };
    },
  },

  {
    name: 'get_sales_document',
    permission: 'sales.view',
    label: 'เปิดเอกสารขาย',
    description: 'ดูรายละเอียดเอกสารขายหนึ่งใบจากเลขที่ — รายการสินค้า ยอดเงิน VAT ลูกค้า สถานะ และเอกสารที่แปลงต่อกัน',
    parameters: {
      type: 'object',
      properties: { doc_number: { type: 'string', description: 'เลขที่เอกสารเต็ม เช่น QT-2569-0012' } },
      required: ['doc_number'],
    },
    async run(session, a) {
      const doc = await prisma.salesDocument.findFirst({
        where: {
          ...(await viewScope(session, 'sales.view')),
          deletedAt: null,
          docNumber: { equals: String(a.doc_number ?? '').trim(), mode: 'insensitive' },
        },
        include: {
          company: { select: { code: true, name: true } },
          createdBy: { select: { fullName: true } },
          items: { orderBy: { sortOrder: 'asc' } },
          convertedFrom: { select: { docNumber: true } },
          convertedTo: { select: { docNumber: true, docType: true, status: true } },
        },
      });
      if (!doc) return { error: `ไม่พบเอกสารเลขที่ ${a.doc_number} (หรือไม่มีสิทธิ์ดู)` };

      return {
        doc_number: doc.docNumber,
        type: DOC_TYPE_TH[doc.docType] ?? doc.docType,
        status: doc.status,
        company: doc.company?.name,
        issue_date: day(doc.issueDate),
        valid_until: day(doc.validUntil),
        due_date: day(doc.dueDate),
        customer: {
          name: doc.customerName,
          tax_id: doc.customerTaxId,
          phone: doc.customerPhone,
          contact: doc.contactPerson,
        },
        items: doc.items.map((i) => ({
          name: i.name,
          quantity: num(i.quantity),
          unit: i.unitLabel,
          unit_price: num(i.unitPrice),
          discount: num(i.discountAmount) || undefined,
          line_total: num(i.lineTotal),
        })),
        subtotal: num(doc.subtotal),
        discount: num(doc.discountAmount),
        vat_mode: doc.vatMode,
        vat: num(doc.vatAmount),
        grand_total: num(doc.grandTotal),
        withholding: num(doc.withholdingAmount),
        deposit: num(doc.depositAmount),
        paid: num(doc.paidAmount),
        payment_method: doc.paymentMethod,
        notes: doc.notes,
        internal_notes: doc.internalNotes,
        accepted_at: day(doc.acceptedAt),
        rejected_reason: doc.rejectReason,
        converted_from: doc.convertedFrom?.docNumber ?? null,
        converted_to: doc.convertedTo.map((c) => `${c.docNumber} (${DOC_TYPE_TH[c.docType]} · ${c.status})`),
        created_by: doc.createdBy?.fullName,
      };
    },
  },

  {
    name: 'sales_summary',
    permission: 'sales.view',
    label: 'สรุปยอดขาย',
    description:
      'สรุปยอดขายจริงในช่วงวันที่ แยกตามวัน เดือน ลูกค้า หรือสินค้า — นับจากใบเสร็จ/ใบกำกับภาษีที่ไม่ใช่ร่างหรือยกเลิก ' +
      'หักใบลดหนี้ (ไม่รวมใบเสนอราคาและใบแจ้งหนี้ เพราะจะนับซ้ำกับใบเสร็จ)',
    parameters: {
      type: 'object',
      properties: {
        date_from: { type: 'string', description: 'YYYY-MM-DD (ปี ค.ศ.)' },
        date_to: { type: 'string', description: 'YYYY-MM-DD (ปี ค.ศ.) รวมวันนั้น' },
        group_by: { type: 'string', enum: ['day', 'month', 'customer', 'product'] },
        top: { type: 'integer', description: 'จำนวนกลุ่มสูงสุดที่คืน (ค่าตั้งต้น 31 สูงสุด 60)' },
      },
      required: ['date_from', 'date_to', 'group_by'],
    },
    async run(session, a) {
      const range = dateRange('issueDate', a.date_from, a.date_to);
      if (!range.issueDate) return { error: 'ต้องระบุ date_from และ date_to เป็น YYYY-MM-DD' };
      const top = clampLimit(a.top, 31, 60);
      const base = {
        ...(await viewScope(session, 'sales.view')),
        deletedAt: null,
        status: { notIn: NOT_REVENUE_STATUS },
        ...range,
      };
      const showCost = can(session, 'product.cost.view');

      if (a.group_by === 'product') {
        const items = await prisma.salesDocumentItem.findMany({
          where: { document: { ...base, docType: { in: [...REVENUE_TYPES, 'credit_note'] } } },
          select: {
            name: true,
            itemId: true,
            quantity: true,
            lineTotal: true,
            unitCostAtSale: true,
            document: { select: { docType: true } },
          },
          take: 50_000,
        });
        const map = new Map();
        for (const i of items) {
          const sign = i.document.docType === 'credit_note' ? -1 : 1;
          const key = i.itemId ?? i.name;
          const g = map.get(key) ?? { product: i.name, quantity: 0, revenue: 0, cost: 0, costKnown: true };
          g.quantity += sign * Number(i.quantity);
          g.revenue += sign * Number(i.lineTotal);
          if (i.unitCostAtSale == null) g.costKnown = false;
          else g.cost += sign * Number(i.unitCostAtSale) * Number(i.quantity);
          map.set(key, g);
        }
        const groups = [...map.values()].sort((x, y) => y.revenue - x.revenue);
        return {
          products: groups.length,
          total_revenue: num(groups.reduce((s, g) => s + g.revenue, 0)),
          top: groups.slice(0, top).map((g) => ({
            product: g.product,
            quantity: num(g.quantity),
            revenue: num(g.revenue),
            ...(showCost && g.costKnown ? { gross_profit: num(g.revenue - g.cost) } : {}),
          })),
          note: 'ยอดตามบรรทัดสินค้า (ก่อนส่วนลดท้ายบิล)',
        };
      }

      const docs = await prisma.salesDocument.findMany({
        where: { ...base, docType: { in: [...REVENUE_TYPES, 'credit_note'] } },
        select: { docType: true, issueDate: true, customerName: true, grandTotal: true },
        take: 50_000,
      });
      const keyOf = {
        day: (d) => day(d.issueDate),
        month: (d) => day(d.issueDate).slice(0, 7),
        customer: (d) => d.customerName || '(ไม่ระบุชื่อ)',
      }[a.group_by];
      if (!keyOf) return { error: 'group_by ต้องเป็น day, month, customer หรือ product' };

      const map = new Map();
      let total = 0;
      let bills = 0;
      for (const d of docs) {
        const sign = d.docType === 'credit_note' ? -1 : 1;
        const k = keyOf(d);
        const g = map.get(k) ?? { key: k, bills: 0, total: 0 };
        if (sign > 0) {
          g.bills += 1;
          bills += 1;
        }
        g.total += sign * Number(d.grandTotal);
        total += sign * Number(d.grandTotal);
        map.set(k, g);
      }
      let groups = [...map.values()];
      groups =
        a.group_by === 'customer'
          ? groups.sort((x, y) => y.total - x.total)
          : groups.sort((x, y) => x.key.localeCompare(y.key));
      return {
        bills,
        total: num(total),
        groups: groups.length,
        rows: groups.slice(0, top).map((g) => ({ [a.group_by]: g.key, bills: g.bills, total: num(g.total) })),
      };
    },
  },

  {
    name: 'search_products',
    permission: 'product.view',
    label: 'ค้นสินค้า',
    description:
      'ค้นสินค้า/ของในคลังจากชื่อ รหัส หรือบาร์โค้ด — คืนยอดคงเหลือ จุดสั่งซื้อ ราคาขาย ผู้จำหน่าย ' +
      'ใช้ low_stock=true เพื่อดูของที่เหลือถึงหรือต่ำกว่าจุดสั่งซื้อ',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'ชื่อ รหัสสินค้า หรือบาร์โค้ด (เว้นว่างได้ถ้าใช้ low_stock)' },
        low_stock: { type: 'boolean' },
        limit: { type: 'integer', description: 'ค่าตั้งต้น 20 สูงสุด 50' },
      },
    },
    async run(session, a) {
      const q = String(a.query ?? '').trim();
      const limit = clampLimit(a.limit, 20, 50);
      const where = {
        ...(await viewScope(session, 'product.view')),
        deletedAt: null,
        isActive: true,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { shortName: { contains: q, mode: 'insensitive' } },
                { sku: { contains: q, mode: 'insensitive' } },
                { barcodes: { some: { barcode: q } } },
              ],
            }
          : {}),
      };
      if (!q && !a.low_stock) return { error: 'ระบุ query หรือ low_stock=true' };

      // จุดสั่งซื้อเทียบกับคอลัมน์อีกตัว — Prisma กรองข้ามคอลัมน์ไม่ได้ จึงดึงมากรองเอง
      const rows = await prisma.inventoryItem.findMany({
        where: a.low_stock ? { ...where, tracksStock: true, reorderPoint: { gt: 0 } } : where,
        select: {
          sku: true,
          name: true,
          unit: true,
          itemType: true,
          quantity: true,
          reorderPoint: true,
          salePrice: true,
          unitCost: true,
          supplierName: true,
          location: true,
          tracksStock: true,
          group: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
        take: a.low_stock ? 5_000 : limit,
      });
      const picked = a.low_stock
        ? rows.filter((r) => Number(r.quantity) <= Number(r.reorderPoint)).slice(0, limit)
        : rows;
      const showCost = can(session, 'product.cost.view');

      return {
        showing: picked.length,
        ...(a.low_stock ? { low_stock_total: rows.filter((r) => Number(r.quantity) <= Number(r.reorderPoint)).length } : {}),
        products: picked.map((r) => ({
          sku: r.sku,
          name: r.name,
          group: r.group?.name ?? null,
          on_hand: r.tracksStock ? num(r.quantity) : 'ไม่ตัดสต็อก',
          unit: r.unit,
          reorder_point: num(r.reorderPoint) || undefined,
          sale_price: num(r.salePrice),
          ...(showCost ? { unit_cost: num(r.unitCost) } : {}),
          supplier: r.supplierName,
          location: r.location,
        })),
      };
    },
  },

  {
    name: 'search_partners',
    permission: 'partner.view',
    label: 'ค้นลูกค้า/ผู้จำหน่าย',
    description: 'ค้นลูกค้าหรือผู้จำหน่ายจากชื่อ รหัส เบอร์โทร หรือเลขผู้เสียภาษี — คืนข้อมูลติดต่อและเครดิต',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        type: { type: 'string', enum: ['customer', 'supplier', 'any'] },
        limit: { type: 'integer', description: 'ค่าตั้งต้น 10 สูงสุด 30' },
      },
      required: ['query'],
    },
    async run(session, a) {
      const q = String(a.query ?? '').trim();
      if (!q) return { error: 'ระบุคำค้น' };
      const typeWhere =
        a.type === 'customer' ? { type: { in: ['customer', 'both'] } } : a.type === 'supplier' ? { type: { in: ['supplier', 'both'] } } : {};
      const rows = await prisma.partner.findMany({
        where: {
          ...(await viewScope(session, 'partner.view')),
          isActive: true,
          ...typeWhere,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { code: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q } },
            { mobile: { contains: q } },
            { taxId: { contains: q } },
          ],
        },
        select: {
          code: true,
          name: true,
          type: true,
          phone: true,
          mobile: true,
          email: true,
          taxId: true,
          creditDays: true,
          note: true,
        },
        orderBy: { name: 'asc' },
        take: clampLimit(a.limit, 10, 30),
      });
      return { showing: rows.length, partners: rows };
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/**
 * ชุดเครื่องมือของผู้ใช้คนหนึ่ง — เฉพาะตัวที่มีสิทธิ์ใช้
 * คืน null ถ้าไม่มีสักตัว (เช่น ผู้ตรวจบัญชีที่ไม่มี ai.use อยู่แล้ว หรือพนักงานที่ไม่มีสิทธิ์อะไรเลย)
 *
 * @returns {null | {definitions: object[], guidance: string, labelOf: (name:string)=>string,
 *   run: (name:string, args:object)=>Promise<object>}}
 */
export function chatTools(session) {
  const allowed = TOOLS.filter((t) => can(session, t.permission));
  if (allowed.length === 0) return null;

  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

  return {
    definitions: allowed.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    })),

    guidance: [
      '## เครื่องมือค้นข้อมูลในระบบ',
      `คุณเรียกเครื่องมือค้นข้อมูลจริงจากระบบได้: ${allowed.map((t) => t.name).join(', ')}`,
      '- คำถามเกี่ยวกับเอกสารขาย ยอดขาย สินค้า สต็อก ลูกค้า หรือผู้จำหน่าย **ให้เรียกเครื่องมือก่อนเสมอ**',
      '  ห้ามตอบว่า "ไม่มีข้อมูล" ถ้ายังไม่ได้ลองค้น — ค้นแล้วไม่เจอจึงค่อยบอกว่าไม่พบ',
      `- วันนี้คือ ${today} (ค.ศ.) · วันที่ที่ส่งให้เครื่องมือต้องเป็น YYYY-MM-DD ปี ค.ศ. ผู้ใช้พูดปี พ.ศ. ให้ลบ 543`,
      '  ไม่ระบุปี = ปีปัจจุบัน (ถ้าเดือนนั้นยังมาไม่ถึงให้ใช้ปีก่อน) เช่น "เดือน ก.ค." = 1–31 ก.ค. ของปีนั้น',
      '- เรียกหลายครั้งต่อกันได้ เช่น ค้นรายการก่อนแล้วค่อยเปิดดูทีละใบ',
      '- ตอบด้วยตัวเลขจากผลค้นตรง ๆ ถ้าผลถูกตัด (showing น้อยกว่า matched) ให้บอกจำนวนทั้งหมดและบอกว่าแสดงบางส่วน',
      '- ตอบเป็นภาษาไทย วันที่ในคำตอบใช้ พ.ศ. ใช้ตารางเมื่อมีหลายรายการ',
    ].join('\n'),

    labelOf: (name) => BY_NAME.get(name)?.label ?? name,

    async run(name, args) {
      const tool = BY_NAME.get(name);
      // ตรวจสิทธิ์ซ้ำตอนเรียกจริง — ชื่อเครื่องมือมาจากโมเดล ไม่ใช่จากรายการที่เราให้
      if (!tool || !allowed.includes(tool)) return { error: `ไม่มีเครื่องมือ ${name}` };
      try {
        return await tool.run(session, args && typeof args === 'object' ? args : {});
      } catch (err) {
        console.error('[ai/tools]', name, err?.message);
        return { error: 'ค้นข้อมูลไม่สำเร็จ' };
      }
    },
  };
}
