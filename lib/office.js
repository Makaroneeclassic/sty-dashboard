/**
 * อ่านและสร้างไฟล์เอกสารสำนักงาน โดยไม่ต้องพึ่งไลบรารีภายนอก
 *
 * ทำเองเพราะสิ่งที่ต้องการมีแค่สองอย่าง และทั้งคู่ทำได้ด้วย zlib ที่มากับ Node:
 *
 *   อ่าน  — .docx/.xlsx คือไฟล์ ZIP ที่ข้างในเป็น XML แกะข้อความออกมาให้ AI อ่านได้
 *   เขียน — .docx ที่ Word และ Google Docs เปิดได้ ต้องการแค่ 3 ไฟล์ใน ZIP
 *
 * ที่ **ไม่** รองรับโดยตั้งใจ: .doc รุ่นเก่า (รูปแบบไบนารีของ Word 97 ที่ต้องถอด
 * OLE compound file) — แกะได้ไม่คุ้มความซับซ้อน และคนที่มีไฟล์ .doc กด "บันทึกเป็น"
 * ให้เป็น .docx หรือ PDF ได้ในสิบวินาที ระบบจึงบอกตรง ๆ ให้ทำแบบนั้นแทน
 */

import { inflateRawSync, deflateRawSync } from 'node:zlib';

// -----------------------------------------------------------------------------
// ZIP — อ่าน
// -----------------------------------------------------------------------------

/**
 * แกะไฟล์เดียวออกจาก ZIP โดยไล่จาก local file header
 *
 * ไม่ได้อ่าน central directory เพราะต้องการแค่ไฟล์ที่รู้ชื่ออยู่แล้ว (word/document.xml)
 * และไฟล์ที่ Word สร้างวางเรียงตามลำดับปกติเสมอ
 *
 * @returns {Buffer|null}
 */
function readZipEntry(buffer, wanted) {
  let offset = 0;

  while (offset + 30 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break; // ไม่ใช่ local file header แล้ว

    const method = buffer.readUInt16LE(offset + 8);
    const flags = buffer.readUInt16LE(offset + 6);
    let compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;

    // bit 3 = ขนาดจริงอยู่ใน data descriptor ท้ายข้อมูล ซึ่งต้องไล่หา signature เอา
    if (flags & 0x08 && compressedSize === 0) {
      const marker = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataStart);
      if (marker === -1) return null;
      compressedSize = marker - dataStart;
    }

    if (name === wanted) {
      const data = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) {
        try {
          return inflateRawSync(data);
        } catch {
          return null;
        }
      }
      return null;
    }

    offset = dataStart + compressedSize;
  }
  return null;
}

/** ชื่อไฟล์ทั้งหมดใน ZIP — ใช้หาแผ่นงานของ .xlsx */
function listZipEntries(buffer) {
  const names = [];
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const flags = buffer.readUInt16LE(offset + 6);
    let compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    if (flags & 0x08 && compressedSize === 0) {
      const marker = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataStart);
      if (marker === -1) break;
      compressedSize = marker - dataStart;
    }
    names.push(name);
    offset = dataStart + compressedSize;
  }
  return names;
}

// -----------------------------------------------------------------------------
// อ่านข้อความออกจากไฟล์เอกสาร
// -----------------------------------------------------------------------------

/** ชนิดไฟล์ที่แกะเป็นข้อความให้ AI อ่านได้ */
export const TEXT_DOC_MIMES = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/csv': 'text',
  'application/csv': 'text',
  'text/tab-separated-values': 'text',
  'application/json': 'text',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  // Word รุ่นเก่า — รับไว้เพื่อ "ตอบให้ชัดว่าทำไมไม่ได้" ไม่ใช่เพื่อแกะ
  'application/msword': 'doc-legacy',
};

/** จำนวนตัวอักษรสูงสุดที่ยัดเข้าไปในบทสนทนาต่อไฟล์ */
export const MAX_EXTRACTED_CHARS = 40_000;

/**
 * แกะข้อความออกจากไฟล์เอกสาร
 *
 * @param {{buffer: Buffer, mimeType: string, filename?: string}} input
 * @returns {{text: string, truncated: boolean}|{error: string}}
 */
