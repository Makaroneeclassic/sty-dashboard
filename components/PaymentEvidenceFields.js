'use client';

import { Plus, Trash2 } from 'lucide-react';
import {
  EVIDENCE_TYPES,
  INDIVIDUAL_PAY_CATEGORIES,
  splitWithholding,
  sumCashItems,
} from '@/lib/expense';
import { formatBaht } from '@/lib/thai';

/**
 * ชุดฟิลด์ "หลักฐานการจ่ายเงิน" — ใช้ร่วมกันระหว่างเงินทดรองจ่ายและใบเบิกจ่าย
 *
 * ทั้งสองหน้าคือการบันทึกเงินที่จ่ายออกไปเหมือนกัน ต่างกันแค่จ่ายไปก่อนแล้วมาเคลียร์
 * กับจ่ายเองแล้วมาเบิกคืน — กติกาว่าอะไรเป็นหลักฐานที่ยอมรับได้จึงต้องเป็นชุดเดียวกัน
 * ถ้าแยกกันเขียน หน้าหนึ่งจะบังคับแนบบิลแต่อีกหน้าไม่บังคับ แล้วคนก็จะไปทำทางที่หลวมกว่า
 *
 * ฟอร์มปรับตัวตามชนิดหลักฐานที่เลือก — ป้ายช่องแนบไฟล์ ดอกจันบังคับ และคำอธิบาย
 * ที่บังคับกรอกเมื่อไม่มีบิล
 *
 * @param {object} value  { evidenceType, note, payeeIsIndividual, payeeCitizenId, whtRate, whtAmount }
 * @param {(patch: object) => void} onChange  ส่งเฉพาะช่องที่เปลี่ยน
 * @param {string} category  หมวดค่าใช้จ่าย — ใช้เปิดชุดข้อมูลบุคคลธรรมดาให้อัตโนมัติ
 * @param {number} amount    ยอดค่าใช้จ่าย (gross) ใช้คำนวณยอดหักและเงินที่จ่ายจริง
 * @param {import('react').ReactNode} fileSlot  ตัวอัปโหลดไฟล์ของหน้านั้น (คนละตัวกัน)
 * @param {import('react').ReactNode} [idCardSlot]  ตัวอัปโหลดสำเนาบัตร
 */
