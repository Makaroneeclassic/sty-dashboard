'use client';

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { FileText, LoaderCircle, Paperclip, Trash2 } from 'lucide-react';
import { describeFile, uploadToTarget } from '@/lib/upload-client';
import SlipViewer from '@/components/SlipViewer';

/** ไฟล์ใบเสร็จที่รับ — บิลถ่ายจากมือถือเป็น JPG/HEIC ส่วนใบกำกับภาษีมักเป็น PDF */
export const RECEIPT_ACCEPT = 'image/*,application/pdf';
export const MAX_RECEIPTS = 20;

/**
 * แนบใบเสร็จได้หลายไฟล์ — ใช้ร่วมกันทั้งใบเบิกจ่ายและบิลเคลียร์เงินทดรองจ่าย
 *
 * บิลจริงมักไม่ได้มีหน้าเดียว: ใบกำกับภาษีแม็คโครยาวสองสามหน้า ค่าจ้างพาร์ทไทม์มี
 * ทั้งสลิปโอนและสำเนาบัตร ค่าเดินทางมีทั้งใบเสร็จและรูปหน้างาน เดิมมีช่องเดียว
 * คนกรอกจึงต้องเลือกว่าจะเก็บอันไหน แล้วหลักฐานที่เหลือหายไปจากระบบ —
 * ตอนบัญชีตรวจย้อนหลังจึงไม่มีทางรู้ว่ามีอะไรอีกบ้าง
 *
 * ไฟล์ถูกอัปโหลดทันทีที่เลือก แต่ **ยังไม่ผูกกับบิลจนกว่าจะกดบันทึก** — รายการที่
 * เห็นคือ "ชุดที่ต้องการให้เหลือ" คนที่เผลอกดลบจึงปิดหน้าหนีได้โดยไม่เสียอะไร
 *
 * @param {Array<{id?:string, fileKey:string, fileName?:string, mimeType?:string, sizeBytes?:number, url?:string}>} receipts
 * @param {(next: Array) => void} onChange
 * @param {(file: File) => void} [onFirstFile] เรียกเมื่อแนบไฟล์แรกของบิล — หน้าเงินทดรอง
 *   ใช้ส่งให้ AI อ่านยอด/วันที่ อ่านเฉพาะไฟล์แรกเพราะหน้าถัดไปของบิลเดียวกันไม่มียอดรวม
 * @param {string} [label] หัวข้อของกลุ่ม — ส่ง null เมื่อผู้เรียกมีป้ายของตัวเองอยู่แล้ว
 */
