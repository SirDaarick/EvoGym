# Modern Web Guidance — EvoGym
Audit the web product and separate prototypes; install the project skill and correct verified issues.
Branch: codex/modern-web-guidance | single integration branch | Vitest, TypeScript, Playwright, legacy-scan | estimate: 500–650 authored lines, excluding generated catalog and third-party assets.
## Specs
- S1: "puedes revisar que se siga esta guia sobre web moderna en evogym npx modern-web-guidance@latest install" — project-local guidance, verify availability.
- S2: "si, pero me gustaria que fuera un escaneo completo" — cover all catalog categories, separate automatic findings, applicability and runtime gaps.
- S3: "si, pero me gustaria que fuera un escaneo completo" — correct applicable findings, check behavior and rescan.
- S4: "hazla con gpt 6.2 sol" — use GPT-6.2 Sol for delegated audit work.
- S5: "una rama, pero si procede" — keep all work on one local branch; no publish.
## Tasks
- T1 S1 inline: local skill installation and readback — 3927a6f, SHA-256 match, CLI 1.0.4.
- T2 S2 S4 delegated mapping (catalog exceeds inline budget), inline synthesis — b312e99, 214/214 IDs matched; docs/audit/modern-web-guidance.md.
- T3a S3 S5 inline: heartbeat and PWA — 95ea845, 5e3432f; RED then 22 passed.
- T3b S3 S5 delegated: tab and table keyboard semantics — 08cff1e; 5 RED, 63 GREEN.
- T3c S3 S5 delegated: modal focus and dismissal — afcf449; 6 RED, 16 GREEN and Chromium probes.
- T3d S3 S5 delegated: appearance, motion and contrast — f155c36; 9 RED, 100 GREEN.
- T3e S3 S5 inline: composition and phone — a40110f, 40 passing; supplements afcf449, JS e9fa894, typecheck 587734d; scan 21 to 16; 1,150/1,152 full, baseline locker failures fixed in 2b36682, 8/8 targeted.
## Log
- L1: puedes revisar que se siga esta guia sobre web moderna en evogym npx modern-web-guidance@latest install
- L2 2026-12-11: si, pero me gustaria que fuera un escaneo completo
- L3 2026-12-11: hazla con gpt 6.2 sol
- L4: Baseline 5cb8686bfb0205bda67917fec2a6e9b5e71e5258; clone review disabled. No remote operations.
- L5: Installed official SKILL.md and license from the published package. Its npx commands fetch guides on demand; no global settings or experimental opt-ins.
- L6: Three GPT-6.2 Sol partitions (100, 80, 34). 21 frontend candidates, 64 including tests/docs; one prototype finding. Expanded scope includes seven IME handlers, modal focus, tabs, sorting, theme, motion, scrollbars, PWA and heartbeat. Revised forecast 500–650 authored lines with regression tests; chain strategy required before next commit.
- L7 2026-12-11: una rama, pero si procede
- L8: Single local branch from 3927a6f. Parallel writers own independent multi-file UI units with tests. Parent owns git, shared integration and final checks.
- L9: Heartbeat timer now reaches fetch; browser installation consumes its single-use event before awaiting a choice. Focused tests: 2 files, 22 passed. RDD disabled/unmanaged.
- L10 2026-12-11: continua
- L11: GPT-6.2 Sol usage limit interrupted all three writers. Preserved partial changes unstaged. Resume T3b–d from git status, then T3e, typecheck, suite, Chromium, scan and independent verification. Risk item 4: asynchronous heartbeat and single-use event handling.
- L12 2026-12-11: continua con el mismo, ya se renovo su uso
- L13: Resumed the same three GPT-6.2 Sol workers. Locked dialog Chromium probes passed including repeated Escape, native focus return and drag dismissal. Preserved dark default. Focused catalog RED/GREEN, typecheck and 20 widget/pairing tests passed. Staged assessment high; clone-local RDD disabled/unmanaged. 1,522 changed lines including skill/license, tests and docs through 587734d.
- L14: Typecheck, build and 3 Chromium demo E2E passed. Bundle warnings remain. Baseline and candidate reproduced the same two expired fixture failures. Date-only fix passed 8/8 in workspace and scratch. Independent Sol verifier passed S1–S5, including abort during body read and PWA replacement. No production, AT, Safari or Firefox proof. No push. Scratch cleanup blocked by local execution policy.
