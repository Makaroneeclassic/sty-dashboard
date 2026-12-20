'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  KeyRound,
  LoaderCircle,
  ShieldCheck,
  ShieldOff,
  ShieldPlus,
  RotateCcw,
  TriangleAlert,
  UserX,
  UserCheck,
  Eye,
  EyeOff,
  Link2,
} from 'lucide-react';
import { formatDateTimeTh } from '@/lib/thai';

/**
 * จัดการบัญชีผู้ใช้ของพนักงานคนนี้ — ตั้งรหัสผ่าน ระงับ/คืนสิทธิ์ และสิทธิ์รายฟีเจอร์
 *
 * รายชื่อสิทธิ์ทั้งหมดมาจากเซิร์ฟเวอร์ (catalogue) ไม่ได้ hardcode ไว้ที่นี่ —
 * เพิ่มฟีเจอร์ใหม่ในระบบแล้วหน้านี้เห็นเองโดยไม่ต้องแก้
 *
 * แต่ละสิทธิ์แสดง "ค่าตามตำแหน่ง" คู่กับค่าที่ใช้จริง คนตั้งค่าจึงเห็นทันทีว่า
 * อันไหนเป็นข้อยกเว้นที่ตั้งไว้ กับอันไหนเป็นค่าปกติของ role
 */
export default function AccountPanel({ employeeId }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/account`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดข้อมูลบัญชีไม่สำเร็จ');
        return;
      }
      setData(body);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId]);

  /**
   * เปิด/ปิดสิทธิ์หนึ่งข้อ — สลับให้เห็นทันที ไม่โหลดหน้าใหม่
   *
   * เดิมใช้ act() ร่วมกับปุ่มอื่น ซึ่งจบด้วย load() + router.refresh() ทั้งคู่ —
   * load() ตั้ง loading=true ทำให้ทั้งแผงหายไปแล้วขึ้น "กำลังโหลด…" ส่วน
   * router.refresh() ดึงหน้าจากเซิร์ฟเวอร์ใหม่ทั้งหน้า ผลคือกดสวิตช์ทีนึงกระพริบที
   * และระหว่างนั้นกดสวิตช์อื่นไม่ได้เลยเพราะ busy คุมทุกตัวพร้อมกัน
   *
   * ตรงนี้จึงแก้ค่าในหน่วยความจำก่อน แล้วค่อยยิงไปบันทึก ถ้าเซิร์ฟเวอร์ปฏิเสธ
   * ค่อยย้อนกลับพร้อมบอกเหตุผล — สิทธิ์เป็นข้อมูลที่แก้แล้วเห็นผลทันทีอยู่แล้ว
   * การรอเซิร์ฟเวอร์ตอบก่อนจึงไม่ได้ทำให้ถูกต้องขึ้น แต่ทำให้ใช้งานยากขึ้น
   */
  async function togglePermission(permission, next) {
    const previous = data;

    setData((current) => {
      if (!current?.account) return current;
      const rest = current.account.permissions.filter((p) => p.permission !== permission);
      return {
        ...current,
        account: {
          ...current.account,
          permissions: next ? [...rest, next] : rest,
        },
      };
    });

    try {
      const res = await fetch(`/api/employees/${employeeId}/account`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          next
            ? {
                action: 'setPermission',
                permission,
                effect: next.effect,
                scope: next.scope,
                reason: 'เปิด/ปิดสิทธิ์จากสวิตช์ในหน้าจัดการพนักงาน',
              }
            : { action: 'clearPermission', permission }
        ),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setData(previous);
        toast.error(body.error ?? 'บันทึกสิทธิ์ไม่สำเร็จ');
      }
    } catch {
      setData(previous);
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้ — ยังไม่ได้บันทึก');
    }
  }

  async function act(payload, successFallback = 'ทำรายการเรียบร้อย') {
    setBusy(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/account`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ทำรายการไม่สำเร็จ');
        return false;
      }
      toast.success(body.message ?? successFallback);
      if (body.note) toast(body.note, { icon: 'ℹ️' });
      await load();
      router.refresh();
      return true;
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6">
        <LoaderCircle size={15} className="animate-spin" /> กำลังโหลดข้อมูลบัญชี…
      </p>
    );
  }

  if (!data?.account?.hasAccount) {
    const reload = async () => {
      await load();
      router.refresh();
    };
    return (
      <div className="space-y-5">
        {data?.linkableUsers?.length ? (
          <LinkExistingForm employeeId={employeeId} users={data.linkableUsers} onLinked={reload} />
        ) : null}
        <CreateAccountForm
          employeeId={employeeId}
          suggestion={data?.suggestion}
          roles={data?.assignableRoles ?? []}
          onCreated={reload}
        />
      </div>
    );
  }

  const { account, catalogue } = data;

  return (
    <div className="space-y-5">
      <AccountStatus account={account} busy={busy} onAct={act} />
      <PasswordSection account={account} busy={busy} onAct={act} />
      <PermissionSection
        account={account}
        catalogue={catalogue}
        busy={busy}
        onAct={act}
        onToggle={togglePermission}
      />
    </div>
  );
}

