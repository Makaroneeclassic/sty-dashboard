'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Download, ImageDown, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { renderDocumentJpg, saveJpg } from '@/lib/doc-image';

/**
 * บันทึกเอกสารเป็นไฟล์ JPG — แสดงพรีวิวก่อนเสมอ
 *
 * มีไว้สำหรับส่งให้ลูกค้าทางแชท ซึ่ง PDF เปิดยากกว่ารูปบนมือถือหลายรุ่น
 * การวาดเกิดขึ้นในเบราว์เซอร์ทั้งหมด ไฟล์จึงไม่ต้องวิ่งผ่านเซิร์ฟเวอร์
 *
 * เดิมกดแล้วบันทึกเลย ทำให้ปัญหาของรูป (ลายเซ็นไม่ขึ้น ข้อความล้นกรอบ) ถูกพบ
 * ตอนไฟล์ไปถึงลูกค้าแล้ว ซึ่งเอากลับไม่ได้ — ตอนนี้เห็นของจริงก่อนตัดสินใจบันทึก
 */
export default function SaveJpgButton({ doc, typeLabel, blockedReason = null }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);

  const filename = `${doc.docNumber ?? 'document'}.jpg`;

  async function build() {
    /**
     * ใบที่รอผู้บริหารเซ็นอยู่ ห้ามออกไฟล์
     *
     * ไฟล์ JPG คือสิ่งที่ถูกส่งเข้าแชทลูกค้าจริง ๆ ถ้าปล่อยให้บันทึกได้ กติกาที่กัน
     * ลิงก์และปุ่มยืนยันไว้ก็ไม่มีความหมาย — ใบที่ยังไม่ผ่านการอนุมัติจะถึงมือลูกค้า
     * ทางช่องนี้แทน
     */
    if (blockedReason) {
      toast.error(blockedReason);
      return;
    }
    setBusy(true);
    try {
      // รอหนึ่งเฟรมให้ปุ่มเปลี่ยนเป็นสถานะกำลังทำงานก่อน แล้วค่อยวาด
      // (การวาดเป็นงาน sync ที่หยุดหน้าจอไว้ชั่วครู่)
      await new Promise((resolve) => requestAnimationFrame(resolve));
      setPreview(await renderDocumentJpg(doc, typeLabel));
    } catch (err) {
      toast.error(`สร้างรูปไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  /**
   * ตั้งใจให้มีลายเซ็นดิจิทัลแต่รูปไม่ขึ้น — บอกตรงนี้ ไม่ปล่อยให้เดาเอง
   *
   * เกิดได้เมื่อไฟล์ลายเซ็นถูกลบไปแล้ว หรือโหลดไม่สำเร็จ ซึ่งรูปจะออกมาเป็นเส้น
   * ให้เซ็นเปล่า ๆ ที่ดูเหมือนตั้งใจ — คนกดจะไม่รู้เลยว่าขาดอะไรไป
   */
  const signatureMissing =
    preview && doc.useDigitalSignature && !doc.internalSignature && !preview.hasCompanySignature;

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={busy || Boolean(blockedReason)}
        title={blockedReason ?? undefined}
        onClick={build}
      >
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <ImageDown size={15} />}
        บันทึกเป็น JPG
      </button>

      {preview ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4"
          onClick={() => setPreview(null)}
        >
          <div
            className="flex flex-col w-full max-w-3xl max-h-[92dvh] rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
              <div className="min-w-0">
                <h3 className="font-semibold truncate">ตัวอย่างไฟล์ JPG</h3>
                <p className="text-xs text-[var(--color-ink-muted)] tnum">
                  {filename} · {preview.width}×{preview.height} px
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

            {signatureMissing ? (
              <p className="flex items-start gap-2 px-4 py-2.5 text-sm text-[var(--color-warn)] bg-[var(--color-warn-soft)] border-b border-[var(--color-line)]">
                <TriangleAlert size={15} className="shrink-0 mt-0.5" />
                <span>
                  เอกสารตั้งค่าให้ใช้ลายเซ็นดิจิทัล แต่โหลดไฟล์ลายเซ็นไม่สำเร็จ — รูปนี้จะมีแค่เส้นให้เซ็น
                  ตรวจไฟล์ลายเซ็นที่หน้าตั้งค่าบริษัทก่อนส่งให้ลูกค้า
                </span>
              </p>
            ) : null}

            {/* พื้นเทาเข้มให้เห็นขอบกระดาษสีขาวชัด — รูปนี้จะถูกส่งต่อทางแชท
                ขอบที่ผิดปกติจึงควรสังเกตได้ตั้งแต่ในพรีวิว */}
            <div className="flex-1 overflow-auto bg-slate-200 dark:bg-slate-800 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview.dataUrl}
                alt={`ตัวอย่าง ${filename}`}
                className="w-full h-auto mx-auto shadow-lg"
              />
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
                  setPreview(null);
                }}
              >
                <Download size={15} /> บันทึกรูป
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
