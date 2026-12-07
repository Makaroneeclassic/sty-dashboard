/**
 * LINE Flex Message templates (§6.4).
 *
 * Header colour encodes the event class at a glance in a busy group chat:
 *   ส้ม  = ยื่นลา        เขียว = อนุมัติ      แดง  = ไม่อนุมัติ
 *   ม่วง = วิดีโอ        น้ำเงิน = การเงิน    เทา  = เตือนล่วงหน้า
 *
 * Every builder returns a full `{type:'flex', altText, contents}` message so a
 * caller can hand it straight to sendFlex(). altText matters: it is what shows
 * in the LINE push notification and in clients that cannot render Flex.
 */

import { formatDateRangeTh, formatDateTh, formatDateTimeTh, formatBaht, formatCompact } from './thai.js';
import { isDisabledPermission } from './rbac.js';

export const FLEX_COLORS = {
  leave: '#EA580C',
  approved: '#16A34A',
  rejected: '#DC2626',
  video: '#7C3AED',
  finance: '#1D4ED8',
  booking: '#0891B2',
  warning: '#64748B',
};

const appUrl = () => (process.env.APP_URL || 'http://localhost:3010').replace(/\/$/, '');

function row(label, value, { wrap = false } = {}) {
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      { type: 'text', text: label, color: '#94A3B8', size: 'sm', flex: 3 },
      { type: 'text', text: String(value ?? '-'), color: '#0F172A', size: 'sm', flex: 7, wrap },
    ],
  };
}

function bubble({ title, subtitle, color, rows, buttons = [], footerNote }) {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: color,
      paddingAll: '16px',
      contents: [
        { type: 'text', text: title, color: '#FFFFFF', weight: 'bold', size: 'lg' },
        ...(subtitle
          ? [{ type: 'text', text: subtitle, color: '#FFFFFFCC', size: 'sm', margin: 'xs' }]
          : []),
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      paddingAll: '16px',
      contents: rows,
    },
    ...(buttons.length || footerNote
      ? {
          footer: {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            paddingAll: '12px',
            contents: [
              ...buttons.map((b) => ({
                type: 'button',
                style: b.style ?? 'primary',
                height: 'sm',
                color: b.color ?? color,
                action: { type: 'uri', label: b.label, uri: b.uri },
              })),
              ...(footerNote
                ? [{ type: 'text', text: footerNote, size: 'xxs', color: '#94A3B8', align: 'center' }]
                : []),
            ],
          },
        }
      : {}),
  };
}

// ---------- ลา -----------------------------------------------------------

export function leaveRequestedFlex({ employeeName, leaveTypeName, startDate, endDate, totalDays, reason, requestId }) {
  const dates = formatDateRangeTh(startDate, endDate);
  return {
    type: 'flex',
    altText: `[ยื่นลา] ${employeeName} — ${leaveTypeName} ${dates} (${totalDays} วัน)`,
    contents: bubble({
      title: 'มีการยื่นใบลา',
      subtitle: 'รออนุมัติ',
      color: FLEX_COLORS.leave,
      rows: [
        row('พนักงาน', employeeName),
        row('ประเภท', leaveTypeName),
        row('วันที่', dates),
        row('จำนวน', `${totalDays} วัน`),
        row('เหตุผล', reason || '-', { wrap: true }),
      ],
      buttons: [{ label: 'เปิดเพื่ออนุมัติ', uri: `${appUrl()}/leave/${requestId}` }],
    }),
  };
}

export function leaveDecidedFlex({ employeeName, leaveTypeName, startDate, endDate, totalDays, approved, approverName, rejectReason, remaining, requestId }) {
  const dates = formatDateRangeTh(startDate, endDate);
  return {
    type: 'flex',
    altText: `[${approved ? 'อนุมัติ' : 'ไม่อนุมัติ'}] ${employeeName} — ${leaveTypeName} ${dates}`,
    contents: bubble({
      title: approved ? 'อนุมัติใบลาแล้ว' : 'ไม่อนุมัติใบลา',
      subtitle: `โดย ${approverName}`,
      color: approved ? FLEX_COLORS.approved : FLEX_COLORS.rejected,
      rows: [
        row('พนักงาน', employeeName),
        row('ประเภท', leaveTypeName),
        row('วันที่', dates),
        row('จำนวน', `${totalDays} วัน`),
        ...(approved && remaining != null ? [row('คงเหลือ', `${remaining} วัน`)] : []),
        ...(!approved && rejectReason ? [row('เหตุผล', rejectReason, { wrap: true })] : []),
      ],
      buttons: [{ label: 'ดูรายละเอียด', uri: `${appUrl()}/leave/${requestId}` }],
    }),
  };
}

