# Guía de puesta en marcha: lo que falta por hacer

La versión nueva está publicada desde el 19 de diciembre de 2026 (base de datos en la migración `0075`). Estos pasos necesitan tu cuenta o tus equipos. Hazlos en orden y marca cada uno.

## 1. Activa tu perfil de desarrollador

Cambia `TU_CORREO` por el de tu cuenta de administrador:

```powershell
ssh root@srv2259943.hstgr.cloud "docker exec evogym-api python -m app.cli.grant_developer --login TU_CORREO"
```

Si SSH pide confirmar la identidad del servidor, cancela y conéctate con su IP, como siempre.

- [ ] Cerré sesión, volví a entrar y veo **Desarrollador** en el menú.
- [ ] En **Estado**, anoté qué dice cada renglón de **Servicios conectados**.

Para quitar el acceso, usa el mismo comando y agrega `--revoke` al final.

## 2. Recorre las pantallas con tu cuenta

Entra a <https://evogym-1b7.pages.dev>. Si ves la versión anterior, cierra la página y vuelve a abrirla.

**Como administrador**

- [ ] **Resumen:** las cifras tienen sentido y cada tarjeta abre su pestaña.
- [ ] **Alertas, Visitas, Finanzas, Inventario y Personal** abren sin errores.
- [ ] **Documentos:** subí un archivo.
- [ ] **Gimi:** pregunté "¿cuánto vendimos este mes?" y coincide con Finanzas para las mismas fechas.

**Como recepción, en la computadora del gimnasio**

- [ ] Abrí el documento que subió el administrador.
- [ ] Registré una venta real y apareció en **Turno**.
- [ ] Envié un reporte de prueba y lo recibí en **Desarrollador › Reportes**.
- [ ] Al cerrar el turno, el efectivo esperado coincide con la caja.

## 3. Conecta y prueba los servicios externos

Nada de esto se ha probado en producción. Si un servicio aparece como **Sin configurar**, agrega sus datos en `.env.production`, dentro del servidor. Nunca los guardes en el repositorio.

| Servicio | Variables | Cómo probarlo |
|---|---|---|
| Terminal de cobro | `EVOGYM_MERCADO_PAGO_ACCESS_TOKEN` | Sigue la [sección 7 de la guía de despliegue](deploy.md#7-mercado-pago): envía $1.00 a la terminal y lo cancela |
| Links de pago | `EVOGYM_MERCADO_PAGO_WEBHOOK_SECRET` | Configura el aviso en Mercado Pago como indica esa misma sección |
| WhatsApp | `EVOGYM_WHATSAPP_APP_SECRET`, `EVOGYM_WHATSAPP_VERIFY_TOKEN` | Escribe al número del gimnasio y revisa que el mensaje aparezca en **Gimi** |
| Correo | `EVOGYM_ADMIN_APPROVAL_DELIVERY=smtp` y `EVOGYM_SMTP_*` | Entra desde un equipo nuevo y revisa que llegue el enlace de aprobación |

Después de cambiar el archivo, aplica los cambios en el servidor:

```bash
cd /opt/evogym
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

## 4. Si algo falla

1. Envía un reporte desde la página: indica la pantalla, lo que hiciste y el mensaje que apareció.
2. Revisa **Desarrollador › Errores** y **Registro**.
3. Si la API dejó de funcionar, regresa a la versión anterior desde el servidor:

```bash
cd /opt/evogym
docker tag evogym-api:rollback-57f68f7 evogym-api:latest
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

`rollback-57f68f7` es la versión nueva sin la última mejora de Gimi y usa la misma base de datos, así que no pierdes información. No restaures un respaldo para resolver una falla de pantalla: borrarías lo registrado después de ese respaldo.

Los respaldos se guardan cada hora durante 7 días en `/opt/evogym-backups`. Están en el mismo disco que la base, por lo que conviene copiarlos también fuera del servidor.

Para publicar cambios futuros, sigue la [sección 5 de la guía de despliegue](deploy.md#5-actualizar).
