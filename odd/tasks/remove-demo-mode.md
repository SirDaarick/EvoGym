# Remove demo mode

Objective: remove every demo-mode path from the frontend (backend has none). Branch: `chore/remove-demo-mode`. Delivery: ask-on-risk. Runner: `npm test` (vitest) + `npx tsc -b` in `frontend/`.

## Specs

- S1. "desactivar y quitar todas las cosas que tengan que ver con modo demo del frontend y del backend" — backend: no demo mode exists (only "demographic" wording and a Mercado Pago preview-link fallback), nothing to change.
- S2. "el boton del inicio de poner datos de demo" — remove the "Continuar con datos locales (Modo Demo)" button, the `evogym:demo-mode` session flag and the demo route in `ProductRoutes`.
- S3. "el sistema de compontentes de la barra lateral" — remove the "Sistema de componentes" sidebar item, the `/components` route and the catalog showcase files (keep `features/catalog/react-bits/*`, used by live screens).
- S4. "y cosas asi" — delete `src/demo/`, the demo `App.tsx`, demo-only components/tests/e2e/CSS, and the demo fallback branches in shared screens; relocate pure helpers the live app still uses.

## Tasks

- T1 (S2, S3) entry points + demo App + catalog showcase + demo e2e — inline — pending
- T2 (S4) relocate live-used helpers out of `src/demo/` — inline — pending
- T3 (S4) remove demo branches from shared screens, delete demo-only components and `src/demo/` — inline — pending

## Log

- L1 (2026-11-22, user): "hola, ayudame a desactivar y quitar todas las cosas que tengan que ver con modo demo del frontend y del backend, ya que tenemos cosas ahi como el boton del inicio de poner datos de demo, o el sistema de compontentes de la barra lateral y cosas, asi, por favor ayudame a quitarlo"
- L2: explorer map: demo gated by `VITE_DEMO_MODE` + sessionStorage `evogym:demo-mode`; ~66 files import `src/demo`; live screens use `memberAnalyticsSelector`, `memberStatus`, `inventoryAnalyticsSelector`, `createEmptyDemoState`, `ExpenseReportItem`, `ReturnTargetType` from it. `.demo-bar` CSS is the live header — keep.
