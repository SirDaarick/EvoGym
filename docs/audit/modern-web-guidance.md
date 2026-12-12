# EvoGym · Modern Web Guidance audit

Baseline 5cb8686 · 2026-12-11 · CLI 1.0.4 · 214 unique guides across 17 categories.
This is a source-level applicability review, not a cross-browser certification. The catalog IDs below were compared to the CLI list; none missing or duplicated. Counts are guides, not defects. Several guides describe the same gap.

## Follow-up · 2026-12-11

The inventory below records the original assessment, not a current defect count. The same 38 deterministic rules returned **21 → 16** candidates. Independent comparison verified the 214 IDs and both scan counts.

- Fixed: heartbeat cancellation and recovery, consumed PWA prompts, seven composition-sensitive keyboard handlers, mobile phone input, partial update error causes, keyboard tabs, sortable headers, native expense and supplement dialogs, explicit theme precedence and persistence, browser chrome, reduced motion and scrollbar contrast. The default remains dark.
- Retained **16** matches: one optional sidebar animation, three shared-station credential fields, five component theme overrides covered by global styling, one cancellable heartbeat timer now wired to fetch, and six nonmutating array copies. The frontend declares ES2022 libraries; adopting ES2023 array methods requires an explicit compatibility decision. These are not 16 verified defects.
- Verification: TypeScript and production build passed. Vite warned about mixed static/dynamic imports and chunks above 500 kB. Chromium passed three demo flows and isolated dialog probes, including nested focus restoration and repeated Escape while locked.
- Vitest: 1,150 of 1,152 passed in the full run. Both failures reproduced on the baseline: two active locker fixtures had expired. Pinning only the test date restored all eight cases in that file; the full suite was not rerun after this test-only correction.
- Independent probes verified abort during response-body reads, unchanged offline data after cancellation, recovery and replacement of pending installation prompts. No production API, Safari, Firefox, device, assistive technology or field-performance certification is implied.
- Review follow-up: synced `ReceptionDialog` `onClose` when `dismissible` is `true`, fixed `DemoSuplementosModal` IME `preventDefault` ordering and migrated it alongside `PointPaymentModal` to `ReceptionDialog`, excluded native `<dialog>` elements from `ApplicationShell` edge-swipe, honored `prefers-reduced-motion` in `AnimatedList` keyboard scrolling, added `aria-controls` linkage in `LiveGimiDashboard`, and consolidated four read-only theme observers onto `useIsDarkMode`.

## Method