export default function PaymentEvidenceFields({
  value,
  onChange,
  category,
  amount,
  fileSlot,
  idCardSlot,
}) {
  const evidence = EVIDENCE_TYPES[value.evidenceType ?? 'cash_receipt'] ?? EVIDENCE_TYPES.cash_receipt;

  /**
   * หมวดค่าจ้างเปิดชุดข้อมูลบุคคลธรรมดาให้เอง แต่ยังปิดเองได้
   *
   * บางงานจ้างเป็นนิติบุคคล (บริษัทรับเหมา) ซึ่งไม่ต้องใช้เลขบัตรประชาชน —
   * บังคับตามหมวดอย่างเดียวจะทำให้กรอกไม่ผ่านทั้งที่ถูกต้อง
   */
  const suggestsIndividual = INDIVIDUAL_PAY_CATEGORIES.includes(category);
  const individual = value.payeeIsIndividual ?? suggestsIndividual;
  const wht = splitWithholding({
    amount,
    whtRate: value.whtRate,
    whtAmount: value.whtAmount,
    whtBorneByCompany: value.whtBorneByCompany,
  });
  const hasWht = value.whtRate !== '' && value.whtRate != null;

  return (
    <>
      <div className="field">
        <label className="label" htmlFor="ev-type">ประเภทหลักฐานการจ่ายเงิน *</label>
        <select
          id="ev-type"
          className="select"
          value={value.evidenceType ?? 'cash_receipt'}
          onChange={(e) => onChange({ evidenceType: e.target.value })}
        >
          {Object.entries(EVIDENCE_TYPES).map(([key, t]) => (
            <option key={key} value={key}>
              {t.label}
            </option>
          ))}
        </select>
        <p className="hint">{evidence.hint}</p>
      </div>

      {/* ป้ายและการบังคับแนบเปลี่ยนตามชนิดหลักฐาน — ตัวอัปโหลดเป็นของหน้านั้นเอง
          ชนิดที่ไม่มีไฟล์ให้แนบเลย (จ่ายสดไม่มีบิล) ซ่อนช่องไปทั้งช่อง ไม่ใช่แค่
          ปลดดอกจัน — ปุ่มแนบที่กดไปแล้วไม่มีอะไรให้แนบทำให้คนลังเลว่าลืมอะไรหรือเปล่า */}
      {evidence.hidesFile ? null : (
        <div className="field">
          <label className="label">
            {evidence.fileLabel}{' '}
            {evidence.requiresFile ? <span className="text-[var(--color-danger)]">*</span> : null}
          </label>
          {fileSlot}
          {!evidence.requiresFile ? (
            <p className="hint">
              ไม่บังคับแนบ — ถ้าไม่มีอะไรให้ถ่าย ให้อธิบายรายละเอียดในช่องหมายเหตุแทน
            </p>
          ) : null}
        </div>
      )}

      {evidence.requiresItems ? (
        <CashItemRows
          items={value.cashItems}
          onChange={(cashItems) =>
            /**
             * ยอดของบิลคิดจากผลรวมรายการเสมอ — ส่งกลับไปพร้อมกันทุกครั้งที่รายการเปลี่ยน
             * ถ้าปล่อยให้พิมพ์ยอดรวมเองซ้อนเข้ามา ยอดกับรายการที่ลงไว้จะไม่ตรงกัน
             * โดยไม่มีใครรู้จนกว่าบัญชีจะมาไล่ทีละใบ
             */
            onChange({ cashItems, amount: String(sumCashItems(cashItems)) })
          }
        />
      ) : null}

      <div className="field sm:col-span-2">
        <label className="label" htmlFor="ev-note">
          หมายเหตุ / คำอธิบายเพิ่มเติม{' '}
          {evidence.requiresNote ? <span className="text-[var(--color-danger)]">*</span> : null}
        </label>
        <textarea
          id="ev-note"
          className="textarea"
          rows={2}
          placeholder={
            evidence.requiresNote
              ? 'เช่น ซื้อผักจากแผงลุงสมชาย ตลาดสี่มุมเมือง ร้านไม่ออกบิล'
              : 'รายละเอียดเพิ่มเติม (ถ้ามี)'
          }
          value={value.note ?? ''}
          onChange={(e) => onChange({ note: e.target.value })}
        />
        {evidence.requiresNote ? (
          <p className="hint">
            รายการที่ไม่มีบิลต้องอธิบายเสมอ — ซื้อจากใคร ที่ไหน ทำไมไม่มีบิล
          </p>
        ) : null}
      </div>

      {/* ---- จ่ายบุคคลธรรมดา ---- */}
      <div className="field sm:col-span-2">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={individual}
            onChange={(e) => onChange({ payeeIsIndividual: e.target.checked })}
          />
          <span>
            จ่ายให้บุคคลธรรมดา (ไม่ใช่ร้านค้า/บริษัท)
            <span className="block text-xs text-[var(--color-ink-muted)]">
              บัญชีต้องใช้เลขบัตรประชาชนของผู้รับเงินทำ ภ.ง.ด.
              {suggestsIndividual ? ' — หมวดค่าจ้างติ๊กให้อัตโนมัติ' : ''}
            </span>
          </span>
        </label>
      </div>

      {individual ? (
        <>
          <div className="field">
            <label className="label" htmlFor="ev-cid">เลขประจำตัวประชาชนผู้รับเงิน *</label>
            <input
              id="ev-cid"
              className="input tnum"
              inputMode="numeric"
              maxLength={13}
              placeholder="13 หลัก"
              value={value.payeeCitizenId ?? ''}
              onChange={(e) => onChange({ payeeCitizenId: e.target.value.replace(/\D/g, '').slice(0, 13) })}
            />
          </div>
          <div className="field">
            <label className="label">สำเนาบัตรประชาชน (ไม่บังคับ)</label>
            {idCardSlot ?? <p className="hint">แนบได้ที่หน้ารายละเอียดหลังบันทึก</p>}
          </div>
        </>
      ) : null}

      {/* ---- หักภาษี ณ ที่จ่าย ---- */}
      <div className="field sm:col-span-2">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={hasWht}
            onChange={(e) => onChange({ whtRate: e.target.checked ? '3' : '', whtAmount: '' })}
          />
          <span>
            มีการหักภาษี ณ ที่จ่าย
            <span className="block text-xs text-[var(--color-ink-muted)]">
              ค่าจ้างทั่วไปหัก 3% · ค่าเช่า 5% — บริษัทเป็นคนนำส่งสรรพากรแทนผู้รับเงิน
            </span>
          </span>
        </label>
      </div>

      {hasWht ? (
        <>
          <div className="field">
            <label className="label" htmlFor="ev-rate">อัตราภาษี (%)</label>
            <input
              id="ev-rate"
              type="number"
              min="0"
              max="100"
              step="0.01"
              className="input tnum text-end"
              value={value.whtRate ?? ''}
              onChange={(e) => onChange({ whtRate: e.target.value, whtAmount: '' })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="ev-wht">หรือระบุยอดที่หัก (บาท)</label>
            <input
              id="ev-wht"
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              placeholder={String(wht.wht || '')}
              value={value.whtAmount ?? ''}
              disabled={value.whtBorneByCompany}
              onChange={(e) => onChange({ whtAmount: e.target.value })}
            />
          </div>

          {/*
            ใครเป็นคนรับภาระภาษี — เปลี่ยนความหมายของยอดที่กรอกไปเลย
            หักจากผู้รับ: ยอดที่กรอกคือค่าจ้างที่ตกลง ผู้รับได้น้อยกว่านั้น
            บริษัทออกให้: ยอดที่กรอกคือเงินที่ผู้รับได้เต็ม ค่าใช้จ่ายบริษัทสูงกว่า
          */}
          <div className="field sm:col-span-2">
            <label className="label">ใครรับภาระภาษี</label>
            <div className="flex flex-wrap gap-2">
              {[
                { key: false, label: 'หักจากผู้รับเงิน', hint: 'ผู้รับได้น้อยกว่ายอดที่ตกลง' },
                { key: true, label: 'บริษัทออกให้', hint: 'ผู้รับได้เต็มตามที่ตกลง' },
              ].map((opt) => {
                const on = Boolean(value.whtBorneByCompany) === opt.key;
                return (
                  <button
                    key={String(opt.key)}
                    type="button"
                    onClick={() => onChange({ whtBorneByCompany: opt.key, whtAmount: '' })}
                    className={`flex-1 min-w-40 text-start rounded-lg border p-2.5 transition-colors ${
                      on
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                        : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                    }`}
                  >
                    <span className={`block text-sm font-medium ${on ? 'text-[var(--color-brand)]' : ''}`}>
                      {opt.label}
                    </span>
                    <span className="block text-xs text-[var(--color-ink-muted)]">{opt.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/*
            แยกยอดให้เห็นชัด — ยอดหักล้างเงินทดรองใช้ "เงินที่จ่ายจริง" ไม่ใช่ยอดค่าใช้จ่าย
            จ้าง 10,000 หัก 3% เงินสดออกจากมือ 9,700 ส่วน 300 บริษัทนำส่งเอง
          */}
          <dl className="sm:col-span-2 rounded-lg bg-[var(--color-surface-muted)] p-3 space-y-1 text-sm">
            <Row label="ยอดค่าใช้จ่ายของบริษัท" value={formatBaht(wht.gross)} strong={wht.borneByCompany} />
            <Row label="ภาษีที่นำส่งสรรพากร" value={`− ${formatBaht(wht.wht)}`} />
            <Row
              label={wht.borneByCompany ? 'ผู้รับเงินได้รับ' : 'เงินที่จ่ายจริง'}
              value={formatBaht(wht.netPaid)}
              strong={!wht.borneByCompany}
            />
            {wht.borneByCompany ? (
              <p className="pt-1 text-xs text-[var(--color-ink-muted)]">
                คิดจาก {formatBaht(wht.netPaid, { symbol: false })} ÷ (100 − {value.whtRate}%) —
                ไม่ใช่บวก {value.whtRate}% ทับ เพราะภาษีคิดจากยอดก่อนหัก
                ({formatBaht(wht.gross, { symbol: false })} หัก {value.whtRate}% แล้วเหลือ{' '}
                {formatBaht(wht.netPaid, { symbol: false })} พอดี)
              </p>
            ) : null}
          </dl>
        </>
      ) : null}
    </>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className={`tnum ${strong ? 'font-semibold' : ''}`}>{value}</dd>
    </div>
  );
}

/**
 * รายการที่จ่าย — ใช้แทนรูปบิลเมื่อร้านไม่ออกบิล
 *
 * ซื้อของสดครั้งหนึ่งคือหลายรายการย่อย (ไข่ 1 แผง 120 · ผัก 80 · หมู 250) การลง
 * เป็นก้อนเดียวว่า "ค่าวัตถุดิบ 450" ทำให้ตรวจย้อนหลังไม่ได้ว่าเงินไปไหนบ้าง
 *
 * มีแถวว่างรออยู่หนึ่งแถวเสมอ คนกรอกจึงพิมพ์ต่อได้ทันทีโดยไม่ต้องกดเพิ่มก่อน
 */
function CashItemRows({ items, onChange }) {
  const rows = Array.isArray(items) && items.length > 0 ? items : [{ name: '', amount: '' }];
  const total = sumCashItems(rows);
  const counted = rows.filter((r) => String(r?.name ?? '').trim() !== '').length;

  const patch = (index, key, val) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, [key]: val } : r)));

  return (
    <div className="field sm:col-span-2">
      <label className="label">
        รายการที่จ่าย <span className="text-[var(--color-danger)]">*</span>
      </label>

      <ul className="space-y-1.5">
        {rows.map((row, index) => (
          // ผูก key กับลำดับแถว — รายการยังไม่มี id ของตัวเองจนกว่าจะบันทึก
          // eslint-disable-next-line react/no-array-index-key
          <li key={index} className="flex items-center gap-2">
            <span className="w-6 shrink-0 text-xs text-[var(--color-ink-muted)] tnum">
              {index + 1}.
            </span>
            <input
              className="input flex-1"
              placeholder="เช่น ไข่ไก่ 1 แผง"
              value={row?.name ?? ''}
              onChange={(e) => patch(index, 'name', e.target.value)}
            />
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end w-28 shrink-0"
              placeholder="0.00"
              value={row?.amount ?? ''}
              onChange={(e) => patch(index, 'amount', e.target.value)}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)] shrink-0"
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
              disabled={rows.length === 1}
              aria-label={`ลบรายการที่ ${index + 1}`}
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onChange([...rows, { name: '', amount: '' }])}
        >
          <Plus size={14} /> เพิ่มรายการ
        </button>
        <span className="text-sm">
          <span className="text-[var(--color-ink-muted)]">รวม {counted} รายการ</span>{' '}
          <strong className="tnum">{formatBaht(total)}</strong>
        </span>
      </div>
      <p className="hint mt-1">
        ยอดเงินของบิลใบนี้คิดจากผลรวมรายการข้างบนให้อัตโนมัติ — ลงให้ครบทุกอย่างที่จ่ายไป
      </p>
    </div>
  );
}
