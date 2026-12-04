'use client';

import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Route, PlugZap, LoaderCircle, Save, Eye, EyeOff, X, Search } from 'lucide-react';
import { Card, StatusBadge } from '@/components/ui';
import { ROLES } from '@/lib/rbac';

/** งานเบื้องหลัง — ตรงกับ ROUTER_TASKS ใน lib/ai/router.js (ไฟล์นั้นใช้ prisma จึง import ฝั่งนี้ไม่ได้) */
const TASKS = {
  quotation: 'ร่างใบเสนอราคา',
  materials: 'จับคู่วัตถุดิบ',
  analysis: 'วิเคราะห์ข้อมูล',
  ocr: 'อ่านรูปบิล / เลขไมล์ (OCR)',
};

const CHAT_ROLES = Object.values(ROLES).filter((r) => !r.readOnly);

function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      disabled={disabled}
      className={`relative w-11 h-6 rounded-full shrink-0 transition-colors disabled:opacity-50 ${
        checked ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line-strong)]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
          checked ? 'start-[1.375rem]' : 'start-0.5'
        }`}
      />
    </button>
  );
}

/**
 * การ์ดตั้งค่า 9router — gateway แบบ OpenAI-compatible
 *
 * ขั้นตอนที่ตั้งใจให้ทำตามลำดับ: กรอกที่อยู่ + token → ทดสอบ (ดึงรายชื่อโมเดล) →
 * ติ๊กเลือกโมเดลที่จะโชว์ในแชต → เปิดใช้ → บันทึก
 * บันทึกครั้งเดียวทั้งการ์ด (ค่าตั้งค่า + รายการโมเดล) ผ่าน /api/settings/router
 */
