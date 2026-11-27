# SGIMR — Guía del proyecto para agentes

Sistema de Gestión Integral Modular (SGIMR / "Almera Manager") para la **ESE Salud
Yopal**. Plataforma web multi-entidad donde cada módulo cubre un proceso de calidad
en salud. En producción en `https://sgimr.cloud`.

Este documento es el punto de entrada. Léelo completo antes de tocar código.

---

## 1. Stack y estructura

| Capa | Tecnología |
|---|---|
| Front | React 18 + TypeScript + Vite 8, React Router 6 |
| Estilos | CSS propio en `src/index.css` (~2.6k líneas) + Tailwind (solo utilidades de layout) |
| UI | Radix UI (select/popover/dropdown), framer-motion, lucide-react |
| Gráficas | ECharts 6 (`echarts-for-react`) — motor único, no hay Recharts/Nivo |
| API | Node + Express 5 (ESM, `.mjs`) |
| BD | PostgreSQL (`pg`) |
| PDF | Puppeteer (genera informes en el server) + `pdfjs-dist` (visor en el cliente) |
| Proceso | PM2 tras nginx en un VPS Ubuntu 24.04 |

```
server/
  index.mjs        Arranque Express, headers de seguridad, static de /uploads, SSR de meta tags
  db.mjs           Pool pg + migrate() (aplica schema.sql al arrancar) + bootstrap()
  auth.mjs         Sesión por cookie, RBAC, derivación de permisos
  security.mjs     Hash de password y de token de sesión
  pdf.mjs          Puppeteer compartido para renderizar HTML → PDF
  schema.sql       ÚNICA fuente de verdad del esquema (idempotente)
  routes/          auth, admin, almera, adherence, surveys, surveysPublic, carbon, checklists
  templates/       HTML de los informes PDF
src/
  App.tsx          Rutas + guardas por permiso
  index.css        Tokens CSS y todo el estilo del sistema
  design-system/   Componentes y tokens compartidos (ver §5)
  platform/        Login, layout/sidebar, páginas administrativas y de plataforma
  modules/         adherence · almera · carbon · checklists · surveys
  shared/          Utilidades y UI heredada (evitar ampliar)
scripts/
  deploy-manual.sh Despliegue manual al VPS
```

### Comandos

```bash
npm run dev      # Express + Vite en modo dev
npm run check    # tsc --noEmit  ← obligatorio antes de commitear
npm run build    # vite build
```

`package.json` declara `node >=22 <25`. **El VPS corre Node 20**, por eso el deploy
imprime avisos `EBADENGINE`. Es ruido conocido, no un fallo; no intentes "arreglarlo"
bajando el engine sin hablarlo.

---

## 2. Base de datos y migraciones

**No hay carpeta de migraciones.** `server/schema.sql` es un script idempotente
(`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`,
`INSERT ... ON CONFLICT DO UPDATE`) que `migrate()` ejecuta **en cada arranque del
proceso Node**.

Consecuencias prácticas:

- Para cambiar el esquema, **edita `schema.sql`** y añade sentencias idempotentes al
  final de la sección del módulo. Nunca escribas un `ALTER` destructivo.
- La migración corre al recargar PM2, leyendo el `schema.sql` de donde apunte el
  symlink `current` **en ese instante**. Por eso el orden del script de deploy es
  crítico (ver §7).
- Las organizaciones existentes **no reciben módulos nuevos automáticamente** (el
  auto-enable solo corre al crear una organización). Hay que hacer *backfill*
  explícito en `schema.sql`; hay ejemplo en la sección de Huella de Carbono.

Tablas por dominio: núcleo (`organizations`, `users`, `roles`, `memberships`,
`permissions`, `modules`, `sessions`…), ALMERA, auditorías, `adherence_*`,
`survey_*`, `carbon_*`.

---

## 3. RBAC — modelo de 3 niveles

Definido en `server/auth.mjs`.

- **SUPERADMIN / ADMIN** (`ADMIN_TIER_ROLES`): reciben **todos** los permisos y todos
  los módulos habilitados para la entidad. No pasan por ningún mapa.
- **USUARIO**: sus permisos se **derivan** de los módulos que se le habilitaron, vía
  `USUARIO_MODULE_PERMISSIONS`. Si añades un módulo, tienes que decidir qué recibe un
  USUARIO común y agregarlo a ese mapa, o no verá nada.

Casos particulares ya existentes:

- `surveys` da a un USUARIO permisos completos de constructor (`create/edit/delete/export`),
  porque es una herramienta de autoría, no un módulo de consulta.
- `carbon.manage` se deja **fuera** del mapa a propósito: solo admin-tier lo obtiene.
- `adherence-matrix` no usa el mapa: depende de `membership_modules.function_key`
  (`AUDITOR` o `PROFESIONAL`), ver `ADHERENCE_FUNCTION_PERMISSIONS`.

Tres condiciones deben cumplirse para que alguien vea un módulo: **módulo activo** +
**habilitado para la entidad** (`organization_modules`) + **asignado** (admin-tier por
rol, USUARIO por `membership_modules`).

---

## 4. Reglas de trabajo (no negociables)

1. **Desplegar exige autorización fresca y explícita.** No ejecutes
   `scripts/deploy-manual.sh` salvo que el usuario diga "despliega" **en ese mismo
   turno**. Una autorización de un turno anterior nunca se arrastra. Lo mismo para
   cambios en el VPS (nginx, `apt install`, tocar la BD de producción).
2. **Commit + push a `origin/main` al terminar un trabajo, sin preguntar.** El deploy
   es lo único que requiere confirmación.
3. **Verifica visualmente antes de entregar** (ver §6). No afirmes que algo se ve bien
   sin haberlo mirado. Nunca inventes un screenshot ni des por hecho un resultado.
4. **Nada de Docker** para BD ni pruebas locales en este proyecto.
5. **Limpia los archivos temporales** (`_test_*`, `_test_dist/`) antes de commitear.
6. `npm run check` y `npm run build` en verde antes de commitear.
7. Los comentarios del código están **en español y sin tildes** (el código fuente evita
   acentos en comentarios; los textos de interfaz sí llevan tildes). Sigue esa
   convención y explica **el porqué**, no el qué.

---

## 5. Sistema de diseño

Todo vive en `src/design-system/` (tokens + componentes) y `src/index.css` (variables
y clases). **Ningún módulo define colores, sombras o radios sueltos.**

### 5.1 Dos vocabularios de color que nunca se mezclan

