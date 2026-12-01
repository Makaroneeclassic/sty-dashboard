import { Suspense } from 'react';
import { turnstileStatus } from '@/lib/turnstile';
import LoginForm from './LoginForm';

export const metadata = { title: 'เข้าสู่ระบบ' };

export default function LoginPage() {
  // อ่านสถานะทั้งชุด ไม่ใช่แค่ site key — ถ้าตั้งค่าไม่ครบ หน้าล็อกอินต้องบอกว่า
  // ต้องแก้อะไร แทนที่จะขึ้น "กรุณายืนยันว่าคุณไม่ใช่บอท" โดยไม่มีกล่องให้กด
  const { siteKey, problem } = turnstileStatus();

  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
      {/* Brand panel — hidden on phones so the form gets the whole screen. */}
      <section className="hidden lg:flex flex-col justify-between p-12 bg-[#0f172a] text-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#1d4ed8] grid place-items-center font-bold text-lg">
            อ
          </div>
          <div>
            <p className="font-semibold leading-tight">ระบบหลังบ้าน</p>
            <p className="text-xs text-slate-400">Multi-Business System</p>
          </div>
        </div>

        <div className="max-w-md">
          <h1 className="text-3xl font-bold leading-snug tracking-tight">
            จัดการทุกบริษัท
            <br />
            ในที่เดียว
          </h1>
          <p className="mt-4 text-slate-400 leading-relaxed">
            บุคคล · การเงิน · คลังสินค้า · ฝ่ายตัดต่อ · สถานที่ให้เช่า · เอเจนซี่
            พร้อมเชื่อมต่อระบบปิ่นโตและรถตู้ที่ใช้งานอยู่แล้ว
          </p>

          <ul className="mt-8 space-y-3 text-sm text-slate-300">
            {[
              'ปฏิทินหน้าแรก แสดงวันหยุดและวันลาของทีม',
              'ยื่นลา–อนุมัติ พร้อมวันคงเหลืออัตโนมัติ',
              'แจ้งเตือนเข้ากลุ่ม LINE ด้วย Flex Message',
            ].map((item) => (
              <li key={item} className="flex gap-3">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#60a5fa] shrink-0" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-slate-500">
          ระบบนี้เป็นระบบภายใน เข้าใช้งานได้เฉพาะผู้ที่ได้รับคำเชิญเท่านั้น
        </p>
      </section>

      <section className="flex items-center justify-center p-6 sm:p-12 bg-[var(--color-page)]">
        {/* LoginForm reads ?next= with useSearchParams, which opts the subtree
            out of prerendering — the Suspense boundary keeps the rest static. */}
        <Suspense fallback={<div className="w-full max-w-sm h-80 skeleton" />}>
          <LoginForm turnstileSiteKey={siteKey} turnstileProblem={problem} />
        </Suspense>
      </section>
    </main>
  );
}
