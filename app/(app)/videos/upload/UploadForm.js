'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { CloudUpload, LoaderCircle, FileVideo } from 'lucide-react';
import { formatFileSize, formatDuration } from '@/lib/thai';
import { uploadWithProgress as sendWithProgress } from '@/lib/upload-client';

/**
 * Three-step upload: ask for a target, send the bytes with a progress bar, then
 * register the clip. XMLHttpRequest rather than fetch, because fetch still has
 * no upload-progress event and a silent 20-minute wait on a 2 GB file is what
 * makes people force-refresh halfway through.
 *
 * Duration and resolution are read from the file in the browser (a hidden
 * <video> element), so the server never has to run ffmpeg.
 */
export default function UploadForm({ mode, projects, editors, defaultEditorId }) {
  const router = useRouter();
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [meta, setMeta] = useState({ durationSeconds: null, resolution: null });
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    projectId: '',
    editorId: defaultEditorId,
  });

  function onPick(event) {
    const picked = event.target.files?.[0];
    if (!picked) return;
    setFile(picked);
    if (!form.title) setForm((f) => ({ ...f, title: picked.name.replace(/\.[^.]+$/, '') }));

    // Probe the file locally for duration + resolution.
    const url = URL.createObjectURL(picked);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      setMeta({
        durationSeconds: Math.round(probe.duration) || null,
        resolution: probe.videoWidth ? `${probe.videoWidth}x${probe.videoHeight}` : null,
      });
      URL.revokeObjectURL(url);
    };
    probe.onerror = () => URL.revokeObjectURL(url);
    probe.src = url;
  }

  // ยิงตรงไป R2 ก่อน ถ้าบัคเก็ตยังไม่ได้ตั้ง CORS จะส่งผ่านเซิร์ฟเวอร์ให้เอง
  const uploadWithProgress = (target, blob) => sendWithProgress(blob, target, setProgress);

  async function submit(event) {
    event.preventDefault();
    if (!file) {
      toast.error('กรุณาเลือกไฟล์วิดีโอ');
      return;
    }
    if (!form.title.trim()) {
      toast.error('กรุณากรอกชื่อวิดีโอ');
      return;
    }

    setBusy(true);
    setProgress(0);
    try {
      // 1 — target
      const targetRes = await fetch('/api/videos?target=1', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentType: file.type }),
      });
      const target = await targetRes.json();
      if (!targetRes.ok) throw new Error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');

      // 2 — bytes
      await uploadWithProgress(target, file);

      // 3 — register
      const res = await fetch('/api/videos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          storageKey: target.key,
          fileSize: file.size,
          durationSeconds: meta.durationSeconds,
          resolution: meta.resolution,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'บันทึกข้อมูลวิดีโอไม่สำเร็จ');

      toast.success('อัปโหลดวิดีโอเรียบร้อย');
      router.push(`/videos/${data.video.id}`);
      router.refresh();
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
      setProgress(0);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="card">
        <div className="card-body space-y-4">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed border-[var(--color-line-strong)] rounded-xl
                       px-4 py-8 flex flex-col items-center gap-2 hover:border-[var(--color-brand)]
                       hover:bg-[var(--color-brand-soft)] transition-colors"
          >
            {file ? (
              <>
                <FileVideo size={28} className="text-[var(--color-brand)]" />
                <span className="text-sm font-medium">{file.name}</span>
                <span className="text-xs text-[var(--color-ink-muted)]">
                  {formatFileSize(file.size)}
                  {meta.durationSeconds ? ` · ${formatDuration(meta.durationSeconds)}` : ''}
                  {meta.resolution ? ` · ${meta.resolution}` : ''}
                </span>
                <span className="text-xs text-[var(--color-brand)]">คลิกเพื่อเปลี่ยนไฟล์</span>
              </>
            ) : (
              <>
                <CloudUpload size={28} className="text-[var(--color-ink-muted)]" />
                <span className="text-sm font-medium">คลิกเพื่อเลือกไฟล์วิดีโอ</span>
                <span className="text-xs text-[var(--color-ink-muted)]">
                  รองรับ MP4, MOV, WebM
                  {mode === 'local'
                    ? ' · โหมดพัฒนา: เก็บไฟล์ไว้ในเครื่อง'
                    : ' · อัปโหลดตรงไปยัง Cloudflare R2'}
                </span>
              </>
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={onPick}
          />

          {busy ? (
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[var(--color-ink-muted)]">กำลังอัปโหลด…</span>
                <span className="tnum font-medium">{progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-[var(--color-line)] overflow-hidden">
                <div
                  className="h-full bg-[var(--color-brand)] transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="title">
              ชื่อวิดีโอ <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="title"
              className="input"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="editorId">
                ผู้ตัดต่อ
              </label>
              <select
                id="editorId"
                className="select"
                value={form.editorId}
                onChange={(e) => setForm({ ...form, editorId: e.target.value })}
              >
                <option value="">— ไม่ระบุ —</option>
                {editors.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nickname || `${e.firstName} ${e.lastName}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="label" htmlFor="projectId">
                โครงการที่เกี่ยวข้อง
              </label>
              <select
                id="projectId"
                className="select"
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              >
                <option value="">— ไม่ผูกกับโครงการ —</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.clientName})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="description">
              คำอธิบาย
            </label>
            <textarea
              id="description"
              className="textarea"
              placeholder="สรุปเนื้อหาคลิป มุมกล้อง หรือโจทย์จากลูกค้า"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <Link href="/videos" className="btn btn-secondary">
          ยกเลิก
        </Link>
        <button type="submit" className="btn btn-primary" disabled={busy || !file}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <CloudUpload size={16} />}
          อัปโหลด
        </button>
      </div>
    </form>
  );
}
