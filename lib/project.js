/**
 * โครงการเอเจนซี่การตลาด — สถานะ ประเภทงาน และการสรุปผล
 *
 * โครงการเป็นตัวเชื่อมระหว่างลูกค้ากับผลงานวิดีโอ: คลิปทุกตัวผูกกับโครงการได้
 * รายงานที่ส่งให้ลูกค้าจึงรวมยอดจากคลิปที่เกี่ยวข้องได้โดยไม่ต้องมาไล่จับคู่เอง
 */

export const PROJECT_STATUS = {
  draft: { label: 'ร่าง', tone: 'draft' },
  active: { label: 'กำลังดำเนินการ', tone: 'active' },
  on_hold: { label: 'พักไว้', tone: 'pending' },
  done: { label: 'ส่งมอบแล้ว', tone: 'completed' },
  cancelled: { label: 'ยกเลิก', tone: 'cancelled' },
};

export const SERVICE_TYPE = {
  content: { label: 'คอนเทนต์', hint: 'ถ่าย ตัดต่อ ลงโซเชียล' },
  ads: { label: 'ยิงแอด', hint: 'บริหารงบโฆษณา Meta / TikTok / Google' },
  seo: { label: 'SEO', hint: 'ทำอันดับบนการค้นหา' },
  branding: { label: 'แบรนดิ้ง', hint: 'วางตัวตนแบรนด์ โลโก้ คู่มือการใช้' },
  event: { label: 'อีเวนต์', hint: 'จัดงาน ออกบูธ ไลฟ์สด' },
};

/** ตรวจข้อมูลโครงการก่อนบันทึก คืนข้อความผิดพลาดข้อแรก หรือ null ถ้าผ่าน */
export function validateProject(input) {
  if (!input?.name?.trim()) return 'กรุณากรอกชื่อโครงการ';
  if (!input?.clientName?.trim()) return 'กรุณากรอกชื่อลูกค้า';

  if (input.budget != null && input.budget !== '') {
    const budget = Number(input.budget);
    if (!Number.isFinite(budget) || budget < 0) return 'งบประมาณต้องเป็นตัวเลขไม่ติดลบ';
  }

  if (input.startDate && input.dueDate) {
    if (new Date(input.dueDate) < new Date(input.startDate)) {
      return 'กำหนดส่งต้องไม่อยู่ก่อนวันเริ่มงาน';
    }
  }
  if (input.status && !PROJECT_STATUS[input.status]) return 'สถานะโครงการไม่ถูกต้อง';
  return null;
}

/**
 * รหัสโครงการที่อ่านออก เช่น "หม้อโปรด" + "แคมเปญเปิดตัวเมนูใหม่" -> MORPROD-CAMPAIGN
 *
 * ภาษาไทยไม่มีตัวย่อที่ใช้เป็นรหัสได้ตรง ๆ จึงถอดเป็นอักษรโรมันแบบหยาบ ๆ
 * ถ้าถอดไม่ได้เลย (ชื่อไทยล้วน) ใช้เวลาเป็นตัวคั่นแทนเพื่อให้ยังไม่ซ้ำ
 */
export function suggestCode(clientName, projectName) {
  const words = (text) =>
    String(text ?? '')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

  const client = words(clientName).slice(0, 1).join('').slice(0, 10);
  const project = words(projectName).slice(0, 1).join('').slice(0, 10);

  const parts = [client, project].filter(Boolean);
  if (parts.length === 0) {
    // ไม่มีอักษรโรมันให้ใช้เลย — ใช้ตัวเลขจากเวลาแทนเพื่อไม่ให้ชนกัน
    return `PRJ-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }
  return parts.join('-').toUpperCase();
}

/** สรุปผลงานของโครงการจากคลิปที่ผูกอยู่ */
export function summariseProject(project) {
  const videos = project.videos ?? [];
  const performances = videos.flatMap((v) => v.performances ?? []);

  const views = performances.reduce((s, p) => s + Number(p.views ?? 0), 0);
  const scored = performances.filter((p) => p.score != null);
  const avgScore = scored.length
    ? scored.reduce((s, p) => s + Number(p.score), 0) / scored.length
    : null;

  const budget = Number(project.budget ?? 0);
  // ต้นทุนต่อวิว — ตัวเลขที่ลูกค้าเอเจนซี่ถามถึงบ่อยที่สุด
  const costPerView = budget > 0 && views > 0 ? budget / views : null;

  return { videoCount: videos.length, postCount: performances.length, views, avgScore, costPerView };
}

/**
 * แยกผลงานเป็นสองกอง: งานที่ขายให้ลูกค้า กับงานการตลาดของบริษัทเราเอง
 *
 * ต้องแยกเพราะสองกองนี้อ่านคนละความหมาย — งบของงานลูกค้าคือ **รายได้** ที่รับมา
 * ส่วนงบของงานภายในคือ **ค่าใช้จ่าย** ที่ลงไปกับแบรนด์ตัวเอง การเอามารวมกันใน
 * ตัวเลขเดียวทำให้ทั้งสองตัวเลขผิดพร้อมกัน
 */
export function splitByOwnership(projects = []) {
  const bucket = (list) => {
    const summaries = list.map(summariseProject);
    const budget = list.reduce((s, p) => s + Number(p.budget ?? 0), 0);
    const views = summaries.reduce((s, x) => s + x.views, 0);
    const videos = summaries.reduce((s, x) => s + x.videoCount, 0);
    const posts = summaries.reduce((s, x) => s + x.postCount, 0);
    return {
      count: list.length,
      active: list.filter((p) => p.status === 'active').length,
      budget,
      views,
      videos,
      posts,
      costPerView: budget > 0 && views > 0 ? budget / views : null,
    };
  };

  return {
    client: bucket(projects.filter((p) => !p.isInternal)),
    internal: bucket(projects.filter((p) => p.isInternal)),
  };
}

/** วันคงเหลือถึงกำหนดส่ง ติดลบคือเลยกำหนดแล้ว */
export function daysUntilDue(dueDate, today = new Date()) {
  if (!dueDate) return null;
  const due = new Date(dueDate);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  return Math.round((end - start) / 86_400_000);
}
