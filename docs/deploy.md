# Despliegue a producción (VPS + Cloudflare Pages)

```text
Navegador ──► app.tudominio.com (Cloudflare Pages: frontend + función /api/*)
                    │  agrega X-Origin-Auth (secreto) y X-Client-IP
                    ▼
              api.tudominio.com (VPS) ──► Caddy (HTTPS, rechaza sin secreto)
                                            ──► api (FastAPI) ──► postgres_prod (pgvector)
```

El navegador solo habla con Pages (mismo origen, sin CORS). La función `frontend/functions/api/[[path]].js` reenvía `/api/*` al VPS. Caddy responde 403 a cualquier petición que no traiga el secreto, así que la IP de cliente reenviada es confiable para los límites de intentos de login.

## 1. Lo que necesitas

- Un dominio administrado en Cloudflare.
- Un VPS Linux (Ubuntu 24.04, 2 GB RAM mínimo) con Docker y el plugin Compose: `curl -fsSL https://get.docker.com | sh`.
- Firewall del VPS: abrir solo 22, 80 y 443.

## 2. DNS en Cloudflare

| Tipo | Nombre | Valor | Proxy |
|---|---|---|---|
| A | `api` | IP del VPS | DNS only (nube gris) |

`app.tudominio.com` lo crea Pages en el paso 4.

## 3. VPS (API + base de datos)

```bash
git clone <repo> evogym && cd evogym
cp deploy/production.env.example .env.production
nano .env.production   # reemplaza cada change-me con: openssl rand -hex 32
                       # API_DOMAIN=api.tudominio.com
                       # EVOGYM_ADMIN_RECOVERY_BASE_URL=https://app.tudominio.com
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm api alembic upgrade head
```

Las migraciones son manuales a propósito: nunca corren solas al arrancar.

Comprobación (debe responder `{"status":"ok"}`; sin el header responde 403):

```bash
curl -H "X-Origin-Auth: <ORIGIN_SECRET>" https://api.tudominio.com/health/ready
```

## 4. Cloudflare Pages (frontend)

Workers & Pages → Create → Pages → conectar el repositorio:

| Ajuste | Valor |
|---|---|
| Root directory | `frontend` |
| Build command | `npm run build` |
| Build output | `dist` |
| Variables (Production) | `API_ORIGIN=https://api.tudominio.com`, `ORIGIN_SECRET=<el mismo del VPS>` (tipo Secret), `NODE_VERSION=22` |

Después: Custom domains → `app.tudominio.com`.

## 5. Actualizar

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm api alembic upgrade head
```

Pages se redespliega solo con cada push a la rama configurada.

## 6. Respaldos

```bash
docker exec evogym-postgres-prod pg_dump -U evogym -Fc evogym_prod > evogym_$(date +%F).dump
```

Prográmalo con `cron` y copia el archivo fuera del VPS (por ejemplo, a Cloudflare R2).

## Pendiente antes de operar

- **Login del dueño:** la API de producción no tiene servicio de correo, y aprobar un dispositivo nuevo del administrador lo requiere (`api/app/auth/admin.py`). Además, `app/cli/bootstrap_owner.py` solo acepta bases de datos de prueba. Sin esto no se puede crear ni usar la cuenta del dueño en producción.
- **Fotos de gastos:** configurar las variables `EVOGYM_EVIDENCE_*` con un bucket de Cloudflare R2 y su política CORS.