// ---------- การเงิน -------------------------------------------------------

export function expenseCreatedFlex({ employeeName, claimNo, category, title, amount, claimDate, claimId }) {
  return {
    type: 'flex',
    altText: `[เบิกจ่าย] ${employeeName} — ${formatBaht(amount)} (${title})`,
    contents: bubble({
      title: 'คำขอเบิกจ่ายใหม่',
      subtitle: claimNo,
      color: FLEX_COLORS.finance,
      rows: [
        row('ผู้เบิก', employeeName),
        row('รายการ', title, { wrap: true }),
        row('หมวด', category),
        row('จำนวนเงิน', formatBaht(amount)),
        row('วันที่', formatDateTh(claimDate)),
      ],
      buttons: [{ label: 'เปิดเพื่ออนุมัติ', uri: `${appUrl()}/finance/${claimId}` }],
    }),
  };
}

// ---------- วิดีโอ --------------------------------------------------------

export function videoUploadedFlex({ title, editorName, projectName, thumbnailUrl, videoId }) {
  const b = bubble({
    title: 'อัปโหลดวิดีโอใหม่',
    subtitle: projectName || 'ฝ่ายตัดต่อ',
    color: FLEX_COLORS.video,
    rows: [row('ชื่อคลิป', title, { wrap: true }), row('ผู้ตัดต่อ', editorName)],
    buttons: [{ label: 'ดูวิดีโอ', uri: `${appUrl()}/videos/${videoId}` }],
  });
  if (thumbnailUrl) {
    b.hero = { type: 'image', url: thumbnailUrl, size: 'full', aspectRatio: '16:9', aspectMode: 'cover' };
  }
  return { type: 'flex', altText: `[วิดีโอใหม่] ${title} — ${editorName}`, contents: b };
}

export function videoPerformanceFlex({ title, editorName, platform, views, likes, shares, score, videoId }) {
  return {
    type: 'flex',
    altText: `[ผลงาน] ${title} บน ${platform} — ${formatCompact(views)} วิว`,
    contents: bubble({
      title: 'บันทึกผลงานวิดีโอ',
      subtitle: platform.toUpperCase(),
      color: FLEX_COLORS.video,
      rows: [
        row('คลิป', title, { wrap: true }),
        row('ผู้ตัดต่อ', editorName),
        row('ยอดวิว', formatCompact(views)),
        row('ถูกใจ / แชร์', `${formatCompact(likes)} / ${formatCompact(shares)}`),
        ...(score != null ? [row('คะแนน', `${score} / 10`)] : []),
      ],
      buttons: [{ label: 'ดูสรุปผลงาน', uri: `${appUrl()}/videos/${videoId}` }],
    }),
  };
}

// ---------- ปฏิบัติการ / เตือนล่วงหน้า -------------------------------------

export function venueBookedFlex({ venueName, customerName, startAt, endAt, guestCount, amount, bookingId }) {
  return {
    type: 'flex',
    altText: `[จองสถานที่] ${venueName} — ${customerName}`,
    contents: bubble({
      title: 'มีการจองสถานที่ใหม่',
      subtitle: venueName,
      color: FLEX_COLORS.booking,
      rows: [
        row('ลูกค้า', customerName),
        row('ช่วงเวลา', formatDateRangeTh(startAt, endAt)),
        ...(guestCount ? [row('จำนวนแขก', `${guestCount} คน`)] : []),
        ...(amount ? [row('มูลค่า', formatBaht(amount))] : []),
      ],
      buttons: [{ label: 'ดูรายละเอียด', uri: `${appUrl()}/venue/${bookingId}` }],
    }),
  };
}

