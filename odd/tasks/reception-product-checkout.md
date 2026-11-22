# Reception product checkout
Objective: simplify reception home and product checkout. Branch: `feat/owner-360-overview`. Delivery: `ask-on-risk`; initial forecast ~350 authored lines. Baseline: `af3a691`.
Runners: Vitest and Playwright (frontend); preserve pre-existing working-tree changes and scope all changes to reception home.

## Specs

- S1. “la parte de la seleccion de la caja, por favor pasala al header, a la izquierda de la barra de busqueda, pero si solo hay una caja, que solo se seleccione esa y no aparezca el selector” — move live register selection without changing cart reset, pending-intent binding, or existing default selection when several registers are available.
- S2. “quiero que si diga inicio recepcion, debajo diga productos disponibles y debajo lo de selecciona productos y eso, quitando el texto de donde salen los productos seleccionables” — one heading hierarchy in reception home; do not repeat catalog headings or guidance.
- S3. “en la parte de la compra actual, quiero que aparezca el prodducto y los botones cuadrados que se usan en los productos para agregar, restar, o quitar, en lugar del boton que dice quitar” — preserve stock limits, disabled controls and totals.
- S4. “el de buscar socio quiero que abra una animated list como para buscar el socio, y quitar el boton de desasignar, que sea una x a la derecha del nombre dentro del buscador” — reuse the existing animated list pattern and keep a keyboard-accessible clearing control.
- S5. “quita el glow de arriba donde dice carrito y abajo el boton de proceder al cobro” + “solo quitar el glow” — keep the proceed action, remove only decorative glow on the cart tab and proceed button, preserve focus indication.
- S6. “quitar las leyendas naranjas dentro de cuando se selecciona en efectivo, y mejorar el diseño de la parte para dar cambio o dejar el extra como saldo a favor y eso” — remove redundant informational callouts from cash presentation, retain actionable errors and safe clarification of partial payment, range, and credit; no settlement behavior changes.
- S7. “ayudarme a ver por que no funciona la parte de transferencia” + “lo de la transferencia no lo arregles ahora, despues lo hare” — diagnosis only, no transfer changes.
- S8. “quiero mantener el mismo diseño que tenia pero con el texto de ahorita, es decir, la primer linea en naranja, la segunda un poco mas grande y el texto de debajo mas pequeño” — retain the latest wording and heading semantics, restore orange eyebrow styling, larger section title and smaller hint.
- S9. “el boton de devoluciones y el de merma quede junto a los de arriba con el tamaño y forma que tienen los de arriba para que sean 7 en lugar de 5, quedando encima de compra actual y moviendo lo de compra actual hacia abajo alineandolo con los productos” — full-width toolbar above both columns; preserve each action’s eligibility and modal wiring.
- S10. “el buscador para asignar el socio va algo lento, quiero que vaya igual de rapido que el buscador del header” — cached results should filter immediately after loading; network fallback should use the same 180 ms debounce as the header, without losing offline or member-credit behavior.
- S11. “los botones para agregar, quitar y eso de la compra actual, quiero que esten horizontalmente pegados a la derecha en lugar de abajo” — keep quantity controls adjacent on the right of the cart item, preserving accessibility, stock bounds and locked state on desktop and mobile.

## Tasks

- [ ] T1 · S1–S4 · delegated (independent reception shell/cart unit; disjoint from checkout UI) · implemented and verified; delivery strategy/commit pending.
- [ ] T2 · S5–S6 · delegated (independent shared checkout presentation unit; disjoint from shell/cart) · implemented and verified; delivery strategy/commit pending.
- [x] T3 · S7 · inline read-only · live checkout disables transfer, submit rejects it and product API exposes cash/card only; explained, no commit.
- [ ] T4 · S8–S9, S11 · delegated (independent layout and markup with dedicated tests; disjoint from member search) · implemented and verified; delivery strategy/commit pending.
- [ ] T5 · S10 · delegated (independent searchable member directory and tests; disjoint from layout) · implemented and verified; delivery strategy/commit pending.

## Log

L1 — ahi mismo ayudame con los siguientes puntos, la parte de la seleccion de la caja, por favor pasala al header, a la izquierda de la barra de busqueda, pero si solo hay una caja, que solo se seleccione esa y no aparezca el selector, ademas el titulo de arriba donde dice inicio de recepcion es super redundante, quiero que si diga inicio recepcion, debajo diga productos disponibles y debajo lo de selecciona productos y eso, quitando el texto de donde salen los productos seleccionables, en la parte de la compra actual, quiero que aparezca el prodducto y los botones cuadrados que se usan en los productos para agregar, restar, o quitar, en lugar del boton que dice quitar, ademas quita el glow de arriba donde dice carrito y abajo el boton de proceder al cobro, ademas el de buscar socio quiero que abra una animated list como para buscar el socio, y quitar el boton de desasignar, que sea una x a la derecha del nombre dentro del buscador, quitar las leyendas naranjas dentro de cuando se selecciona en efectivo, y mejorar el diseño de la parte para dar cambio o dejar el extra como saldo a favor y eso y ayudarme a ver por que no funciona la parte de transferencia

