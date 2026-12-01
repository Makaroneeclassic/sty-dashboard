'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CircleCheckBig, Fingerprint, LoaderCircle, LogOut, MapPin, MoonStar, RefreshCw, TriangleAlert } from 'lucide-react';
import { ATTENDANCE_CHECKOUT_ENABLED, MAX_ACCURACY_METERS, formatMinutes } from '@/lib/attendance';

/**
 * แผงเช็คอิน — ปุ่มใหญ่ นาฬิกาเดินจริง และสถานะของวันนี้
 *
 * ขอสิทธิ์ตำแหน่งทันทีที่เปิดหน้า ไม่รอให้กดปุ่มก่อน เพราะหน้าต่างขออนุญาตของ
 * เบราว์เซอร์ใช้เวลาสองสามวินาที ถ้าไปขอตอนกดปุ่ม ผู้ใช้จะรู้สึกว่ากดแล้วไม่มีอะไรเกิดขึ้น
 *
 * ปุ่มถูกล็อกจนกว่าจะได้พิกัดจริง — ไม่ใช่แค่เตือนแล้วปล่อยให้กดได้
 * เวลาที่บันทึกโดยไม่รู้ว่าอยู่ที่ไหนไม่มีความหมายในการตรวจสอบ
 */
export default function CheckInPanel({ today, openShift = null, canCheckIn, blockedReason }) {
  const router = useRouter();
  const [now, setNow] = useState(() => new Date());
  const [record, setRecord] = useState(today);
  const [position, setPosition] = useState(null);
  // idle | asking | granted | denied | unsupported | error
  const [geoState, setGeoState] = useState('idle');
  const [geoMessage, setGeoMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const askedRef = useRef(false);
  /**
   * กะเมื่อวานที่ยังไม่ได้ลงเวลาออก (ทำงานข้ามเที่ยงคืน) — ถามก่อนว่าจะออกงานหรือเข้างานวันใหม่
   * ไม่ถามเมื่อวันนี้เช็คอินไปแล้ว (แถววันนี้มีอยู่ = ตั้งใจเริ่มวันใหม่แล้ว)
   */
  const [pendingShift, setPendingShift] = useState(today ? null : openShift);

  // นาฬิกาเดินทุกวินาที — ผู้ใช้ต้องเห็นว่าเวลาที่จะถูกบันทึกคือเวลาไหน
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const askLocation = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setGeoState('unsupported');
      setGeoMessage('เบราว์เซอร์นี้ไม่รองรับการระบุตำแหน่งที่ตั้ง');
      return;
    }

    setGeoState('asking');
    setGeoMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
        if (pos.coords.accuracy > MAX_ACCURACY_METERS) {
          setGeoState('error');
          setGeoMessage(
            `ตำแหน่งที่ได้คลาดเคลื่อนถึง ${Math.round(pos.coords.accuracy).toLocaleString('th-TH')} เมตร — เปิด GPS แล้วกดตรวจสอบอีกครั้ง`
          );
          return;
        }
        setGeoState('granted');
      },
      (err) => {
        // 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
        setGeoState(err.code === 1 ? 'denied' : 'error');
        setGeoMessage(
          err.code === 1
            ? 'ระบบไม่สามารถบันทึกเวลาได้ กรุณาอนุญาตการเข้าถึงตำแหน่งที่ตั้งเพื่อทำการเช็คอิน'
            : 'หาตำแหน่งไม่สำเร็จ — ตรวจสอบว่าเปิด GPS อยู่ แล้วลองใหม่อีกครั้ง'
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
    );
  }, []);

  // ขอสิทธิ์ครั้งเดียวตอนเปิดหน้า — ครั้งต่อไปผู้ใช้กดปุ่ม "ตรวจสอบอีกครั้ง" เอง
  useEffect(() => {
    if (askedRef.current || record || !canCheckIn) return;
    askedRef.current = true;
    askLocation();
  }, [askLocation, record, canCheckIn]);

  /**
   * เข้าและออกใช้ทางเดียวกัน ต่างแค่ปลายทาง — ทั้งคู่ต้องมีพิกัดสดเสมอ
   * ไม่ใช้พิกัดที่ขอไว้ตอนเปิดหน้าสำหรับการกดออก เพราะคนเปิดหน้าค้างไว้ทั้งวัน
   * แล้วกดออกตอนเย็นจะได้พิกัดของตอนเช้า ซึ่งไม่ตรงกับที่อยู่จริงตอนกด
   */
  async function submit(kind, extra = {}) {
    if (busy) return;
    const fresh = kind === 'check-out' ? await currentPosition() : position;
    if (!fresh) {
      toast.error('ยังไม่ได้ตำแหน่งที่ตั้ง — เปิด GPS แล้วลองใหม่');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/attendance/${kind}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...fresh, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลงเวลาไม่สำเร็จ');
        return;
      }
      // ออกงานของกะเมื่อวาน — แถววันนี้ยังว่าง ปุ่มเช็คอินวันใหม่ต้องกลับมา
      if (extra.shift === 'previous') {
        setPendingShift(null);
        toast.success(
          data.already
            ? 'กะเมื่อวานลงเวลาออกไว้แล้ว'
            : `บันทึกเวลาออกของกะเมื่อวานแล้ว — ทำงาน ${formatMinutes(data.attendance.workedMinutes)} ชั่วโมง`
        );
        router.refresh();
        return;
      }
      setRecord(data.attendance);
      toast.success(
        data.already
          ? kind === 'check-out'
            ? 'วันนี้ลงเวลาออกไว้แล้ว'
            : 'วันนี้ลงเวลาไว้แล้ว'
          : kind === 'check-out'
            ? 'บันทึกเวลาออกงานแล้ว'
            : 'บันทึกเวลาเข้างานแล้ว'
      );
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const ready = geoState === 'granted' && position;
  const showProblem = ['denied', 'error', 'unsupported'].includes(geoState);

  return (
    <div className="card">
      <div className="card-body flex flex-col items-center text-center gap-4 py-8">
        <div>
          <p className="text-4xl sm:text-5xl font-bold tnum tracking-tight">{timeText(now)}</p>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{dateText(now)}</p>
        </div>

        {!record && pendingShift && ATTENDANCE_CHECKOUT_ENABLED ? (
          <div className="w-full max-w-md rounded-xl border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] p-4 text-start space-y-3">
            <p className="flex items-start gap-2 text-sm font-medium">
              <MoonStar size={17} className="shrink-0 mt-0.5 text-[var(--color-warn)]" />
              <span>
                คุณยังไม่ได้ลงเวลาออกของกะ{dateShort(pendingShift.workDate)} (เข้างาน {timeText(new Date(pendingShift.checkInAt))} น.)
                <span className="block font-normal text-[var(--color-ink-soft)]">ตอนนี้ต้องการ…</span>
              </span>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => submit('check-out', { shift: 'previous' })}
                disabled={busy || !canCheckIn}
                className="btn btn-primary h-12 justify-center"
              >
                {busy ? <LoaderCircle size={18} className="animate-spin" /> : <LogOut size={18} />}
                ออกจากงาน
              </button>
              <button
                type="button"
                onClick={() => setPendingShift(null)}
                disabled={busy}
                className="btn btn-secondary h-12 justify-center"
              >
                <Fingerprint size={18} /> เข้างานวันใหม่
              </button>
            </div>
            <p className="text-xs text-[var(--color-ink-muted)]">
              “ออกจากงาน” = บันทึกเวลาออกให้กะ{dateShort(pendingShift.workDate)} นับชั่วโมงข้ามเที่ยงคืนให้ ·
              “เข้างานวันใหม่” = กะเมื่อวานจะค้างไว้ ให้ฝ่ายบุคคลแก้เวลาออกให้
            </p>
          </div>
        ) : record ? (
          <div className="flex flex-col items-center gap-2 w-full">
            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--color-ok-soft)] text-[var(--color-ok)] font-medium">
              <CircleCheckBig size={18} />
              เช็คอินแล้วเมื่อเวลา {timeText(new Date(record.checkInAt))} น.
            </span>
            {record.status === 'late' ? (
              <span className="badge badge-warn">สาย {record.lateMinutes} นาที</span>
            ) : (
              <span className="badge badge-ok">ตรงเวลา</span>
            )}
            {record.checkInDevice ? (
              <p className="text-xs text-[var(--color-ink-muted)]">
                บันทึกจาก {record.checkInDevice}
              </p>
            ) : null}

            {/* ---- ออกงาน ---- */}
            {ATTENDANCE_CHECKOUT_ENABLED ? (
              record.checkOutAt ? (
                <div className="mt-2 flex flex-col items-center gap-1.5">
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--color-surface-muted)] font-medium">
                    <LogOut size={17} />
                    ออกงานเวลา {timeText(new Date(record.checkOutAt))} น.
                  </span>
                  <p className="text-sm text-[var(--color-ink-soft)]">
                    ทำงานวันนี้ {formatMinutes(record.workedMinutes)} ชั่วโมง
                    {record.earlyLeaveMinutes > 0 ? (
                      <span className="text-[var(--color-warn)]"> · กลับก่อน {record.earlyLeaveMinutes} นาที</span>
                    ) : null}
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => submit('check-out')}
                  disabled={busy || !canCheckIn}
                  className="mt-2 w-full max-w-sm h-14 rounded-2xl text-base font-semibold flex items-center justify-center gap-2.5
                             border border-[var(--color-line)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-muted)]
                             disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {busy ? <LoaderCircle size={20} className="animate-spin" /> : <LogOut size={20} />}
                  ลงเวลาออกงาน
                </button>
              )
            ) : null}
          </div>
        ) : (
          <>
            <p className="text-sm font-medium text-[var(--color-ink-soft)]">ยังไม่ได้เช็คอิน</p>

            <button
              type="button"
              onClick={() => submit('check-in')}
              disabled={!ready || !canCheckIn || busy}
              className={`w-full max-w-sm h-16 rounded-2xl text-lg font-semibold flex items-center justify-center gap-2.5
                          transition-colors ${
                            ready && canCheckIn
                              ? 'bg-[var(--color-brand)] text-white hover:brightness-110'
                              : 'bg-[var(--color-surface-muted)] text-[var(--color-ink-muted)] cursor-not-allowed'
                          }`}
            >
              {busy ? (
                <LoaderCircle size={22} className="animate-spin" />
              ) : (
                <Fingerprint size={22} />
              )}
              เช็คอินเข้างาน
            </button>

            {geoState === 'asking' ? (
              <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-1.5">
                <LoaderCircle size={14} className="animate-spin" /> กำลังขอตำแหน่งที่ตั้ง…
              </p>
            ) : null}

            {ready ? (
              <p className="text-xs text-[var(--color-ink-muted)] flex items-center gap-1.5">
                <MapPin size={13} />
                ได้ตำแหน่งแล้ว (คลาดเคลื่อน ~{Math.round(position.accuracy).toLocaleString('th-TH')} ม.)
              </p>
            ) : null}
          </>
        )}

        {!canCheckIn ? (
          <p className="text-sm text-[var(--color-warn)] max-w-md">{blockedReason}</p>
        ) : null}

        {showProblem && !record ? (
          <div className="w-full max-w-md rounded-xl border border-[var(--color-danger)]/30 bg-[var(--color-danger-soft)] p-4 text-start">
            <p className="flex items-start gap-2 text-sm font-medium text-[var(--color-danger)]">
              <TriangleAlert size={17} className="shrink-0 mt-0.5" />
              {geoMessage}
            </p>
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={askLocation}>
              <RefreshCw size={14} /> ตรวจสอบสิทธิ์อีกครั้ง
            </button>
            {geoState === 'denied' ? (
              <p className="mt-2 text-xs text-[var(--color-ink-soft)] leading-relaxed">
                ถ้ากดปฏิเสธไปแล้ว ปุ่มนี้อาจไม่ขึ้นหน้าต่างขออนุญาตอีก — เปิดสิทธิ์ตำแหน่งที่ตั้ง
                ของเว็บนี้จากไอคอนรูปกุญแจ 🔒 ข้างแถบที่อยู่ แล้วกดตรวจสอบอีกครั้ง
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** พิกัดสด ณ ตอนที่กด — ใช้ตอนลงเวลาออก */
function currentPosition() {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
    );
  });
}

function timeText(date) {
  return date.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** "เมื่อวาน (อังคาร 8 ต.ค.)" — ใช้บอกว่ากะที่ค้างเป็นของวันไหน */
function dateShort(workDate) {
  const d = new Date(`${String(workDate).slice(0, 10)}T00:00:00+07:00`);
  return `วัน${d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'short' })}`;
}

function dateText(date) {
  return date.toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
