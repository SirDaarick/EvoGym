# Unified operations platform

Objective: one visual language, plain Spanish copy, a 360 owner dashboard, shared documents, a useful chatbot and a developer console.
Branch: `feat/unified-ops-platform` (from `origin/feat/simplify-owner-dashboards`, d44d98e). Delivery: work-unit commits, `exception-ok` (the user asked for one deploy).
Test runners: `api/` pytest, `frontend/` vitest, `tsc`, Vite build, Playwright against the isolated `evogym_qa` database.

## Specs

- **S1** "Unificar la interfaz, teniendo en cuenta que el estilo visual de la parte de recepcion donde es como el estilo que quiero seguir las tarjetas bentobox y el estilo de las tarjetas como con sombras y asi, ya que hay bastantes zonas donde no se ve asi, como que se cambiaron por tarjetas con bordes blancos, entonces por fa ayudame a unificar eso por que incluso hay cosas de la interfaz que no tiene como diseño es solo como html y se ve feo"
- **S2** "Unificar textos, que sean sencillos pero entendibles para saber que se hace y como, textos en español, enfocados 100% al usuario recepcionista o admin, nada de cosas tecnicas sobre el desarrollo en la interfaz"
- **S3** "Mejorar el apartado de admin para los dashboards que sean dashboards utiles con buen diseño que aprovechen el espacio y que las graficas utilizadas sean las mejores para su proposito, teniendo cuenta que en la parte de la pantalla principal el objetivo es que sea como una vista 360 a cada aspecto del negocio y que cada apartado mostrado sea una pestaña en el lateral para ver ese apartado mas a detalle"
- **S4** "Un apartado para poner documentos y lo puedan tener a mano los recepcionistas, el admin sube los documentos"
- **S5** "Validar que el chatbot sea realmente util"
- **S6** "Haz pruebas de situaciones que cubran todas las posibilidades del sistema para validar su funcionamiento, comprobando tanto en la interfaz, backend y base de datos se haga lo que se tiene que hacer"
- **S7** "Generar un perfil de desarrollador, donde yo pueda entrar a monitorizar todo, rendimiento, bug, consumo, logs, tiempo operativo, todo para estar seguros de que todo funciona y agregar un apartado en la pagina como para enviar un reporte de un bug o algo que llegue a ese apartado"
- **S8** "Subir todo al vps y comprobar que todo funcione bien ahi"

Assumptions: documents are stored in PostgreSQL because the VPS has no object storage; the developer profile is an administrator account with a developer flag.

## Tasks

- [x] T1 (S1, S2) Shared card style, spacing and plain copy. Route: inline.
- [x] T2 (S3) 360 overview and detail dashboards. Route: inline.
- [x] T3 (S4) Documents: migration, API, admin and reception pages. Route: inline.
- [x] T4 (S5) Chatbot correctness, safety and reception access. Route: inline.
- [x] T5 (S7) Developer console, monitoring storage and problem reports. Route: inline.
- [x] T6 (S6) Scenario matrix through UI, API and database. Route: inline.
- [x] T7 (S8) Deploy and live verification. Route: inline.

## Log

- **L1** (user, verbatim) "quiero que me ayudes a las siguientes cosas," followed by the eight points quoted in S1 to S8.
- **L2** (user, verbatim) "por favor asegurate de que estaras trabajando con la ultima version". d44d98e contains every local and remote branch; work starts from it.
- Root cause for S1: containers use `--color-boundary` (control contrast) instead of `--color-divider`.

### 2026-12-19 checkpoint (usage limit)
- Steps 1-5 done; step 6 (developer page, documents, reports) built, live check partial; step 7 in progress; step 8 (VPS) not started.
- Verified live (UI + database): open shift, cash/card/transfer/partial/credit sales, expense, extra, waste, return, new member, membership sale, check-in, glove rental and return, Gimi expense and check-in as reception, problem report, reception blocked from admin.
- Fixed while testing: deadlock between a sale and any authenticated request of the same person (`lock_receptionist_grant`), hidden error when opening a shift, stale "Compra registrada", plan duration unit.
- Next: locker rental, shift close, debt payment, renewals, payroll, staff attendance, documents upload/read/delete, developer inbox reply, transfer review as admin; Gimi must read "a <payee>" in expenses; screenshots of the developer page with data, mobile and light theme.
- Later the same day, verified live (UI + database): glove and locker rental, locker renewal and cancellation with refund, membership renewal, second entry, cash debt payment, staff entry and exit, stock entry, shift close with a $12.50 shortage (comment required, sales blocked afterwards, shown to the owner in Alertas and Resumen), transfer partially accepted, payroll advance and payment, product create/edit/deactivate, documents upload/open/delete and fake file rejection, report reply.
- Fixed while testing: expense payee after "a <Name>", member search with accents or another word order, date-only values shifted one day, narrow tables on phones.
- Full vitest: 944 of 945 passed; the remaining test expected the removed internal order id and passes after its update. Build passes.
- Open: T7. The VPS access to use has not been named by the user.
- Full pytest: 1,091 passed. PostgreSQL suites pass (44 on `evogym_pytest`, the 5 that require the name `evogym_test` there).
- Next: push, merge to main together with the VPS deploy (backup, migrate, role grants, grant_developer), because Pages publishes the frontend as soon as main changes.
- **L3** (user, verbatim) "Sí, súbelo" authorizes the VPS access over SSH, the production deploy and the update of main.
- 2026-12-19 deploy: backup evogym-2026-12-19-1645.dump, rollback image evogym-api:rollback-5873616, migrations 0074 and 0075, role grants, API healthy (403 without the origin secret), main pushed, Pages serves the new bundle and works offline. Overview, attendance and documents queries checked on production data without writing.
- Pending by the user: run grant_developer for their own account; sign in once to see each screen with their session.
- 2026-12-19 signed-in check on the VPS: the deployed image against a disposable copy of that day's backup (removed afterwards). All 26 requests passed as owner: overview, alerts, inventory, members, plans, attendance, finance ledger, Gimi overview, documents (upload, same bytes back, delete, fake file 415), report to developer inbox and reply. A non-owner administrator gets 403 on the overview. Production stayed untouched and has no logged errors.
- Not checked in production: browser screens with the user's session, card terminal, WhatsApp, mail.
- 2026-12-19 fix 885069a deployed: the assistant names the busiest hour and weekday.
- **L4** (user, verbatim) "vale,dejalo en una guia y deten el goal, pero mergea todo a main para que ahi este todo actualizado". Remaining user steps moved to docs/puesta-en-marcha.md; feature closed.
