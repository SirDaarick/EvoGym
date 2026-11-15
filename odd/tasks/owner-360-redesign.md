# Feature: Owner 360 redesign and backend wiring
Objective: every OWNER screen shows real backend data, and the Overview is a 360 view with the most relevant signal of each section.
Branch: feat/owner-360-overview (from dev) · Delivery: ask-on-risk · Runners: `npx vitest run` (frontend), `.venv` pytest (api)

## Specs
- S1: "quiero mejorar la UI, mostrando la informacion mas relevante para este proposito" — purpose: "que el admin sea capaz de ver que todo este funcionando correctamente". Scope chosen by the user: "Todas las pantallas OWNER".
- S2: "viendo si esta bien conectado con el backend para mostrar correctamente todo"
- S3: "en resumen lo que quiero es mostrar como lo mas relevante de cada seccion, para tener una vista 360 del estado del negocio"
- S4: "si, puedes modificar el backend"
- S5: "la idea es que de las ventas que haya, de las salidas de dinero en cosas como los sueldos asi pues se registren para tener el historial guardado en la base de datos y pues usar esos historiales para hacer los reportes en el frontend"

## Tasks
- [x] T1 (S1, S3): Overview 360 strip — one linked status tile per section (registers/shifts, collections, members, occupancy, inventory, staff, offline sync, alerts, Gimi), real Gimi summary, last-updated time, refresh and auto-refresh; backend `operations` block | Route: direct inline | Commit: 3c6f205
- [x] T2 (S2, S5): Finanzas — Balance and Collections read the stored ledger via `GET /api/v1/owner/finance/ledger` instead of `createEmptyDemoState()` | Route: direct inline | Commit: 96053d5
- [ ] T3 (S2): Inventario — real sales KPIs instead of `sales: []`, page past 100 rows, use server stock fields, surface load errors | Route: direct inline | Commit: pending
- [ ] T4 (S2): Alertas — date window on `/owner/overview/alerts`, de-duplicate debt overrides, show offline sync flags | Route: direct inline | Commit: pending
- [ ] T5 (S2): Consistent default branch across owner endpoints, branch selector, configurable gym capacity | Route: direct inline | Commit: pending
- [ ] T6 (S2): Equipo — enable profile creation via `POST /staff-roster/branches/{id}`; Socios — live retention metrics or honest header | Route: direct inline | Commit: pending
- [ ] T7 (S1): Shared stat tile across remaining owner screens (Afluencia, Turno all-registers view, Historial, Planes, Gimi) | Route: direct inline | Commit: pending

## Log
- L1 (2026-11-14): "por favor ayudame a rediseñar las pantallas de admin, donde queremos que el admin sea capaz de ver que todo este funcionando correctamente, entonces quiero mejorar la UI, mostrando la informacion mas relevante para este proposito, ademas viendo si esta bien conectado con el backend para mostrar correctamente todo"
- L2 (2026-11-14): scope question answered "Todas las pantallas OWNER".
- L3 (2026-11-14): "es que en resumen lo que quiero es mostrar como lo mas relevante de cada seccion, para tener una vista 360 del estado del negocio, y si, puedes modificar el backend"
- L4 (2026-11-14): read-only audit — all backend routes exist; defects are client-side computation over empty demo state (Finanzas, Inventario), unbounded alerts, hardcoded Gimi/capacity, unused endpoints (`/sync/audit-flags`, `/terminals`, staff-roster create). Evidence in Engram topic `frontend/owner-screens-wiring-audit`.
- L6 (2026-11-14): T1 evidence — RED observed for the backend `operations` test and both strip tests; GREEN: `tests/test_owner_overview.py` 19 passed, `LiveOverview.test.tsx` + `Overview.test.tsx` 21 passed, `tsc --noEmit` clean. Full vitest run: 1204 passed, 12 failed. `App.test.tsx` and `LiveOverview.test.tsx` pass in isolation (load timeouts). Still failing in isolation and not touched by T1: architecture Rule B (`features/gimi/GimiChatWidget.tsx -> demo/adapter`, present at HEAD) and `ApiProductApp.test.tsx` "keeps the API opening draft open ... 422" (baseline not verified). Reception test failures not re-run in isolation.
- L8 (2026-11-15): T2 evidence — verified sales (`Payment`), expenses (`Expense`) and payroll (stored as `Expense` "Nómina semanal" by `finance/service.py:_expense`) are already persisted. RED observed (ledger route 404; two live finance tests failing); GREEN: `test_owner_finance_ledger.py` + `test_owner_overview.py` + `test_shifts.py` 75 passed; `src/features/owner/finance` + `ExpenseReport.test.tsx` green; `tsc --noEmit` clean. Ledger total is asserted equal to the overview `pulse.confirmed_minor`. Shift summary payment dicts gained an additive `family` key (ignored by `ShiftSummaryPaymentDTO`). Known limits: rental refunds and overtime payments report `source_family` unknown; ledger rows carry no member name; the Gastos tab KPIs still come from `/admin/expenses`, and fixed costs/budget remain localStorage.
- L7 (2026-11-15): "es que la idea es que de las ventas que haya, de las salidas de dinero en cosas como los sueldos asi pues se registren para tener el historial guardado en la base de datos y pues usar esos historiales para hacer los reportes en el frontend, me entiendes?" — read as: reports must come from stored records via the backend (option 1 of the T2 fork).
- L5 (2026-11-14): `dev` had 12 uncommitted files from an earlier usability pass; they ride along uncommitted on this branch and are not part of these commits.
