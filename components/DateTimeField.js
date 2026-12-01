'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';

/**
 * ช่องกรอกวันเวลาแบบ วว/ดด/ปปปป — คุมรูปแบบเองแทนที่จะพึ่ง input ของเบราว์เซอร์
 *
 * `<input type="datetime-local">` แสดงรูปแบบวันที่ตาม **ภาษาของเบราว์เซอร์** ไม่ใช่
 * ตามภาษาของหน้าเว็บ และไม่มีแอตทริบิวต์ไหนสั่งได้ — เครื่องที่ตั้ง Chrome เป็น
 * อังกฤษจะเห็น mm/dd/yyyy เสมอ ซึ่งอันตรายกับวันที่อย่าง 03/09 ที่อ่านได้สองแบบ
 *
 * ที่นี่จึงใช้ช่องข้อความที่เราคุมรูปแบบเอง (ใส่ / ให้อัตโนมัติขณะพิมพ์) คู่กับช่องเวลา
 * แล้วยังเก็บปุ่มปฏิทินของเบราว์เซอร์ไว้ให้กดเลือกได้ — ได้ทั้งรูปแบบที่แน่นอน
 * และความสะดวกของตัวเลือกวันที่
 *
 * ใต้ช่องแสดงวันที่ที่ระบบตีความได้เป็นภาษาไทย (พ.ศ.) เพื่อให้ยืนยันด้วยตาอีกชั้น
 * ก่อนกดบันทึกว่าไม่ได้พิมพ์สลับวันกับเดือน
 *
 * @param {string} value  'YYYY-MM-DDTHH:mm' (รูปแบบเดียวกับ datetime-local เดิม)
 */
export default function DateTimeField({ id, label, value, onChange, required, hint }) {
  const [text, setText] = useState(() => toThaiDigits(value));
  const [time, setTime] = useState(() => (value ? value.slice(11, 16) : ''));
  const pickerRef = useRef(null);

  // ค่าจากภายนอกเปลี่ยน (เช่นเลือกลูกค้าแล้วเติมให้) ต้องสะท้อนในช่อง
  useEffect(() => {
    setText(toThaiDigits(value));
    setTime(value ? value.slice(11, 16) : '');
  }, [value]);

  /** ส่งค่ากลับเป็น ISO เมื่ออ่านวันได้ครบ — ไม่ครบก็ส่งค่าว่างไป */
  const emit = (dateText, timeText) => {
    const iso = toIso(dateText);
    onChange(iso ? `${iso}T${timeText || '00:00'}` : '');
  };

  const parsed = toIso(text);

  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            id={id}
            className="input pe-9"
            inputMode="numeric"
            placeholder="วว/ดด/ปปปป"
            value={text}
            onChange={(e) => {
              const next = mask(e.target.value);
              setText(next);
              emit(next, time);
            }}
            required={required}
          />

          {/* ปุ่มปฏิทินของเบราว์เซอร์ — ซ่อน input ไว้ข้างหลังไอคอน */}
          <button
            type="button"
            className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
            onClick={() => pickerRef.current?.showPicker?.()}
            aria-label={`เลือก${label}จากปฏิทิน`}
          >
            <CalendarDays size={15} />
          </button>
          <input
            ref={pickerRef}
            type="date"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            value={parsed ?? ''}
            onChange={(e) => {
              const next = fromIso(e.target.value);
              setText(next);
              emit(next, time);
            }}
          />
        </div>

        <input
          type="time"
          className="input w-28 tnum"
          value={time}
          onChange={(e) => {
            setTime(e.target.value);
            emit(text, e.target.value);
          }}
          aria-label={`เวลา — ${label}`}
        />
      </div>

      {parsed ? (
        <p className="hint">{thaiLabel(parsed)}{time ? ` เวลา ${time} น.` : ''}</p>
      ) : (
        <p className="hint">{hint ?? 'พิมพ์เป็นตัวเลข เช่น 01/09/2026 — ระบบใส่ / ให้เอง'}</p>
      )}
    </div>
  );
}

/** ใส่ / คั่นให้ขณะพิมพ์ และตัดตัวที่ไม่ใช่ตัวเลขทิ้ง */
function mask(input) {
  const digits = String(input).replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * 'วว/ดด/ปปปป' → 'YYYY-MM-DD' (คืน null ถ้ายังไม่ครบหรือไม่มีจริงในปฏิทิน)
 *
 * รับปี พ.ศ. ด้วย — คนไทยพิมพ์ 2569 ติดมือ ถ้าไม่รับจะกลายเป็นปีที่ 2569 ตาม ค.ศ.
 * ซึ่งห่างจากที่ตั้งใจ 543 ปีโดยไม่มีใครทันสังเกต
 */
function toIso(text) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(text ?? '').trim());
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year > 2400) year -= 543;

  const date = new Date(Date.UTC(year, month - 1, day));
  // เทียบกลับเพื่อกันวันที่ไม่มีจริง เช่น 31/02
  if (date.getUTCDate() !== day || date.getUTCMonth() !== month - 1) return null;

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' → 'วว/ดด/ปปปป' */
function fromIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function toThaiDigits(value) {
  return value ? fromIso(value.slice(0, 10)) : '';
}

/** '2026-09-01' → 'อังคาร 1 กันยายน 2569' */
function thaiLabel(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
