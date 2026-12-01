/**
 * ที่อยู่บน Google Maps จากสิ่งที่ผู้ใช้พิมพ์
 *
 * ผู้ใช้พิมพ์ได้สองแบบและระบบต้องรับทั้งคู่:
 *   1. วางลิงก์ที่แชร์มาจากแอป (https://maps.app.goo.gl/…, https://www.google.com/maps/…)
 *   2. พิมพ์ชื่อสถานที่ ("สนามบินสุวรรณภูมิ ประตู 3") แล้วให้ระบบทำลิงก์ค้นหาให้
 *
 * ไม่เรียก Google API ใด ๆ — แค่ประกอบ URL ตามรูปแบบที่ Google รองรับ
 * (https://developers.google.com/maps/documentation/urls) จึงไม่ต้องมี API key
 * ไม่มีโควตา และไม่มีอะไรพังเมื่อไม่มีเน็ตฝั่งเซิร์ฟเวอร์
 *
 * ลิงก์ย่อ (maps.app.goo.gl) ถูกเก็บไว้ตามเดิมโดยไม่แกะ — การแกะต้องยิง HTTP ตาม
 * redirect ซึ่งช้าและพังได้ ส่วนตัวลิงก์เองเปิดได้อยู่แล้วในมือถือของคนขับ
 */

/** ลิงก์นี้เป็นลิงก์แผนที่หรือเปล่า */
export function isMapUrl(value) {
  const text = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return false;
  try {
    const host = new URL(text).hostname.toLowerCase();
    return (
      host.endsWith('google.com') ||
      host.endsWith('goo.gl') ||
      host.endsWith('google.co.th') ||
      host.endsWith('maps.app.goo.gl')
    );
  } catch {
    return false;
  }
}

/**
 * พิกัดจากลิงก์ ถ้าอ่านได้ — รองรับรูปแบบ @lat,lng และ ?q=lat,lng
 * @returns {{lat:number, lng:number}|null}
 */
export function coordsOf(value) {
  const text = String(value ?? '');
  const at = /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(text);
  const q = /[?&]q=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(text);
  const match = at ?? q;
  if (!match) return null;

  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/**
 * ทำให้ค่าที่ผู้ใช้กรอกกลายเป็นลิงก์ที่กดแล้วเปิดแผนที่ได้
 *
 * @param {string} value ลิงก์หรือชื่อสถานที่
 * @returns {{label: string, url: string|null, kind: 'link'|'search'|'empty'}}
 */
export function resolvePlace(value) {
  const text = String(value ?? '').trim();
  if (!text) return { label: '', url: null, kind: 'empty' };

  if (isMapUrl(text)) return { label: text, url: text, kind: 'link' };

  return {
    label: text,
    // api=1 เป็นรูปแบบที่ Google รับรอง เปิดได้ทั้งเว็บและแอปบนมือถือ
    url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`,
    kind: 'search',
  };
}

/** ลิงก์เส้นทางจากต้นทางไปปลายทาง — คนขับกดครั้งเดียวแล้วนำทางได้เลย */
export function directionsUrl(from, to) {
  const origin = String(from ?? '').trim();
  const destination = String(to ?? '').trim();
  if (!destination) return null;

  const params = new URLSearchParams({ api: '1', destination });
  if (origin) params.set('origin', origin);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
