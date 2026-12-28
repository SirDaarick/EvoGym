# Despliegue a producción (VPS + Cloudflare Pages)

Pasos pendientes después de la última versión: [puesta-en-marcha.md](puesta-en-marcha.md).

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
install -m 600 deploy/production.env.example .env.production
nano .env.production   # reemplaza cada change-me con: openssl rand -hex 32
                       # API_DOMAIN=api.tudominio.com
                       # EVOGYM_ADMIN_RECOVERY_BASE_URL=https://app.tudominio.com/admin
                       # (debe terminar en /admin: ahí vive la página de aprobación y recuperación)
EVOGYM_VERSION=$(git rev-parse --short HEAD) docker compose -f docker-compose.prod.yml --env-file .env.production build api
docker compose -f docker-compose.prod.yml --env-file .env.production up -d postgres_prod
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm migrate
sh deploy/create-app-role.sh
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

Las migraciones son manuales a propósito: nunca corren solas al arrancar. Corren con el usuario dueño de la base (`migrate`), mientras que la API usa `EVOGYM_APP_DB_USER`, que solo puede leer y escribir datos: si alguien explotara la API, no podría borrar tablas ni ejecutar comandos en el contenedor de Postgres. `create-app-role.sh` se puede volver a correr sin riesgo.

Comprobación (debe responder `{"status":"ok"}`; sin el header responde 403):

```bash
curl -H "X-Origin-Auth: <ORIGIN_SECRET>" https://api.tudominio.com/health/ready
```

### Crear la cuenta del dueño (una sola vez)

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm api python -m app.cli.bootstrap_owner --production
```

Pide correo de acceso, correo de recuperación (dos veces), la frase `CREAR DUENO` y la contraseña (mínimo 10 caracteres, con 3 de estos: minúsculas, mayúsculas, números y símbolos).

### Pasar la propiedad a otra persona

Si la cuenta de dueño es de quien instaló el sistema, este comando crea la del dueño real y deja la anterior solo con el apartado **Desarrollador**, sin acceso a socios, caja ni finanzas:

```bash
/usr/local/bin/evogym-backup
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm api python -m app.cli.bootstrap_owner --production --transfer
```

Pide lo mismo que al crear el dueño, pero con la frase `PASAR PROPIEDAD`. El correo debe ser nuevo en el sistema y la contraseña la escribe el dueño. Hazlo fuera del horario de atención: cierra las sesiones de la cuenta anterior y las computadoras de recepción que esa cuenta autorizó, así que el dueño nuevo tiene que autorizarlas otra vez.

En una base de datos nueva y vacía no hace falta: crea al dueño real con el paso anterior y tu cuenta con `grant_developer --login <correo> --create`.

### Primer inicio de sesión del dueño en cada equipo

Cada equipo nuevo del dueño queda pendiente de aprobación hasta abrir un enlace (válido 30 minutos). Con `EVOGYM_ADMIN_APPROVAL_DELIVERY=smtp` (recomendado) el enlace llega por correo al correo de recuperación, usando las variables `EVOGYM_SMTP_*` (cualquier proveedor SMTP con STARTTLS). Sin proveedor de correo, `operator_log` escribe el enlace en el log de la API:

```bash
docker logs evogym-api 2>&1 | grep "OPERATOR AUTH"
```

Abre el enlace `...?approval_token=...` (válido 30 minutos), escribe el código que muestra el equipo que quiere entrar y el inicio de sesión pendiente se completa. Los enlaces de recuperación de contraseña aparecen igual. Quien pueda leer ese log puede aprobar equipos del dueño o restablecer su contraseña: limita el acceso al VPS y la retención de logs. Cuando exista un proveedor de correo, se sustituye esta entrega.

### Autorizar la computadora de recepción (una vez por equipo)

En la PC de recepción, el dueño inicia sesión y en **Personal → Computadoras de recepción** pulsa "Usar esta computadora como recepción". Su sesión se cierra ahí y el personal entra solo con su PIN. La autorización dura 90 días y se renueva con cada PIN correcto; si se borran los datos del navegador hay que repetir este paso.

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
/usr/local/bin/evogym-backup   # respaldo antes de migrar
git pull
EVOGYM_VERSION=$(git rev-parse --short HEAD) docker compose -f docker-compose.prod.yml --env-file .env.production build api
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm migrate
sh deploy/create-app-role.sh   # da permisos a la API sobre las tablas nuevas
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

`EVOGYM_VERSION` es la versión que muestra **Desarrollador → Accesos y entrega**.

### Dar acceso al monitor del desarrollador

El apartado **Desarrollador** solo aparece en las cuentas marcadas desde el servidor:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec api python -m app.cli.grant_developer --login <correo>
```