export function holidayUpcomingFlex({ holidays, companyName }) {
  return {
    type: 'flex',
    altText: `[วันหยุด] ใกล้ถึงวันหยุด ${holidays.length} รายการ`,
    contents: bubble({
      title: 'แจ้งเตือนวันหยุดใกล้ถึง',
      subtitle: companyName,
      color: FLEX_COLORS.warning,
      rows: holidays.map((h) => row(formatDateTh(h.holidayDate), h.title, { wrap: true })),
      buttons: [{ label: 'เปิดปฏิทิน', uri: `${appUrl()}/calendar` }],
    }),
  };
}

export function documentExpiringFlex({ documents }) {
  return {
    type: 'flex',
    altText: `[เอกสาร] มีเอกสารใกล้หมดอายุ ${documents.length} รายการ`,
    contents: bubble({
      title: 'เอกสารใกล้หมดอายุ',
      subtitle: `${documents.length} รายการ`,
      color: FLEX_COLORS.warning,
      rows: documents.slice(0, 8).map((d) => row(formatDateTh(d.expiresAt), d.title, { wrap: true })),
      buttons: [{ label: 'จัดการเอกสาร', uri: `${appUrl()}/documents` }],
    }),
  };
}

/**
 * สรุปสิ่งที่ต้องตามประจำวัน — ข้อความเดียวต่อบริษัทต่อวัน
 *
 * จัดเป็นหัวข้อ ๆ พร้อมจำนวน แล้วโชว์รายการสามอันแรกของแต่ละหัวข้อ — กลุ่ม LINE
 * ที่มีข้อความยาวสิบบรรทัดคือข้อความที่ไม่มีใครอ่านจบ ที่เหลือให้กดเข้าระบบไปดู
 */
export function dailyDigestFlex({ companyName, sections, total }) {
  const rows = [];
  for (const section of sections) {
    rows.push({
      type: 'text',
      text: `${section.title} (${section.items.length})`,
      weight: 'bold',
      size: 'sm',
      color: section.tone === 'danger' ? FLEX_COLORS.rejected : '#B45309',
      margin: 'md',
    });
    for (const item of section.items.slice(0, 3)) {
      rows.push(
        row(item.label, [item.detail, item.amount != null ? formatBaht(item.amount) : null].filter(Boolean).join(' · '), {
          wrap: true,
        })
      );
    }
    if (section.items.length > 3) {
      rows.push({
        type: 'text',
        text: `และอีก ${section.items.length - 3} รายการ`,
        size: 'xs',
        color: '#94A3B8',
      });
    }
  }

  return {
    type: 'flex',
    altText: `[สรุปประจำวัน] มี ${total} เรื่องที่ต้องตาม`,
    contents: bubble({
      title: 'สรุปสิ่งที่ต้องตามวันนี้',
      subtitle: `${companyName} · ${total} เรื่อง`,
      color: FLEX_COLORS.warning,
      rows,
      buttons: [{ label: 'เปิดระบบ', uri: `${appUrl()}/` }],
      footerNote: 'ส่งอัตโนมัติทุกเช้า — วันที่ไม่มีเรื่องค้างจะไม่มีข้อความนี้',
    }),
  };
}

// ---------- เงินทดรองจ่าย -------------------------------------------------

export function advanceRequestedFlex({ employeeName, requestNo, purpose, amount, expectedUseDate, advanceId }) {
  return {
    type: 'flex',
    altText: `[เงินทดรอง] ${employeeName} ขอเบิก ${formatBaht(amount)}`,
    contents: bubble({
      title: 'ขอเบิกเงินทดรองจ่าย',
      subtitle: requestNo,
      color: FLEX_COLORS.finance,
      rows: [
        row('ผู้ขอเบิก', employeeName),
        row('วัตถุประสงค์', purpose, { wrap: true }),
        row('จำนวนเงิน', formatBaht(amount)),
        row('จะใช้วันที่', formatDateTh(expectedUseDate)),
      ],
      buttons: [{ label: 'เปิดเพื่ออนุมัติ', uri: `${appUrl()}/cash-advance/${advanceId}` }],
    }),
  };
}

