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
- T2 S2 S4 delegated mapping (catalog exceeds inline budget), inline synthesis — 214/214 IDs matched; docs/audit/modern-web-guidance.md.
- T3a S3 S5 inline: heartbeat and PWA regression fixes — pending.
- T3b S3 S5 delegated: tab and table keyboard semantics — pending.
- T3c S3 S5 delegated: modal focus and dismissal — pending.
- T3d S3 S5 delegated: appearance, motion and contrast — pending.
- T3e S3 S5 inline: composition, phone and JS fixes, suite and scan — pending.
## Log
- L1: puedes revisar que se siga esta guia sobre web moderna en evogym npx modern-web-guidance@latest install
- L2 2026-12-11: si, pero me gustaria que fuera un escaneo completo
- L3 2026-12-11: hazla con gpt 6.2 sol
- L4: Baseline 5cb8686bfb0205bda67917fec2a6e9b5e71e5258; clone review disabled. No remote operations.
- L5: Installed official SKILL.md and license from the published package. Its npx commands fetch guides on demand; no global settings or experimental opt-ins.
- L6: Three GPT-6.2 Sol partitions (100, 80, 34). 21 frontend candidates, 64 including tests/docs; one prototype finding. Expanded scope includes seven IME handlers, modal focus, tabs, sorting, theme, motion, scrollbars, PWA and heartbeat. Revised forecast 500–650 authored lines with regression tests; chain strategy required before next commit.
- L7 2026-12-11: una rama, pero si procede
- L8: Single local branch from 3927a6f. Parallel writers own independent multi-file UI units with tests. Parent owns git, shared integration and final checks.