| | Para qué | Dónde |
|---|---|---|
| **Identidad de módulo** | "¿en qué módulo estoy?" | Hero, badge, tab activa, botón primario, iconos propios del módulo |
| **Semáforo** | "¿qué tan bien va esto?" | Porcentajes, estados, badges de concepto |

El semáforo es **universal**: un 85 % se ve igual en todos los módulos, en pantalla y en PDF.
Cuatro niveles, cada uno con su color, como en los formatos institucionales:
≥90 Óptimo `#059669` · ≥80 Aceptable `#65A30D` · ≥70 Deficiente `#D97706` · <70 Muy deficiente
`#DC2626`. Gris `#94A3B8` queda reservado para «sin dato».

Dos fuentes únicas, una por lado: `src/design-system/tokens.ts` (cliente) y
`server/semaphore.mjs` (servidor, del que importan las plantillas de PDF). **Mantenerlas en
sincronía.** Antes esta tabla estaba copiada en siete archivos y bastaba tocar uno para que el
informe dejara de coincidir con la pantalla.


Usar el color de identidad para un estado semántico (o al revés) es un bug.

### 5.2 Paleta armónica OKLCH (11 tonos)

En `src/index.css` (`--m-*`): misma luminosidad (0.55) y croma (0.16), solo cambia el
tono, para que **ningún módulo pese visualmente más que otro**.

| Token | Tono | Módulo |
|---|---|---|
| `--m-asistencias` | 25 | Asistencias Técnicas / ALMERA |
| `--m-matrices` | 300 | Matrices de Adherencia |
| `--m-auditorias` | 260 | Auditorías Internas |
| `--m-encuestas` | 195 | Encuestas |
| `--m-huella` | 155 | Huella de Carbono |
| `--m-usuarios` | 350 | Usuarios / Admin |
| `--m-planes` | 130 | **libre** (`#518200`) |
| `--m-listas` | 230 | Listas de Chequeo (`#007fbc`) |
| `--m-seguridad` | 40 | **libre** (`#bb4717`) |
| `--m-riesgos` | 70 | Gestión del Riesgo (`#aa5b00`) |
| `--m-indicadores` | 330 | **libre** (`#a3489d`) |

Cada uno tiene su `-soft` (`oklch(0.95 0.03 <tono>)`) para fondos.

**`tokens.ts` → `MODULE_IDENTITIES` debe replicar el color en hex literal**, porque hay
código JS que concatena alpha así: `` `${identity.color}18` ``. Eso no funciona con un
string `oklch(...)`. Los hex de arriba ya están calculados; si necesitas otro, se
obtiene pintando el color en un `<canvas>` y leyendo `getImageData` (no uses
`getComputedStyle`: Chrome a veces devuelve el `oklch()` sin convertir).

### 5.3 Componentes clave

- **`ModuleHero`** — cabecera oscura estándar de todo módulo. Props: `badge`, `title`,
  `subtitle?`, `accent`, `actions?`, `className?`, `children?`. Es *el* header; no
  hagas headers a mano. Variante rica: `className="matrices-hero"` (textura de malla
  de puntos) + `<div className="hero-stat-inline">` para estadísticas en vivo.
- **`Card`** — `accent` pinta la franja superior de identidad. **Nunca anides Card
  dentro de Card.**
- `Button` (`identity` para el gradiente del primario), `Select`, `Input`, `DatePicker`
  (reemplaza `<input type="date">` nativo en todo el sistema), `Table`, `Badge`,
  `SemaphoreBadge`, `EmptyState`, `SaveStatusIndicator`, `Charts` (`BarChart`,
  `LineChart`, `RadialGauge`, `DonutChart`).
- Galería viva en `/app/design-system`.

### 5.4 Reglas visuales aprendidas

- El fondo de página de un módulo puede llevar un radial muy sutil de su identidad
  (patrón `.matrices-page-bg`), nunca gris plano.
- En tablas densas **las líneas divisorias sí van**: son funcionales, no decorativas.
  Es la excepción a "sin líneas".
- Números en tablas: `font-variant-numeric: tabular-nums`.
- Un contenedor con `.surface-panel.is-header` **debe** fijar `--ds-accent` inline, o
  su franja cae al rojo institucional por defecto y choca con el color del módulo.
  Ese bug ya apareció tres veces.

---

## 6. Verificación visual obligatoria (Puppeteer)

### 6.0 SÍ se puede correr el sistema entero en local

Esto estuvo mal documentado mucho tiempo y costó verificaciones a medias: **hay un
PostgreSQL 17 instalado como servicio de Windows y una base `sgimr` real**, con las
credenciales en `.env` (`PGPASSWORD=sgimr_dev`, usuario y base `sgimr`). Nada de Docker,
no hace falta.

```bash
npm run build && node server/index.mjs   # queda en http://localhost:3100
```

Se entra con `admin@sgimr.cloud` / `Admin1234!` (el bootstrap de `.env`). Con eso se puede
sembrar datos, navegar la app **autenticada** con Puppeteer y probar los endpoints reales,
que es lo único que descubre fallos de servidor. Así aparecieron el cierre que guardaba 0 %,
los 500 de las rutas inexistentes y el ruido de trazas en el log.

Dos advertencias:
- El rol `sgimr` **no puede crear bases**. Para probar el `schema.sql` desde cero se usa un
  esquema aparte: `CREATE SCHEMA migtest; SET search_path TO migtest, public;` y se aplica ahí.
- Al terminar, **borra los datos sembrados**; la base de dev se comparte entre sesiones.

Para probar la migración tal y como la vivirá producción, se simula el estado viejo
(`ALTER TABLE ... DROP COLUMN`, `DROP TABLE` de lo nuevo) y se vuelve a llamar a `migrate()`.

### 6.1 Componentes sueltos con datos falsos

Cuando basta con ver un componente aislado (o no hay datos que sembrar), el método es
montar los componentes **reales** con datos falsos y fotografiarlos en Chrome:

1. `_test_harness.tsx` — monta el componente real + `./src/index.css` con datos mock.
2. `_test_harness.html` — `<div id="root">` + script al harness.
3. `_test_vite.config.ts` — `outDir: '_test_dist'`, `rollupOptions.input` al HTML.
4. `_test_screenshot.cjs` — servidor `http` estático sobre `_test_dist` + Puppeteer;
   captura `page.on('console')` y `page.on('pageerror')`, `fullPage: true`.

```bash
npx vite build --config _test_vite.config.ts && node _test_screenshot.cjs
```

