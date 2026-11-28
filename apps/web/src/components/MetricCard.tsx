import type { ReactNode } from 'react';

interface MetricCardProps {
  label: string;
  value: string | number;
  hint?: string;
  accent?: 'cyan' | 'emerald' | 'amber' | 'crimson' | 'neutral';
  icon?: ReactNode;
}

const ACCENT_MAP: Record<NonNullable<MetricCardProps['accent']>, string> = {
  cyan: 'text-[#22D3EE] border-[#22D3EE]/25 bg-[#22D3EE]/5',
  emerald: 'text-[#10B981] border-[#10B981]/25 bg-[#10B981]/5',
  amber: 'text-[#F59E0B] border-[#F59E0B]/25 bg-[#F59E0B]/5',
  crimson: 'text-[#F43F5E] border-[#F43F5E]/25 bg-[#F43F5E]/5',
  neutral: 'text-[#E6EDF3] border-[#1F2937] bg-[#11161D]',
};

export function MetricCard({
  label,
  value,
  hint,
  accent = 'neutral',
  icon,
}: MetricCardProps) {
  return (
    <div className="rounded-lg border border-[#1F2937] bg-[#161D27] px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-[#8B949E]">
          {label}
        </span>
        {icon ? (
          <span
            className={`inline-flex h-6 w-6 items-center justify-center rounded border ${ACCENT_MAP[accent]}`}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 text-xl font-semibold tracking-tight text-[#E6EDF3] tabular-nums">
        {value}
      </div>
      {hint ? (
        <div className="mt-0.5 truncate text-xs text-[#8B949E] tabular-nums">{hint}</div>
      ) : null}
    </div>
  );
}
