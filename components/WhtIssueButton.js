'use client';

import { useState } from 'react';
import { FileBadge } from 'lucide-react';
import WhtCertificateDialog from './WhtCertificateDialog';

/**
 * ปุ่ม 50 ทวิ ของรายการหนึ่ง — ออกแล้วแสดงลิงก์ PDF (เล่ม/เลขที่) · ยังไม่ออกแสดงปุ่มออก
 * `certificates` = ใบที่ยังไม่ถูกยกเลิกของรายการนี้ [{ id, bookNo, runNo, direction }]
 */
export default function WhtIssueButton({ source, id, ids, agentId, certificates = [], canIssue = true, label, size = 'sm' }) {
  const [open, setOpen] = useState(false);
  const live = certificates.filter((c) => c.status !== 'void');

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {live.map((c) => (
        <a
          key={c.id}
          href={`/api/wht-certificates/${c.id}/pdf`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[var(--color-brand)] hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          <FileBadge size={13} /> {c.bookNo ? `50 ทวิ ${c.bookNo}/${c.runNo}` : 'ร่าง 50 ทวิ'}
        </a>
      ))}
      {canIssue && (live.length === 0 || source === 'sales_document') ? (
        <button
          type="button"
          className={`btn btn-secondary ${size === 'sm' ? 'btn-sm' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <FileBadge size={13} /> {label ?? 'ออก 50 ทวิ'}
        </button>
      ) : null}
      {open ? <WhtCertificateDialog source={source} id={id} ids={ids} agentId={agentId} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}