Luego **mira la imagen** con la herramienta Read. Al terminar:

```bash
rm -f _test_harness.tsx _test_harness.html _test_vite.config.ts _test_screenshot.cjs _test_screenshot.png
rm -rf _test_dist
```

Este flujo ya evitó enviar a producción: texto blanco sobre blanco, subitems del
sidebar en línea en vez de apilados, y un crash de ECharts. Un 404 suelto en consola
es ruido normal del harness.

Para verificar contra **producción real** (útil tras desplegar) se puede correr
Puppeteer *en el VPS*, que sí tiene la app servida:
`scp` el script a `/opt/sgimr/current/` y ejecutarlo desde ahí (necesita resolver
`puppeteer` desde los `node_modules` del release).

---

## 7. Despliegue e infraestructura

```bash
bash scripts/deploy-manual.sh    # SOLO con "despliega" explícito en el turno
```

- Host `root@sgimr.cloud`, llave `~/.ssh/sgimr_github_actions`, base `/opt/sgimr`.
- Estructura: `releases/<timestamp>-<sha>/`, symlink `current`, `shared/.env`,
  `shared/uploads/`.
- **Orden crítico (no lo cambies):** subir release → `npm ci --omit=dev` → *recién
  entonces* mover el symlink `current` → recargar PM2. Si el health check final falla, el script
  vuelve solo al release anterior (ver §10). Si recargas PM2 antes de mover
  el symlink, se re-aplica el `schema.sql` **viejo** en silencio (exit 0) y el deploy
  queda a medias.
- Verificación final: `curl https://sgimr.cloud/api/health` → 200.
- PM2: app `sgimr`, puerto 3100. En el mismo VPS convive `redsalud-campus` (otro
  proyecto, no tocar).

### Estado del servidor (instalado manualmente, no versionado)

| Cosa | Valor | Por qué |
|---|---|---|
| nginx `client_max_body_size` | **60m** | Subir presentaciones de encuestas |
| `libreoffice-impress` | instalado | Convertir PPT/PPTX → PDF |
| `librsvg2-bin` (`rsvg-convert`) | instalado | Rasterizar SVG antes de convertir |
| `zip` / `unzip`, `poppler-utils` | instalados | Reempaquetar pptx, QA de PDF |
| Fuentes `fonts-crosextra-carlito/caladea` | instaladas | Métricas Calibri/Cambria |

Si se reconstruye el VPS, **hay que reinstalar todo esto** o la conversión de
presentaciones deja de funcionar (falla en silencio y cae al archivo original).

### Archivos subidos

`shared/uploads/{surveys,carbon,adherence,almera,checklists,radicados}`. **`surveys` es público sin auth**
(se sirve en `/uploads/surveys`) porque su contenido se muestra en el enlace público de
la encuesta; los demás módulos solo permiten descarga autenticada. Tenlo presente al
guardar algo sensible.

---

## 8. Estado por módulo

| Módulo | Key | Ruta | Estado |
|---|---|---|---|
| Inicio | `dashboard` | `/app` | Rediseñado (bento, hero) |
| Planes de mejora | — (transversal) | `/app/planes-mejora` | Directorio de solo lectura (§14) |
| Gestión ALMERA | `almera` | `/app/modulos/almera` | Operativo |
| Asistencias Técnicas | `technical-assistances` | `/app/modulos/technical-assistances` | Operativo, rediseñado |
| Auditorías Internas | `internal-audits` | — | **Inactivo** (`active = FALSE`) |
| Matrices de Adherencia | `adherence-matrix` | `/app/adherencia/*` | Operativo, rediseñado; matriz de HC con **modo ampliado** (§13) |
| Encuestas | `surveys` | `/app/encuestas/*` + público `/e/:slug` | Operativo, rediseñado |
| Huella de Carbono | `carbon-footprint` | `/app/huella-carbono/*` | Operativo, rediseñado |
| Listas de Chequeo | `checklists` | `/app/listas-chequeo/*` | Operativo en produccion; 13 listas publicadas y en uso |
| Gestión del Riesgo | `risks` | `/app/riesgos`, `/app/riesgos/:riskId` | Nuevo (§16): DAFP v6, materialización, líneas de defensa |
| Administración | `admin`, `users`, `roles`, `entity`, `settings`, `reports` | `/app/administracion/*` | Operativo |

**Matrices de Adherencia** es el hermano conceptual del módulo pendiente: mide
adherencia por área con ámbitos → criterios ponderados, escala 0/1/2/NA, exclusión de
NA del denominador, semáforo por concepto, planes de mejora y firmas. El motor está en
`computeCompliance()` (`server/routes/adherence.mjs`) — **léelo antes de escribir el
motor de Listas de Chequeo.**

**Encuestas** es el hermano estructural: constructor (páginas → preguntas con config
JSON) + entorno público de diligenciamiento, con guardado explícito, adjuntos por
página y visor propio de PDF.

---

## 9. Receta: agregar un módulo nuevo

1. **`schema.sql`** — al final, en su propia sección comentada:
   `INSERT INTO modules (...) ON CONFLICT DO UPDATE` · backfill de
   `organization_modules` para entidades existentes · `INSERT INTO permissions` ·
   tablas del dominio.
2. **`server/auth.mjs`** — añadir la entrada en `USUARIO_MODULE_PERMISSIONS`.
3. **`server/routes/<modulo>.mjs`** + montarlo en `server/index.mjs` bajo `requireAuth`.
4. **`src/index.css`** — asignarle un `--m-*` libre (§5.2).
5. **`src/design-system/tokens.ts`** — su entrada hex en `MODULE_IDENTITIES`.
6. **`src/modules/<modulo>/`** — `types.ts`, `services/`, `pages/`, `components/`.
7. **`src/App.tsx`** — rutas con guarda de permiso.
8. **`src/platform/layout/AppLayout.tsx`** — icono en el sidebar (mapa `icons`).
   Ojo: el filtro `otherModules` excluye explícitamente `dashboard`, `admin` y
   `adherence-matrix`; revisa si tu módulo necesita trato especial.

---

## 10. Trampas ya encontradas (no las repitas)

- **ECharts CJS/ESM**: importar `echarts-for-react/lib/core` puede resolver al objeto
  del módulo en vez de la clase → React error #130. Usa `echarts-for-react/esm/core`.
- **`X-Frame-Options: DENY`** global bloquea también los iframes **del propio sitio**.
  `/uploads/surveys` lo relaja a `SAMEORIGIN` para poder embeber PDF.
