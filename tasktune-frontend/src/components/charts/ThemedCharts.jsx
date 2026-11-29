/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from 'react';
import { useTheme } from '../../contexts/ThemeContext';

const DEFAULT_THEME = {
  surface: '#111111',
  bg: '#0A0A0A',
  border: '#1F1F23',
  borderLight: '#2E2E35',
  textPrimary: '#FAFAFA',
  textSecondary: '#B4B4BE',
  textMuted: '#8E8E9E',
  orange: '#F97316',
  success: '#22C55E',
  warning: '#EAB308',
  danger: '#EF4444',
  info: '#3B82F6',
  palette: ['#F97316', '#3B82F6', '#10B981', '#8B5CF6', '#EC4899', '#06B6D4', '#F59E0B', '#EF4444'],
};

function readCssTokens() {
  if (typeof window === 'undefined' || !document?.documentElement) return DEFAULT_THEME;
  const styles = getComputedStyle(document.documentElement);
  const val = (name, fallback) => styles.getPropertyValue(name)?.trim() || fallback;
  return {
    surface: val('--color-surface', DEFAULT_THEME.surface),
    bg: val('--color-bg', DEFAULT_THEME.bg),
    border: val('--color-border', DEFAULT_THEME.border),
    borderLight: val('--color-border-light', DEFAULT_THEME.borderLight),
    textPrimary: val('--color-text-primary', DEFAULT_THEME.textPrimary),
    textSecondary: val('--color-text-secondary', DEFAULT_THEME.textSecondary),
    textMuted: val('--color-text-muted', DEFAULT_THEME.textMuted),
    orange: val('--color-orange', DEFAULT_THEME.orange),
    success: val('--color-success', DEFAULT_THEME.success),
    warning: val('--color-warning', DEFAULT_THEME.warning),
    danger: val('--color-danger', DEFAULT_THEME.danger),
    info: val('--color-info', DEFAULT_THEME.info),
    palette: [
      val('--chart-1', DEFAULT_THEME.palette[0]),
      val('--chart-2', DEFAULT_THEME.palette[1]),
      val('--chart-3', DEFAULT_THEME.palette[2]),
      val('--chart-4', DEFAULT_THEME.palette[3]),
      val('--chart-5', DEFAULT_THEME.palette[4]),
      val('--chart-6', DEFAULT_THEME.palette[5]),
      val('--chart-7', DEFAULT_THEME.palette[6]),
      val('--chart-8', DEFAULT_THEME.palette[7]),
    ],
  };
}

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  const [tokens, setTokens] = useState(readCssTokens);

  useEffect(() => {
    const id = requestAnimationFrame(() => setTokens(readCssTokens()));
    return () => cancelAnimationFrame(id);
  }, [resolvedTheme]);

  return tokens;
}

