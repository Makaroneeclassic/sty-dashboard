'use client';

import { useState } from 'react';
import { LoaderCircle, Wrench, ImagePlus, X, CircleCheck } from 'lucide-react';

const MAX_PHOTOS = 4;

/** ฟอร์มแจ้งเคลมของลูกค้า — ชื่อ · เบอร์ · อาการ · รูป (ไม่บังคับ) */
export default function ClaimForm({ documentId, sig }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [symptom, setSymptom] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  function addPhotos(e) {
    const picked = [...(e.target.files ?? [])];
    setPhotos((prev) => [...prev, ...picked].slice(0, MAX_PHOTOS));
    e.target.value = '';
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body = new FormData();
      body.append('name', name);
      body.append('phone', phone);
      body.append('symptom', symptom);
      for (const p of photos) body.append('photos', p);
      const res = await fetch(`/api/public/warranty/${documentId}/${sig}/claim`, { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'ส่งไม่สำเร็จ ลองใหม่อีกครั้ง');
        return;
      }
      setDone(true);
    } catch {
      setError('ส่งไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="card">
        <div className="card-body text-center space-y-2">
          <CircleCheck size={36} className="mx-auto text-[var(--color-ok)]" />
          <p className="font-medium">ร้านได้รับเรื่องเคลมแล้ว</p>
          <p className="text-sm text-[var(--color-ink-soft)]">เจ้าหน้าที่จะติดต่อกลับที่เบอร์ {phone}</p>
        </div>
      </section>
    );
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-primary w-full h-12" onClick={() => setOpen(true)}>
        <Wrench size={18} /> แจ้งเคลมสินค้า
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="card">
      <div className="card-header">
        <h2 className="card-title">แจ้งเคลมสินค้า</h2>
      </div>
      <div className="card-body space-y-3">
        <div className="field">
          <label className="label" htmlFor="c-name">ชื่อ <span className="text-[var(--color-danger)]">*</span></label>
          <input id="c-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} required />
        </div>
        <div className="field">
          <label className="label" htmlFor="c-phone">เบอร์โทร <span className="text-[var(--color-danger)]">*</span></label>
          <input id="c-phone" className="input tnum" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={50} required />
        </div>
        <div className="field">
          <label className="label" htmlFor="c-symptom">อาการที่พบ <span className="text-[var(--color-danger)]">*</span></label>
          <textarea
            id="c-symptom"
            className="textarea min-h-24"
            placeholder="เช่น ปั๊มไม่ทำงาน มีเสียงดัง น้ำไม่ออก เริ่มเป็นเมื่อไร"
            value={symptom}
            onChange={(e) => setSymptom(e.target.value)}
            maxLength={3000}
            required
          />
        </div>
        <div className="field">
          <p className="label">รูปอาการ (ไม่บังคับ สูงสุด {MAX_PHOTOS} รูป)</p>
          <div className="flex flex-wrap gap-2">
            {photos.map((p, i) => (
              <span key={i} className="badge badge-neutral gap-1 max-w-[12rem]">
                <span className="truncate">{p.name}</span>
                <button type="button" onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))} aria-label="เอาออก">
                  <X size={12} />
                </button>
              </span>
            ))}
            {photos.length < MAX_PHOTOS ? (
              <label className="btn btn-secondary btn-sm cursor-pointer">
                <ImagePlus size={14} /> เพิ่มรูป
                <input type="file" accept="image/*" multiple className="hidden" onChange={addPhotos} />
              </label>
            ) : null}
          </div>
        </div>
        {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost flex-1" onClick={() => setOpen(false)} disabled={busy}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary flex-1" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} ส่งเรื่องเคลม
          </button>
        </div>
      </div>
    </form>
  );
}