- **Subidas que fallan sin log**: si nginx corta por tamaño, la petición nunca llega a
  Node, así que no hay error en la app. Mira `client_max_body_size` primero.
- **LibreOffice se cuelga con SVG complejos** (iconos tipo Canva con `mask`+`filter`):
  no tarda, **nunca termina**. Por eso se rasterizan los SVG a PNG antes de convertir.
- **`COALESCE(nuevo, columna)` en un PATCH** impide poner un campo a `NULL`. Si el
  campo se debe poder limpiar, arma el `SET` dinámicamente.
- **Grid "huérfano"**: un layout hero+N secundarios en grilla plana deja el último
  elemento solo en una fila. Patrón `.ds-bento-split` + `.ds-bento-secondary-grid`.
- **Caché del navegador** tras arreglar un header/asset: pide `Ctrl+Shift+R` antes de
  volver a diagnosticar.
- **Tema oscuro: medir el contraste NO basta.** Reconducir la superficie de un contenedor deja
  igual a los textos HIJOS que fijan su propio gris de papel (`#101828`, `#1d2939`…), y el
  numero de contraste del contenedor no lo delata porque el hijo lo pisa. Hay que MIRAR la
  captura. Ojo tambien con los recursos de papel: `text-shadow: 0 1px 0 #fff` en una cifra
  dibuja un contorno claro alrededor de cada numero, y `inset 0 1px 0 #fff` una linea arriba.
- Fuera del tema oscuro quedan a proposito la **encuesta publica** (`/e/:slug`), el **login** y
  los **visores de documento** (PDF, lienzo de firma): ahi el blanco es el papel, o el publico
  es externo y no tiene la preferencia.
- **Un valor derivado que solo se persiste en UN endpoint acaba desfasado en otro.** El
  cumplimiento de una evaluación solo se guardaba al guardar calificaciones; cerrar no lo
  recalculaba, así que quien calificaba y pulsaba «Finalizar» sin guardar **firmaba el valor
  viejo, o un 0 %**, mientras el informe PDF (que sí recalcula) mostraba el real. Se arregló por
  los dos lados: el cierre recalcula dentro de su transacción y el cliente vuelca el buffer
  antes de cerrar. Regla: si un número se firma, recalcúlalo en el momento de firmarlo.
- **`/:id` al final de un router se traga TODAS las rutas que no casaron antes.** Pedir
  `/api/checklists/loquesea` mandaba `NaN` a una clave `bigint`, Postgres devolvía 22P02 y salía
  un **500 con traza** donde tocaba un 404. Pasaba en `checklists`, `surveys`, `audits`, planes y
  evaluaciones. Los `assert*` filtran ahora el id con `/^\d+$/`, y el manejador de errores global
  traduce 22P02/22003 a un 400 sin traza.
- **El log solo debe llevar lo que es un fallo.** `console.error(error)` volcaba un stack completo
  por cada 404 y 409 previsto — incluido el 404 «tu cuenta no está vinculada a ningún profesional»
  que el panel de inicio provoca en **cada carga**. Ahora solo los 5xx dejan traza, los 404 se
  callan y el resto de 4xx deja una línea.
- **Un SVG es indivisible al imprimir.** Una gráfica de 25 barras que no cabe en lo que queda de
  hoja no se parte: salta entera y deja media página en blanco, con el título huérfano al pie.
  Se resuelve con `h2 { break-after: avoid }` y partiendo las gráficas largas en dos columnas.
- **`var(--border)` y `var(--surface-*)` no son lo mismo, y uno de ellos NO EXISTE.** El token de
  borde es `--border-hairline`; `--border` no está definido, así que `border: 1px solid var(--border)`
  cae a `currentColor` — un borde del color del texto, que en claro pasa por bueno y en oscuro
  aparece como una línea clara. Y `--surface` es la superficie BASE: usarlo en una tarjeta anidada
  dentro de una `Card` da exactamente el mismo color que su contenedor (contraste 1.00) en los dos
  temas. Para lo anidado, `--surface-soft`.
- **Un color en línea no se puede tematizar.** `style={{ color: STATUS[x].color }}` gana siempre al
  CSS, así que el gris de «pendiente» se hundía en el fondo oscuro sin forma de aclararlo. Los
  estados van con `data-status` y el color en CSS, con su override en oscuro.
- **Un tinte al 15 % del propio color no basta para leer 11 px en negrita**: los tonos medios se
  quedaban en 2.3 de contraste. El tinte da el color; el texto va un paso más profundo.
- **El tema oscuro se audita MIDIENDO CADA TEXTO contra su fondo efectivo, no el contenedor.** El
  método que funcionó: recorrer los elementos con texto propio, componer los alfas subiendo por los
  ancestros hasta un fondo opaco, y comparar. Dos trampas del propio medidor: un ancestro con
  **gradiente** tapa lo de detrás pero su `backgroundColor` es transparente, así que sin cortar ahí
  un hero oscuro sale como «blanco sobre blanco» (falso positivo); y Chrome devuelve
  `oklch()`/`color-mix()` **sin convertir** en `getComputedStyle` (§5.2), así que leer sus tres
  números como r,g,b da contrastes inventados — hay que resolverlos pintando en un `<canvas>`.
  Así bajó de 87 hallazgos a 0 en las 14 rutas.
- **Un módulo que define sus PROPIAS superficies necesita su propio override oscuro.** Huella de
  Carbono declaraba `--surface-0/1/2` y `--border-subtle` con valores de papel: en oscuro sus
  paneles seguían blancos con el texto ya claro encima (contraste 1.04) y el módulo entero era
  ilegible. Se remapean sus tokens en un bloque; no hay que tocar ninguna de sus 55 reglas.
- **`style={{ color: identity.color }}` es un anti-patrón**: un color en línea gana al CSS y el
  tema oscuro no puede aclararlo, y la identidad está calculada a luminosidad 0.55 **para papel**
  (sobre fondo oscuro cae a 3.0-3.6). El acento va como **variable** — `--row-accent` para
  `.row-action` y `.ds-accent-link`, `--tab-accent` para las pestañas — y el CSS decide por tema.
  Ojo al refactorizar en lote: en los **iconos** del sidebar el color en línea sí es lo correcto.
- **Lo que NO se toca por contraste**: los cuatro colores del semáforo (§5.1) y el gris `--muted`.
  El semáforo está fijado por decisión del usuario y compartido con el PDF; cambiarlo rompería la
  paridad pantalla↔informe. Quedan un puñado de hallazgos en tema CLARO por eso, a propósito.
