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

  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  frame.onload = () => {
    const win = frame.contentWindow;
    // รอฟอนต์ก่อนพิมพ์ — ไม่งั้นตัวหนังสือไทยอาจออกมาเป็นฟอนต์สำรอง
    const ready = win.document.fonts?.ready ?? Promise.resolve();
    ready.then(() => {
      win.focus();
      win.addEventListener('afterprint', cleanup, { once: true });
      win.print();
      cleanup();
    });
  };
  frame.srcdoc = `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:"Sarabun","Noto Sans Thai","Leelawadee UI",Tahoma,sans-serif}${css}</style>
</head><body>${body}</body></html>`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
