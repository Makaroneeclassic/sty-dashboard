/**
 * บันทึกเอกสารขายเป็นไฟล์ JPG
 *
 * วาดลงบน canvas จากข้อมูลของเอกสารโดยตรง ไม่ได้แปลง DOM เป็นรูป — เหตุผล:
 *
 *   1. ไม่ต้องพึ่งไลบรารีภายนอก (html2canvas และเพื่อน ๆ กินพื้นที่หลายร้อย KB
 *      และยังเรนเดอร์สระ–วรรณยุกต์ไทยเพี้ยนในบางกรณี)
 *   2. รูปที่มาจาก R2 ทำให้ canvas กลายเป็น tainted แล้ว toDataURL จะโยน
 *      SecurityError ทันที — วาดเองจึงคุมได้ว่าจะไม่มีภาพข้ามโดเมน
 *   3. ได้ไฟล์ความละเอียดคงที่ (A4 ที่ 150 dpi) ไม่ขึ้นกับขนาดจอของคนกด
 *
 * ผลที่ได้คือเอกสารหน้าตาเรียบกว่าหน้าพิมพ์เล็กน้อย แต่มีข้อมูลครบชุดเดียวกัน
 * — เหมาะกับการส่งให้ลูกค้าทางแชท ซึ่งเป็นเหตุผลที่ต้องมีปุ่มนี้ตั้งแต่แรก
 *
 * ---------------------------------------------------------------------------
 * กติกาสำคัญของไฟล์นี้: **ห้ามกำหนดตำแหน่งคอลัมน์เป็นตัวเลขตายตัว**
 *
 * รุ่นแรกวางคอลัมน์ด้วยค่าคงที่ (qty ที่ +700, price ที่ +880 ฯลฯ) ซึ่งพอดีเฉพาะ
 * ตอนที่เบราว์เซอร์ได้ฟอนต์ที่ตั้งใจไว้จริง ๆ พอเปิดจากมือถือแล้วเว็บฟอนต์ยังโหลด
 * ไม่เสร็จตอนกดปุ่ม canvas จะถอยไปใช้ฟอนต์ไทยของเครื่อง ซึ่งกว้างกว่ามาก แล้ว
 * ทุกอย่างทับกันหมด — ชื่อบริษัททับชื่อเอกสาร หัวคอลัมน์ทับกัน ยอดรวมทับป้ายกำกับ
 *
 * ที่นี่จึง (1) รอให้ฟอนต์โหลดเสร็จก่อนวาด และ (2) คิดความกว้างทุกคอลัมน์จาก
 * measureText ของข้อความจริง แล้วตัดด้วย … เมื่อยังไม่พอ ฟอนต์กว้างแค่ไหน
 * เอกสารก็ยังอ่านออกและไม่มีข้อความซ้อนกัน
 */

import { formatBaht, formatDateTh } from './thai';
import { CUSTOMER_SIGN, blankIssueDate, BLANK_DATE_TEXT } from './tax';
import { receivedSummary } from './sales-received';

/** A4 ที่ 150 dpi — คมพอสำหรับอ่านบนมือถือและพิมพ์ออกมาได้ */
const WIDTH = 1240;
const HEIGHT = 1754;
const MARGIN = 72;

/** ช่องไฟระหว่างคอลัมน์ — กันไม่ให้ตัวเลขสองคอลัมน์ติดกันจนอ่านเป็นก้อนเดียว */
const GAP = 20;

const INK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#cbd5e1';

/**
 * Noto Sans Thai มาก่อนเพราะเป็นตัวที่ app/layout.js โหลดมาจริง
 * (Sarabun ไม่เคยถูกโหลด การวางไว้หน้าสุดจึงได้แค่หน่วงให้เบราว์เซอร์ไปหาแล้วไม่เจอ)
 */
const FONT = '"Noto Sans Thai", "Sarabun", "Segoe UI", system-ui, sans-serif';
const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;

/** ขนาด/น้ำหนักทุกแบบที่เอกสารนี้ใช้ — ต้องโหลดครบก่อนวาด ไม่งั้น measureText วัดผิดตัว */
const FONT_SPECS = [
  [13, 400], [13, 600], [14, 400], [14, 600], [15, 400], [15, 500],
  [17, 700], [18, 600], [26, 700], [30, 700],
];

/**
 * รอให้เว็บฟอนต์พร้อมใช้งานก่อนวาด
 *
 * canvas ไม่รอฟอนต์ให้เหมือน DOM — ถ้าวาดตอนยังโหลดไม่เสร็จ มันจะใช้ฟอนต์สำรอง
 * ของเครื่องเงียบ ๆ โดยไม่มีสัญญาณอะไรบอก ซึ่งเป็นที่มาของอาการ "ข้อความล้น"
 * ที่เกิดบนมือถือแต่ไม่เกิดบนเครื่องที่เปิดหน้านี้ค้างไว้นานแล้ว
 *
 * ตั้งเพดานเวลาไว้ ถ้าเน็ตช้าหรือเบราว์เซอร์ไม่รองรับ document.fonts ก็ยอมวาด
 * ด้วยฟอนต์สำรอง — ได้ไฟล์ที่หน้าตาไม่เป๊ะ ดีกว่าปุ่มที่กดแล้วค้าง
 */
