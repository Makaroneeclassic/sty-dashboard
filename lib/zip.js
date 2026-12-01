/**
 * เขียนไฟล์ ZIP แบบสตรีม — ใช้กับการดาวน์โหลดเอกสารทั้งชุดของห้องผู้ตรวจบัญชี
 *
 * ไม่บีบอัด (method 0 · store) เพราะไฟล์แนบเกือบทั้งหมดเป็น JPG/PDF ที่บีบมาแล้ว
 * บีบซ้ำได้ไม่กี่เปอร์เซ็นต์แต่กิน CPU ของเซิร์ฟเวอร์ทั้งก้อน ส่วน CSV ทะเบียนเล็กมาก
 *
 * ทำเองแทนการเพิ่มไลบรารี — รูปแบบ store ไม่กี่สิบบรรทัด และ zlib.crc32 มีใน Node อยู่แล้ว
 * ชื่อไฟล์ภาษาไทยต้องตั้งบิต 11 (UTF-8) ไม่งั้นวินโดวส์แสดงเป็นตัวอักษรเพี้ยน
 *
 * จำกัดที่ 4 GB / 65,535 ไฟล์ (ไม่ทำ ZIP64) — ผู้เรียกต้องคุมขนาดเอง
 */

import { crc32 } from 'node:zlib';

const UTF8_FLAG = 0x0800;

/** วันที่/เวลาแบบ MS-DOS ที่ ZIP ใช้ */
function dosTime(date) {
  const d = new Date(date.getTime() + 7 * 3600_000); // แสดงเป็นเวลาไทยในโปรแกรมแตกไฟล์
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  const day = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return { time, day };
}

export function createZipWriter() {
  const entries = [];
  let offset = 0;

  /** คืน Uint8Array ของ local header + ข้อมูล — ส่งต่อเข้าสตรีมได้ทันที */
  function file(path, data, date = new Date()) {
    const name = Buffer.from(path, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const crc = crc32(body) >>> 0;
    const { time, day } = dosTime(date);

    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(UTF8_FLAG, 6);
    head.writeUInt16LE(0, 8); // store
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(day, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(body.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);

    entries.push({ name, crc, size: body.length, time, day, offset });
    offset += head.length + name.length + body.length;
    return Buffer.concat([head, name, body]);
  }

  /** central directory + end record — เรียกครั้งเดียวตอนจบ */
  function finish() {
    const parts = [];
    let size = 0;
    for (const e of entries) {
      const rec = Buffer.alloc(46);
      rec.writeUInt32LE(0x02014b50, 0);
      rec.writeUInt16LE(20, 4); // version made by
      rec.writeUInt16LE(20, 6);
      rec.writeUInt16LE(UTF8_FLAG, 8);
      rec.writeUInt16LE(0, 10);
      rec.writeUInt16LE(e.time, 12);
      rec.writeUInt16LE(e.day, 14);
      rec.writeUInt32LE(e.crc, 16);
      rec.writeUInt32LE(e.size, 20);
      rec.writeUInt32LE(e.size, 24);
      rec.writeUInt16LE(e.name.length, 28);
      rec.writeUInt32LE(e.offset, 42);
      parts.push(rec, e.name);
      size += rec.length + e.name.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(offset, 16);
    parts.push(end);
    return Buffer.concat(parts);
  }

  return { file, finish, get count() { return entries.length; }, get bytes() { return offset; } };
}
