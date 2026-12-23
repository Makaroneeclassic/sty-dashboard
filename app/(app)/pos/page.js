import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { canSeeCost } from '@/lib/shop';
import { isUuid } from '@/lib/json';
import { reissueProblem, REISSUE_INCLUDE } from '@/lib/pos-reissue';
import PosTerminal from './PosTerminal';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ขายหน้าร้าน' };

export default async function PosPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const company = await prisma.company.findUnique({
    where: { id: session.companyId },
    select: { name: true, vatRegistered: true, vatRate: true, receiptChargesVat: true },
  });
  const showCost = canSeeCost(session);
  // ?replace=<id> = แก้ไขบิลที่ออกไปแล้ว (ยกเลิกแล้วออกใหม่) — ใช้ช่องทางเดียวกับเปิดบิลจากใบเสนอราคา
  const quote = sp?.replace ? await loadReplacement(session, sp.replace, showCost) : await loadQuotation(session, sp?.quotation, showCost);

  return (
    <PosTerminal
      company={{
        name: company?.name ?? '',
        vatRegistered: Boolean(company?.vatRegistered),
        vatRate: Number(company?.vatRate ?? 7),
        receiptChargesVat: company?.receiptChargesVat !== false,
      }}
      cashierName={session.name ?? session.email ?? ''}
      canCreatePartner={can(session, 'partner.manage')}
      canRefund={can(session, 'pos.refund')}
      canVoid={can(session, 'sales.void')}
      showCost={showCost}
      fromQuotation={quote.data}
      quotationNotice={quote.notice}
    />
  );
}

/**
 * ใบเสนอราคาที่จะเปิดบิล — คืน { data } เมื่อเปิดได้ หรือ { notice } บอกเหตุผลที่เปิดไม่ได้
 * (ไม่พบ · ยกเลิกแล้ว · เปิดบิลไปแล้ว) เพื่อให้หน้า POS แสดงข้อความพร้อมลิงก์ แทนการเงียบ
 */
async function loadQuotation(session, id, showCost) {
  if (!id) return { data: null, notice: null };
  if (!isUuid(id)) return { data: null, notice: { tone: 'danger', text: 'ลิงก์ใบเสนอราคาไม่ถูกต้อง' } };
  const q = await prisma.salesDocument.findFirst({
    // ใบแจ้งหนี้ที่ยังไม่ตัดสต็อกเปิดบิลได้เหมือนใบเสนอราคา (ใบเสนอราคา → ใบแจ้งหนี้ → ใบเสร็จ)
    where: { id, companyId: session.companyId, deletedAt: null, OR: [{ docType: 'quotation' }, { docType: 'invoice', stockPosted: false }] },
    include: {
      items: {
        orderBy: { sortOrder: 'asc' },
        include: { item: { select: { id: true, sku: true, name: true, unit: true, salePrice: true, unitCost: true, itemType: true, deletedAt: true } } },
      },
      convertedTo: { where: { status: { not: 'cancelled' } }, select: { id: true, docNumber: true } },
      partner: { include: { addresses: { where: { isDefault: true }, take: 1 } } },
    },
  });
  if (!q) return { data: null, notice: { tone: 'danger', text: 'ไม่พบใบเสนอราคา/ใบแจ้งหนี้นี้' } };
  const kind = q.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา';
  const link = { href: `/sales/${q.id}`, label: `ดู${kind} ${q.docNumber}` };
  if (q.status === 'cancelled') {
    return { data: null, notice: { tone: 'danger', text: `${kind} ${q.docNumber} ถูกยกเลิกแล้ว เปิดบิลไม่ได้`, link } };
  }
  if (q.convertedTo.length) {
    const bill = q.convertedTo[0];
    return {
      data: null,
      notice: {
        tone: 'warn',
        text: `${kind} ${q.docNumber} ${q.docType === 'quotation' ? 'ออกใบแจ้งหนี้หรือเปิดบิล' : 'เปิดบิล'}ไปแล้ว (${bill.docNumber}) — ไม่เปิดซ้ำเพื่อกันขายซ้ำ`,
        link: { href: `/sales/${bill.id}`, label: `ดูบิล ${bill.docNumber}` },
      },
    };
  }

  const lines = [];
  const unlinked = [];
  for (const it of q.items) {
    if (it.item && it.item.itemType === 'product' && !it.item.deletedAt) {
      lines.push({
        itemId: it.item.id,
        sku: it.item.sku,
        name: it.item.name,
        unit: it.item.unit,
        salePrice: Number(it.item.salePrice ?? 0),
        unitCost: showCost && it.item.unitCost != null ? Number(it.item.unitCost) : null,
        unitPrice: Number(it.unitPrice),
        quantity: Number(it.quantity),
        // รายละเอียดจากใบเสนอราคา/ใบแจ้งหนี้ติดมาที่บิลด้วย (แก้ต่อใน POS ได้)
        description: it.description ?? '',
        discountAmount: Number(it.discountAmount ?? 0),
      });
    } else {
      unlinked.push({ name: it.name, quantity: Number(it.quantity), unitLabel: it.unitLabel, unitPrice: Number(it.unitPrice) });
    }
  }
  const addr = q.partner?.addresses?.[0];
  return {
    notice: null,
    data: {
      id: q.id,
      docNumber: q.docNumber,
      docType: q.docType,
      paidAmount: Number(q.paidAmount ?? 0),
      discountAmount: Number(q.discountAmount ?? 0),
      lines,
      unlinked,
      partner: q.partner
        ? {
            id: q.partner.id,
            code: q.partner.code,
            name: q.partner.name,
            taxId: q.partner.taxId,
            taxBranch: q.partner.taxBranch,
            useLastPrice: q.partner.useLastPrice,
            creditDays: q.partner.creditDays,
            address: addr ? [addr.addressLine, addr.province, addr.postalCode].filter(Boolean).join(' ') : '',
          }
        : null,
      customer: {
        name: q.customerName ?? '',
        taxId: q.customerTaxId ?? '',
        branch: q.customerBranch ?? '',
        address: q.customerAddress ?? '',
      },
      // มีเลขผู้เสียภาษี = ลูกค้านิติบุคคล น่าจะต้องการใบกำกับภาษี
      suggestedBill: q.customerTaxId ? 'receipt_tax_invoice' : 'receipt',
    },
  };
}

