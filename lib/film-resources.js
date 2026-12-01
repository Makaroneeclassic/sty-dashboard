/**
 * ตรวจและแปลงข้อมูลของตารางตั้งค่าธุรกิจฟิล์ม (รุ่นฟิล์ม · แบรนด์คู่แข่ง · แพ็กเกจของเรา)
 *
 * ใช้ร่วมกันระหว่าง POST /api/film/:resource กับ PATCH /api/film/:resource/:id —
 * กติกาเดียวกันทั้งตอนสร้างและตอนแก้ ค่าที่ไม่ได้ส่งมาตอนแก้คือ "ไม่เปลี่ยน"
 * คืนสตริง = ข้อความผิดพลาด
 */

const text = (v, max) => String(v ?? '').trim().slice(0, max);
function money(v, label, { required = false, allowNull = false } = {}) {
  if (v === '' || v === null || v === undefined) {
    if (required) return { error: `กรุณากรอก${label}` };
    return { value: allowNull ? null : undefined };
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { error: `${label}ต้องเป็นตัวเลขไม่ติดลบ` };
  return { value: Math.round(n * 100) / 100 };
}

export const FILM_RESOURCES = {
  products: {
    model: 'filmProduct',
    label: 'รุ่นฟิล์ม',
    parse(body, creating) {
      const data = {};
      if (creating || 'name' in body) {
        data.name = text(body.name, 100);
        if (!data.name) return 'กรุณากรอกชื่อรุ่นฟิล์ม';
      }
      for (const [key, label, opts] of [
        ['costPerRoll', 'ต้นทุนต่อม้วน', { required: creating }],
        ['rollSqft', 'ตร.ฟ. ต่อม้วน', {}],
        ['marketPricePerSqft', 'ราคาตลาด', { allowNull: true }],
      ]) {
        if (!creating && !(key in body)) continue;
        const r = money(body[key], label, opts);
        if (r.error) return r.error;
        if (r.value !== undefined) data[key] = r.value;
      }
      if (data.rollSqft === 0) return 'ตร.ฟ. ต่อม้วนต้องมากกว่า 0';
      if ('marketNote' in body) data.marketNote = text(body.marketNote, 255) || null;
      if ('isActive' in body) data.isActive = Boolean(body.isActive);
      return data;
    },
  },
  brands: {
    model: 'filmBrand',
    label: 'แบรนด์คู่แข่ง',
    parse(body, creating) {
      const data = {};
      if (creating || 'name' in body) {
        data.name = text(body.name, 150);
        if (!data.name) return 'กรุณากรอกชื่อแบรนด์';
      }
      if ('note' in body) data.note = text(body.note, 255) || null;
      if ('isActive' in body) data.isActive = Boolean(body.isActive);
      // แพ็กเกจของแบรนด์ส่งมาทั้งชุด — แทนที่ของเดิมทั้งหมด
      if ('packages' in body) {
        if (!Array.isArray(body.packages)) return 'รูปแบบแพ็กเกจไม่ถูกต้อง';
        const packages = [];
        for (const raw of body.packages) {
          const name = text(raw?.name, 100);
          if (!name) continue;
          const price = money(raw?.price, `ราคาแพ็กเกจ ${name}`, { required: true });
          const maxSqft = money(raw?.maxSqft, `พื้นที่ของแพ็กเกจ ${name}`, { required: true });
          if (price.error || maxSqft.error) return price.error ?? maxSqft.error;
          if (!(maxSqft.value > 0)) return `พื้นที่ของแพ็กเกจ ${name} ต้องมากกว่า 0`;
          packages.push({ name, price: price.value, maxSqft: maxSqft.value });
        }
        data.packages = packages;
      }
      return data;
    },
  },
  packages: {
    model: 'filmPackage',
    label: 'แพ็กเกจ',
    parse(body, creating) {
      const data = {};
      if (creating || 'name' in body) {
        data.name = text(body.name, 100);
        if (!data.name) return 'กรุณากรอกชื่อแพ็กเกจ';
      }
      for (const [key, label] of [
        ['maxSqft', 'พื้นที่สูงสุด'],
        ['price', 'ราคา'],
      ]) {
        if (!creating && !(key in body)) continue;
        const r = money(body[key], label, { required: true });
        if (r.error) return r.error;
        data[key] = r.value;
      }
      if (data.maxSqft === 0) return 'พื้นที่สูงสุดต้องมากกว่า 0';
      if ('productId' in body) data.productId = body.productId || null;
      if ('note' in body) data.note = text(body.note, 255) || null;
      if ('isActive' in body) data.isActive = Boolean(body.isActive);
      return data;
    },
  },
};
