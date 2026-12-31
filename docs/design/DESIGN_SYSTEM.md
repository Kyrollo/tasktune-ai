# TaskTune AI — Enterprise Design System

- **Target:** WCAG 2.2 AA, restrained B2B enterprise SaaS aesthetic, full EN (LTR) + AR (RTL) parity
- **Source Files:** `tasktune-frontend/src/index.css`, `tasktune-frontend/src/components/ui/index.jsx`, `tasktune-frontend/src/utils/formatters.js`
- **Last Updated:** `2026-12-31`

## 1. Visual Identity & Principles

1. **Restrained & Functional:** High-density business views built on crisp borders, calm neutral surfaces, and disciplined spacing—avoiding glassmorphism, neon glows, decorative gradients, or emoji icons.
2. **Tabular Data First:** KPIs, tables, payroll amounts, and dates use `.tabular-nums` (`font-variant-numeric: tabular-nums`) and `Intl.DateTimeFormat`/`Intl.NumberFormat` via `src/utils/formatters.js`.
3. **One Accent, AA Verified:** Brand accent orange is split into text/icon ink (`#F08138` on dark charcoal `#131820` -> **`6.70:1`**) and primary CTA fill (`#C2410C` with `#FFFFFF` ink -> **`5.18:1`** across both dark and light themes; `#9A3412` hover).
4. **7 Curated Themes:** Default Midnight Slate (`dark`/`midnight`), Nordic Graphite (`graphite`), Daylight Clean (`light`), Deep Ocean (`ocean`), Emerald Canopy (`forest`), Dusk Violet (`sunset`), and High Contrast AAA (`high-contrast`). All themes maintain `>= 4.5:1` muted-text contrast against surface backgrounds.

## 2. Color Tokens & Verified Contrast (`src/index.css`)

| Token | Midnight Slate (Dark) | Daylight Clean (Light) | Contrast Ratio |
|---|---|---|---|
| `--color-bg` | `#0C0F14` | `#F7F8FA` | Base canvas |
| `--color-surface` | `#131820` | `#FFFFFF` | Card/header/table surface |
| `--color-surface-hover` | `#1B222D` | `#F1F5F9` | Row/control hover |
| `--color-border` | `#222B38` | `#E2E8F0` | Hairline container border |
| `--color-border-light` | `#2E3A4D` | `#CBD5E1` | Modal/elevated border |
| `--color-text-primary` | `#F3F5F8` | `#0F172A` | `16.31:1` (dark) / `16.80:1` (light) |
| `--color-text-secondary` | `#A9B4C4` | `#475569` | `8.49:1` (dark) / `7.58:1` (light) |
| `--color-text-muted` | `#8C98AA` | `#5B6779` | `6.09:1` (dark) / `5.74:1` (light) |
| `--color-orange` | `#F08138` | `#C2410C` | `6.70:1` (dark) / `5.18:1` (light) |
| `--color-orange-cta` | `#C2410C` (`#FFFFFF` ink) | `#C2410C` (`#FFFFFF` ink) | `5.18:1` (AA PASS) |

## 3. Typography & Spacing Scale

- **Font stack:** `"Inter", "Cairo", "Segoe UI", ui-sans-serif, system-ui, sans-serif` (Cairo provides native, legible Arabic shaping).
- **Hierarchy:** Page header `text-xl font-semibold tracking-tight`; section heading `text-lg font-semibold`; card title `text-base font-semibold`; table header `text-[11px] font-semibold uppercase tracking-wider`; body `text-sm`; metadata `text-xs`.
- **Spacing & Radii:** Crisp enterprise radii (`rounded-md` badges/icons, `rounded-lg` cards/buttons/inputs, `rounded-xl` dialogs). Consistent `p-5` card padding, `gap-4`/`gap-5` layout rhythm, `min-w-0` on flex/grid children.

## 4. Reusable Primitives (`src/components/ui/index.jsx`)

- **Layout & Hierarchy:** `Card`, `PageHeader`, `MetricStrip`, `StatCard`
- **Feedback & States:** `Badge`, `Alert` (`role="status"`/`"alert"`), `EntitlementBanner`, `EmptyState` (with optional `action`), `LoadingState`, `TableSkeleton`, `ProgressBar` (`role="progressbar"`)
- **Forms & Controls:** `Button` (native `type` preserved for form submits), `Input` (`aria-invalid` + `aria-describedby`), `Select`, `Tabs` (`role="tablist"`/`"tab"`, `aria-selected`), `ScoreInput`
- **Data & Navigation:** `DataTable` (`scope="col"`, `text-start`), `Pagination` (RTL-mirrored chevrons, `tabular-nums`)
- **Overlays:** `Modal` (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `Escape` dismiss, Tab focus trap using ref-stabilized `onCloseRef`, focus restoration on close), `ConfirmDialog` (destructive-action confirmation)

## 5. Accessibility & EN / AR RTL Rules

- Every page (authenticated via `AppLayout` and standalone auth/onboarding/suspended/legal views) renders **exact single `<main id="main-content">`** with zero nesting.
- Every icon-only `<button>` carries a localized `aria-label` (and `aria-pressed` / `aria-checked` for toggles/switches).
- Logical CSS utilities only (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `border-e`); directional icons mirror via `rtl:rotate-180`.
- Mixed-direction fields (emails, dates, codes, currency, numeric inputs) enforce `dir="ltr"` / `text-start` and `ar-EG-u-nu-latn` numerals.
- Focus ring: `:focus-visible { outline: 2px solid var(--color-orange); outline-offset: 2px; }`.
- Reduced motion preference honored via `[data-reduced-motion="true"]`.

## 6. CSP Compatibility

- All styling relies on compiled Tailwind CSS + semantic classes; inline `linear-gradient(...)` decorations were removed from `Reports.jsx` and `SubmitProgress.jsx`.
- Compatible with tightened CSP: `style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'`.