export function advancePaidFlex({ employeeName, requestNo, amount, clearingDueAt, advanceId }) {
  return {
    type: 'flex',
    altText: `[เงินทดรอง] โอนให้ ${employeeName} แล้ว ${formatBaht(amount)}`,
    contents: bubble({
      title: 'โอนเงินทดรองแล้ว',
      subtitle: requestNo,
      color: FLEX_COLORS.finance,
      rows: [
        row('ผู้รับเงิน', employeeName),
        row('จำนวนเงิน', formatBaht(amount)),
        row('ต้องเคลียร์บิลภายใน', formatDateTh(clearingDueAt)),
      ],
      buttons: [{ label: 'เปิดเพื่อเคลียร์บิล', uri: `${appUrl()}/cash-advance/${advanceId}` }],
    }),
  };
}

/**
 * เตือนเคลียร์บิล — ใช้ทั้งกรณีใกล้ครบกำหนดและเลยกำหนดแล้ว
 * ข้อความต่างกันที่ `overdueDays` เพื่อไม่ให้ต้องมีสองแม่แบบที่ต้องตามแก้คู่กัน
 */
export function advanceReminderFlex({ employeeName, requestNo, amount, clearingDueAt, overdueDays, advanceId }) {
  const late = overdueDays > 0;
  return {
    type: 'flex',
    altText: `[เตือนเคลียร์บิล] ${requestNo} ${employeeName} ${late ? `เลยกำหนด ${overdueDays} วัน` : 'ใกล้ครบกำหนด'}`,
    contents: bubble({
      title: late ? 'เลยกำหนดเคลียร์บิลแล้ว' : 'ใกล้ครบกำหนดเคลียร์บิล',
      subtitle: requestNo,
      color: late ? FLEX_COLORS.rejected : FLEX_COLORS.finance,
      rows: [
        row('ผู้เบิก', employeeName),
        row('ยอดที่รับไป', formatBaht(amount)),
        row('กำหนดเคลียร์', formatDateTh(clearingDueAt)),
        ...(late ? [row('เลยกำหนดมาแล้ว', `${overdueDays} วัน`)] : []),
      ],
      buttons: [{ label: 'เปิดเพื่อเคลียร์บิล', uri: `${appUrl()}/cash-advance/${advanceId}` }],
    }),
  };
}

export function advanceReconcileFlex({ employeeName, requestNo, requested, spent, difference, kind, advanceId }) {
  const isRefund = kind === 'refund';
  return {
    type: 'flex',
    altText: `[เคลียร์บิล] ${requestNo} ${isRefund ? 'ต้องคืนบริษัท' : 'บริษัทต้องจ่ายเพิ่ม'} ${formatBaht(Math.abs(difference))}`,
    contents: bubble({
      title: isRefund ? 'รอพนักงานโอนคืน' : 'รอการเงินจ่ายชดเชย',
      subtitle: requestNo,
      color: FLEX_COLORS.finance,
      rows: [
        row('ผู้เบิก', employeeName),
        row('ยอดที่เบิก', formatBaht(requested)),
        row('ใช้จ่ายจริง', formatBaht(spent)),
        row(isRefund ? 'ต้องคืนบริษัท' : 'บริษัทต้องจ่ายเพิ่ม', formatBaht(Math.abs(difference))),
      ],
      buttons: [{ label: 'เปิดรายการ', uri: `${appUrl()}/cash-advance/${advanceId}` }],
    }),
  };
}

// ---------------------------------------------------------------------------
// งานขายและงานของแต่ละสายธุรกิจ
//
// สามเรื่องนี้เป็นจังหวะที่ "มีคนต้องลงมือทำต่อทันที" — ออกใบเสนอราคาแล้วต้องมีคน
// ตาม, ลูกค้ายืนยันแล้วต้องเตรียมของ, งานรถถูกรับแล้วต้องจัดคนขับ การแจ้งเข้ากลุ่ม
// จึงตัดช่วงที่ทุกคนรอกันอยู่โดยไม่มีใครรู้ว่าถึงคิวตัวเองแล้ว
// ---------------------------------------------------------------------------

export function quotationCreatedFlex({ docNumber, customerName, amount, issuedBy, documentId }) {
  return {
    type: 'flex',
    altText: `[ใบเสนอราคา] ${docNumber} — ${customerName}`,
    contents: bubble({
      title: 'ออกใบเสนอราคาใหม่',
      subtitle: docNumber,
      color: FLEX_COLORS.finance,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        row('มูลค่า', formatBaht(amount)),
        ...(issuedBy ? [row('ผู้ออก', issuedBy)] : []),
      ],
      buttons: [{ label: 'เปิดเอกสาร', uri: `${appUrl()}/sales/${documentId}` }],
    }),
  };
}

