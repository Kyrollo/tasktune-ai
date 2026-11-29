import { Minus, Plus } from 'lucide-react';

const PRESETS = [25, 50, 75, 90, 100];

function getBandMeta(value) {
  if (value >= 85) {
    return {
      label: 'Exceptional',
      badgeClass: 'bg-success/15 text-success border-success/30',
      barColor: '#22C55E',
    };
  }
  if (value >= 70) {
    return {
      label: 'Strong',
      badgeClass: 'bg-info/15 text-info border-info/30',
      barColor: '#3B82F6',
    };
  }
  if (value >= 40) {
    return {
      label: 'Developing',
      badgeClass: 'bg-warning/15 text-warning border-warning/30',
      barColor: '#EAB308',
    };
  }
  return {
    label: 'Needs Work',
    badgeClass: 'bg-danger/15 text-danger border-danger/30',
    barColor: '#EF4444',
  };
}

export default function ScoreInput({
  id,
  label,
  hint,
  value = 0,
  onChange,
  min = 0,
  max = 100,
  suffix = '',
  showBandBadge = true,
}) {
  const numericVal = Math.max(min, Math.min(max, Number(value) || 0));
  const pct = max > min ? ((numericVal - min) / (max - min)) * 100 : 0;
  const band = getBandMeta(pct);

  const commitValue = (next) => {
    const parsed = Number(next);
    if (Number.isNaN(parsed)) return;
    onChange?.(Math.max(min, Math.min(max, Math.round(parsed))));
  };

  return (
    <div className="p-3.5 rounded-xl bg-bg border border-border hover:border-border-light transition-colors space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <label htmlFor={id} className="text-sm font-medium text-text-primary capitalize">
              {label}
            </label>
            {showBandBadge && (
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${band.badgeClass}`}>
                {band.label}
              </span>
            )}
          </div>
          {hint && <p className="text-[11px] text-text-muted mt-0.5">{hint}</p>}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label={`Decrease ${label}`}
            onClick={() => commitValue(numericVal - 5)}
            className="w-7 h-7 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange flex items-center justify-center transition-colors"
          >
            <Minus size={12} />
          </button>
          <div className="relative">
            <input
              id={id}
              type="number"
              min={min}
              max={max}
              value={numericVal}
              aria-label={`${label} numeric score`}
              onChange={(e) => commitValue(e.target.value)}
              className="w-16 h-7 bg-surface border border-border rounded-lg px-2 text-center text-sm font-semibold tabular-nums text-text-primary focus:outline-none focus:border-orange"
            />
            {suffix && (
              <span className="text-[10px] text-text-muted ms-1">{suffix}</span>
            )}
          </div>
          <button
            type="button"
            aria-label={`Increase ${label}`}
            onClick={() => commitValue(numericVal + 5)}
            className="w-7 h-7 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange flex items-center justify-center transition-colors"
          >
            <Plus size={12} />
          </button>
        </div>
      </div>

      {/* Track bar with interactive range overlay */}
      <div className="relative h-6 flex items-center">
        <div className="w-full h-2.5 rounded-full bg-surface-hover border border-border overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-150"
            style={{ width: `${pct}%`, backgroundColor: band.barColor }}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          value={numericVal}
          aria-label={`${label} slider`}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={numericVal}
          aria-valuetext={`${numericVal}${suffix} (${band.label})`}
          onChange={(e) => commitValue(e.target.value)}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>

      {/* Quick preset chips */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[10px] text-text-muted">Quick set</span>
        <div className="flex items-center gap-1">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => commitValue(preset)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums border transition-colors ${
                numericVal === preset
                  ? 'bg-orange-light text-orange border-orange/40'
                  : 'bg-surface border-border text-text-muted hover:text-text-primary'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
