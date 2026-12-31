# Reception station access

Objective: a reception computer authorized once by an Admin, per-employee phones, and no access without a device check.
Branch: `feat/reception-station-access` (from `codex/modern-web-guidance`, merged with `main`). Delivery: `exception-ok` (user asked for one merge to `main`).
Runners: `api/.venv/Scripts/python.exe -m pytest` from `api/`; `npx vitest run`, `npx tsc -b` from `frontend/`.

## Specs

- **S1** Admin signs in once (password, plus the authenticator code on new devices) and presses an explicit button to turn that computer into the reception of one branch. Signing in alone never links the computer. Linking ends that Admin session.
- **S2** A station lists only active employees of its branch. Each one enters with their own PIN. No Admin needs to be present.
- **S3** The station authorization lasts 90 days and renews on every successful PIN. Listing profiles or a wrong PIN does not renew it.
- **S4** Only an Admin can revoke a station. An employee cannot unlink it, and typing a phone code on it does not replace it.
- **S5** Admin password recovery does not cut off an authorized station.
- **S6** A phone linked by code shows and enters only that employee; linking another phone revokes the previous one (already implemented, keep).
- **S7** Entering as Admin always requires the password, except when reloading the same tab that already entered.
- **S8** `POST /api/v1/auth/staff/sessions` (PIN without any device check) is removed.
- **S9** One active employee session per station: a new PIN entry closes the previous one.
- **S10** Reception locks only with the "Bloquear" button and asks for the PIN. The sale in progress stays on screen and the cash shift is not touched. An idle Admin is signed out after 15 minutes on a station and never elsewhere (2026-12-29).
- **S11** An unauthorized device shows only the Admin form and the code entry, never profiles.
- **S12** The previous way (Admin session open on the computer, employees enter by PIN) keeps working until that computer is authorized, so reception is never left out. "Cambiar perfil" from the Admin profile shows the profile list and keeps that session, except on an authorized device, where it ends (2026-12-29).
- **S13** After signing in (and after the device approval on a new device), an Admin without an authenticator sees "Protege tu cuenta" with the QR before the panel. It is mandatory by default. A developer can make it optional in Desarrollador, Accesos y entrega; then "Ahora no" postpones it until the password is typed again (2026-12-30). The screen enforces it, not each API route: whoever holds an approved session could also enroll.

## Tasks

- [x] T1 Station backend (S1-S5, S9) - inline - 99ea543
- [x] T2 Remove the endpoint without device check (S8) - inline - 99ea543
- [x] T3 Station UI, Admin password gate (S1, S2, S4, S7, S11, S12) - inline - 6495495, dcb6750
- [x] T4 Inactivity lock (S10) - inline - 6495495
- [x] T5 Audit fixes and full verification - inline, plus one independent verifier (Risk item 2: auth) - 48a4cb9, df7b4f4, dcb6750, 250ffef, 947c292

## Log

- **L1** (user, verbatim) "si por fa ayudame a hacer lo que dijimos de que quede bien el login y la forma de usarse, y a revisar esta rama de modernweb de que todo este bien hecho y a mergearlo en main y subirlo al vps para que todo funcione bien ahi igual, si puedes hacer auditoria de otras mejoras por fa hazlas sin dudar para saber que todo esta bien hecho e implementado"
- **L2** (user, verbatim, agreed design) "Vale entonces funciona de la siguiente manera, existe un login que ademas tiene lo del google auth, donde solo el admin puede entrar, si entra una vez, el dispositivo queda vinculado 90 dias y se renueva cada que alguien entra satisfactoriamente. Pero en el login tambien hay un icono para poner un codigo, ese es el que da el admin, al entrar con ese codigo, queda vinculado ese dispositivo solo para el usuario para el que fue generado, el solo podra ver y entrar a su perfil y quedara vinculado ese dispositivo a ese usuario y solo podra utilizar ese, si quiere entrar desde otro debera de pedir otro codigo, algo asi funcionaria no?"
- Decision: linking needs an explicit button, so an Admin signing in on a personal laptop does not turn it into a reception.
- Decision: no separate idle limit for stations; 90 days since the last correct PIN already is one.
- Decision: no remote station code. If the station is lost, an employee code (existing) gets one person in until an Admin reaches the computer.
- The `reception_stations` table already supports this; no migration.
- 2026-12-12 Checks: frontend 956 Vitest passed (before dead-code removal), `tsc -b` and `vite build` clean; Playwright live flow 3/3 in Chromium against a scratch API (authorize PC with TOTP, sell cash and card, Admin on the same PC, close and open the shift).
- 2026-12-12 Browser checks: lock appears after 5 real idle minutes and keeps the sale; a wrong PIN stays locked; one day before expiry a PIN renews to 90 days; an expired PC shows only the Admin login; a phone code works once and shows only that employee.
- 2026-12-12 Audit fixes: 48a4cb9 (Gimi replied with model instructions, and "así no" confirmed a draft), df7b4f4 (backup codes unusable after the signing secret changed), dcb6750 (unused login screens, clearer verification and pairing steps).
- 2026-12-12 Independent verifier: S1-S9, S11, S12 pass; one S10 blocker (an unlock during an outage replaced the live session) fixed in 250ffef with `ReceptionOutage.test.tsx` (RED on the old code).
- 2026-12-12 Full suites on the final code: backend green with disposable Postgres (16 stale or environment failures fixed or rerun green), frontend 948 passed. New web against the previous API also keeps the old way of entering working.
- 2026-12-29 (user, verbatim) "es que no me agrada nada lo de la inactividad" and "si hazlo asi, para que sea comodo": S10 rewritten. An Admin session due for renewal while offline now waits for the connection. Risk: item 2 (auth).
- 2026-12-29 (user, verbatim) "lo pongo para cambiar de perfil y me pide usuario y contraseña, pero yo quiero ver los cuadritos de los perfiles para seleccionar uno y entrar con pin": S12 rewritten. Risk: item 2 (auth).
- 2026-12-12 Pushed to `main` (947c292). Pending: deploy the API to the VPS and authorize the reception PC. Risk: item 2 (auth).
- 2026-12-18 (user, verbatim) "Sí, las tres": S10 idle time raised to 15 minutes with a "Bloquear" button, phone pairing by QR or link with explicit confirmation, and visible pairing text. An independent verifier found that browser Back removed the lock without a PIN (also before this change); the lock now lives in `ProductAccessProvider`, pinned by `RootApp.test.tsx` (RED first). Frontend 952 passed. Pending: manual checks in `docs/ROADMAP.md` T7.8. Risk: item 2 (auth).
- 2026-12-30 (user, verbatim) "pero es que no se puede hacer como lo tipico de que al iniciar sesion te pide scanear el qr con el autenticador y asi?", then "Obligatorio" and "pero que en desarrollador pueda cambiarlo a si lo quiero obligatorio, u opcional o asi": S13 added. Migration `0078_admin_access_settings` creates one empty table. Risk: items 1 and 2 (new table, auth).
