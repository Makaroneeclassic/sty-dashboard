/** ตรวจข้อมูลโปรไฟล์จากฟอร์ม AI คอนเทนต์ — สตริง = ข้อความผิดพลาด */
import { DEFAULT_AUDIENCE, GENDERS, allContentTypes, isCustomTypeKey } from './content-ai-shared.js';
import { BUSINESS_LINES, isBusinessLine } from './business-line.js';

const str = (v, max = 1000) => String(v ?? '').slice(0, max).trim();

export function parseProfileInput(b) {
  const businessName = str(b?.businessName, 200);
  if (!businessName) return 'กรุณากรอกชื่อธุรกิจ / แบรนด์';
  const seen = new Set();
  const customContentTypes = (Array.isArray(b?.customContentTypes) ? b.customContentTypes : [])
    .map((c) => ({ key: str(c?.key, 20), label: str(c?.label, 60), hint: str(c?.hint, 200) }))
    .filter((c) => isCustomTypeKey(c.key) && c.label && !seen.has(c.label) && seen.add(c.label))
    .slice(0, 20);
  const types = allContentTypes(customContentTypes);
  const contentTypes = [...new Set(Array.isArray(b?.contentTypes) ? b.contentTypes : [])].filter((t) => types[t]);
  if (!contentTypes.length) return 'เลือกประเภทคอนเทนต์อย่างน้อย 1 ประเภท';
  const a = b?.audience ?? {};
  return {
    ...businessLineOf(b),
    businessName,
    businessType: str(b?.businessType, 200) || null,
    products: str(b?.products) || null,
    usp: str(b?.usp) || null,
    audience: {
      ageRange: str(a.ageRange, 100),
      gender: GENDERS.includes(a.gender) ? a.gender : DEFAULT_AUDIENCE.gender,
      location: str(a.location, 200),
      interests: str(a.interests),
      painPoints: str(a.painPoints),
    },
    contentTypes,
    customContentTypes,
    tone: str(b?.tone, 200) || null,
    ideasPerDay: Math.min(Math.max(parseInt(b?.ideasPerDay, 10) || 5, 1), 10),
    bannedWords: str(b?.bannedWords, 500) || null,
    autoDaily: b?.autoDaily !== false,
  };
}

/** สายธุรกิจ: คีย์ในระบบ หรือชื่อที่พิมพ์เอง (ตรงกับชื่อสายในระบบ = ใช้คีย์นั้น) */
function businessLineOf(b) {
  if (isBusinessLine(b?.businessLine)) return { businessLine: b.businessLine, businessLineName: null };
  const name = str(b?.businessLineName ?? b?.businessLine, 100);
  const hit = Object.values(BUSINESS_LINES).find((l) => l.label === name || l.short === name);
  return hit ? { businessLine: hit.key, businessLineName: null } : { businessLine: null, businessLineName: name || null };
}
