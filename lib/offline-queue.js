'use client';

/**
 * คิวงานที่รอส่งเมื่อกลับมามีเน็ต — สำหรับคนขับและทีมหน้างาน
 *
 * ปัญหาจริง: คนขับต้องถ่ายเลขไมล์และสภาพรถตอนรับ–ส่งงาน หลายจุด (ลานจอดใต้ดิน
 * ต่างจังหวัด) สัญญาณไม่พอให้อัปโหลดสำเร็จ ถ้าปล่อยให้ล้มไปเฉย ๆ งานจะค้างไม่ปิด
 * แล้วต้นทุน–กำไรของทริปนั้นก็หายไปด้วย
 *
 * เก็บไฟล์ลง IndexedDB (ไม่ใช่ localStorage ซึ่งเก็บ Blob ไม่ได้และจำกัดที่ ~5MB)
 * แล้วส่งใหม่เมื่อเบราว์เซอร์แจ้งว่ากลับมาออนไลน์ หรือเมื่อเปิดหน้าอีกครั้ง
 *
 * ตั้งใจ **ไม่ใช้ Background Sync API** — Safari บน iOS ยังไม่รองรับ ซึ่งเป็น
 * เครื่องที่คนขับใช้กันมาก การรอ event ที่ไม่มีวันมาแย่กว่าการลองส่งใหม่ตอนเปิดแอป
 */

const DB_NAME = 'office-offline';
const STORE = 'uploads';
const VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('เบราว์เซอร์นี้ไม่รองรับการเก็บงานไว้ส่งทีหลัง'));
      return;
    }
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(db, mode, run) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const store = transaction.objectStore(STORE);
    const result = run(store);
    transaction.oncomplete = () => resolve(result?.result ?? result);
    transaction.onerror = () => reject(transaction.error);
  });
}

/**
 * เก็บงานอัปโหลดไว้ส่งทีหลัง
 *
 * `attach` (ถ้ามี) บอกว่าเมื่ออัปโหลดสำเร็จแล้วให้เอา key ไปผูกกับอะไรต่อ —
 * เช่น { url: '/api/van/trips/12', method: 'PATCH', field: 'startOdometerImg' }
 * ถ้าไม่ระบุ ระบบจะอัปโหลดไฟล์ขึ้นเก็บไว้เฉย ๆ (รูปไม่หาย แต่ต้องไปผูกเอง)
 *
 * @param {{purpose: string, file: Blob, label?: string,
 *          attach?: {url: string, method?: string, field: string}}} job
 */
export async function enqueueUpload({ purpose, file, label, attach = null }) {
  const db = await openDb();
  await tx(db, 'readwrite', (store) =>
    store.add({
      purpose,
      file,
      attach,
      label: label ?? file?.name ?? 'รูปภาพ',
      queuedAt: new Date().toISOString(),
      tries: 0,
    })
  );
  db.close();
  notifyChange();
}

/** จำนวนงานที่ยังค้างอยู่ */
export async function pendingCount() {
  try {
    const db = await openDb();
    const count = await tx(db, 'readonly', (store) => store.count());
    db.close();
    return count ?? 0;
  } catch {
    return 0;
  }
}

/** รายการงานที่ค้าง (ไว้แสดงให้ผู้ใช้เห็นว่ามีอะไรรออยู่บ้าง) */
export async function pendingJobs() {
  try {
    const db = await openDb();
    const items = await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return items.map(({ id, label, purpose, queuedAt, tries }) => ({ id, label, purpose, queuedAt, tries }));
  } catch {
    return [];
  }
}

/**
 * ลองส่งงานที่ค้างทั้งหมด
 *
 * งานที่ส่งสำเร็จถูกลบทิ้ง งานที่ล้มยังอยู่ในคิวและนับจำนวนครั้งที่ลองไว้ —
 * ไม่ลบทิ้งอัตโนมัติแม้ล้มหลายครั้ง เพราะรูปเลขไมล์ถ่ายใหม่ไม่ได้แล้ว
 *
 * @returns {Promise<{sent: number, failed: number, keys: string[]}>}
 */
export async function flushQueue() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { sent: 0, failed: 0, keys: [], offline: true };
  }

  let db;
  try {
    db = await openDb();
  } catch {
    return { sent: 0, failed: 0, keys: [] };
  }

  const items = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result ?? []);
    request.onerror = () => reject(request.error);
  });

  let sent = 0;
  let failed = 0;
  const keys = [];

  for (const item of items) {
    try {
      const form = new FormData();
      form.append('file', item.file, item.label);
      form.append('purpose', item.purpose);

      const res = await fetch('/api/uploads/photo', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();
      if (data.key) keys.push(data.key);

      // ผูก key กลับเข้ากับงานต้นทาง ถ้าตอนเข้าคิวบอกไว้ว่าจะผูกที่ไหน
      if (item.attach?.url && item.attach?.field && data.key) {
        const attachRes = await fetch(item.attach.url, {
          method: item.attach.method ?? 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...(item.attach.body ?? {}), [item.attach.field]: data.key }),
        });
        // ผูกไม่สำเร็จถือว่างานนี้ยังไม่จบ เก็บไว้ลองใหม่ — ไฟล์อัปโหลดซ้ำได้ ไม่เสียหาย
        if (!attachRes.ok) throw new Error(`attach HTTP ${attachRes.status}`);
      }

      await tx(db, 'readwrite', (store) => store.delete(item.id));
      sent += 1;
    } catch {
      failed += 1;
      await tx(db, 'readwrite', (store) => store.put({ ...item, tries: (item.tries ?? 0) + 1 }));
    }
  }

  db.close();
  if (sent > 0) notifyChange();
  return { sent, failed, keys };
}

/** ลบงานที่ค้างทั้งหมด — ใช้เมื่อผู้ใช้ตัดสินใจทิ้งเอง */
export async function clearQueue() {
  const db = await openDb();
  await tx(db, 'readwrite', (store) => store.clear());
  db.close();
  notifyChange();
}

/** บอกคอมโพเนนต์บนหน้าจอว่าคิวเปลี่ยน — ใช้ event ธรรมดา ไม่ต้องมี state กลาง */
function notifyChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('offline-queue-change'));
  }
}
