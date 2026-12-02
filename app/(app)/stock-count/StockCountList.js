'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ClipboardCheck, LoaderCircle, Plus } from 'lucide-react';
import { apiJson } from '@/components/ShopKit';

export const COUNT_STATUS = {
  open: { label: 'กำลังนับ', tone: 'badge-info' },
  posted: { label: 'บันทึกยอดแล้ว', tone: 'badge-ok' },
  cancelled: { label: 'ยกเลิก', tone: 'badge-neutral' },
};

export default function StockCountList({ counts, canManage }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { count } = await apiJson(
        await fetch('/api/stock-counts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
      );
      router.push(`/stock-count/${count.id}`);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  }

  const defaultName = `นับสต็อก ${new Date().toLocaleDateString('th-TH', { month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' })}`;

  return (
    <div className="space-y-4">
      {canManage ? (
        <form onSubmit={create} className="card">
          <div className="card-body flex flex-wrap items-center gap-2">
            <input className="input h-10 flex-1 min-w-[14rem]" placeholder={`ชื่อรอบนับ เช่น "${defaultName}" หรือ "นับยอดยกมา"`} value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />} เปิดรอบนับใหม่
            </button>
          </div>
        </form>
      ) : null}

      <div className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>รอบนับ</th>
                <th>สถานะ</th>
                <th className="text-end">รายการที่นับ</th>
                <th className="hidden sm:table-cell">เปิดเมื่อ</th>
              </tr>
            </thead>
            <tbody>
              {counts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center text-[var(--color-ink-muted)] py-8">
                    <ClipboardCheck className="mx-auto mb-2" size={24} />
                    ยังไม่มีรอบนับ{canManage ? ' — เปิดรอบแรกเพื่อนับยอดยกมาของร้าน' : ''}
                  </td>
                </tr>
              ) : (
                counts.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => router.push(`/stock-count/${c.id}`)}>
                    <td className="font-medium">
                      <Link href={`/stock-count/${c.id}`}>{c.name}</Link>
                    </td>
                    <td>
                      <span className={`badge ${COUNT_STATUS[c.status]?.tone}`}>{COUNT_STATUS[c.status]?.label ?? c.status}</span>
                    </td>
                    <td className="text-end tnum">{c._count.lines.toLocaleString('th-TH')}</td>
                    <td className="hidden sm:table-cell text-xs tnum text-[var(--color-ink-muted)]">
                      {new Date(c.createdAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
