/**
 * สร้าง PDF ภาษาไทยฝั่งเซิร์ฟเวอร์ (ใช้ในชุดเอกสารของผู้ตรวจบัญชี)
 *
 * ทำไมไม่ใช้ page.drawText ของ pdf-lib ตรง ๆ: pdf-lib วางอักษรเรียงกันไปตามความกว้าง
 * โดยไม่อ่านตาราง GPOS ของฟอนต์ สระบน–วรรณยุกต์จึงซ้อนทับกันหรือลอยผิดที่
 * ("ปั้น" กลายเป็น "ป ั ้ น") — ที่นี่ให้ fontkit จัดรูปอักษร (shaping) ก่อน แล้ววาง
 * ทีละ glyph ตามตำแหน่งที่ฟอนต์กำหนด ผลออกมาตรงกับที่เบราว์เซอร์แสดง
 *
 * ฝังฟอนต์ทั้งไฟล์ (ไม่ subset) เพราะวางด้วยเลข glyph ของฟอนต์ต้นฉบับโดยตรง —
 * Sarabun ไฟล์ละ ~90KB ต่อเอกสารหนึ่งใบ รับได้สำหรับชุดเอกสารรายเดือน
 *
 * พิกัดทั้งหมดในไฟล์นี้นับจากขอบบนลงล่าง (แบบหน้ากระดาษ) แล้วค่อยแปลงเป็นพิกัด PDF
 * ที่นับจากล่างขึ้นบนตอนวาด — คนเขียนเทมเพลตคิดเป็น "บรรทัดถัดไป" ได้ตรง ๆ
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  PDFDocument,
  PDFHexString,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  beginText,
  endText,
  setFontAndSize,
  setTextMatrix,
  showText,
  setFillingRgbColor,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const FONT_DIR = path.join(process.cwd(), 'lib', 'fonts');
const FONT_FILES = { regular: 'Sarabun-Regular.ttf', bold: 'Sarabun-Bold.ttf' };

/** อ่านไฟล์ฟอนต์ครั้งเดียวต่อโพรเซส — ใช้ซ้ำทุกเอกสาร */
let cached = null;
function fonts() {
  if (!cached) {
    cached = {};
    for (const [k, file] of Object.entries(FONT_FILES)) {
      const bytes = fs.readFileSync(path.join(FONT_DIR, file));
      cached[k] = { bytes, face: fontkit.create(bytes) };
    }
  }
  return cached;
}

export const A4 = { width: 595.28, height: 841.89 };
export const COLOR = {
  ink: rgb(0.11, 0.12, 0.15),
  soft: rgb(0.35, 0.37, 0.42),
  muted: rgb(0.52, 0.54, 0.58),
  line: rgb(0.82, 0.84, 0.87),
  fill: rgb(0.95, 0.96, 0.97),
  danger: rgb(0.75, 0.13, 0.13),
};

const LINE_HEIGHT = 1.5;
/** ระยะจากขอบบนของบรรทัดถึงเส้นฐาน — Sarabun มีพื้นที่สระบนสูง ต้องเผื่อมากกว่าฟอนต์ละติน */
const BASELINE = 1.08;

/** สระ–วรรณยุกต์ที่ห้ามตัดบรรทัดคั่น (ต้องติดกับพยัญชนะหน้า) */
const COMBINING = /[ัิ-ฺ็-๎]/;
/** สระหน้า — ต้องติดกับพยัญชนะถัดไป ห้ามค้างท้ายบรรทัด */
const LEADING = /[เ-ไ]/;

export class ThaiPdf {
  static async create({ title } = {}) {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    if (title) doc.setTitle(title);
    doc.setCreator('rustybkk back office');
    return new ThaiPdf(doc);
  }

  constructor(doc) {
    this.doc = doc;
    this.margin = { top: 42, bottom: 48, left: 42, right: 42 };
    this.width = A4.width;
    this.height = A4.height;
    this.embedded = {};
    this.pageFonts = new Map();
    this.layoutCache = new Map();
    this.page = null;
    this.y = 0;
    this.onNewPage = null;
  }

