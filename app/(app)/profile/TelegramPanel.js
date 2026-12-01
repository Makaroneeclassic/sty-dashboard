'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CircleCheckBig, LoaderCircle, Send, Unlink } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatDateTimeTh } from '@/lib/thai';

/**
 * เชื่อมต่อ Telegram ส่วนตัว สำหรับรับการเตือนโน้ตบนปฏิทิน
 *
 * บอทเป็นของผู้ใช้เอง ไม่ใช่บอทกลางของบริษัท — token ที่ใส่จึงเป็นความลับของเขา
 * ระบบเก็บแบบเข้ารหัสและแสดงกลับมาเป็นค่าที่ปิดบังเสมอ
 *
 * ขั้นตอนเขียนไว้บนหน้าจอครบ เพราะการตั้งบอท Telegram มีขั้นที่คนไม่คุ้นเคยอยู่
 * โดยเฉพาะการต้องทักบอทก่อนบอทถึงจะส่งข้อความหาเราได้ ซึ่งเป็นกติกาของ Telegram เอง
 */
export default function TelegramPanel({ initial }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);

  async function connect(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/profile/telegram', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: token.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เชื่อมต่อไม่สำเร็จ');
        return;
      }
      setState({ connected: true, tokenMasked: data.tokenMasked, chatId: data.chatId, linkedAt: new Date().toISOString() });
      setToken('');
      toast.success(`เชื่อมต่อกับ @${data.bot} แล้ว — ดูข้อความทดสอบใน Telegram ได้เลย`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm('ยกเลิกการเชื่อมต่อ Telegram? โน้ตที่ตั้งเตือนไว้จะถูกปิดการเตือนทั้งหมด')) return;
    setBusy(true);
    try {
      const res = await fetch('/api/profile/telegram', { method: 'DELETE' });
      if (!res.ok) {
        toast.error('ยกเลิกไม่สำเร็จ');
        return;
      }
      setState({ connected: false, tokenMasked: null, chatId: null, linkedAt: null });
      toast.success('ยกเลิกการเชื่อมต่อแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="แจ้งเตือนทาง Telegram">
      {state.connected ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-[var(--color-ok)]">
            <CircleCheckBig size={16} /> เชื่อมต่อแล้ว
          </p>
          <dl className="grid gap-3 sm:grid-cols-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Token ที่ใช้</dt>
              <dd className="mt-0.5 tnum">{state.tokenMasked}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Chat ID</dt>
              <dd className="mt-0.5 tnum">{state.chatId}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">เชื่อมต่อเมื่อ</dt>
              <dd className="mt-0.5">{state.linkedAt ? formatDateTimeTh(state.linkedAt) : '-'}</dd>
            </div>
          </dl>
          <p className="text-xs text-[var(--color-ink-muted)]">
            ตอนนี้ติ๊กแจ้งเตือนในโน้ตบนหน้าปฏิทินได้แล้ว — ระบบจะส่งข้อความเตือนตามเวลาที่ตั้งไว้
          </p>
          <button className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={disconnect} disabled={busy}>
            <Unlink size={14} /> ยกเลิกการเชื่อมต่อ
          </button>
        </div>
      ) : (
        <form onSubmit={connect} className="space-y-3">
          <ol className="ms-4 list-decimal text-sm text-[var(--color-ink-soft)] space-y-1">
            <li>
              เปิด Telegram แล้วทัก{' '}
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
                className="text-[var(--color-brand)] underline"
              >
                @BotFather
              </a>{' '}
              พิมพ์ <code>/newbot</code> แล้วตั้งชื่อบอทของคุณ
            </li>
            <li>
              คัดลอก token ที่ได้ (หน้าตาแบบ <code>123456789:AAF…</code>)
            </li>
            <li>
              ทักบอทที่เพิ่งสร้างด้วยคำว่า <code>/start</code> — ถ้าไม่ทักก่อน บอทจะส่งข้อความหาคุณไม่ได้
            </li>
            <li>วาง token ด้านล่างแล้วกดเชื่อมต่อ ระบบจะหาห้องแชทให้เองและส่งข้อความทดสอบ</li>
          </ol>

          <div className="field mb-0">
            <label className="label" htmlFor="tg-token">
              Bot Token
            </label>
            <input
              id="tg-token"
              className="input tnum"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456789:AAExampleTokenFromBotFather"
              autoComplete="off"
              required
            />
            <p className="hint">เก็บแบบเข้ารหัส และไม่แสดงค่าเต็มอีกหลังบันทึก</p>
          </div>

          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !token.trim()}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
            เชื่อมต่อและส่งข้อความทดสอบ
          </button>
        </form>
      )}
    </Card>
  );
}