// ---------- ผูกกับบัญชีที่มีอยู่แล้ว --------------------------------------------

/**
 * ผูกพนักงานคนนี้กับบัญชีเข้าระบบที่มีอยู่ก่อนแล้ว (เช่นบัญชีเจ้าของระบบ/แอดมินที่ใช้ล็อกอินอยู่)
 *
 * รายชื่อมาจากเซิร์ฟเวอร์ — มีแต่บัญชีที่ยังไม่ผูกกับใคร และคนกดมีสิทธิ์ผูกได้จริง
 */
function LinkExistingForm({ employeeId, users, onLinked }) {
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const picked = users.find((u) => u.id === userId);

  async function submit(event) {
    event.preventDefault();
    if (!picked) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ linkUserId: picked.id }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ผูกบัญชีไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ผูกบัญชีแล้ว');
      if (body.note) toast(body.note, { icon: 'ℹ️' });
      await onLinked();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-[var(--color-line)] p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Link2 size={15} /> ผูกกับบัญชีที่มีอยู่แล้ว
        </h3>
        <p className="text-sm text-[var(--color-ink-muted)] mt-1">
          ถ้าคนนี้มีบัญชีเข้าระบบอยู่แล้ว (เช่นบัญชีแอดมินที่ใช้ล็อกอิน) ให้เลือกผูกตรงนี้แทนการเปิดบัญชีใหม่ —
          รหัสผ่านและตำแหน่งสิทธิ์ของบัญชีนั้นยังเหมือนเดิม
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="field flex-1 min-w-56 mb-0">
          <label className="label" htmlFor="link-user">
            บัญชีที่ยังไม่ได้ผูกกับพนักงาน
          </label>
          <select id="link-user" className="select" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">— เลือกบัญชี —</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} · {u.username ?? u.email} · {u.roleLabel}
                {u.status === 'suspended' ? ' (ถูกระงับ)' : ''}
              </option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary btn-sm" disabled={busy || !picked}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Link2 size={15} />}
          ผูกบัญชีนี้
        </button>
      </div>
    </form>
  );
}

// ---------- สร้างบัญชีเข้าระบบ ------------------------------------------------

/** รหัสสุ่มที่อ่านออกและพิมพ์ไม่ผิด — ตัดอักษรที่สับสนกัน (0/O, 1/l/I) ทิ้ง */
function suggestPassword() {
  const letters = 'abcdefghijkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const pool = letters + upper + digits;
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  const body = [...bytes].map((n) => pool[n % pool.length]).join('');
  // การันตีว่ามีทั้งตัวอักษรและตัวเลข ไม่งั้นอาจสุ่มได้ตัวเลขล้วนแล้วโดนปฏิเสธ
  return `${upper[bytes[0] % upper.length]}${body}${digits[bytes[1] % digits.length]}`;
}