/** ลูกค้าแจ้งเคลมสินค้าจากหน้ารับประกัน (สแกน QR บนใบเสร็จ) */
export function warrantyClaimFlex({ claimId, docNumber, customerName, phone, symptom, photos = 0 }) {
  return {
    type: 'flex',
    altText: `[แจ้งเคลม] ${docNumber} — ${customerName}`,
    contents: bubble({
      title: 'ลูกค้าแจ้งเคลมสินค้า',
      subtitle: docNumber,
      color: FLEX_COLORS.rejected,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        row('เบอร์โทร', phone),
        row('อาการ', String(symptom).slice(0, 200), { wrap: true }),
        ...(photos ? [row('รูปที่แนบ', `${photos} รูป`)] : []),
      ],
      buttons: [{ label: 'เปิดเรื่องเคลม', uri: `${appUrl()}/warranty-claims?open=${claimId}` }],
    }),
  };
}

export function quotationAcceptedFlex({ docNumber, customerName, amount, acceptedByName, documentId }) {
  return {
    type: 'flex',
    altText: `[ยืนยันใบเสนอราคา] ${docNumber} — ${customerName}`,
    contents: bubble({
      title: 'ลูกค้ายืนยันใบเสนอราคาแล้ว',
      subtitle: docNumber,
      color: FLEX_COLORS.approved,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        row('มูลค่า', formatBaht(amount)),
        ...(acceptedByName ? [row('ผู้ยืนยัน', acceptedByName)] : []),
      ],
      buttons: [{ label: 'เปิดเอกสาร', uri: `${appUrl()}/sales/${documentId}` }],
      footerNote: 'เตรียมงานและออกใบแจ้งหนี้ได้เลย',
    }),
  };
}

/**
 * ออเดอร์จัดเลี้ยงใหม่ — ใส่ให้ครบทุกอย่างที่ครัวและคนส่งของต้องใช้
 *
 * คนที่อ่านข้อความนี้ในกลุ่มคือคนที่ต้องเตรียมของและจัดส่งต่อทันที เดิมส่งไปแค่
 * ชื่อ เบอร์ วันจัดงาน และยอดเงิน — ขาด **รายการอาหารกับจำนวน** ซึ่งเป็นสิ่งที่
 * ครัวต้องรู้ก่อนใครเพื่อน รวมถึงเวลาส่ง สถานที่ และเอกสารอ้างอิง ทำให้ต้องเปิด
 * ระบบดูอีกรอบทุกครั้ง
 *
 * วันส่งแยกจากวันจัดงาน เพราะงานเช้าหลายงานต้องส่งคืนก่อนหน้า — "วันจัดงาน"
 * อย่างเดียวบอกไม่ได้ว่าครัวต้องเสร็จเมื่อไร
 */