export function ThemedTooltip({ active, payload, label, valueSuffix = '' }) {
  if (!active || !Array.isArray(payload) || payload.length === 0) return null;
  const row = payload[0]?.payload || {};
  const heading = row.fullName || row.employee_name || row.deptFull || label || payload[0]?.name || '';

  return (
    <div
      className="rounded-xl px-3.5 py-2.5 shadow-xl border text-xs backdrop-blur-sm"
      style={{
        backgroundColor: 'var(--color-surface)',
        borderColor: 'var(--color-border-light)',
        color: 'var(--color-text-primary)',
      }}
    >
      {heading && (
        <p className="font-semibold mb-1.5" style={{ color: 'var(--color-text-primary)' }}>
          {heading}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const swatch = entry.color || entry.payload?.color || 'var(--color-orange)';
          const name = entry.name || entry.dataKey || 'Value';
          const value = entry.value ?? 0;
          return (
            <div key={`${name}-${idx}`} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5" style={{ color: 'var(--color-text-secondary)' }}>
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: swatch }} />
                <span>{name}</span>
              </span>
              <span className="font-semibold tabular-nums" style={{ color: 'var(--color-text-primary)' }}>
                {value}
                {valueSuffix}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ThemedLegend({ payload }) {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-xs">
      {payload.map((entry, i) => (
        <div key={`${entry.value}-${i}`} className="flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-sm shrink-0"
            style={{ backgroundColor: entry.color || 'var(--color-orange)' }}
          />
          <span style={{ color: 'var(--color-text-secondary)' }}>{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

function clampPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function formatShortLabel(name, maxLen = 11) {
  const clean = String(name || 'Unknown').trim();
  if (!clean) return 'Unknown';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
  const firstPlusInitial = `${parts[0]} ${parts[1][0]}.`;
  return firstPlusInitial.length <= maxLen ? firstPlusInitial : parts[0];
}

export function toRadarData(employeesSummary = []) {
  if (!Array.isArray(employeesSummary)) return [];
  return employeesSummary.slice(0, 8).map((e) => {
    const total = Number(e?.total_tasks || 0);
    const completion = clampPct(e?.avg_completion);
    const onTimeRaw = Number(e?.on_time_tasks || 0);
    const completed = e?.completed_tasks !== undefined ? Number(e.completed_tasks) : null;

    let onTime = 0;
    if (total > 0) {
      if (completed !== null) {
        // Weight completed tasks fully and non-overdue in-progress tasks proportionally to completion progress
        const inProgressOnTime = Math.max(0, onTimeRaw - completed);
        const weighted = completed + inProgressOnTime * (completion / 100);
        onTime = clampPct((weighted / total) * 100);
      } else if (completion > 0) {
        onTime = clampPct((onTimeRaw / total) * (50 + completion * 0.5));
      } else {
        onTime = 0;
      }
    }

    return {
      name: formatShortLabel(e?.employee_name, 10),
      fullName: e?.employee_name || 'Unknown',
      completion,
      onTime,
      tasks: total,
    };
  });
}

export function buildReportChartSets(report) {
  const empSummary = Array.isArray(report?.employees_summary) ? report.employees_summary : [];
  const rawChartData = Array.isArray(report?.chart_data) ? report.chart_data : [];

  const barData = rawChartData.length > 0
    ? rawChartData.map((row) => ({
        ...row,
        dept: formatShortLabel(row.dept || row.name || 'Item', 12),
        deptFull: row.fullName || row.dept || row.name || 'Item',
        score: clampPct(row.score),
        late: Number(row.late || 0),
        tasks: Number(row.tasks || 0),
      }))
    : empSummary.map((e) => ({
        dept: formatShortLabel(e.employee_name, 12),
        fullName: e.employee_name || 'Unknown',
        score: clampPct(e.avg_completion),
        tasks: Number(e.total_tasks || 0),
        late: Number(e.late_tasks || 0),
      }));

  const pieData = empSummary.map((e) => ({
    name: formatShortLabel(e.employee_name, 14),
    fullName: e.employee_name || 'Unknown',
    value: Number(e.total_tasks || 0),
  }));

  const statusCounts = {};
  empSummary.forEach((e) => {
    const key = e.at_risk ? 'At Risk' : 'On Track';
    statusCounts[key] = (statusCounts[key] || 0) + 1;
  });
  const statusPieData = Object.entries(statusCounts).map(([name, value]) => ({ name, value }));

  const radarData = toRadarData(empSummary);

  const areaData = empSummary.map((e) => {
    const total = Number(e.total_tasks || 0);
    return {
      name: formatShortLabel(e.employee_name, 12),
      fullName: e.employee_name || 'Unknown',
      completion: clampPct(e.avg_completion),
      onTimePct: total > 0 ? clampPct((Number(e.on_time_tasks || 0) / total) * 100) : 0,
      latePct: total > 0 ? clampPct((Number(e.late_tasks || 0) / total) * 100) : 0,
    };
  });

  return { barData, pieData, statusPieData, radarData, areaData };
}
