'use client';

import { useEffect, useState } from 'react';
import * as Icons from 'lucide-react';
import { Download, LoaderCircle, Lock, TriangleAlert, FolderOpen } from 'lucide-react';
import { KIND_META } from '@/lib/drive';
import { formatFileSize, formatDateTimeTh } from '@/lib/thai';

/**
 * แผงดาวน์โหลดสำหรับลิงก์แชร์
 *
 * ลิงก์ที่ตั้งรหัสผ่านไว้จะได้ `locked: true` กลับมาจาก GET แล้วต้องยิง POST พร้อมรหัส
 * — รหัสไม่เคยถูกใส่ลงใน URL จึงไม่ไปโผล่ใน log ของ proxy หรือประวัติเบราว์เซอร์
 */
export default function PublicFilePanel({ token }) {
  const [state, setState] = useState({ status: 'loading' });
  const [password, setPassword] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    fetch(`/api/public/drive/${token}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          setState({ status: 'error', message: body.error ?? 'ลิงก์นี้ใช้ไม่ได้' });
          return;
        }
        setState(body.locked ? { status: 'locked' } : { status: 'ready', data: body });
      })
      .catch(() => setState({ status: 'error', message: 'ติดต่อเซิร์ฟเวอร์ไม่ได้' }));
  }, [token]);

  async function unlock(event) {
    event.preventDefault();
    setChecking(true);
    try {
      const res = await fetch(`/api/public/drive/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const body = await res.json();
      if (!res.ok) {
        setState((s) => ({ ...s, error: body.error ?? 'รหัสผ่านไม่ถูกต้อง' }));
        return;
      }
      setState({ status: 'ready', data: body });
    } finally {
      setChecking(false);
    }
  }

  if (state.status === 'loading') {
    return (
      <Shell>
        <p className="flex items-center justify-center gap-2 text-sm text-[var(--color-ink-muted)] py-6">
          <LoaderCircle size={16} className="animate-spin" /> กำลังตรวจสอบลิงก์…
        </p>
      </Shell>
    );
  }

  if (state.status === 'error') {
    return (
      <Shell>
        <div className="text-center py-4">
          <TriangleAlert size={34} className="mx-auto text-[var(--color-danger)] mb-3" />
          <p className="font-semibold">{state.message}</p>
          <p className="text-sm text-[var(--color-ink-muted)] mt-1.5">
            ลองขอลิงก์ใหม่จากผู้ที่ส่งให้คุณ
          </p>
        </div>
      </Shell>
    );
  }

  if (state.status === 'locked') {
    return (
      <Shell>
        <form onSubmit={unlock} className="space-y-3">
          <div className="text-center">
            <Lock size={30} className="mx-auto text-[var(--color-brand)] mb-2" />
            <p className="font-semibold">ลิงก์นี้ต้องใช้รหัสผ่าน</p>
            <p className="text-sm text-[var(--color-ink-muted)] mt-1">
              ผู้ส่งจะแจ้งรหัสให้คุณคนละช่องทางกับลิงก์
            </p>
          </div>
          <input
            type="password"
            className="input"
            placeholder="รหัสผ่าน"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          {state.error ? <p className="text-sm text-[var(--color-danger)]">{state.error}</p> : null}
          <button type="submit" className="btn btn-primary w-full" disabled={checking || !password}>
            {checking ? <LoaderCircle size={15} className="animate-spin" /> : null} เปิดไฟล์
          </button>
        </form>
      </Shell>
    );
  }

  const { data } = state;

  if (data.kind === 'folder') {
    return (
      <Shell>
        <div className="text-center py-2">
          <FolderOpen size={40} className="mx-auto text-[var(--color-brand)] mb-3" />
          <p className="font-semibold">{data.folder.name}</p>
          <p className="text-sm text-[var(--color-ink-muted)] mt-1.5">
            ลิงก์นี้ชี้ไปยังโฟลเดอร์ — ขอให้ผู้ส่งแชร์ไฟล์ที่ต้องการโดยตรง
          </p>
        </div>
      </Shell>
    );
  }

  const meta = KIND_META[data.file.kind] ?? KIND_META.file;
  const Icon = Icons[meta.icon] ?? Icons.File;

  return (
    <Shell>
      <div className="text-center">
        <Icon size={46} strokeWidth={1.25} className={`mx-auto mb-3 ${meta.tone}`} />
        <p className="font-semibold break-words">{data.file.title}</p>
        <p className="text-sm text-[var(--color-ink-muted)] mt-1">
          {meta.label} · {formatFileSize(data.file.size)}
        </p>

        <a
          className="btn btn-primary w-full mt-4"
          href={`/api/public/drive/${token}?download=1`}
          download
        >
          <Download size={16} /> ดาวน์โหลดไฟล์
        </a>

        <div className="mt-3 space-y-0.5 text-xs text-[var(--color-ink-muted)]">
          {data.remaining != null ? <p>เปิดได้อีก {data.remaining} ครั้ง</p> : null}
          {data.expiresAt ? <p>ลิงก์หมดอายุ {formatDateTimeTh(data.expiresAt)}</p> : null}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="card w-full max-w-sm">
      <div className="card-body">
        {children}
        <p className="mt-5 pt-3 border-t border-[var(--color-line)] text-center text-xs text-[var(--color-ink-muted)]">
          ไฟล์นี้ถูกแชร์ผ่านระบบหลังบ้าน — โปรดอย่าส่งลิงก์ต่อให้ผู้อื่น
        </p>
      </div>
    </div>
  );
}
