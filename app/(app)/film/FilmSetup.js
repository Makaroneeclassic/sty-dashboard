'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle } from 'lucide-react';
import { EmptyState } from '@/components/ui';

/**
 * ยังไม่มีบริษัทไหนเปิดใช้ธุรกิจฟิล์ม — ผู้ดูแลกดเปิดได้จากตรงนี้
 * ระบบใส่ข้อมูลตั้งต้นจาก FilmCal ให้ (รุ่นฟิล์ม 9 รุ่น · แบรนด์คู่แข่ง 3 แบรนด์ · แพ็กเกจ 4 ขนาด)
 */
export default function FilmSetup({ companies, canManage }) {
  const router = useRouter();
  const orbit = companies.find((c) => c.code === 'ORBIT');
  const [companyId, setCompanyId] = useState(orbit?.id ?? companies[0]?.id ?? '');
  const [busy, setBusy] = useState(false);

  async function setup() {
    setBusy(true);
    try {
      const res = await fetch('/api/film/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ companyId }),
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'เปิดใช้งานไม่สำเร็จ');
      toast.success('เปิดใช้ธุรกิจฟิล์มแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (!canManage) {
    return <EmptyState icon="SunDim" title="ยังไม่ได้เปิดใช้ธุรกิจฟิล์ม" description="ให้ผู้บริหารเปิดใช้งานที่หน้านี้ก่อน" />;
  }

  return (
    <div className="card">
      <div className="card-body space-y-3">
        <p className="font-medium">เปิดใช้ธุรกิจฟิล์มดอทคอม</p>
        <p className="text-sm text-[var(--color-ink-muted)]">
          ระบบจะเพิ่มสายธุรกิจ "ฟิล์มดอทคอม" ให้บริษัทที่เลือก พร้อมข้อมูลตั้งต้นจาก FilmCal — รุ่นฟิล์ม 9 รุ่น (ต้นทุนต่อม้วน +
          ราคาตลาดเฉลี่ย) · ตัวแปรต้นทุน · แพ็กเกจคู่แข่ง 3 แบรนด์ · แพ็กเกจของเรา 4 ขนาด ทั้งหมดแก้ได้ภายหลังที่แท็บตั้งค่า
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="field mb-0 w-72">
            <label className="label">ออกเอกสารในนามบริษัท</label>
            <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-primary" onClick={setup} disabled={busy || !companyId}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} เปิดใช้งาน
          </button>
        </div>
      </div>
    </div>
  );
}
