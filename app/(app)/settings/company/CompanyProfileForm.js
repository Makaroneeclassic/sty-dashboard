'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Building2, LoaderCircle, MapPin, Percent, RefreshCw, Save, Timer, Users } from 'lucide-react';
import { composeAddress, previewDocNumber } from '@/lib/tax';
import { photoUrl } from '@/lib/photos';
import PhotoUpload from '@/components/PhotoUpload';
import { legalSsoMax } from '@/lib/payroll';

/**
 * แผนกเป็นแถบหนึ่งเหมือนเรื่องอื่น
 *
 * เดิมมันอยู่นอกระบบแถบ เลยโผล่ต่อท้ายทุกแถบ — เปิดแถบ "ภาษี (VAT)" แล้วเลื่อนลง
 * ไปเจอรายชื่อแผนก ซึ่งไม่เกี่ยวกับภาษีเลย และทำให้แถบภาษีดูยาวกว่าที่มันมีจริง
 */
const TABS = [
  { key: 'letterhead', label: 'หัวเอกสาร', icon: Building2 },
  { key: 'tax', label: 'ภาษี (VAT)', icon: Percent },
  { key: 'payroll', label: 'เงินเดือน + OT', icon: Timer },
  { key: 'departments', label: 'แผนก', icon: Users },
];

/**
 * โปรไฟล์บริษัท — ข้อมูลชุดนี้คือ "ปุ่ม setup หัวบริษัทอัตโนมัติ"
 * กรอกที่นี่ครั้งเดียว แล้วทุกใบเสนอราคาและใบกำกับภาษีจะเติมหัวเอกสารให้เอง
 *
 * สวิตช์ "จดทะเบียนภาษีมูลค่าเพิ่ม" คือสิ่งที่กำหนดว่าบริษัทนี้ออกใบกำกับภาษีได้ไหม
 * ปิดสวิตช์แล้วชนิดเอกสารที่ต้องใช้ VAT จะหายจากฟอร์มออกเอกสารทันที
 */
/** ชื่อวันเรียงตามเลข 0=อาทิตย์ … 6=เสาร์ ตรงกับที่เก็บใน weeklyDaysOff */
const WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

