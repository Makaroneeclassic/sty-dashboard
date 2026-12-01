'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Send, Trash2, TriangleAlert, X } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';

/**
 * ปลายทางแจ้งเตือนทุกช่องทางในที่เดียว
 *
 * เดิมแยกเป็นสองการ์ด (กลุ่ม LINE / ห้อง Telegram) ที่มีปุ่มเพิ่ม ตารางปลายทาง และ
 * ตารางติ๊กเหตุการณ์ของใครของมัน — คนตั้งค่าต้องเลื่อนขึ้นลงเทียบเองว่าเหตุการณ์หนึ่ง
 * ส่งไปที่ไหนบ้าง ทั้งที่เป็นคำถามเดียว
 *
 * ตอนนี้เหลือตารางกากบาทตารางเดียว (เหตุการณ์ × ปลายทางทุกช่องทาง) และปุ่มเพิ่ม
 * ปุ่มเดียวที่เลือกช่องทางในกล่อง — เพิ่มช่องทางที่สามในอนาคตก็ไม่ต้องเพิ่มการ์ดอีก
 */

const CHANNELS = {
  line: { label: 'LINE', badge: 'badge-ok', unit: 'กลุ่ม' },
  telegram: { label: 'Telegram', badge: 'badge-info', unit: 'ห้อง' },
};

