'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Send, Sparkles, Trash2 } from 'lucide-react';

export async function call(url, method, body) {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `เกิดข้อผิดพลาด (${res.status})`);
  return data;
}

/** ปุ่มเปิด/ปิดการสร้างอัตโนมัติ — บันทึกทันทีที่กด */
export function AutoSwitch({ profileId, initial, withLabel = true }) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  async function toggle(e) {
    e.stopPropagation();
    const next = !on;
    setOn(next);
    setBusy(true);
    try {
      await call(`/api/content-ai/profiles/${profileId}`, 'PATCH', { autoDaily: next });
      toast.success(next ? 'เปิดการสร้างอัตโนมัติแล้ว' : 'ปิดการสร้างอัตโนมัติแล้ว');
      router.refresh();
    } catch (err) {
      setOn(!next);
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="สร้างอัตโนมัติ"
        disabled={busy}
        onClick={toggle}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line)]'}`}
      >
        <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${on ? 'translate-x-[1.15rem]' : 'translate-x-[0.15rem]'}`} />
      </button>
      {withLabel ? (
        <span className={`text-sm ${on ? 'text-[var(--color-ok)]' : 'text-[var(--color-ink-muted)]'}`}>
          {on ? 'การสร้างอัตโนมัติกำลังทำงานอยู่' : 'ปิดการสร้างอัตโนมัติ'}
        </span>
      ) : null}
    </span>
  );
}

/** สร้างคอนเทนต์ทันที — เข้าคิวแล้วเปิดหน้ารายงาน (หน้ารายงานรีเฟรชสถานะเองจนเสร็จ) */
export function RunNowButton({ profileId, disabled, className = 'btn btn-primary btn-sm' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run(e) {
    e.stopPropagation();
    setBusy(true);
    try {
      const d = await call('/api/content-ai/run', 'POST', { profileId });
      toast.success(
        d.existing
          ? 'หัวข้อนี้มีงานในคิวอยู่แล้ว — เปิดงานเดิมให้'
          : d.position > 1
            ? `เข้าคิวแล้ว · ลำดับที่ ${d.position}`
            : 'เริ่มสร้างคอนเทนต์แล้ว · ประมาณ 1 นาที'
      );
      router.push(`/content-ai/${profileId}/${d.report.id}`);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  }
  return (
    <button type="button" className={className} onClick={run} disabled={busy || disabled}>
      {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />}
      สร้างคอนเทนต์ทันที
    </button>
  );
}

/** รีเฟรชหน้าเป็นระยะระหว่างงานรอคิว/กำลังทำ */
export function AutoRefresh({ everyMs = 5000 }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}

/** ป้ายสถานะงาน */
export function StatusBadge({ status, sent, sendError }) {
  if (status === 'done') {
    return (
      <>
        <span className="badge badge-ok">{sent ? 'ส่ง Telegram แล้ว' : 'เสร็จ'}</span>
        {sendError && !sent ? <span className="badge badge-danger ms-1" title={sendError}>ส่งไม่สำเร็จ</span> : null}
      </>
    );
  }
  if (status === 'error') return <span className="badge badge-danger">ผิดพลาด</span>;
  if (status === 'queued') return <span className="badge badge-neutral">รอคิว</span>;
  return <span className="badge badge-warn">กำลังสร้าง</span>;
}

/** แถวในตาราง กดแล้วไปหน้าถัดไป */
export function LinkRow({ href, children }) {
  const router = useRouter();
  return (
    <tr className="cursor-pointer" onClick={() => router.push(href)}>
      {children}
    </tr>
  );
}

export function DeleteTopicButton({ profileId, name }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  async function del() {
    try {
      await call(`/api/content-ai/profiles/${profileId}`, 'DELETE');
      toast.success('ลบหัวข้อแล้ว');
      router.push('/content-ai');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  return ask ? (
    <span className="inline-flex items-center gap-1.5 text-sm">
      ลบ {name} และรายงานทั้งหมด?
      <button type="button" className="btn btn-sm btn-danger" onClick={del}>
        ยืนยันลบ
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk(false)}>
        ยกเลิก
      </button>
    </span>
  ) : (
    <button type="button" className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={() => setAsk(true)} aria-label="ลบหัวข้อ">
      <Trash2 size={14} />
    </button>
  );
}

/**
 * Telegram ของหัวข้อนี้ — ใส่ API token ของบอท + ID กลุ่ม แล้วเปิดใช้
 * เปิดใช้/บันทึกทุกครั้งระบบส่งข้อความทดสอบเข้ากลุ่มก่อน ส่งไม่ผ่านไม่บันทึก
 */
export function TelegramPanel({ profileId, initial }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState(initial.chatId ?? '');
  const [busy, setBusy] = useState(null);
  const configured = Boolean(state.tokenMasked && state.chatId);

  async function save(enabled) {
    if (enabled && !token.trim() && !state.tokenMasked) {
      toast.error('กรุณาใส่ API token ของบอท Telegram');
      return;
    }
    setBusy(enabled ? 'save' : 'off');
    try {
      const body = enabled || token.trim() || chatId.trim() !== (state.chatId ?? '') ? { enabled, chatId: chatId.trim() } : { enabled };
      if (token.trim()) body.botToken = token.trim();
      const d = await call(`/api/content-ai/profiles/${profileId}/telegram`, 'POST', body);
      setState(d.telegram);
      setChatId(d.telegram.chatId ?? '');
      setToken('');
      toast.success(enabled ? 'เปิดใช้แล้ว — ส่งข้อความทดสอบเข้ากลุ่มแล้ว' : 'ปิดการส่ง Telegram แล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('remove');
    try {
      const d = await call(`/api/content-ai/profiles/${profileId}/telegram`, 'DELETE');
      setState(d.telegram);
      setChatId('');
      setToken('');
      toast.success('ลบการตั้งค่า Telegram แล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card">
      <div className="card-header">
        <h3 className="card-title">ส่งเข้า Telegram</h3>
        <span className="inline-flex items-center gap-2 text-sm">
          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            aria-label="เปิดใช้การส่ง Telegram"
            disabled={Boolean(busy)}
            onClick={() => save(!state.enabled)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${state.enabled ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line)]'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${state.enabled ? 'translate-x-[1.15rem]' : 'translate-x-[0.15rem]'}`} />
          </button>
          <span className={state.enabled ? 'text-[var(--color-ok)]' : 'text-[var(--color-ink-muted)]'}>{state.enabled ? 'เปิดใช้อยู่' : 'ปิดอยู่'}</span>
        </span>
      </div>
      <div className="card-body space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="field mb-0">
            <label className="label">API token ของบอท</label>
            <input
              className="input font-mono text-xs"
              autoComplete="off"
              placeholder={state.tokenMasked ? `${state.tokenMasked} (เว้นว่าง = ใช้ตัวเดิม)` : '123456789:AAH...'}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <div className="field mb-0">
            <label className="label">ID กลุ่ม</label>
            <input className="input font-mono text-xs" placeholder="-1001234567890 (เว้นว่าง = ตรวจหาให้)" value={chatId} onChange={(e) => setChatId(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => save(true)} disabled={Boolean(busy)}>
            {busy === 'save' ? <LoaderCircle size={14} className="animate-spin" /> : null} {configured ? 'บันทึก + ส่งทดสอบ' : 'เชื่อมต่อ + เปิดใช้'}
          </button>
          {configured ? (
            <button type="button" className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={remove} disabled={Boolean(busy)}>
              ลบการตั้งค่า
            </button>
          ) : null}
          {state.bot ? <span className="text-xs text-[var(--color-ink-muted)]">บอท @{state.bot}</span> : null}
        </div>
        <ol className="list-decimal ps-5 text-xs text-[var(--color-ink-muted)] space-y-0.5">
          <li>สร้างบอทกับ @BotFather ใน Telegram (คำสั่ง /newbot) แล้วคัดลอก API token มาวาง</li>
          <li>เพิ่มบอทเข้ากลุ่มที่ต้องการรับคอนเทนต์ แล้วพิมพ์ /start ในกลุ่ม 1 ครั้ง</li>
          <li>กรอก ID กลุ่ม (ขึ้นต้น -100…) หรือเว้นว่างให้ระบบตรวจหาจากข้อความล่าสุดถึงบอท</li>
        </ol>
        <p className="text-xs text-[var(--color-ink-muted)]">เมื่อเปิดใช้ ทุกครั้งที่ AI สร้างคอนเทนต์ (ทั้งอัตโนมัติ 10:00 น. และกดสร้างทันที) จะส่งสรุปเข้ากลุ่มนี้</p>
      </div>
    </section>
  );
}

/** ส่งรายงานนี้เข้า Telegram อีกครั้ง */
export function ResendButton({ reportId }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await call(`/api/content-ai/reports/${reportId}/send`, 'POST');
          toast.success('ส่งเข้า Telegram แล้ว');
          router.refresh();
        } catch (e) {
          toast.error(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />} ส่งเข้า Telegram
    </button>
  );
}
