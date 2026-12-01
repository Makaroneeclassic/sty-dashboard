'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Download, Eye, LoaderCircle, X } from 'lucide-react';
import { renderDocumentJpg, saveJpg } from '@/lib/doc-image';
import { SALES_DOC_TYPES } from '@/lib/tax';

/**
 * ปุ่มดูเอกสารขายแบบเร็ว — พรีวิว · ดาวน์โหลด · ปิด
 *
 * ใช้ในที่ที่มีแค่ "รายการเอกสารให้เลือก" เช่นตอนผูกใบเสนอราคาเข้ากับทริปรถ —
 * คนเลือกต้องยืนยันว่าเป็นใบที่ถูกจริงก่อนติ๊ก แต่การเปิดแท็บใหม่ไปหน้าเอกสารทำให้
 * หลุดจากฟอร์มที่กรอกค้างไว้ แล้วค่าที่พิมพ์ไปหายทั้งหมด
 *
 * วาดเป็นรูปด้วยตัวเดียวกับปุ่ม "บันทึกเป็น JPG" ในหน้าเอกสาร — สิ่งที่เห็นตรงนี้
 * จึงเหมือนไฟล์ที่ส่งให้ลูกค้าเป๊ะ ๆ รวมถึงลายเซ็นดิจิทัลด้วย
 */
export default function DocumentPeekButton({ documentId, docNumber }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);

  const filename = `${docNumber ?? 'document'}.jpg`;

  async function open(event) {
    // อยู่ใน <label> ของช่องติ๊ก — ถ้าไม่หยุด การกดดูจะกลายเป็นการติ๊กเลือกไปด้วย
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;

    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${documentId}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'เปิดเอกสารไม่สำเร็จ');
        return;
      }
      const doc = data.document;
      const typeLabel = SALES_DOC_TYPES[doc.docType]?.labelTh ?? 'เอกสาร';
      setPreview(await renderDocumentJpg({ ...doc, issuer: doc.issuerSnapshot }, typeLabel));
    } catch (err) {
      toast.error(`เปิดเอกสารไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={busy}
        title={`ดู ${docNumber}`}
        className="p-1 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-brand)] hover:bg-[var(--color-surface-muted)]"
        aria-label={`ดูเอกสาร ${docNumber}`}
      >
        {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Eye size={14} />}
      </button>

      {preview ? (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/60 p-4"
          onClick={(e) => {
            e.stopPropagation();
            setPreview(null);
          }}
        >
          <div
            className="flex flex-col w-full max-w-3xl max-h-[92dvh] rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
              <div className="min-w-0">
                <h3 className="font-semibold truncate tnum">{docNumber}</h3>
                <p className="text-xs text-[var(--color-ink-muted)] tnum">
                  {preview.width}×{preview.height} px
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm px-2"
                onClick={() => setPreview(null)}
                aria-label="ปิด"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-200 dark:bg-slate-800 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.dataUrl} alt={docNumber} className="w-full h-auto mx-auto shadow-lg" />
            </div>

            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
              <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>
                ปิด
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  saveJpg(preview.dataUrl, filename);
                  toast.success('บันทึกเป็นไฟล์ JPG แล้ว');
                }}
              >
                <Download size={15} /> ดาวน์โหลด
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