  get contentWidth() {
    return this.width - this.margin.left - this.margin.right;
  }

  get left() {
    return this.margin.left;
  }

  get right() {
    return this.width - this.margin.right;
  }

  async addPage() {
    this.page = this.doc.addPage([this.width, this.height]);
    this.y = this.margin.top;
    if (this.onNewPage) await this.onNewPage(this);
    return this.page;
  }

  /** ขึ้นหน้าใหม่ถ้าพื้นที่ที่เหลือไม่พอ h */
  async ensure(h) {
    if (!this.page || this.y + h > this.height - this.margin.bottom) await this.addPage();
  }

  async font(bold) {
    const k = bold ? 'bold' : 'regular';
    if (!this.embedded[k]) this.embedded[k] = await this.doc.embedFont(fonts()[k].bytes, { subset: false });
    return this.embedded[k];
  }

  /** ชื่อ resource ของฟอนต์บนหน้านี้ — สร้างครั้งเดียวต่อหน้า ไม่งั้น dictionary บวมทุกครั้งที่วาด */
  fontName(page, bold, pdfFont) {
    let map = this.pageFonts.get(page);
    if (!map) this.pageFonts.set(page, (map = {}));
    const k = bold ? 'bold' : 'regular';
    if (!map[k]) map[k] = page.node.newFontDictionary(pdfFont.name, pdfFont.ref);
    return map[k];
  }

  shape(text, bold) {
    const key = `${bold ? 1 : 0}\u0000${text}`;
    let run = this.layoutCache.get(key);
    if (!run) {
      const face = fonts()[bold ? 'bold' : 'regular'].face;
      const laid = face.layout(text);
      run = {
        upm: face.unitsPerEm,
        glyphs: laid.glyphs.map((g, i) => ({ id: g.id, ...pick(laid.positions[i]) })),
        advance: laid.positions.reduce((s, p) => s + p.xAdvance, 0),
      };
      if (this.layoutCache.size > 5000) this.layoutCache.clear();
      this.layoutCache.set(key, run);
    }
    return run;
  }

  textWidth(text, size, bold = false) {
    if (!text) return 0;
    const run = this.shape(text, bold);
    return (run.advance * size) / run.upm;
  }

