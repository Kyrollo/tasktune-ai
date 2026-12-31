import { useEffect, useId, useRef } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';

export function Card({ children, className = '', ...props }) {
  return (
    <div className={`bg-surface border border-border rounded-lg p-5 ${className}`} {...props}>
      {children}
    </div>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, className = '' }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-4 mb-5 pb-4 border-b border-border ${className}`}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">
            {eyebrow}
          </p>
        )}
        <h2 className="text-xl font-semibold text-text-primary tracking-tight break-words">
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm text-text-secondary mt-1 max-w-2xl">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function MetricStrip({ items = [], className = '' }) {
  return (
    <div
      className={`grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse divide-border bg-surface border border-border rounded-lg overflow-hidden ${className}`}
    >
      {items.map((item) => (
        <div key={item.label} className="px-4 py-3.5 min-w-0">
          <p className="text-xs font-medium text-text-muted truncate">{item.label}</p>
          <p className="text-xl font-semibold text-text-primary mt-0.5 tabular-nums truncate">
            {item.value}
          </p>
          {item.hint && (
            <p className="text-xs text-text-secondary mt-0.5 truncate">{item.hint}</p>
          )}
        </div>
      ))}
    </div>
  );
}

export function StatCard({ label, value, icon: Icon, trend, trendUp }) {
  return (
    <Card className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-text-muted mb-1 truncate">{label}</p>
        <p className="text-2xl font-semibold text-text-primary tabular-nums tracking-tight">{value}</p>
        {trend && (
          <p className={`text-xs mt-1 tabular-nums ${trendUp ? 'text-success' : 'text-danger'}`}>
            {trendUp ? '↑' : '↓'} {trend}
          </p>
        )}
      </div>
      {Icon && (
        <div className="w-9 h-9 rounded-md bg-orange-light flex items-center justify-center shrink-0">
          <Icon size={18} className="text-orange" aria-hidden="true" />
        </div>
      )}
    </Card>
  );
}

export function Badge({ children, variant = 'default', className = '', ...props }) {
  const styles = {
    default: 'bg-border/70 text-text-secondary',
    success: 'bg-success/12 text-success',
    warning: 'bg-warning/12 text-warning',
    danger: 'bg-danger/12 text-danger',
    info: 'bg-info/12 text-info',
    orange: 'bg-orange-light text-orange',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ${styles[variant] || styles.default} ${className}`}
      {...props}
    >
      {children}
    </span>
  );
}

