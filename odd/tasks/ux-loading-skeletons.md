# UX Loading Skeletons, Transitions & Async Feedback

Objective: Add shared loading skeletons, eliminate empty-state/$0 flashes and destructive refresh unmounts, and add smooth content-enter transitions and button/search busy feedback across Reception and Owner screens. Branch: `feat/owner-360-overview`. Delivery: `ask-on-risk`. Runner: `npm --prefix frontend test -- --run` (Vitest).

## Specs

- **S1**: Shared `Skeleton` primitives (`Spinner`, `SkeletonBlock`, `SkeletonProductGrid`, `SkeletonTable`, `SkeletonStatGrid`, `SkeletonBentoOverview`, `SkeletonDetail`) in `frontend/src/shared/Skeleton.tsx` with Design.md light/dark tokens and `prefers-reduced-motion: reduce` support, plus `Button` `loading?: boolean` in `frontend/src/shared/ui.tsx`.
- **S2**: Smooth `.content-enter` transition and `.is-refreshing` subtle dimming in `frontend/src/styles.css` (disabled when `prefers-reduced-motion: reduce`).
- **S3**: Reception loading & feedback fixes: `useCheckoutCatalog` exposes `isLoading`/`isFetching` so `ProductCatalogPanel` shows `SkeletonProductGrid` instead of `"Sin productos"` flash; `ApiMemberDetail` separates initial `loading` (`SkeletonDetail`) from in-place `refreshing` so edits/check-ins do not unmount the view; `LiveReceptionInventory` and `Shifts` show skeletons instead of plain text or empty shift flashes; `MemberSearch` shows an inline spinner during background remote search.
- **S4**: Owner loading & false-zero/empty-flash fixes: `LiveOverview` shows `SkeletonBentoOverview` and passes `refreshing`; `ExpenseReport` (`CollectionsView`, `ExpensesView`), `InventoryAnalytics`, `PlanCatalog`, `LiveHistory`, `ApiStaffManagement`, and `LiveAttendance` show `SkeletonStatGrid`/`SkeletonTable` on initial load and preserve existing data with `.is-refreshing` on filter/refresh.

## Tasks

- **T1** (`S1`, `S2`, route: `inline`): Create `frontend/src/shared/Skeleton.tsx`, extend `Button` with `loading` in `frontend/src/shared/ui.tsx`, add CSS tokens/animations/reduced-motion rules in `frontend/src/styles.css`, and add unit tests in `frontend/src/shared/__tests__/Skeleton.test.tsx`. Status: `done` (GREEN: `Skeleton.test.tsx` 4/4, `typecheck` 0 errors).
- **T2** (`S3`, route: `inline`): Update Reception (`useCheckoutCatalog.ts`, `ProductCatalogPanel.tsx`, `ApiReceptionHome.tsx`, `ApiMembers.tsx`, `LiveReceptionInventory.tsx`, `Shifts.tsx`, `MemberSearch.tsx`) with skeletons, in-place refresh, and search spinner + focused tests. Status: `done` (GREEN: `ApiReceptionHome.test.tsx` 23/23, `ApiReceptionHome.behavior.test.tsx` 7/7, `Members.test.tsx` 44/44, `MemberDetail.test.tsx` 21/21).
- **T3** (`S4`, route: `inline`): Update Owner (`LiveOverview.tsx`, `Overview.tsx`, `ExpenseReport.tsx`, `CollectionsView.tsx`, `ExpensesView.tsx`, `InventoryAnalytics.tsx`, `PlanCatalog.tsx`, `LiveHistory.tsx`, `ApiStaffManagement.tsx`, `LiveAttendance.tsx`) with skeletons and in-place filter/refresh + focused tests. Status: `done` (GREEN: full `vitest run` 166/168 files, 1296/1298 tests; `App.test.tsx` 24/24 isolated; remaining 1 failure is pre-existing `architecture.test.ts` on untouched `GimiChatWidget.tsx`).

## Log

- **L1** (2026-11-18): User request: `/plan por favor ayudame a ver como incluir un esqueleto de carga para mejorar la ux al momento de cargar cosas, para que no aparezcan de la nada, y ver que otras cosas asi podemos agregar para mejorar la experiencia de usuario`. User approved full plan: `aplica el plan completo`.
- **L2** (2026-11-18): Implemented T1–T3, ran `npm --prefix frontend run typecheck` (exit 0), full `npm --prefix frontend test -- --run` (166/168 files, 1296/1298 passed; `App.test.tsx` timed out under full-suite parallel load and passed 24/24 when re-run with `Skeleton.test.tsx`; `src/test/architecture.test.ts` failed on pre-existing `features/gimi/GimiChatWidget.tsx -> ../../demo/adapter` outside our diff).
