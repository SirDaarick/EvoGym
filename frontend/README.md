# EvoGym — Frontend de Operaciones

Sistema frontend de alto rendimiento para la gestión operativa y administrativa del gimnasio **EvoGym**. Diseñado con una arquitectura moderna por capas, composición **Bento Grid**, profundidad táctil **Claymorphism** y soporte completo para modo claro y oscuro.

---

## Resumen del propietario

La sección **Requiere atención** enlaza diferencias de caja, transferencias pendientes e incidencias de sincronización al detalle de la sucursal consultada. Si falla una actualización, el Resumen conserva el último dato válido solo para esa misma sucursal y periodo, y marca las tarjetas como **Sin actualizar** hasta recibir una respuesta nueva.

## 🚀 Tecnologías y Stack

- **Framework:** [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Empaquetador y Entorno:** [Vite 6](https://vite.dev/)
- **Estilos y Sistema Visual:** [Tailwind CSS v4](https://tailwindcss.com/) + CSS Tokens personalizados (EGC Brand `#FC6C06`, Claymorphism)
- **Enrutamiento:** [React Router v8](https://reactrouter.com/)
- **Tablas de Datos:** [@tanstack/react-table v8](https://tanstack.com/table) (ordenamiento, paginación, filtros)
- **Gráficas y Visualización:** [@tanstack/charts v1](https://tanstack.com/charts) (gráficas de barras, tendencias, donas polares)
- **Iconografía:** [@hugeicons/react](https://hugeicons.com/)
- **Animaciones e Interacciones:** [Motion](https://motion.dev/) & [GSAP](https://gsap.com/)
- **Testing:** [Vitest](https://vitest.dev/) + [React Testing Library](https://testing-library.com/)

---

## 🎨 Sistema Visual y Línea de Diseño

El sistema sigue la identidad visual oficial de **EvoGym**:

- **Paleta de Marca:**
  - Naranja Oficial (**EGC Orange**): `#FC6C06`
  - Blanco Oficial (**EGC White**): `#FCFCFC`
  - Negro Marca (**Brand Black**): `#080808`
  - Gris Técnico (**Technical Gray**): `#202020`
  - Gris Secundario (**Secondary Gray**): `#555555`
- **Composición Bento:** Paneles modulares asimétricos con radio de borde de `20px` (`--radius-panel`) y organización por importancia de tarea.
- **Claymorphism:** Elevaciones táctiles con doble sombra suave y bisel interior de luz (`--shadow-clay`), diferenciado tanto en modo claro como en modo oscuro.
- **Accesibilidad y Contraste:** Botones primarios en `#FC6C06` con texto `#080808`, ofreciendo un ratio de contraste de `6.95:1` cumpliendo ampliamente con **WCAG AA**.
- **Dark Mode Completo:** Tema oscuro nativo con alternador rápido en cabecera y persistencia de preferencia.

---

## 📂 Arquitectura del Proyecto

Estructurado siguiendo principios de **Screaming / Modular Architecture**:

```
src/
├── app/                  # Shell principal, navegación lateral colapsable, enrutamiento
├── domain/               # Modelos y contratos de negocio fuertemente tipados
├── demo/                 # Adaptadores de datos de prueba y lógica desacoplada (listo para Backend)
├── features/             # Módulos por dominio de negocio
│   ├── attendance/       # Registro y calendario de asistencias con TanStack Charts
│   ├── catalog/          # Catálogo interactivo de componentes compartidos y React Bits
│   ├── inventory/        # Catálogo y control de existencias en recepción
│   ├── members/          # Directorio de socios, registro y ficha de detalle con TanStack Table
│   ├── owner/            # Portal administrativo (KPIs, historial, inventario analítico, planes)
│   ├── payments/         # Cobro de membresías y calculadora de efectivo
│   ├── reception/        # Terminal de punto de venta, carrito rápido y atajos operativos
│   ├── sales/            # Módulo de ventas y operaciones de caja
│   ├── shifts/           # Control y cierre de turnos con desglose de denominaciones MXN
│   └── staff/            # Selector de perfiles de recepción y verificación de PIN de Admin
├── shared/               # Componentes UI reutilizables (Badge, Button, Field, Notice, Panel, etc.)
└── styles.css            # Tokens de diseño, Tailwind v4 y variables CSS
```

---

## 🔑 Funcionalidades Principales

### 1. Recepción y Punto de Venta
- **Carrito Reactivo:** Selección de productos, control de cantidades con clic derecho/izquierdo, cobro en efectivo, tarjeta o transferencia.
- **Calculadora de Efectivo:** Cálculo automático de cambio e importes exactos.
- **Atajos Operativos Rápidos:** Modales para registro ágil de Gastos imprevistos, Extras, Guantes, Suplementos y Casilleros.
- **Control de Mermas:** Registro inmediato de bajas de inventario con justificación.

### 2. Administración y Control de Turnos
- **Cierre de Turnos:** Desglose interactivo por denominaciones de billetes y monedas mexicanas (MXN) o captura manual con validación de diferencias.
- **Trazabilidad y Movimientos:** Tablas construidas sobre `@tanstack/react-table` con ordenamiento por fecha y paginación.

### 3. Portal de Propietario (Owner)
- **Análisis de Inventario:** Gráficas de rotación con `@tanstack/charts` y tabla dinámica con búsqueda en tiempo real.
- **Gestión de Planes y Tarifas:** Catálogo completo para crear, editar y activar/desactivar membresías y pases por visita.
- **Historial Global:** Registro centralizado de transacciones financieras y de inventario.
- **Indicadores consistentes:** Afluencia, Turnos, Historial, Planes y Gimi comparten tarjetas accesibles y adaptables al ancho de pantalla. En el historial real el contador indica movimientos cargados, no un total global mientras queden páginas disponibles.
- **Resumen de cajas:** con varias cajas activas autorizadas, Turno del propietario muestra el estado y los importes de su turno actual, con acceso al detalle y regreso al resumen. Con una sola caja abre directamente el detalle. Las cajas sin turno y los errores de consulta no se presentan como importes cero; «Actualizar resumen» vuelve a consultar los turnos de las cajas mostradas. El flujo de Recepción no cambia.
- **Equipo conectado a la API:** selecciona una sucursal y usa «Nuevo recepcionista» para guardar nombre y puesto. Desde «Editar» puedes configurar sueldo, horario y vincular una cuenta existente. Crear el perfil no crea una cuenta de acceso ni un PIN; si el servidor rechaza el nombre duplicado, el formulario conserva los datos.
- **Directorio real de socios:** muestra el estado de membresía y las fechas de vencimiento del servidor. No anuncia métricas de retención que la API no proporciona a esta vista; los análisis locales permanecen limitados al modo de demostración.

### 4. Menú Lateral Ergonómico
- Barra lateral compacta por defecto (76px) para maximizar el área de trabajo.
- Expansión fluida al interactuar y colapso automático al salir el cursor, con soporte para anclaje fijo (*pinning*) y navegación accesible por teclado.

---

## 🛠️ Comandos de Desarrollo

### Instalación de dependencias
```bash
npm install
```

### Iniciar servidor de desarrollo
```bash
npm run dev
```

### Verificación de Tipos (TypeScript)
```bash
npm run typecheck
```

### Ejecución de Pruebas Unitarias y de Integración
```bash
npm test
```

### Construcción para Producción
```bash
npm run build
npm run preview
```

---

## 🔌 Preparación para Integración con Backend

El frontend mantiene todas las operaciones de datos abstraídas a través de contratos tipados en `src/domain/models.ts` y operaciones puras en `src/demo/`. Para conectar una API REST o GraphQL:
1. Reemplazar los métodos de `DemoProvider` por clientes HTTP (Axios / Fetch / TanStack Query).
2. Los modelos de datos (`Member`, `Sale`, `Shift`, `Product`, `StockMovement`) ya están normalizados y listos para mapearse contra las entidades de la base de datos.
# Live reception (operational mode)

The existing application remains in its local demo mode. Live reception is a separate route at `/reception/live`; it never substitutes demo records or IDs for backend records.

Set `VITE_API_BASE_URL` to the backend HTTP(S) origin and `VITE_BRANCH_ID` to the real branch UUID in the frontend environment. The route fails closed when either setting is absent or invalid. Sign in with a backend staff login and PIN; the opaque bearer token is kept only in tab-scoped `sessionStorage` and is cleared by signing out. Do not put credentials or tokens in this file or another Vite environment value.

For browser requests to work, the backend operator must also configure `EVOGYM_CORS_ALLOWED_ORIGINS` with this frontend's exact origin (scheme, host, and optional port; no path). An unset allowlist deliberately disables cross-origin access. Never use a wildcard; backend CORS permits only `GET`/`POST` and the `Authorization`/`Content-Type` headers, without cookies.

Search uses authenticated `GET /api/v1/members` and selecting a result fetches its detail from `GET /api/v1/members/{id}`. A positive `pending_balance_minor` is shown as an accessible warning and does not block entry. Use **Actualizar saldo** after a repayment; a zero balance clears the warning. This surface does not collect payments or implement transfer-review rules.
