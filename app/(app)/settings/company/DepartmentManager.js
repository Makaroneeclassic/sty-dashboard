'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Building2, Check, LoaderCircle, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { isDisabledPermission } from '@/lib/rbac';

/** ทีมตัดต่อใช้กับโมดูลวิดีโอเท่านั้น — ปิดโมดูลอยู่ก็ไม่ต้องให้ติ๊ก */
const VIDEO_ENABLED = !isDisabledPermission('video.view');

/**
 * แผนกของบริษัท
 *
 * แผนกถูกอ้างจากสามที่ — ข้อมูลการจ้างของพนักงาน ฟอร์มเพิ่มพนักงานใหม่ และใบขอซื้อ
 * เดิมไม่มีหน้าไหนเพิ่มแผนกได้เลย ต้องไปเพิ่มในฐานข้อมูลเอง ตอนนี้เพิ่มที่นี่ที่เดียว
 * แล้วขึ้นครบทุกที่
 *
 * แก้ชื่อได้ในบรรทัดเลย ไม่ต้องเปิดกล่อง — การแก้ที่พบบ่อยที่สุดคือแก้คำผิดในชื่อ
 * ซึ่งไม่คุ้มกับการเปิดกล่องแล้วปิด
 */
export default function DepartmentManager({ companyId, canEdit }) {
  const router = useRouter();
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', code: '', isVideoTeam: false });
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/departments');
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดรายชื่อแผนกไม่สำเร็จ');
        return;
      }
      setRows(body.departments ?? []);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      setRows([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // owner/บริหารเห็นแผนกข้ามบริษัท คนอื่นเห็นแค่บริษัทตัวเอง — คั่นหัวข้อเฉพาะกรณีแรก
  const multiCompany = new Set((rows ?? []).map((r) => r.company?.id)).size > 1;

  /**
   * ชื่อบริษัทที่กำลังจะเพิ่มแผนกเข้าไป
   *
   * เขียนไว้ข้างปุ่มให้เห็นชัด ๆ เพราะหน้านี้แสดงแผนกของทุกบริษัทรวมกัน — ถ้าไม่บอก
   * คนกดจะไม่รู้ว่าแผนกใหม่จะไปอยู่ที่ไหน จนกว่าจะเพิ่มเสร็จแล้วเห็นมันโผล่ผิดที่
   */
  const targetCompany = (rows ?? []).find((r) => r.company?.id === companyId)?.company;

  async function add(event) {
    event.preventDefault();
    if (!draft.name.trim()) return;
    setBusy('add');
    try {
      const res = await fetch('/api/departments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...draft, companyId }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'เพิ่มแผนกไม่สำเร็จ');
        return;
      }
      toast.success('เพิ่มแผนกแล้ว');
      setDraft({ name: '', code: '', isVideoTeam: false });
      setAdding(false);
      await load();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function patch(id, data, successMessage) {
    setBusy(id);
    try {
      const res = await fetch(`/api/departments/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return false;
      }
      if (successMessage) toast.success(successMessage);
      await load();
      router.refresh();
      return true;
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove(row) {
    if (!confirm(`ลบแผนก "${row.name}"?`)) return;
    setBusy(row.id);
    try {
      const res = await fetch(`/api/departments/${row.id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        // ข้อความจากเซิร์ฟเวอร์บอกจำนวนคนที่ต้องย้ายก่อน จึงส่งต่อตรง ๆ
        toast.error(body.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ลบแผนกแล้ว');
      await load();
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card
      title={`แผนก (${rows?.length ?? 0})`}
      action={
        canEdit ? (
          <button className="btn btn-secondary btn-sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} /> เพิ่มแผนก
          </button>
        ) : null
      }
    >
      <p className="text-sm text-[var(--color-ink-soft)] mb-3 leading-relaxed">
        แผนกที่เพิ่มที่นี่จะขึ้นให้เลือกในข้อมูลการจ้างของพนักงาน ฟอร์มเพิ่มพนักงานใหม่ และใบขอซื้อ
      </p>

      {adding && canEdit ? (
        <form onSubmit={add} className="rounded-lg border border-[var(--color-line)] p-3 mb-3 space-y-3">
          {/* บอกให้ชัดว่าแผนกใหม่จะไปอยู่บริษัทไหน — เปลี่ยนได้จากช่องเลือกบริษัทด้านบน */}
          {targetCompany ? (
            <p className="flex items-center gap-1.5 text-xs text-[var(--color-ink-muted)]">
              <Building2 size={13} />
              เพิ่มเข้าบริษัท <span className="font-medium text-[var(--color-ink)]">{targetCompany.name}</span>
              {targetCompany.code ? <span className="font-mono">{targetCompany.code}</span> : null}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="dep-name">
                ชื่อแผนก <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="dep-name"
                className="input"
                placeholder="เช่น หน้าร้าน · คลังสินค้า · บัญชี"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                autoFocus
                required
              />
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="dep-code">รหัสแผนก (ไม่บังคับ)</label>
              <input
                id="dep-code"
                className="input"
                placeholder="เช่น HR"
                value={draft.code}
                onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value }))}
              />
            </div>
          </div>
          {VIDEO_ENABLED ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="w-4 h-4 accent-[var(--color-brand)]"
                checked={draft.isVideoTeam}
                onChange={(e) => setDraft((d) => ({ ...d, isVideoTeam: e.target.checked }))}
              />
              เป็นทีมตัดต่อ — พนักงานในแผนกนี้อัปโหลดวิดีโอได้โดยไม่ต้องให้สิทธิ์ทีละคน
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" disabled={busy === 'add' || !draft.name.trim()}>
              {busy === 'add' ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
              เพิ่มแผนก
            </button>
          </div>
        </form>
      ) : null}

      {rows === null ? (
        <p className="flex items-center justify-center gap-2 py-6 text-sm text-[var(--color-ink-muted)]">
          <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon="Users"
          title="ยังไม่ได้ตั้งแผนก"
          description="เพิ่มแผนกไว้ก่อน แล้วจึงกำหนดให้พนักงานแต่ละคนตอนบันทึกข้อมูลการจ้าง"
        />
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
            {/* คั่นหัวข้อเมื่อขึ้นบริษัทใหม่ — ทุกบริษัทมักตั้งชื่อแผนกเหมือนกัน
                ("ฝ่ายบุคคล" ทั้งคู่) ถ้าไม่คั่นไว้ รายการจะดูเหมือนข้อมูลซ้ำ */}
            {multiCompany && row.company?.id !== rows[index - 1]?.company?.id ? (
              <li className="pt-3 first:pt-0 text-xs font-semibold text-[var(--color-ink-muted)] flex items-center gap-1.5">
                <Building2 size={13} />
                {row.company?.name ?? 'ไม่ระบุบริษัท'}
                {row.company?.code ? <span className="font-mono font-normal">{row.company.code}</span> : null}
              </li>
            ) : null}
            <li
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2.5"
            >
              {editingId === row.id ? (
                <>
                  <input
                    className="input flex-1 min-w-48"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingId(null);
                      if (e.key === 'Enter' && editValue.trim()) {
                        patch(row.id, { name: editValue.trim() }, 'บันทึกชื่อแผนกแล้ว').then((done) => {
                          if (done) setEditingId(null);
                        });
                      }
                    }}
                    autoFocus
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={busy === row.id || !editValue.trim()}
                    onClick={async () => {
                      const done = await patch(row.id, { name: editValue.trim() }, 'บันทึกชื่อแผนกแล้ว');
                      if (done) setEditingId(null);
                    }}
                  >
                    <Check size={14} /> บันทึก
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                    ยกเลิก
                  </button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">
                      {row.name}
                      {row.code ? (
                        <span className="text-xs text-[var(--color-ink-muted)] ms-2 font-mono">{row.code}</span>
                      ) : null}
                      {VIDEO_ENABLED && row.isVideoTeam ? <span className="badge badge-info ms-2">ทีมตัดต่อ</span> : null}
                    </span>
                  </span>

                  <span className="inline-flex items-center gap-1 text-xs text-[var(--color-ink-muted)] tnum">
                    <Users size={13} /> {row.employeeCount} คน
                  </span>

                  {canEdit ? (
                    <>
                      {VIDEO_ENABLED ? (
                      <label className="flex items-center gap-1.5 text-xs" title="พนักงานในแผนกนี้อัปโหลดวิดีโอได้">
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-[var(--color-brand)]"
                          checked={row.isVideoTeam}
                          disabled={busy === row.id}
                          onChange={(e) =>
                            patch(row.id, { isVideoTeam: e.target.checked }, 'บันทึกแล้ว')
                          }
                        />
                        ทีมตัดต่อ
                      </label>
                      ) : null}
                      <button
                        className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                        onClick={() => {
                          setEditingId(row.id);
                          setEditValue(row.name);
                        }}
                        aria-label={`แก้ชื่อ ${row.name}`}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] disabled:opacity-40"
                        onClick={() => remove(row)}
                        disabled={busy === row.id}
                        aria-label={`ลบ ${row.name}`}
                        title={row.employeeCount > 0 ? 'ย้ายพนักงานออกก่อนจึงจะลบได้' : 'ลบแผนกนี้'}
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  ) : null}
                </>
              )}
            </li>
            </Fragment>
          ))}
        </ul>
      )}
    </Card>
  );
}
