'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  Database,
  Bot,
  MessageCircle,
  Plug,
  LoaderCircle,
  Save,
  PlugZap,
  TableProperties,
  ArrowUpFromLine,
  Eye,
  EyeOff,
  Image,
} from 'lucide-react';
import { Card, StatusBadge } from '@/components/ui';
import PhotoUpload from '@/components/PhotoUpload';

const SECTIONS = [
  {
    category: 'ai_history',
    title: 'ประวัติแชท AI — Cloudflare D1',
    icon: Database,
    intro:
      'ประวัติการสนทนาของผู้ช่วย AI เก็บบน Cloudflare D1 กรอกค่าสามตัวนี้แล้วกด "สร้างตาราง" ระบบจะเตรียมฐานข้อมูลให้เอง ไม่ต้องใช้ wrangler',
  },
  {
    category: 'ai',
    title: 'ผู้ช่วย AI — API key',
    icon: Bot,
    intro: 'ใส่อย่างน้อยหนึ่งค่าเพื่อเปิดใช้งานหน้าแชท สลับโมเดลระหว่างสนทนาได้',
  },
  // ค่าของ LINE ทั้งหมดย้ายไปอยู่ที่หน้า "แจ้งเตือน LINE" หน้าเดียว —
  // เดิมมีสองที่ (token ที่นี่ · กลุ่มที่โน่น) ทำให้คนตั้งค่าต้องเดาว่าอะไรอยู่หน้าไหน
  {
    category: 'branding',
    title: 'หน้าตาระบบ',
    icon: Image,
    intro:
      'ไอคอนที่ขึ้นบนแท็บเบราว์เซอร์และตอนเพิ่มระบบลงหน้าจอมือถือ — เป็นค่าของทั้งระบบ ไม่แยกตามบริษัท',
  },
  {
    category: 'integration',
    title: 'ย้ายข้อมูลจากระบบเดิม',
    icon: Plug,
    intro: 'ใช้เฉพาะตอนย้ายข้อมูลเข้ามาที่ cloud db — หลังย้ายเสร็จลบค่าทิ้งได้',
  },
];

/**
 * ตั้งค่าการเชื่อมต่อจากหน้าเว็บ แทนการแก้ไฟล์ .env แล้วรีสตาร์ท
 *
 * ค่าลับแสดงเป็นค่าที่ปิดบัง (••••abcd) — ไม่แตะช่องไหน ระบบจะไม่เขียนทับค่าเดิม
 * พิมพ์ทับเมื่อไรจึงถือว่าตั้งค่าใหม่ ซึ่งเป็นพฤติกรรมเดียวกับช่องข้อมูลอ่อนไหว
 * ในหน้าโปรไฟล์พนักงาน
 */