- Run `npx modern-web-guidance@1.0.4 legacy-scan frontend --max-files 0 --json` (38 deterministic guides; 21 candidates). Including documentation and tests returns 64 total, not 64 production issues.
- Scan `odd/previews` separately with `--include-docs-and-tests`: one table clearing pattern in admin-staff-management.html:1095, outside the shipped app.
- Classify the full catalog against React/Vite product and demo code, global styles, PWA and offline paths. Do not enable experimental APIs or treat alternative designs as mandatory features.
- Reproduce the inventory with `npx modern-web-guidance@1.0.4 list` and `list --categories`. See [Chrome's workflow](https://developer.chrome.com/docs/modern-web-guidance/modernization-workflow).

## Evidence and priorities

Paths relative to frontend/src at the baseline.

| Priority | Behavior | Evidence and acceptance test |
|---|---|---|
| High | Heartbeat | offline/connectivity.ts:77 and offline/syncApi.ts:196: controller never reaches fetch. Abort at 4 s, report offline and allow the next check. |
| High | Text composition | GimiChatWidget:225, MemberSearch:372, PlanEditor:173, CasillerosModal:978, GuantesModal:768, ReceptionHome:1036, SuplementosModal:372. Enter must not submit, select or advance while composing; retain ordinary Enter. |
| High | Dialog focus | GastoModal:206,340 and SuplementosModal:25 use ARIA overlays. Check focus entry, containment, Escape on topmost only, locked states and return. Compare shared/components/ui/Dialog.tsx:54. Also exercise nested checkout and rental overlays before migration. |
| Medium | Installation | shared/usePwaInstall.ts:159 retains a dismissed one-shot prompt. Retire the used event without clearing a replacement; keep manual instructions. No experimental install API needed. |
| Medium | Keyboard tabs | Members:701,830 and LiveGimiDashboard:141 need a roving tab stop and arrow navigation. ComponentCatalog:174 is a reference. |
| Medium | Sorting | InventoryAnalytics:921 and PlanCatalog:422 omit aria-sort. Announce the active column and direction as in Members:248. |
| Medium | Preferences | LiveMembershipCheckout:217 ignores explicit light on a dark OS. Reuse shared/theme.ts. LiveGimiChatPane:64 forces smooth scrolling. Respect reduced motion. |
| Medium | Color and scrolling | AnimatedList.tsx:88–118 and AnimatedList.css:36–62 use translucent thumbs with low contrast. CurrentPurchaseCard.css:144 has two vendor-only rules. Support standard scrollbar properties and native high contrast. |
| Medium | Global theme | ../index.html:2,6 fixes dark with light browser chrome. ApplicationShell:134 does not persist selection. Design.md specifies light; default mode is still open in docs/audit/06-reuse-roadmap.md:117. Keep product default separate from correcting explicit overrides. |
| Low | Mobile forms | LiveMemberRegistration:93 uses text for phone. Use tel input without adding customer autofill on a shared terminal. |

### Static scan disposition

- One sidebar height animation (styles.css:73): optional enhancement; retain fallback and reduced motion.
- Three credential fields (StaffAccessPage:127,131,146): staff PIN and station secret, not ordinary reusable account passwords. Do not enable shared-device autofill indiscriminately. OperationalLogin:20 already distinguishes standard credentials.
- Five dark theme selectors: global scheme exists in styles.css:423–475. Do not remove component overrides solely due to file-local matches. Two scrollbar selectors: see above.
- Two Enter matches: contextual review expanded coverage to seven. Eight JS matches: disconnected heartbeat, six copy operations and catalogApi:154 wrapping a partial-success error. Prefer copy methods only where target compatibility and sort semantics allow; retain the user-facing partial-success warning when preserving error cause.

### Validation boundaries

- Observed examples include semantic table regions (shared/ui.tsx:97), labeled navigation (ApplicationShell:161–207), escaped React chat text (LiveGimiChatPane:33), exact origin comparison (adminAuthApi:124), branch-local schedule inputs and lazy PWA registration (offline/pwaLifecycle.ts:38).
- Pending: test assistive announcements, zoom, high contrast, touch, focus and clipping in Firefox/Safari and on mobile. Existing Playwright scenarios cover Chromium demo reception only. Profile LCP, INP and long tasks with representative inventory/finance data; source inspection cannot provide field metrics.
- Production SPA/worker headers, offline roster retention and chat disclosures need authorized deployment or policy evidence. API headers alone do not prove document policy. No remote access performed.
- Optional patterns are design alternatives, not failures. No matching feature was identified for the not-applicable group (e.g. passkeys, WebMCP, client AI, WebAssembly, custom elements, cross-document navigation, native card entry).

## Baseline guide inventory

### Gap (17)

`accessibility`, `adapt-scrollbar-to-contrast-preferences`, `browser-ui-theming`, `color`, `customize-scrollbar-color-and-thickness`, `dark-mode`, `dark-mode-toggle`, `dialog`, `forms`, `html`, `ime-safe-enter-submit`, `install-web-app`, `js`, `motion`, `natural-interactions`, `sortable-table`, `tabs`

### Observed (35)

`accordion`, `atrule-support-conditionals`, `autofill-sign-in-form`, `brand-consistent-forms`, `calculate-event-differentials`, `capture-location-agnostic-data`, `checkbox`, `child-state-based-styling`, `conditional-async-dependencies`, `content-based-styling`, `content-first-noise-reduction`, `coordinate-global-events`, `copy-button`, `css`, `css-layout`, `design-token-reactivity`, `dynamic-sort`, `icons`, `improve-text-layout-and-legibility`, `individual-transform-properties`, `interactive-content-reveal`, `navbar`, `optimize-script-priority`, `physics-based-easing`, `required-field-feedback`, `responsive-design`, `responsive-table`, `sanitize-untrusted-html`, `scroll-target-on-load`, `search-hidden-content`, `select-menu-interaction`, `switch`, `typography`, `validate-input-after-interaction`, `validate-origins`

### Pending (32)

`accessible-error-announcement`, `accessible-generated-content`, `break-up-long-tasks`, `card`, `context-menu`, `defer-rendering-heavy-content`, `form-factor-adaptation`, `identify-heavy-scripts`, `identify-inp-causes`, `interaction-paint-timing`, `interactions-in-complex-layouts`, `light-dismiss-a-dialog`, `navigation-drawer`, `optimize-image-priority`, `optimize-preload-priority`, `performance`, `persistent-toast-notifications`, `platform-controls-dismiss-dialog`, `position-aware-tooltips`, `prevent-page-scroll-under-modal-dialog`, `privacy`, `respect-os-text-scale`, `restrict-outbound-connections`, `schedule-tasks-by-priority`, `security`, `single-line-overflow`, `spatial-navigation`, `spinner`, `swipe-to-reveal`, `tooltip`, `trusted-types`, `viewport-aware-dropdowns`

### Optional (42)

`anchor-positioning-tab-underline`, `animate-element-entry-exit`, `animate-to-from-top-layer`, `animate-to-intrinsic-sizes`, `animated-select-picker`, `autofill-highlight-inputs`, `branded-select-styling`, `calculate-with-intrinsic-sizes`, `component-specific-light-dark-theme`, `contrast-color`, `custom-button-actions`, `custom-select-picker-layouts`, `custom-text-decorations`, `declarative-dialog-popover-control`, `defer-work-until-scroll-ends`, `deprioritize-background-fetches`, `directional-navigation-transitions`, `dynamic-sibling-animations`, `dynamic-sibling-styling`, `efficient-background-processing`, `faster-spa-view-transitions`, `fluid-scaling`, `form-fields-automatically-fit-contents`, `group-element-transitions`, `highlight-text-ranges`, `improve-next-page-load-performance`, `menu`, `overflow-clipping-control`, `precise-text-alignment`, `reduce-style-repetition`, `rich-media-picker`, `same-document-transitions`, `scoped-component-transitions`, `scrollability-affordance-hints`, `selector-atrule-combinations`, `size-aware-styling`, `skeleton`, `stack-drill-down`, `state-aware-sticky-headers`, `style-parent-with-has`, `usage-aware-component-variations`, `visual-effects`

### Not applicable (88)

`2d-panning`, `accessible-web-components`, `agentic-forms`, `agentic-javascript-tools`, `app-menus`, `apply-webgl-shaders`, `autofill-address-form`, `autofill-payment-form`, `autofill-sign-up-form`, `batch-analytics-events`, `breadcrumbs`, `calculate-total-foreground-time`, `carousel`, `carousel-slide-effects`, `carousel-snap-highlights`, `client-side-encryption`, `complex-shapes`, `consistent-cross-document-transitions`, `cpp-on-the-web`, `cross-document-transitions`, `custom-elements`, `custom-ml-model-inference`, `data-parallel-computation`, `deliver-optimized-decorative-images`, `detect-initial-visibility-state`, `digital-signatures`, `drag`, `drag-and-drop`, `equal-width-text-lines`, `export-html-media-from-canvas`, `expose-canvas-content-to-browser-features`, `flicker-free-client-side-ab-testing`, `form-associated-custom-elements`, `full-session-analytics`, `hovercard`, `interactive-content-in-3d-scenes`, `interest-triggered-action-previews`, `language-detection`, `language-model`, `large-scene-rendering`, `lazy-load-video-and-audio`, `local-network-access`, `migrate-web-app-origin`, `move-dom-element-without-losing-state`, `out-of-order-html-streaming`, `parallax-scroll-effects`, `passkey-authentication`, `passkey-conditional-create`, `passkey-management`, `passkey-reauthentication`, `passkey-registration`, `passkeys`, `persistent-app-tours`, `persistent-top-layer-ui`, `prerendering-custom-elements`, `progress`, `progress-ring`, `pull-to-reveal`, `quick-sign-ins`, `resolution-optimized-pseudo-elements`, `scroll-completion-effects`, `scroll-entry-exit-effects`, `scroll-position-aware-elements`, `scroll-progress-indicator`, `scroll-snap-realtime-feedback`, `scroll-snap-state-sync`, `scrollspy`, `scrollytelling`, `secure-external-subresources`, `shadow-dom`, `shaped-cutouts`, `shrinking-header-on-scroll`, `slider`, `sms-otp-form`, `sort-high-precision-timestamps`, `styling-web-components`, `summarizer`, `support-global-calendar-systems`, `swipe-to-remove`, `teaser`, `toolbar`, `translator`, `verify-email-ownership`, `visually-stable-font-fallbacks`, `visually-stable-mixed-fonts`, `visually-texture-content`, `web-components`, `webmcp`
