# Transfer reconciliation
Objective: reconcile incoming transfers across reception and administration without overstating collections or duplicating debt.
Integration branch: `feat/admin-branch-selector`. Delivery: `feature-branch-chain`, local only unless separately authorized. Runners: backend pytest and frontend Vitest.

## Specs

- S1. “habilidtar que las transferencias se puedan realizar desde cualquier cobro”. Cover product sales, memberships and samples, rentals and renewals, and eligible debt repayments. Deliberate requirement: a fully paid cash product sale may have no member; a transfer or uncovered remainder requires one.
- S2. “asegurate de que funcione bien con los metodos de pago mixto y que solo se marque el pago que si se realizo, igual con los pagos incompletos”. Track actual amounts per method; distinguish confirmed money, money awaiting verification, and collectible debt. A pending transfer does not settle the payment or create a new debt. A rejected transfer leaves only its unpaid portion collectible; an existing debt is not duplicated. Allow partial acceptance, preserving declared and received amounts.
- S3. “en la pantalla de inicio de admin se puedan visualizar las transferencias pendientes y con un boton que te lleve al apartado de historial, que con un filtro puedas ver solo las pendientes, con un boton para aceptar y otro para rechazar”. Use the same authorized-branch queue for totals, history and review. Show operation and payment timestamps, member, reference, amount and source. Final decisions are authorized, atomic, auditable and safe to retry.
- S4. “desde recepcion no deberia de poder aceptarlas o rechazarlas pero si que deberia de poder ver en caso de que tenga un adeudo, por que compra fue y todo eso”. In the member purchase history show source purchase, date and time, amounts by method, collectible remainder, and pending, accepted, partially accepted or rejected transfers. Reception may read and collect eligible debt but cannot review transfers.

## Tasks

- T1 · S1–S2 · inline after mapping · in progress — rental debt checkout routes single-method transfers to the existing pending receipt API; shared persisted tender and reconciliation are still pending. Risk: items 1, 3 and 4 for later storage and settlement changes.
- T2 · S3 · inline read-only queue; review UI depends on settlement contract · in progress — dashboard/history navigation and same-branch queue implemented; review actions pending. Risk: items 2 and 4 for review mutations.
- T3 · S4 · inline timestamp; breakdown depends on shared contract · in progress — purchase timestamp in `152b445`; per-method and debt breakdown pending. Risk: item 2 for expanded data access.

## Log

- L1. “me ayudas a implementar el plan con todo lo que mencionamos”
- L2. Prior static audit found that product transfer is disabled, some membership/debt paths drop the selected tender, rental review cannot reject a reserved transfer, and the member history flattens statuses and methods. Start by mapping storage and all consumers before changing financial data.
- L3. Read-only mapping confirmed the unique order payment constraint and immutable debt snapshots/receipts. Rental debt settlement already persists transfer repayments as pending, so this checkout can be fixed independently without changing the ledger.
- L4. Rental checkout regression RED expected `transfer` and observed `cash` for 10,000 minor units. After routing the tender correctly, two checkout test files passed (33 tests). The existing backend rental checkout/repayment integration test passed. After the final input visibility change, the full frontend run returned 125 files and 904 tests passed; `tsc -b --pretty false` completed without diagnostics.
- L5. First slice verified locally and committed as `b652655`.
- L6. “todo en esa rama primero”. Integrate all slices on `feat/admin-branch-selector` before delivery; no remote operations authorized. Native review is off by clone preference.
- L7. Admin Finance rental transfer read/confirm slice: RED reproduced a null order folio crash. GREEN: three focused files passed (9 tests) and TypeScript passed; full frontend suite passed (125 files, 905 tests). The pending rental row now shows the rental folio and uses the rental review endpoint. Commit `53a7207`.
- L8. Rental decision API: RED reproduced 422 for both rejection and explicit partial confirmation. GREEN: 4 focused tests passed, including queue/open-balance accounting, same-key replay, conflicting second decisions, and cash-shift totals. Added an additive migration retaining original declared amounts; refreshed migration-head expectations after observing stale-head test failures.
- L9. Rental, pending-money and migration suite completed: 66 passed, 6 PostgreSQL-only tests skipped because no disposable connection was configured. Parent spot check: 2 final-decision tests passed. Independent verification is next; rental decision API changes are uncommitted.
- L10. Independent rental verification launched (`ses_dfa1bc112ffeWDB0GRtRFPTeJb`). Separately, the member purchase table now includes time alongside the date, using the gym's existing display timezone; the two member-detail test files passed (46 tests), TypeScript passed, and the complete frontend suite passed (125 files, 905 tests). Payment/debt breakdown is not yet implemented.
- L11. Owner dashboard and History read-only pending queue: RED reproduced missing link/filter; GREEN 23 focused tests, then TypeScript and whitespace checks passed. The queue uses the existing pending-money data scoped to the selected branch with no date limit, excludes debts, and shows cashier-recorded time. Full frontend suite pending (`sh_205ee9c70001Kj4xDhg7psIM32`). Review actions in History are not yet wired.
- L12. Independent rental verification: no reproduced blocker; the candidate suite was repeated in scratch with 66 passes and 6 PostgreSQL skips. Populated live PostgreSQL preservation and lock-race proof remain unavailable. Commit the checked rental decision implementation separately from the owner queue UI.