export default function RouterSettingsCard({ initial }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [fallback, setFallback] = useState(initial.fallback);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [keyState, setKeyState] = useState(initial.apiKey);
  const [reveal, setReveal] = useState(false);
  const [models, setModels] = useState(initial.models);
  const [tasks, setTasks] = useState(initial.tasks ?? {});
  const [limits, setLimits] = useState(initial.limits ?? {});
  const [remote, setRemote] = useState(null);
  const [test, setTest] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(null);
  const [usage, setUsage] = useState(initial.usage);

  const selectedIds = useMemo(() => new Set(models.map((m) => m.modelId)), [models]);
  const shownRemote = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (remote ?? []).filter((id) => !q || id.toLowerCase().includes(q));
  }, [remote, filter]);

  function toggleRemote(id) {
    setModels((prev) =>
      prev.some((m) => m.modelId === id)
        ? prev.filter((m) => m.modelId !== id)
        : [...prev, { modelId: id, label: id, isDefault: false, vision: false, roles: [] }]
    );
  }

  function patchModel(id, patch) {
    setModels((prev) =>
      prev.map((m) => {
        if (patch.isDefault === true) {
          // ตัวตั้งต้นมีได้ตัวเดียว
          return m.modelId === id ? { ...m, ...patch } : { ...m, isDefault: false };
        }
        return m.modelId === id ? { ...m, ...patch } : m;
      })
    );
  }

  function toggleRole(id, role) {
    setModels((prev) =>
      prev.map((m) => {
        if (m.modelId !== id) return m;
        const roles = m.roles.includes(role) ? m.roles.filter((r) => r !== role) : [...m.roles, role];
        return { ...m, roles };
      })
    );
  }

  async function runTest() {
    setBusy('test');
    setTest(null);
    try {
      const res = await fetch('/api/settings/router/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ baseUrl, apiKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTest({ ok: false, error: data.error ?? 'ทดสอบไม่สำเร็จ' });
        return;
      }
      setTest(data.result);
      if (data.result.ok) {
        setRemote(data.result.models);
        toast.success(`เชื่อมต่อได้ · พบ ${data.result.models.length} โมเดล`);
      }
    } catch {
      setTest({ ok: false, error: 'ติดต่อเซิร์ฟเวอร์ไม่ได้' });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('save');
    try {
      const res = await fetch('/api/settings/router', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled, fallback, baseUrl, apiKey, tasks, limits, models }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      const r = data.router;
      setEnabled(r.enabled);
      setFallback(r.fallback);
      setBaseUrl(r.baseUrl ?? '');
      setApiKey('');
      setKeyState(r.apiKey);
      setModels(r.models);
      setTasks(r.tasks ?? {});
      setLimits(r.limits ?? {});
      setUsage(r.usage);
      toast.success('บันทึกค่า 9router แล้ว — มีผลทันที');
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function clearKey() {
    if (!confirm('ล้าง Token ของ 9router ที่บันทึกไว้? (ถ้ามีค่าใน .env จะกลับไปใช้ค่านั้น)')) return;
    setBusy('save');
    try {
      const res = await fetch('/api/settings/router', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled, fallback, baseUrl, apiKey: null, tasks, limits, models }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ล้างค่าไม่สำเร็จ');
        return;
      }
      setKeyState(data.router.apiKey);
      toast.success('ล้าง Token แล้ว');
    } finally {
      setBusy(null);
    }
  }

  const ready = enabled && models.length > 0;

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Route size={16} /> 9router — gateway แบบ OpenAI-compatible
        </span>
      }
      action={
        <StatusBadge
          status={ready ? 'success' : 'skipped'}
          label={ready ? `เปิดอยู่ · ${models.length} โมเดล` : enabled ? 'ยังไม่ได้เลือกโมเดล' : 'ปิดอยู่'}
        />
      }
    >
      <div className="space-y-5">
        {/* ---- เปิด/ปิด ---- */}
        <div className="flex items-start gap-3">
          <Switch checked={enabled} onChange={setEnabled} label="เปิดใช้ 9router" disabled={Boolean(busy)} />
          <div className="text-sm">
            <p className="font-medium">เปิดใช้ 9router</p>
            <p className="mt-0.5 text-[var(--color-ink-soft)]">
              ต้องเปิดตรงนี้เสมอ (ไม่มีค่าใน .env ให้ตั้งแทน) และต้องเลือกโมเดลอย่างน้อย 1 ตัว หน้าแชตจึงจะเห็นโมเดลของ 9router
            </p>
          </div>
        </div>

        {/* ---- การเชื่อมต่อ ---- */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="field">
            <label className="label flex items-center justify-between gap-2" htmlFor="router-base">
              <span>ที่อยู่ 9router</span>
              {initial.baseUrlEnv && !baseUrl ? (
                <span className="badge badge-neutral" title="ค่ามาจาก AI_ROUTER_BASE_URL ในไฟล์ .env">จาก .env</span>
              ) : null}
            </label>
            <input
              id="router-base"
              className="input font-mono text-xs"
              placeholder={initial.baseUrlEnv ?? 'http://host:20128'}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              autoComplete="off"
              spellCheck="false"
            />
            <p className="hint">ใส่หรือไม่ใส่ /v1 ท้ายก็ได้ ระบบเติมให้เอง</p>
          </div>

          <div className="field">
            <label className="label flex items-center justify-between gap-2" htmlFor="router-key">
              <span>Token ของ 9router</span>
              {keyState.source === 'env' ? (
                <span className="badge badge-neutral" title="ค่ามาจาก AI_ROUTER_API_KEY ในไฟล์ .env">จาก .env</span>
              ) : keyState.source === 'database' ? (
                <span className="badge badge-ok">บันทึกไว้แล้ว</span>
              ) : (
                <span className="badge badge-warn">ยังไม่ตั้งค่า</span>
              )}
            </label>
            <div className="relative">
              <input
                id="router-key"
                className="input pe-10 font-mono text-xs"
                type={reveal ? 'text' : 'password'}
                placeholder={keyState.display ?? 'sk-…'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck="false"
              />
              <button
                type="button"
                className="absolute inset-y-0 end-0 px-3 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                onClick={() => setReveal((v) => !v)}
                aria-label={reveal ? 'ซ่อน' : 'แสดง'}
              >
                {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <p className="hint">
              ส่งเป็น Authorization: Bearer · เข้ารหัส AES-256-GCM ก่อนบันทึก
              {keyState.source === 'database' ? (
                <>
                  {' · '}
                  <button type="button" className="text-[var(--color-danger)]" onClick={clearKey}>
                    ล้างค่า
                  </button>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary btn-sm" onClick={runTest} disabled={Boolean(busy)}>
            {busy === 'test' ? <LoaderCircle size={15} className="animate-spin" /> : <PlugZap size={15} />}
            ทดสอบการเชื่อมต่อ
          </button>
          {test ? (
            <span className={`text-sm ${test.ok ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'}`}>
              {test.ok ? `เชื่อมต่อได้ (${test.latencyMs} ms) · พบ ${test.models.length} โมเดล` : test.error}
            </span>
          ) : (
            <span className="text-xs text-[var(--color-ink-muted)]">
              เรียก GET /v1/models ด้วยค่าที่กรอกอยู่ (ยังไม่ต้องบันทึก)
            </span>
          )}
        </div>

        {/* ---- รายชื่อโมเดลจากเครื่อง 9router ---- */}
        {remote ? (
          <div className="rounded-lg border border-[var(--color-line)]">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--color-line)]">
              <Search size={14} className="text-[var(--color-ink-muted)]" />
              <input
                className="flex-1 bg-transparent text-sm outline-none"
                placeholder={`ค้นจาก ${remote.length} โมเดล แล้วติ๊กตัวที่จะโชว์ในแชต`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <ul className="max-h-56 overflow-y-auto divide-y divide-[var(--color-line)]">
              {shownRemote.map((id) => (
                <li key={id}>
                  <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-[var(--color-surface-muted)]">
                    <input type="checkbox" checked={selectedIds.has(id)} onChange={() => toggleRemote(id)} />
                    <span className="font-mono text-xs break-all">{id}</span>
                  </label>
                </li>
              ))}
              {shownRemote.length === 0 ? (
                <li className="px-3 py-3 text-sm text-[var(--color-ink-muted)]">ไม่พบโมเดลที่ตรงกับคำค้น</li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {/* ---- โมเดลที่เลือกไว้ ---- */}
        <div>
          <p className="text-sm font-medium mb-2">โมเดลที่โชว์ในหน้าแชต ({models.length})</p>
          {models.length === 0 ? (
            <p className="text-sm text-[var(--color-ink-muted)]">
              ยังไม่ได้เลือก — กด &ldquo;ทดสอบการเชื่อมต่อ&rdquo; แล้วติ๊กโมเดลจากรายการ
            </p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>ชื่อที่แสดง</th>
                    <th className="text-center">ตั้งต้น</th>
                    <th className="text-center">อ่านรูป</th>
                    <th>role ที่ใช้ได้ (ไม่ติ๊ก = ทุก role)</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.modelId}>
                      <td className="min-w-[12rem]">
                        <input
                          className="input h-8 text-sm"
                          value={m.label}
                          onChange={(e) => patchModel(m.modelId, { label: e.target.value })}
                          maxLength={120}
                        />
                        <span className="block mt-1 font-mono text-[0.6875rem] text-[var(--color-ink-muted)] break-all">
                          router:{m.modelId}
                        </span>
                      </td>
                      <td className="text-center">
                        <input
                          type="radio"
                          name="router-default"
                          checked={m.isDefault}
                          onChange={() => patchModel(m.modelId, { isDefault: true })}
                          aria-label="ตั้งเป็นโมเดลตั้งต้น"
                        />
                      </td>
                      <td className="text-center">
                        <input
                          type="checkbox"
                          checked={m.vision}
                          onChange={(e) => patchModel(m.modelId, { vision: e.target.checked })}
                          aria-label="รองรับรูป"
                        />
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {CHAT_ROLES.map((r) => (
                            <label key={r.key} className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={m.roles.includes(r.key)}
                                onChange={() => toggleRole(m.modelId, r.key)}
                              />
                              {r.labelTh}
                            </label>
                          ))}
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm px-2"
                          onClick={() => setModels((prev) => prev.filter((x) => x.modelId !== m.modelId))}
                          aria-label="เอาออก"
                        >
                          <X size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {models.some((m) => m.isDefault) ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm mt-1"
              onClick={() => setModels((prev) => prev.map((m) => ({ ...m, isDefault: false })))}
            >
              ไม่ตั้งตัวตั้งต้น (ให้หน้าแชตเปิดที่ Gemini Pro ตามเดิม)
            </button>
          ) : null}
        </div>

        {/* ---- สำรอง ---- */}
        <div className="flex items-start gap-3">
          <Switch checked={fallback} onChange={setFallback} label="สำรองไปโมเดลหลัก" disabled={Boolean(busy)} />
          <div className="text-sm">
            <p className="font-medium">สำรองไปโมเดลหลัก (Grok / Gemini)</p>
            <p className="mt-0.5 text-[var(--color-ink-soft)]">
              ถ้า 9router ปิดอยู่ ต่อไม่ติด token ใช้ไม่ได้ หรือผู้ใช้ชนเพดานรายวัน ระบบตอบด้วยโมเดลหลักแทนและแจ้งผู้ใช้
            </p>
          </div>
        </div>

        {/* ---- งานเบื้องหลัง ---- */}
        <div>
          <p className="text-sm font-medium">งานเบื้องหลัง</p>
          <p className="text-xs text-[var(--color-ink-muted)] mb-2">
            เลือกโมเดลบน 9router ให้งานที่ไม่มีหน้าแชต — ไม่เลือก = ใช้โมเดลเดิมของงานนั้น · งาน OCR ต้องเป็นโมเดลที่อ่านรูปได้
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.entries(TASKS).map(([key, label]) => {
              const current = tasks[key] ?? '';
              const orphan = current && !selectedIds.has(current);
              return (
                <div key={key} className="field">
                  <label className="label" htmlFor={`router-task-${key}`}>
                    {label}
                  </label>
                  <select
                    id={`router-task-${key}`}
                    className="select"
                    value={current}
                    onChange={(e) => setTasks((prev) => ({ ...prev, [key]: e.target.value }))}
                  >
                    <option value="">— ใช้โมเดลเดิม —</option>
                    {orphan ? <option value={current}>{current} (ไม่อยู่ในรายการที่เลือก)</option> : null}
                    {models.map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </div>

        {/* ---- เพดานรายวัน ---- */}
        <div>
          <p className="text-sm font-medium">เพดานต่อวัน (ครั้งต่อคน)</p>
          <p className="text-xs text-[var(--color-ink-muted)] mb-2">
            นับเฉพาะคำถามในหน้าแชตที่ส่งไป 9router · เว้นว่างหรือ 0 = ไม่จำกัด · นับรอบวันตามเวลาไทย
            {usage ? ` · วันนี้ใช้ไปแล้ว ${usage.requests} ครั้ง จาก ${usage.users} คน` : ''}
          </p>
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
            {CHAT_ROLES.map((r) => (
              <div key={r.key} className="field">
                <label className="label" htmlFor={`router-limit-${r.key}`}>
                  {r.labelTh}
                </label>
                <input
                  id={`router-limit-${r.key}`}
                  className="input tnum"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder="ไม่จำกัด"
                  value={limits[r.key] ?? ''}
                  onChange={(e) => setLimits((prev) => ({ ...prev, [r.key]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-primary" onClick={save} disabled={Boolean(busy)}>
            {busy === 'save' ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            บันทึกค่า 9router
          </button>
        </div>
      </div>
    </Card>
  );
}