  /**
   * ตัดข้อความให้พอดีความกว้าง — ตัดที่ช่องว่างก่อน คำที่ยาวเกินบรรทัด (ภาษาไทยมักเขียนติดกัน)
   * ค่อยตัดที่ขอบพยางค์ โดยไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ
   */
  wrap(text, width, size, bold = false) {
    const out = [];
    for (const para of String(text ?? '').replace(/\r/g, '').split('\n')) {
      const words = para.split(/(\s+)/).filter((w) => w !== '');
      let line = '';
      for (const word of words) {
        const candidate = line + word;
        if (this.textWidth(candidate.trimEnd(), size, bold) <= width) {
          line = candidate;
          continue;
        }
        if (line.trim()) out.push(line.trimEnd());
        line = /^\s+$/.test(word) ? '' : word;
        // คำเดียวยาวเกินบรรทัด — หั่นตามขอบอักษร
        while (this.textWidth(line, size, bold) > width) {
          const cut = this.breakPoint(line, width, size, bold);
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      out.push(line.trimEnd());
    }
    return out;
  }

  breakPoint(text, width, size, bold) {
    let best = 1;
    for (let i = 1; i < text.length; i += 1) {
      if (COMBINING.test(text[i]) || LEADING.test(text[i - 1])) continue;
      if (this.textWidth(text.slice(0, i), size, bold) > width) break;
      best = i;
    }
    return best;
  }

  /** วาดข้อความบรรทัดเดียวที่ (x, yTop) — align ใช้ร่วมกับ width */
  async text(str, x, yTop, { size = 10, bold = false, color = COLOR.ink, align = 'left', width = 0 } = {}) {
    const s = String(str ?? '');
    if (!s) return;
    const pdfFont = await this.font(bold);
    const run = this.shape(s, bold);
    const k = size / run.upm;
    const w = run.advance * k;
    let cx = x;
    if (align === 'right') cx = x + width - w;
    else if (align === 'center') cx = x + (width - w) / 2;
    const baseline = this.height - (yTop + size * BASELINE);

    const ops = [
      pushGraphicsState(),
      setFillingRgbColor(color.red, color.green, color.blue),
      beginText(),
      setFontAndSize(this.fontName(this.page, bold, pdfFont), size),
    ];
    for (const g of run.glyphs) {
      ops.push(setTextMatrix(1, 0, 0, 1, cx + g.xOffset * k, baseline + g.yOffset * k));
      ops.push(showText(PDFHexString.of(g.id.toString(16).padStart(4, '0'))));
      cx += g.xAdvance * k;
    }
    ops.push(endText(), popGraphicsState());
    this.page.pushOperators(...ops);
  }

  lineHeight(size) {
    return size * LINE_HEIGHT;
  }

  /** ย่อหน้าที่ตัดบรรทัดเอง แล้วเลื่อน this.y ลง — ขึ้นหน้าใหม่ได้กลางย่อหน้า */
  async paragraph(str, { x = this.left, width = this.contentWidth, size = 10, bold = false, color, align, after = 0 } = {}) {
    const lines = this.wrap(str, width, size, bold);
    for (const line of lines) {
      await this.ensure(this.lineHeight(size));
      await this.text(line, x, this.y, { size, bold, color, align, width });
      this.y += this.lineHeight(size);
    }
    this.y += after;
  }

  hline(y = this.y, { x1 = this.left, x2 = this.right, color = COLOR.line, thickness = 0.6 } = {}) {
    this.page.drawLine({
      start: { x: x1, y: this.height - y },
      end: { x: x2, y: this.height - y },
      thickness,
      color,
    });
  }

  rect(x, y, w, h, { fill, border, thickness = 0.6 } = {}) {
    this.page.drawRectangle({
      x,
      y: this.height - y - h,
      width: w,
      height: h,
      color: fill,
      borderColor: border,
      borderWidth: border ? thickness : 0,
    });
  }

  /** ฝังรูป PNG/JPEG ให้พอดีกรอบโดยไม่ยืด — ชนิดอื่นข้าม (คืน false) */
  async image(bytes, x, y, w, h) {
    if (!bytes?.length) return false;
    let img;
    try {
      const head = bytes.subarray(0, 4);
      if (head[0] === 0x89 && head[1] === 0x50) img = await this.doc.embedPng(bytes);
      else if (head[0] === 0xff && head[1] === 0xd8) img = await this.doc.embedJpg(bytes);
      else return false;
    } catch {
      return false;
    }
    const scale = Math.min(w / img.width, h / img.height, 1);
    const dw = img.width * scale;
    const dh = img.height * scale;
    this.page.drawImage(img, { x: x + (w - dw) / 2, y: this.height - y - h + (h - dh) / 2, width: dw, height: dh });
    return true;
  }

  /**
   * ตารางที่ตัดบรรทัดในช่องเอง ขึ้นหน้าใหม่เมื่อเต็ม และพิมพ์หัวตารางซ้ำทุกหน้า
   *
   * columns: [{ label, width (สัดส่วน), align }]
   * rows:    [[cell, …]] หรือ { cells, bold, fill } สำหรับแถวสรุป
   */
  async table(columns, rows, { size = 9, padX = 4, padY = 3 } = {}) {
    const total = columns.reduce((s, c) => s + (c.width ?? 1), 0);
    const widths = columns.map((c) => ((c.width ?? 1) / total) * this.contentWidth);
    const xs = widths.reduce((acc, w, i) => [...acc, acc[i] + w], [this.left]);
    const lh = this.lineHeight(size);

    const drawHeader = async () => {
      const lines = columns.map((c, i) => this.wrap(c.label, widths[i] - padX * 2, size, true));
      const h = Math.max(...lines.map((l) => l.length)) * lh + padY * 2;
      await this.ensure(h + lh * 2);
      this.rect(this.left, this.y, this.contentWidth, h, { fill: COLOR.fill });
      for (let i = 0; i < columns.length; i += 1) {
        for (let j = 0; j < lines[i].length; j += 1) {
          await this.text(lines[i][j], xs[i] + padX, this.y + padY + j * lh, {
            size,
            bold: true,
            color: COLOR.soft,
            align: columns[i].align ?? 'left',
            width: widths[i] - padX * 2,
          });
        }
      }
      this.y += h;
      this.hline(this.y);
    };

    await drawHeader();
    for (const raw of rows) {
      const row = Array.isArray(raw) ? { cells: raw } : raw;
      const bold = Boolean(row.bold);
      const lines = row.cells.map((cell, i) => this.wrap(cell ?? '', widths[i] - padX * 2, size, bold));
      const h = Math.max(1, ...lines.map((l) => l.length)) * lh + padY * 2;
      if (this.y + h > this.height - this.margin.bottom) {
        await this.addPage();
        await drawHeader();
      }
      if (row.fill) this.rect(this.left, this.y, this.contentWidth, h, { fill: COLOR.fill });
      for (let i = 0; i < columns.length; i += 1) {
        for (let j = 0; j < lines[i].length; j += 1) {
          await this.text(lines[i][j], xs[i] + padX, this.y + padY + j * lh, {
            size,
            bold,
            color: row.color,
            align: columns[i].align ?? 'left',
            width: widths[i] - padX * 2,
          });
        }
      }
      this.y += h;
      this.hline(this.y);
    }
  }

  /**
   * คู่หัวข้อ–ค่า เรียงสองคอลัมน์ (ข้อมูลหัวใบเบิก/ใบขอซื้อ)
   * pairs: [[label, value]] — ค่าว่างถูกข้ามไป ไม่เหลือแถวโหว่ ๆ
   */
  async fields(pairs, { size = 9.5, columns = 2, labelWidth = 92 } = {}) {
    const list = pairs.filter(([, v]) => v != null && v !== '');
    const gap = 16;
    const colW = (this.contentWidth - gap * (columns - 1)) / columns;
    const lh = this.lineHeight(size);
    for (let i = 0; i < list.length; i += columns) {
      const chunk = list.slice(i, i + columns);
      const wrapped = chunk.map(([, v]) => this.wrap(String(v), colW - labelWidth, size));
      const h = Math.max(...wrapped.map((w) => w.length)) * lh;
      await this.ensure(h);
      for (let c = 0; c < chunk.length; c += 1) {
        const x = this.left + c * (colW + gap);
        await this.text(chunk[c][0], x, this.y, { size, color: COLOR.muted });
        for (let j = 0; j < wrapped[c].length; j += 1) {
          await this.text(wrapped[c][j], x + labelWidth, this.y + j * lh, { size });
        }
      }
      this.y += h + 2;
    }
  }

  /** เลขหน้า + ข้อความท้ายกระดาษทุกหน้า — เรียกครั้งเดียวก่อน save */
  async footer(note) {
    const pages = this.doc.getPages();
    const current = this.page;
    for (let i = 0; i < pages.length; i += 1) {
      this.page = pages[i];
      const y = this.height - this.margin.bottom + 18;
      if (note) await this.text(note, this.left, y, { size: 7.5, color: COLOR.muted });
      await this.text(`หน้า ${i + 1}/${pages.length}`, this.left, y, {
        size: 7.5,
        color: COLOR.muted,
        align: 'right',
        width: this.contentWidth,
      });
    }
    this.page = current;
  }

  async save() {
    return this.doc.save();
  }
}

function pick(p) {
  return { xAdvance: p.xAdvance, xOffset: p.xOffset, yOffset: p.yOffset };
}
