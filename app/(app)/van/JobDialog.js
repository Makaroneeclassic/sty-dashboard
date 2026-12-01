'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Camera, Gauge, ImagePlus, LoaderCircle, Sparkles, Trash2, X } from 'lucide-react';
import { PHOTO_SETS } from '@/lib/van-job';
import { uploadToTarget } from '@/lib/upload-client';

/**
 * ขั้นตอนหน้างานของคนขับ — เริ่มงาน / จบงาน
 *
 * ทั้งสองขั้นทำสิ่งเดียวกันเกือบหมด (ถ่ายไมล์ → ให้ AI อ่านเลข → ถ่ายสภาพรถ → ส่ง)
 * ต่างกันแค่ชุดรูปที่ต้องถ่าย จึงใช้กล่องเดียวกันแล้วสลับตาม `mode`
 *
 * เลขไมล์ที่ AI อ่านได้ถูกเติมให้เป็นค่าตั้งต้นแต่ยังแก้ได้เสมอ — หน้าปัดสะท้อนแสง
 * หรือถ่ายเอียงทำให้อ่านผิดได้ง่าย โดยเฉพาะเลข 8 กับ 6 ค่าที่ AI อ่านถูกส่งไปเก็บ
 * แยกช่องด้วย เพื่อให้ย้อนดูได้ว่าเคยอ่านผิดตรงไหน
 *
 * ชุดรูปเพิ่มได้สองทาง: ปุ่ม "ถ่ายรูป" ใช้ capture="environment" เปิดกล้องหลังให้เลย
 * (ซึ่งเป็นสิ่งที่คนขับทำจริงตอนอยู่หน้ารถ) ส่วนปุ่ม "เลือกจากเครื่อง" เปิดคลังภาพ
 * และเลือกได้หลายรูปพร้อมกัน สำหรับคนที่ถ่ายไว้ก่อนแล้วหรือถ่ายด้วยแอปกล้องแยก
 */
