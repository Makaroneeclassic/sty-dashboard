/**
 * ใบรับรอง + ตัวเซ็นคำสั่งพิมพ์ของ QZ Tray (พิมพ์สลิปตรงถึงเครื่อง — components/slipPrinter.js)
 *
 * QZ Tray ถาม "Allow" ทุกครั้งกับเว็บที่ไม่ได้เซ็น — เซ็นด้วยคีย์ของเรา แล้ววางใบรับรองเดียวกัน
 * เป็น override.crt ในโฟลเดอร์ QZ Tray ของเครื่องหน้าร้าน เครื่องนั้นจะเชื่อเราและไม่ถามอีก
 *
 * env (base64 ของไฟล์ PEM ทั้งไฟล์ — บรรทัดเดียว ใส่ใน Dokploy ได้ง่าย):
 *   QZ_CERT_B64  ใบรับรอง (เปิดเผยได้)
 *   QZ_KEY_B64   คีย์ส่วนตัว (ลับ — อยู่บนเซิร์ฟเวอร์เท่านั้น)
 * ไม่ตั้ง → GET ตอบ 404 หน้าเว็บใช้แบบไม่เซ็น (ยังพิมพ์ได้ แต่ QZ Tray จะถามทุกครั้ง)
 */

import crypto from 'node:crypto';
import { authorize } from '@/lib/session';

const pem = (name) => {
  const v = process.env[name];
  return v ? Buffer.from(v, 'base64').toString('utf8') : null;
};

export async function GET(request) {
  const { response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const cert = pem('QZ_CERT_B64');
  if (!cert || !pem('QZ_KEY_B64')) return new Response('not configured', { status: 404 });
  return new Response(cert, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(request) {
  const { response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const key = pem('QZ_KEY_B64');
  if (!key) return new Response('not configured', { status: 404 });
  const body = await request.json().catch(() => null);
  const toSign = typeof body?.request === 'string' ? body.request : null;
  if (!toSign || toSign.length > 100_000) return new Response('bad request', { status: 400 });
  const signer = crypto.createSign('SHA512');
  signer.update(toSign);
  return new Response(signer.sign(key, 'base64'), { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}