export default function ReceiptUploader({
  receipts = [],
  onChange,
  onFirstFile,
  max = MAX_RECEIPTS,
  label = null,
  hint = 'เลือกได้หลายไฟล์พร้อมกัน · รองรับรูปถ่ายบิล (JPG · PNG · HEIC) และไฟล์ PDF · บิลหลายหน้าให้แนบเรียงตามหน้า',
  emptyText = null,
  addLabel = 'ถ่ายรูปหรือเลือกไฟล์',
  disabled = false,
  busy = false,
  /** บริษัทเจ้าของเอกสาร — ไฟล์ถูกเก็บใต้บริษัทนี้ ผู้อนุมัติของบริษัทนั้นจึงเปิดดูได้ */
  companyId = null,
}) {
  const fileInput = useRef(null);
  const [uploading, setUploading] = useState(false);
  /** ไฟล์ที่กำลังเปิดดูในกล่องซ้อน — เก็บเป็นลำดับ ไม่ใช่ตัวไฟล์ เพื่อให้เลื่อนดูทั้งชุดต่อได้ */
  const [peekAt, setPeekAt] = useState(null);

  /** ไฟล์ที่เปิดดูได้จริง — ไฟล์ที่เพิ่งอัปโหลดยังไม่มี url จนกว่าจะบันทึกแล้วโหลดหน้าใหม่ */
  const viewable = receipts.filter((r) => r.url);

  async function addFiles(fileList) {
    const files = [...(fileList ?? [])];
    if (files.length === 0) return;
    if (receipts.length + files.length > max) {
      toast.error(`แนบได้ไม่เกิน ${max} ไฟล์ต่อหนึ่งบิล`);
      return;
    }

    setUploading(true);
    const added = [];
    try {
      for (const file of files) {
        /**
         * ถามชนิดไฟล์จากไบต์จริงก่อน ไม่เชื่อชื่อไฟล์อย่างเดียว
         *
         * ไฟล์ที่ผู้ใช้เปลี่ยนชื่อจนไม่มีนามสกุลจะไม่มีชนิดติดมาจากเบราว์เซอร์ ถ้าปล่อย
         * ไปตามนั้นไฟล์จะถูกเก็บเป็น octet-stream และเปิดดูทีหลังไม่ได้ (ดู describeFile)
         */
        const seen = await describeFile(file);

        const targetRes = await fetch('/api/files/target', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            filename: seen.filename,
            contentType: seen.contentType,
            size: file.size,
            category: 'receipt',
            ...(companyId ? { companyId } : {}),
          }),
        });
        const target = await targetRes.json();
        if (!targetRes.ok) {
          toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
          break;
        }
        if (target.maxSizeMb && file.size > target.maxSizeMb * 1024 * 1024) {
          toast.error(`${file.name} ใหญ่เกิน ${target.maxSizeMb} MB`);
          break;
        }

        const put = await uploadToTarget(file, target);
        if (!put.ok) {
          toast.error(put.error ?? `อัปโหลด ${file.name} ไม่สำเร็จ`);
          break;
        }

        added.push({
          fileKey: target.key,
          fileName: file.name,
          mimeType: seen.contentType,
          sizeBytes: file.size,
        });

        // อ่านบิลด้วย AI เป็นขั้นตอนเสริมของไฟล์แรกเท่านั้น ล้มเหลวได้โดยไม่กระทบการแนบ
        if (receipts.length === 0 && added.length === 1 && seen.contentType.startsWith('image/')) {
          onFirstFile?.(file);
        }
      }

      if (added.length > 0) {
        onChange([...receipts, ...added]);
        toast.success(`แนบ ${added.length} ไฟล์แล้ว`);
      }
    } catch {
      toast.error('อัปโหลดไม่สำเร็จ');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  const full = receipts.length >= max;

  return (
    <div>
      {label ? (
        <p className="label">
          {label} ({receipts.length}
          {receipts.length > 0 ? ` / ${max}` : ''})
        </p>
      ) : null}

      {receipts.length === 0 ? (
        emptyText ? (
          <p className="text-sm text-[var(--color-ink-muted)] mb-2">{emptyText}</p>
        ) : null
      ) : (
        <ul className="space-y-1.5 mb-2">
          {receipts.map((r, index) => (
            <li
              key={r.id ?? r.fileKey}
              className="flex items-center gap-2 rounded-md bg-[var(--color-surface-muted)] px-3 py-2 text-sm"
            >
              <FileText size={15} className="text-[var(--color-brand)] shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block truncate">
                  {index + 1}. {r.fileName ?? 'ใบเสร็จ'}
                </span>
                {!r.url ? (
                  <span className="block text-xs text-[var(--color-ok)]">
                    อัปโหลดแล้ว — กดบันทึกเพื่อยืนยัน
                  </span>
                ) : null}
              </span>
              {/* เปิดในกล่องซ้อน ไม่ใช่แท็บใหม่ — คนตรวจต้องเทียบบิลกับตัวเลขในฟอร์ม
                  ที่กำลังกรอกอยู่ (กล่องมีปุ่มดาวน์โหลด ขยายเต็มจอ และเลื่อนดูทีละหน้า) */}
              {r.url ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPeekAt(viewable.findIndex((v) => v.fileKey === r.fileKey))}
                >
                  เปิดดู
                </button>
              ) : null}
              {disabled ? null : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-[var(--color-danger)]"
                  onClick={() => onChange(receipts.filter((_, i) => i !== index))}
                  aria-label={`ลบ ${r.fileName ?? 'ใบเสร็จ'}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <input
        ref={fileInput}
        type="file"
        accept={RECEIPT_ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => addFiles(e.target.files)}
      />
      <button
        type="button"
        className={`btn btn-secondary ${receipts.length === 0 ? 'w-full' : 'btn-sm'}`}
        disabled={disabled || busy || uploading || full}
        onClick={() => fileInput.current?.click()}
      >
        {uploading ? <LoaderCircle size={15} className="animate-spin" /> : <Paperclip size={15} />}
        {uploading ? 'กำลังอัปโหลด…' : receipts.length === 0 ? addLabel : 'แนบเพิ่ม'}
      </button>
      {hint ? <p className="hint mt-1">{full ? `แนบครบ ${max} ไฟล์แล้ว` : hint}</p> : null}

      {peekAt != null && viewable[peekAt] ? (
        <SlipViewer
          files={viewable.map((r) => ({
            url: r.url,
            fileName: r.fileName ?? 'ใบเสร็จ',
            mimeType: r.mimeType,
          }))}
          startIndex={peekAt}
          label="ใบเสร็จที่แนบ"
          onClose={() => setPeekAt(null)}
        />
      ) : null}
    </div>
  );
}
