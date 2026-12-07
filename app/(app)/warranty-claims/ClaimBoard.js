'use client';

import { useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Phone, LoaderCircle } from 'lucide-react';
import { CLAIM_STATUS } from '@/lib/warranty-status';
import { formatDateTimeTh, formatDateTh } from '@/lib/thai';

const FILTERS = [
  { key: 'open', label: 'ยังไม่จบ', match: (c) => c.status === 'new' || c.status === 'in_progress' },
  { key: 'all', label: 'ทั้งหมด', match: () => true },
  ...Object.entries(CLAIM_STATUS).map(([key, s]) => ({ key, label: s.label, match: (c) => c.status === key })),
];

export default function ClaimBoard({ initialClaims, openId, canOpenSales }) {
  const [claims, setClaims] = useState(initialClaims);
  const [filter, setFilter] = useState('open');
  const [busy, setBusy] = useState(null);
  const [notes, setNotes] = useState({});

  const shown = claims.filter(FILTERS.find((f) => f.key === filter).match);

  async function save(claim, patch) {
    setBusy(claim.id);
    try {
      const res = await fetch(`/api/warranty-claims/${claim.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
      setClaims((prev) => prev.map((c) => (c.id === claim.id ? { ...c, ...data.claim } : c)));
      toast.success('บันทึกแล้ว');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`btn btn-sm ${filter === f.key ? 'btn-primary' : 'btn-secondary'}`}
          >
            {f.label} ({claims.filter(f.match).length})
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-[var(--color-ink-muted)]">ไม่มีเรื่องเคลมในหมวดนี้</p>
      ) : (
        shown.map((c) => (
          <article
            key={c.id}
            id={c.id}
            className={`card ${openId === c.id ? 'ring-2 ring-[var(--color-brand)]' : ''}`}
          >
            <div className="card-body space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {c.customerName}{' '}
                    <a href={`tel:${c.phone.replace(/[^0-9+]/g, '')}`} className="text-sm text-[var(--color-brand)] inline-flex items-center gap-1 ms-1">
                      <Phone size={13} /> {c.phone}
                    </a>
                  </p>
                  <p className="text-xs text-[var(--color-ink-muted)]">
                    แจ้งเมื่อ {formatDateTimeTh(c.createdAt)} · บิล{' '}
                    {canOpenSales ? (
                      <Link href={`/sales/${c.document.id}`} className="underline tnum">{c.document.docNumber}</Link>
                    ) : (
                      <span className="tnum">{c.document.docNumber}</span>
                    )}{' '}
                    ({formatDateTh(c.document.issueDate)}) · {c.document.items.map((i) => i.name).join(', ')}
                  </p>
                </div>
                <span className={`badge ${CLAIM_STATUS[c.status]?.tone}`}>{CLAIM_STATUS[c.status]?.label ?? c.status}</span>
              </div>

              <p className="text-sm whitespace-pre-wrap bg-[var(--color-surface-muted)] rounded-lg px-3 py-2">{c.symptom}</p>

              {c.photos.length ? (
                <div className="flex flex-wrap gap-2">
                  {c.photos.map((p, i) => (
                    <a key={i} href={p.url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={p.name} className="w-20 h-20 object-cover rounded-md border border-[var(--color-line)]" />
                    </a>
                  ))}
                </div>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-[1fr_auto] items-start">
                <textarea
                  className="textarea min-h-14 text-sm"
                  placeholder="บันทึกของร้าน (ลูกค้าไม่เห็น) เช่น ส่งเคลมศูนย์วันที่ … เลขรับเรื่อง …"
                  defaultValue={c.staffNote ?? ''}
                  onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
                />
                <div className="flex flex-wrap gap-1.5 sm:flex-col">
                  {notes[c.id] !== undefined && notes[c.id] !== (c.staffNote ?? '') ? (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy === c.id} onClick={() => save(c, { staffNote: notes[c.id] })}>
                      บันทึกโน้ต
                    </button>
                  ) : null}
                  {Object.entries(CLAIM_STATUS)
                    .filter(([key]) => key !== c.status)
                    .map(([key, s]) => (
                      <button key={key} type="button" className="btn btn-ghost btn-sm" disabled={busy === c.id} onClick={() => save(c, { status: key })}>
                        {busy === c.id ? <LoaderCircle size={13} className="animate-spin" /> : null} → {s.label}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          </article>
        ))
      )}
    </div>
  );
}
