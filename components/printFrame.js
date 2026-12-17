'use client';

/**
 * พิมพ์ HTML ผ่าน iframe ที่ซ่อนไว้ — ใช้กับสลิป 80 มม. และฉลากบาร์โค้ด
 *
 * ไม่พิมพ์จากหน้าหลักเพราะ globals.css ตั้ง @page เป็น A4 ไว้ และหน้าหลักมีเมนู/แถบด้านข้าง
 * iframe มีเอกสารของตัวเองที่กำหนด @page ตามขนาดกระดาษจริง (กว้าง 80 มม. หรือขนาดสติ๊กเกอร์)
 * เครื่องพิมพ์ใช้ไดรเวอร์ที่ติดตั้งในเครื่องหน้าร้าน — ใช้ได้ทุกระบบปฏิบัติการที่เปิดเว็บได้
 */
export function printHtml({ title = 'print', css = '', body = '' }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);

  /**
   * ลบ iframe หลังพิมพ์เสร็จจริงเท่านั้น
   *
   * เดิมลบหลัง print() 1 วินาที — บางเบราว์เซอร์/ไดรเวอร์ print() คืนค่าทันทีแล้วค่อยส่งงานทีหลัง
   * เอกสารถูกลบก่อนส่งถึงเครื่องพิมพ์ เครื่องสลิปได้งานเปล่า (กระดาษดีดออกนิดเดียวแล้วหยุด)
   * ตอนนี้รอ afterprint และเผื่อไว้ 2 นาทีสำหรับเบราว์เซอร์ที่ไม่ส่ง afterprint
   */
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    setTimeout(() => frame.remove(), 3000);
  };
  frame.onload = () => {
    const win = frame.contentWindow;
    // รอฟอนต์ + ให้เบราว์เซอร์วาดหน้าเสร็จก่อนสั่งพิมพ์ — สั่งเร็วเกินบางเครื่องได้หน้าว่าง
    const ready = win.document.fonts?.ready ?? Promise.resolve();
    ready
      .then(() => new Promise((r) => setTimeout(r, 250)))
      .then(() => {
        win.focus();
        win.addEventListener('afterprint', cleanup, { once: true });
        win.print();
        setTimeout(cleanup, 120_000);
      });
  };
  frame.srcdoc = `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:"Sarabun","Noto Sans Thai","Leelawadee UI",Tahoma,sans-serif}${css}</style>
</head><body>${body}</body></html>`;
}

/**
 * พิมพ์หน้าในระบบ (เช่น เอกสาร A4 /sales/:id/print) ผ่าน iframe ซ่อน — ไม่เปิดแท็บใหม่
 * ใช้ได้แม้สั่งหลังรอ API (เปิดแท็บใหม่หลัง await จะโดนบล็อกป๊อปอัป)
 */
export function printUrl(url) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  // ต้องมีขนาดจริง ไม่งั้นบางเบราว์เซอร์จัดหน้าเอกสาร A4 ผิด — ซ่อนไว้นอกจอแทน
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '1024px', height: '1400px', border: '0' });
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    setTimeout(() => frame.remove(), 3000);
  };
  frame.onload = () => {
    const win = frame.contentWindow;
    const ready = win.document.fonts?.ready ?? Promise.resolve();
    ready
      .then(() => new Promise((r) => setTimeout(r, 600)))
      .then(() => {
        win.focus();
        win.addEventListener('afterprint', cleanup, { once: true });
        win.print();
        setTimeout(cleanup, 120_000);
      });
  };
  frame.src = url;
  document.body.appendChild(frame);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