export default function SystemSettingsForm({ settings, d1Health, stats, storeMode }) {
  const router = useRouter();
  const [values, setValues] = useState({});
  const [reveal, setReveal] = useState({});
  const [busy, setBusy] = useState(null);
  const [health, setHealth] = useState(d1Health);
  const [counts, setCounts] = useState(stats);

  const byCategory = (category) => settings.filter((s) => s.category === category);

  function set(key, value) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  async function save() {
    if (Object.keys(values).length === 0) {
      toast('ยังไม่มีการเปลี่ยนแปลง');
      return;
    }
    setBusy('save');
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกค่าตั้งค่าแล้ว — มีผลทันทีโดยไม่ต้องรีสตาร์ท');
      setValues({});
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function d1Action(action, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(action);
    try {
      const res = await fetch('/api/settings/d1', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        return;
      }

      if (data.health) setHealth(data.health);
      if (data.stats) setCounts(data.stats);

      if (action === 'test') {
        data.health?.ok
          ? toast.success(`เชื่อมต่อ D1 สำเร็จ (${data.health.latencyMs} ms)`)
          : toast.error(data.health?.error ?? 'เชื่อมต่อไม่ได้');
      } else if (action === 'initSchema') {
        toast.success('สร้างตารางบน D1 เรียบร้อย');
      } else if (action === 'migrate') {
        const r = data.result;
        toast.success(
          `ย้ายแล้ว ${r.movedConversations} บทสนทนา ${r.movedMessages} ข้อความ (ข้าม ${r.skipped} ที่มีอยู่แล้ว)`
        );
      }
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  const d1Fields = byCategory('ai_history');
  const d1Ready = d1Fields.every((f) => f.configured);

  return (
    <div className="space-y-5">
      {SECTIONS.map((section) => {
        const fields = byCategory(section.category);
        if (fields.length === 0) return null;
        const Icon = section.icon;

        return (
          <Card
            key={section.category}
            title={
              <span className="flex items-center gap-2">
                <Icon size={16} /> {section.title}
              </span>
            }
            action={
              section.category === 'ai_history' ? (
                <StatusBadge
                  status={storeMode === 'd1' ? 'success' : 'skipped'}
                  label={storeMode === 'd1' ? 'ใช้ D1 อยู่' : 'ใช้ PostgreSQL สำรอง'}
                />
              ) : null
            }
          >
            <p className="text-sm text-[var(--color-ink-soft)] mb-4 leading-relaxed">{section.intro}</p>

            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map((f) =>
                /**
                 * ช่องที่เป็นรูปใช้ตัวอัปโหลดแทนช่องข้อความ
                 *
                 * ค่าที่เก็บคือ storage key ซึ่งไม่มีใครพิมพ์เองได้ — ถ้าปล่อยเป็นช่อง
                 * ข้อความเหมือนค่าอื่น จะกลายเป็นช่องที่ดูกรอกได้แต่กรอกแล้วพัง
                 */
                f.type === 'photo' ? (
                  <div key={f.key} className="field sm:col-span-2">
                    <PhotoUpload
                      purpose={f.photoPurpose}
                      label={f.label}
                      hint={f.hint}
                      value={values[f.key] ?? f.value ?? ''}
                      url={f.value || values[f.key] ? '/api/branding/favicon' : null}
                      onChange={(picked) => set(f.key, picked?.key ?? '')}
                    />
                    {f.value || values[f.key] ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm mt-2 text-[var(--color-danger)]"
                        onClick={() => set(f.key, '')}
                      >
                        เอาไอคอนออก (กลับไปใช้ค่าเริ่มต้นของเบราว์เซอร์)
                      </button>
                    ) : null}
                    <p className="hint">
                      อัปโหลดแล้วอย่าลืมกด &ldquo;บันทึก&rdquo; ด้านบน · เปลี่ยนแล้วแท็บที่เปิดค้างอยู่
                      ต้องรีเฟรชหนึ่งครั้งถึงจะเห็นไอคอนใหม่
                    </p>
                  </div>
                ) : (
                <div key={f.key} className={`field ${f.secret ? 'sm:col-span-2' : ''}`}>
                  <label className="label flex items-center justify-between gap-2" htmlFor={f.key}>
                    <span>{f.label}</span>
                    <span className="flex items-center gap-1.5">
                      {f.source === 'env' ? (
                        <span className="badge badge-neutral" title={`ค่ามาจาก ${f.envKey} ในไฟล์ .env`}>
                          จาก .env
                        </span>
                      ) : f.source === 'database' ? (
                        <span className="badge badge-ok">บันทึกไว้แล้ว</span>
                      ) : (
                        <span className="badge badge-warn">ยังไม่ตั้งค่า</span>
                      )}
                    </span>
                  </label>

                  <div className="relative">
                    <input
                      id={f.key}
                      className={`input ${f.secret ? 'pe-10 font-mono text-xs' : ''}`}
                      type={f.secret && !reveal[f.key] ? 'password' : 'text'}
                      placeholder={f.display ?? f.placeholder ?? ''}
                      value={values[f.key] ?? ''}
                      onChange={(e) => set(f.key, e.target.value)}
                      autoComplete="off"
                      spellCheck="false"
                    />
                    {f.secret ? (
                      <button
                        type="button"
                        className="absolute inset-y-0 end-0 px-3 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                        onClick={() => setReveal((p) => ({ ...p, [f.key]: !p[f.key] }))}
                        aria-label={reveal[f.key] ? 'ซ่อน' : 'แสดง'}
                      >
                        {reveal[f.key] ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    ) : null}
                  </div>

                  {f.hint ? <p className="hint">{f.hint}</p> : null}
                  {f.configured && f.secret ? (
                    <p className="hint">
                      ค่าปัจจุบัน <code>{f.display}</code> — เว้นว่างไว้ถ้าไม่ต้องการเปลี่ยน
                    </p>
                  ) : null}
                </div>
                )
              )}
            </div>

            {/* ---- เครื่องมือเฉพาะของ D1 ---- */}
            {section.category === 'ai_history' ? (
              <div className="mt-5 pt-4 border-t border-[var(--color-line)] space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => d1Action('test')}
                    disabled={Boolean(busy) || !d1Ready}
                  >
                    {busy === 'test' ? <LoaderCircle size={15} className="animate-spin" /> : <PlugZap size={15} />}
                    ทดสอบการเชื่อมต่อ
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => d1Action('initSchema')}
                    disabled={Boolean(busy) || !d1Ready}
                  >
                    {busy === 'initSchema' ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <TableProperties size={15} />
                    )}
                    สร้างตารางบน D1
                  </button>

                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      d1Action(
                        'migrate',
                        `ย้ายประวัติแชทที่เก็บอยู่ใน PostgreSQL (${counts?.postgres?.conversations ?? 0} บทสนทนา) ขึ้น D1?\n\nบทสนทนาที่มีอยู่บน D1 แล้วจะถูกข้าม รันซ้ำได้อย่างปลอดภัย`
                      )
                    }
                    disabled={Boolean(busy) || !d1Ready || !(counts?.postgres?.conversations > 0)}
                  >
                    {busy === 'migrate' ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <ArrowUpFromLine size={15} />
                    )}
                    ย้ายประวัติเดิมขึ้น D1
                  </button>
                </div>

                {!d1Ready ? (
                  <p className="text-xs text-[var(--color-ink-muted)]">
                    กรอกค่าให้ครบทั้งสามช่องแล้วกดบันทึกก่อน จึงจะทดสอบการเชื่อมต่อได้
                  </p>
                ) : null}

                {health ? (
                  <div
                    className={`rounded-lg px-3 py-2.5 text-sm ${
                      health.ok
                        ? 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]'
                        : 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                    }`}
                  >
                    {health.ok
                      ? `เชื่อมต่อ D1 ได้ (${health.latencyMs} ms)`
                      : `เชื่อมต่อไม่ได้: ${health.error}`}
                  </div>
                ) : null}

                {counts ? (
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2">
                      <p className="text-[0.6875rem] text-[var(--color-ink-muted)]">PostgreSQL (สำรอง)</p>
                      <p className="tnum">
                        {counts.postgres.conversations} บทสนทนา · {counts.postgres.messages} ข้อความ
                      </p>
                    </div>
                    <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2">
                      <p className="text-[0.6875rem] text-[var(--color-ink-muted)]">Cloudflare D1</p>
                      <p className="tnum">
                        {counts.d1
                          ? counts.d1.error
                            ? counts.d1.error
                            : `${counts.d1.conversations} บทสนทนา · ${counts.d1.messages} ข้อความ`
                          : 'ยังไม่ได้เชื่อมต่อ'}
                      </p>
                    </div>
                  </div>
                ) : null}

                <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
                  API Token ต้องมีสิทธิ์ <strong>Account → D1 → Edit</strong> เท่านั้น อย่าใช้ Global API Key ·
                  ค่า Token ถูกเข้ารหัส AES-256-GCM ก่อนบันทึก และไม่เคยถูกส่งกลับมาที่เบราว์เซอร์เป็นค่าเต็ม
                </p>
              </div>
            ) : null}
          </Card>
        );
      })}

      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy === 'save'}>
          {busy === 'save' ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
          บันทึกค่าตั้งค่า
        </button>
      </div>
    </div>
  );
}
