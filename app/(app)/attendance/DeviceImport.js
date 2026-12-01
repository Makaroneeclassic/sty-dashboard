'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Fingerprint, LoaderCircle, Upload } from 'lucide-react';

/**
 * นำเข้าเวลาเข้างานจากเครื่องสแกนนิ้ว ZKTeco LX50
 *
 * เครื่องไม่มี LAN จึงต้องดึงไฟล์ผ่านแฟลชไดรฟ์ แล้วอัปโหลดที่นี่ — อ่านไฟล์ในเบราว์เซอร์
 * แล้วส่งเป็นข้อความ (ไฟล์ attlog เป็นข้อความล้วน ขนาดไม่กี่ร้อย KB)
 * ทุกครั้งดูตัวอย่างก่อน แล้วค่อยกดยืนยัน — รหัสในเครื่องที่ยังไม่รู้ว่าเป็นใคร เลือกพนักงานได้ทันที
 */
export default function DeviceImport() {
  const router = useRouter();
  const fileRef = useRef(null);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState(null);
  const [mappings, setMappings] = useState({});
  const [busy, setBusy] = useState(false);

  async function send(payload) {
    const res = await fetch('/api/attendance/device-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'นำเข้าไม่สำเร็จ');
    return data;
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const content = await file.text();
      setText(content);
      setFileName(file.name);
      setMappings({});
      setPreview(await send({ text: content, dryRun: true }));
    } catch (err) {
      toast.error(err.message);
      setPreview(null);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function refreshPreview(nextMappings) {
    // จับคู่แล้วต้องดูผลใหม่ — ส่งแบบยืนยันจริงไม่ได้จนกว่าจะกดปุ่มบันทึก
    setMappings(nextMappings);
  }

  async function confirm() {
    setBusy(true);
    try {
      const result = await send({ text, dryRun: false, mappings });
      toast.success(`บันทึกแล้ว: เพิ่ม ${result.create} วัน · อัปเดต ${result.update} วัน`);
      setPreview(result.unmapped.length ? result : null);
      if (!result.unmapped.length) {
        setText('');
        setFileName('');
      }
      setMappings({});
      router.refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  const pendingMaps = Object.values(mappings).filter(Boolean).length;
  const usedIds = new Set(Object.values(mappings).filter(Boolean));

  return (
    <div className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title flex items-center gap-2">
          <Fingerprint size={16} /> นำเข้าจากเครื่องสแกนนิ้ว (ZKTeco LX50)
        </h3>
        <label className={`btn btn-secondary btn-sm ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Upload size={14} />} เลือกไฟล์
          <input ref={fileRef} type="file" accept=".dat,.txt,.csv" className="hidden" onChange={onFile} />
        </label>
      </div>

      {!preview ? (
        <div className="card-body text-sm text-[var(--color-ink-muted)] space-y-1">
          <p>ที่เครื่อง: กด M/OK → ข้อมูล USB (USB Manager) → ดาวน์โหลดบันทึกเวลา (Download AttLog) ลงแฟลชไดรฟ์</p>
          <p>แล้วเลือกไฟล์ <span className="tnum">attlog.dat</span> ที่ได้ — นำเข้าไฟล์ช่วงเดิมซ้ำได้ ระบบรวมเวลาให้ ไม่เกิดรายการซ้ำ</p>
        </div>
      ) : (
        <div className="card-body space-y-4 text-sm">
          <p>
            ไฟล์ <b>{fileName}</b>: สแกน {preview.punches.toLocaleString('th-TH')} ครั้ง ช่วง{' '}
            <span className="tnum">{preview.range.from}</span> ถึง <span className="tnum">{preview.range.to}</span>
            {preview.skippedLines ? ` · ข้าม ${preview.skippedLines} บรรทัดที่อ่านไม่ได้` : ''}
          </p>

          <div className="grid gap-2 sm:grid-cols-3">
            <Box label="จะเพิ่ม" value={`${preview.create} วัน`} />
            <Box label="จะอัปเดต" value={`${preview.update} วัน`} />
            <Box label="ข้าม (มีรายการอื่นอยู่แล้ว)" value={`${preview.skipped.length} วัน`} />
          </div>

          {preview.mapped.length ? (
            <p className="text-xs text-[var(--color-ink-muted)]">
              จับคู่แล้ว: {preview.mapped.map((m) => `#${m.deviceUserId} ${m.employee.name} (${m.days} วัน)`).join(' · ')}
            </p>
          ) : null}

          {preview.unmapped.length ? (
            <div className="space-y-2">
              <p className="font-medium">
                รหัสในเครื่องที่ยังไม่รู้ว่าเป็นใคร — เลือกพนักงาน (ยังไม่มีในระบบ? เพิ่มที่{' '}
                <Link href="/employees" className="underline">หน้าพนักงาน</Link> ก่อน)
              </p>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>รหัสในเครื่อง</th>
                      <th>จำนวน</th>
                      <th>เป็นของพนักงาน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.unmapped.map((u) => (
                      <tr key={u.deviceUserId}>
                        <td className="tnum">#{u.deviceUserId}</td>
                        <td className="tnum text-xs">{u.days} วัน · {u.punches} ครั้ง</td>
                        <td>
                          <select
                            className="select h-9"
                            value={mappings[u.deviceUserId] ?? ''}
                            onChange={(e) => refreshPreview({ ...mappings, [u.deviceUserId]: e.target.value })}
                          >
                            <option value="">— ยังไม่เลือก (ข้ามไปก่อน) —</option>
                            {preview.employees.map((emp) => (
                              <option
                                key={emp.id}
                                value={emp.id}
                                disabled={usedIds.has(emp.id) && mappings[u.deviceUserId] !== emp.id}
                              >
                                {emp.code} {emp.name}
                                {emp.deviceUserId ? ` (ตอนนี้ใช้รหัส #${emp.deviceUserId})` : ''}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {preview.skipped.length ? (
            <details className="text-xs text-[var(--color-ink-muted)]">
              <summary className="cursor-pointer">ดูวันที่ข้าม ({preview.skipped.length})</summary>
              <ul className="mt-1 space-y-0.5 tnum">
                {preview.skipped.map((s) => (
                  <li key={`${s.deviceUserId}-${s.workDate}`}>#{s.deviceUserId} {s.workDate} — {s.reason}</li>
                ))}
              </ul>
            </details>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreview(null)} disabled={busy}>
              ยกเลิก
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={confirm}
              disabled={busy || (preview.create + preview.update === 0 && pendingMaps === 0)}
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
              {pendingMaps ? `บันทึกการจับคู่ ${pendingMaps} รหัส และนำเข้า` : 'ยืนยันนำเข้า'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Box({ label, value }) {
  return (
    <div className="rounded-lg border border-[var(--color-line)] px-3 py-2">
      <div className="text-xs text-[var(--color-ink-muted)]">{label}</div>
      <div className="font-semibold tnum">{value}</div>
    </div>
  );
}