export default function ChannelManager({ eventTypes, lineReady, telegramReady }) {
  const router = useRouter();
  const [lineGroups, setLineGroups] = useState(null);
  const [lineSettings, setLineSettings] = useState([]);
  const [chats, setChats] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const [lineRes, tgRes] = await Promise.all([
        fetch('/api/notifications/groups').then((r) => r.json()),
        fetch('/api/notifications/telegram').then((r) => r.json()),
      ]);
      setLineGroups(lineRes.groups ?? []);
      setChats(tgRes.chats ?? []);
      setRoutes(tgRes.routes ?? []);
      // การผูกของฝั่ง LINE มากับหน้า ไม่มี endpoint แยก — อ่านจาก groups ที่นับมาให้
      const settings = await fetch('/api/notifications/settings')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (settings?.settings) setLineSettings(settings.settings);
    } catch {
      toast.error('โหลดข้อมูลปลายทางไม่สำเร็จ');
      setLineGroups([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** ปลายทางทั้งหมดเรียงรวมกัน — คอลัมน์ของตารางกากบาท */
  const destinations = [
    ...(lineGroups ?? []).map((g) => ({
      channel: 'line',
      id: g.id,
      name: g.name,
      ref: g.lineGroupId,
      isActive: g.isActive,
      hasOwnCredential: g.hasOwnToken,
      bound: g.boundEvents ?? 0,
    })),
    ...chats.map((c) => ({
      channel: 'telegram',
      id: c.id,
      name: c.name,
      ref: c.chatId,
      isActive: c.isActive,
      hasOwnCredential: c.hasOwnBot,
      bound: c.boundEvents ?? 0,
    })),
  ];

  const isOn = (eventType, dest) =>
    dest.channel === 'line'
      ? lineSettings.some((s) => s.eventType === eventType && s.lineGroupId === dest.id && s.isEnabled)
      : routes.some((r) => r.eventType === eventType && r.telegramChatId === dest.id && r.isEnabled);

  async function toggle(eventType, dest) {
    const key = `${eventType}:${dest.id}`;
    setBusy(key);
    try {
      const enabled = !isOn(eventType, dest);
      const url =
        dest.channel === 'line' ? '/api/notifications/settings' : '/api/notifications/telegram/routes';
      const body =
        dest.channel === 'line'
          ? { eventType, lineGroupId: dest.id, enabled }
          : { eventType, telegramChatId: dest.id, enabled };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      await load();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function test(dest) {
    setBusy(`test-${dest.id}`);
    try {
      const url =
        dest.channel === 'line' ? '/api/notifications/test' : '/api/notifications/telegram/test';
      const body = dest.channel === 'line' ? { lineGroupId: dest.id } : { telegramChatId: dest.id };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ส่งทดสอบไม่สำเร็จ');
        return;
      }
      if (data.success === false) {
        toast.error(data.error ?? 'ส่งไม่สำเร็จ');
        if (data.hint) toast(data.hint, { icon: 'ℹ️', duration: 8000 });
      } else {
        toast.success(data.message ?? 'ส่งข้อความทดสอบแล้ว');
      }
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function remove(dest) {
    const unit = CHANNELS[dest.channel].unit;
    if (!confirm(`ลบ${unit} "${dest.name}"?\nการผูกเหตุการณ์ของปลายทางนี้จะถูกลบตามไปด้วย`)) return;
    setBusy(dest.id);
    try {
      const url =
        dest.channel === 'line'
          ? `/api/notifications/groups?id=${dest.id}`
          : `/api/notifications/telegram?id=${dest.id}`;
      const res = await fetch(url, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        toast.error('ลบไม่สำเร็จ');
        return;
      }
      toast.success(`ลบ${unit}แล้ว`);
      await load();
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const ready = { line: lineReady, telegram: telegramReady };
  // เหตุการณ์ที่ไม่มีปลายทางเลย = เกิดขึ้นแล้วเงียบหาย ควรเตือนให้เห็นตั้งแต่หน้าตั้งค่า
  const orphanEvents = eventTypes.filter((e) => !destinations.some((d) => isOn(e.key, d)));

  return (
    <Card
      title={`ปลายทางแจ้งเตือน (${destinations.length})`}
      bodyClass=""
      action={
        <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
          <Plus size={14} /> เพิ่มปลายทาง
        </button>
      }
    >
      {lineGroups === null ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--color-ink-muted)]">
          <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
        </p>
      ) : destinations.length === 0 ? (
        <EmptyState
          icon="BellRing"
          title="ยังไม่ได้ตั้งปลายทางแจ้งเตือน"
          description="เพิ่มกลุ่ม LINE หรือห้อง Telegram แล้วเลือกว่าเหตุการณ์ไหนส่งไปที่ไหน"
        />
      ) : (
        <div className="p-4 space-y-4">
          {/* ---- รายการปลายทาง ---- */}
          <ul className="grid gap-2 sm:grid-cols-2">
            {destinations.map((d) => (
              <li
                key={`${d.channel}-${d.id}`}
                className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2.5"
              >
                <span className={`badge ${CHANNELS[d.channel].badge} shrink-0`}>
                  {CHANNELS[d.channel].label}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium truncate">
                    {d.name}
                    {d.isActive ? null : <span className="badge badge-neutral ms-2">ปิดอยู่</span>}
                  </span>
                  <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                    {d.ref} · ผูกไว้ {d.bound} เหตุการณ์
                    {d.hasOwnCredential ? ' · ใช้บัญชีของตัวเอง' : ''}
                  </span>
                </span>
                <button
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={() => test(d)}
                  disabled={busy === `test-${d.id}`}
                  title="ส่งข้อความทดสอบ"
                >
                  {busy === `test-${d.id}` ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : (
                    <Send size={14} />
                  )}
                </button>
                <button
                  className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] shrink-0"
                  onClick={() => remove(d)}
                  aria-label={`ลบ ${d.name}`}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>

          {!ready.line && destinations.some((d) => d.channel === 'line' && !d.hasOwnCredential) ? (
            <Warn>ยังไม่ได้ตั้ง LINE Channel Access Token — กลุ่ม LINE ที่ไม่มี token ของตัวเองจะยังส่งไม่ได้</Warn>
          ) : null}
          {!ready.telegram && destinations.some((d) => d.channel === 'telegram' && !d.hasOwnCredential) ? (
            <Warn>ยังไม่ได้ตั้งบอทกลางของ Telegram — ห้องที่ไม่มีบอทของตัวเองจะยังส่งไม่ได้</Warn>
          ) : null}
          {orphanEvents.length > 0 ? (
            <Warn>
              มี {orphanEvents.length} เหตุการณ์ที่ยังไม่ได้ผูกกับปลายทางไหนเลย — เกิดขึ้นแล้วจะไม่มีใครได้รับ
              ({orphanEvents.slice(0, 3).map((e) => e.labelTh).join(' · ')}
              {orphanEvents.length > 3 ? ' …' : ''})
            </Warn>
          ) : null}

          {/* ---- ตารางกากบาท: เหตุการณ์ × ปลายทาง ---- */}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ minWidth: '13rem' }}>เหตุการณ์</th>
                  {destinations.map((d) => (
                    <th key={`${d.channel}-${d.id}`} className="text-center">
                      <span className="block text-xs font-medium truncate max-w-24 mx-auto">{d.name}</span>
                      <span className={`badge ${CHANNELS[d.channel].badge} mt-1`}>
                        {CHANNELS[d.channel].label}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {eventTypes.map((event) => (
                  <tr key={event.key}>
                    <td className="text-sm">{event.labelTh}</td>
                    {destinations.map((d) => {
                      const key = `${event.key}:${d.id}`;
                      return (
                        <td key={`${d.channel}-${d.id}`} className="text-center">
                          {busy === key ? (
                            <LoaderCircle size={14} className="animate-spin inline" />
                          ) : (
                            <input
                              type="checkbox"
                              className="w-4 h-4 accent-[var(--color-brand)]"
                              checked={isOn(event.key, d)}
                              onChange={() => toggle(event.key, d)}
                              aria-label={`ส่ง ${event.labelTh} ไปที่ ${d.name}`}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding ? (
        <AddDestinationDialog
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            load();
            router.refresh();
          }}
        />
      ) : null}
    </Card>
  );
}

function Warn({ children }) {
  return (
    <p className="flex items-start gap-2 text-sm rounded-lg px-3 py-2.5 bg-[var(--color-warn-soft)] text-[var(--color-warn)]">
      <TriangleAlert size={16} className="shrink-0 mt-0.5" />
      <span>{children}</span>
    </p>
  );
}

/**
 * เพิ่มปลายทางใหม่ — เลือกช่องทางในกล่องเดียว
 *
 * แต่ละช่องทางกรอกคนละอย่าง (LINE ใช้ Group ID ที่ขึ้นต้นด้วย C · Telegram ใช้เลข
 * chat id ที่ติดลบเมื่อเป็นกลุ่ม) จึงสลับฟอร์มตามแถบที่เลือก แต่ยังเป็นปุ่มเดียวกัน
 */
function AddDestinationDialog({ onClose, onAdded }) {
  const [channel, setChannel] = useState('line');
  const [form, setForm] = useState({ name: '', ref: '', credential: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const url =
        channel === 'line' ? '/api/notifications/groups' : '/api/notifications/telegram';
      const body =
        channel === 'line'
          ? { name: form.name, lineGroupId: form.ref, channelToken: form.credential }
          : { name: form.name, chatId: form.ref, botToken: form.credential };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เพิ่มปลายทางไม่สำเร็จ');
        return;
      }
      toast.success('เพิ่มปลายทางแล้ว — กดปุ่มทดสอบเพื่อยืนยันว่าส่งได้จริง');
      onAdded();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const isLine = channel === 'line';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form onSubmit={submit} className="card w-full max-w-lg max-h-[90dvh] overflow-y-auto">
        <div className="card-header">
          <h3 className="card-title">เพิ่มปลายทางแจ้งเตือน</h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="card-body space-y-4">
          <div className="flex gap-1 border-b border-[var(--color-line)]">
            {Object.entries(CHANNELS).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setChannel(key);
                  setForm({ name: '', ref: '', credential: '' });
                }}
                className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  channel === key
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                }`}
              >
                {meta.label}
              </button>
            ))}
          </div>

          <ol className="text-sm text-[var(--color-ink-soft)] space-y-1.5 list-decimal ps-5 leading-relaxed">
            {isLine ? (
              <>
                <li>เชิญ LINE Official Account เข้ากลุ่มของทีม</li>
                <li>
                  หา Group ID จาก webhook ของ LINE (ขึ้นต้นด้วย <code>C</code> ตามด้วยตัวเลข–ตัวอักษร 32 ตัว)
                </li>
              </>
            ) : (
              <>
                <li>สร้างบอทกับ <strong>@BotFather</strong> แล้วคัดลอก token (ข้ามได้ถ้าตั้งบอทกลางไว้แล้ว)</li>
                <li>เชิญบอทเข้ากลุ่ม แล้วพิมพ์ <code>/start</code> ในกลุ่มหนึ่งครั้ง</li>
                <li>
                  ดู chat id ที่ <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code>
                </li>
              </>
            )}
          </ol>

          <div className="field">
            <label className="label" htmlFor="dest-name">
              ชื่อ{isLine ? 'กลุ่ม' : 'ห้อง'} (ไว้จำเอง) <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input id="dest-name" className="input" placeholder="เช่น กลุ่ม HR" value={form.name} onChange={set('name')} required />
          </div>

          <div className="field">
            <label className="label" htmlFor="dest-ref">
              {isLine ? 'LINE Group ID' : 'Telegram Chat ID'} <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="dest-ref"
              className={`input ${isLine ? 'font-mono text-sm' : 'tnum'}`}
              placeholder={isLine ? 'Cxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' : '-1001234567890'}
              value={form.ref}
              onChange={set('ref')}
              required
            />
            {!isLine ? (
              <p className="hint">ของกลุ่มขึ้นต้นด้วยเครื่องหมายลบเสมอ · ของแชทเดี่ยวเป็นเลขบวก</p>
            ) : null}
          </div>

          <div className="field">
            <label className="label" htmlFor="dest-cred">
              {isLine ? 'Channel Access Token เฉพาะกลุ่มนี้' : 'Bot Token เฉพาะห้องนี้'} (ไม่บังคับ)
            </label>
            <input
              id="dest-cred"
              className="input"
              placeholder={`เว้นว่าง = ใช้${isLine ? ' token' : 'บอท'}กลางของบริษัท`}
              value={form.credential}
              onChange={set('credential')}
              autoComplete="off"
            />
            <p className="hint">ระบบเข้ารหัสก่อนบันทึกเสมอ และไม่เคยส่งค่าเต็มกลับออกไป</p>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
              เพิ่มปลายทาง
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
