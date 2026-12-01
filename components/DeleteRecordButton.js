'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, TriangleAlert, X } from 'lucide-react';

/**
 * กากบาทเล็ก ๆ ท้ายแถวสำหรับลบรายการ (เฉพาะเจ้าของระบบ)
 *
 * กดแล้วยังไม่ลบทันที — ถามเซิร์ฟเวอร์ก่อนว่ารายการนี้มีอะไรผูกอยู่บ้าง แล้วเอามา
 * แสดงในกล่องยืนยัน คนกดจึงเห็นผลกระทบก่อนตัดสินใจ แทนที่จะกดยืนยันแบบเดาไม่ออก
 * ว่ากำลังทำอะไรอยู่
 *
 * บางรายการห้ามลบเลย (เช่น ออเดอร์ที่เบิกวัตถุดิบไปแล้ว) กล่องจะบอกเหตุผลและ
 * ไม่มีปุ่มยืนยันให้กด — ดีกว่าปล่อยให้กดแล้วค่อยเด้ง error
 *
 * @param {string} type  ชนิดรายการตามทะเบียนใน lib/record-delete.js
 * @param {string|number} id
 * @param {string} [name] ชื่อรายการไว้แสดงระหว่างรอเซิร์ฟเวอร์ตอบ
 * @param {() => void} [onDeleted] เรียกเมื่อลบสำเร็จ — ให้หน้าจอโหลดรายการใหม่
 * @param {string} [redirectTo] พาไปหน้านี้แทนการรีเฟรช — ใช้กับหน้ารายละเอียดของ
 *   รายการที่เพิ่งลบ ซึ่งรีเฟรชแล้วจะกลายเป็น 404 ทันที
 */
export default function DeleteRecordButton({ type, id, name, onDeleted, redirectTo, className = '' }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    setAsking(true);
    setInfo(null);
    try {
      const res = await fetch(`/api/records/${type}/${id}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ตรวจสอบรายการไม่สำเร็จ');
        setAsking(false);
        return;
      }
      setInfo(body);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      setAsking(false);
    }
  }

  async function confirm() {
    setBusy(true);
    try {
      const res = await fetch(`/api/records/${type}/${id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ลบแล้ว');
      setAsking(false);
      /**
       * หน้าที่เป็น server component ส่งฟังก์ชันมาให้ไม่ได้ — ถ้าไม่มี onDeleted
       * ก็รีเฟรชเองเพื่อให้แถวที่ลบหายไปทันที ไม่ใช่ค้างอยู่จนกว่าจะกดโหลดใหม่
       */
      if (onDeleted) onDeleted();
      else if (redirectTo) {
        // ต้อง refresh() ด้วย ไม่งั้นหน้ารายการที่ถูก cache ไว้ยังมีแถวที่เพิ่งลบอยู่
        router.push(redirectTo);
        router.refresh();
      } else router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label={`ลบ${name ? ` ${name}` : 'รายการนี้'}`}
        title="ลบรายการนี้"
        className={`p-1 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] ${className}`}
      >
        <X size={14} />
      </button>

      {asking ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4"
          onClick={() => (busy ? null : setAsking(false))}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 p-5">
              <span className="grid place-items-center w-9 h-9 rounded-full bg-[var(--color-danger-soft)] text-[var(--color-danger)] shrink-0">
                <TriangleAlert size={18} />
              </span>
              <div className="min-w-0 flex-1">
                {!info ? (
                  <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-2">
                    <LoaderCircle size={15} className="animate-spin" /> กำลังตรวจสอบรายการ…
                  </p>
                ) : (
                  <>
                    <h3 className="font-semibold">
                      {info.blocked ? `ลบ${info.label}นี้ไม่ได้` : `ยืนยันลบ${info.label}?`}
                    </h3>
                    <p className="mt-1 text-sm text-[var(--color-ink-soft)] break-words">
                      {info.title || name}
                    </p>

                    {info.blocked ? (
                      <p className="mt-3 text-sm text-[var(--color-danger)]">{info.blocked}</p>
                    ) : (
                      <>
                        {info.references?.length > 0 ? (
                          <div className="mt-3 rounded-lg bg-[var(--color-warn-soft)] px-3 py-2">
                            <p className="text-xs font-medium text-[var(--color-ink)]">
                              รายการนี้มีข้อมูลอื่นผูกอยู่
                            </p>
                            <ul className="mt-1 text-xs text-[var(--color-ink-soft)] space-y-0.5">
                              {info.references.map((r) => (
                                <li key={r.label}>
                                  · {r.label} {r.count} รายการ
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {/* บอกให้ชัดว่าไม่ได้หายถาวร คนกดจะได้ไม่ลังเลเกินจำเป็น */}
                        <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
                          ลบแล้วรายการจะหายจากทุกหน้า แต่ข้อมูลยังอยู่ในระบบและกู้คืนได้
                          — การลบถูกบันทึกไว้ในบันทึกการใช้งาน
                        </p>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
              <button className="btn btn-ghost" onClick={() => setAsking(false)} disabled={busy}>
                {info?.blocked ? 'ปิด' : 'ยกเลิก'}
              </button>
              {info && !info.blocked ? (
                <button className="btn btn-danger" onClick={confirm} disabled={busy}>
                  {busy ? <LoaderCircle size={15} className="animate-spin" /> : <X size={15} />}
                  ลบรายการ
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
