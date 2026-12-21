import { formatBaht, formatDateTh } from '@/lib/thai';
import { bahtText, SALES_DOC_TYPES, CUSTOMER_SIGN, blankIssueDate, BLANK_DATE_TEXT } from '@/lib/tax';
import { photoUrl } from '@/lib/photos';
import { receivedSummary } from '@/lib/sales-received';

/**
 * เอกสารขายในรูปแบบกระดาษ A4 — ใช้ร่วมกันทั้ง 3 ที่:
 *   - หน้าดูรายละเอียดในระบบ
 *   - หน้าพิมพ์ / บันทึกเป็น PDF (/sales/:id/print)
 *   - ลิงก์สาธารณะที่ลูกค้าเปิดเพื่อเซ็นรับ (/q/:token)
 *
 * ใช้คอมโพเนนต์เดียวกันทั้งหมด เอกสารที่ลูกค้าเห็นจึงตรงกับที่เราเห็นเป๊ะ ๆ
 * ไม่ต้องมีเทมเพลตแยกที่ค่อย ๆ ไม่ตรงกันเมื่อเวลาผ่านไป
 *
 * PDF ทำโดยสั่งพิมพ์จากเบราว์เซอร์ (window.print → Save as PDF) ไม่ได้ใช้ไลบรารี
 * ฝั่งเซิร์ฟเวอร์ เพราะการเรนเดอร์ฟอนต์ไทยพร้อมสระ–วรรณยุกต์ให้ถูกต้อง
 * เบราว์เซอร์ทำได้ดีกว่าและไม่ต้องแบก headless browser ไว้บนเซิร์ฟเวอร์
 */
/**
 * @param {{ warranty?: { svg: string, url: string } | null }} props warranty = QR หน้ารับประกัน (lib/warranty.js) — บิลขายเท่านั้น
 */
