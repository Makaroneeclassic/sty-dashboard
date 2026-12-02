'use client';

import { Card, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import Pagination, { usePaged } from '@/components/Pagination';
import MonthPicker from '@/components/MonthPicker';
import { mapUrlOf, formatDistance, formatMinutes, ATTENDANCE_STATUS } from '@/lib/attendance';
import { fullNameOf } from '@/lib/employee';
import { formatDateTh } from '@/lib/thai';
import { isDisabledPermission } from '@/lib/rbac';

const webCheckIn = !isDisabledPermission('attendance.checkIn');

/**
 * ประวัติการเข้างาน — เลือกเดือนได้ และแบ่งหน้า
 *
 * ทั้งบริษัทลงเวลาทุกวันทำการ เดือนหนึ่งจึงเป็นหลักร้อยแถวสำหรับคนที่ดูได้ทั้งบริษัท
 * การวางทั้งหมดในหน้าเดียวทำให้ต้องเลื่อนยาวมากกว่าจะถึงท้ายตาราง
 *
 * เป็น client component เพราะการเปลี่ยนหน้าไม่ควรโหลดหน้าใหม่ ส่วนการเปลี่ยนเดือน
 * ยังวิ่งผ่าน URL ตามเดิม — ข้อมูลคนละเดือนต้องดึงจากเซิร์ฟเวอร์อยู่แล้ว
 */
export default function AttendanceHistory({ rows, wide, monthKey, monthLabel, canDelete = false }) {
  const paged = usePaged(rows, 25, monthKey);

  return (
    <Card
      title={`ประวัติการเข้างาน · ${monthLabel}`}
      bodyClass=""
      action={<MonthPicker value={monthKey} label="เลือกเดือนที่ต้องการดู" />}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon="CalendarX"
          title="ยังไม่มีประวัติการเข้างานในเดือนนี้"
          description={webCheckIn ? 'กดปุ่มเช็คอินด้านบนเมื่อถึงที่ทำงาน แล้วรายการจะขึ้นที่นี่ — หรือเลือกดูเดือนอื่นจากช่องด้านบน' : 'เวลาจากเครื่องสแกนนิ้วจะขึ้นที่นี่หลังฝ่ายบุคคลนำเข้าไฟล์ — หรือเลือกดูเดือนอื่นจากช่องด้านบน'}
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>วันที่</th>
                {wide ? <th>พนักงาน</th> : null}
                <th>เวลาเข้างาน</th>
                <th>เวลาออกงาน</th>
                <th className="num">ชั่วโมงทำงาน</th>
                <th>สถานะ</th>
                <th>ตำแหน่งที่ลงเวลา</th>
                <th>อุปกรณ์</th>
                <th>หมายเหตุ</th>
                {canDelete ? <th className="num">ลบ</th> : null}
              </tr>
            </thead>
            <tbody>
              {paged.slice.map((r) => {
                const status = ATTENDANCE_STATUS[r.status] ?? ATTENDANCE_STATUS.present;
                const map = mapUrlOf(r.checkInLat, r.checkInLng);
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{formatDateTh(r.workDate)}</td>
                    {wide ? (
                      <td>
                        <span className="block font-medium">{fullNameOf(r.employee)}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          {r.employee?.employeeCode}
                        </span>
                      </td>
                    ) : null}
                    <td className="tnum whitespace-nowrap">{timeText(r.checkInAt)} น.</td>
                    <td className="tnum whitespace-nowrap">
                      {r.checkOutAt ? (
                        <>
                          {timeText(r.checkOutAt)} น.
                          {r.earlyLeaveMinutes > 0 ? (
                            <span className="block text-xs text-[var(--color-warn)]">
                              กลับก่อน {r.earlyLeaveMinutes} นาที
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">ยังไม่ลงเวลาออก</span>
                      )}
                    </td>
                    <td className="num tnum">
                      {r.workedMinutes != null ? `${formatMinutes(r.workedMinutes)} ชม.` : '-'}
                    </td>
                    <td>
                      <span className={`badge ${status.tone}`}>{status.label}</span>
                      {r.lateMinutes > 0 ? (
                        <span className="ms-1.5 text-xs text-[var(--color-ink-muted)] tnum">
                          {r.lateMinutes} นาที
                        </span>
                      ) : null}
                    </td>
                    <td className="text-xs">
                      {map ? (
                        <a
                          href={map}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--color-brand)] hover:underline"
                        >
                          เปิดแผนที่
                        </a>
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">ไม่มีพิกัด</span>
                      )}
                      {r.checkInAccuracy ? (
                        <span className="block text-[var(--color-ink-muted)] tnum">
                          ±{Math.round(Number(r.checkInAccuracy))} ม.
                        </span>
                      ) : null}
                      {/* ระยะจากที่ทำงานขึ้นเฉพาะบริษัทที่ตั้งพิกัดไว้ — นอกรัศมีติดสีส้มไว้ให้สังเกต */}
                      {r.checkInDistanceM != null ? (
                        <span
                          className={`block tnum ${
                            r.checkInOutside
                              ? 'text-[var(--color-warn)] font-medium'
                              : 'text-[var(--color-ink-muted)]'
                          }`}
                        >
                          ห่าง {formatDistance(r.checkInDistanceM)}
                          {r.checkInOutside ? ' (นอกพื้นที่)' : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-xs">
                      <span className="block">{r.checkInDevice ?? '-'}</span>
                      {r.checkInIp ? (
                        <span className="block text-[var(--color-ink-muted)] tnum">{r.checkInIp}</span>
                      ) : null}
                    </td>
                    <td className="text-xs text-[var(--color-ink-muted)]">
                      {r.source === 'manual' ? 'ฝ่ายบุคคลบันทึกให้' : (r.checkInNote ?? '-')}
                    </td>
                    {/* ลบรายการลงเวลาที่ผิด — เช่นกดเช็คอินซ้ำ หรือกดผิดวัน
                        เป็นการลบแบบกู้คืนได้และถูกบันทึกในบันทึกการใช้งาน */}
                    {canDelete ? (
                      <td className="text-end">
                        <DeleteRecordButton
                          type="attendance"
                          id={r.id}
                          name={`ลงเวลา ${formatDateTh(r.workDate)}`}
                        />
                      </td>
                    ) : null}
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
        unit="วัน"
      />
    </Card>
  );
}

function timeText(value) {
  return new Date(value).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Bangkok',
  });
}
