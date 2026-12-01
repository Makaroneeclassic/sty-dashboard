import { CONTRACT_KINDS, contractVars, fillContract, parseContract, thaiLongDate } from '@/lib/contract-kinds';

/**
 * ตัวเอกสารสัญญาของงาน — ใช้ตัวเดียวกันทั้งหน้าเซ็น (ลิงก์) หน้าเซ็นหน้างาน และหน้าพิมพ์
 *
 * ข้อความมาจากฉบับที่ตรึงไว้ในแถว (title/body/vars) ไม่ใช่แบบสัญญาล่าสุด — ฉบับที่เซ็น
 * แล้วต้องแสดงข้อความที่คนเซ็นอ่านจริง · วันที่และวันหมดประกันคิดจากวันเซ็น
 */
export default function ContractDoc({ contract, companyName }) {
  const vars = contractVars(contract);
  const spec = CONTRACT_KINDS[contract.kind];
  const blocks = parseContract(fillContract(contract.body, vars));

  return (
    <article className="doc-print bg-white text-slate-900 p-6 sm:p-10 rounded-xl mx-auto max-w-3xl leading-relaxed text-[0.9375rem]">
      <header className="text-center border-b border-slate-200 pb-4 mb-5">
        {companyName ? <p className="text-sm text-slate-500 mb-1">{companyName}</p> : null}
        <h1 className="text-xl font-bold">{fillContract(contract.title, vars)}</h1>
        <p className="text-xs text-slate-500 mt-1">
          {vars.jobNumber ? `ใบงานเลขที่ ${vars.jobNumber} · ` : ''}
          {contract.signedAt ? `เซ็นเมื่อ ${thaiLongDate(contract.signedAt)}` : 'ยังไม่ได้เซ็น'}
          {contract.counterSignedAt ? ` · บริษัทลงนาม ${thaiLongDate(contract.counterSignedAt)}` : ''}
        </p>
      </header>

      <div className="space-y-2">
        {blocks.map((b, i) =>
          b.type === 'h' ? (
            <h2 key={i} className="font-semibold pt-3">
              {b.text}
            </h2>
          ) : b.type === 'li' ? (
            <p key={i} className="ps-5 relative">
              <span className="absolute start-1">•</span>
              {b.text}
            </p>
          ) : (
            <p key={i} className="indent-8">
              {b.text}
            </p>
          )
        )}
      </div>

      <footer className="mt-10 grid gap-8 sm:grid-cols-2 text-sm">
        <div className="text-center">
          <div className="h-20 flex items-end justify-center">
            {contract.signature ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={contract.signature} alt="ลายเซ็น" className="max-h-20" />
            ) : null}
          </div>
          <div className="border-t border-slate-400 pt-1">
            ({contract.signerName || '..............................................'})
          </div>
          <p className="text-slate-500">{spec?.signerLabel ?? 'ผู้เซ็น'}</p>
          {contract.signedAt ? <p className="text-xs text-slate-500">{new Date(contract.signedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}</p> : null}
        </div>
        <div className="text-center">
          <div className="h-20 flex items-end justify-center">
            {contract.counterSignature ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={contract.counterSignature} alt="ลายเซ็นกรรมการ" className="max-h-20" />
            ) : null}
          </div>
          <div className="border-t border-slate-400 pt-1">({contract.counterSignerName || '..............................................'})</div>
          <p className="text-slate-500">
            {contract.counterSignerTitle || spec?.counterLabel || 'ผู้แทน'} {vars.companyName || 'บริษัท'}
          </p>
          {contract.counterSignedAt ? (
            <p className="text-xs text-slate-500">{new Date(contract.counterSignedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}</p>
          ) : null}
        </div>
      </footer>
      {contract.signerNote ? <p className="mt-6 text-sm text-slate-600">หมายเหตุจากผู้เซ็น: {contract.signerNote}</p> : null}
    </article>
  );
}