/**
 * ฟอร์มเปิดบัญชีเข้าระบบให้พนักงานที่ยังไม่มีบัญชี
 *
 * ตั้งรหัสผ่านให้ตรงนี้เลยแทนการส่งคำเชิญทางอีเมล เพราะระบบที่ติดตั้งส่วนใหญ่ยังไม่ได้
 * ตั้งค่า SMTP — ผู้ดูแลบอกรหัสกับพนักงานโดยตรง แล้วให้ไปเปลี่ยนเองที่หน้าข้อมูลของฉัน
 *
 * รายชื่อตำแหน่งมาจากเซิร์ฟเวอร์ (assignableRoles) หน้าจอจึงไม่ต้องรู้กติกาว่าใคร
 * ตั้งตำแหน่งอะไรให้ใครได้ — เซิร์ฟเวอร์ตรวจซ้ำอีกชั้นตอน POST อยู่แล้ว
 */
function CreateAccountForm({ employeeId, suggestion, roles, onCreated }) {
  const [email, setEmail] = useState(suggestion?.email ?? '');
  const [username, setUsername] = useState(suggestion?.username ?? '');
  const [role, setRole] = useState(roles[0]?.key ?? 'employee');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!roles.length) {
    return (
      <p className="flex items-start gap-2 text-sm text-[var(--color-ink-muted)] py-6">
        <TriangleAlert size={15} className="shrink-0 mt-0.5 text-[var(--color-warn)]" />
        พนักงานคนนี้ยังไม่มีบัญชีเข้าระบบ และสิทธิ์ของคุณยังเปิดบัญชีให้ไม่ได้ — ติดต่อเจ้าของระบบ
      </p>
    );
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          username: username.trim() || undefined,
          password,
          role,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'สร้างบัญชีไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'สร้างบัญชีเข้าระบบแล้ว');
      await onCreated();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-[var(--color-line)] p-4 space-y-4">
      <div>
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <ShieldPlus size={15} /> เปิดบัญชีเข้าระบบ
        </h3>
        <p className="text-sm text-[var(--color-ink-muted)] mt-1">
          พนักงานคนนี้ยังเข้าระบบไม่ได้ — ตั้งอีเมลและรหัสผ่านให้ แล้วแจ้งรหัสกับเจ้าตัวโดยตรง
          {suggestion?.fullName ? ` (${suggestion.fullName})` : ''}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field mb-0">
          <label className="label" htmlFor="acc-email">
            อีเมลเข้าระบบ <span className="text-[var(--color-danger)]">*</span>
          </label>
          <input
            id="acc-email"
            type="email"
            className="input"
            placeholder="somchai@company.co.th"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
            required
          />
          <p className="hint">ใช้เป็นชื่อเข้าระบบหลัก และเป็นที่ส่งการแจ้งเตือนของระบบ</p>
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="acc-username">
            ชื่อผู้ใช้ (ไม่บังคับ)
          </label>
          <input
            id="acc-username"
            className="input"
            placeholder="เช่น somchai.j"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
          />
          <p className="hint">a–z 0–9 . _ - ยาว 3–30 ตัว — ใช้เข้าระบบแทนอีเมลได้</p>
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="acc-role">
            ตำแหน่งสิทธิ์
          </label>
          <select id="acc-role" className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
          <p className="hint">ปรับสิทธิ์รายฟีเจอร์เพิ่มได้หลังสร้างบัญชีแล้ว</p>
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="acc-pass">
            รหัสผ่านตั้งต้น <span className="text-[var(--color-danger)]">*</span>
          </label>
          <div className="relative">
            <input
              id="acc-pass"
              type={show ? 'text' : 'password'}
              className="input pe-10"
              placeholder="อย่างน้อย 8 ตัวอักษร"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-ink-muted)]"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
            >
              {show ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm mt-2"
            onClick={() => {
              setPassword(suggestPassword());
              setShow(true);
            }}
          >
            <RotateCcw size={14} /> สุ่มรหัสให้
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--color-ink-muted)]">
          คัดลอกรหัสไปแจ้งพนักงานก่อนกดสร้าง — ระบบไม่แสดงรหัสนี้อีกหลังบันทึกแล้ว
        </p>
        <button className="btn btn-primary btn-sm" disabled={busy || password.length < 8 || !email.trim()}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <KeyRound size={15} />}
          สร้างบัญชีเข้าระบบ
        </button>
      </div>
    </form>
  );
}