Pages se redespliega solo con cada push a la rama configurada.

## 6. Respaldos

Respaldo cada hora, guardando 7 días en `/opt/evogym-backups` (solo root puede leerlos):

```bash
install -m 700 deploy/evogym-backup.sh /usr/local/bin/evogym-backup
echo '7 * * * * root /usr/local/bin/evogym-backup >> /var/log/evogym-backup.log 2>&1' > /etc/cron.d/evogym-backup
/usr/local/bin/evogym-backup   # primer respaldo y prueba
```

Cada respaldo correcto queda anotado en la base, y **Desarrollador → Accesos y entrega** muestra el último. Si actualizas el script, repite el `install` de arriba.

Restaurar en una base nueva para comprobar un respaldo:

```bash
docker exec evogym-postgres-prod createdb -U evogym restore_check
docker exec -i evogym-postgres-prod pg_restore -U evogym -d restore_check --no-owner < /opt/evogym-backups/<archivo>.dump
docker exec evogym-postgres-prod dropdb -U evogym restore_check
```

Estos respaldos viven en el mismo disco que la base: copia `/opt/evogym-backups` fuera del VPS (por ejemplo, a Cloudflare R2).

Rotación de logs de Docker (evita llenar el disco y no guarda para siempre los enlaces de `operator_log`), una sola vez por servidor:

```bash
echo '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}' > /etc/docker/daemon.json
systemctl restart docker
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --force-recreate
```

## 7. Mercado Pago

- **Terminal Point (cobro con tarjeta en recepción):** la API usa la Orders API (`POST /v1/orders`, `type: point`). Configura `EVOGYM_MERCADO_PAGO_ACCESS_TOKEN` (token de producción `APP_USR-...`), pon la terminal en modo **PDV** y registra en la caja el `id` exacto que devuelve `GET /terminals/v1/list`. Verificación desde `api/` en tu equipo, con el token en `EVOGYM_MERCADO_PAGO_ACCESS_TOKEN`: `python check_point_terminal.py --test-intent` envía $1.00 a la terminal y lo cancela.
- **Links de pago de Gimi (Checkout Pro):** en Mercado Pago → Tus integraciones → Webhooks, configura la URL `https://app.tudominio.com/api/v1/payments/mercadopago/webhook` con el evento **Pagos**, y copia la clave secreta a `EVOGYM_MERCADO_PAGO_WEBHOOK_SECRET`. La API valida la firma `x-signature`, consulta el pago real en Mercado Pago y, si está aprobado, deja un aviso en Gimi AI → Notificaciones con el socio y el monto (una sola vez aunque Mercado Pago reintente). Recepción confirma y registra la renovación; la membresía no cambia automáticamente. Sin token configurado, Gimi responde que los pagos en línea no están disponibles (nunca entrega enlaces de prueba).

## Pendiente antes de operar

- **Correo:** configura `EVOGYM_SMTP_*` con tu proveedor; solo sin correo se usa `operator_log` (ver paso 3).
- **Terminal Point física:** ejecuta la verificación de la sección 7 con la terminal real antes del primer día.
- **Fotos de gastos:** configurar las variables `EVOGYM_EVIDENCE_*` con un bucket de Cloudflare R2 y su política CORS.