export default function JobDialog({ open, mode, trip, onClose }) {
  const router = useRouter();
  const [mileage, setMileage] = useState('');
  const [mileageOcr, setMileageOcr] = useState(null);
  const [odometerImg, setOdometerImg] = useState(null);
  const [exterior, setExterior] = useState([]);
  const [interior, setInterior] = useState([]);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const odometerInput = useRef(null);

  if (!open) return null;

  const isStart = mode === 'start';

  /**
   * อัปโหลดรูปหนึ่งไฟล์ — ขอปลายทางแล้วส่งตรงขึ้นที่เก็บ ไม่ให้ไฟล์ไหลผ่านเซิร์ฟเวอร์
   *
   * เส้นทางเดิม (POST multipart มาที่ /api/uploads/photo) ถูก Cloudflare ที่อยู่หน้า
   * เซิร์ฟเวอร์ปัดตกก่อนถึงแอป แล้วตอบกลับเป็นหน้า HTML ไม่ใช่ JSON — รูปสภาพรถ
   * จึงอัปไม่ขึ้นบนเครื่องจริง ทั้งที่ทดสอบในเครื่องผ่านตลอด เป็นปัญหาเดียวกับที่
   * รูปพนักงาน โลโก้ และลายเซ็นเคยเจอ (ดู components/PhotoUpload.js)
   *
   * ยิ่งเปิดให้เลือกจากคลังภาพได้หลายรูป ไฟล์ยิ่งใหญ่ (รูปจากกล้องมือถือเต็ม ๆ)
   * ทางเดิมยิ่งไม่รอด
   */
  async function upload(file) {
    const targetRes = await fetch('/api/uploads/photo/target', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        purpose: 'van',
        filename: file.name,
        contentType: file.type,
        size: file.size,
      }),
    });
    const target = await targetRes.json().catch(() => ({}));
    if (!targetRes.ok) {
      throw new Error(target.error ?? `ขอปลายทางอัปโหลดไม่สำเร็จ (HTTP ${targetRes.status})`);
    }

    // โหมดเก็บไฟล์ในเครื่อง (ตอนพัฒนา) ไม่มี presigned URL — ใช้ปลายทางเดิม
    if (!target.uploadUrl) {
      const form = new FormData();
      form.append('file', file);
      form.append('purpose', 'van');
      const res = await fetch('/api/uploads/photo', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'อัปโหลดรูปไม่สำเร็จ');
      return data;
    }

    const result = await uploadToTarget(file, target);
    if (!result.ok) throw new Error(result.error ?? 'อัปโหลดรูปไม่สำเร็จ');
    return { key: target.key, url: target.url };
  }

  /** ถ่ายไมล์: อัปโหลดเก็บเป็นหลักฐาน แล้วส่งให้ AI อ่านเลขไปพร้อมกัน */
  async function captureOdometer(file) {
    if (!file) return;
    setReading(true);
    try {
      const stored = await upload(file);
      setOdometerImg(stored);

      const res = await fetch('/api/van/ocr', {
        method: 'POST',
        headers: { 'content-type': file.type },
        body: file,
      });
      const data = await res.json();

      if (!res.ok) {
        // อ่านไม่ออกไม่ใช่เรื่องใหญ่ — รูปเก็บไว้แล้ว คนกรอกเลขเองได้
        toast(data.error ?? 'อ่านเลขไมล์อัตโนมัติไม่สำเร็จ — กรอกเองได้เลย', { icon: '✍️' });
        return;
      }

      const read = data.result?.mileage;
      if (read) {
        setMileage(String(read));
        setMileageOcr(read);
        const confidence = data.result?.confidence;
        toast.success(
          confidence != null && confidence < 0.5
            ? `อ่านได้ ${read.toLocaleString('th-TH')} แต่ไม่ค่อยชัด — ตรวจอีกครั้ง`
            : `อ่านเลขไมล์ได้ ${read.toLocaleString('th-TH')}`
        );
      } else {
        toast('อ่านเลขไมล์ไม่ออก — กรอกเองได้เลย', { icon: '✍️' });
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReading(false);
    }
  }

  async function addPhotos(fileList, setter) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    setBusy(true);
    try {
      for (const file of files) {
        const stored = await upload(file);
        setter((prev) => [...prev, stored]);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/van/trips/${trip.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: isStart ? 'start' : 'finish',
          mileage: Number(mileage),
          mileageOcr,
          odometerImg: odometerImg?.key ?? null,
          exteriorImgs: exterior.map((p) => p.key),
          ...(isStart ? { interiorImgs: interior.map((p) => p.key) } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(isStart ? 'เริ่มงานแล้ว' : 'ปิดงานแล้ว — รอแอดมินรีวิวค่าใช้จ่าย');
      onClose();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">{isStart ? 'ก่อนเริ่มงาน' : 'จบงาน'}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {trip.customerName ?? 'ลูกค้า'}
              {trip.car?.carName ? ` · ${trip.car.carName}` : ''}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* ---- เลขไมล์ ---- */}
          <section>
            <p className="text-sm font-semibold flex items-center gap-1.5 mb-2">
              <Gauge size={15} /> เลขไมล์{isStart ? 'ก่อนออกรถ' : 'ตอนจบงาน'}
            </p>

            <div className="flex flex-wrap items-end gap-3">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => odometerInput.current?.click()}
                disabled={reading}
              >
                {reading ? <LoaderCircle size={14} className="animate-spin" /> : <Camera size={14} />}
                ถ่ายรูปหน้าปัด
              </button>
              <input
                ref={odometerInput}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                  captureOdometer(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              <div className="field mb-0 w-44">
                <label className="label" htmlFor="job-mileage">
                  เลขไมล์ (กม.)
                </label>
                <input
                  id="job-mileage"
                  type="number"
                  min="0"
                  className="input tnum text-end"
                  value={mileage}
                  onChange={(e) => setMileage(e.target.value)}
                  required
                />
              </div>

              {mileageOcr ? (
                <p className="text-xs text-[var(--color-ink-muted)] flex items-center gap-1 pb-2">
                  <Sparkles size={12} /> AI อ่านได้ {mileageOcr.toLocaleString('th-TH')}
                </p>
              ) : null}
            </div>

            {odometerImg ? (
              <div className="mt-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={odometerImg.url}
                  alt="รูปหน้าปัด"
                  className="h-24 rounded-lg border border-[var(--color-line)] object-cover"
                />
              </div>
            ) : null}

            {!isStart && trip.startMileage ? (
              <p className="hint tnum">
                ตอนเริ่มงาน {Number(trip.startMileage).toLocaleString('th-TH')} กม.
                {mileage && Number(mileage) > Number(trip.startMileage)
                  ? ` · วิ่งไป ${(Number(mileage) - Number(trip.startMileage)).toLocaleString('th-TH')} กม.`
                  : ''}
              </p>
            ) : null}
          </section>

          {/* ---- รูปสภาพรถ ---- */}
          <PhotoSet
            spec={isStart ? PHOTO_SETS.startExterior : PHOTO_SETS.endExterior}
            photos={exterior}
            onAdd={(files) => addPhotos(files, setExterior)}
            onRemove={(key) => setExterior((p) => p.filter((x) => x.key !== key))}
            busy={busy}
          />

          {isStart ? (
            <PhotoSet
              spec={PHOTO_SETS.startInterior}
              photos={interior}
              onAdd={(files) => addPhotos(files, setInterior)}
              onRemove={(key) => setInterior((p) => p.filter((x) => x.key !== key))}
              busy={busy}
            />
          ) : null}
        </div>

        <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || reading || !mileage}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
            {isStart ? 'เริ่มงาน' : 'ปิดงาน'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * ชุดรูปหนึ่งหัวข้อ — เพิ่มได้สองทาง: ถ่ายสด หรือเลือกจากคลังภาพในเครื่อง
 *
 * เดิมมีปุ่มเดียวที่ตั้ง capture="environment" ซึ่งบนมือถือเปิดกล้องให้ทันทีและ
 * **ไม่มีทางเลือกรูปเก่า** — ทั้งยังได้ครั้งละรูปเดียวเพราะกล้องถ่ายทีละครั้ง
 * ทำให้คนขับที่ถ่ายรถไว้ก่อนแล้ว (หรือถ่ายด้วยแอปกล้องเพราะได้ภาพชัดกว่า)
 * เอารูปเข้าระบบไม่ได้เลย ต้องยืนถ่ายใหม่ทีละด้านตรงนั้น
 *
 * จึงแยกเป็นสอง input: ตัวถ่ายสดคง capture ไว้เหมือนเดิม ส่วนตัวเลือกจากเครื่อง
 * ไม่มี capture (เบราว์เซอร์จึงเปิดคลังภาพ) และเลือกได้หลายรูปพร้อมกัน
 */
function PhotoSet({ spec, photos, onAdd, onRemove, busy }) {
  const cameraInput = useRef(null);
  const galleryInput = useRef(null);

  return (
    <section>
      <p className="text-sm font-semibold flex items-center gap-1.5 mb-1">
        <Camera size={15} /> {spec.label}
      </p>
      <p className="text-xs text-[var(--color-ink-muted)] mb-2">{spec.hint}</p>

      <div className="flex flex-wrap gap-2">
        {photos.map((photo) => (
          <span key={photo.key} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.url}
              alt=""
              className="w-20 h-20 rounded-lg object-cover border border-[var(--color-line)]"
            />
            <button
              type="button"
              onClick={() => onRemove(photo.key)}
              className="absolute -top-1.5 -end-1.5 w-6 h-6 grid place-items-center rounded-full bg-[var(--color-surface)] border border-[var(--color-line)] text-[var(--color-danger)]"
              aria-label="ลบรูปนี้"
            >
              <Trash2 size={12} />
            </button>
          </span>
        ))}

        <button
          type="button"
          onClick={() => cameraInput.current?.click()}
          disabled={busy}
          className="w-20 h-20 grid place-items-center gap-1 rounded-lg border border-dashed border-[var(--color-line)] text-[var(--color-ink-muted)] hover:border-[var(--color-brand)] hover:text-[var(--color-brand)] disabled:opacity-50"
          aria-label={`ถ่ายรูป ${spec.label}`}
        >
          {busy ? <LoaderCircle size={18} className="animate-spin" /> : <Camera size={20} />}
          <span className="text-[10px] leading-none">ถ่ายรูป</span>
        </button>

        <button
          type="button"
          onClick={() => galleryInput.current?.click()}
          disabled={busy}
          className="w-20 h-20 grid place-items-center gap-1 rounded-lg border border-dashed border-[var(--color-line)] text-[var(--color-ink-muted)] hover:border-[var(--color-brand)] hover:text-[var(--color-brand)] disabled:opacity-50"
          aria-label={`เลือกรูป ${spec.label} จากเครื่อง`}
        >
          {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ImagePlus size={20} />}
          <span className="text-[10px] leading-none text-center">เลือกจากเครื่อง</span>
        </button>
      </div>

      {/* ถ่ายสด — capture สั่งให้มือถือเปิดกล้องหลังทันที ได้ครั้งละรูป */}
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          onAdd(e.target.files);
          e.target.value = '';
        }}
      />

      {/* เลือกจากคลังภาพ — ไม่มี capture จึงเปิดคลังภาพ และเลือกได้หลายรูป */}
      <input
        ref={galleryInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          onAdd(e.target.files);
          e.target.value = '';
        }}
      />
    </section>
  );
}
