/**
 * e-Tax Invoice — สร้างไฟล์ XML ตามโครง ETDA (มาตรฐาน ขอ. 3-2560)
 *
 * **ขอบเขตที่ทำได้จริงในระบบนี้:** สร้างไฟล์ XML ที่มีข้อมูลครบตามโครงสร้าง
 * เพื่อส่งต่อให้ผู้ให้บริการ e-Tax (Service Provider) หรือระบบของกรมสรรพากร
 *
 * **สิ่งที่ระบบนี้ทำแทนไม่ได้:** การลงลายมือชื่อดิจิทัล (XML Digital Signature)
 * ต้องใช้ใบรับรองอิเล็กทรอนิกส์ที่ออกโดย CA ที่สรรพากรรับรอง ซึ่งเก็บอยู่ใน HSM
 * หรือ token ของบริษัท — ระบบหลังบ้านไม่ควรถือกุญแจนั้นไว้เอง ไฟล์ที่ได้จากที่นี่
 * จึงเป็น "ไฟล์ก่อนเซ็น" ที่เอาไปเซ็นและนำส่งด้วยเครื่องมือของผู้ให้บริการต่อ
 *
 * ตัวเลขทุกตัวถูกจัดรูปเป็นทศนิยม 2 ตำแหน่งเสมอ และวันที่เป็น ISO (ค.ศ.)
 * ตามที่สคีมากำหนด — ไม่ใช่ พ.ศ. แบบที่แสดงบนหน้าจอ
 */

// นามสกุลไฟล์เขียนเต็มเพื่อให้สคริปต์ตรวจที่รันด้วย Node ตรง ๆ import ได้
import { SALES_DOC_TYPES } from './tax.js';

/** รหัสประเภทเอกสารตามมาตรฐาน ETDA */
export const ETAX_TYPE_CODE = {
  invoice: '388', // ใบแจ้งหนี้/ใบกำกับภาษี
  tax_invoice: '388',
  receipt_tax_invoice: 'T03', // ใบเสร็จรับเงิน/ใบกำกับภาษี
  receipt: 'T01', // ใบรับ
  credit_note: '81', // ใบลดหนี้
  quotation: null, // ใบเสนอราคาไม่ใช่เอกสารภาษี
};

/** เอกสารชนิดนี้ออก e-Tax ได้ไหม */
export function canIssueEtax(doc, company) {
  if (!doc) return { ok: false, reason: 'ไม่พบเอกสาร' };
  if (!ETAX_TYPE_CODE[doc.docType]) {
    return { ok: false, reason: `${SALES_DOC_TYPES[doc.docType]?.labelTh ?? doc.docType}ไม่ใช่เอกสารภาษี จึงออก e-Tax ไม่ได้` };
  }
  if (!company?.vatRegistered) {
    return { ok: false, reason: 'บริษัทนี้ยังไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงออกใบกำกับภาษีอิเล็กทรอนิกส์ไม่ได้' };
  }
  if (!company?.taxId) return { ok: false, reason: 'ยังไม่ได้กรอกเลขประจำตัวผู้เสียภาษีของบริษัท (ตั้งค่า > ข้อมูลบริษัท)' };
  if (!doc.customerTaxId) {
    return { ok: false, reason: 'ใบกำกับภาษีต้องมีเลขประจำตัวผู้เสียภาษีของลูกค้า — เพิ่มในเอกสารก่อน' };
  }
  return { ok: true, reason: null };
}

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const money = (value) => Number(value ?? 0).toFixed(2);
const isoDate = (value) => new Date(value ?? Date.now()).toISOString().slice(0, 10);

/** ที่อยู่แบบบรรทัดเดียวสำหรับใส่ในแท็ก LineOne */
function addressOf(source) {
  return [source?.addressLine, source?.subDistrict, source?.district, source?.province, source?.postalCode]
    .filter(Boolean)
    .join(' ');
}

/**
 * สร้าง XML ของเอกสารหนึ่งใบ
 *
 * @param {object} doc เอกสารพร้อม items
 * @param {object} company โปรไฟล์บริษัทผู้ออก
 * @returns {string} XML
 */
