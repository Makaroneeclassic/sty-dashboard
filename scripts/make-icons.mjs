/**
 * สร้างไอคอนแอปสำหรับ PWA (public/icon-192.png และ icon-512.png)
 *   node scripts/make-icons.mjs
 *
 * เขียน PNG เองด้วย zlib ที่มากับ Node — ไม่ต้องลงไลบรารีรูปภาพเพิ่มเพียงเพื่อ
 * สร้างสี่เหลี่ยมมนสองรูป และไฟล์ที่ได้เล็กกว่าการ export จากเครื่องมือออกแบบมาก
 *
 * ดีไซน์: สี่เหลี่ยมมนสีประจำระบบ พร้อมแถบขาวสามแถบ (แทนรายการงานในระบบหลังบ้าน)
 * เรียบพอที่จะอ่านออกตอนย่อเป็นไอคอนบนหน้าจอโฮมของมือถือ
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = [30, 58, 138]; // #1e3a8a
const WHITE = [255, 255, 255];

/** ระยะจากจุด (x,y) ถึงสี่เหลี่ยมมน — ใช้ตัดมุมให้เนียน */
function insideRounded(x, y, size, radius) {
  const rx = Math.max(radius - x, x - (size - radius), 0);
  const ry = Math.max(radius - y, y - (size - radius), 0);
  return rx * rx + ry * ry <= radius * radius;
}

function drawIcon(size) {
  const radius = Math.round(size * 0.22);
  const rows = [];

  // แถบขาวสามแถบกลางไอคอน
  const barLeft = Math.round(size * 0.26);
  const barRight = size - barLeft;
  const barHeight = Math.round(size * 0.075);
  const gap = Math.round(size * 0.075);
  const firstTop = Math.round(size / 2 - (barHeight * 3 + gap * 2) / 2);
  const bars = [0, 1, 2].map((i) => firstTop + i * (barHeight + gap));

  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(size * 4 + 1); // +1 = filter byte ต้นแถว
    row[0] = 0;
    for (let x = 0; x < size; x += 1) {
      const offset = 1 + x * 4;
      const inside = insideRounded(x, y, size, radius);
      const onBar =
        x >= barLeft &&
        x < barRight &&
        bars.some((top) => y >= top && y < top + barHeight) &&
        // แถบล่างสั้นกว่า ให้ดูเป็นรายการที่ยังทำไม่เสร็จ
        !(y >= bars[2] && x > barLeft + Math.round((barRight - barLeft) * 0.55));

      const color = !inside ? null : onBar ? WHITE : BRAND;
      if (!color) {
        row[offset] = 0;
        row[offset + 1] = 0;
        row[offset + 2] = 0;
        row[offset + 3] = 0; // โปร่งใสนอกสี่เหลี่ยมมน
      } else {
        row[offset] = color[0];
        row[offset + 1] = color[1];
        row[offset + 2] = color[2];
        row[offset + 3] = 255;
      }
    }
    rows.push(row);
  }

  return Buffer.concat(rows);
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return crc ^ -1;
}

function pngOf(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(drawIcon(size), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(join(ROOT, 'public'), { recursive: true });
for (const size of [192, 512]) {
  const file = join(ROOT, 'public', `icon-${size}.png`);
  writeFileSync(file, pngOf(size));
  console.log(`สร้าง public/icon-${size}.png แล้ว`);
}
