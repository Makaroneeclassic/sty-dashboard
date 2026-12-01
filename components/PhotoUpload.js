'use client';

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ImagePlus, LoaderCircle, Trash2 } from 'lucide-react';
import { enqueueUpload } from '@/lib/offline-queue';
import { uploadToTarget } from '@/lib/upload-client';

const ACCEPT = 'image/png,image/jpeg,image/webp';

/**
 * ช่องอัปโหลดรูปหนึ่งรูป — ใช้ร่วมกันระหว่างรูปพนักงานและรูปสินค้า
 *
 * อัปโหลดทันทีที่เลือกไฟล์ แล้วคืน key กลับไปให้ฟอร์มแม่เก็บไว้ ไม่รอกดบันทึก
 * เหตุผล: ไฟล์ต้องขึ้นไปอยู่บนที่เก็บก่อนอยู่ดี และการอัปโหลดตอนกดบันทึกทำให้
 * ปุ่มบันทึกค้างนานโดยผู้ใช้ไม่รู้ว่ากำลังรออะไร ถ้าเลือกรูปแล้วไม่กดบันทึก
 * ไฟล์จะค้างเป็นขยะบนที่เก็บ ซึ่งแลกกับความรู้สึกตอบสนองแล้วคุ้มกว่า
 *
 * @param {'employee'|'inventory'|'van'|'company'|'signature'} purpose ตัดสินทั้ง path และสิทธิ์ที่ฝั่งเซิร์ฟเวอร์
 * @param {string} [accept] จำกัดชนิดไฟล์ในกล่องเลือกไฟล์ (เซิร์ฟเวอร์ตรวจซ้ำอีกชั้นเสมอ)
 * @param {(next: {key: string, url: string}|null) => void} onChange
 */
