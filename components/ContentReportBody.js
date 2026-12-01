import { typeLabel } from '@/lib/content-ai-shared';
import { CopyTextButton, SaveImageButton } from './ContentReportTools';
import SceneShots from './SceneShots';

/**
 * เนื้อหารายงาน AI คอนเทนต์ TikTok — ใช้ทั้งหน้าในระบบและหน้าลิงก์แชร์สาธารณะ (/ct/<token>)
 * แต่ละไอเดียเป็นกล่อง data-capture บันทึกเป็นภาพแยกใบได้
 */
/**
 * @param imageBase   ปลายทางภาพตัวอย่างช็อต (ต่อท้ายด้วย slot) — ในระบบหรือของลิงก์แชร์
 * @param canGenerate แสดงปุ่มสร้างภาพ (เฉพาะในระบบ)
 */
export default function ContentReportBody({ report, customTypes, slug = 'content', imageBase, canGenerate = false }) {
  const plan = report.plan ?? {};
  return (
    <div className="space-y-4 text-sm">
      <section className="rounded-xl bg-[#fff0f3] dark:bg-[#2a171c] px-4 py-3 print-avoid-break">
        <p className="font-semibold">ภาพรวมเทรนด์</p>
        <p className="mt-1 leading-relaxed">{plan.trend_summary}</p>
      </section>

      {plan.trends?.length ? (
        <section className="card card-body space-y-2 print-avoid-break">
          <p className="font-semibold">เทรนด์ที่ธุรกิจนี้ใช้ได้</p>
          {plan.trends.map((t, i) => (
            <div key={i} className="border-s-[3px] border-[#11b3ad] ps-3">
              <p>
                <span className={`badge me-1.5 ${t.urgency === 'ทำวันนี้' ? 'badge-danger' : 'badge-neutral'}`}>{t.urgency}</span>
                <strong>{t.name}</strong>
              </p>
              <p>{t.what_it_is}</p>
              <p className="text-[var(--color-ink-muted)]">→ {t.fit_for_business}</p>
            </div>
          ))}
        </section>
      ) : null}

      <section className="space-y-3">
        <p className="font-semibold">คอนเทนต์ที่ควรทำ</p>
        {(plan.ideas ?? []).map((i, n) => (
          <article key={n} data-capture className="card card-body space-y-1.5 print-avoid-break">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="flex flex-wrap gap-1.5">
                <span className="badge badge-neutral">#{n + 1}</span>
                <span className="badge badge-info">{typeLabel(i.content_type, customTypes)}</span>
                {i.trend_used && i.trend_used !== 'ไม่อิงเทรนด์' ? <span className="badge badge-warn">🔥 {i.trend_used}</span> : null}
              </p>
              <SaveImageButton filename={`${slug}-idea-${n + 1}.png`} label="ภาพ" className="btn btn-ghost btn-sm" />
            </div>
            <h3 className="font-semibold text-base">{i.title}</h3>
            <p className="font-medium">🪝 {i.hook}</p>
            {i.scenes?.length ? (
              <SceneShots reportId={report.id} ideaIdx={n} scenes={i.scenes} images={plan.scene_images} imageBase={imageBase} canGenerate={canGenerate} />
            ) : null}
            {i.on_screen_text ? (
              <p>
                <strong>ข้อความบนจอ:</strong> {i.on_screen_text}
              </p>
            ) : null}
            <p>
              <strong>แคปชัน:</strong> {i.caption}
            </p>
            {i.hashtags?.length ? <p className="text-[var(--color-brand)]">{i.hashtags.join(' ')}</p> : null}
            <p>
              <strong>CTA:</strong> {i.cta}
            </p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {[i.length_sec ? `${i.length_sec} วินาที` : null, i.best_post_time ? `โพสต์ช่วง ${i.best_post_time}` : null].filter(Boolean).join(' · ')}
            </p>
            <p className="text-[var(--color-ink-muted)]">เหตุผล: {i.why}</p>
            <CopyTextButton text={`${i.caption}\n\n${(i.hashtags ?? []).join(' ')}`} label="คัดลอกแคปชัน + แฮชแท็ก" />
          </article>
        ))}
      </section>

      {plan.tip_of_day ? <p className="rounded-xl bg-[#fff0f3] dark:bg-[#2a171c] px-4 py-3 print-avoid-break">💡 {plan.tip_of_day}</p> : null}

      {Array.isArray(report.sources) && report.sources.length ? (
        <section className="text-xs text-[var(--color-ink-muted)]">
          <p className="font-semibold">แหล่งข้อมูลเทรนด์ (จาก Google Search)</p>
          <ul className="mt-1 space-y-0.5">
            {report.sources.slice(0, 10).map((s, k) => (
              <li key={k}>
                <a href={s.uri} target="_blank" rel="noopener noreferrer" className="text-[#11b3ad] hover:underline">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-xs text-[var(--color-ink-muted)]">
        เทรนด์สรุปจากผลค้น Google โดย AI ไม่ใช่ข้อมูลจาก TikTok โดยตรง — เปิดดู TikTok Creative Center ประกอบก่อนถ่ายจริง
      </p>
    </div>
  );
}
