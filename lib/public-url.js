/**
 * URL ที่ผู้ใช้เห็นจริง สำหรับสร้างปลายทาง redirect
 *
 * บน production (Dokploy/Traefik) Next.js standalone ฟังที่ HOSTNAME=0.0.0.0
 * request.nextUrl และ request.url จึงเป็น https://0.0.0.0:3010/... ถ้าเอาไปทำ redirect
 * เบราว์เซอร์จะถูกส่งไปที่ 0.0.0.0 แทนโดเมนของร้าน
 *
 * ชี้ไปที่ APP_URL ตรง ๆ (ค่าเดียวกับที่ใช้ทำลิงก์ในบิล/อีเมล) ถ้าไม่ได้ตั้ง (เช่น dev)
 * ค่อยใช้ที่อยู่ของคำขอเหมือนเดิม
 */
export function publicUrl(request, pathAndQuery = '/') {
  const base = process.env.APP_URL || request.nextUrl.origin;
  return new URL(pathAndQuery, base);
}
