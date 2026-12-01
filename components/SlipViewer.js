'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Maximize2,
  Minimize2,
  X,
  ZoomIn,
} from 'lucide-react';

/**
 * ดูสลิปโอนเงินแบบกล่องซ้อน
 *
 * เดิมลิงก์สลิปเปิดแท็บใหม่ ซึ่งทำให้หลุดออกจากหน้าเอกสารไปเลย — คนตรวจเงินต้องดู
 * สลิปเทียบกับยอดในไทม์ไลน์พร้อมกัน การเด้งออกไปอีกแท็บทำให้ต้องสลับไปมาทุกครั้ง
 * ที่ตรวจทีละงวด ตรงนี้จึงแสดงในกล่องซ้อนบนหน้าเดิม แล้วปิดกลับมาที่เดิมได้ทันที
 *
 * ไฟล์มีทั้งรูปถ่ายและ PDF — PDF แสดงด้วย <object> เพราะ <img> แสดงไม่ได้
 * และ <iframe> จะถูกเบราว์เซอร์บางตั้งค่าสั่งดาวน์โหลดแทนการแสดง (ดูตรงที่เรนเดอร์)
 * ส่วนปุ่มบันทึกและปุ่มเต็มจอใช้ได้กับทั้งสองแบบ
 *
 * ใช้ร่วมกันระหว่างสลิปโอนเงินกับใบเสร็จที่แนบใบเบิกจ่าย — เป็นงานเดียวกันคือ
 * "ดูไฟล์แนบโดยไม่หลุดออกจากหน้าที่กำลังตรวจอยู่" ป้ายกำกับเปลี่ยนได้ที่ prop `label`
 *
 * รับได้ทั้งไฟล์เดียว (href/name/mimeType) และหลายไฟล์ (files[]) — บิลหนึ่งใบมัก
 * มีหลายหน้า การต้องปิดกล่องแล้วกดเปิดทีละหน้าทำให้เทียบหน้าต่อหน้าไม่ได้เลย
 *
 * @param {string} [label] คำเรียกไฟล์ ใช้เป็นชื่อสำรองและป้ายให้โปรแกรมอ่านหน้าจอ
 * @param {Array<{url:string, fileName?:string, mimeType?:string}>} [files] ไฟล์หลายหน้า
 * @param {number} [startIndex] เปิดที่หน้าไหนก่อน
 * @param {import('react').ReactNode} [actions] แถบเครื่องมือของผู้เรียก วางเหนือปุ่มปิด
 *   — ใช้กับงานที่ต้อง "ดูไฟล์แล้วตัดสินใจทันที" เช่นตรวจบิลผ่าน/ไม่ผ่าน การให้ไป
 *   กดปุ่มนอกกล่องแปลว่าต้องปิดรูปทิ้งก่อนถึงจะตัดสินใจได้ ซึ่งกลับหัวกลับหางกับงาน
 */
