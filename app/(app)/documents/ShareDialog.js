'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  X,
  LoaderCircle,
  Link as LinkIcon,
  Copy,
  Trash2,
  UserPlus,
  Lock,
  Building2,
  Check,
} from 'lucide-react';
import { SHARE_PERMISSION, VISIBILITY } from '@/lib/drive';
import { formatDateTimeTh, toISODate } from '@/lib/thai';

/**
 * หน้าต่างแชร์ — สองแบบในที่เดียว: แชร์ให้คนในระบบ และแชร์ด้วยลิงก์ออกไปข้างนอก
 *
 * ลิงก์ตัวจริงแสดง**ครั้งเดียว**ตอนสร้าง จึงต้องเด่นและมีปุ่มคัดลอกอยู่ติดกัน
 * ปิดหน้าต่างไปแล้วดูย้อนไม่ได้ ต้องสร้างใหม่
 */
export default function ShareDialog({ node, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('people');
  const [freshLink, setFreshLink] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/drive/${node.id}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดข้อมูลไม่สำเร็จ');
        return;
      }
      setDetail(body);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id]);

  async function setVisibility(value) {
    setBusy(true);
    try {
      const res = await fetch(`/api/drive/${node.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visibility: value }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'เปลี่ยนไม่สำเร็จ');
        return;
      }
      toast.success(`ตั้งเป็น "${VISIBILITY[value].label}" แล้ว`);
      await load();
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  const name = node.title ?? node.name;
  const visibility = detail?.node?.visibility ?? node.visibility;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-2xl my-8">
        <div className="card-header">
          <div className="min-w-0">
            <h3 className="card-title truncate">แชร์ — {name}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {node.type === 'folder' ? 'แชร์โฟลเดอร์แล้วทุกอย่างข้างในถูกแชร์ตามไปด้วย' : 'ไฟล์'}
            </p>
          </div>
          <button
            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            onClick={onClose}
            aria-label="ปิด"
          >
            <X size={18} />
          </button>
        </div>

        <div className="card-body space-y-4">
          {/* ---- ระดับการมองเห็น ---- */}
          <div>
            <p className="label mb-2">ใครเห็นได้บ้าง</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {Object.entries(VISIBILITY).map(([key, v]) => {
                const active = visibility === key;
                const Icon = key === 'private' ? Lock : key === 'company' ? Building2 : UserPlus;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy || key === 'shared'}
                    onClick={() => setVisibility(key)}
                    className={`text-start rounded-lg border px-3 py-2.5 transition-colors ${
                      active
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                        : 'border-[var(--color-line)] hover:bg-[var(--color-surface-muted)]'
                    } ${key === 'shared' ? 'opacity-70 cursor-default' : ''}`}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      <Icon size={14} /> {v.label}
                      {active ? <Check size={13} className="ms-auto text-[var(--color-brand)]" /> : null}
                    </span>
                    <span className="block text-xs text-[var(--color-ink-muted)] mt-0.5">{v.hint}</span>
                  </button>
                );
              })}
            </div>
            <p className="hint mt-1.5">
              &ldquo;แชร์เฉพาะคน&rdquo; ถูกตั้งให้อัตโนมัติเมื่อเพิ่มคนหรือสร้างลิงก์ด้านล่าง
            </p>
          </div>

          {/* ---- แท็บ ---- */}
          <div className="flex gap-1 border-b border-[var(--color-line)]">
            {[
              { key: 'people', label: 'แชร์ให้คนในระบบ', count: detail?.shares?.length },
              { key: 'link', label: 'แชร์ด้วยลิงก์', count: detail?.links?.length },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                  tab === t.key
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)]'
                }`}
              >
                {t.label}
                {t.count ? <span className="ms-1.5 tnum text-xs">{t.count}</span> : null}
              </button>
            ))}
          </div>

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-4">
              <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
            </p>
          ) : tab === 'people' ? (
            <PeopleTab node={node} detail={detail} onChanged={() => { load(); onChanged?.(); }} />
          ) : (
            <LinkTab
              node={node}
              detail={detail}
              freshLink={freshLink}
              setFreshLink={setFreshLink}
              onChanged={() => { load(); onChanged?.(); }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- แชร์ให้คนในระบบ ---------------------------------------------------

function PeopleTab({ node, detail, onChanged }) {
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState('');
  const [permission, setPermission] = useState('view');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetch(`/api/drive/users?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d) => setUsers(d.users ?? []))
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  const already = new Set((detail?.shares ?? []).map((s) => s.sharedWith.id));

  async function share() {
    if (!picked) {
      toast.error('กรุณาเลือกคนที่จะแชร์ให้');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/drive/${node.id}/share`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'user', userId: picked, permission }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'แชร์ไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'แชร์แล้ว');
      setPicked('');
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function revoke(shareId) {
    setBusy(true);
    try {
      const res = await fetch(`/api/drive/${node.id}/share?shareId=${shareId}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ยกเลิกไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ยกเลิกการแชร์แล้ว');
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <div>
          <input
            className="input mb-1.5"
            placeholder="ค้นหาชื่อหรืออีเมล…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select className="select" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">เลือกผู้ใช้…</option>
            {users
              .filter((u) => !already.has(u.id))
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                  {u.subtitle ? ` · ${u.subtitle}` : ''}
                </option>
              ))}
          </select>
        </div>
        <select
          className="select self-end"
          value={permission}
          onChange={(e) => setPermission(e.target.value)}
        >
          {Object.entries(SHARE_PERMISSION).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <button className="btn btn-primary self-end" onClick={share} disabled={busy || !picked}>
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <UserPlus size={15} />} แชร์
        </button>
      </div>

      {detail?.shares?.length > 0 ? (
        <ul className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-lg">
          {detail.shares.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="w-8 h-8 rounded-full bg-[var(--color-brand-soft)] text-[var(--color-brand)] grid place-items-center text-sm font-semibold shrink-0">
                {s.sharedWith.fullName.charAt(0)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate">{s.sharedWith.fullName}</span>
                <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                  {s.sharedWith.email}
                </span>
              </span>
              <span className="badge badge-neutral">{SHARE_PERMISSION[s.permission]?.label}</span>
              <button
                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                onClick={() => revoke(s.id)}
                disabled={busy}
                aria-label={`ยกเลิกการแชร์กับ ${s.sharedWith.fullName}`}
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่ได้แชร์ให้ใคร</p>
      )}
    </div>
  );
}

// ---------- แชร์ด้วยลิงก์ ------------------------------------------------------

function LinkTab({ node, detail, freshLink, setFreshLink, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ expiresAt: '', maxDownloads: '', password: '', allowUpload: false });

  async function create() {
    setBusy(true);
    try {
      const res = await fetch(`/api/drive/${node.id}/share`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'link',
          expiresAt: form.expiresAt ? `${form.expiresAt}T23:59:59` : null,
          maxDownloads: form.maxDownloads || null,
          password: form.password || null,
          allowUpload: form.allowUpload,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'สร้างลิงก์ไม่สำเร็จ');
        return;
      }
      setFreshLink(body.url);
      toast.success(body.message ?? 'สร้างลิงก์แล้ว');
      setForm({ expiresAt: '', maxDownloads: '', password: '', allowUpload: false });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function revoke(linkId) {
    setBusy(true);
    try {
      const res = await fetch(`/api/drive/${node.id}/share?linkId=${linkId}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ยกเลิกไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ยกเลิกลิงก์แล้ว');
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function copy() {
    navigator.clipboard.writeText(freshLink).then(
      () => toast.success('คัดลอกลิงก์แล้ว'),
      () => toast.error('คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วคัดลอกเอง')
    );
  }

  return (
    <div className="space-y-4">
      {freshLink ? (
        <div className="rounded-lg border border-[var(--color-brand)] bg-[var(--color-brand-soft)] px-3 py-3">
          <p className="text-sm font-semibold mb-1.5">ลิงก์ของคุณ — คัดลอกเก็บไว้เดี๋ยวนี้</p>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" readOnly value={freshLink} onFocus={(e) => e.target.select()} />
            <button className="btn btn-primary btn-sm shrink-0" onClick={copy}>
              <Copy size={14} /> คัดลอก
            </button>
          </div>
          <p className="hint mt-1.5">
            ระบบเก็บเฉพาะค่าที่เข้ารหัสไว้ ไม่แสดงลิงก์นี้อีก — ทำหายต้องสร้างใหม่
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field mb-0">
          <label className="label">หมดอายุวันที่</label>
          <input
            type="date"
            className="input"
            min={toISODate(new Date())}
            value={form.expiresAt}
            onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
          />
          <p className="hint">เว้นว่าง = ไม่มีวันหมดอายุ</p>
        </div>
        <div className="field mb-0">
          <label className="label">เปิดได้กี่ครั้ง</label>
          <input
            type="number"
            min="1"
            className="input tnum text-end"
            placeholder="ไม่จำกัด"
            value={form.maxDownloads}
            onChange={(e) => setForm((f) => ({ ...f, maxDownloads: e.target.value }))}
          />
        </div>
        <div className="field mb-0 sm:col-span-2">
          <label className="label">รหัสผ่านลิงก์</label>
          <input
            className="input"
            placeholder="เว้นว่าง = ใครมีลิงก์ก็เปิดได้"
            value={form.password}
            onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
          />
          <p className="hint">ตั้งไว้แล้วผู้รับต้องกรอกรหัสก่อนเปิด — ส่งรหัสคนละช่องทางกับลิงก์</p>
        </div>
      </div>

      <div className="flex justify-end">
        <button className="btn btn-primary btn-sm" onClick={create} disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <LinkIcon size={14} />}
          สร้างลิงก์ใหม่
        </button>
      </div>

      {detail?.links?.length > 0 ? (
        <ul className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-lg">
          {detail.links.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2.5">
              <LinkIcon size={15} className="text-[var(--color-ink-muted)] shrink-0" />
              <span className="min-w-0 flex-1 text-xs">
                <span className="block">
                  สร้างเมื่อ {formatDateTimeTh(l.createdAt)}
                  {l.hasPassword ? ' · มีรหัสผ่าน' : ''}
                </span>
                <span className="block text-[var(--color-ink-muted)]">
                  เปิดไปแล้ว {l.downloadCount} ครั้ง
                  {l.maxDownloads ? ` จาก ${l.maxDownloads}` : ''}
                  {l.expiresAt ? ` · หมดอายุ ${formatDateTimeTh(l.expiresAt)}` : ''}
                </span>
              </span>
              {l.status?.ok ? (
                <span className="badge badge-ok">ใช้ได้</span>
              ) : (
                <span className="badge badge-neutral">{l.status?.message}</span>
              )}
              <button
                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                onClick={() => revoke(l.id)}
                disabled={busy}
                aria-label="ยกเลิกลิงก์"
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีลิงก์สาธารณะ</p>
      )}
    </div>
  );
}