export default function CompanyProfileForm({ companies, selectedId, activeTab, onTabChange }) {
  const router = useRouter();
  const [companyId, setCompanyId] = useState(selectedId);
  // แถบที่เปิดอยู่ถูกยกไปไว้ที่หน้าแม่ เพราะเนื้อหาของแถบ "แผนก" อยู่คนละคอมโพเนนต์
  const tab = activeTab;
  const setTab = onTabChange;
  const [busy, setBusy] = useState(false);

  const source = companies.find((c) => c.id === companyId);
  const [form, setForm] = useState(() => ({ ...source }));

  /**
   * เปลี่ยนบริษัท = โหลดค่าของบริษัทนั้นเข้าฟอร์ม และเขียนลง URL ด้วย
   *
   * เดิมเก็บไว้ใน state ของฟอร์มอย่างเดียว ส่วนหัวข้อ "แผนก" ด้านล่างอ่านบริษัทจาก
   * URL — สองที่จึงไม่ตรงกัน พอสลับมาบริษัทหนึ่งแล้วกดเพิ่มแผนก แผนกกลับไปโผล่ที่
   * บริษัทแรกตามลำดับรหัส (RR3000) โดยไม่มีอะไรบอกว่าเกิดอะไรขึ้น
   *
   * ให้ URL เป็นแหล่งเดียวของ "กำลังดูบริษัทไหนอยู่" ทุกส่วนในหน้าจึงตรงกันเสมอ
   * และส่งลิงก์หน้าบริษัทนั้นให้กันได้ด้วย
   */
  function switchCompany(id) {
    const next = companies.find((c) => c.id === id);
    setCompanyId(id);
    setForm({ ...next });
    const params = new URLSearchParams(window.location.search);
    params.set('company', id);
    router.replace(`${window.location.pathname}?${params.toString()}`);
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setBool = (k) => (e) => setForm({ ...form, [k]: e.target.checked });

  /** อ่านพิกัดจากเบราว์เซอร์มาใส่ช่องที่ตั้งสำนักงาน — คนตั้งค่ามักนั่งอยู่ที่ออฟฟิศพอดี */
  function useCurrentLocation() {
    if (!('geolocation' in navigator)) {
      toast.error('เบราว์เซอร์นี้ไม่รองรับการระบุตำแหน่ง');
      return;
    }
    toast.loading('กำลังอ่านตำแหน่ง…', { id: 'geo' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        toast.success(`ได้ตำแหน่งแล้ว (คลาดเคลื่อน ~${Math.round(pos.coords.accuracy)} ม.)`, { id: 'geo' });
        setForm((f) => ({
          ...f,
          officeLat: Number(pos.coords.latitude.toFixed(7)),
          officeLng: Number(pos.coords.longitude.toFixed(7)),
          // ตั้งรัศมีตั้งต้นให้เลยถ้ายังว่าง เพื่อไม่ให้บันทึกแล้วติด "ตั้งรัศมีแล้วต้องมีพิกัด" กลับด้าน
          geofenceRadiusM: f.geofenceRadiusM || 200,
        }));
      },
      () => toast.error('หาตำแหน่งไม่สำเร็จ — ตรวจสอบว่าอนุญาตสิทธิ์ตำแหน่งแล้ว', { id: 'geo' }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
    );
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/companies/${companyId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกข้อมูลบริษัทแล้ว');
      setForm({ ...data.company });
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  /**
   * อัปเดตข้อมูลบริษัทบนเอกสารที่ออกไปแล้ว
   *
   * เอกสารเก็บสำเนาข้อมูลบริษัท ณ วันที่ออกไว้ในตัวเอง (ตั้งใจ — ใบเก่าต้องพิมพ์ซ้ำ
   * แล้วได้หน้าตาเดิม) แก้ข้อมูลบริษัทแล้วใบเก่าจึงไม่ขยับ ปุ่มนี้ไว้สำหรับกรณีที่
   * ข้อมูลตอนตั้งระบบผิดหรือยังไม่ครบ แล้วติดไปกับเอกสารทุกใบ
   *
   * ถามยืนยันพร้อมบอกจำนวนใบที่จะถูกแก้ก่อนเสมอ — ไม่ใช่กดแล้วเขียนทับทันที
   */
  async function refreshDocuments() {
    setBusy(true);
    try {
      const call = (extra) =>
        fetch(`/api/companies/${companyId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'refreshDocuments', ...extra }),
        }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

      const peek = await call({ preview: true });
      if (!peek.ok) {
        toast.error(peek.data.error ?? 'ตรวจจำนวนเอกสารไม่สำเร็จ');
        return;
      }
      if (peek.data.total === 0) {
        toast('ยังไม่มีเอกสารที่ออกในนามบริษัทนี้');
        return;
      }
      if (
        !confirm(
          `อัปเดตข้อมูลบริษัทบนเอกสารที่ออกไปแล้ว ${peek.data.total.toLocaleString('th-TH')} ใบ?\n\n` +
            'ชื่อ ที่อยู่ เลขผู้เสียภาษี โลโก้ และข้อมูลธนาคารบนใบเก่าจะเปลี่ยนเป็นค่าปัจจุบัน ' +
            'ใบที่ยกเลิกแล้วจะไม่ถูกแตะ และลายเซ็นที่ผู้บริหารเซ็นไว้ยังอยู่เหมือนเดิม'
        )
      ) {
        return;
      }

      const run = await call({});
      if (!run.ok) {
        toast.error(run.data.error ?? 'อัปเดตไม่สำเร็จ');
        return;
      }
      toast.success(run.data.message ?? 'อัปเดตแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (!source) {
    return <p className="text-sm text-[var(--color-ink-muted)]">ไม่พบข้อมูลบริษัท</p>;
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {companies.length > 1 ? (
          <select className="select w-72" value={companyId} onChange={(e) => switchCompany(e.target.value)}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        ) : (
          <p className="font-semibold">{source.name}</p>
        )}

        {/* แถบแผนกไม่มีอะไรให้บันทึกรวม — แต่ละแผนกบันทึกทันทีที่กดในแถบนั้น */}
        {tab === 'departments' ? null : (
          <span className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={refreshDocuments}
              title="เอกสารเก็บข้อมูลบริษัท ณ วันที่ออกไว้ในตัวเอง — กดเพื่อเขียนทับด้วยข้อมูลปัจจุบัน"
            >
              <RefreshCw size={15} /> อัปเดตข้อมูลบนเอกสารเก่า
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              บันทึก
            </button>
          </span>
        )}
      </div>

      <div className="flex gap-1 border-b border-[var(--color-line)]">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                tab === t.key
                  ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                  : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
              }`}
            >
              <Icon size={15} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* ---------- หัวเอกสาร ---------- */}
      {tab === 'letterhead' ? (
        <div className="space-y-4">
          {/* ---- โลโก้ ----
               อัปโหลดแล้วขึ้นทันทีที่มุมซ้ายบนของระบบและบนหัวเอกสารที่ออกในนามบริษัทนี้
               ใช้รูปสี่เหลี่ยมจัตุรัส เพราะช่องที่แสดงเป็นสี่เหลี่ยมทั้งสองที่ */}
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">โลโก้บริษัท</h3>
            </div>
            <div className="card-body">
              <PhotoUpload
                purpose="company"
                shape="square"
                label="โลโก้ (รูปสี่เหลี่ยมจัตุรัส)"
                hint="แนะนำ 512×512 px · PNG พื้นหลังโปร่งใสจะสวยที่สุด — ไม่เกิน 8 MB"
                value={form.logoKey ?? ''}
                url={form.logoKey ? photoUrl(form.logoKey) : null}
                onChange={(next) => setForm((f) => ({ ...f, logoKey: next?.key ?? '' }))}
              />
              <p className="hint">
                อัปโหลดแล้วกดบันทึก โลโก้จะขึ้นข้างชื่อบริษัทมุมซ้ายบนของระบบ และบนหัวเอกสารที่ออกใหม่
              </p>
            </div>
          </section>

          <section className="card">
            <div className="card-body grid gap-4 sm:grid-cols-2">
              <Field label="ชื่อบริษัท (ใช้ในระบบ)" id="c-name" value={form.name} onChange={set('name')} required />
              <Field label="ชื่อภาษาอังกฤษ" id="c-nameen" value={form.nameEn} onChange={set('nameEn')} />
              {/* รหัสบริษัท = ตัวย่อในวงเล็บท้ายชื่อตอนเลือกบริษัท และคำนำหน้ารหัสพนักงาน
                  บังคับตัวพิมพ์ใหญ่ทันทีที่พิมพ์ เพราะฝั่งเซิร์ฟเวอร์แปลงให้อยู่แล้ว
                  ถ้าไม่แปลงที่นี่ด้วย ช่องจะโชว์ตัวเล็กแต่บันทึกเป็นตัวใหญ่ ดูเหมือนบันทึกไม่ตรง */}
              <Field
                label="รหัสบริษัท (ตัวย่อ)"
                id="c-code"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                hint="ตัวอักษรอังกฤษและตัวเลข 2–20 ตัว · ขึ้นในวงเล็บท้ายชื่อบริษัท และใช้เป็นคำนำหน้ารหัสพนักงานที่ออกใหม่"
                required
              />
              <Field
                label="ชื่อนิติบุคคลเต็ม (พิมพ์บนหัวเอกสาร)"
                id="c-legal"
                value={form.legalName}
                onChange={set('legalName')}
                hint="เว้นว่าง = ใช้ชื่อบริษัทด้านบน"
                full
              />
              <Field label="เลขประจำตัวผู้เสียภาษี (13 หลัก)" id="c-tax" value={form.taxId} onChange={set('taxId')} maxLength={13} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="สาขา" id="c-branch" value={form.branchName} onChange={set('branchName')} placeholder="สำนักงานใหญ่" />
                <Field label="รหัสสาขา" id="c-branchcode" value={form.branchCode} onChange={set('branchCode')} placeholder="00000" />
              </div>
              <Field label="ที่อยู่" id="c-addr" value={form.addressLine} onChange={set('addressLine')} textarea full />
              <Field label="แขวง/ตำบล" id="c-sub" value={form.subDistrict} onChange={set('subDistrict')} />
              <Field label="เขต/อำเภอ" id="c-dist" value={form.district} onChange={set('district')} />
              <Field label="จังหวัด" id="c-prov" value={form.province} onChange={set('province')} />
              <Field label="รหัสไปรษณีย์" id="c-post" value={form.postalCode} onChange={set('postalCode')} maxLength={5} />
              <Field label="โทรศัพท์" id="c-phone" value={form.phone} onChange={set('phone')} />
              <Field label="อีเมล" id="c-email" type="email" value={form.email} onChange={set('email')} />
              <Field label="LINE Official" id="c-line" value={form.lineOfficialId} onChange={set('lineOfficialId')} placeholder="@sty99" maxLength={50} />
              <Field label="เว็บไซต์" id="c-web" value={form.website} onChange={set('website')} />
              <label className="sm:col-span-2 flex items-start gap-3 p-3 rounded-lg border border-[var(--color-line-strong)] cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                  checked={Boolean(form.cashReceiptPlain)}
                  onChange={setBool('cashReceiptPlain')}
                />
                <span>
                  <span className="block text-sm font-medium">ใบเสร็จเงินสด (POS) ไม่แสดงหัวบริษัท</span>
                  <span className="block text-xs text-[var(--color-ink-soft)] mt-0.5">
                    หัวบิลเป็นคำว่า &ldquo;ใบเสร็จรับเงิน&rdquo; ตัวใหญ่ ไม่มีชื่อ ที่อยู่ เลขภาษี · ไม่พิมพ์บรรทัด VAT และหมายเหตุท้ายบิล ·
                    ยังมีเบอร์โทรและ LINE · ใช้กับสลิป ใบ A4 และไฟล์ JPG ของบิล &ldquo;ใบเสร็จ&rdquo; เท่านั้น (ใบกำกับภาษีและขายเชื่อมีหัวบริษัทเหมือนเดิม) · มีผลกับการพิมพ์ซ้ำบิลเก่าด้วย
                  </span>
                </span>
              </label>
              <Field label="ผู้มีอำนาจลงนาม" id="c-signer" value={form.authorizedSigner} onChange={set('authorizedSigner')} />
              <Field label="ตำแหน่ง" id="c-signerpos" value={form.signerPosition} onChange={set('signerPosition')} />
            </div>
          </section>

          {/* ---- ลายเซ็นดิจิทัล ----
               ไม่ได้แปะลงทุกใบอัตโนมัติ — คนออกเอกสารเป็นคนติ๊กเลือกทีละใบที่หน้า
               ใบเสนอราคา เพราะบางใบต้องการลายเซ็นจริงจากผู้บริหารแทน */}
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ลายเซ็นดิจิทัลของผู้มีอำนาจลงนาม</h3>
            </div>
            <div className="card-body">
              <PhotoUpload
                purpose="signature"
                accept="image/png"
                shape="square"
                label="ไฟล์ลายเซ็น (PNG พื้นหลังโปร่งใส)"
                hint="ขนาดที่แนะนำ 320×320 px — ไฟล์ที่ใหญ่กว่านี้ตามสัดส่วนเดิม (640×640) จะพิมพ์ออกมาคมกว่า"
                value={form.signatureKey ?? ''}
                url={form.signatureKey ? photoUrl(form.signatureKey) : null}
                onChange={(next) => setForm((f) => ({ ...f, signatureKey: next?.key ?? '' }))}
              />

              {form.signatureKey ? (
                <div className="mt-3">
                  <p className="doc-label">ตัวอย่างบนเอกสาร</p>
                  <div className="inline-block rounded-lg border border-[var(--color-line)] bg-white p-3">
                    {/* กล่องสัดส่วนเดียวกับช่องจริงบนเอกสาร คนตั้งค่าจึงเห็นว่าลายเซ็นจะใหญ่แค่ไหน
                        — สูงพอสำหรับลายเซ็นทรงจัตุรัส (320×320) โดยไม่บีบให้เล็กลง */}
                    <div className="grid place-items-end" style={{ width: 320, height: 160 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photoUrl(form.signatureKey)}
                        alt="ลายเซ็นผู้มีอำนาจลงนาม"
                        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                      />
                    </div>
                    <div className="border-t border-slate-300 pt-1 text-center text-xs text-slate-600" style={{ width: 320 }}>
                      {form.authorizedSigner || '— ยังไม่ได้กรอกชื่อผู้มีอำนาจลงนาม —'}
                      {form.signerPosition ? <span className="block">{form.signerPosition}</span> : null}
                    </div>
                  </div>
                </div>
              ) : null}

              <p className="hint mt-2">
                อัปโหลดแล้วกดบันทึก จากนั้นที่หน้าใบเสนอราคาจะมีให้ติ๊ก “ใช้ลายเซ็นดิจิทัล” ทีละใบ
                — ไม่ได้แปะให้อัตโนมัติทุกใบ
              </p>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ตัวอย่างหัวเอกสาร</h3>
            </div>
            <div className="card-body">
              <div className="rounded-lg border border-[var(--color-line)] bg-white text-slate-900 p-4">
                <p className="font-bold text-base">{form.legalName || form.name}</p>
                <p className="text-sm text-slate-600">{composeAddress(form) ?? '— ยังไม่ได้กรอกที่อยู่ —'}</p>
                <p className="text-sm text-slate-600">
                  {form.phone ? `โทร. ${form.phone}` : ''}
                  {form.email ? ` · ${form.email}` : ''}
                </p>
                <p className="text-sm text-slate-600">
                  {form.taxId ? `เลขประจำตัวผู้เสียภาษี ${form.taxId}` : '— ยังไม่ได้กรอกเลขผู้เสียภาษี —'}
                  {form.branchName ? ` (${form.branchName})` : ''}
                </p>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">บัญชีรับเงิน + เงื่อนไขมาตรฐาน</h3>
            </div>
            <div className="card-body grid gap-4 sm:grid-cols-2">
              <Field label="ธนาคาร" id="c-bank" value={form.bankName} onChange={set('bankName')} />
              <Field label="ชื่อบัญชี" id="c-bankname" value={form.bankAccountName} onChange={set('bankAccountName')} />
              <Field label="เลขที่บัญชี" id="c-bankno" value={form.bankAccountNo} onChange={set('bankAccountNo')} />
              <div />
              <Field
                label="เงื่อนไขมาตรฐานในใบเสนอราคา"
                id="c-terms"
                value={form.quotationTerms}
                onChange={set('quotationTerms')}
                textarea
                full
                hint="ข้อความนี้จะถูกใส่ในใบเสนอราคาใหม่ทุกใบ แก้เฉพาะใบได้"
              />
            </div>
          </section>
        </div>
      ) : null}

      {/* ---------- ภาษี ---------- */}
      {tab === 'tax' ? (
        <div className="space-y-4">
          <section className="card">
            <div className="card-body space-y-4">
              <label className="flex items-start gap-3 p-3 rounded-lg border border-[var(--color-line-strong)] cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                  checked={Boolean(form.vatRegistered)}
                  onChange={setBool('vatRegistered')}
                />
                <span>
                  <span className="block text-sm font-medium">บริษัทนี้จดทะเบียนภาษีมูลค่าเพิ่ม (VAT)</span>
                  <span className="block text-xs text-[var(--color-ink-soft)] mt-0.5 leading-relaxed">
                    เปิด = ออกใบกำกับภาษีและใบเสร็จรับเงิน/ใบกำกับภาษีได้
                    <br />
                    ปิด = ออกได้เฉพาะใบเสร็จรับเงินธรรมดา และเอกสารจะไม่คิด VAT
                  </span>
                </span>
              </label>

              {form.vatRegistered ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="อัตราภาษีมูลค่าเพิ่ม (%)"
                      id="c-vatrate"
                      type="number"
                      value={form.vatRate}
                      onChange={set('vatRate')}
                      step="0.01"
                    />
                    <Field
                      label="หัก ณ ที่จ่ายเริ่มต้น (%)"
                      id="c-wht"
                      type="number"
                      value={form.withholdingRate ?? ''}
                      onChange={set('withholdingRate')}
                      step="0.5"
                      placeholder="เช่น 3"
                      hint="เว้นว่าง = ไม่ตั้งค่าเริ่มต้น"
                    />
                  </div>

                  <label className="flex items-start gap-3 p-3 rounded-lg border border-[var(--color-line-strong)] cursor-pointer">
                    <input
                      type="checkbox"
                      className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                      checked={form.receiptChargesVat !== false}
                      onChange={setBool('receiptChargesVat')}
                    />
                    <span>
                      <span className="block text-sm font-medium">ใบเสร็จที่ไม่ได้ออกใบกำกับภาษี คิด VAT</span>
                      <span className="block text-xs text-[var(--color-ink-soft)] mt-0.5">
                        ใช้กับบิลหน้าร้าน &ldquo;ใบเสร็จ&rdquo; และ &ldquo;ขายเชื่อ&rdquo; (ไม่ใช่ใบกำกับภาษี) · เปิด = ถอด VAT จากราคาเป็นภาษีขาย ·
                        ปิด = ไม่คิด VAT ในบิลแบบนี้ — ยืนยันกับผู้ทำบัญชีก่อนเปลี่ยน มีผลกับบิลที่ออกหลังจากนี้เท่านั้น
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-3 p-3 rounded-lg border border-[var(--color-line-strong)] cursor-pointer">
                    <input
                      type="checkbox"
                      className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                      checked={Boolean(form.priceIncludesVat)}
                      onChange={setBool('priceIncludesVat')}
                    />
                    <span>
                      <span className="block text-sm font-medium">ราคาที่กรอกรวม VAT แล้ว</span>
                      <span className="block text-xs text-[var(--color-ink-soft)] mt-0.5">
                        เปิด = ระบบจะถอด VAT ออกมาแสดง ยอดสุทธิไม่เปลี่ยน · ปิด = บวก VAT เพิ่มท้ายบิล
                      </span>
                    </span>
                  </label>
                </>
              ) : (
                <p className="text-sm text-[var(--color-ink-soft)] rounded-lg bg-[var(--color-surface-muted)] p-3 leading-relaxed">
                  บริษัทนี้ตั้งเป็น <strong>ไม่มี VAT</strong> — เอกสารที่ออกจะไม่มีบรรทัดภาษีมูลค่าเพิ่ม
                  และชนิด &ldquo;ใบกำกับภาษี&rdquo; จะไม่ปรากฏในฟอร์มออกเอกสาร
                </p>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">รูปแบบเลขที่เอกสาร</h3>
            </div>
            <div className="card-body space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-[var(--color-brand)]"
                  checked={Boolean(form.numberUsesBuddhistYear)}
                  onChange={setBool('numberUsesBuddhistYear')}
                />
                ใช้ปี พ.ศ. ในเลขที่เอกสาร
              </label>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <PrefixField label="ใบเสนอราคา" id="c-p1" field="quotationPrefix" form={form} set={set} docType="quotation" />
                <PrefixField label="ใบแจ้งหนี้" id="c-p2" field="invoicePrefix" form={form} set={set} docType="invoice" />
                <PrefixField label="ใบเสร็จรับเงิน" id="c-p3" field="receiptPrefix" form={form} set={set} docType="receipt" />
                <PrefixField label="ใบกำกับภาษี" id="c-p4" field="taxInvoicePrefix" form={form} set={set} docType="tax_invoice" />
                <PrefixField label="ใบลดหนี้" id="c-p5" field="creditNotePrefix" form={form} set={set} docType="credit_note" />
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {/* ---------- เงินเดือน ---------- */}
      {tab === 'payroll' ? (
        <div className="space-y-4">
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">รอบเงินเดือน</h3>
            </div>
            <div className="card-body grid gap-4 sm:grid-cols-2">
              <Field
                label="วันตัดรอบ"
                id="c-cutoff"
                type="number"
                min="1"
                max="28"
                value={form.payrollCutoffDay}
                onChange={set('payrollCutoffDay')}
                hint={`ทำ OT วันที่ ${Number(form.payrollCutoffDay || 25) + 1} ขึ้นไป จะถูกยกไปคิดในรอบเดือนถัดไป`}
              />
              <Field label="วันจ่ายเงินเดือน" id="c-payday" type="number" min="1" max="31" value={form.payDayOfMonth} onChange={set('payDayOfMonth')} />
              <Field label="ชั่วโมงทำงานต่อวัน" id="c-hrs" type="number" step="0.5" value={form.workHoursPerDay} onChange={set('workHoursPerDay')} />
              <Field
                label="จำนวนวันต่อเดือน (ตัวหาร)"
                id="c-days"
                type="number"
                step="0.5"
                value={form.workDaysPerMonth}
                onChange={set('workDaysPerMonth')}
                hint="ค่าจ้างรายชั่วโมง = เงินเดือน ÷ ค่านี้ ÷ ชั่วโมงต่อวัน"
              />
            </div>
          </section>

          {/* ---------- ลงเวลาเข้างาน ---------- */}
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ลงเวลาเข้างาน</h3>
            </div>
            <div className="card-body space-y-4">
              {/*
                วันหยุดประจำสัปดาห์ — มีผลกับการนับวันลาโดยตรง
                ธุรกิจที่เปิดทุกวัน (รถตู้ · จัดเลี้ยง) ต้องไม่ติ๊กอะไรเลย ไม่งั้น
                พนักงานยื่นลาวันเสาร์–อาทิตย์ไม่ได้ ระบบจะตอบว่าเป็นวันหยุดอยู่แล้ว
              */}
              <div className="field mb-0">
                <label className="label">วันหยุดประจำสัปดาห์</label>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((name, index) => {
                    const off = (form.weeklyDaysOff ?? []).includes(index);
                    return (
                      <button
                        key={index}
                        type="button"
                        className={`badge cursor-pointer ${off ? 'badge-danger' : 'badge-neutral'}`}
                        onClick={() =>
                          setForm((f) => {
                            const current = f.weeklyDaysOff ?? [];
                            return {
                              ...f,
                              weeklyDaysOff: current.includes(index)
                                ? current.filter((d) => d !== index)
                                : [...current, index].sort(),
                            };
                          })
                        }
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
                <p className="hint">
                  วันที่ติ๊กไว้จะไม่ถูกนับเป็นวันลา — ไม่ติ๊กเลยแปลว่าทำงานทุกวัน
                  {(form.weeklyDaysOff ?? []).length === 0
                    ? ' (ตอนนี้: ทำงานทุกวัน ยื่นลาวันไหนก็ได้)'
                    : ''}
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="เวลาเข้างาน"
                  id="c-workstart"
                  type="time"
                  value={form.workStartTime ?? '09:00'}
                  onChange={set('workStartTime')}
                  hint="เวลาที่ถือว่าเริ่มงานตามระเบียบของบริษัท"
                />
                <Field
                  label="ผ่อนผัน (นาที)"
                  id="c-grace"
                  type="number"
                  min="0"
                  max="240"
                  value={form.lateGraceMinutes ?? 15}
                  onChange={set('lateGraceMinutes')}
                  hint={`มาถึง ${addMinutes(form.workStartTime ?? '09:00', Number(form.lateGraceMinutes ?? 15))} น. ยังไม่ถือว่าสาย`}
                  disabled={!form.lateCheckEnabled}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="เวลาเลิกงาน"
                  id="c-workend"
                  type="time"
                  value={form.workEndTime ?? '18:00'}
                  onChange={set('workEndTime')}
                  hint="ใช้ดูว่ากลับก่อนเวลาไหม และเป็นฐานของชั่วโมงงานเต็มวัน"
                />
                <Field
                  label="เวลาพัก (นาที)"
                  id="c-break"
                  type="number"
                  min="0"
                  max="480"
                  value={form.breakMinutes ?? 60}
                  onChange={set('breakMinutes')}
                  hint="หักออกจากชั่วโมงทำงานของวัน — ชั่วโมงทำงาน = ออก − เข้า − ค่านี้"
                />
              </div>

              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                  checked={form.lateCheckEnabled !== false}
                  onChange={setBool('lateCheckEnabled')}
                />
                <span>
                  เปิดระบบตรวจมาสาย
                  <span className="block text-xs text-[var(--color-ink-muted)] leading-relaxed">
                    ปิดไว้เมื่อบริษัทใช้เวลาเข้างานยืดหยุ่น — ระบบยังบันทึกเวลาเข้างานตามจริงทุกครั้ง
                    แต่จะไม่ติดป้าย &ldquo;สาย&rdquo; และไม่นับนาทีสายในรายงาน
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* ---------- ขอบเขตที่ทำงาน ---------- */}
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ขอบเขตที่ลงเวลาได้ (Geofence)</h3>
            </div>
            <div className="card-body space-y-4">
              <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
                เว้นรัศมีว่างไว้ = ลงเวลาจากที่ไหนก็ได้ (ระบบยังเก็บพิกัดทุกครั้งอยู่แล้ว) —
                เหมาะกับบริษัทที่มีคนขับรถหรือทีมที่ทำงานนอกสถานที่
              </p>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field
                  label="ละติจูด"
                  id="c-lat"
                  type="number"
                  step="0.0000001"
                  value={form.officeLat ?? ''}
                  onChange={set('officeLat')}
                />
                <Field
                  label="ลองจิจูด"
                  id="c-lng"
                  type="number"
                  step="0.0000001"
                  value={form.officeLng ?? ''}
                  onChange={set('officeLng')}
                />
                <Field
                  label="รัศมี (เมตร)"
                  id="c-radius"
                  type="number"
                  min="0"
                  step="10"
                  value={form.geofenceRadiusM ?? ''}
                  onChange={set('geofenceRadiusM')}
                  hint="แนะนำ 150–300 ม."
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-secondary btn-sm" onClick={useCurrentLocation}>
                  <MapPin size={14} /> ใช้ตำแหน่งปัจจุบันเป็นที่ตั้งสำนักงาน
                </button>
                {form.officeLat && form.officeLng ? (
                  <a
                    className="text-sm text-[var(--color-brand)] hover:underline"
                    href={`https://www.google.com/maps?q=${form.officeLat},${form.officeLng}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    เปิดดูบนแผนที่
                  </a>
                ) : null}
              </div>

              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                  checked={form.geofenceStrict === true}
                  onChange={setBool('geofenceStrict')}
                />
                <span>
                  บังคับ — อยู่นอกรัศมีแล้วกดลงเวลาไม่ได้เลย
                  <span className="block text-xs text-[var(--color-ink-muted)] leading-relaxed">
                    ไม่ติ๊กไว้ = ยังกดได้ตามปกติ แต่รายการนั้นจะติดป้าย &ldquo;นอกพื้นที่&rdquo;
                    พร้อมระยะห่าง ให้ฝ่ายบุคคลตรวจย้อนหลังได้ — เริ่มจากแบบไม่บังคับก่อนปลอดภัยกว่า
                    เพราะ GPS ในอาคารคลาดเคลื่อนได้มาก
                  </span>
                </span>
              </label>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ตัวคูณค่าล่วงเวลา</h3>
            </div>
            <div className="card-body grid gap-4 sm:grid-cols-3">
              <Field label="OT วันทำงานปกติ" id="c-ot1" type="number" step="0.1" value={form.otMultiplierWorkday} onChange={set('otMultiplierWorkday')} hint="กฎหมายกำหนด 1.5" />
              <Field label="ทำงานในวันหยุด" id="c-ot2" type="number" step="0.1" value={form.otMultiplierHolidayWork} onChange={set('otMultiplierHolidayWork')} hint="ลูกจ้างรายเดือน = 1" />
              <Field label="OT ในวันหยุด" id="c-ot3" type="number" step="0.1" value={form.otMultiplierHolidayOt} onChange={set('otMultiplierHolidayOt')} hint="กฎหมายกำหนด 3" />
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">ประกันสังคม</h3>
            </div>
            <div className="card-body space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-[var(--color-brand)]"
                  checked={Boolean(form.socialSecurityEnabled)}
                  onChange={setBool('socialSecurityEnabled')}
                />
                หักประกันสังคมจากเงินเดือน
              </label>
              {form.socialSecurityEnabled ? (
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="อัตรา (%)" id="c-sso" type="number" step="0.1" value={form.socialSecurityRate} onChange={set('socialSecurityRate')} />
                  <Field label="ฐานขั้นต่ำ (บาท)" id="c-ssomin" type="number" value={form.socialSecurityMin} onChange={set('socialSecurityMin')} />
                  <Field label="ฐานสูงสุด (บาท)" id="c-ssomax" type="number" value={form.socialSecurityMax} onChange={set('socialSecurityMax')} hint={`ตามกฎหมายปีนี้ ${legalSsoMax().toLocaleString('th-TH')} บาท (หักสูงสุด ${(legalSsoMax() * 0.05).toLocaleString('th-TH')}) · รอบเงินเดือนใช้ค่าตามกฎหมายเสมอถ้าค่านี้ต่ำกว่า`} />
                </div>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}

      {/* แถบ "แผนก" ไม่มีเนื้อหาในฟอร์มนี้ — หน้าแม่วาด DepartmentManager ไว้นอกฟอร์ม
          เพราะมันมีฟอร์มเพิ่มแผนกของตัวเอง และฟอร์มซ้อนฟอร์มเป็น HTML ที่ใช้ไม่ได้
          (กดบันทึกแผนกจะไปสั่งบันทึกโปรไฟล์บริษัทแทน) */}
    </form>
  );
}

/** '09:00' + 15 → '09:15' — ใช้แสดงเส้นผ่อนผันให้เห็นเป็นเวลาจริง ไม่ใช่ตัวเลขนาที */
function addMinutes(time, minutes) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? ''));
  if (!match || !Number.isFinite(minutes)) return time ?? '-';
  const total = (Number(match[1]) * 60 + Number(match[2]) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function Field({ label, id, value, onChange, hint, textarea, full, ...rest }) {
  return (
    <div className={`field ${full ? 'sm:col-span-2' : ''}`}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {textarea ? (
        <textarea id={id} className="textarea" value={value ?? ''} onChange={onChange} {...rest} />
      ) : (
        <input id={id} className="input" value={value ?? ''} onChange={onChange} {...rest} />
      )}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

function PrefixField({ label, id, field, form, set, docType }) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="input" maxLength={10} value={form[field] ?? ''} onChange={set(field)} />
      <p className="hint tnum">{previewDocNumber(form, docType)}</p>
    </div>
  );
}