export async function ensureFonts(timeoutMs = 3000) {
  if (typeof document === 'undefined' || !document.fonts?.load) return;

  /**
   * โหลดด้วยชื่อฟอนต์ตัวเดียว ไม่ใช่ทั้งสแตก
   *
   * Safari ตีความ shorthand ที่มีหลายตระกูล (โดยเฉพาะที่มี system-ui) ไม่ได้แล้ว
   * โยน SyntaxError ทิ้ง ซึ่งถูก catch กลืนไป ผลคือ "รอโหลดฟอนต์" ที่ไม่ได้โหลดอะไรเลย
   * — ตัวที่ต้องรอจริง ๆ มีตัวเดียวคือ Noto Sans Thai ที่ layout.js ดึงมาจาก Google Fonts
   */
  const loading = Promise.all(
    FONT_SPECS.map(([size, weight]) =>
      Promise.resolve()
        .then(() => document.fonts.load(`${weight} ${size}px "Noto Sans Thai"`, 'ก0'))
        .catch(() => {})
    )
  );
  await Promise.race([loading, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

/**
 * วาดเอกสารลง canvas แล้วคืน canvas นั้น
 * @param {object} doc เอกสารพร้อม items และ issuer (issuerSnapshot)
 * @param {string} typeLabel ชื่อชนิดเอกสารภาษาไทย เช่น "ใบเสนอราคา"
 */
export function drawDocument(doc, typeLabel = 'เอกสาร', images = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // ตั้งค่าเริ่มต้นให้ชัดเจน แล้วจากนี้ไม่แตะ textAlign อีกเลย — ตำแหน่งชิดขวา/กึ่งกลาง
  // คิดเองจาก measureText (ดู drawRight/drawCenter ท้ายไฟล์)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const issuer = doc.issuer ?? doc.issuerSnapshot ?? {};
  const items = doc.items ?? [];
  const right = WIDTH - MARGIN;
  const contentWidth = WIDTH - MARGIN * 2;
  let y = MARGIN;

  // ---- หัวเอกสาร ------------------------------------------------------------
  //
  // ฝั่งขวา (ชื่อเอกสาร + เลขที่/วันที่) กว้างเท่าที่เนื้อหาต้องใช้จริง ที่เหลือ
  // เป็นของฝั่งซ้าย (ชื่อและที่อยู่บริษัท) — ไม่ใช่แบ่งครึ่งตายตัว เพราะ
  // "ใบเสร็จรับเงิน/ใบกำกับภาษี" ยาวกว่า "ใบเสนอราคา" เกือบเท่าตัว

  const metaRows = [
    ['เลขที่', doc.docNumber],
    ['วันที่', blankIssueDate(doc) ? BLANK_DATE_TEXT : formatDateTh(doc.issueDate)],
    doc.validUntil ? ['ยืนราคาถึง', formatDateTh(doc.validUntil)] : null,
    doc.dueDate ? ['ครบกำหนด', blankIssueDate(doc) ? BLANK_DATE_TEXT : formatDateTh(doc.dueDate)] : null,
  ].filter(Boolean);

  const metaValueWidth = maxWidth(ctx, metaRows.map(([, v]) => v), font(15));
  const metaLabelWidth = maxWidth(ctx, metaRows.map(([l]) => l), font(15));
  const metaWidth = metaLabelWidth + GAP + metaValueWidth;
  const titleWidth = measure(ctx, typeLabel, font(30, 700));

  // ฝั่งซ้ายได้ที่เหลือ แต่ไม่ต่ำกว่า 40% ของหน้า — ชื่อบริษัทที่เหลือสามตัวอักษร
  // แล้วตามด้วย … ไม่ได้ช่วยใครเลย ถ้าถึงขั้นนั้นให้ชื่อเอกสารเป็นฝ่ายโดนตัดแทน
  const headRightWidth = Math.min(Math.max(titleWidth, metaWidth), contentWidth * 0.6);
  const issuerWidth = Math.max(contentWidth - headRightWidth - GAP, contentWidth * 0.4);

  ctx.fillStyle = INK;
  ctx.font = font(26, 700);
  // ใบเสร็จเงินสดแบบไม่มีหัวบริษัท (lib/pos.js presentForPrint) — ไม่มีชื่อ เหลือแค่ช่องทางติดต่อ
  if (!issuer.plain) ctx.fillText(clip(ctx, issuer.name ?? '-', issuerWidth), MARGIN, y);

  ctx.font = font(15);
  ctx.fillStyle = MUTED;
  let headY = issuer.plain ? y + 4 : y + 36;
  const contact = [issuer.phone ? `โทร. ${issuer.phone}` : null, issuer.plain ? null : issuer.email, issuer.lineOa ? `LINE ${issuer.lineOa}` : null]
    .filter(Boolean)
    .join(' · ');
  for (const line of (issuer.plain
    ? [contact || null]
    : [
        issuer.nameEn,
        issuer.address,
        contact || null,
        issuer.taxId ? `เลขประจำตัวผู้เสียภาษี ${issuer.taxId}${issuer.branchName ? ` (${issuer.branchName})` : ''}` : null,
      ]
  ).filter(Boolean)) {
    ctx.fillText(clip(ctx, line, issuerWidth), MARGIN, headY);
    headY += 22;
  }

  // ชื่อเอกสารและเลขที่ ชิดขวา
  ctx.fillStyle = INK;
  ctx.font = font(30, 700);
  drawRight(ctx, typeLabel, right, y, headRightWidth);

  ctx.font = font(15);
  const metaLabelRight = right - metaValueWidth - GAP;
  let metaY = y + 44;
  for (const [label, value] of metaRows) {
    ctx.fillStyle = MUTED;
    ctx.font = font(15);
    drawRight(ctx, label, metaLabelRight, metaY, headRightWidth - metaValueWidth - GAP);
    ctx.fillStyle = INK;
    drawRight(ctx, String(value), right, metaY, metaValueWidth);
    metaY += 24;
  }

  y = Math.max(headY, metaY) + 20;
  y = rule(ctx, y);

  // ---- ลูกค้า ---------------------------------------------------------------
  ctx.fillStyle = MUTED;
  ctx.font = font(13, 600);
  ctx.fillText('ลูกค้า', MARGIN, y);
  y += 20;

  ctx.fillStyle = INK;
  ctx.font = font(18, 600);
  ctx.fillText(clip(ctx, doc.customerName ?? '-', contentWidth), MARGIN, y);
  y += 26;

  ctx.font = font(15);
  ctx.fillStyle = MUTED;
  for (const line of [
    doc.customerAddress,
    doc.customerTaxId
      ? `เลขประจำตัวผู้เสียภาษี ${doc.customerTaxId}${doc.customerBranch ? ` (${doc.customerBranch})` : ''}`
      : null,
    doc.customerPhone ? `โทร. ${doc.customerPhone}` : null,
    doc.contactPerson ? `ผู้ติดต่อ: ${doc.contactPerson}` : null,
  ].filter(Boolean)) {
    y = wrap(ctx, line, MARGIN, y, contentWidth, 21);
  }

  y += 18;

  // ---- ตารางรายการ ----------------------------------------------------------
  //
  // คิดจากขวาไปซ้าย: คอลัมน์ตัวเลขกว้างเท่าที่ตัวเลขจริงต้องใช้ ที่เหลือทั้งหมด
  // เป็นของชื่อรายการ ซึ่งตัดขึ้นบรรทัดใหม่ได้อยู่แล้ว

  const headFont = font(14, 600);
  const cellFont = font(15);

  const qtyTexts = items.map((i) => Number(i.quantity).toLocaleString('th-TH'));
  const unitTexts = items.map((i) => i.unitLabel ?? '');
  const priceTexts = items.map((i) => formatBaht(i.unitPrice, { symbol: false }));
  const totalTexts = items.map((i) => formatBaht(i.lineTotal, { symbol: false }));

  let qtyW = Math.max(measure(ctx, 'จำนวน', headFont), maxWidth(ctx, qtyTexts, cellFont));
  let unitW = Math.max(measure(ctx, 'หน่วย', headFont), maxWidth(ctx, unitTexts, cellFont));
  let priceW = Math.max(measure(ctx, 'ราคา/หน่วย', headFont), maxWidth(ctx, priceTexts, cellFont));
  let totalW = Math.max(measure(ctx, 'จำนวนเงิน', headFont), maxWidth(ctx, totalTexts, cellFont));

  // เพดานของกลุ่มคอลัมน์ตัวเลข — ชื่อรายการต้องเหลือที่พออ่านได้เสมอ
  // ถ้าฟอนต์กว้างจนเกินเพดาน ให้ย่อทุกคอลัมน์ลงตามสัดส่วนแล้วปล่อยให้ clip() ตัดท้าย
  const numberFieldStart = MARGIN + 48;
  const numbersWidth = qtyW + unitW + priceW + totalW + GAP * 3;
  const numbersMax = (right - 8 - numberFieldStart) * 0.55;
  if (numbersWidth > numbersMax) {
    const k = numbersMax / numbersWidth;
    qtyW *= k;
    unitW *= k;
    priceW *= k;
    totalW *= k;
  }

  const cols = {
    index: MARGIN + 8,
    name: numberFieldStart,
    total: right - 8,
  };
  cols.price = cols.total - totalW - GAP;
  cols.unit = cols.price - priceW - GAP - unitW; // หน่วยชิดซ้าย จึงเก็บตำแหน่งเริ่ม
  cols.qty = cols.unit - GAP;
  const nameWidth = Math.max(cols.qty - qtyW - GAP - cols.name, 120);

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(MARGIN, y, contentWidth, 34);
  ctx.fillStyle = MUTED;
  ctx.font = headFont;
  ctx.fillText('#', cols.index, y + 9);
  drawLeft(ctx, 'รายการ', cols.name, y + 9, nameWidth);
  drawRight(ctx, 'จำนวน', cols.qty, y + 9, qtyW);
  drawLeft(ctx, 'หน่วย', cols.unit, y + 9, unitW);
  drawRight(ctx, 'ราคา/หน่วย', cols.price, y + 9, priceW);
  drawRight(ctx, 'จำนวนเงิน', cols.total, y + 9, totalW);
  y += 34;

  for (const [index, item] of items.entries()) {
    const rowTop = y + 8;
    ctx.fillStyle = INK;
    ctx.font = cellFont;
    ctx.fillText(String(index + 1), cols.index, rowTop);

    ctx.font = font(15, 500);
    let nameBottom = wrap(ctx, item.name, cols.name, rowTop, nameWidth, 21);
    if (item.description) {
      ctx.font = font(13);
      ctx.fillStyle = MUTED;
      // ขึ้นบรรทัดตามที่พิมพ์ไว้ในฟอร์ม (สเปก/ขอบเขตงานหลายบรรทัด) แล้วค่อยตัดคำในแต่ละบรรทัด
      for (const part of String(item.description).split(/\r?\n/)) {
        nameBottom = part.trim() ? wrap(ctx, part, cols.name, nameBottom, nameWidth, 18) : nameBottom + 9;
      }
      ctx.fillStyle = INK;
    }

    ctx.font = cellFont;
    drawRight(ctx, qtyTexts[index], cols.qty, rowTop, qtyW);
    drawLeft(ctx, unitTexts[index], cols.unit, rowTop, unitW);
    drawRight(ctx, priceTexts[index], cols.price, rowTop, priceW);
    drawRight(ctx, totalTexts[index], cols.total, rowTop, totalW);

    y = Math.max(nameBottom, rowTop + 21) + 8;
    y = rule(ctx, y, 0);
  }

  y += 16;

  // ---- ยอดรวม ---------------------------------------------------------------
  const totals = [
    ['รวมเป็นเงิน', formatBaht(doc.subtotal, { symbol: false })],
    Number(doc.discountAmount) > 0 ? ['ส่วนลด', `-${formatBaht(doc.discountAmount, { symbol: false })}`] : null,
    doc.vatMode !== 'none' ? ['ราคาก่อนภาษี', formatBaht(doc.vatBase, { symbol: false })] : null,
    doc.vatMode !== 'none'
      ? [
          `ภาษีมูลค่าเพิ่ม ${Number(doc.vatRate)}%${doc.vatMode === 'inclusive' ? ' (รวมในราคาแล้ว)' : ''}`,
          formatBaht(doc.vatAmount, { symbol: false }),
        ]
      : null,
    ['จำนวนเงินรวมทั้งสิ้น', formatBaht(doc.grandTotal, { symbol: false }), true],
    Number(doc.withholdingAmount) > 0
      ? ['หัก ณ ที่จ่าย', `-${formatBaht(doc.withholdingAmount, { symbol: false })}`]
      : null,
    Number(doc.withholdingAmount) > 0
      ? ['ยอดชำระสุทธิ', formatBaht(doc.netPayable, { symbol: false }), true]
      : null,
    Number(doc.depositAmount) > 0
      ? [`มัดจำ${doc.depositPercent ? ` ${Number(doc.depositPercent)}%` : ''}`, formatBaht(doc.depositAmount, { symbol: false })]
      : null,
    // เงินที่รับแล้วพร้อมวันที่ + ยอดคงเหลือ (lib/sales-received.js)
    ...(receivedSummary(doc)?.rows.map((r) => [r.label, `-${formatBaht(r.amount, { symbol: false })}`]) ?? []),
    receivedSummary(doc) ? ['คงเหลือต้องชำระ', formatBaht(receivedSummary(doc).balance, { symbol: false }), true] : null,
  ].filter(Boolean);

  const totalsValueWidth = Math.max(
    ...totals.map(([, value, strong]) => measure(ctx, value, font(strong ? 17 : 15, strong ? 700 : 400))),
    1
  );
  const totalsLabelWanted = Math.max(
    ...totals.map(([label, , strong]) => measure(ctx, label, font(strong ? 17 : 15, strong ? 700 : 400))),
    1
  );

  // บล็อกยอดรวมกินได้มากสุด 62% ของหน้า ที่เหลือเป็นของหมายเหตุ/เงื่อนไขฝั่งซ้าย
  // — ป้ายกำกับที่ยาวกว่านั้น (เช่น "ภาษีมูลค่าเพิ่ม 7% (รวมในราคาแล้ว)") ถูกตัดท้าย
  // ซึ่งยังอ่านรู้เรื่อง ต่างจากการปล่อยให้ไปทับตัวเลขจนอ่านไม่ออกทั้งคู่
  const totalsWidth = Math.min(totalsLabelWanted + GAP + totalsValueWidth, contentWidth * 0.62);
  const totalsLabelWidth = Math.max(totalsWidth - GAP - totalsValueWidth, 60);
  const totalsLabelRight = right - totalsValueWidth - GAP;

  const totalsTop = y;
  for (const [label, value, strong] of totals) {
    const rowFont = font(strong ? 17 : 15, strong ? 700 : 400);
    ctx.font = rowFont;
    ctx.fillStyle = strong ? INK : MUTED;
    drawRight(ctx, label, totalsLabelRight, y, totalsLabelWidth);
    ctx.fillStyle = INK;
    drawRight(ctx, value, right, y, totalsValueWidth);
    y += strong ? 30 : 24;
  }

  // ---- หมายเหตุ / เงื่อนไข (คอลัมน์ซ้าย เรียงคู่กับยอดรวม) -------------------
  let leftY = totalsTop;
  const leftWidth = Math.max(totalsLabelRight - totalsLabelWidth - GAP - MARGIN, 160);
  for (const [label, text] of [
    doc.notes ? ['หมายเหตุ', doc.notes] : null,
    doc.terms ? ['เงื่อนไข', doc.terms] : null,
    issuer.bankAccountNo
      ? ['ชำระเงินโดยโอนเข้าบัญชี', `${issuer.bankName ?? ''}${issuer.bankBranch ? ` สาขา ${issuer.bankBranch}` : ''} · ${issuer.bankAccountName ?? ''}\nเลขที่บัญชี ${issuer.bankAccountNo}`]
      : null,
  ].filter(Boolean)) {
    ctx.font = font(13, 600);
    ctx.fillStyle = MUTED;
    ctx.fillText(clip(ctx, label, leftWidth), MARGIN, leftY);
    leftY += 20;

    ctx.font = font(14);
    ctx.fillStyle = INK;
    for (const paragraph of String(text).split('\n')) {
      leftY = wrap(ctx, paragraph, MARGIN, leftY, leftWidth, 20);
    }
    leftY += 12;
  }

  y = Math.max(y, leftY) + 24;

  // ---- ลายเซ็น --------------------------------------------------------------
  /**
   * กรอบลายเซ็นสูง 100 px (≈17 มม. ที่ 150 dpi) วางเหนือเส้นเซ็นชื่อ
   *
   * ต้องสูงพอสำหรับลายเซ็นทรงจัตุรัส (320×320) ไม่งั้นมันจะถูกย่อลงเหลือเท่าความสูง
   * ของกรอบแล้วดูเล็กกว่าลายเซ็นแนวนอนมาก ทั้งที่เป็นไฟล์ขนาดเดียวกัน
   *
   * เผื่อที่ให้กรอบด้วย `y + SIGN_BOX_H` — ไม่งั้นเอกสารที่มีรายการยาวจนเนื้อหา
   * ลงมาใกล้ท้ายกระดาษ ลายเซ็นจะไปทับข้อความด้านบน
   */
  const SIGN_BOX_H = 100;
  const signY = Math.max(y + SIGN_BOX_H, HEIGHT - MARGIN - 120);
  const signWidth = Math.min(300, (contentWidth - GAP * 2) / 2);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  const companySignerName = doc.internalSignerName || issuer.authorizedSigner || null;
  for (const [label, name, x, image] of [
    [(CUSTOMER_SIGN[doc.docType] ?? CUSTOMER_SIGN.quotation).role, doc.acceptedByName, MARGIN + 60, images.customer ?? null],
    ['ผู้มีอำนาจลงนาม', companySignerName, right - 60 - signWidth, images.company ?? null],
  ]) {
    // ลายเซ็นวางเหนือเส้น จัดกลางในกรอบสูง 60 px — ไฟล์ลายเซ็นแนวนอนขนาดไหนก็
    // ย่อลงมาพอดีกรอบโดยไม่บิดสัดส่วน (เหมือน object-fit: contain ในหน้าเว็บ)
    if (image) drawContained(ctx, image, x, signY + 38 - SIGN_BOX_H, signWidth, SIGN_BOX_H);

    ctx.beginPath();
    ctx.moveTo(x, signY + 40);
    ctx.lineTo(x + signWidth, signY + 40);
    ctx.stroke();

    ctx.fillStyle = MUTED;
    ctx.font = font(14);
    drawCenter(ctx, label, x + signWidth / 2, signY + 50, signWidth);
    if (name) {
      ctx.fillStyle = INK;
      ctx.font = font(14, 600);
      drawCenter(ctx, name, x + signWidth / 2, signY + 72, signWidth);
    }
  }

  return canvas;
}

/**
 * วาดแล้วสั่งดาวน์โหลดเป็น .jpg
 *
 * เป็น async เพราะต้องรอฟอนต์ก่อน — ผู้เรียกต้อง await ไม่งั้นปุ่มจะเลิกสถานะ
 * "กำลังบันทึก" ตั้งแต่ยังไม่ได้ไฟล์
 */
/**
 * วาดเอกสารเป็นรูป แล้วคืน data URL — ยังไม่บันทึกลงเครื่อง
 *
 * แยกจากการบันทึกเพราะต้องเอาไปแสดงพรีวิวให้ดูก่อน: ไฟล์ที่ส่งให้ลูกค้าแล้ว
 * เอากลับไม่ได้ การเห็นก่อนกดบันทึกจึงจับเรื่องอย่างลายเซ็นไม่ขึ้นหรือข้อความล้น
 * ได้ตั้งแต่ยังไม่ส่ง แทนที่จะไปรู้ตอนลูกค้าทัก
 *
 * ใช้ data URL ไม่ใช่ blob URL — ไม่ต้องมีใครคอย revoke และเอาไปใส่ทั้ง <img>
 * และ href ของลิงก์ดาวน์โหลดได้ด้วยค่าเดียวกัน
 */
export async function renderDocumentJpg(doc, typeLabel) {
  const [, images] = await Promise.all([ensureFonts(), loadSignatures(doc)]);
  const canvas = drawDocument(doc, typeLabel, images);
  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
    width: canvas.width,
    height: canvas.height,
    /** ลายเซ็นขึ้นในรูปหรือเปล่า — หน้าจอเอาไปเตือนได้ถ้าตั้งใจให้มีแต่โหลดไม่สำเร็จ */
    hasCompanySignature: Boolean(images.company),
  };
}

/** บันทึก data URL ที่วาดไว้แล้วลงเครื่อง */
export function saveJpg(dataUrl, filename) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export async function downloadDocumentJpg(doc, typeLabel, filename) {
  const { dataUrl } = await renderDocumentJpg(doc, typeLabel);
  saveJpg(dataUrl, filename ?? `${doc.docNumber ?? 'document'}.jpg`);
}

// ---------- ตัวช่วยวาด ----------

/**
 * โหลดลายเซ็นทั้งสองฝั่งไว้ล่วงหน้า
 *
 * ต้องโหลดก่อนเพราะ drawDocument ทำงานแบบ sync ล้วน (วาดทีเดียวจบ) การใส่
 * await ไว้กลางการวาดจะทำให้ลำดับ y ที่คำนวณไว้ก่อนหน้าใช้ไม่ได้
 *
 * รูปที่โหลดไม่สำเร็จคืน null แล้วเอกสารจะมีแค่เส้นให้เซ็นเหมือนเดิม — ดีกว่าปุ่ม
 * บันทึก JPG พังทั้งปุ่มเพราะไฟล์ลายเซ็นหาย
 *
 * ลายเซ็นของบริษัทมาจาก /api/files/... ซึ่งเป็นโดเมนเดียวกับหน้าเว็บ canvas จึงไม่
 * กลายเป็น tainted และ toDataURL ยังทำงานได้ (ดูเหตุผลข้อ 2 ที่หัวไฟล์)
 */
async function loadSignatures(doc) {
  const issuer = doc.issuer ?? doc.issuerSnapshot ?? {};

  // ลายเซ็นจริงจากผู้บริหารชนะลายเซ็นดิจิทัลเสมอ — กติกาเดียวกับ components/DocumentView.js
  /**
   * `?proxy=1` — ขอไบต์ผ่านเซิร์ฟเวอร์เรา ไม่ให้ redirect ออกไป R2
   *
   * รูปที่โหลดมาต้องไม่ทำให้ canvas เป็น tainted ไม่งั้น toBlob() โยน error ทั้งใบ
   * จึงต้อง crossOrigin='anonymous' — ซึ่งใช้กับ URL ที่ redirect ไปโดเมนที่ไม่ได้
   * ตั้ง CORS ไม่ได้ เบราว์เซอร์จะบล็อกเงียบ ๆ แล้วลายเซ็นหายไปจากไฟล์
   */
  // หน้าลิงก์ลูกค้า (/q/:token) ไม่ได้ล็อกอิน — ใช้รูปลายเซ็นที่ฝังมาแล้ว (companySignatureSrc)
  const companySrc =
    doc.internalSignature ||
    doc.companySignatureSrc ||
    (doc.useDigitalSignature && issuer.signatureKey
      ? `/api/files/${String(issuer.signatureKey).split('/').map(encodeURIComponent).join('/')}?proxy=1`
      : null);

  const [company, customer] = await Promise.all([
    loadImage(companySrc),
    loadImage(viaProxy(doc.acceptedSignature)),
  ]);
  return { company, customer };
}

/**
 * รูปที่เก็บใน /api/files ต้องขอผ่าน proxy — เหตุผลเดียวกับลายเซ็นของบริษัท
 * ค่าที่เป็น data: URL หรือลิงก์ภายนอกปล่อยผ่านตามเดิม
 */
function viaProxy(src) {
  if (!src || !String(src).startsWith('/api/files/')) return src;
  return String(src).includes('?') ? `${src}&proxy=1` : `${src}?proxy=1`;
}

function loadImage(src) {
  if (!src || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    // เผื่อวันหลังย้ายไฟล์ไปโดเมนอื่น — ขอแบบไม่ส่ง cookie จะได้ไม่ทำให้ canvas tainted
    img.crossOrigin = 'anonymous';
    img.src = src;
  });
}

/** วางรูปให้พอดีกรอบโดยไม่บิดสัดส่วน แล้วชิดล่างของกรอบ (ลายเซ็นควรนั่งบนเส้น) */
function drawContained(ctx, image, x, y, boxWidth, boxHeight) {
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  if (!w || !h) return;

  const scale = Math.min(boxWidth / w, boxHeight / h);
  const drawW = w * scale;
  const drawH = h * scale;
  ctx.drawImage(image, x + (boxWidth - drawW) / 2, y + (boxHeight - drawH), drawW, drawH);
}

/**
 * วาดข้อความโดย**คิดตำแหน่งเอง** ไม่พึ่ง ctx.textAlign
 *
 * เหตุผลที่ต้องมี: เบราว์เซอร์บนมือถือบางตัวไม่สนใจค่า ctx.textAlign ที่ตั้งไว้
 * (อาการที่เจอจริง — บน PC ออกมาถูก แต่บนมือถือทุกอย่างที่ควรชิดขวากลายเป็นชิดซ้าย
 * แล้ววิ่งเลยขอบกระดาษไปจนโดนตัด ส่วนป้ายกำกับกับตัวเลขทับกันเป็นก้อนเดียว)
 *
 * measureText ใช้ได้ทุกเบราว์เซอร์และเราต้องเรียกมันอยู่แล้วเพื่อคิดความกว้างคอลัมน์
 * — เอาค่าที่วัดได้มาลบออกจากขอบขวาเองจึงได้ผลเหมือนกันทุกเครื่อง ไม่ต้องเชื่อ
 * ว่าเบราว์เซอร์จะทำ textAlign ให้ถูก
 *
 * ทุกตัวรับ maxWidth เพื่อตัดด้วย … ก่อนวัด — ตำแหน่งที่คำนวณจึงตรงกับสิ่งที่วาดจริง
 */
function drawRight(ctx, text, rightX, y, maxWidth) {
  const value = maxWidth == null ? String(text ?? '') : clip(ctx, text, maxWidth);
  ctx.fillText(value, rightX - ctx.measureText(value).width, y);
}

function drawLeft(ctx, text, x, y, maxWidth) {
  ctx.fillText(maxWidth == null ? String(text ?? '') : clip(ctx, text, maxWidth), x, y);
}

function drawCenter(ctx, text, centerX, y, maxWidth) {
  const value = maxWidth == null ? String(text ?? '') : clip(ctx, text, maxWidth);
  ctx.fillText(value, centerX - ctx.measureText(value).width / 2, y);
}

/** ความกว้างของข้อความด้วยฟอนต์ที่ระบุ (เปลี่ยน ctx.font ทิ้งไว้ ผู้เรียกต้องตั้งใหม่ก่อนวาด) */
function measure(ctx, text, fontSpec) {
  ctx.font = fontSpec;
  return ctx.measureText(String(text ?? '')).width;
}

/** ความกว้างของข้อความที่ยาวที่สุดในชุด */
function maxWidth(ctx, texts, fontSpec) {
  ctx.font = fontSpec;
  let max = 0;
  for (const text of texts) {
    const w = ctx.measureText(String(text ?? '')).width;
    if (w > max) max = w;
  }
  return max;
}

/** เส้นคั่นแนวนอน คืนตำแหน่ง y ถัดไป */
function rule(ctx, y, gap = 12) {
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(MARGIN, y + 0.5);
  ctx.lineTo(WIDTH - MARGIN, y + 0.5);
  ctx.stroke();
  return y + gap;
}

/** ตัดข้อความให้พอดีความกว้าง แล้วเติม … ถ้าเกิน */
function clip(ctx, text, maxWidth) {
  const value = String(text ?? '');
  if (ctx.measureText(value).width <= maxWidth) return value;

  let cut = value;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

/**
 * ขึ้นบรรทัดใหม่เมื่อเกินความกว้าง คืนตำแหน่ง y ถัดไป
 *
 * ตัดตามช่องว่างก่อน ถ้าคำเดียวยาวเกินบรรทัด (ภาษาไทยไม่มีช่องว่างระหว่างคำ)
 * จึงค่อยตัดกลางคำทีละตัวอักษร — ไม่สวยเท่าการตัดคำจริง แต่ไม่ต้องแบก
 * พจนานุกรมตัดคำภาษาไทยมาไว้ในหน้าเว็บเพื่อฟีเจอร์เดียว
 */
function wrap(ctx, text, x, y, maxWidth, lineHeight) {
  const value = String(text ?? '');
  if (!value) return y;

  let line = '';
  let cursor = y;

  const flush = () => {
    if (!line) return;
    ctx.fillText(line, x, cursor);
    cursor += lineHeight;
    line = '';
  };

  for (const chunk of value.split(/(\s+)/)) {
    if (ctx.measureText(line + chunk).width <= maxWidth) {
      line += chunk;
      continue;
    }
    flush();

    let rest = chunk.trimStart();
    while (ctx.measureText(rest).width > maxWidth) {
      let take = rest.length;
      while (take > 1 && ctx.measureText(rest.slice(0, take)).width > maxWidth) take -= 1;
      ctx.fillText(rest.slice(0, take), x, cursor);
      cursor += lineHeight;
      rest = rest.slice(take);
    }
    line = rest;
  }

  flush();
  return cursor;
}

// ---------- สัญญาเช่ารถพร้อมคนขับ ----------

/**
 * วาดสัญญาเป็นรูป — คนละแบบกับเอกสารขาย จึงเป็นตัววาดของตัวเอง
 *
 * สัญญาเป็นข้อความล้วนเรียงต่อกัน (หัวเอกสาร → ข้อมูลการเช่า → เงื่อนไขเป็นข้อ ๆ →
 * ข้อความรับทราบ → ลายเซ็น) ไม่มีตารางราคาเหมือนใบเสนอราคา การยัดสองแบบไว้ใน
 * ฟังก์ชันเดียวจะกลายเป็นโค้ดที่เต็มไปด้วย if ของสองเอกสารที่ไม่เกี่ยวกันเลย
 *
 * เนื้อหายาวเกินหนึ่งหน้าได้ — ผ้าใบจึงสูงตามเนื้อหาจริง ไม่ล็อกที่ A4 หน้าเดียว
 * แล้วปล่อยให้ข้อความล้นหาย (วัดความสูงรอบแรกก่อน แล้วค่อยวาดจริง)
 */
export function drawContract(contract) {
  const measurePass = renderContract(null, contract, 0);
  const height = Math.max(HEIGHT, Math.ceil(measurePass) + MARGIN);

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.textBaseline = 'alphabetic';

  renderContract(ctx, contract, 0);
  return canvas;
}

/**
 * วาด (หรือแค่วัดความสูง เมื่อ ctx เป็น null) — เขียนครั้งเดียวใช้สองรอบ
 *
 * ถ้าแยกโค้ดวัดกับโค้ดวาด ทั้งสองจะค่อย ๆ เพี้ยนจากกันทุกครั้งที่แก้เลย์เอาต์
 * แล้วผลลัพธ์คือรูปที่ตัดท้ายหรือมีที่ว่างเกินโดยไม่มีใครรู้ว่าทำไม
 */
function renderContract(ctx, contract, _unused) {
  /** ตัววัดต้องมี ctx จริงเสมอ — วัดข้อความจากผ้าใบชั่วคราวตอนรอบวัด */
  const gc = ctx ?? document.createElement('canvas').getContext('2d');
  const draw = Boolean(ctx);
  const right = WIDTH - MARGIN;
  const contentWidth = right - MARGIN;
  let y = MARGIN + 10;

  const issuer = contract.issuer ?? {};
  const label = (v) => (v == null || v === '' ? '—' : String(v));

  // ---- หัวเอกสาร ----
  gc.fillStyle = INK;
  gc.font = font(30, 700);
  if (draw) drawCenter(gc, issuer.legalName || issuer.name || 'สัญญาเช่ารถพร้อมคนขับ', WIDTH / 2, y, contentWidth);
  y += 40;

  gc.font = font(17);
  gc.fillStyle = MUTED;
  for (const line of [
    issuer.address,
    // สาขาต่อท้ายเลขผู้เสียภาษี — รูปแบบเดียวกับหัวเอกสารขายและหน้าจอ
    [
      issuer.taxId
        ? `เลขประจำตัวผู้เสียภาษี ${issuer.taxId}${issuer.branchName ? ` (${issuer.branchName})` : ''}`
        : null,
      issuer.phone ? `โทร ${issuer.phone}` : null,
    ]
      .filter(Boolean)
      .join('  ·  '),
  ].filter(Boolean)) {
    const next = draw
      ? wrap(gc, line, MARGIN, y, contentWidth, 26)
      : y + 26 * Math.max(1, Math.ceil(gc.measureText(line).width / contentWidth));
    // wrap() คืนตำแหน่งบรรทัดถัดไป — รอบวัดคำนวณเองด้วยสูตรเดียวกันโดยประมาณ
    y = draw ? next : next;
  }

  y += 14;
  gc.fillStyle = INK;
  gc.font = font(21, 700);
  y = drawWrapped(gc, draw, contract.terms?.title ?? 'เงื่อนไขและข้อตกลงการใช้บริการเช่ารถพร้อมคนขับ', MARGIN, y, contentWidth, 30, 'center');
  y += 10;
  if (draw) rule(gc, y);
  y += 24;

  // ---- ข้อมูลการเช่า ----
  gc.font = font(17);
  const fields = [
    ['ผู้เช่า / ผู้ใช้บริการ', label(contract.customerName)],
    ['ประเภทการเดินทาง', label(contract.contractTypeLabel)],
    ['ช่วงวันที่เช่า', label(contract.rentalLabel)],
    ['จุดรับ', label(contract.pickupLocation)],
  ];
  for (const [k, v] of fields) {
    gc.fillStyle = MUTED;
    if (draw) drawLeft(gc, k, MARGIN, y, 200);
    gc.fillStyle = INK;
    y = drawWrapped(gc, draw, v, MARGIN + 210, y, contentWidth - 210, 26);
    y += 6;
  }

  y += 12;

  // ---- เงื่อนไขเป็นหมวด ----
  for (const section of contract.terms?.sections ?? []) {
    gc.fillStyle = INK;
    gc.font = font(18, 700);
    y = drawWrapped(gc, draw, section.heading, MARGIN, y, contentWidth, 28);
    y += 6;

    gc.font = font(16);
    (section.items ?? []).forEach((item, i) => {
      gc.fillStyle = MUTED;
      if (draw) drawLeft(gc, `${i + 1}.`, MARGIN + 8, y, 30);
      gc.fillStyle = INK;
      y = drawWrapped(gc, draw, item, MARGIN + 40, y, contentWidth - 40, 25);
      y += 5;
    });
    y += 14;
  }

  // ---- ข้อความรับทราบ ----
  if (contract.terms?.acknowledgement) {
    if (draw) rule(gc, y);
    y += 22;
    gc.font = font(16);
    gc.fillStyle = INK;
    y = drawWrapped(gc, draw, contract.terms.acknowledgement, MARGIN, y, contentWidth, 25);
    y += 24;
  }

  // ---- ลายเซ็นท้ายเอกสาร ----
  const signBoxH = 110;
  if (draw && contract.signatureImage) {
    drawContained(gc, contract.signatureImage, WIDTH / 2 - 150, y, 300, signBoxH);
  }
  y += signBoxH + 8;

  if (draw) {
    gc.strokeStyle = LINE;
    gc.beginPath();
    gc.moveTo(WIDTH / 2 - 150, y);
    gc.lineTo(WIDTH / 2 + 150, y);
    gc.stroke();
  }
  y += 28;

  gc.font = font(17, 600);
  gc.fillStyle = INK;
  if (draw) drawCenter(gc, label(contract.customerName), WIDTH / 2, y, contentWidth);
  y += 26;

  gc.font = font(15);
  gc.fillStyle = MUTED;
  for (const line of [
    'ผู้เช่า / ผู้ใช้บริการ',
    contract.signedAtLabel ? `เซ็นเมื่อ ${contract.signedAtLabel}` : null,
    contract.witnessedBy ? `พยาน: ${contract.witnessedBy}` : null,
    contract.termsVersion ? `เงื่อนไขเวอร์ชัน ${contract.termsVersion}` : null,
  ].filter(Boolean)) {
    if (draw) drawCenter(gc, line, WIDTH / 2, y, contentWidth);
    y += 23;
  }

  return y + MARGIN;
}

/**
 * วาดข้อความที่อาจยาวหลายบรรทัด แล้วคืนตำแหน่ง y ถัดไป
 *
 * ต้องคืนค่าเดียวกันทั้งรอบวัดและรอบวาด ไม่งั้นความสูงของผ้าใบกับเนื้อหาจะไม่ตรงกัน
 * — จึงคำนวณจำนวนบรรทัดด้วยตรรกะเดียวกันทั้งสองรอบ แล้วค่อยตัดสินว่าจะวาดจริงไหม
 */
function drawWrapped(gc, draw, text, x, y, width, lineHeight, align = 'left') {
  const value = String(text ?? '');
  if (!value) return y;

  const lines = [];
  let line = '';
  for (const chunk of value.split(/(\s+)/)) {
    if (gc.measureText(line + chunk).width <= width) {
      line += chunk;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    // คำเดียวยาวเกินบรรทัด (ภาษาไทยไม่มีช่องว่างระหว่างคำ) — ตัดทีละตัวอักษร
    for (const ch of chunk) {
      if (gc.measureText(line + ch).width > width) {
        lines.push(line);
        line = '';
      }
      line += ch;
    }
  }
  if (line.trim()) lines.push(line);

  let cursor = y;
  for (const l of lines) {
    if (draw) {
      if (align === 'center') drawCenter(gc, l.trim(), WIDTH / 2, cursor, width);
      else drawLeft(gc, l, x, cursor, width);
    }
    cursor += lineHeight;
  }
  return cursor;
}

/** วาดสัญญาแล้วคืน data URL — คู่กับ renderDocumentJpg() ของเอกสารขาย */
export async function renderContractJpg(contract) {
  const [, signatureImage] = await Promise.all([ensureFonts(), loadImage(contract.signature)]);
  const canvas = drawContract({ ...contract, signatureImage });
  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
    width: canvas.width,
    height: canvas.height,
  };
}
