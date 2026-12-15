/**
 * ไทม์ไลน์ของเอกสารขาย — เรื่องราวทั้งหมดของใบหนึ่งเรียงตามเวลา
 *
 * ประกอบขึ้นจากสิ่งที่เกิดขึ้นจริงบนแถว (เวลาที่ส่ง เวลาที่ลูกค้าเปิด เวลาที่ยืนยัน
 * การรับเงินแต่ละงวด การแปลงเป็นใบเสร็จ) — ไม่ได้มีตาราง event แยกต่างหาก
 *
 * เหตุผลที่ไม่ทำตาราง event: ทุกเหตุการณ์ที่อยากเห็นมีเวลาบันทึกอยู่แล้วในคอลัมน์
 * ของมันเอง การเพิ่มตารางซ้ำจะกลายเป็นข้อมูลสองชุดที่ไม่ตรงกันเมื่อไหร่ก็ได้
 * (audit_logs ยังเก็บว่าใครกดอะไรตอนไหนไว้อีกชั้นสำหรับการตรวจสอบ)
 */

export const PAYMENT_KINDS = {
  deposit: { label: 'มัดจำ', tone: 'badge-info' },
  balance: { label: 'ยอดคงเหลือ', tone: 'badge-ok' },
  // ลูกค้าจ่ายครั้งเดียวครบทั้งใบ ไม่มีมัดจำ — แยกจาก "มัดจำ" ให้รายงาน/เอกสารไม่เรียกเงินเต็มก้อนว่ามัดจำ
  full: { label: 'ชำระยอดเต็ม', tone: 'badge-ok' },
  other: { label: 'อื่น ๆ', tone: 'badge-neutral' },
};

export const PAYMENT_METHODS = {
  transfer: 'โอนเข้าบัญชี',
  cash: 'เงินสด',
  promptpay: 'พร้อมเพย์',
  cheque: 'เช็ค',
  credit: 'บัตรเครดิต',
};

/**
 * ป้ายสำหรับแสดงผลเท่านั้น — รวมค่าที่ระบบสร้างเอง (POS · ใบลดหนี้ · ประวัติที่ย้ายจาก ProMaxx)
 * ซึ่งไม่ใช่ตัวเลือกให้คนกรอก จึงแยกจาก PAYMENT_KINDS / PAYMENT_METHODS ที่ฟอร์มใช้
 */
export const PAYMENT_KIND_LABELS = {
  ...PAYMENT_KINDS,
  refund: { label: 'คืนเงิน', tone: 'badge-danger' },
  credit_note: { label: 'หักด้วยใบลดหนี้', tone: 'badge-warn' },
};
export const PAYMENT_METHOD_LABELS = {
  ...PAYMENT_METHODS,
  card: 'บัตร',
  credit_note: 'ใบลดหนี้',
  history: 'ยกมาจาก ProMaxx (ไม่มีรายละเอียดการรับเงิน)',
};

/** ปัดสองตำแหน่ง — ยอดเงินเทียบกันต้องไม่พลาดเพราะเศษทศนิยมลอย */
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** เศษไม่เกินหนึ่งสตางค์ถือว่าเท่ากัน */
const TOLERANCE = 0.01;

/**
 * สรุปสถานะการชำระเงินของเอกสารหนึ่งใบ
 *
 * @param {number} netPayable ยอดที่ต้องชำระสุทธิ
 * @param {Array<{amount: number}>} payments
 */
export function paymentSummary(netPayable, payments = []) {
  const total = round2(Number(netPayable ?? 0));
  const paid = round2(payments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0));
  const outstanding = round2(Math.max(0, total - paid));

  return {
    total,
    paid,
    outstanding,
    percent: total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0,
    fullyPaid: total > 0 && paid >= total - TOLERANCE,
    overpaid: paid > total + TOLERANCE,
  };
}

/** ยอดของงวดถัดไปที่แนะนำ — ครั้งแรกเสนอมัดจำตามที่ตกลง ครั้งต่อไปเสนอยอดที่เหลือ */
export function suggestNextPayment(doc, payments = []) {
  const summary = paymentSummary(doc.netPayable, payments);
  if (summary.fullyPaid) return null;

  const depositAmount = Number(doc.depositAmount ?? 0);
  if (payments.length === 0 && depositAmount > 0 && depositAmount < summary.total) {
    return {
      kind: 'deposit',
      amount: round2(depositAmount),
      percent: doc.depositPercent ? Number(doc.depositPercent) : null,
      label: `มัดจำตามที่ระบุในเอกสาร`,
    };
  }

  return {
    kind: payments.length === 0 ? 'full' : 'balance',
    amount: summary.outstanding,
    percent: null,
    label: payments.length === 0 ? 'ชำระยอดเต็ม' : 'ยอดคงเหลือ',
  };
}

