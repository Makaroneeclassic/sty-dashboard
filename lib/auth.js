/**
 * Password hashing, JWT signing/verification, cookie shape.
 *
 * Access tokens are short-lived (15 min) and carry the session claims the UI
 * needs — role, companyId, employeeId, isVideoTeam — so the common case needs
 * no database round-trip. Refresh tokens are opaque random strings; only their
 * SHA-256 hash is stored, and each use rotates the token within a `familyId`
 * so a replayed token can be detected and the whole family revoked (§9).
 *
 * `jose` is used rather than jsonwebtoken because proxy.js runs before render
 * in an isolated runtime, where Node crypto/bcrypt are unavailable.
 */

import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'crypto';

const BCRYPT_COST = 10;

export const AUTH_COOKIE = 'office_session';
export const REFRESH_COOKIE = 'office_refresh';
/** ธงอายุสั้นที่ /api/auth/refresh (GET) ตั้งไว้ — proxy เห็นแล้วไม่ส่งไปต่ออายุซ้ำ (กันวนลูป) */
export const REFRESH_ATTEMPT_COOKIE = 'office_refresh_try';

// ---------- Passwords --------------------------------------------------------

export async function hashPassword(plain) {
  if (typeof plain !== 'string' || plain.length < 8) {
    throw new Error('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
  }
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/**
 * Rejects the passwords that actually get chosen in an office: too short, all
 * digits, or a well-known string. Returns an array of Thai messages (empty = ok).
 */
export function validatePasswordStrength(plain) {
  const errors = [];
  if (!plain || plain.length < 8) errors.push('ต้องมีอย่างน้อย 8 ตัวอักษร');
  if (!/[a-zA-Z]/.test(plain ?? '')) errors.push('ต้องมีตัวอักษรภาษาอังกฤษอย่างน้อย 1 ตัว');
  if (!/[0-9]/.test(plain ?? '')) errors.push('ต้องมีตัวเลขอย่างน้อย 1 ตัว');
  const weak = ['password', '12345678', 'qwerty123', 'admin123', 'office123'];
  if (weak.includes(String(plain ?? '').toLowerCase())) errors.push('รหัสผ่านนี้คาดเดาง่ายเกินไป');
  return errors;
}

// ---------- JWT --------------------------------------------------------------

function secretKey(name = 'JWT_SECRET') {
  const secret = process.env[name];
  if (!secret || secret.length < 32) {
    throw new Error(`${name} missing or shorter than 32 characters`);
  }
  return new TextEncoder().encode(secret);
}

/**
 * @param {{sub: string, email: string, name: string, role: string,
 *          companyId: string, employeeId?: string|null, isVideoTeam?: boolean}} claims
 */
export async function signAccessToken(claims) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(process.env.ACCESS_TOKEN_TTL || '15m')
    .sign(secretKey());
}

export async function verifyAccessToken(token) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'] });
    return payload;
  } catch {
    return null;
  }
}

// ---------- Opaque tokens (refresh / invitation) ------------------------------

/** URL-safe random token. Only its hash is ever persisted. */
export function generateOpaqueToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

// ---------- Cookies ----------------------------------------------------------

const isProd = () => process.env.NODE_ENV === 'production';

/**
 * อยู่ในระบบได้นานแค่ไหนหลังล็อกอินหนึ่งครั้ง (วัน)
 *
 * ตัวที่กำหนดจริงคือ refresh token — access token หมดอายุทุก 15 นาทีแล้วถูกต่อให้เอง
 * เบื้องหลัง ตราบใดที่ refresh ยังไม่หมดอายุ ผู้ใช้จึงไม่ต้องล็อกอินใหม่ตลอดช่วงนี้
 *
 * 30 วันเพราะคนใช้งานหลักเป็นพนักงานที่เปิดจากมือถือเครื่องเดิมทุกวัน การถูกเด้ง
 * ออกทุกสัปดาห์ทำให้ต้องพิมพ์รหัสใหม่บ่อยจนคนเริ่มตั้งรหัสง่าย ๆ หรือจดไว้
 *
 * ตายตัว 30 วันตามที่เจ้าของระบบกำหนด (ล็อกอินค้างได้ 1 เดือน) — เดิมอ่านจาก
 * REFRESH_TOKEN_TTL_DAYS ซึ่งบนเซิร์ฟเวอร์ตั้งไว้ 7 วัน ทำให้หลุดเร็วกว่าที่ตั้งใจ
 * นับจากการใช้งานครั้งล่าสุด: ทุกครั้งที่ต่ออายุ ระบบออก token ใหม่อายุ 30 วัน
 */
export const SESSION_TTL_DAYS = 30;

export function accessCookieOptions() {
  return {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax', // 'lax' so a link from the LINE Flex button lands logged in
    path: '/',
    /**
     * คุกกี้ต้องอยู่ได้นานเท่ากับช่วงที่ยังต่ออายุได้
     *
     * ตัว JWT ข้างในหมดอายุ 15 นาทีอยู่แล้ว คุกกี้ที่หมดก่อน refresh จะทำให้เบราว์เซอร์
     * ทิ้งคุกกี้ทั้งที่ยังต่ออายุได้ แล้วผู้ใช้ถูกเด้งออกก่อนกำหนดโดยไม่มีเหตุผล
     */
    maxAge: 60 * 60 * 24 * SESSION_TTL_DAYS,
  };
}

export function refreshCookieOptions() {
  const days = SESSION_TTL_DAYS;
  return {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 60 * 60 * 24 * days,
  };
}

export function clearedCookieOptions(path = '/') {
  return { httpOnly: true, secure: isProd(), sameSite: 'lax', path, maxAge: 0 };
}