// ---------- สถานะบัญชี -------------------------------------------------------

function AccountStatus({ account, busy, onAct }) {
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const suspended = account.status === 'suspended';
  const locked = account.lockedUntil && new Date(account.lockedUntil) > new Date();

  return (
    <section className="rounded-lg border border-[var(--color-line)] p-4">
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-3">
        <ShieldCheck size={15} /> สถานะบัญชี
      </h3>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 mb-4">
        <Row label="อีเมลเข้าระบบ" value={account.email} />
        <Row label="ชื่อผู้ใช้" value={account.username ?? '— (ใช้อีเมลเข้าระบบ)'} />
        <Row label="ตำแหน่งสิทธิ์" value={account.role} />
        <Row
          label="สถานะ"
          value={
            suspended ? (
              <span className="badge badge-danger">ถูกระงับ</span>
            ) : account.status === 'invited' ? (
              <span className="badge badge-info">รอยืนยันคำเชิญ</span>
            ) : (
              <span className="badge badge-ok">ใช้งานได้</span>
            )
          }
        />
        <Row
          label="เข้าระบบล่าสุด"
          value={account.lastLoginAt ? formatDateTimeTh(account.lastLoginAt) : 'ยังไม่เคยเข้า'}
        />
        <Row label="ยืนยันสองชั้น (2FA)" value={account.twoFactorEnabled ? 'เปิดอยู่' : 'ปิดอยู่'} />
      </dl>

      {locked ? (
        <p className="flex items-start gap-2 text-sm text-[var(--color-warn)] mb-3">
          <TriangleAlert size={15} className="shrink-0 mt-0.5" />
          บัญชีถูกล็อกชั่วคราวจากการใส่รหัสผิด {account.failedLoginCount} ครั้ง — ปลดล็อกได้ด้วยการตั้งรหัสผ่านใหม่
        </p>
      ) : null}

      {suspended ? (
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => onAct({ action: 'activate' })}
        >
          <UserCheck size={15} /> คืนสิทธิ์การใช้งาน
        </button>
      ) : asking ? (
        <div className="space-y-2">
          <div className="field">
            <label className="label" htmlFor="susp-reason">
              เหตุผลที่ระงับ <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="susp-reason"
              className="input"
              placeholder="เช่น ลาออกแล้ว / พักงานระหว่างตรวจสอบ"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="hint">ระงับแล้วผู้ใช้จะถูกตัดออกจากระบบทุกอุปกรณ์ทันที</p>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setAsking(false)}>
              ยกเลิก
            </button>
            <button
              className="btn btn-danger btn-sm"
              disabled={busy || !reason.trim()}
              onClick={async () => {
                const done = await onAct({ action: 'suspend', reason: reason.trim() });
                if (done) {
                  setAsking(false);
                  setReason('');
                }
              }}
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <UserX size={15} />}
              ยืนยันระงับบัญชี
            </button>
          </div>
        </div>
      ) : (
        <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => setAsking(true)}>
          <UserX size={15} /> ระงับบัญชี
        </button>
      )}
    </section>
  );
}

// ---------- รหัสผ่าน ---------------------------------------------------------