export function Alert({ variant = 'info', title, children, className = '', ...props }) {
  const styles = {
    info: { box: 'bg-info/10 border-info/30 text-info', Icon: Info, role: 'status' },
    success: { box: 'bg-success/10 border-success/30 text-success', Icon: CheckCircle2, role: 'status' },
    warning: { box: 'bg-warning/10 border-warning/30 text-warning', Icon: AlertTriangle, role: 'status' },
    danger: { box: 'bg-danger/10 border-danger/30 text-danger', Icon: AlertCircle, role: 'alert' },
  };
  const cfg = styles[variant] || styles.info;
  const Icon = cfg.Icon;
  return (
    <div
      role={cfg.role}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm ${cfg.box} ${className}`}
      {...props}
    >
      <Icon size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className={title ? 'text-xs opacity-95 mt-0.5' : ''}>{children}</div>
      </div>
    </div>
  );
}

export function Button({ children, variant = 'primary', className = '', ...props }) {
  const styles = {
    primary: 'bg-orange hover:bg-orange-hover text-white',
    secondary: 'bg-surface-hover hover:bg-border text-text-primary border border-border',
    ghost: 'hover:bg-surface-hover text-text-secondary hover:text-text-primary',
    danger: 'bg-danger/10 hover:bg-danger/20 text-danger border border-danger/25',
  };
  return (
    <button
      className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${styles[variant] || styles.primary} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Input({ label, error, id, className = '', ...props }) {
  const autoId = useId();
  const inputId = id || autoId;
  const errId = error ? `${inputId}-error` : undefined;
  return (
    <div className={className}>
      {label && <label htmlFor={inputId} className="block text-sm font-medium text-text-secondary mb-1.5">{label}</label>}
      <input
        id={inputId}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={errId}
        className={`w-full bg-bg border rounded-lg px-3.5 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors ${error ? 'border-danger' : 'border-border'}`}
        {...props}
      />
      {error && <p id={errId} role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

export function Select({ label, options, error, id, className = '', ...props }) {
  const autoId = useId();
  const selectId = id || autoId;
  const errId = error ? `${selectId}-error` : undefined;
  return (
    <div className={className}>
      {label && <label htmlFor={selectId} className="block text-sm font-medium text-text-secondary mb-1.5">{label}</label>}
      <select
        id={selectId}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={errId}
        className={`w-full bg-bg border rounded-lg px-3.5 py-2 text-sm text-text-primary focus:outline-none focus:border-orange transition-colors ${error ? 'border-danger' : 'border-border'}`}
        {...props}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
      {error && <p id={errId} role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

export function DataTable({ columns, data, onRowClick }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            {columns.map((col) => (
              <th key={col.key} scope="col" className="text-start py-2.5 px-4 text-[11px] font-semibold text-text-muted uppercase tracking-wider">
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr
              key={row.id || i}
              onClick={() => onRowClick?.(row)}
              className={`border-b border-border/60 transition-colors ${onRowClick ? 'cursor-pointer hover:bg-surface-hover' : ''}`}
            >
              {columns.map((col) => (
                <td key={col.key} className="py-2.5 px-4 text-sm text-text-secondary">
                  {col.render ? col.render(row[col.key], row) : row[col.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProgressBar({ value, size = 'md', label }) {
  const heights = { sm: 'h-1.5', md: 'h-2', lg: 'h-2.5' };
  const clamped = Math.max(0, Math.min(100, Number(value || 0)));
  const color = clamped >= 80 ? 'bg-success' : clamped >= 50 ? 'bg-orange' : clamped >= 25 ? 'bg-warning' : 'bg-danger';
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || undefined}
      className={`w-full bg-border rounded-full ${heights[size] || heights.md}`}
    >
      <div className={`${color} ${heights[size] || heights.md} rounded-full transition-all duration-300`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function Modal({ open, isOpen, onClose, title, children, size = 'md', closeLabel = 'Close modal' }) {
  const visible = Boolean(open || isOpen);
  const titleId = useId();
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!visible) return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialogRef.current;
    const focusFirst = () => {
      if (!node || node.contains(document.activeElement)) return;
      const focusables = node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (focusables.length > 0) {
        focusables[0].focus();
      }
    };
    const timer = window.setTimeout(focusFirst, 0);

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab' && node) {
        const focusables = Array.from(
          node.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [visible]);

  if (!visible) return null;
  const sizes = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-3xl',
    xl: 'max-w-5xl',
    full: 'max-w-[90vw]',
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-black/65" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative bg-surface border border-border-light rounded-xl p-5 sm:p-6 w-full ${sizes[size] || sizes.md} max-h-[92vh] overflow-y-auto shadow-xl`}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id={titleId} className="text-lg font-semibold text-text-primary">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-hover text-xl leading-none"
          >
            &times;
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} size="sm" closeLabel={cancelLabel}>
      <p className="text-sm text-text-secondary mb-5">{message}</p>
      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button variant={variant} onClick={onConfirm} disabled={loading}>
          {loading ? <Loader2 size={15} className="animate-spin inline-block" aria-hidden="true" /> : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div role="tablist" className="inline-flex flex-wrap gap-1 bg-bg border border-border rounded-lg p-1">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={active === tab.value}
          onClick={() => onChange(tab.value)}
          className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition-colors ${
            active === tab.value ? 'bg-orange text-white' : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      {Icon && <Icon size={36} className="text-text-muted mb-3" aria-hidden="true" />}
      <h3 className="text-base font-semibold text-text-primary mb-1">{title}</h3>
      {description && <p className="text-sm text-text-secondary max-w-md">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = 'Loading...' }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-text-secondary">
      <Loader2 size={18} className="animate-spin text-orange" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 4 }) {
  return (
    <div role="status" aria-label="Loading table data" className="space-y-2 py-2">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="h-6 rounded bg-surface-hover animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Pagination({
  page = 1,
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
  prevLabel = 'Previous',
  nextLabel = 'Next',
  summary,
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border mt-3 text-xs text-text-secondary">
      <span className="tabular-nums">{summary || `Page ${page}`}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onPrev}
          disabled={!hasPrev}
          aria-label={prevLabel}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border bg-bg hover:bg-surface-hover text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft size={14} className="rtl:rotate-180" aria-hidden="true" />
          <span>{prevLabel}</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={!hasNext}
          aria-label={nextLabel}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border bg-bg hover:bg-surface-hover text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>{nextLabel}</span>
          <ChevronRight size={14} className="rtl:rotate-180" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function EntitlementBanner({ tone = 'warning', title, message, action }) {
  const styles = {
    warning: 'border-warning/40 bg-warning/10 text-warning',
    danger: 'border-danger/40 bg-danger/10 text-danger',
    info: 'border-info/40 bg-info/10 text-info',
  };
  return (
    <div
      role="status"
      data-testid="entitlement-banner"
      className={`mb-4 rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${styles[tone] || styles.warning}`}
    >
      <div className="min-w-0">
        {title && <p className="text-sm font-semibold">{title}</p>}
        {message && <p className="text-xs opacity-90">{message}</p>}
      </div>
      {action}
    </div>
  );
}

export { default as ScoreInput } from './ScoreInput';
