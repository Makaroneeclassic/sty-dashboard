/** ตัวช่วยแสดงผลของหน้าฟิล์ม (ฝั่งเบราว์เซอร์) */

import { pricingAgentRate } from '@/lib/commission-tiers';

export const baht = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
export const baht2 = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (n, d = 1) => `${Number(n || 0).toFixed(d)}%`;

/** % ค่าคอมที่ใช้ตั้งราคา — สูตรเดียวกับเซิร์ฟเวอร์ (เซลขั้นบันไดใช้ขั้นสูงสุด) */
export function agentPercent(agent) {
  return agent ? pricingAgentRate(agent) : 0;
}

/** สีป้ายส่วนต่างราคาเรา vs คู่แข่ง — เขียว = ถูกกว่า · แดง = แพงกว่า */
export function DiffBadge({ ours, theirs }) {
  if (!(theirs > 0)) return '-';
  const d = ((ours - theirs) / theirs) * 100;
  const tone = d > 5 ? 'badge-danger' : d < -5 ? 'badge-ok' : 'badge-info';
  return (
    <span className={`badge ${tone}`}>
      {d > 0 ? '+' : ''}
      {pct(d)}
    </span>
  );
}

export async function callApi(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'บันทึกไม่สำเร็จ');
  return data;
}
