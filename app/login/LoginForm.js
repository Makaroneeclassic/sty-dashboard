'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, LoaderCircle, LogIn, ShieldAlert } from 'lucide-react';

export default function LoginForm({ turnstileSiteKey, turnstileProblem }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const turnstileRef = useRef(null);

  // Turnstile is only mounted when a site key exists, so local development
  // needs no Cloudflare account (lib/turnstile.js makes the same call).
  useEffect(() => {
    if (!turnstileSiteKey) return undefined;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
    return () => script.remove();
  }, [turnstileSiteKey]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);

    const turnstileToken = turnstileSiteKey
      ? turnstileRef.current?.querySelector('[name="cf-turnstile-response"]')?.value
      : undefined;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), password, turnstileToken }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'เข้าสู่ระบบไม่สำเร็จ');
        setBusy(false);
        window.turnstile?.reset();
        return;
      }

      router.replace(next);
      router.refresh();
    } catch {
      setError('ติดต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      {/* Mobile-only brand mark — the dark panel is hidden below lg. */}
      <div className="lg:hidden flex items-center gap-3 mb-8">
        <div className="w-10 h-10 rounded-lg bg-[var(--color-brand)] grid place-items-center font-bold text-white">
          อ
        </div>
        <div>
          <p className="font-semibold leading-tight">ระบบหลังบ้าน</p>
          <p className="text-xs text-[var(--color-ink-muted)]">Multi-Business System</p>
        </div>
      </div>

      <h1 className="text-2xl font-bold tracking-tight">เข้าสู่ระบบ</h1>
      <p className="mt-1.5 text-sm text-[var(--color-ink-soft)]">
        ใช้ชื่อผู้ใช้ หรืออีเมลบริษัทที่ได้รับคำเชิญ
      </p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-4">
        <div className="field">
          <label className="label" htmlFor="identifier">
            ชื่อผู้ใช้ หรืออีเมล
          </label>
          {/* type="text" ไม่ใช่ "email" — ผู้ใช้ระดับ owner ล็อกอินด้วยชื่อผู้ใช้สั้น ๆ ได้ */}
          <input
            id="identifier"
            type="text"
            className="input"
            placeholder="admin หรือ name@company.co.th"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck="false"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </div>

        <div className="field">
          <label className="label" htmlFor="password">
            รหัสผ่าน
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              className="input pe-10"
              placeholder="••••••••"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute inset-y-0 end-0 px-3 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
              aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        {turnstileSiteKey ? (
          <div ref={turnstileRef} className="cf-turnstile" data-sitekey={turnstileSiteKey} data-theme="auto" />
        ) : null}

        {/* ตั้งค่า Turnstile ไม่ครบ — ถ้าไม่บอกตรงนี้ ผู้ใช้จะเจอแค่ "กรุณายืนยันว่าคุณไม่ใช่บอท"
            โดยไม่มีกล่องให้กด แล้วเข้าระบบไม่ได้ทั้งบริษัทโดยไม่รู้สาเหตุ */}
        {turnstileProblem ? (
          <div className="rounded-lg border border-[var(--color-warn)]/30 bg-[var(--color-warn-soft)] px-3 py-2.5 text-xs leading-relaxed">
            <p className="flex items-start gap-2 font-medium text-[var(--color-warn)]">
              <ShieldAlert size={15} className="mt-0.5 shrink-0" />
              ระบบยืนยันตัวตน (Cloudflare Turnstile) ตั้งค่าไม่ครบ
            </p>
            <p className="mt-1 text-[var(--color-ink-soft)]">{turnstileProblem}</p>
          </div>
        ) : null}

        {error ? (
          <p className="flex items-start gap-2 text-sm text-[var(--color-danger)] bg-[var(--color-danger-soft)] border border-[var(--color-danger)]/20 rounded-lg px-3 py-2">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn btn-primary w-full" disabled={busy}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <LogIn size={16} />}
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </button>
      </form>

      <p className="mt-6 text-xs text-[var(--color-ink-muted)] leading-relaxed">
        ลืมรหัสผ่าน หรือยังไม่ได้รับคำเชิญ? ติดต่อฝ่ายบุคคลหรือผู้ดูแลระบบของบริษัท
        เนื่องจากระบบนี้ไม่เปิดให้สมัครสมาชิกด้วยตนเอง
      </p>
    </div>
  );
}
