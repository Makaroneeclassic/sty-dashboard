'use client';

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import { formatBaht, formatCompact } from '@/lib/thai';

/**
 * กราฟการเงิน — ใช้ร่วมกันระหว่างหน้าแรกและหน้าการเงิน
 *
 * ทุกกราฟใช้สีจากตัวแปรของระบบดีไซน์ ไม่ได้ตั้งสีเอง ยกเว้นสีในชุดข้อมูล
 * (เช่น สีหมวดค่าใช้จ่าย) ที่ถูกส่งมาพร้อมข้อมูลจาก lib/financial.js
 *
 * แกน Y ใช้ตัวเลขย่อ (1.2M) เพราะยอดเงินไทยมีหลักเยอะ ถ้าแสดงเต็มแกนจะกินพื้นที่
 * จนกราฟแบน ส่วน tooltip แสดงเต็มเสมอเพราะนั่นคือตอนที่คนอยากรู้ตัวเลขจริง
 */

const AXIS = { fontSize: 11, fill: 'var(--color-ink-muted)' };
const GRID = 'var(--color-line)';

function MoneyTooltip({ active, payload, label, suffix }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 shadow-lg text-xs">
      <p className="font-semibold mb-1">{label}</p>
      {payload
        .filter((p) => p.value != null)
        .map((p) => (
          <p key={p.dataKey} className="flex items-center justify-between gap-4 tnum">
            <span className="flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full inline-block"
                style={{ background: p.color ?? p.fill }}
              />
              {p.name}
            </span>
            <span>{suffix === '%' ? `${p.value}%` : formatBaht(p.value)}</span>
          </p>
        ))}
    </div>
  );
}

/** รายรับ–รายจ่าย–กำไร รายเดือน */
export function RevenueExpenseChart({ data, height = 260 }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
        <defs>
          <linearGradient id="gRevenue" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-brand)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--color-brand)" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="gExpense" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-danger)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--color-danger)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={52} />
        <Tooltip content={<MoneyTooltip />} />
        <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
        <Area
          type="monotone"
          dataKey="revenue"
          name="รายรับ"
          stroke="var(--color-brand)"
          strokeWidth={2}
          fill="url(#gRevenue)"
        />
        <Area
          type="monotone"
          dataKey="expense"
          name="รายจ่าย"
          stroke="var(--color-danger)"
          strokeWidth={2}
          fill="url(#gExpense)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** กำไรรายเดือน — แท่งเดียวเพราะติดลบได้ แท่งอ่านง่ายกว่าเส้นเมื่อข้ามศูนย์ */
export function ProfitChart({ data, height = 220 }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={52} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--color-surface-muted)' }} />
        <ReferenceLine y={0} stroke={GRID} />
        <Bar dataKey="profit" name="กำไรสุทธิ" radius={[3, 3, 0, 0]}>
          {data.map((d) => (
            <Cell
              key={d.key}
              fill={d.profit >= 0 ? 'var(--color-ok)' : 'var(--color-danger)'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** อัตรากำไรรายเดือน (%) */
export function MarginChart({ data, height = 200 }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis
          tick={AXIS}
          axisLine={false}
          tickLine={false}
          width={44}
          tickFormatter={(v) => `${v}%`}
        />
        <Tooltip content={<MoneyTooltip suffix="%" />} />
        <ReferenceLine y={0} stroke={GRID} />
        <Line
          type="monotone"
          dataKey="margin"
          name="อัตรากำไร"
          stroke="var(--color-brand)"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          activeDot={{ r: 4 }}
          connectNulls
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** วงกลมสัดส่วน — ใช้ทั้งกับรายได้ตามสายธุรกิจ และค่าใช้จ่ายตามหมวด */
export function SharePie({ data, height = 240, nameKey = 'label' }) {
  const total = data.reduce((s, d) => s + d.value, 0);

  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center">
      <ResponsiveContainer width="100%" height={height}>
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey={nameKey}
            innerRadius="55%"
            outerRadius="82%"
            paddingAngle={2}
            strokeWidth={0}
          >
            {data.map((d) => (
              <Cell key={d.key} fill={d.color} />
            ))}
          </Pie>
          <Tooltip content={<MoneyTooltip />} />
        </PieChart>
      </ResponsiveContainer>

      <ul className="space-y-1.5 text-sm">
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} />
            <span className="flex-1 min-w-0 truncate">{d[nameKey]}</span>
            <span className="tnum text-[var(--color-ink-muted)]">
              {total > 0 ? `${Math.round((d.value / total) * 100)}%` : '-'}
            </span>
            <span className="tnum font-medium w-24 text-end">
              {formatBaht(d.value, { decimals: 0 })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** แท่งนอน — อายุลูกหนี้ และลูกค้ารายใหญ่ */
export function HorizontalBars({ data, height = 200, colorKey = 'color', labelKey = 'label' }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} tickFormatter={formatCompact} />
        <YAxis
          type="category"
          dataKey={labelKey}
          tick={AXIS}
          axisLine={false}
          tickLine={false}
          width={110}
        />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--color-surface-muted)' }} />
        <Bar dataKey="value" name="ยอด" radius={[0, 3, 3, 0]} barSize={16}>
          {data.map((d, i) => (
            <Cell key={d.key ?? i} fill={d[colorKey] ?? 'var(--color-brand)'} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** รายรับแยกตามสายธุรกิจ ซ้อนกันรายเดือน */
const BUSINESS_SERIES = [
  { key: 'sales', name: 'เอกสารขาย', fill: '#1D4ED8' },
  { key: 'van', name: 'รถตู้', fill: '#0891B2' },
  { key: 'venue', name: 'เช่าสถานที่', fill: '#7C3AED' },
];

export function BusinessStackChart({ data, height = 240 }) {
  const series = BUSINESS_SERIES.filter((sr) => sr.key === 'sales' || (data ?? []).some((d) => Number(d[sr.key]) > 0));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={52} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--color-surface-muted)' }} />
        <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
        {/* แสดงเฉพาะสายที่มีรายได้จริงในช่วงนี้ — บริษัทที่ไม่ได้ทำธุรกิจนั้นจะไม่เห็นชื่อมันใน legend */}
        {series.map((sr, i) => (
          <Bar key={sr.key} dataKey={sr.key} stackId="rev" name={sr.name} fill={sr.fill} radius={i === series.length - 1 ? [3, 3, 0, 0] : undefined} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