export function buildEtaxXml(doc, company) {
  const typeCode = ETAX_TYPE_CODE[doc.docType] ?? '388';
  const items = doc.items ?? [];

  const lines = items
    .map((item, index) => {
      const quantity = Number(item.quantity ?? 1);
      const unitPrice = Number(item.unitPrice ?? 0);
      const lineTotal = Number(item.lineTotal ?? quantity * unitPrice);
      return `
      <IncludedSupplyChainTradeLineItem>
        <AssociatedDocumentLineDocument>
          <LineID>${index + 1}</LineID>
        </AssociatedDocumentLineDocument>
        <SpecifiedTradeProduct>
          <Name>${esc(item.name)}</Name>
          ${item.description ? `<Description>${esc(item.description)}</Description>` : ''}
        </SpecifiedTradeProduct>
        <SpecifiedLineTradeAgreement>
          <NetPriceProductTradePrice>
            <ChargeAmount currencyID="THB">${money(unitPrice)}</ChargeAmount>
          </NetPriceProductTradePrice>
        </SpecifiedLineTradeAgreement>
        <SpecifiedLineTradeDelivery>
          <BilledQuantity unitCode="${esc(item.unitLabel || 'EA')}">${quantity}</BilledQuantity>
        </SpecifiedLineTradeDelivery>
        <SpecifiedLineTradeSettlement>
          <ApplicableTradeTax>
            <TypeCode>VAT</TypeCode>
            <CategoryCode>${item.isVatExempt ? 'E' : 'S'}</CategoryCode>
            <RateApplicablePercent>${item.isVatExempt ? '0.00' : money(doc.vatRate)}</RateApplicablePercent>
          </ApplicableTradeTax>
          <SpecifiedTradeSettlementLineMonetarySummation>
            <LineTotalAmount currencyID="THB">${money(lineTotal)}</LineTotalAmount>
          </SpecifiedTradeSettlementLineMonetarySummation>
        </SpecifiedLineTradeSettlement>
      </IncludedSupplyChainTradeLineItem>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:TaxInvoice_CrossIndustryInvoice
  xmlns:rsm="urn:etda:uncefact:data:standard:TaxInvoice_CrossIndustryInvoice:2"
  xmlns:ram="urn:etda:uncefact:data:standard:TaxInvoice_ReusableAggregateBusinessInformationEntity:2">
  <rsm:ExchangedDocumentContext>
    <GuidelineSpecifiedDocumentContextParameter>
      <ID>ETDA-CII-TaxInvoice-v2.0</ID>
    </GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>

  <rsm:ExchangedDocument>
    <ID>${esc(doc.docNumber)}</ID>
    <Name>${esc(SALES_DOC_TYPES[doc.docType]?.labelEn ?? 'Tax Invoice')}</Name>
    <TypeCode>${typeCode}</TypeCode>
    <IssueDateTime>${isoDate(doc.issueDate)}T00:00:00</IssueDateTime>
    ${doc.notes ? `<IncludedNote><Content>${esc(doc.notes)}</Content></IncludedNote>` : ''}
  </rsm:ExchangedDocument>

  <rsm:SupplyChainTradeTransaction>
    <ApplicableHeaderTradeAgreement>
      <SellerTradeParty>
        <Name>${esc(company?.legalName || company?.name)}</Name>
        <SpecifiedTaxRegistration>
          <ID schemeID="TXID">${esc(company?.taxId)}</ID>
        </SpecifiedTaxRegistration>
        <SpecifiedLegalOrganization>
          <ID schemeID="BRN">${esc(company?.branchCode || '00000')}</ID>
        </SpecifiedLegalOrganization>
        <PostalTradeAddress>
          <PostcodeCode>${esc(company?.postalCode)}</PostcodeCode>
          <LineOne>${esc(addressOf(company))}</LineOne>
          <CountryID>TH</CountryID>
        </PostalTradeAddress>
      </SellerTradeParty>
      <BuyerTradeParty>
        <Name>${esc(doc.customerName)}</Name>
        <SpecifiedTaxRegistration>
          <ID schemeID="TXID">${esc(doc.customerTaxId)}</ID>
        </SpecifiedTaxRegistration>
        <SpecifiedLegalOrganization>
          <ID schemeID="BRN">${esc(doc.customerBranch === 'สำนักงานใหญ่' ? '00000' : doc.customerBranch || '00000')}</ID>
        </SpecifiedLegalOrganization>
        <PostalTradeAddress>
          <LineOne>${esc(doc.customerAddress)}</LineOne>
          <CountryID>TH</CountryID>
        </PostalTradeAddress>
      </BuyerTradeParty>
    </ApplicableHeaderTradeAgreement>
${lines}
    <ApplicableHeaderTradeSettlement>
      <InvoiceCurrencyCode>THB</InvoiceCurrencyCode>
      <ApplicableTradeTax>
        <CalculatedAmount currencyID="THB">${money(doc.vatAmount)}</CalculatedAmount>
        <TypeCode>VAT</TypeCode>
        <BasisAmount currencyID="THB">${money(doc.vatBase)}</BasisAmount>
        <CategoryCode>${Number(doc.vatRate) > 0 ? 'S' : 'Z'}</CategoryCode>
        <RateApplicablePercent>${money(doc.vatRate)}</RateApplicablePercent>
      </ApplicableTradeTax>
      <SpecifiedTradeSettlementHeaderMonetarySummation>
        <LineTotalAmount currencyID="THB">${money(doc.subtotal)}</LineTotalAmount>
        <AllowanceTotalAmount currencyID="THB">${money(doc.discountAmount)}</AllowanceTotalAmount>
        <TaxBasisTotalAmount currencyID="THB">${money(doc.vatBase)}</TaxBasisTotalAmount>
        <TaxTotalAmount currencyID="THB">${money(doc.vatAmount)}</TaxTotalAmount>
        <GrandTotalAmount currencyID="THB">${money(doc.grandTotal)}</GrandTotalAmount>
      </SpecifiedTradeSettlementHeaderMonetarySummation>
    </ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:TaxInvoice_CrossIndustryInvoice>
`;
}

/** ชื่อไฟล์ตามแนวปฏิบัติ: <เลขผู้เสียภาษี>-<เลขที่เอกสาร>.xml */
export function etaxFileName(doc, company) {
  const safe = (v) => String(v ?? '').replace(/[^A-Za-z0-9._-]/g, '');
  return `${safe(company?.taxId) || 'TAXID'}-${safe(doc.docNumber) || 'DOC'}.xml`;
}
