'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, X } from 'lucide-react';
import { CONTENT_TYPES, DEFAULT_AUDIENCE, DEFAULT_CONTENT_TYPES, GENDERS } from '@/lib/content-ai-shared';
import { call } from './parts';

const BIZ_TYPES = [
  'ร้านอาหาร / คาเฟ่', 'จัดเลี้ยง / ข้าวกล่อง', 'เช่ารถ / รถตู้', 'ติดฟิล์มกรองแสง', 'ให้เช่าสถานที่',
  'เสื้อผ้าแฟชั่น', 'ความงาม / สกินแคร์', 'อาหารเสริม / สุขภาพ', 'อสังหาริมทรัพย์', 'คอร์สเรียน / การศึกษา',
  'ท่องเที่ยว / โรงแรม', 'บริการ (ช่าง, รับจ้าง)', 'เอเจนซี่การตลาด',
];

const toForm = (p, defaultName, lines) => ({
  // สายธุรกิจเก็บเป็นข้อความที่เห็นบนจอ — ชื่อสายในระบบหรือที่พิมพ์เอง ฝั่งเซิร์ฟเวอร์แปลงเป็นคีย์ให้
  businessLine: p?.businessLineName ?? lines.find((l) => l.key === p?.businessLine)?.label ?? '',
  businessName: p?.businessName ?? defaultName ?? '',
  businessType: p?.businessType ?? '',
  products: p?.products ?? '',
  usp: p?.usp ?? '',
  audience: { ...DEFAULT_AUDIENCE, ...(p?.audience ?? {}) },
  contentTypes: Array.isArray(p?.contentTypes) ? p.contentTypes : DEFAULT_CONTENT_TYPES,
  customContentTypes: Array.isArray(p?.customContentTypes) ? p.customContentTypes : [],
  tone: p?.tone ?? 'เป็นกันเอง สนุก',
  ideasPerDay: p?.ideasPerDay ?? 5,
  bannedWords: p?.bannedWords ?? '',
  autoDaily: p ? p.autoDaily !== false : true,
});