function PasswordSection({ account, busy, onAct }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);

  function suggest() {
    setPassword(suggestPassword());
    setShow(true);
  }

  return (
    <section className="rounded-lg border border-[var(--color-line)] p-4">
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-1">
        <KeyRound size={15} /> ตั้งรหัสผ่านใหม่
      </h3>
      <p className="text-sm text-[var(--color-ink-muted)] mb-3">
        {account.hasPassword
          ? 'ใช้เมื่อผู้ใช้ลืมรหัส หรือสงสัยว่าบัญชีหลุด — เซสชันเดิมทั้งหมดจะถูกตัดออก'
          : 'บัญชีนี้ยังไม่เคยตั้งรหัสผ่าน ตั้งให้แล้วผู้ใช้จะเข้าระบบได้ทันที'}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="field flex-1 min-w-56 mb-0">
          <label className="label" htmlFor="new-pass">
            รหัสผ่านใหม่
          </label>
          <div className="relative">
            <input
              id="new-pass"
              type={show ? 'text' : 'password'}
              className="input pe-10"
              placeholder="อย่างน้อย 8 ตัวอักษร"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-ink-muted)]"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
            >
              {show ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={suggest}>
          <RotateCcw size={14} /> สุ่มให้
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={busy || password.length < 8}
          onClick={async () => {
            const done = await onAct({ action: 'setPassword', password });
            if (done) setPassword('');
          }}
        >
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกรหัสผ่าน
        </button>
      </div>
      <p className="hint mt-2">
        คัดลอกรหัสไปแจ้งผู้ใช้ก่อนกดบันทึก — ระบบไม่แสดงรหัสนี้อีกหลังบันทึกแล้ว
      </p>
    </section>
  );
}

// ---------- สิทธิ์รายฟีเจอร์ --------------------------------------------------

