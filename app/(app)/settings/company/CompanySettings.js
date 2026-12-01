'use client';

import { useState } from 'react';
import CompanyProfileForm from './CompanyProfileForm';
import DepartmentManager from './DepartmentManager';

/**
 * รวมโปรไฟล์บริษัทกับแผนกไว้ในชุดแถบเดียวกัน
 *
 * แถบที่เปิดอยู่ต้องอยู่ตรงนี้ ไม่ใช่ในฟอร์ม เพราะเนื้อหาของแถบ "แผนก" ต้องวาด
 * นอกฟอร์มโปรไฟล์ — DepartmentManager มีฟอร์มเพิ่มแผนกของตัวเอง และฟอร์มซ้อนฟอร์ม
 * เป็น HTML ที่ใช้ไม่ได้ (กดบันทึกแผนกจะไปสั่งบันทึกโปรไฟล์บริษัทแทน)
 */
export default function CompanySettings({ companies, selectedId, companyId, canEdit }) {
  const [tab, setTab] = useState('letterhead');

  return (
    <div className="space-y-4">
      <CompanyProfileForm
        companies={companies}
        selectedId={selectedId}
        activeTab={tab}
        onTabChange={setTab}
      />

      {tab === 'departments' ? (
        <DepartmentManager companyId={companyId} canEdit={canEdit} />
      ) : null}
    </div>
  );
}