export function extractText({ buffer, mimeType, filename }) {
  const kind = TEXT_DOC_MIMES[mimeType] ?? kindFromName(filename);

  if (kind === 'doc-legacy') {
    return {
      error: 'ไฟล์ .doc รุ่นเก่าอ่านไม่ได้ — เปิดใน Word แล้วกด “บันทึกเป็น” เป็น .docx หรือ PDF แล้วแนบใหม่',
    };
  }

  let text = '';
  try {
    if (kind === 'docx') text = docxToText(buffer);
    else if (kind === 'xlsx') text = xlsxToText(buffer);
    else if (kind === 'rtf') text = rtfToText(buffer.toString('utf8'));
    else if (kind === 'text') text = buffer.toString('utf8');
    else return { error: 'ยังไม่รองรับไฟล์ชนิดนี้' };
  } catch {
    return { error: 'อ่านเนื้อหาในไฟล์ไม่สำเร็จ — ไฟล์อาจเสียหรือถูกใส่รหัสผ่านไว้' };
  }

  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
  if (!cleaned) return { error: 'ไฟล์นี้ไม่มีข้อความให้อ่าน (อาจเป็นไฟล์สแกนเป็นรูป — ลองแนบเป็น PDF แทน)' };

  return {
    text: cleaned.slice(0, MAX_EXTRACTED_CHARS),
    truncated: cleaned.length > MAX_EXTRACTED_CHARS,
  };
}

function kindFromName(filename) {
  const ext = String(filename ?? '').split('.').pop()?.toLowerCase();
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'doc') return 'doc-legacy';
  if (ext === 'rtf') return 'rtf';
  if (['txt', 'md', 'csv', 'tsv', 'json', 'log'].includes(ext)) return 'text';
  return null;
}

/** .docx -> ข้อความ โดยรักษาการขึ้นย่อหน้าไว้ */
function docxToText(buffer) {
  const xml = readZipEntry(buffer, 'word/document.xml');
  if (!xml) throw new Error('ไม่พบเนื้อเอกสาร');

  return xml
    .toString('utf8')
    // แท็บและการขึ้นบรรทัดภายในย่อหน้า
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    // จบย่อหน้า = ขึ้นบรรทัดใหม่
    .replace(/<\/w:p>/g, '\n')
    // ช่องในตาราง คั่นด้วย |
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, '\n');
}

/** .xlsx -> ข้อความแบบตาราง (คั่นช่องด้วย tab) */
function xlsxToText(buffer) {
  const sharedXml = readZipEntry(buffer, 'xl/sharedStrings.xml');
  const shared = sharedXml
    ? [...sharedXml.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
        m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      )
    : [];

  const sheets = listZipEntries(buffer).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const out = [];

  for (const sheetName of sheets.slice(0, 5)) {
    const sheetXml = readZipEntry(buffer, sheetName);
    if (!sheetXml) continue;

    if (sheets.length > 1) out.push(`\n--- ${sheetName.replace('xl/worksheets/', '').replace('.xml', '')} ---`);

    for (const rowMatch of sheetXml.toString('utf8').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cell of rowMatch[1].matchAll(/<c[^>]*?(?:\st="(\w+)")?[^>]*>([\s\S]*?)<\/c>/g)) {
        const type = cell[1];
        const raw = cell[2].replace(/<[^>]+>/g, '');
        // t="s" = ดัชนีของข้อความในตาราง sharedStrings ไม่ใช่ตัวเลข
        cells.push(type === 's' ? (shared[Number(raw)] ?? '') : raw);
      }
      if (cells.some((c) => String(c).trim())) out.push(cells.join('\t'));
    }
  }

  return out.join('\n');
}

/** .rtf -> ข้อความ แบบหยาบพอให้ AI อ่านรู้เรื่อง */
function rtfToText(rtf) {
  return rtf
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\s?\??/g, (_, code) => String.fromCharCode(Number(code) < 0 ? Number(code) + 65536 : Number(code)))
    .replace(/\\par[d]?\s?/g, '\n')
    .replace(/\{\\\*[\s\S]*?\}/g, '')
    .replace(/\\[a-z]+-?\d*\s?/gi, '')
    .replace(/[{}]/g, '');
}

// -----------------------------------------------------------------------------
// ZIP — เขียน (วิธี store อย่างเดียว ไม่บีบอัด)
// -----------------------------------------------------------------------------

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
  return (crc ^ -1) >>> 0;
}

/**
 * ประกอบไฟล์ ZIP จากรายการ { name, data }
 *
 * บีบอัดด้วย deflate เพราะ XML ของ Word ซ้ำเยอะมาก ไฟล์เล็กลงหลายเท่า
 * และเขียน central directory ให้ครบตามสเปก — Word ปฏิเสธ ZIP ที่ไม่มีส่วนนี้
 */
function buildZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBuf, compressed);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0, 12);
    dir.writeUInt16LE(0, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(compressed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(0, 38); // external attrs
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, centralBuf, end]);
}