function PermissionSection({ account, catalogue, busy, onAct, onToggle }) {
  const [editing, setEditing] = useState(null); // permission key ที่กำลังตั้งค่า
  const [effect, setEffect] = useState('grant');
  const [scope, setScope] = useState('own');
  const [reason, setReason] = useState('');
  const [openGroups, setOpenGroups] = useState(() => new Set(['money']));

  const overrides = new Map(account.permissions.map((p) => [p.permission, p]));

  function toggleGroup(key) {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function startEdit(key) {
    const current = overrides.get(key);
    const roleDefault = catalogue.roleDefaults[key];
    setEditing(key);
    setEffect(current?.effect ?? (roleDefault === false ? 'grant' : 'deny'));
    setScope(current?.scope ?? (roleDefault === false ? 'own' : roleDefault));
    setReason(current?.reason ?? '');
  }

  return (
    <section className="rounded-lg border border-[var(--color-line)] p-4">
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-1">
        <ShieldPlus size={15} /> สิทธิ์เข้าถึงรายฟีเจอร์
      </h3>
      <p className="text-sm text-[var(--color-ink-muted)] mb-1">
        ปกติสิทธิ์มาจากตำแหน่ง <strong>{account.role}</strong> ตั้งตรงนี้เมื่อคนนี้ต้องต่างจากคนอื่นในตำแหน่งเดียวกัน
      </p>
      <p className="text-xs text-[var(--color-ink-muted)] mb-4">
        การตัดสิทธิ์ชนะการให้สิทธิ์เสมอ · การเปลี่ยนมีผลกับผู้ใช้คนนี้ในรอบต่ออายุเซสชันถัดไป
      </p>

      {account.permissions.length > 0 ? (
        <div className="mb-4">
          <p className="text-xs font-semibold mb-2">
            ข้อยกเว้นที่ตั้งไว้ ({account.permissions.length})
          </p>
          <ul className="space-y-1.5">
            {account.permissions.map((p) => (
              <li
                key={p.permission}
                className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--color-surface-muted)] px-3 py-2 text-sm"
              >
                {p.effect === 'deny' ? (
                  <ShieldOff size={14} className="text-[var(--color-danger)] shrink-0" />
                ) : (
                  <ShieldPlus size={14} className="text-[var(--color-ok)] shrink-0" />
                )}
                <span className="font-medium">{catalogue.labels[p.permission] ?? p.permission}</span>
                <span className="badge badge-neutral">
                  {p.effect === 'deny' ? 'ตัดสิทธิ์' : `ให้สิทธิ์ · ${catalogue.scopes[p.scope] ?? p.scope}`}
                </span>
                <span className="text-xs text-[var(--color-ink-muted)] flex-1 min-w-32 truncate">
                  {p.reason}
                </span>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => onAct({ action: 'clearPermission', permission: p.permission })}
                >
                  คืนค่าตามตำแหน่ง
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-2">
        {catalogue.groups.map((group) => {
          const open = openGroups.has(group.key);
          const changed = group.items.filter((k) => overrides.has(k)).length;
          return (
            <div key={group.key} className="border border-[var(--color-line)] rounded-md">
              <button
                type="button"
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium"
                onClick={() => toggleGroup(group.key)}
              >
                <span>
                  {group.label}
                  {changed > 0 ? (
                    <span className="badge badge-warn ms-2">{changed} ข้อยกเว้น</span>
                  ) : null}
                </span>
                <span className="text-[var(--color-ink-muted)]">{open ? '−' : '+'}</span>
              </button>

              {open ? (
                <ul className="border-t border-[var(--color-line)] divide-y divide-[var(--color-line)]">
                  {group.items.map((key) => {
                    const roleDefault = catalogue.roleDefaults[key];
                    const override = overrides.get(key);
                    const effective = override
                      ? override.effect === 'deny'
                        ? false
                        : override.scope
                      : roleDefault;

                    return (
                      <li key={key} className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {/* สวิตช์บอกสถานะจริงในตัวเอง — เขียวคือเข้าถึงได้ เทาคือเข้าไม่ได้
                              กดเปิด/ปิดได้ทันทีโดยไม่ต้องเข้าเมนูตั้งค่า ส่วนการเลือก
                              ขอบเขต (ทั้งบริษัท/เฉพาะของตัวเอง) ยังอยู่ในปุ่ม "ตั้งค่า" */}
                          <PermissionToggle
                            on={effective !== false}
                            label={catalogue.labels[key] ?? key}
                            onToggle={() =>
                              /**
                               * กลับไปใช้ค่าปกติของ role ได้เมื่อผลลัพธ์ที่ต้องการ
                               * ตรงกับค่าปกติอยู่แล้ว — จะได้ไม่สะสมข้อยกเว้นที่ไม่ได้
                               * เปลี่ยนอะไร แล้วป้าย "ข้อยกเว้น" บวมขึ้นโดยเปล่าประโยชน์
                               */
                              effective === false
                                ? onToggle(
                                    key,
                                    roleDefault === false
                                      ? { permission: key, effect: 'grant', scope: 'own' }
                                      : null
                                  )
                                : onToggle(
                                    key,
                                    roleDefault === false
                                      ? null
                                      : { permission: key, effect: 'deny', scope: null }
                                  )
                            }
                          />

                          <span className="text-sm flex-1 min-w-40">
                            {catalogue.labels[key] ?? key}
                            <span className="block text-xs text-[var(--color-ink-muted)] font-mono">
                              {key}
                            </span>
                          </span>

                          <span
                            className={`badge ${
                              effective === false ? 'badge-neutral' : 'badge-ok'
                            }`}
                            title="สิทธิ์ที่ใช้จริงตอนนี้"
                          >
                            {effective === false ? 'ไม่มีสิทธิ์' : catalogue.scopes[effective] ?? effective}
                          </span>

                          {override ? (
                            <span className="badge badge-warn">ตั้งไว้เอง</span>
                          ) : (
                            <span className="text-xs text-[var(--color-ink-muted)]">ตามตำแหน่ง</span>
                          )}

                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => (editing === key ? setEditing(null) : startEdit(key))}
                          >
                            {editing === key ? 'ปิด' : 'ตั้งค่า'}
                          </button>
                        </div>

                        {editing === key ? (
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <div className="field mb-0">
                              <label className="label">ผลของการตั้งค่า</label>
                              <select
                                className="select"
                                value={effect}
                                onChange={(e) => setEffect(e.target.value)}
                              >
                                <option value="grant">ให้สิทธิ์เพิ่ม</option>
                                <option value="deny">ตัดสิทธิ์ออก</option>
                              </select>
                            </div>

                            {effect === 'grant' ? (
                              <div className="field mb-0">
                                <label className="label">ขอบเขต</label>
                                <select
                                  className="select"
                                  value={scope}
                                  onChange={(e) => setScope(e.target.value)}
                                >
                                  {Object.entries(catalogue.scopes).map(([k, v]) => (
                                    <option key={k} value={k}>
                                      {v}
                                    </option>
                                  ))}
                                </select>
                                {/* "ทุกบริษัท" ของแต่ละสิทธิ์ให้ผลไม่เหมือนกัน — บอกไว้ตรงนี้
                                    เพราะเป็นจุดเดียวที่คนตั้งสิทธิ์กำลังตัดสินใจเรื่องนี้อยู่ */}
                                {scope === 'all' && catalogue.scopeNotes?.[key] ? (
                                  <p className="hint">{catalogue.scopeNotes[key]}</p>
                                ) : null}
                              </div>
                            ) : null}

                            <div className="field mb-0 sm:col-span-2">
                              <label className="label">
                                เหตุผล <span className="text-[var(--color-danger)]">*</span>
                              </label>
                              <input
                                className="input"
                                placeholder="เช่น ดูแลงานบัญชีของบริษัทแทนหัวหน้าที่ลาคลอด"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                              />
                            </div>

                            <div className="sm:col-span-2 flex justify-end gap-2">
                              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                                ยกเลิก
                              </button>
                              <button
                                className="btn btn-primary btn-sm"
                                disabled={busy || !reason.trim()}
                                onClick={async () => {
                                  const done = await onAct({
                                    action: 'setPermission',
                                    permission: key,
                                    effect,
                                    scope: effect === 'grant' ? scope : null,
                                    reason: reason.trim(),
                                  });
                                  if (done) setEditing(null);
                                }}
                              >
                                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                                บันทึก
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)] shrink-0">{label}</dt>
      <dd className="text-end">{value ?? '-'}</dd>
    </div>
  );
}

/**
 * สวิตช์เปิด–ปิดสิทธิ์หนึ่งข้อ
 *
 * เห็นได้ในแวบเดียวว่าฟีเจอร์ไหนเข้าถึงได้ (เขียว/ก้านขวา) และฟีเจอร์ไหนไม่ได้
 * (เทา/ก้านซ้าย) — เดิมต้องอ่านป้ายข้อความทีละบรรทัดถึงจะรู้
 *
 * ใช้ <button role="switch"> ไม่ใช่ <input type="checkbox"> ที่แต่งหน้าตา เพราะ
 * ต้องการให้โปรแกรมอ่านหน้าจอประกาศว่าเป็นสวิตช์และบอกสถานะเปิด/ปิดได้ถูกต้อง
 */
/**
 * สวิตช์เปิด/ปิดสิทธิ์
 *
 * ไม่มี disabled ระหว่างบันทึก — การบันทึกเกิดเบื้องหลังและค่าที่เห็นสลับไปแล้ว
 * คนตั้งสิทธิ์มักกดหลายข้อรวดเดียว การล็อกสวิตช์ทุกตัวจนกว่าตัวก่อนหน้าจะบันทึกเสร็จ
 * ทำให้ต้องกดทีละครั้งแล้วรอ ซึ่งช้ากว่าการทำงานจริงมาก
 */
function PermissionToggle({ on, label, onToggle }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${on ? 'ปิด' : 'เปิด'}สิทธิ์ ${label}`}
      title={on ? 'เข้าถึงได้ — กดเพื่อปิด' : 'เข้าไม่ได้ — กดเพื่อเปิด'}
      onClick={onToggle}
      className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${
        on ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line-strong)]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
          on ? 'start-[1.375rem]' : 'start-0.5'
        }`}
      />
    </button>
  );
}
