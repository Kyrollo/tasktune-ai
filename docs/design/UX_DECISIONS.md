# TaskTune AI — UX & Product Design Decisions

## 1. De-Cluttering "AI-Template" Artifacts
- **Removed decorative gradients:** Replaced purple/violet/indigo gradients on `SubmitProgress.jsx` (`AI Progress Analysis` CTA and badge) and 8 rainbow/gradient accents across `Reports.jsx` with crisp `border-t-2` semantic borders, `bg-orange-light`, and `#C2410C` primary CTAs.
- **Removed misleading provider label:** Replaced hardcoded `"Powered by Llama 3.3 70B"` in `SubmitProgress.jsx` with `"Configured workspace AI provider (BYOK)"` so UI copy matches the real multi-provider architecture.
- **Removed public admin console discovery link:** Removed `Operator Console Login` from `Login.jsx` so public users see only workspace authentication; platform operators use Cloudflare Access + `/platform/login`.

## 2. AA Contrast Separation for Brand Accent
- Mathematical contrast analysis showed `#E56A1B` (`3.28:1`) and `#C85611` (`4.38:1`) failed WCAG 2.2 AA with white text, while `#C2410C` achieves **`5.18:1`**.
- Decision: Keep `#F08138` (`6.70:1`) for dark-theme inline text/icons and enforce `#C2410C` (`5.18:1`) with `#FFFFFF` ink on solid primary CTA buttons (`button.bg-orange`, `.bg-orange.text-white`) across Midnight Slate, Graphite, and Daylight Clean themes. High Contrast theme preserves `#FACC15` fill with `#000000` ink.

## 3. Standalone Landmarks & Accessible Dialogs
- All 7 previously failing standalone routes (`Login`, `PlatformLogin`, `ForgotPassword`, `VerifyEmail`, `AcceptInvitation`, `WorkspaceOnboarding`, `FrozenWorkspace`) now render `<main id="main-content">` (matching `AppLayout`, `Landing`, and `LegalDocument`).
- `Modal` now traps keyboard `Tab` focus, closes on `Escape`, binds `aria-labelledby`, sets `role="dialog"` + `aria-modal="true"`, and restores trigger focus on close. `onClose` is stored in a ref so parent re-renders during typing never steal focus back from inputs (caught and verified by `Phase5PlatformBillingUi.test.jsx`).
- All 69 `RoleMatrix` permission buttons now expose explicit `aria-pressed` and descriptive `aria-label` strings (`Role — Page: Full access/No access`). `RoleMatrix` also migrated from hardcoded `text-white` / `text-left` to `text-text-primary` / `text-start` for Light theme and Arabic RTL parity.

## 4. Role-Specific Workflows
- **Employee:** Focuses on assigned tasks, progress submissions, and personal evaluations with clear neutral AI trigger states.
- **HR & Payroll:** High-legibility tabular numbers (`.tabular-nums`), explicit `dir="ltr"` date/currency inputs preventing RTL clipping, single-column responsive mobile grids (`390x844`), localized error alerts.
- **Admin & Security:** Dense role permission matrix with anti-lockout indicators, explicit per-row `aria-label`s, server-enforced permission matrix viewer, and BYOK provider registry with zero secret exposure.
- **Platform Operator:** Operationally focused console behind Cloudflare Access + mandatory MFA, clean separation from customer workflows, and explicit disabled-provider states when external credentials are absent.
