'use client';

import { useMemo, useState } from 'react';
import ContractDoc from '@/components/ContractDoc';
import ContractSignPanel from '@/components/ContractSignPanel';
import { DEFAULT_EXTERNAL_WHT_PERCENT } from './constants';

const EMPTY = { name: '', phone: '', email: '', lineId: '', taxId: '', address: '', bankName: '', bankAccountNo: '', bankAccountName: '' };
const BANKS = ['กสิกรไทย', 'ไทยพาณิชย์', 'กรุงเทพ', 'กรุงไทย', 'กรุงศรีอยุธยา', 'ทหารไทยธนชาต (ttb)', 'ออมสิน', 'ธ.ก.ส.', 'ยูโอบี', 'ซีไอเอ็มบี ไทย', 'เกียรตินาคินภัทร', 'แลนด์ แอนด์ เฮ้าส์', 'อื่น ๆ'];

/** ฟอร์มลงทะเบียน + พรีวิวสัญญาที่เติมข้อมูลสด + ช่องเซ็น */
export default function JoinForm({ token, company, template, autoSign, counter }) {
  const [form, setForm] = useState(EMPTY);
  const [done, setDone] = useState(null); // { activated }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const vars = useMemo(
    () => ({
      companyName: company?.legalName || company?.name || '',
      companyPhone: company?.phone ?? '',
      agentName: form.name,
      agentTaxId: form.taxId,
      agentAddress: form.address,
      agentPhone: form.phone,
      referralRate: Number(company?.commissionExternalPercent ?? 10),
      closedRate: Number(company?.commissionExternalClosedPercent ?? 15),
      whtRate: DEFAULT_EXTERNAL_WHT_PERCENT,
      bankName: form.bankName,
      bankAccountNo: form.bankAccountNo,
      bankAccountName: form.bankAccountName,
    }),
    [form, company]
  );

  const missing = [
    form.name.trim().length < 2 && 'ชื่อ-นามสกุล',
    form.phone.replace(/\D/g, '').length < 9 && 'เบอร์โทร',
    form.taxId.replace(/\D/g, '').length !== 13 && 'เลขบัตรประชาชน 13 หลัก',
    form.address.trim().length < 10 && 'ที่อยู่',
    (!form.bankName || form.bankAccountNo.replace(/\D/g, '').length < 8 || !form.bankAccountName.trim()) && 'บัญชีรับเงิน',
  ].filter(Boolean);

  if (done) {
    return (
      <div className="card max-w-lg mx-auto">
        <div className="card-body text-center space-y-2">
          <h1 className="text-lg font-bold">ลงทะเบียนเรียบร้อย ✓</h1>
          <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
            {done.activated ? (
              <>
                บริษัทลงนามสัญญาเรียบร้อยแล้ว — คุณเป็นเซลฟรีแลนซ์ของ {company?.legalName || company?.name} ตั้งแต่วันนี้
                <br />
                เริ่มแนะนำลูกค้าได้เลย บริษัทจะติดต่อกลับทางเบอร์ที่ให้ไว้
              </>
            ) : (
              <>
                ได้รับข้อมูลและสัญญาที่คุณเซ็นแล้ว — บริษัทจะตรวจสอบและให้กรรมการลงนามฝั่งบริษัท
                <br />
                เมื่อลงนามครบ คุณจะเริ่มรับค่าคอมมิชชั่นจากงานที่แนะนำได้ทันที
              </>
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="card">
        <div className="card-body space-y-3">
          <div>
            <h1 className="text-lg font-bold">ลงทะเบียนเป็นเซลฟรีแลนซ์ · {vars.companyName}</h1>
            <p className="text-sm text-[var(--color-ink-soft)]">
              รับค่าคอมมิชชั่น {vars.referralRate}% เมื่อส่งลูกค้าให้บริษัทปิดการขาย และ {vars.closedRate}% เมื่อคุณปิดราคามาเอง (หัก ณ ที่จ่าย {vars.whtRate}%)
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ชื่อ-นามสกุล *">
              <input className="input" value={form.name} onChange={set('name')} autoComplete="name" />
            </Field>
            <Field label="เบอร์โทร *">
              <input className="input" inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" />
            </Field>
            <Field label="อีเมล">
              <input className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" />
            </Field>
            <Field label="LINE ID">
              <input className="input" value={form.lineId} onChange={set('lineId')} />
            </Field>
            <Field label="เลขบัตรประชาชน / เลขผู้เสียภาษี (13 หลัก) *">
              <input className="input tnum" inputMode="numeric" maxLength={17} value={form.taxId} onChange={set('taxId')} />
            </Field>
            <Field label="ธนาคาร *">
              <select className="select" value={form.bankName} onChange={set('bankName')}>
                <option value="">— เลือกธนาคาร —</option>
                {BANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="เลขบัญชี *">
              <input className="input tnum" inputMode="numeric" value={form.bankAccountNo} onChange={set('bankAccountNo')} />
            </Field>
            <Field label="ชื่อบัญชี *">
              <input className="input" value={form.bankAccountName} onChange={set('bankAccountName')} />
            </Field>
            <Field label="ที่อยู่ (ตามบัตรประชาชน — ใช้ออกหนังสือรับรองหัก ณ ที่จ่าย) *" wide>
              <textarea className="input" rows={2} value={form.address} onChange={set('address')} />
            </Field>
          </div>
        </div>
      </div>

      <ContractDoc
        contract={{
          kind: 'sales_freelance',
          title: template.title,
          body: template.body,
          vars,
          // ลายเซ็นฝั่งบริษัทที่จะประทับเมื่อส่ง — แสดงในช่องกรรมการให้ผู้สมัครเห็นก่อนเซ็น
          ...(counter ? { counterSignature: counter.signature, counterSignerName: counter.name, counterSignerTitle: counter.title } : {}),
        }}
        companyName={vars.companyName}
      />

      <p className="text-xs text-[var(--color-ink-muted)] text-center">
        {autoSign
          ? 'ส่งแล้วบริษัทลงนามฝั่งบริษัทให้อัตโนมัติด้วยลายเซ็นผู้มีอำนาจลงนาม — เริ่มเป็นเซลได้ทันที'
          : 'ส่งแล้วบริษัทจะตรวจสอบและให้กรรมการลงนามฝั่งบริษัท'}
      </p>
      <ContractSignPanel
        hideName
        defaultName={form.name}
        signerLabel="ตัวแทนขาย (เซลฟรีแลนซ์)"
        submitLabel="ส่งใบสมัครและเซ็นสัญญา"
        disabledReason={missing.length ? `กรอกให้ครบก่อนส่ง: ${missing.join(' · ')}` : null}
        confirmText="ข้าพเจ้าได้อ่านและเข้าใจสัญญานี้ทั้งหมดแล้ว ตกลงตามเงื่อนไข และยืนยันว่าข้อมูลที่กรอกเป็นความจริง"
        submit={async ({ signature, signerNote }) => {
          const res = await fetch(`/api/public/sales-invite/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...form, signature, signerNote, agree: true }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error ?? 'ลงทะเบียนไม่สำเร็จ');
          setDone({ activated: Boolean(data.activated) });
        }}
      />
    </div>
  );
}

function Field({ label, wide, children }) {
  return (
    <div className={`field mb-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