export default function DocumentView({ doc, signature, warranty = null }) {
  const meta = SALES_DOC_TYPES[doc.docType] ?? { labelTh: 'เอกสาร', labelEn: 'Document' };
  const issuer = doc.issuer ?? doc.issuerSnapshot ?? {};
  const showVat = doc.vatMode !== 'none';
  const companySign = resolveCompanySignature(doc, issuer);
  const received = receivedSummary(doc);

  /**
   * ส่วนลดต้องเห็นบนเอกสาร — ไม่ใช่ซ่อนอยู่ในราคาสุทธิของบรรทัด
   *
   * เดิมช่อง "จำนวนเงิน" แสดงยอดหลังหักส่วนลดรายการแล้ว (5,000 ลด 2,000 ขึ้นเป็น 3,000)
   * ลูกค้าจึงไม่เห็นว่าได้ส่วนลด (เจอจริง: INV-2569-0081) — แสดงราคาเต็มในบรรทัด
   * แล้วรวมส่วนลดไว้ในส่วนสรุปก่อนยอดรวม ตัวเลขที่บันทึกไว้ไม่เปลี่ยน แค่วิธีแสดง
   * (ยอดสุทธิของบรรทัด = จำนวน × ราคา − ส่วนลด ตาม lineTotalOf ใน lib/tax.js)
   */
  const items = doc.items ?? [];
  const grossOf = (item) => Math.round(Number(item.quantity ?? 0) * Number(item.unitPrice ?? 0) * 100) / 100;
  const lineDiscount = Math.round(items.reduce((sum, i) => sum + Number(i.discountAmount ?? 0), 0) * 100) / 100;
  const billDiscount = Number(doc.discountAmount ?? 0);
  const grossSubtotal = Math.round((Number(doc.subtotal ?? 0) + lineDiscount) * 100) / 100;

  return (
    <article className="doc-sheet">
      {/* ---------- หัวเอกสาร ---------- */}
      <header className="doc-head">
        {/* ใบเสร็จเงินสดแบบไม่มีหัวบริษัท (lib/pos.js presentForPrint) — เหลือแค่ช่องทางติดต่อ */}
        {issuer.plain ? (
        <div className="doc-issuer">
          <p>
            {issuer.phone ? <>โทร. {issuer.phone}</> : null}
            {issuer.phone && issuer.lineOa ? ' · ' : null}
            {issuer.lineOa ? <>LINE {issuer.lineOa}</> : null}
          </p>
        </div>
        ) : (
        <div className="doc-issuer">
          <h1>{issuer.name ?? '-'}</h1>
          {issuer.nameEn ? <p className="doc-issuer-en">{issuer.nameEn}</p> : null}
          {issuer.address ? <p>{issuer.address}</p> : null}
          <p>
            {issuer.phone ? <>โทร. {issuer.phone}</> : null}
            {issuer.email ? <> · {issuer.email}</> : null}
            {issuer.lineOa ? <> · LINE {issuer.lineOa}</> : null}
          </p>
          {issuer.taxId ? (
            <p>
              เลขประจำตัวผู้เสียภาษี {issuer.taxId}
              {issuer.branchName ? ` (${issuer.branchName})` : ''}
            </p>
          ) : null}
        </div>
        )}

        <div className="doc-title">
          <h2>{meta.labelTh}</h2>
          <p className="doc-title-en">{meta.labelEn}</p>
          <dl>
            <div>
              <dt>เลขที่</dt>
              <dd className="tnum">{doc.docNumber}</dd>
            </div>
            <div>
              <dt>วันที่</dt>
              {/* เว้นวันที่ไว้เขียนเอง — ครบกำหนดก็ว่างด้วย เพราะนับจากวันที่ที่ยังไม่รู้ */}
              <dd>{blankIssueDate(doc) ? BLANK_DATE_TEXT : formatDateTh(doc.issueDate)}</dd>
            </div>
            {doc.validUntil ? (
              <div>
                <dt>ยืนราคาถึง</dt>
                <dd>{formatDateTh(doc.validUntil)}</dd>
              </div>
            ) : null}
            {doc.dueDate ? (
              <div>
                <dt>ครบกำหนด</dt>
                <dd>{blankIssueDate(doc) ? BLANK_DATE_TEXT : formatDateTh(doc.dueDate)}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      </header>

      {/* ---------- ลูกค้า ---------- */}
      <section className="doc-customer">
        <p className="doc-label">ลูกค้า</p>
        <p className="doc-customer-name">{doc.customerName}</p>
        {doc.customerAddress ? <p>{doc.customerAddress}</p> : null}
        {/* สาขามีความหมายเฉพาะลูกค้าที่มีเลขผู้เสียภาษี (นิติบุคคล · ใบกำกับภาษี) —
            ลูกค้าบุคคลทั่วไปที่ไม่มีเลขภาษีไม่ต้องขึ้น "(สำนักงานใหญ่)" ใต้ชื่อ
            (เดิมฟอร์มเติมค่านี้ให้เองทุกใบ ใบเก่าจึงมีค้างอยู่ — เจอจริง: INV-2569-0081) */}
        {doc.customerTaxId ? (
          <p>
            เลขประจำตัวผู้เสียภาษี {doc.customerTaxId}
            {doc.customerBranch ? ` (${doc.customerBranch})` : ''}
          </p>
        ) : null}
        {doc.contactPerson ? <p>ผู้ติดต่อ: {doc.contactPerson}</p> : null}
      </section>

      {/* ---------- รายการ ----------
          หน้ากระดาษย่อลงมาพอดีจอมือถือได้ แต่ตารางหกคอลัมน์ย่อตามไม่ได้ —
          ตัวเลขจะถูกบีบจนขึ้นบรรทัดใหม่ทีละตัว จึงให้เลื่อนแนวนอนแทน
          (ตอนพิมพ์กระดาษกว้างพอ กรอบเลื่อนจะถูกยกเลิกใน @media print) */}
      <div className="doc-table-wrap">
      <table className="doc-table">
        <thead>
          <tr>
            <th style={{ width: '2.5rem' }}>#</th>
            <th>รายการ</th>
            <th style={{ width: '5rem' }} className="num">จำนวน</th>
            <th style={{ width: '4.5rem' }}>หน่วย</th>
            <th style={{ width: '7rem' }} className="num">ราคา/หน่วย</th>
            <th style={{ width: '7.5rem' }} className="num">จำนวนเงิน</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={item.id ?? index}>
              <td className="tnum">{index + 1}</td>
              <td>
                <span className="doc-item-name">{item.name}</span>
                {item.description ? <span className="doc-item-desc">{item.description}</span> : null}
                {Number(item.discountAmount) > 0 ? (
                  <span className="doc-item-desc">ส่วนลด {formatBaht(item.discountAmount, { symbol: false })} บาท</span>
                ) : null}
              </td>
              <td className="num tnum">{Number(item.quantity).toLocaleString('th-TH')}</td>
              <td>{item.unitLabel}</td>
              <td className="num tnum">{formatBaht(item.unitPrice, { symbol: false })}</td>
              <td className="num tnum">{formatBaht(grossOf(item), { symbol: false })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      {/* ---------- ยอดรวม ---------- */}
      <section className="doc-summary">
        <div className="doc-summary-left">
          <p className="doc-label">จำนวนเงินเป็นตัวอักษร</p>
          <p className="doc-bahttext">({bahtText(doc.netPayable ?? doc.grandTotal)})</p>

          {doc.notes ? (
            <>
              <p className="doc-label doc-mt">หมายเหตุ</p>
              <p className="doc-note">{doc.notes}</p>
            </>
          ) : null}

          {issuer.bankAccountNo ? (
            <>
              <p className="doc-label doc-mt">ชำระเงินโดยโอนเข้าบัญชี</p>
              <p className="doc-note">
                {issuer.bankName}
                {issuer.bankBranch ? ` สาขา ${issuer.bankBranch}` : ''} · {issuer.bankAccountName}
                <br />
                เลขที่บัญชี <span className="tnum">{issuer.bankAccountNo}</span>
              </p>
            </>
          ) : null}
        </div>

        <dl className="doc-totals">
          <div>
            <dt>รวมเป็นเงิน</dt>
            <dd className="tnum">{formatBaht(grossSubtotal, { symbol: false })}</dd>
          </div>
          {lineDiscount > 0 ? (
            <div>
              <dt>ส่วนลด{billDiscount > 0 ? 'รายการ' : ''}</dt>
              <dd className="tnum">-{formatBaht(lineDiscount, { symbol: false })}</dd>
            </div>
          ) : null}
          {billDiscount > 0 ? (
            <div>
              <dt>ส่วนลด{lineDiscount > 0 ? 'ท้ายบิล' : ''}</dt>
              <dd className="tnum">-{formatBaht(billDiscount, { symbol: false })}</dd>
            </div>
          ) : null}
          {lineDiscount + billDiscount > 0 ? (
            <div>
              <dt>ยอดหลังหักส่วนลด</dt>
              <dd className="tnum">{formatBaht(grossSubtotal - lineDiscount - billDiscount, { symbol: false })}</dd>
            </div>
          ) : null}
          {showVat ? (
            <>
              <div>
                <dt>ราคาก่อนภาษี</dt>
                <dd className="tnum">{formatBaht(doc.vatBase, { symbol: false })}</dd>
              </div>
              <div>
                <dt>
                  ภาษีมูลค่าเพิ่ม {Number(doc.vatRate)}%
                  {doc.vatMode === 'inclusive' ? ' (รวมในราคาแล้ว)' : ''}
                </dt>
                <dd className="tnum">{formatBaht(doc.vatAmount, { symbol: false })}</dd>
              </div>
            </>
          ) : null}
          <div className="doc-total-row">
            <dt>จำนวนเงินรวมทั้งสิ้น</dt>
            <dd className="tnum">{formatBaht(doc.grandTotal, { symbol: false })}</dd>
          </div>
          {Number(doc.withholdingAmount) > 0 ? (
            <>
              <div>
                <dt>หัก ณ ที่จ่าย</dt>
                <dd className="tnum">-{formatBaht(doc.withholdingAmount, { symbol: false })}</dd>
              </div>
              <div className="doc-total-row">
                <dt>ยอดชำระสุทธิ</dt>
                <dd className="tnum">{formatBaht(doc.netPayable, { symbol: false })}</dd>
              </div>
            </>
          ) : null}
          {Number(doc.depositAmount) > 0 ? (
            <div>
              <dt>มัดจำ {doc.depositPercent ? `${Number(doc.depositPercent)}%` : ''}</dt>
              <dd className="tnum">{formatBaht(doc.depositAmount, { symbol: false })}</dd>
            </div>
          ) : null}
          {/* เงินที่รับแล้ว (มัดจำ/งวด) พร้อมวันที่ — ลูกค้าเห็นว่าจ่ายไปเมื่อไรและเหลือเท่าไร */}
          {received ? (
            <>
              {received.rows.map((r, i) => (
                <div key={i}>
                  <dt>{r.label}</dt>
                  <dd className="tnum">-{formatBaht(r.amount, { symbol: false })}</dd>
                </div>
              ))}
              <div className="doc-total-row">
                <dt>คงเหลือต้องชำระ</dt>
                <dd className="tnum">{formatBaht(received.balance, { symbol: false })}</dd>
              </div>
            </>
          ) : null}
        </dl>
      </section>

      {/* ---------- เงื่อนไข ---------- */}
      {doc.terms ? (
        <section className="doc-terms">
          <p className="doc-label">เงื่อนไข</p>
          <p>{doc.terms}</p>
        </section>
      ) : null}

      {/* ---------- QR ใบรับประกัน (บิลขาย) ---------- */}
      {warranty?.svg ? (
        <section className="doc-warranty">
          <span
            className="doc-warranty-qr"
            // SVG จากไลบรารี qrcode ที่สร้างจากลิงก์ของระบบเอง ไม่มีข้อความจากผู้ใช้
            dangerouslySetInnerHTML={{ __html: warranty.svg }}
          />
          <div>
            <p className="doc-label">ใบรับประกันสินค้า</p>
            <p>สแกน QR เพื่อดูรูปใบรับประกันและแจ้งเคลมสินค้าได้ตลอด</p>
          </div>
        </section>
      ) : null}

      {/* ---------- ลายเซ็น ---------- */}
      <footer className="doc-signs">
        <div className="doc-sign">
          <div className="doc-sign-box">
            {signature?.customer ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={signature.customer} alt="ลายเซ็นลูกค้า" />
            ) : null}
          </div>
          <p className="doc-sign-line">
            {(CUSTOMER_SIGN[doc.docType] ?? CUSTOMER_SIGN.quotation).role}
            {signature?.customerName ? <span className="doc-sign-name">{signature.customerName}</span> : null}
            {signature?.customerDate ? (
              <span className="doc-sign-date">วันที่ {formatDateTh(signature.customerDate)}</span>
            ) : null}
          </p>
        </div>

        <div className="doc-sign">
          <div className="doc-sign-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {companySign.src ? <img src={companySign.src} alt="ลายเซ็นผู้มีอำนาจลงนาม" /> : null}
          </div>
          <p className="doc-sign-line">
            ผู้มีอำนาจลงนาม
            {companySign.name ? <span className="doc-sign-name">{companySign.name}</span> : null}
            {companySign.position ? <span className="doc-sign-date">{companySign.position}</span> : null}
            {companySign.date ? (
              <span className="doc-sign-date">วันที่ {formatDateTh(companySign.date)}</span>
            ) : null}
          </p>
        </div>
      </footer>
    </article>
  );
}

/**
 * ลายเซ็นฝั่งบริษัทที่จะขึ้นบนเอกสารใบนี้
 *
 * ลำดับความสำคัญ:
 *   1. **ลายเซ็นจริงจากผู้บริหาร** ที่กดเซ็นผ่านลิงก์ — มีชื่อคนเซ็นและวันที่กำกับ
 *      หนักแน่นกว่าไฟล์ที่แปะอัตโนมัติ จึงชนะเสมอแม้จะติ๊กลายเซ็นดิจิทัลไว้ด้วย
 *   2. **ลายเซ็นดิจิทัลของบริษัท** เมื่อคนออกเอกสารติ๊กเลือกไว้ที่ใบนี้
 *   3. ไม่มีอะไร — เว้นช่องว่างไว้ให้เซ็นด้วยปากกาบนกระดาษเหมือนเดิม
 *
 * ไฟล์ลายเซ็นอ่านจาก issuerSnapshot ของใบนั้น ไม่ใช่จากข้อมูลบริษัทปัจจุบัน —
 * เอกสารที่ออกไปแล้วต้องหน้าตาคงเดิม แม้บริษัทจะเปลี่ยนผู้มีอำนาจลงนามภายหลัง
 */
function resolveCompanySignature(doc, issuer) {
  if (doc.internalSignature) {
    return {
      src: doc.internalSignature,
      name: doc.internalSignerName || issuer.authorizedSigner || null,
      position: doc.internalSignerPosition || issuer.signerPosition || null,
      date: doc.internalSignedAt ?? null,
    };
  }

  return {
    // หน้าสาธารณะ (ผู้เปิดไม่ได้ล็อกอิน) ส่งรูปที่ฝังมาแล้วใน companySignatureSrc — ดู inlineImage
    src: doc.useDigitalSignature
      ? (doc.companySignatureSrc ?? (issuer.signatureKey ? photoUrl(issuer.signatureKey) : null))
      : null,
    name: issuer.authorizedSigner ?? null,
    position: issuer.signerPosition ?? null,
    date: null,
  };
}