export default function PhotoUpload({
  purpose,
  value,
  url,
  onChange,
  label = 'รูปประกอบ',
  hint,
  shape = 'square',
  accept = ACCEPT,
  disabled,
  /** ถ้าเน็ตหลุด จะเอา key ไปผูกกับอะไรเมื่อส่งสำเร็จทีหลัง (ดู lib/offline-queue.js) */
  attach = null,
}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(url ?? null);
  const inputRef = useRef(null);

  /**
   * ขนาดภาพจริงของไฟล์ที่เลือก — ใช้ตรวจสัดส่วนลายเซ็นก่อนส่งขึ้นที่เก็บ
   *
   * เส้นทางอัปโหลดใหม่ส่งไฟล์ตรงขึ้น R2 เซิร์ฟเวอร์จึงไม่เห็นตัวไฟล์และตรวจขนาดภาพ
   * ให้ไม่ได้ — ตรวจที่นี่แทนเพื่อให้คนอัปโหลดรู้ตัวทันทีว่ารูปสัดส่วนไม่เหมาะ
   * (ไม่ใช่ด่านความปลอดภัย ด่านจริงคือ key ที่เซิร์ฟเวอร์ตั้งเองและ isPhotoKey ตอนบันทึก)
   */
  async function imageSize(file) {
    if (typeof createImageBitmap !== 'function') return null;
    try {
      const bitmap = await createImageBitmap(file);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      return size;
    } catch {
      return null;
    }
  }

  async function upload(file) {
    if (!file) return;

    setBusy(true);
    try {
      // ---- ตรวจสัดส่วนก่อน (เฉพาะลายเซ็น) ----
      if (purpose === 'signature') {
        const size = await imageSize(file);
        if (size) {
          const ratio = size.width / size.height;
          if (size.width < 160) {
            toast.error(`รูปเล็กเกินไป (${size.width}×${size.height} px) — ควรกว้างอย่างน้อย 160 px แนะนำ 320×320 px`);
            return;
          }
          if (ratio < 0.5 || ratio > 6) {
            toast.error(
              `สัดส่วนรูปไม่เหมาะกับช่องลายเซ็น (ได้ ${size.width}×${size.height} px) — แนะนำ 320×320 px`
            );
            return;
          }
        }
      }

      /**
       * ขอปลายทางแล้วส่งไฟล์ตรงขึ้นที่เก็บ ไม่ให้ไฟล์ไหลผ่านเซิร์ฟเวอร์
       *
       * เส้นทางเดิม (POST multipart มาที่ /api/uploads/photo) ถูก Cloudflare ที่อยู่
       * หน้าเซิร์ฟเวอร์ปัดตกก่อนถึงแอป แล้วตอบเป็นหน้า HTML — ผลคือรูปพนักงาน
       * โลโก้ และลายเซ็น อัปโหลดไม่สำเร็จเลยสักไฟล์ตั้งแต่เปิดระบบ ขณะที่เอกสาร
       * และใบเสร็จซึ่งใช้ทางนี้อยู่แล้วทำงานได้ปกติ
       */
      const targetRes = await fetch('/api/uploads/photo/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          purpose,
          filename: file.name,
          contentType: file.type,
          size: file.size,
        }),
      });
      const target = await targetRes.json().catch(() => ({}));
      if (!targetRes.ok) {
        toast.error(target.error ?? `ขอปลายทางอัปโหลดไม่สำเร็จ (HTTP ${targetRes.status})`);
        return;
      }

      // โหมดเก็บไฟล์ในเครื่อง (ตอนพัฒนา) ไม่มี presigned URL — ใช้ปลายทางเดิม
      if (!target.uploadUrl) {
        const form = new FormData();
        form.append('file', file);
        form.append('purpose', purpose);
        const res = await fetch('/api/uploads/photo', { method: 'POST', body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data.error ?? `อัปโหลดรูปไม่สำเร็จ (HTTP ${res.status})`);
          return;
        }
        setPreview(data.url);
        onChange?.({ key: data.key, url: data.url });
        return;
      }

      const result = await uploadToTarget(file, target);
      if (!result.ok) {
        toast.error(result.error ?? 'อัปโหลดรูปไม่สำเร็จ');
        return;
      }

      setPreview(target.url);
      onChange?.({ key: target.key, url: target.url });
    } catch (err) {
      /**
       * เข้าคิวเฉพาะตอน "เน็ตหลุดจริง" เท่านั้น
       *
       * เดิม catch ตัวนี้กลืนทุกความผิดพลาดแล้วบอกว่าเน็ตหลุด — รวมถึงกรณีที่
       * เซิร์ฟเวอร์ตอบกลับมาแต่ไม่ใช่ JSON ผลคือรูปที่จะไม่มีวันส่งสำเร็จถูกกองไว้
       * ในคิว แล้วผู้ใช้กด "ส่งเลย" เท่าไหร่ก็ไม่ไปไหน โดยไม่มีอะไรบอกสาเหตุ
       */
      const reallyOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (!reallyOffline) {
        toast.error(`อัปโหลดรูปไม่สำเร็จ — ${err?.message ?? 'ลองใหม่อีกครั้ง'}`);
        console.error('[PhotoUpload]', err);
        return;
      }

      // รูปหน้างาน (เลขไมล์ สภาพรถ) ถ่ายซ้ำไม่ได้ การปล่อยให้หายไปคือความเสียหายจริง
      try {
        await enqueueUpload({ purpose, file, attach });
        toast('เน็ตหลุด — เก็บรูปไว้ในเครื่องแล้ว จะส่งให้อัตโนมัติเมื่อกลับมามีสัญญาณ', { icon: '📶' });
      } catch {
        toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้ และเก็บรูปไว้ในเครื่องไม่ได้ด้วย');
      }
    } finally {
      setBusy(false);
    }
  }

  const rounded = shape === 'circle' ? 'rounded-full' : 'rounded-lg';

  return (
    <div className="field">
      <label className="label">{label}</label>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || busy}
          className={`w-20 h-20 shrink-0 grid place-items-center overflow-hidden border border-dashed
                      border-[var(--color-line)] bg-[var(--color-surface-muted)] ${rounded}
                      text-[var(--color-ink-muted)] hover:border-[var(--color-brand)]
                      hover:text-[var(--color-brand)] transition-colors disabled:opacity-50`}
          aria-label={preview ? `เปลี่ยน${label}` : `เลือก${label}`}
        >
          {busy ? (
            <LoaderCircle size={20} className="animate-spin" />
          ) : preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={label} className="w-full h-full object-cover" />
          ) : (
            <ImagePlus size={22} />
          )}
        </button>

        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => inputRef.current?.click()}
              disabled={disabled || busy}
            >
              {preview ? 'เปลี่ยนรูป' : 'เลือกรูป'}
            </button>
            {preview ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm text-[var(--color-danger)]"
                onClick={() => {
                  setPreview(null);
                  onChange?.(null);
                }}
                disabled={disabled || busy}
              >
                <Trash2 size={14} /> เอาออก
              </button>
            ) : null}
          </div>
          <p className="hint">{hint ?? 'PNG, JPEG หรือ WebP ไม่เกิน 8 MB'}</p>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {/* ค่าที่ฟอร์มแม่จะส่งไปกับข้อมูลอื่น */}
      <input type="hidden" value={value ?? ''} readOnly />
    </div>
  );
}