L2 — solo quitar el glow, lo de la transferencia no lo arregles ahora, despues lo hare

L3 — Native review is clone-local off. T1 and T2 share only the integration convention `className="reception-product-purchase"` on the demo and live `CurrentPurchaseCard` instances; T2 reads this existing prop, without a new public prop. Existing `CurrentPurchaseCard.css`, global CSS, and pending product name fix are not edit surfaces for this delivery.

L4 — T2 preserves cash settlement and other checkout surfaces. Writer and parent both observed 41 passing tests with `npm test -- src/features/reception/CurrentPurchaseCard.credit.test.tsx src/features/reception/LiveMembershipCheckout.test.tsx`. Native assessment could not classify the dirty tree without untracked declarations; that result does not supply verification.

L5 — T1 worker observed 73 passing focused tests; parent observed 86 with the two existing owner-navigation assertions updated to the requested heading. Escalated assessment named item 3 (shared controls and checkout consumers) but still required untracked declarations. The authored source/test change now totals approximately 608 lines; `ask-on-risk` requires a slice strategy before commits.

L6 — Full Vitest before final layout refinements: 1,272 passed, two failed (`App.test.tsx` 15s timeout; `architecture.test.ts` rejects the GimiChatWidget demo import). TypeScript passed. The stricter live and demo heading assertions both failed before relocating the catalog text and passed after; final typecheck passed. Final CSS raises selector specificity for the explicit dark-theme glow and keeps cash radio width intrinsic.

L7 — Chromium confirmed no box shadow on the active checkout tab and on the enabled proceed button both normally and on hover in dark mode, and confirmed that proceeding still calculates change. Full Playwright suite: five passed. Independent verification is applicable for item 3 (unchanged consumers of the two shared components).

L8 — Independent verification: 88 candidate and 75 baseline focused tests passed. The architecture failure was identical in both; the App timeout case passed when isolated in both. The verifier reported no reproduced item 3 blocker; the parent retains the direct S1/S2/S4 test and S5 browser evidence. The proposed quantity-control parity probe was added to the public ProductCard test; 4 passed. Scratch copy removed.

L9 — Working-tree changes are verified but not committed. Pending decision: stacked slices toward main, or slices chained on a feature branch. Neither option authorizes publishing.

L10 — ayudame con algunas cosas, en la parte de texto de arriba, quiero mantener el mismo diseño que tenia pero con el texto de ahorita, es decir, la primer linea en naranja, la segunda un poco mas grande y el texto de debajo mas pequeño, ademas ayudame a hacer que el boton de devoluciones y el de merma quede junto a los de arriba con el tamaño y forma que tienen los de arriba para que sean 7 en lugar de 5, quedando encima de compra actual y moviendo lo de compra actual hacia abajo alineandolo con los productos, ademas el buscador para asignar el socio va algo lento, quiero que vaya igual de rapido que el buscador del header, ademas los botones para agregar, quitar y eso de la compra actual, quiero que esten horizontalmente pegados a la derecha en lugar de abajo

L11 — The latest scope changes reopen integrated S2–S4 proof as applicable. T4 owns `ApiReceptionHome.tsx` while running; the parent will connect T5’s `openSearch` to the assignment field’s `onSearchOpen` after both workers finish. Do not include unrelated existing dirty files or stage/publish any work.

L12 — T5 worker observed six hook-test RED failures and 12 focused GREEN tests. Parent tightened the public flow probe: before the integration wire, the member request used `limit=20` instead of the expected lazy directory `limit=100`; no startup request was observed. Assessment named item 4 (request ordering), but native classification was unavailable due to mixed untracked worktree inventory.

L13 — T4 observed seven behavioral RED failures and two visual RED failures before the layout changes; final 46 focused and eight Playwright tests passed. T5 wiring passed integration. A stale highlight could assign the replacement result at the same index, so the field now retains the member ID and ignores removed results; the regression reproduced first and then passed. Combined focused tests: 59 passed. Final TypeScript passed. Shared shortcut icons moved into their sole consumer to remove the demo/live dependency cycle.

L14 — Independent full Vitest in scratch: 1,284 passed, one unchanged baseline architecture failure (GimiChatWidget demo import). Item 4 ordering probes passed; no reception blocker reproduced. Scratch removed and diff check passed. Changes remain local and unstaged; the previously requested delivery strategy remains open.