/**
 * บิลที่จะแก้ไข (ยกเลิกแล้วออกใหม่) — รูปแบบเดียวกับใบเสนอราคาที่เปิดบิล เพื่อใช้หน้าจอเดียวกัน
 * paidAmount = เงินที่ลูกค้าจ่ายไว้ในบิลเดิม หักจากยอดบิลใหม่ให้
 */
async function loadReplacement(session, id, showCost) {
  if (!isUuid(id)) return { data: null, notice: { tone: 'danger', text: 'ลิงก์บิลไม่ถูกต้อง' } };
  const doc = await prisma.salesDocument.findFirst({
    where: { id, companyId: session.companyId },
    include: {
      ...REISSUE_INCLUDE,
      items: {
        orderBy: { sortOrder: 'asc' },
        include: { item: { select: { id: true, sku: true, name: true, unit: true, salePrice: true, unitCost: true, itemType: true, deletedAt: true } } },
      },
      partner: { include: { addresses: { where: { isDefault: true }, take: 1 } } },
    },
  });
  const problem = reissueProblem(session, doc);
  if (problem) {
    return { data: null, notice: { tone: 'warn', text: problem, ...(doc ? { link: { href: `/sales/${doc.id}`, label: `ดูบิล ${doc.docNumber}` } } : {}) } };
  }
  const lines = [];
  const unlinked = [];
  for (const it of doc.items) {
    if (it.item && it.item.itemType === 'product' && !it.item.deletedAt) {
      lines.push({
        itemId: it.item.id,
        sku: it.item.sku,
        name: it.item.name,
        unit: it.item.unit,
        salePrice: Number(it.item.salePrice ?? 0),
        unitCost: showCost && it.item.unitCost != null ? Number(it.item.unitCost) : null,
        unitPrice: Number(it.unitPrice),
        quantity: Number(it.quantity),
        // บิล POS เก็บรหัสสินค้าไว้ในรายละเอียดเมื่อไม่ได้พิมพ์อะไรเพิ่ม — ไม่ต้องดึงมาซ้ำ
        description: it.description && it.description !== it.item.sku ? it.description : '',
        discountAmount: Number(it.discountAmount ?? 0),
      });
    } else {
      unlinked.push({ name: it.name, quantity: Number(it.quantity), unitLabel: it.unitLabel, unitPrice: Number(it.unitPrice) });
    }
  }
  const addr = doc.partner?.addresses?.[0];
  return {
    notice: null,
    data: {
      replacing: true,
      id: doc.id,
      docNumber: doc.docNumber,
      docType: doc.docType,
      paidAmount: Number(doc.paidAmount ?? 0),
      discountAmount: Number(doc.discountAmount ?? 0),
      lines,
      unlinked,
      partner: doc.partner
        ? {
            id: doc.partner.id,
            code: doc.partner.code,
            name: doc.partner.name,
            taxId: doc.partner.taxId,
            taxBranch: doc.partner.taxBranch,
            useLastPrice: doc.partner.useLastPrice,
            creditDays: doc.partner.creditDays,
            address: addr ? [addr.addressLine, addr.province, addr.postalCode].filter(Boolean).join(' ') : '',
          }
        : null,
      customer: {
        name: doc.customerName ?? '',
        taxId: doc.customerTaxId ?? '',
        branch: doc.customerBranch ?? '',
        address: doc.customerAddress ?? '',
      },
      // ชนิดบิลเดิม — เปลี่ยนได้ (เช่นลูกค้าขอใบกำกับภาษีทีหลัง)
      suggestedBill: doc.docType,
    },
  };
}
