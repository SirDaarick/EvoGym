Objective: make EvoGym deployable to a VPS (API + PostgreSQL, Docker) with the frontend on Cloudflare Pages.
Branch: feat/production-deployment · Delivery: ask-on-risk · Runner: docker compose config, vite build, pytest (api).

## Specs

- S1: "se pasara el sistema a un vps y cloudflare para frontend" — API and database run in Docker on a VPS; frontend is hosted on Cloudflare Pages.
- S2: "me gustaria dejar todo listo" — repository contains everything needed to deploy, plus a step-by-step guide, without requiring source changes at deploy time.
- S3: "no quiero ponerlo cada vez, si dejalo por defecto ahi" — dev server defaults to port 8005.

## Tasks

- T1 (S3) inline — dev port default 8005 — done, 5bf7894
- T2 (S1, S2) inline — API Dockerfile, prod compose (pgvector Postgres + API + Caddy), Caddyfile, env template — done
- T3 (S1, S2) inline — Cloudflare Pages Function proxying /api/* to the VPS with an origin secret — done
- T4 (S2) inline — deployment guide docs/deploy.md — done
- T5 (S2) blocked — Needs decision: production admin login needs an email delivery adapter and a production owner bootstrap (see L3)

## Log

- L1 (2026-11-21): "un no tengo nada, pero pues me gustaria dejar todo listo, me ayudarias?" — after: "el plan es que se pasara el sistema a un vps y cloudflare para frontend, esta todo listo en dockers o como lo gestionamos para que quede todo listo?"
- L2: Findings: prod compose used postgres:16-alpine without pgvector (migration 0056 runs CREATE EXTENSION vector); no API image; frontend calls relative /api/v1 paths (158 calls) so a same-origin proxy is needed; auth rate limiters key on request.client.host, so the real client IP must be forwarded through the proxies.
- L3: Blockers outside infra: `app = create_app()` has no recovery_delivery, so admin login from a new device returns None (app/auth/admin.py:214); bootstrap_owner CLI only accepts local test databases. Both are auth changes (high risk) and need a product decision (email provider).
- L5: Local prod-stack smoke surfaced undeclared runtime deps (pymupdf, httpx, openpyxl, python-multipart); added to pyproject. Verified: all migrations through 0068 on pgvector image; Caddy 403 without/with wrong secret; /health/ready 200 and /docs 404 through Caddy; per-client-IP rate limit (IP A 429 after 20, IP B unaffected); Pages Function self-check with mocked fetch. Stack and volumes removed afterward.
- L4: Migrations stay manual (`docker compose run --rm api alembic upgrade head`), matching api/README.md policy of no automatic production migrations.