/**
 * เหตุการณ์ทั้งหมดของเอกสาร เรียงจากเก่าไปใหม่
 *
 * @returns {Array<{key, at, title, detail, icon, tone, href, slipKey}>}
 */
export function buildTimeline(doc, payments = []) {
  const events = [];
  const push = (event) => {
    if (event?.at) events.push(event);
  };

  push({
    key: 'created',
    at: doc.createdAt,
    title: 'สร้างเอกสาร',
    detail: doc.createdBy?.fullName ? `โดย ${doc.createdBy.fullName}` : null,
    icon: 'FilePlus2',
    tone: 'neutral',
  });

  push({
    key: 'sent',
    at: doc.sentAt,
    title: 'ส่งให้ลูกค้า',
    detail: doc.shareEnabled ? 'เปิดลิงก์ให้ลูกค้าเซ็นรับออนไลน์' : null,
    icon: 'Send',
    tone: 'info',
  });

  push({
    key: 'viewed',
    at: doc.viewedAt,
    title: 'ลูกค้าเปิดดูเอกสาร',
    icon: 'Eye',
    tone: 'info',
  });

  push({
    key: 'accepted',
    at: doc.acceptedAt,
    title: 'ยืนยันใบเสนอราคา',
    detail: [
      doc.acceptedByName ? `โดย ${doc.acceptedByName}` : null,
      doc.acceptedSignature ? 'มีลายเซ็นลูกค้า' : null,
      doc.acceptedNote,
    ]
      .filter(Boolean)
      .join(' · '),
    icon: 'FileCheck',
    tone: 'ok',
  });

  push({
    key: 'rejected',
    at: doc.rejectedAt,
    title: 'ลูกค้าปฏิเสธ',
    detail: doc.rejectReason,
    icon: 'FileX',
    tone: 'danger',
  });

  const summary = paymentSummary(doc.netPayable, payments);
  for (const payment of payments) {
    const kind = PAYMENT_KIND_LABELS[payment.kind] ?? PAYMENT_KINDS.other;
    push({
      key: `payment-${payment.id}`,
      at: payment.paidAt,
      title: `รับชำระ${kind.label}${payment.percent ? ` ${Number(payment.percent)}%` : ''}`,
      amount: Number(payment.amount),
      detail: [
        PAYMENT_METHOD_LABELS[payment.method] ?? payment.method,
        payment.reference ? `อ้างอิง ${payment.reference}` : null,
        payment.note,
      ]
        .filter(Boolean)
        .join(' · '),
      slipKey: payment.slipKey,
      slipName: payment.slipName,
      icon: 'Banknote',
      tone: 'ok',
    });
  }

  // "ชำระครบ" ไม่ใช่เหตุการณ์ที่มีเวลาของตัวเอง — ใช้เวลาของงวดสุดท้ายที่ทำให้ครบ
  if (summary.fullyPaid && payments.length > 0) {
    const last = payments[payments.length - 1];
    push({
      key: 'fully-paid',
      at: last.paidAt,
      title: 'ชำระครบแล้ว',
      detail: `รวม ${summary.paid.toLocaleString('th-TH')} บาท`,
      icon: 'CircleCheckBig',
      tone: 'ok',
    });
  }

  for (const target of doc.convertedTo ?? []) {
    push({
      key: `converted-${target.id}`,
      at: target.issueDate ?? target.createdAt,
      title: 'ออกใบเสร็จ/ใบกำกับภาษี',
      detail: target.docNumber,
      href: `/sales/${target.id}`,
      icon: 'Receipt',
      tone: 'brand',
    });
  }

  if (doc.status === 'cancelled') {
    push({
      key: 'cancelled',
      at: doc.updatedAt,
      title: 'ยกเลิกเอกสาร',
      icon: 'Ban',
      tone: 'danger',
    });
  }

  return events.sort((a, b) => new Date(a.at) - new Date(b.at));
}

/**
 * ตรวจข้อมูลการรับชำระก่อนบันทึก
 * @returns {string|null}
 */
export function validatePayment({ amount, paidAt, kind }, { outstanding }) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return 'กรุณากรอกจำนวนเงินที่รับ';
  if (value > outstanding + TOLERANCE) {
    return `ยอดที่รับเกินยอดคงเหลือ (${outstanding.toLocaleString('th-TH')} บาท)`;
  }
  if (kind && !PAYMENT_KINDS[kind]) return 'ประเภทการชำระไม่ถูกต้อง';
  if (paidAt && Number.isNaN(new Date(paidAt).getTime())) return 'วันที่ชำระไม่ถูกต้อง';
  return null;
}
