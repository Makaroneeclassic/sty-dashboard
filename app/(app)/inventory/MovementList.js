'use client';

import { Card, EmptyState } from '@/components/ui';
import Pagination, { usePaged } from '@/components/Pagination';
import { MOVEMENTS } from '@/lib/inventory';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';

/**
 * ความเคลื่อนไหวของคลัง — แบ่งหน้า
 *
 * แถวนี้เพิ่มขึ้นทุกครั้งที่ของเข้าหรือออก จึงโตเร็วกว่าตารางอื่นในระบบมาก
 * เป็น client component เพราะการเปลี่ยนหน้าต้องไม่ยิงเซิร์ฟเวอร์ใหม่ทุกครั้ง
 */
export default function MovementList({ movements }) {
  const paged = usePaged(movements);

  return (
    <Card title={`ความเคลื่อนไหวล่าสุด (${movements.length})`} bodyClass="">
      {movements.length === 0 ? (
        <EmptyState
          icon="ArrowDownUp"
          title="ยังไม่มีการเข้าออกของคลัง"
          description="ทุกครั้งที่ของเข้าหรือออกจะถูกบันทึกไว้ที่นี่ พร้อมต้นทุน ณ เวลานั้น"
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>เมื่อ</th>
                <th>รายการ</th>
                <th>ประเภท</th>
                <th className="num">จำนวน</th>
                <th className="num">ต้นทุน/หน่วย</th>
                <th>อ้างอิง / หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {paged.slice.map((m) => {
                const def = MOVEMENTS[m.movement];
                const delta = Number(m.quantity);
                return (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap text-xs">{formatDateTimeTh(m.createdAt)}</td>
                    <td>
                      <span className="font-medium">{m.item?.name}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">{m.item?.sku}</span>
                    </td>
                    <td>
                      <span className={`badge ${def?.tone ?? 'badge-neutral'}`}>
                        {def?.label ?? m.movement}
                      </span>
                    </td>
                    <td className="num tnum font-medium">
                      <span
                        className={
                          delta > 0
                            ? 'text-[var(--color-ok)]'
                            : delta < 0
                              ? 'text-[var(--color-danger)]'
                              : ''
                        }
                      >
                        {delta > 0 ? '+' : ''}
                        {delta} {m.item?.unit}
                      </span>
                    </td>
                    <td className="num tnum">{m.unitCostAtMove ? formatBaht(m.unitCostAtMove) : '-'}</td>
                    <td className="text-xs max-w-64">
                      <span className="block truncate">
                        {[m.reference, m.note].filter(Boolean).join(' · ') || '-'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={paged.page}
        pages={paged.pages}
        total={paged.total}
        onChange={paged.setPage}
      />
    </Card>
  );
}