- **El sidebar es oscuro en LOS DOS temas.** Sus correcciones de contraste no van dentro de
  `[data-theme="dark"]`, o solo arreglan la mitad de los casos.
- **Carpeta nueva que el servidor importe en runtime = hay que sumarla a `PAYLOAD` en
  `scripts/deploy-manual.sh`.** Añadí `shared/adherenceScoring.mjs`, el deploy no lo empaquetó y
  el arranque murió en `ERR_MODULE_NOT_FOUND` con la app en **502**. `npm run check` y
  `npm run build` pasan en verde igual, porque Vite resuelve ese import dentro de `dist/` y nunca
  toca el arranque del servidor. Desde este incidente el script **revierte al release anterior**
  solo si el health check falla, pero el 502 igual ocurre unos segundos.

---

- **Todo módulo que guarde archivos necesita su `<MODULO>_UPLOAD_DIR` en `shared/.env`.** Sin ella
  la ruta por defecto es relativa (`uploads/...`) y cae DENTRO del release: Radicados guardó así sus
  adjuntos de agosto a noviembre y cada deploy dejaba los anteriores inaccesibles (116 de 175).
  Se recuperaron copiándolos de las carpetas de releases viejas; el aviso `[radicados] AVISO` del log
  era la pista. Verificación de informes y adjuntos en producción: `scripts/verify-reports.mjs`.
- **El Chromium de los PDF puede morir solo** (memoria del VPS). `server/pdf.mjs` ya lo relanza; antes
  quedaba cacheado muerto y TODOS los informes daban 500 hasta reiniciar PM2.

## 11. Trabajo pendiente

**Listas de Chequeo esta en produccion y en uso.** Lo entregado y desplegado:

- 13 listas institucionales cargadas, publicadas y asignadas; agrupadas por **programa**
  (`checklist_programs`) — hoy solo "Seguridad del Paciente".
- **Servicios por centro** (`checklist_areas.center`): 47 sembrados en HOCY, Juan Luis
  Londoño, Comuna VI y Cre Ser con Amor. Una lista NO pertenece a un servicio: el auditor
  elige centro y servicio al abrir la ronda.
- **Evaluacion en una sola hoja**, con la maqueta aprobada por el usuario: banda de contexto,
  dominios en acordeon, controles C/NC/NA, observacion por criterio, evidencias con camara,
  firma en la misma pagina y panel de resumen fijo con anillo.
- **Repositorio** de auditorias con aislamiento por autor, **Centro de datos** con filtros
  combinables y exportacion, **tema claro/oscuro** con conmutador, y bitacora de accesos.
- Usuario auditor de prueba en produccion: `auditor.seguridad@sgimr.cloud`.

**Planes de mejora: ENTREGADO** (ver `docs/MODULO-LISTAS-DE-CHEQUEO.md` §16). Circuito
NC -> plan con responsable -> colaborador sube evidencia y marca SUBSANADO -> calidad
devuelve o cierra. Los tres puntos no evidentes quedaron resueltos: sujeto TEXTO se enlaza
a membresia via `checklist_subjects.membership_id`; permiso propio `checklists.improve`
con funcion AUDITOR/COLABORADOR por membresia (nula = auditor, sin backfill); y quien
subsana no puede cerrar (409 del servidor). Ruta `/app/listas-chequeo/planes`. La
migracion nueva NO se ha probado contra la BD de produccion todavia: vigilar el primer
arranque tras el proximo deploy. Ademas, el dialogo de inicio de ronda pide ahora
**centro y servicio como dos campos separados**, en ese orden.

**Lo que falta, con el plan ya escrito en `docs/MODULO-LISTAS-DE-CHEQUEO.md` §15:**

1. **Dashboard** (maqueta oscura aprobada). Consume `dataCenterData()`, no duplica calculo.
   Ya puede alimentar «hallazgos sin plan» desde `checklist_action_plans`.
2. Formulario para crear programas y mover listas — hoy solo por API.
3. Escala C/NC sin NA por lista, si el usuario lo confirma.
4. **Instructivo de FO-24: CERRADO, no se hace.** El usuario decidio el 27/07/2026 que no hace
   falta. `guidance` se queda vacio en esa lista; no volver a proponerlo.

---

## 11 bis. Identidad del modulo: violeta, no azul

`--m-listas` y `MODULE_IDENTITIES.checklists` son **#5B4BE8 -> #8B5CF6** por decision expresa
del usuario sobre su maqueta, no por la paleta OKLCH de §5.2. Se le advirtio del conflicto con
el sistema y lo confirmo. No "corregirlo" de vuelta al azul.