export function cateringOrderFlex({
  orderNo,
  customerName,
  customerPhone,
  eventDate,
  deliveryDate,
  deliveryTime,
  requiredByTime,
  guestCount,
  items = [],
  amount,
  depositAmount,
  sourceNumbers = [],
  eventDescription,
  notes,
  orderId,
}) {
  /**
   * รายการอาหาร — ตัดที่ 8 บรรทัด
   *
   * ข้อความในกลุ่มที่ยาวเกินหน้าจอจะถูกพับและไม่มีใครกดอ่านต่อ ออเดอร์ที่มีรายการ
   * เยอะกว่านั้นให้เปิดในระบบดูแทน ซึ่งมีปุ่มอยู่ท้ายข้อความอยู่แล้ว
   */
  const shown = items.slice(0, 8);
  const rest = items.length - shown.length;

  return {
    type: 'flex',
    altText: `[หม้อโปรด] ออเดอร์ ${orderNo} — ${customerName}`,
    contents: bubble({
      title: 'มีออเดอร์จัดเลี้ยงใหม่',
      subtitle: orderNo,
      color: FLEX_COLORS.booking,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        ...(customerPhone ? [row('โทร', customerPhone)] : []),
        ...(sourceNumbers.length > 0 ? [row('อ้างอิง', sourceNumbers.join(', '))] : []),
        ...(eventDate ? [row('วันจัดงาน', formatDateTh(eventDate))] : []),
        ...(deliveryDate && !isSameDay(deliveryDate, eventDate)
          ? [row('วันส่ง', formatDateTh(deliveryDate))]
          : []),
        ...(requiredByTime ? [row('ต้องการเวลา', `${requiredByTime} น.`)] : []),
        ...(deliveryTime && deliveryTime !== requiredByTime
          ? [row('เวลาส่ง', `${deliveryTime} น.`)]
          : []),
        ...(guestCount ? [row('จำนวนแขก', `${guestCount} คน`)] : []),
        ...shown.map((i, index) =>
          row(index === 0 ? 'รายการ' : ' ', `${i.name} × ${i.quantity}${i.unit ? ` ${i.unit}` : ''}`, {
            wrap: true,
          })
        ),
        ...(rest > 0 ? [row(' ', `และอีก ${rest} รายการ`)] : []),
        ...(amount ? [row('มูลค่า', formatBaht(amount))] : []),
        ...(depositAmount ? [row('มัดจำ', formatBaht(depositAmount))] : []),
        ...(showDescription(eventDescription, sourceNumbers)
          ? [row('รายละเอียดงาน', eventDescription, { wrap: true })]
          : []),
        ...(notes ? [row('หมายเหตุ', notes, { wrap: true })] : []),
      ],
      buttons: [{ label: 'เปิดออเดอร์', uri: `${appUrl()}/catering/${orderId}` }],
    }),
  };
}

/**
 * รายละเอียดงานที่ระบบเติมให้เอง ("ตามQT-xxxx") ไม่ต้องแสดงซ้ำ
 *
 * ออเดอร์ที่เปิดจากใบเสนอราคาถูกเติมช่องนี้ให้อัตโนมัติเป็นเลขเอกสาร ซึ่งตอนนี้
 * มีบรรทัด "อ้างอิง" ของตัวเองแล้ว — แสดงทั้งสองที่เป็นการกินบรรทัดฟรี ๆ
 * ส่วนรายละเอียดที่คนพิมพ์เองยังขึ้นตามปกติ
 */
function showDescription(text, sourceNumbers = []) {
  const value = text?.trim();
  if (!value) return false;
  if (sourceNumbers.length === 0) return true;
  const auto = `ตาม${sourceNumbers.join(', ')}`;
  return value !== auto;
}

/** วันเดียวกันไหม — ใช้ตัดบรรทัด "วันส่ง" ที่ซ้ำกับวันจัดงานออก */
function isSameDay(a, b) {
  if (!a || !b) return false;
  return formatDateTh(a) === formatDateTh(b);
}

/**
 * ปิดออเดอร์หม้อโปรด
 *
 * ส่งตอนออเดอร์ปิด ไม่ใช่ตอนจัดส่ง — ปิดแปลว่าตัดสต๊อกและใส่ค่าจัดส่งครบแล้ว
 * ตัวเลขกำไรของงานนี้จึงเชื่อได้ ณ จุดนี้ และเป็นจุดที่บัญชีเอาไปใช้ต่อได้เลย
 */
export function cateringOrderClosedFlex({
  orderNo,
  customerName,
  eventDate,
  amount,
  totalCost,
  netProfit,
  closedBy,
  orderId,
}) {
  return {
    type: 'flex',
    altText: `[หม้อโปรด] ปิดออเดอร์ ${orderNo} — ${customerName}`,
    contents: bubble({
      title: 'ปิดออเดอร์จัดเลี้ยงแล้ว',
      subtitle: orderNo,
      color: FLEX_COLORS.approved,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        ...(eventDate ? [row('วันจัดงาน', formatDateTh(eventDate))] : []),
        ...(amount != null ? [row('ยอดขาย', formatBaht(amount))] : []),
        ...(totalCost != null ? [row('ต้นทุนรวม', formatBaht(totalCost))] : []),
        ...(netProfit != null ? [row('กำไรสุทธิ', formatBaht(netProfit))] : []),
        ...(closedBy ? [row('ปิดโดย', closedBy)] : []),
      ],
      buttons: [{ label: 'เปิดออเดอร์', uri: `${appUrl()}/catering/${orderId}` }],
    }),
  };
}