// -----------------------------------------------------------------------------
// สร้าง .docx จาก Markdown
// -----------------------------------------------------------------------------

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** ข้อความหนึ่งช่วง พร้อมตัวหนา/เอียง */
function runsOf(text) {
  const parts = [];
  // แยก **หนา** และ *เอียง* และ `โค้ด` ออกจากข้อความธรรมดา
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    const token = match[0];
    if (token.startsWith('**')) parts.push({ text: token.slice(2, -2), bold: true });
    else if (token.startsWith('`')) parts.push({ text: token.slice(1, -1), mono: true });
    else parts.push({ text: token.slice(1, -1), italic: true });
    last = pattern.lastIndex;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  if (parts.length === 0) parts.push({ text: '' });

  return parts
    .map(
      (p) =>
        `<w:r><w:rPr>${p.bold ? '<w:b/>' : ''}${p.italic ? '<w:i/>' : ''}${
          p.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''
        }</w:rPr><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r>`
    )
    .join('');
}

function paragraph(text, { style, bullet, numbered } = {}) {
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    bullet || numbered
      ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numbered ? 2 : 1}"/></w:numPr>`
      : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runsOf(text)}</w:p>`;
}

function tableOf(rows) {
  const cell = (text, header) =>
    `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${
      header ? '<w:shd w:val="clear" w:fill="EEF2F7"/>' : ''
    }</w:tcPr><w:p>${runsOf(header ? `**${text}**` : text)}</w:p></w:tc>`;

  const body = rows
    .map((cells, index) => `<w:tr>${cells.map((c) => cell(c, index === 0)).join('')}</w:tr>`)
    .join('');

  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${[
    'top',
    'left',
    'bottom',
    'right',
    'insideH',
    'insideV',
  ]
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="C9D2DC"/>`)
    .join('')}</w:tblBorders></w:tblPr>${body}</w:tbl>`;
}

/**
 * แปลง Markdown (ชุดย่อยที่ AI ใช้จริง) เป็นเนื้อ WordprocessingML
 *
 * รองรับ: หัวข้อ 1–3 ระดับ · ย่อหน้า · รายการหัวข้อย่อยและรายการมีลำดับ ·
 * ตาราง · เส้นคั่น · ตัวหนา/เอียง/โค้ด — พอสำหรับเอกสารสำนักงานทั่วไป
 * สิ่งที่ไม่รองรับจะกลายเป็นข้อความธรรมดา ไม่ใช่หายไป
 */
function markdownToBody(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let table = null;

  const flushTable = () => {
    if (table && table.length) out.push(tableOf(table));
    table = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    // ตาราง Markdown
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      // แถวเส้นคั่นหัวตาราง (|---|---|) ไม่ต้องเอาเข้าไป
      if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        table = table ?? [];
        table.push(cells);
      }
      continue;
    }
    flushTable();

    if (!line.trim()) {
      out.push('<w:p/>');
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(paragraph(heading[2], { style: `Heading${Math.min(heading[1].length, 3)}` }));
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      out.push(paragraph(line.replace(/^\s*[-*+]\s+/, ''), { bullet: true }));
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      out.push(paragraph(line.replace(/^\s*\d+[.)]\s+/, ''), { numbered: true }));
      continue;
    }
    if (/^\s*(---|___|\*\*\*)\s*$/.test(line)) {
      out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="C9D2DC"/></w:pBdr></w:pPr></w:p>');
      continue;
    }
    if (/^>\s?/.test(line)) {
      out.push(paragraph(line.replace(/^>\s?/, ''), { style: 'Quote' }));
      continue;
    }

    out.push(paragraph(line));
  }

  flushTable();
  return out.join('');
}

/**
 * สร้างไฟล์ .docx จากข้อความ Markdown
 *
 * @param {{title?: string, markdown: string, footer?: string}} input
 * @returns {Buffer}
 */
export function buildDocx({ title, markdown, footer }) {
  const body = [
    title ? paragraph(title, { style: 'Title' }) : '',
    markdownToBody(markdown),
    footer ? `<w:p/>${paragraph(footer, { style: 'Subtle' })}` : '',
  ].join('');

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body>
</w:document>`;

  // ฟอนต์ Sarabun เป็นมาตรฐานเอกสารราชการไทย เครื่องที่ไม่มีจะถอยไป Tahoma เอง
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr>
    <w:rFonts w:ascii="Sarabun" w:hAnsi="Sarabun" w:cs="Sarabun"/>
    <w:sz w:val="28"/><w:szCs w:val="28"/>
  </w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:color w:val="475569"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Subtle"><w:name w:val="Subtle"/><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/><w:color w:val="94A3B8"/></w:rPr></w:style>
</w:styles>`;

  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

  return buildZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>`,
    },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/numbering.xml', data: numbering },
  ]);
}

/** ชื่อไฟล์ที่ปลอดภัยสำหรับดาวน์โหลด */
export function safeFileName(title, extension) {
  const cleaned = String(title ?? 'เอกสาร')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'เอกสาร'}.${extension}`;
}
