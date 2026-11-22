# Shared member search
Objective: share the fast member picker across member lookups, starting with returns. Branch: `feat/owner-360-overview`; delivery `ask-on-risk`; forecast over 400 authored lines. Vitest and Playwright; baseline `af3a691` plus the existing uncommitted reception checkout candidate.
Preserve existing worktree edits, session/branch boundaries, offline rules, navigation destinations and all purchase, return, rental, and payment eligibility.

## Specs

- S1. “el buscador que utilizamos aqui para el socio, quiero que se aplique tambien para el modal de devoluciones” — use the fast animated picker in live and demo returns; preserve initial member, switching, and member-scoped eligible returns.
- S2. “pero tambien quiero que se utilice en todos lados que se ocupe buscar un socio” — share the picker interaction and applicable fast directory behavior across member lookups. Keep navigation, grouping, eligibility and each distinct credential/data source; do not replace roster/table filtering with member assignment.
- S3. “en el componente de compra actual, como que el div donde esta la barra de busqueda corta el efecto de highlight al seleccionar la barra de busqueda a la izquierda” — preserve a complete and visible keyboard focus indicator inside the scroll viewport.

## Tasks

- [ ] T1 · S3 · inline · implemented and browser-verified; delivery strategy/commit pending.
- [ ] T2 · S1, S2 · inline · shared picker, Devoluciones and Compra actual implemented and verified; delivery strategy/commit pending.
- [ ] T3 · S2 · delegated (independent rental surfaces) · Guantes and Casilleros implemented and verified; delivery strategy/commit pending.
- [ ] T4 · S2 · delegated (independent membership/supplement surfaces) · membership, demo cart and supplements implemented and verified; delivery strategy/commit pending.
- [ ] T5 · S2 · inline · global and standalone lookup implemented and verified; table filtering and specialized identity lookups retained; delivery strategy/commit pending.

## Log

L1 — ayudame a agregar una cosa, el buscador que utilizamos aqui para el socio, quiero que se aplique tambien para el modal de devoluciones, pero tambien quiero que se utilice en todos lados que se ocupe buscar un socio, ademas

L2 — ah si, es que en el componente de compra actual, como que el div donde esta la barra de busqueda corta el efecto de highlight al seleccionar la barra de busqueda a la izquierda

L3 — Read-only survey identified Compra actual, Devoluciones, Guantes, Casilleros, Suplementos demo, the two membership checkout pickers, global header, and standalone reception. The members directory and occupancy search filter tables, so retain table semantics. The standalone station has a distinct credential and API; share UI/matching only when applicable, never its authorization scope.

L4 — Focus CSS: Chromium RED measured a -5px left outline crossing the cart scroll viewport. An inset focus outline changes only product checkout. The four Playwright reception-layout tests passed after the change.

L5 — Devoluciones RED used `limit=20&search=John` instead of a one-time focus directory. After sharing `MemberAssignmentField` and `LiveMemberPicker`, 37 focused tests passed; TypeScript passed. The same test covers Arrow/Enter, Escape closing only the result list, and the original card refund payload. Picker IDs are per-instance. The reusable live picker defaults to online-only; member endpoints and initial eligibility remain scoped to their existing session.

L6 — Standalone station RED lacked animated-list options; GREEN preserves its original session endpoint and stale detail protections. Global lookup shares local matching, 180 ms timing and stable member navigation by ID; status groups and destinations are unchanged. Focused standalone/returns/header/search suite: 36 passed. Specialized roster filters and registration conflict checks retain their existing semantics.

L7 — Rental migration observed three RED failures before shared picker integration and 40 GREEN across Guantes/Casilleros, including request payload and authoritative credit details. Independent storage-scope guard uses a per-instance key when no verified identity is available; focused test proved two simultaneous unnamed pickers do not share results. Chromium verified search, Escape, and keyboard select in the demo returns modal. The online directory table uses the shared 180 ms delay while retaining pagination and filtering; its pagination reset test passed.

L8 — T4 observed three RED and 60 GREEN. The shared field keeps the demo attendance groups, per-query clear affordance, empty feedback and dropdown stacking; membership keeps its existing authenticated directory and authoritative credit query. Parent final checks: 144 focused passed across 13 files, ten Playwright flows passed, TypeScript and diff checks passed. Clone-local RDD remains off; assessment required an untracked declaration and did not provide a tier. Named risk: item 3 (shared consumer behavior) and item 4 (asynchronous selection ordering).

L9 — Independent Vitest in scratch: 1,293 passed, one failed with the known Gimi architecture boundary; no candidate-caused blocker reproduced. Browser verification remains the parent's direct Playwright evidence. Scratch was removed and `git diff --check` passed. Changes remain unstaged and uncommitted pending the existing delivery choice; no publishing or production access.