/**
 * ทริปรถใหม่ — ใส่ให้ครบทุกอย่างที่คนรับสายต้องใช้
 *
 * คนที่อ่านข้อความนี้ในกลุ่มคือคนที่ต้องจัดรถและโทรหาลูกค้าต่อทันที เดิมส่งไปแค่
 * ชื่อ เบอร์ วันเดินทาง และยอดเงิน — ขาดเวลารับจริง จุดรับ ปลายทาง จำนวนผู้โดยสาร
 * และหมายเหตุ ทำให้ต้องเปิดระบบดูอีกรอบทุกครั้ง ซึ่งเสียเวลาตอนอยู่หน้างาน
 *
 * เวลาแสดงเป็นวันและเวลาเต็ม (ไม่ใช่วันอย่างเดียว) เพราะงานรถต่างกันที่ชั่วโมง
 * ไม่ใช่ที่วัน — "9 ก.ย." อย่างเดียวบอกไม่ได้ว่าต้องเอารถไปจอดตอนไหน
 */
export function vanTripFlex({
  customerName,
  customerPhone,
  route,
  startAt,
  endAt,
  vehicle,
  driverName,
  passengerCount,
  pickupLocation,
  dropoffLocation,
  bookingType,
  depositAmount,
  notes,
  tripId,
}) {
  return {
    type: 'flex',
    altText: `[รถตู้] ทริปใหม่ — ${customerName}`,
    contents: bubble({
      title: 'มีทริปรถใหม่',
      subtitle: route,
      color: FLEX_COLORS.booking,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        ...(customerPhone ? [row('โทร', customerPhone)] : []),
        ...(passengerCount ? [row('ผู้โดยสาร', `${passengerCount} คน`)] : []),
        ...(bookingType ? [row('ประเภท', bookingType === 'TRANSFER' ? 'รับ–ส่ง' : 'เช่าต่อเนื่อง')] : []),
        ...(startAt ? [row('รับรถ', formatDateTimeTh(startAt))] : []),
        ...(endAt ? [row('ส่งคืน', formatDateTimeTh(endAt))] : []),
        ...(pickupLocation ? [row('จุดรับ', pickupLocation, { wrap: true })] : []),
        ...(dropoffLocation ? [row('ปลายทาง', dropoffLocation, { wrap: true })] : []),
        ...(vehicle ? [row('รถ', vehicle)] : []),
        ...(driverName ? [row('คนขับ', driverName)] : []),
        ...(depositAmount ? [row('มัดจำ', formatBaht(depositAmount))] : []),
        ...(notes ? [row('หมายเหตุ', notes, { wrap: true })] : []),
      ],
      buttons: [{ label: 'เปิดทริป', uri: `${appUrl()}/van/${tripId}` }],
    }),
  };
}

export function vanJobFlex({ closed, customerName, customerPhone, route, startAt, driverName, tripId }) {
  return {
    type: 'flex',
    altText: `[รถตู้] ${closed ? 'ปิดงาน' : 'รับงาน'} — ${customerName}`,
    contents: bubble({
      title: closed ? 'ปิดงานรถแล้ว' : 'รับงานรถแล้ว',
      subtitle: route,
      color: closed ? FLEX_COLORS.approved : FLEX_COLORS.booking,
      rows: [
        row('ลูกค้า', customerName, { wrap: true }),
        ...(customerPhone ? [row('โทร', customerPhone)] : []),
        ...(startAt ? [row('วันเดินทาง', formatDateTh(startAt))] : []),
        ...(driverName ? [row('คนขับ', driverName)] : []),
      ],
      buttons: [{ label: 'เปิดงาน', uri: `${appUrl()}/van/${tripId}` }],
    }),
  };
}