/** ฟอร์มหัวข้อคอนเทนต์อัตโนมัติ — profile = null คือเพิ่มใหม่ */
export default function ProfileForm({ profile, companyId, lines, defaultName }) {
  const router = useRouter();
  const [form, setForm] = useState(() => toForm(profile, defaultName, lines));
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setA = (k) => (e) => setForm((f) => ({ ...f, audience: { ...f.audience, [k]: e.target.value } }));
  const [newType, setNewType] = useState({ label: '', hint: '' });
  function addType() {
    const label = newType.label.trim();
    if (!label) return;
    if ([...Object.values(CONTENT_TYPES), ...form.customContentTypes].some((t) => t.label === label)) {
      toast.error('มีประเภทนี้อยู่แล้ว');
      return;
    }
    const key = `c_${Math.random().toString(36).slice(2, 10)}`;
    setForm((f) => ({ ...f, customContentTypes: [...f.customContentTypes, { key, label, hint: newType.hint.trim() }], contentTypes: [...f.contentTypes, key] }));
    setNewType({ label: '', hint: '' });
  }
  const removeType = (key) =>
    setForm((f) => ({ ...f, customContentTypes: f.customContentTypes.filter((c) => c.key !== key), contentTypes: f.contentTypes.filter((k) => k !== key) }));
  const toggleType = (k) =>
    setForm((f) => ({ ...f, contentTypes: f.contentTypes.includes(k) ? f.contentTypes.filter((x) => x !== k) : [...f.contentTypes, k] }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { businessLine, ...rest } = form;
      const body = { ...rest, businessLineName: businessLine.trim() || null, ...(profile || !companyId ? {} : { companyId }) };
      const d = profile ? await call(`/api/content-ai/profiles/${profile.id}`, 'PATCH', body) : await call('/api/content-ai/profiles', 'POST', body);
      toast.success(profile ? 'บันทึกแล้ว' : 'เพิ่มหัวข้อแล้ว');
      router.push(profile ? `/content-ai/${profile.id}` : '/content-ai');
      router.refresh();
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5 text-sm max-w-3xl">
      <section className="card card-body space-y-3">
        <Field label="ชื่อหัวข้อ / แบรนด์ *">
          <input className="input" placeholder="เช่น ฟิล์มดอทคอม" value={form.businessName} onChange={set('businessName')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="สายธุรกิจ">
            <input className="input" list="biz-lines" placeholder="เลือกสายในระบบ หรือพิมพ์เอง" value={form.businessLine} onChange={set('businessLine')} />
            <datalist id="biz-lines">
              {lines.map((l) => (
                <option key={l.key} value={l.label} />
              ))}
            </datalist>
          </Field>
          <Field label="ประเภทธุรกิจ">
            <input className="input" list="biz-types" placeholder="เลือกหรือพิมพ์เอง" value={form.businessType} onChange={set('businessType')} />
            <datalist id="biz-types">
              {BIZ_TYPES.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </Field>
        </div>
        <Field label="สินค้า / บริการหลัก">
          <textarea className="input" rows={2} placeholder="เช่น ติดฟิล์มกรองแสงคอนโด/บ้าน เริ่ม 5,000 บาท" value={form.products} onChange={set('products')} />
        </Field>
        <Field label="จุดเด่นที่ต่างจากคู่แข่ง">
          <textarea className="input" rows={2} placeholder="เช่น ช่างทีมเดียวกันทุกงาน รับประกัน 5 ปี" value={form.usp} onChange={set('usp')} />
        </Field>
      </section>

      <section className="card card-body space-y-3">
        <p className="font-semibold">กลุ่มเป้าหมาย</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="ช่วงอายุ">
            <input className="input" placeholder="เช่น 25-45" value={form.audience.ageRange} onChange={setA('ageRange')} />
          </Field>
          <Field label="เพศ">
            <select className="select" value={form.audience.gender} onChange={setA('gender')}>
              {GENDERS.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </Field>
          <Field label="พื้นที่">
            <input className="input" placeholder="เช่น กรุงเทพฯ และปริมณฑล" value={form.audience.location} onChange={setA('location')} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ความสนใจ / ไลฟ์สไตล์">
            <textarea className="input" rows={2} value={form.audience.interests} onChange={setA('interests')} />
          </Field>
          <Field label="ปัญหา / สิ่งที่อยากได้">
            <textarea className="input" rows={2} placeholder="เช่น ห้องร้อน แสงแยงตา ค่าไฟแพง" value={form.audience.painPoints} onChange={setA('painPoints')} />
          </Field>
        </div>
      </section>

      <section className="card card-body space-y-3">
        <div>
          <p className="font-semibold">ประเภทคอนเทนต์ที่ต้องการ</p>
          <p className="text-xs text-[var(--color-ink-muted)]">กดเลือกจากที่มีอยู่ หรือเพิ่มประเภทของคุณเอง — AI กระจายไอเดียให้ครบทุกประเภทที่เลือก</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {[...Object.entries(CONTENT_TYPES), ...form.customContentTypes.map((c) => [c.key, { ...c, custom: true }])].map(([k, t]) => {
            const on = form.contentTypes.includes(k);
            return (
              <span
                key={k}
                className={`inline-flex items-center rounded-full border text-sm ${on ? 'border-[#fe2c55] bg-[#fe2c55] text-white' : 'border-[var(--color-line)]'}`}
              >
                <button type="button" title={t.hint || undefined} onClick={() => toggleType(k)} className={`py-1 ${t.custom ? 'ps-3 pe-1' : 'px-3'}`}>
                  {t.custom ? '✨ ' : ''}
                  {t.label}
                </button>
                {t.custom ? (
                  <button type="button" onClick={() => removeType(k)} className="pe-2 ps-0.5 opacity-70 hover:opacity-100" aria-label={`ลบประเภท ${t.label}`}>
                    <X size={12} />
                  </button>
                ) : null}
              </span>
            );
          })}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <input
            className="input flex-1 min-w-40"
            placeholder="เพิ่มประเภทเอง เช่น ไลฟ์ขายของ, รวมผลงานลูกค้า"
            value={newType.label}
            maxLength={60}
            onChange={(e) => setNewType((t) => ({ ...t, label: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addType();
              }
            }}
          />
          <input
            className="input flex-[2] min-w-48"
            placeholder="อธิบายสั้น ๆ ให้ AI เข้าใจ (ไม่บังคับ)"
            value={newType.hint}
            maxLength={200}
            onChange={(e) => setNewType((t) => ({ ...t, hint: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addType();
              }
            }}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={addType} disabled={!newType.label.trim()}>
            <Plus size={14} /> เพิ่มประเภท
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="โทนแบรนด์">
            <input className="input" placeholder="เช่น เป็นกันเอง ตลก อบอุ่น" value={form.tone} onChange={set('tone')} />
          </Field>
          <Field label="จำนวนไอเดียต่อครั้ง">
            <input type="number" min="1" max="10" className="input tnum" value={form.ideasPerDay} onChange={set('ideasPerDay')} />
          </Field>
          <Field label="คำต้องห้าม">
            <input className="input" placeholder="เช่น ถูกที่สุด, ดีที่สุด" value={form.bannedWords} onChange={set('bannedWords')} />
          </Field>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={form.autoDaily} onChange={(e) => setForm((f) => ({ ...f, autoDaily: e.target.checked }))} />
          <span>
            สร้างคอนเทนต์อัตโนมัติทุกวัน 10:00 น.
            <span className="block text-xs text-[var(--color-ink-muted)]">ส่งเข้า Telegram ได้ — ตั้งบอทและกลุ่มที่หน้าหัวข้อ หลังบันทึก</span>
          </span>
        </label>
      </section>

      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} {profile ? 'บันทึก' : 'เพิ่มหัวข้อ'}
        </button>
        <Link href={profile ? `/content-ai/${profile.id}` : '/content-ai'} className="btn btn-ghost">
          ยกเลิก
        </Link>
      </div>
    </form>
  );
}

function Field({ label, children }) {
  return (
    <div className="field mb-0">
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