export default function SlipViewer({
  href,
  name,
  mimeType,
  files,
  startIndex = 0,
  onClose,
  actions = null,
  label = 'สลิปการโอนเงิน',
}) {
  const panelRef = useRef(null);
  const [zoom, setZoom] = useState(false);
  const [full, setFull] = useState(false);

  /**
   * รวมสองรูปแบบการเรียกให้เหลือรายการเดียว
   *
   * ผู้เรียกเดิมส่ง href มาไฟล์เดียว ส่วนผู้เรียกใหม่ส่ง files[] มาทั้งชุด —
   * แปลงให้เป็นรายการเสมอ โค้ดข้างล่างจึงมีทางเดียวที่ต้องดูแล
   */
  const list =
    Array.isArray(files) && files.length > 0
      ? files
      : [{ url: href, fileName: name, mimeType }];

  const [index, setIndex] = useState(() => Math.min(Math.max(startIndex, 0), list.length - 1));
  const current = list[index] ?? list[0];
  const many = list.length > 1;

  // เปลี่ยนหน้าแล้วต้องคืนซูมเป็นปกติ — ไม่งั้นหน้าถัดไปเปิดมาค้างอยู่ที่มุมบนซ้าย
  const go = useCallback(
    (step) => {
      setZoom(false);
      setIndex((i) => (i + step + list.length) % list.length);
    },
    [list.length]
  );
  /**
   * เป็น PDF ไหม — ดูสามทางเพราะไม่มีทางไหนเชื่อได้ทุกกรณี
   *
   * mimeType แม่นที่สุดแต่ไฟล์เก่าที่ย้ายมาจากคอลัมน์เดิมไม่ได้บันทึกไว้ ส่วนชื่อไฟล์
   * ที่ผู้ใช้ตั้งเองอาจไม่มีนามสกุล — ตัว key ใน href มีนามสกุลจริงเสมอเพราะระบบ
   * ตั้งให้ตอนอัปโหลด จึงใช้เป็นตัวสำรองสุดท้าย
   */
  const isPdf =
    current?.mimeType === 'application/pdf' ||
    /\.pdf($|\?)/i.test(`${current?.fileName ?? ''} ${current?.url ?? ''}`);

  /**
   * ขยายเต็มจอด้วย Fullscreen API ของเบราว์เซอร์ ไม่ใช่แค่ขยายกล่องให้เต็ม viewport
   *
   * ใบเสร็จที่ถ่ายจากมือถือมักตัวหนังสือเล็ก การได้พื้นที่คืนจากแถบที่อยู่และแถบเครื่องมือ
   * ของเบราว์เซอร์ช่วยได้จริงตอนอ่านเลขที่ใบกำกับภาษี
   *
   * บาง iPhone ไม่รองรับ requestFullscreen บน element — ถ้าเรียกไม่ได้ให้ถอยไปขยาย
   * กล่องเต็ม viewport แทน ดีกว่าปุ่มที่กดแล้วไม่มีอะไรเกิดขึ้น
   */
  const toggleFullscreen = useCallback(async () => {
    const el = panelRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        setFull((v) => !v);
      }
    } catch {
      setFull((v) => !v);
    }
  }, []);

  // ให้ปุ่มสลับไอคอนตรงกับสถานะจริง — ผู้ใช้กด Esc ออกจากเต็มจอได้เองโดยไม่ผ่านปุ่ม
  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Esc ปิดกล่อง · ลูกศรซ้าย-ขวาเปลี่ยนหน้า — คนที่ตรวจบิลทีละหน้าจะกดรัว ๆ
  // ไม่ต้องเลื่อนเมาส์ไปหาปุ่มทุกครั้ง
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (many && e.key === 'ArrowRight') go(1);
      if (many && e.key === 'ArrowLeft') go(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, many, go]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div
        ref={panelRef}
        className={`flex flex-col bg-[var(--color-surface)] shadow-xl overflow-hidden ${
          full
            ? 'w-full h-full max-w-none max-h-none rounded-none'
            : 'w-full max-w-2xl max-h-[92dvh] rounded-2xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--color-line)]">
          <FileText size={16} className="text-[var(--color-ink-muted)] shrink-0" />
          <p className="min-w-0 flex-1 text-sm font-semibold truncate">
            {current?.fileName || label}
            {many ? (
              <span className="ms-1.5 font-normal text-[var(--color-ink-muted)] tnum">
                ({index + 1}/{list.length})
              </span>
            ) : null}
          </p>
          <button
            className="btn btn-ghost btn-sm px-2"
            onClick={toggleFullscreen}
            aria-label={full ? 'ออกจากเต็มจอ' : 'ขยายเต็มจอ'}
            title={full ? 'ออกจากเต็มจอ' : 'ขยายเต็มจอ'}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            className="btn btn-ghost btn-sm px-2"
            onClick={onClose}
            aria-label="ปิด"
          >
            <X size={16} />
          </button>
        </div>

        <div className="relative flex-1 overflow-auto bg-[var(--color-surface-muted)] p-3 grid place-items-center">
          {/* ปุ่มเปลี่ยนหน้าซ้อนอยู่บนตัวไฟล์ — วางไว้ริมสองข้างเพื่อให้กดด้วยนิ้วโป้ง
              ได้ทั้งสองมือตอนถือมือถือ ซึ่งเป็นท่าที่คนอนุมัติบิลใช้จริง */}
          {many ? (
            <>
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="หน้าก่อนหน้า"
                className="absolute start-2 top-1/2 -translate-y-1/2 z-10 grid place-items-center w-10 h-10 rounded-full bg-slate-900/50 text-white hover:bg-slate-900/70"
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                onClick={() => go(1)}
                aria-label="หน้าถัดไป"
                className="absolute end-2 top-1/2 -translate-y-1/2 z-10 grid place-items-center w-10 h-10 rounded-full bg-slate-900/50 text-white hover:bg-slate-900/70"
              >
                <ChevronRight size={20} />
              </button>
            </>
          ) : null}

          {isPdf ? (
            /**
             * PDF แสดงด้วย <object> ไม่ใช่ <iframe>
             *
             * เบราว์เซอร์ที่ตั้งค่า "ดาวน์โหลด PDF แทนการเปิดดู" (ค่าที่เปิดได้ใน Chrome
             * และเป็นค่าเริ่มต้นของ in-app browser หลายตัว) จะสั่งดาวน์โหลดทันทีเมื่อ
             * เจอ PDF ใน <iframe> — ผู้ใช้กดเปิดดูแล้วไฟล์เด้งลงเครื่องแทนที่จะเห็นบนจอ
             *
             * <object> ไม่ทำแบบนั้น ถ้าแสดงในหน้าไม่ได้มันจะตกมาที่เนื้อหาสำรองข้างใน
             * ซึ่งเราบอกทางออกให้ชัดเจนแทนที่จะเงียบหาย
             */
            <object
              key={current?.url}
              data={current?.url}
              type="application/pdf"
              aria-label={current?.fileName || label}
              className={`w-full rounded-lg bg-white ${full ? 'h-full' : 'h-[70dvh]'}`}
            >
              <div className="grid h-full place-items-center p-6 text-center">
                <div className="space-y-3">
                  <FileText size={32} className="mx-auto text-[var(--color-ink-muted)]" />
                  <p className="text-sm">
                    เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      (มักเกิดจากการตั้งค่าให้ดาวน์โหลด PDF แทนการเปิดดู)
                    </span>
                  </p>
                  <a
                    className="btn btn-primary btn-sm"
                    href={current?.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={14} /> เปิดในแท็บใหม่
                  </a>
                </div>
              </div>
            </object>
          ) : (
            /* กดที่รูปเพื่อดูขนาดเต็ม — สลิปจากมือถือมักตัวหนังสือเล็กจนอ่านเลขที่อ้างอิงไม่ออก */
            <img
              src={current?.url}
              alt={current?.fileName || label}
              className={
                zoom
                  ? 'max-w-none cursor-zoom-out rounded-lg'
                  : `max-w-full cursor-zoom-in rounded-lg object-contain ${full ? 'max-h-full' : 'max-h-[70dvh]'}`
              }
              onClick={() => setZoom((v) => !v)}
            />
          )}
        </div>

        {actions ? (
          <div className="px-4 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface-muted)]">
            {actions}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
          {many ? (
            <span className="me-auto inline-flex items-center gap-1">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(-1)}>
                <ChevronLeft size={14} /> ก่อนหน้า
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(1)}>
                ถัดไป <ChevronRight size={14} />
              </button>
            </span>
          ) : !isPdf ? (
            <span className="me-auto text-xs text-[var(--color-ink-muted)] hidden sm:inline-flex items-center gap-1">
              <ZoomIn size={13} /> กดที่รูปเพื่อขยาย
            </span>
          ) : null}
          <button className="btn btn-ghost btn-sm" onClick={toggleFullscreen}>
            {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {full ? 'ออกจากเต็มจอ' : 'เต็มจอ'}
          </button>
          {/* ทางออกที่ใช้ได้เสมอเมื่อแสดงในหน้าไม่ขึ้น ไม่ว่าเบราว์เซอร์จะตั้งค่าอย่างไร */}
          {isPdf ? (
            <a className="btn btn-ghost btn-sm" href={current?.url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> เปิดแท็บใหม่
            </a>
          ) : null}
          <a className="btn btn-ghost btn-sm" href={current?.url} download={current?.fileName || undefined}>
            <Download size={14} /> ดาวน์โหลด
          </a>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
