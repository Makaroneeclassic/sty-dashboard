'use client';

import { formatDateTh, formatDateTimeTh } from '@/lib/thai';

/**
 * ตัวเอกสารสัญญา — ใช้ตัวเดียวกันทั้งตอนอ่านก่อนเซ็น ตอนดูย้อนหลัง และตอนพิมพ์
 *
 * เนื้อหามาจาก terms ที่ส่งเข้ามา ไม่ได้อ่านจาก lib โดยตรง เพราะสัญญาที่เซ็นแล้วต้อง
 * แสดงข้อความ **ฉบับที่ลูกค้าเซ็น** ซึ่ง snapshot ไว้ในแถว ไม่ใช่ฉบับล่าสุดในโค้ด
 *
 * จัดหน้าให้พิมพ์ลงกระดาษได้เลย (ดู .doc-print ใน globals.css ของหน้าพิมพ์)
 */
export default function VanContractDoc({ terms, contract, issuerName }) {
  if (!terms) return null;

  return (
    <article className="bg-white text-slate-900 p-8 sm:p-10 rounded-xl mx-auto max-w-3xl leading-relaxed">
      <header className="text-center border-b border-slate-200 pb-5 mb-6">
        {issuerName ? (
          <p className="text-sm text-slate-500 mb-1">{issuerName}</p>
        ) : null}
        <h1 className="text-xl font-bold">{terms.title}</h1>
      </header>

      {/* ---- รายละเอียดการใช้บริการ ---- */}
      <section className="mb-6">
        <h2 className="font-semibold mb-2">รายละเอียดการใช้บริการ</h2>
        <dl className="text-sm space-y-1.5">
          <Row label="ผู้เช่า / ผู้ใช้บริการ" value={contract?.customerName} />
          <Row
            label="ระยะเวลาเช่า"
            value={
              contract?.rentalStart
                ? `${formatDateTh(contract.rentalStart)}${
                    contract.rentalEnd ? ` ถึง ${formatDateTh(contract.rentalEnd)}` : ''
                  }${contract.totalDays ? ` (รวม ${contract.totalDays} วัน)` : ''}`
                : null
            }
          />
          <Row label="จุดนัดรับรถ" value={contract?.pickupLocation} />
        </dl>
      </section>

      {/* ---- เนื้อหาสัญญา ---- */}
      {terms.sections.map((section) => (
        <section key={section.heading} className="mb-6">
          <h2 className="font-semibold mb-2">{section.heading}</h2>
          <ol className="list-decimal ps-5 space-y-1.5 text-sm">
            {section.items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ol>
        </section>
      ))}

      <p className="text-sm font-semibold border border-slate-300 rounded-lg p-3 mb-8">
        {terms.acknowledgement}
      </p>

      {/* ---- ลายเซ็น ---- */}
      <div className="flex flex-col items-center gap-1 pt-4">
        {contract?.signature ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={contract.signature} alt="ลายเซ็นผู้เช่า" className="h-20 object-contain" />
        ) : (
          <div className="h-20" />
        )}
        <div className="w-64 border-t border-slate-400 pt-1.5 text-center text-sm">
          <p>({contract?.customerName ?? '.....................................'})</p>
          <p className="text-slate-500">ผู้เช่า / ผู้ใช้บริการ</p>
          {contract?.signedAt ? (
            <p className="text-xs text-slate-500 mt-1">
              เซ็นเมื่อ {formatDateTimeTh(contract.signedAt)} น.
            </p>
          ) : null}
        </div>
      </div>

      {/* ---- สำเนาบัตรที่แนบ ---- */}
      {contract?.idCardUrl ? (
        <div className="mt-8 pt-6 border-t border-slate-200">
          <p className="text-sm font-semibold mb-2">สำเนาบัตรประชาชน / พาสปอร์ต</p>
          <div className="relative inline-block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={contract.idCardUrl} alt="สำเนาบัตร" className="max-w-full max-h-80 rounded-lg border border-slate-200" />
            <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-xs text-slate-700/70 bg-white/60 py-1">
              ใช้สำหรับบริการเช่ารถพร้อมคนขับเท่านั้น
              {contract.signedAt ? ` · ${formatDateTh(contract.signedAt)}` : ''}
            </span>
          </div>
        </div>
      ) : null}

      {contract?.signedIp ? (
        <p className="mt-6 text-xs text-slate-400 text-center">
          บันทึกจากหมายเลข {contract.signedIp} · ฉบับข้อความเวอร์ชัน {contract.termsVersion ?? terms.version}
        </p>
      ) : null}
    </article>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex gap-2">
      <dt className="text-slate-500 shrink-0 w-40">{label}</dt>
      <dd className="flex-1">{value || '—'}</dd>
    </div>
  );
}
