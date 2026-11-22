# Remove demo mode

Objective: remove every demo-mode path from the frontend (backend has none). Branch: `chore/remove-demo-mode`. Delivery: ask-on-risk. Runner: `npm test` (vitest) + `npx tsc -b` in `frontend/`.

## Specs

- S1. "desactivar y quitar todas las cosas que tengan que ver con modo demo del frontend y del backend" — backend: no demo mode exists (only "demographic" wording and a Mercado Pago preview-link fallback), nothing to change.
- S2. "el boton del inicio de poner datos de demo" — remove the "Continuar con datos locales (Modo Demo)" button, the `evogym:demo-mode` session flag and the demo route in `ProductRoutes`.
- S3. "el sistema de compontentes de la barra lateral" — remove the "Sistema de componentes" sidebar item, the `/components` route and the catalog showcase files (keep `features/catalog/react-bits/*`, used by live screens).
- S4. "y cosas asi" — delete `src/demo/`, the demo `App.tsx`, demo-only components/tests/e2e/CSS, and the demo fallback branches in shared screens; relocate pure helpers the live app still uses.

## Tasks

- T1 (S2, S3) entry points + demo App + catalog showcase + demo e2e — inline — done `7425507`
- T2 (S4) relocate live-used helpers out of `src/demo/` + drop demo staff seed — inline — done `3221f9f`
- T3a (S4) owner + gimi demo branches — delegated (Writer trigger: parallel disjoint units) — done
- T3b (S4) reception/shifts/inventory/sales/payments demo branches — delegated (parallel) — done
- T3c (S4) members/staff/auth demo branches — delegated (parallel) — done
- T3d (S4) delete `src/demo/`, architecture rule "nothing imports demo/", dead demo/catalog CSS, canned demo member habits + `demoScenario`, README/Design.md — inline (shared files) — done

## Log

- L1 (2026-11-22, user): "hola, ayudame a desactivar y quitar todas las cosas que tengan que ver con modo demo del frontend y del backend, ya que tenemos cosas ahi como el boton del inicio de poner datos de demo, o el sistema de compontentes de la barra lateral y cosas, asi, por favor ayudame a quitarlo"
- L2: explorer map: demo gated by `VITE_DEMO_MODE` + sessionStorage `evogym:demo-mode`; ~66 files import `src/demo`; live screens use `memberAnalyticsSelector`, `memberStatus`, `inventoryAnalyticsSelector`, `createEmptyDemoState`, `ExpenseReportItem`, `ReturnTargetType` from it. `.demo-bar` CSS is the live header — keep.
- L3 (2026-11-22): T3 verified by parent: `npx tsc -b` clean, `npx vitest run` 123 files / 898 tests pass (was 1109; removed tests covered demo-only code), `npx vite build` ok. Follow-ups not done: live test for creating a plan from PlanCatalog (demo-path tests deleted), WhatsApp pairing link still points at `/pair` (now lands on profile selection), `getMemberHabits` invents 8 visits/month when a member has no visits, `demoDenominations`/`DemoState` names kept.