El fondo del sistema tambien cambio: los tokens tenian un sesgo calido (`--canvas: #eef1ea`)
que el usuario describio como "verdoso feo". Ahora es neutro (#F4F6FB). Afecta a TODOS los
modulos, que era el punto.

## 12. Matriz de HC: motor compartido y modo ampliado

`shared/adherenceScoring.mjs` es el motor ponderado (2/1/0/NA con peso por criterio, NA fuera del
denominador). Lo importan **los dos lados**: `server/routes/adherence.mjs` al guardar y cerrar, y
el cliente con `useLiveCompliance` para recalcular mientras se califica. No duplicar la formula:
una segunda copia en el navegador es como el porcentaje en pantalla acaba difiriendo del guardado.

- `HcMatrix.tsx` es **una sola** matriz para las dos vistas (`variant="embedded"` / `"fullscreen"`).
  El modo ampliado no es otra tabla, es esta con mas espacio. **Las dos siguen el tema**: la
  paleta del overlay son variables `--hcfs-*` y solo cambian sus valores; estaba clavado en
  oscuro y quien trabaja en claro cambiaba de mundo al expandir.
- **El ancho sobrante no se lo lleva NADIE: hay una columna de relleno.** Esto se corrigio dos
  veces en direcciones opuestas, y la leccion es la de la segunda. La tabla es
  `width: max-content; min-width: 100%`, asi que siempre hay una columna que absorbe el sobrante.
  Primero lo absorbia el criterio (llego a ~1100 px y aplastaba la evaluacion); se le puso tope y
  entonces lo absorbieron las columnas de HC, que **con 3 historias se estiraban a media pantalla**
  y dejaban las calificaciones perdidas en el medio. La solucion no es elegir a quien se lo lleva,
  sino que no se lo lleve ninguna: `.hcm-spacer` al final de cada fila se queda el sobrante y las
  demas conservan su tamano estandar con cualquier numero de HC. Ojo: el relleno pide
  `width: 100%`, que en maquetacion automatica **gana** a cualquier `width` de las demas — por eso
  el criterio necesita `min-width` (no `width`) para respirar en pantallas anchas.
- **Sin divisorias verticales, una matriz de pocas HC es una superficie blanca** en la que no se
  sabe donde acaba una historia y empieza la siguiente. Llevan hairline entre columnas de HC y una
  linea mas marcada delante de la primera, que separa lo fijo (criterio, peso, %) de lo que se
  califica. El relleno conserva solo la divisoria INFERIOR: sin ella las filas se cortaban en seco
  a media tabla y parecia que faltaba algo.
- **El numero de HC ya puede traer el prefijo.** Se capturan a mano y unos llegan como `HC-100234`
  y otros como `1123123`: anteponer «HC» siempre daba «HC HC-100234». Lo resuelve `recordLabel()`,
  que comparten la matriz y la exportacion a Excel para que digan lo mismo.
- **Las firmas se capturan de verdad**: nombre, CEDULA, CARGO e imagen (lienzo tactil o imagen
  adjunta), en `adherence_evaluations.*_document / *_position / *_signature`. Antes solo se
  guardaba el nombre escrito a maquina, que no acredita a nadie. `SignaturePad` vive ahora en el
  design system porque lo usan Listas de Chequeo y Matrices. Una firma ya registrada NO se edita:
  avala unos datos concretos.
- **Las observaciones por HC van DENTRO de la matriz**, en su ultima fila, en las dos vistas: en
  el modo ampliado no habia otra tarjeta donde escribirlas, y anotar el porque de un 0 en el
  momento es justo lo que se pierde si hay que salir de la matriz. Se guardan al salir del campo,
  no en cada tecla (son hasta 25 columnas).
- **La vista embebida tiene que servir SOLA**, sin pasar por el modo ampliado. Tres cosas que la
  hacian inutilizable en un portatil de 768 px: el hero grande y los KPIs dejaban la matriz fuera
  de pantalla (ahora hay una barra compacta), el panel de analisis le robaba 300 px de ancho
  (ahora va debajo) y el pie pegajoso tapaba las ultimas filas (ahora el contenedor lleva un
  colchon de 72 px, el alto del pie, para que la ultima fila se pueda alcanzar).
- El overlay (`HcMatrixFullscreen.tsx`) **no guarda estado de calificaciones**: recibe el mismo
  buffer y el mismo `onScore` de la vista embebida. Por eso abrir y cerrar no pierde nada.
- El **zoom escala con `font-size`/`padding`, nunca con `transform`**: `transform` rompe
  `position: sticky` y con 25 columnas el sticky es justo lo que hace usable la matriz.
- Sticky en los dos ejes con `left` fijos en px (260 / 312): si se cambia el ancho de la columna
  de criterio hay que ajustar los tres, o las columnas fijas se solapan.
- **Los compromisos son FILAS, no un campo de texto** (`adherence_commitments`). Un párrafo libre
  no se puede seguir: no se sabe cuál de los tres compromisos se cumplió, ni citarlo en la
  siguiente visita, ni quitarlo sin reescribirlo entero. Cada actividad tiene su número (lo que se
  lee e imprime) y su **`code` `CMP-000123`**, que es una **columna generada** a partir del id —
  así no puede repetirse ni desincronizarse, y no hace falta una segunda sentencia para asignarlo.
  Al borrar una actividad se **renumera** para que no queden huecos, pero **el `code` no cambia
  jamás**: es la referencia que quedó escrita en un informe. El TEXT `commitments` sigue ahí con lo
  que hubiera antes del cambio (el `schema.sql` lo convirtió en filas, línea a línea) y ya nadie lo
  escribe; el informe solo cae a él si no hay ninguna fila.
  Quien **ejecuta** mueve el estado y quien **audita** redacta: el profesional (`own_plan`) solo
  puede cambiar el estado de los suyos —403 en los ajenos— y no puede crear, reescribir ni borrar.
- **El SCROLL VERTICAL es de la PAGINA, no de la tabla** — en las tres superficies. La tabla tenía
  su propio alto y su propio scroll dentro de una página que además scrolleaba: una ventanita de
  una docena de filas. Se evalúa como un formulario, de arriba abajo y de un tirón. La tabla se
  queda solo con el **horizontal**, que sí necesita para sus 25 columnas. Tres cosas que hay que
  respetar si se toca: `overflow-x: auto` convierte el contenedor en contenedor de scroll en **los
  dos ejes**, así que no puede llevar alto máximo; el overlay ampliado pasó a `display: block`
  porque en una columna flex de alto fijo los hijos **se encogen** para caber y la tabla recuperaba
  su scroll interno; y el colchón del pie pegajoso vive ahora en la **página** (`.hcop-page-pad`).
  Coste asumido: la cabecera de HC ya no queda fija, así que cada celda lleva `title` con su HC.
- **Todo lo que se PORTALEA al `<body>` va en `--z-portal` (400), por encima de `--z-overlay`
  (200).** El desplegable de calificación tenía `z-index: 80` y los del sistema (`ds-select-content`,
  `ds-datepicker-content`) **ninguno**: dentro del overlay de la matriz se dibujaban **detrás**, así
  que en pantalla completa y en la ventana aparte era **imposible elegir una calificación** — la
  función principal del módulo. No se nota en la vista embebida porque ahí no hay overlay.
- **Calificar tiene que verse.** Dos columnas de HC contiguas eran idénticas (con 25 es fácil
  calificar la de al lado): ahora alternan un tinte del 4 % vía `columnClass(index)` — con índice
  explícito y **no** `:nth-child`, porque las columnas de peso y % son opcionales y la paridad
  cambiaría al ocultarlas. Y la casilla sin calificar era una caja del color de la fila con borde
  casi invisible: ahora lleva borde **discontinuo** y marcado, y en la ampliada mide 40×30.
- **Una evaluación cerrada bloquea las casillas, y hay que DECIRLO.** Sin el aviso de solo lectura,
  quien abre la ventana pulsa una celda, no pasa nada y concluye que la ventana está rota.
- **La matriz cierra con un RESUMEN, como la hoja de Excel**: una fila por ámbito y una de
  cumplimiento general, cada una con su total y **el valor de cada HC en su columna**. Va dentro de
  la tabla, no en una tarjeta aparte, porque fuera de ella no habría forma de alinear cada valor
  con su historia. El cumplimiento **por criterio no se repite ahí**: ya está en la columna
  «% Cumpl.» de cada fila. Y se retiró la vieja fila «% Cumplimiento total por HC»: decía
  exactamente lo mismo que la de «Cumplimiento general» del resumen.
  El dato por ámbito y HC lo da `live.byScopeRecord` (`useLiveCompliance`), con el mismo motor
  compartido restringido a los criterios de ese ámbito. Los criterios se agrupan por ámbito **una
  vez** fuera del bucle: con 25 historias y 8 ámbitos, filtrar dentro recorrería la lista 200 veces.
- **Ventana aparte para dos monitores**: ruta `/app/adherencia/matriz/:evaluationId`
  (`HcMatrixWindowPage`). Es solo para CALIFICAR — sin cierre, firmas ni plan de mejora, que
  siguen en operacion donde tienen contexto. Carga su propia copia del servidor porque una
  ventana no puede leer el estado de React de la otra, y por eso el boton «Ventana nueva»
  **guarda antes de abrir**; si el guardado falla no abre nada.
- **Solo UNA matriz visible a la vez.** Al abrir la ventana, el panel cierra el modo ampliado,
  esconde la rejilla y bloquea guardar/finalizar del pie: con la matriz fuera, guardar desde el
  panel escribiria su buffer viejo encima de lo que se esta calificando alla. El panel vigila
  `window.closed` cada segundo y, al cerrarse la ventana, recupera la matriz recargando del
  servidor. Las conversiones del buffer
  (`design/scoreMap.ts`) son compartidas para que no haya dos definiciones del payload.

## 13. Vidrio del módulo de Listas de Chequeo

Es el único módulo con tratamiento de vidrio en las superficies base (el resto lo reserva
para overlays). Cuatro cosas que costó descubrir y conviene no deshacer:

- **El vidrio necesita color detrás.** Sobre un fondo casi blanco, una tarjeta translúcida
  y una opaca se ven igual. Por eso la malla del fondo lleva radiales saturados y separados
  en tono, no un degradado pálido.
- **El panel de pestañas envuelve toda la página**, así que si tiene relleno de vidrio
  normal tapa esa malla y las tarjetas de dentro refractan blanco sobre blanco. Se deja
  casi transparente: ahí es un marco, no una superficie.
- **El borde de degradado va con máscara compuesta**, y el orden importa: el shorthand
  `-webkit-mask` reinicia `mask-composite`. Cada shorthand antes de su propio composite.
  Todo el bloque va dentro de `@supports`: sin soporte, el degradado no se queda en el
  borde, **tapa la tarjeta** y el contenido desaparece.
- **`animation-timeline: view()` está descartado aquí.** Una tarjeta que no se ha
  desplazado a la vista se queda en `opacity: 0`; al imprimir o capturar la página entera,
  medio módulo sale en blanco. Se usa una animación normal, que siempre termina.

Al verificar con Puppeteer: **Chrome headless reporta `prefers-reduced-motion: reduce`**,
así que apaga las animaciones del propio módulo. Hay que forzar `no-preference` con
`page.emulateMediaFeatures` o se fotografía algo que ningún usuario ve.

---

## 14. Planes de mejora: un directorio, no un cuarto circuito

`/app/planes-mejora` (`server/routes/plans.mjs` + `ImprovementPlansPage.tsx`) es **solo lectura**.
Cada módulo conserva su propio circuito y su propio modelo; esto los LEE y los presenta juntos
pero **separados**, que es justo lo que pidió el usuario: un plan de una matriz de adherencia y una
no conformidad de una lista de chequeo se atienden distinto, y revueltos en una lista plana se
pierde quién responde por cada cosa.

- **De Listas de Chequeo solo se lee.** Su flujo (NC → plan → evidencia → cierre) no se toca desde
  aquí, por decisión expresa. Leer `checklist_action_plans` no es tocarlo.
- **La evidencia NO vive aquí.** Se sube donde siempre: en la auditoría, por el profesional. Este
  apartado sirve para encontrar y hacer seguimiento, no para cargar archivos.
- Dos categorías por fila: el **módulo** (color de identidad + etiqueta, agrupado en su propia
  tabla) y el **origen** (`Matriz de adherencia` / `Lista de chequeo`).
- El `code` (`ADH-000012`, `LCH-000045`) se **deriva en la consulta** con `lpad(id)`: hay un
  identificador citable sin añadir una columna a las tablas de cada módulo.
- Los estados de los dos módulos se **normalizan** a cuatro (`PENDIENTE`, `EN_PROCESO`,
  `POR_VERIFICAR`, `CERRADO`) para poder filtrarlos con un mismo control, pero **cada fila muestra
  la etiqueta de su módulo** («No iniciado», «Subsanado»…), que es la que su gente reconoce. Ese
  color es de **flujo, no del semáforo** (§5.1): un plan pendiente no es «malo», está sin empezar.
- Un profesional (`own_plan`) o un colaborador de Listas ven **solo lo suyo**: el filtro va en la
  consulta, no en el cliente.
- **`Fecha` no es «Fecha límite»**: solo los planes de matrices tienen plazo. En Listas se muestra
  la fecha de la auditoría y se dice que lo es, con una etiqueta debajo.
- **Filtros y paginación EN SQL.** Las dos fuentes tienen columnas distintas, así que la tentación
  es traerlo todo y filtrar en Node; con eso, una entidad con miles de planes se trae miles de filas
  en cada carga. Cada fuente filtra y cuenta en su propia consulta y el handler solo mezcla **la
  ventana** de la página. El `WHERE` se construye una vez y lo comparten la consulta de filas y la
  de conteo: si divergen, el contador dice 40 y la tabla muestra 12. Un estado que no existe en un
  módulo (`POR_VERIFICAR` en Matrices) mete un `FALSE`, no se omite el filtro.
- **El resumen por módulo cuenta SIN los filtros de la vista**: son las tarjetas con las que se
  navega, y si cambiaran al filtrar dejarían de ser referencia. El export recorre **todas** las
  páginas: exportar lo que hay en memoria daría 25 filas y parecería que eso es todo.
- La flecha de cada fila lleva **a su módulo**. Para adherencia usa
  `/app/adherencia/operacion?evaluacion=<id>`, que `EvaluationsPanel` lee al montar y **limpia
  después** (si no, recargar reabriría siempre lo mismo y pelearía con «volver al listado»).

---

## 15. Listas de Chequeo: la misma gestión ampliada que las Matrices

El diligenciamiento (`ChecklistAuditPage.tsx`) solo vivía en la ventana principal, incómodo con
muchos dominios. Ahora tiene el mismo trato que la matriz de adherencia (§12): pantalla completa,
ventana aparte para dos monitores, y KPIs de avance en el pie. Piezas:

- **`ChecklistFillGrid.tsx`** es EL MISMO cuerpo (acordeón de dominios + matriz criterio × sujeto)
  en las tres superficies. No mantiene estado propio de marcas — recibe `marks`/`onMark` de quien
  lo use, igual que `HcMatrix`. `variant="embedded"` conserva las clases de siempre (`.crit`,
  `.checklist-fill-grid`…, pensadas para el «vidrio» de la página, ver §13); `variant="fullscreen"`
  cambia a clases `.ckfs-*` propias, coloreadas con las variables `--hcfs-*` del overlay — así
  heredan el cambio de tema sin duplicar el mecanismo. **No se reusa el vidrio dentro del overlay**:
  esa superficie está pensada para papel con color detrás (§13), y sobre el fondo oscuro por
  defecto del overlay se vería invertida.
- **`ChecklistFillFullscreen.tsx`** reutiliza literalmente el CHASIS de `HcMatrixFullscreen`
  (`.hcfs-top/-legend/-controls/-tablewrap/-foot`): incluso con la misma paleta violeta, porque
  Listas y Matrices comparten familia de tono por decisión del usuario (§11 bis). Solo cambian
  las letras de la escala (`C`/`NC`/`NA` en vez de `2`/`1`/`0`/`NA`, clases `.ck-c/.ck-nc/.ck-na`)
  y el contenido central. El buscador salta a **dominio**, no a sujeto — al revés que en la
  matriz, aquí lo que crece es el número de dominios (8-10), no el de "columnas" (casi siempre 1-5
  sujetos).
- **`ChecklistWindowPage.tsx`**: misma ventana dedicada que `HcMatrixWindowPage`, sin cabecera,
  cierre, firmas ni creación de planes — esas siguen en la pantalla principal, que es donde tienen
  contexto. Un plan **ya creado** sí se puede ver desde la ventana (el chip es informativo); crear
  uno nuevo redirige con un aviso a volver a la pantalla principal.
- **Bloqueo de una sola superficie**: igual que la matriz, `poppedOut` reemplaza la rejilla por un
  aviso (reutiliza `.hcop-popped`, con el ícono coloreado por `identity.color` porque esa clase es
  del módulo de adherencia) y deshabilita «Guardar borrador» / «Finalizar evaluación» en la barra
  superior — pero **no** bloquea firmas, evidencias ni personal de turno, que no tocan el buffer de
  marcas y siguen editándose en la pantalla principal sin riesgo.

**Bug real encontrado probando esto, y no exclusivo de Listas**: `ConfirmDialog` (el «¿Guardar
la auditoría?» / «¿Guardar las calificaciones?») se renderizaba **invisible detrás** del overlay a
pantalla completa. `.ds-confirm-backdrop` tenía `z-index: 90` contra el `z-index: 200` de `.hcfs`
— el mismo patrón ya documentado para el desplegable de calificación (§12), pero sin corregir en
este componente. Se sube a `--z-portal` (400). De paso apareció la causa de que el arreglo anterior
de `.ds-select-content`/`.ds-datepicker-content` no sirviera del todo: quedó una **declaración
duplicada** — `z-index: var(--z-portal)` seguida, en el mismo bloque, de un `z-index: 90` residual
que la anulaba en silencio (la última declaración gana). Verificado con capturas en los dos temas:
sin el arreglo el diálogo de confirmación no aparecía en pantalla; con él, sí.

## 16. Gestión del Riesgo (metodología DAFP v6)

Mapas de riesgo por proceso según la *Guía para la administración del riesgo y el diseño de
controles en entidades públicas* (DAFP, v6 2022 — MIPG). Riesgos de gestión, corrupción
(Ley 1474/2011), seguridad digital y fiscales. Piezas:

- **`shared/riskScoring.mjs`** es EL motor (con tipos en `riskScoring.d.mts`): escalas, mapa de
  calor 5×5, peso de controles (preventivo 25 / detectivo 15 / correctivo 10; automático 25 /
  manual 15), residual aplicando cada control sobre el valor ya reducido, cuestionario de
  corrupción (19 preguntas → Moderado/Mayor/Catastrófico). Lo usan servidor, pantalla y PDF.
  **Zonas y residual nunca se guardan**: se calculan siempre a partir de los niveles inherentes y
  los controles; guardarlos daría dos verdades al editar un control.
- Probabilidad **por exposición** (veces/año). Si hay `exposure_per_year`, manda sobre el nivel
  manual; para elegir nivel a mano el formulario manda `exposurePerYear: null`.
- **Prueba de efectividad**: la ÚLTIMA prueba manda. `NO_EFECTIVO` saca al control del cálculo
  del residual (un control que no opera no mitiga).
- **Materialización** (lo que no tenía ALMERA): evento propio con ciclo REPORTADA → EN_ANALISIS →
  EN_TRATAMIENTO → CERRADA. El servidor NO deja cerrar sin causa raíz, sin revaluar el riesgo y
  con acciones correctivas abiertas; un hecho de **corrupción** exige reportarlo a una autoridad
  externa. La revaluación reescribe los niveles inherentes del riesgo y lo deja en la bitácora.
- Reglas: corrupción nunca se acepta; una acción no se termina sin evidencia; la primera línea
  se autoevalúa y la segunda/tercera requieren `risks.review`.
- Funciones de USUARIO (`RISKS_FUNCTION_PERMISSIONS`): LIDER (primera línea), CONTROL_INTERNO
  (seguimiento y pruebas), CONSULTA. `risks.manage` (mapas, clases, eliminar) es solo admin-tier.
- Duplicar un mapa a la siguiente vigencia copia riesgos, causas y controles; NO pruebas,
  acciones, materializaciones ni seguimientos (son historia de la vigencia anterior).
- Rutas bajo `/api/risks`: el listado es `/api/risks/risks` (el router se monta en `/api/risks`).
- Estilos encapsulados en `.rsk-*` (index.css). El hero del módulo NO debe declarar
  `background-image` propio: reemplaza el degradado oscuro de `.module-hero` y el texto blanco
  queda sobre fondo claro (pasó en el primer render).
- Pendiente opcional: sumar las acciones de riesgo al directorio transversal de Planes de mejora (§14).