export function projectCreatedFlex({ name, clientName, startDate, endDate, budget, ownerName, projectId }) {
  return {
    type: 'flex',
    altText: `[โครงการ] ${name}`,
    contents: bubble({
      title: 'สร้างโครงการใหม่',
      subtitle: name,
      color: FLEX_COLORS.video,
      rows: [
        ...(clientName ? [row('ลูกค้า', clientName, { wrap: true })] : []),
        ...(startDate ? [row('ช่วงงาน', formatDateRangeTh(startDate, endDate ?? startDate))] : []),
        ...(budget ? [row('งบประมาณ', formatBaht(budget))] : []),
        ...(ownerName ? [row('ผู้ดูแล', ownerName)] : []),
      ],
      buttons: [{ label: 'เปิดโครงการ', uri: `${appUrl()}/projects/${projectId}` }],
    }),
  };
}

/** Every event the settings screen can bind to a LINE group (§6.2). */
const ALL_EVENT_TYPES = [
  { key: 'leave_requested', labelTh: 'พนักงานยื่นลา', defaultGroup: 'HR' },
  { key: 'leave_approved', labelTh: 'อนุมัติ / ปฏิเสธการลา', defaultGroup: 'HR' },
  { key: 'expense_created', labelTh: 'มีการเบิกจ่ายใหม่', defaultGroup: 'FINANCE' },
  { key: 'advance_requested', labelTh: 'ขอเบิกเงินทดรองจ่าย', defaultGroup: 'FINANCE' },
  { key: 'advance_paid', labelTh: 'โอนเงินทดรองแล้ว', defaultGroup: 'FINANCE' },
  { key: 'advance_reminder', labelTh: 'เตือนเคลียร์บิลเงินทดรอง', defaultGroup: 'FINANCE' },
  { key: 'advance_reconcile', labelTh: 'มีส่วนต่างรอกระทบยอด', defaultGroup: 'FINANCE' },
  { key: 'video_uploaded', module: 'video.', labelTh: 'อัปโหลดวิดีโอใหม่', defaultGroup: 'VIDEO' },
  { key: 'video_performance', module: 'video.', labelTh: 'บันทึกผลงานวิดีโอ', defaultGroup: 'VIDEO' },
  { key: 'venue_booked', module: 'venue.', labelTh: 'จองสถานที่ใหม่', defaultGroup: 'OPS' },
  { key: 'quotation_created', labelTh: 'ออกใบเสนอราคา', defaultGroup: 'SALES' },
  { key: 'quotation_accepted', labelTh: 'ลูกค้ายืนยันใบเสนอราคา', defaultGroup: 'SALES' },
  { key: 'warranty_claim', labelTh: 'ลูกค้าแจ้งเคลมสินค้า (สแกน QR ใบรับประกัน)', defaultGroup: 'SALES' },
  { key: 'catering_order_created', module: 'catering.', labelTh: 'ออเดอร์จัดเลี้ยงใหม่ (หม้อโปรด)', defaultGroup: 'OPS' },
  { key: 'catering_order_closed', module: 'catering.', labelTh: 'ปิดออเดอร์จัดเลี้ยง (หม้อโปรด)', defaultGroup: 'OPS' },
  { key: 'van_trip_created', module: 'van.', labelTh: 'เพิ่มทริปรถ (รถตู้)', defaultGroup: 'OPS' },
  { key: 'van_job_accepted', module: 'van.', labelTh: 'รับงานรถ (รถตู้)', defaultGroup: 'OPS' },
  { key: 'van_job_closed', module: 'van.', labelTh: 'ปิดงานรถ (รถตู้)', defaultGroup: 'OPS' },
  { key: 'project_created', module: 'project.', labelTh: 'สร้างโครงการ (เอเจนซี่)', defaultGroup: 'OPS' },
  { key: 'holiday_upcoming', labelTh: 'วันหยุดใกล้ถึง', defaultGroup: 'ALL' },
  { key: 'document_expiring', labelTh: 'เอกสารหมดอายุ', defaultGroup: 'HR' },
  { key: 'daily_digest', labelTh: 'สรุปสิ่งที่ต้องตามประจำวัน', defaultGroup: 'ALL' },
];

/** เหตุการณ์ที่ตั้งแจ้งเตือนได้ — ตัดของโมดูลที่ปิดไว้ (lib/rbac.js) ออก ไม่ให้โผล่ในหน้าตั้งค่า */
export const EVENT_TYPES = ALL_EVENT_TYPES.filter((e) => !e.module || !isDisabledPermission(e.module));
