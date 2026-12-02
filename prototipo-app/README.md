# Prototipo de la app

Maqueta navegable de la app de Rappi Chile, hecha a partir de capturas y videos del iPhone, para **mostrar la propuesta del proyecto**. Desde fuera, lo que un usuario hace en un vertical no parece influir en lo que se le recomienda en los demás. Aquí el asistente **Mochi** aprende de lo que haces y recomienda **entre verticales** (cerveza → snacks, pizza → gaseosas, pan → fiambres).

> Imágenes, logos y marcas pertenecen a Rappi y a sus dueños; se usan solo como maqueta de demostración. Proyecto del programa dLab desarrollado junto con Rappi Chile; no es la app oficial de Rappi. Los banners y promociones de terceros que traían las capturas (bancos, aerolíneas, hoteles, restaurantes) se reemplazaron por contenido genérico o de ejemplo.

Hecho con Vite + React 19. **Necesita la API de [`rappi-ia`](../rappi-ia/)**: sin ella no abre y muestra "Sin conexión con Mochi" (o "Sin conexión" en la primera visita, antes de saber si la persona tiene a Mochi) con un botón "Reintentar". Con la API, Mochi busca en el catálogo real. Las imágenes que no cargan muestran un respaldo neutro.

![Modo demo: la misma app en el prototipo final y en "Rappi hoy"](docs/screenshots/00-modo-demo.jpg)

*Las capturas de las pantallas se tomaron el 14-11-2026 con la API corriendo sobre una copia de la base (`rappi_staging`) y el catálogo real (`npm run screenshots`); la ficha de Mochi (30) es anterior, y ni ella ni los íconos de la app instalada (40) salen del script. Son de antes del 25-11-2026, cuando Mochi dejó de saludar y de proponer una vertical en un globo de la Home: 00 y 01 todavía muestran el saludo ("¡Hola! Ahora vivo en tu Home…") y 22 el globo "¿Y si pruebas algo de Turbo?" (hoy esa propuesta es una tarjeta del buscador con Mochi). Hay que tomarlas de nuevo. Como el recorrido paga dos compras (una en Ofertas y otra en Chocolates, para la Home dinámica) y deja sus pedidos y eventos (`source = 'prototype'`) en la base que use la API, `npm run screenshots` se niega a correr sin `SCREENSHOTS_ALLOW_WRITES=1` y contra el puerto 8000 (el de `make mvp`): se corre con una API sobre `rappi_staging` en otro puerto, nunca sobre `rappi`.*

## Cómo correrlo

Requiere Node 22.22+ o 24.15+ (ver `.nvmrc` en la raíz). Como la app no abre sin la API, se levanta con el resto del MVP, desde la raíz del repositorio:

```bash
make mvp              # API :8000, app http://localhost:5174 y panel :5175; Ctrl-C detiene los tres
make mvp LAN=1        # abre la API y la app a la red local, para el iPhone (misma red wifi o su hotspot)
make mvp-check        # recorre el MVP con Chrome contra un catálogo inventado, sin tocar la base real (9 revisiones)
```

Requisitos, qué revisa `make mvp-check` y qué hacer si falla algo: [docs/instalacion.md](../docs/instalacion.md#5-el-mvp). Para correr solo la app, con la API ya levantada por su cuenta (`cd rappi-ia && make serve`):

```bash
cd prototipo-app
npm ci
npm run dev              # http://localhost:5174
npm run dev -- --host    # para abrirlo en el iPhone
```

**Instalarla en el teléfono:** en Android, Chrome ofrece **Instalar app** (o menú ⋮ → **Agregar a la pantalla principal**); en el iPhone, desde Safari: **Compartir → Agregar a pantalla de inicio**. Queda como "Mochi · demo", con el ícono de Mochi, y se abre a pantalla completa (el gesto "volver" funciona). El manifiesto lo arma `vite.config.js` con el nombre del agente; tras la puerta de acceso se pide con credenciales (`crossorigin="use-credentials"` en `index.html`). Chrome solo la instala con HTTPS (la demo en un servidor o por el túnel lo tiene): por la red local (`npm run dev -- --host`) crea un acceso directo.

![Los íconos de la app instalada: Android (maskable), iPhone y la pestaña](docs/screenshots/40-instalar.jpg)

No usa service worker, a propósito: la app no funciona sin la API, los archivos de `/assets/` ya quedan guardados un año en el navegador y `index.html` se revalida en cada apertura, que es lo que la hace pasar por la puerta de acceso. Un service worker que sirviera `index.html` desde su caché se saltaría la puerta (tras reiniciar el navegador, la API daría 401 sin pedir la clave, y el service worker no vería las versiones nuevas); uno que fuera primero a la red no ahorraría nada. Chrome ya no lo exige para instalar.

### La API de `rappi-ia`

La API (puerto 8000) carga los modelos antes de aceptar peticiones: `make mvp` espera a que responda y, si la app se abrió antes, "Reintentar" vuelve a probar. Con ella, Mochi:

- da las **pantallas de catálogo** (ver "De dónde salen las pantallas");
- busca en el **catálogo real** con búsqueda híbrida en todas las verticales (un grupo por vertical, la de la pantalla primero), con precios vigentes;
- sugiere un complemento **de otra tienda** en un bloque aparte;
- suma **"Para ti"** al saludo del buscador con Mochi con lo que aprendió de ti (productos reales de otra vertical, con aviso +18 si corresponde);
- registra eventos seudónimos y pedidos (uno por tienda; los de una compra comparten `cartId`) en la API, para medir las sugerencias (mostradas, aceptadas y convertidas).

Si la API se cae con la app ya abierta, el buscador con Mochi dice "Sin conexión" con "Reintentar" (repite la misma búsqueda) y las ofertas que Mochi hace solo callan.

- **Dónde busca la API:** en el mismo host desde el que se abrió la página, puerto 8000; desde el iPhone no hace falta configurar nada. Para apuntar a otra API, crea `.env.local` con `VITE_API_URL=http://localhost:8001`.
- **Desde el iPhone:** `make mvp LAN=1` (abre la API, la app y el panel a la red; solo en una red de confianza). Sirve en la wifi de casa, con el hotspot del iPhone y con `http://nombre-del-mac.local:5174`. macOS pedirá permiso de red la primera vez.
- **Sesión:** al abrir, la app pide una sesión (`POST /session`) y manda su token en la cabecera `X-User-Token`; sin él la API no deja leer ni borrar los datos de una persona.
- **En un servidor:** el build de producción (`npm run build` con `VITE_API_URL=/api`) habla con la API en el mismo origen y no trae los textos de desarrollo; con `VITE_DEMO=1` conserva el interruptor de la demo (tecla D). Ver [docs/despliegue.md](../docs/despliegue.md).

### Comandos

| Comando | Para qué |
|---|---|
| `npm test` | Tests (Vitest): Mochi, buscador, carrito, perfil, navegación, precios, seguimiento, pedidos, hoja de producto, cliente de la API, accesibilidad del buscador |
| `npm run lint` | ESLint (reglas de React Hooks) |
| `npm run format` | Formato con Prettier |
| `npm run format:check` | Revisa el formato sin cambiar nada (lo que corre el CI) |
| `npm run build` | Build de producción en `dist/` |
| `npm run screenshots` | Regenera las capturas de este README con el Chrome instalado (`CHROME_PATH` o `PLAYWRIGHT_CHANNEL` eligen otro). Necesita una API sobre una copia de la base en otro puerto (por defecto `http://127.0.0.1:8020`, o la de `VITE_API_URL`; los comandos están al inicio de `scripts/screenshots.mjs`) y `SCREENSHOTS_ALLOW_WRITES=1`, porque paga dos compras (una en Ofertas y otra en Chocolates): sin la variable, o contra el puerto 8000 de `make mvp`, se niega (`SCREENSHOTS_ALLOW_MAIN_API=1` acepta una copia en el 8000) |
| `npm run demo:snapshot` | Graba la muestra del catálogo para la demo sin conexión desde una API sobre una copia de la base (ver "Demo sin conexión") |
| `npm run demo:html` | Arma "Prototipo MVP.html": la app en un solo archivo, sin la API (ver "Demo sin conexión") |
| `node scripts/make-icons.mjs` | Regenera los íconos de la app instalada (`public/`: manifiesto, iPhone y pestaña) desde la pose de frente de `src/assets/mochi-poses.webp`, sin el logo que trae la mochila, con el Chrome instalado |

Tests: las cifras vigentes están en [README.md#resultados](../README.md#resultados) (fila "Tests"). CI en GitHub Actions: lint, tests y build.

**Accesibilidad:** el buscador con Mochi y las hojas inferiores se usan con teclado y VoiceOver (el foco entra al abrir, Escape cierra, Tab no se sale y el foco vuelve al cerrar), cada respuesta de Mochi se anuncia completa al lector de pantalla y las áreas táctiles miden al menos 40 px.

## Demo sin conexión: "Prototipo MVP.html"

Un solo HTML que abre con doble clic (`file://`), sin la API ni el MVP corriendo, para mostrar lo que hace hoy el proyecto: Mochi en la Home y sus ofertas con "¿Por qué?", la Home que reordena los 6 accesos chicos, la escalera multivertical (Restaurantes → Turbo → Súper → otras de Retail → RappiFavor → RappiTravel; nunca Farmacia ni Licores), el buscador con Mochi (con "Repite lo de siempre" y "qué me recomiendas"), el complemento del checkout, los pedidos y el seguimiento, y el interruptor "Rappi hoy" / prototipo (tecla D). Las fotos van adentro del HTML, así que funciona sin internet.

Cómo funciona: el build de la demo (`vite build --mode demo`; sus variables están en `vite.config.js`) instala una API simulada en el navegador (`src/api/offline/`) que responde los mismos formatos que la real. Lee una muestra del catálogo grabada desde la API real (`src/api/offline/snapshot.json`: listas, tiendas, menús, búsquedas, preguntas a Mochi, kits, complementos y la oferta real de cada paso de la escalera) y guarda lo que hace la persona en `localStorage` ("Empezar de cero", al tocar el aviso de la Home, lo borra). El orden de la Home, la escalera y las guardias de las ofertas son una copia simplificada del backend (los archivos que replica están al inicio de `src/api/offline/index.js`), sin población que aprenda ni búsqueda semántica: las búsquedas y preguntas no grabadas se buscan por palabras en la muestra, con el foco de la búsqueda real (si la consulta nombra un concepto, en cada vertical solo ese concepto o lo que lo dice en su nombre).

La recompra ("Repite lo de siempre" en el buscador) sigue el ritmo de los pedidos como el backend, salvo lo pedido en la demo, que se repite sin esperar su ritmo (dos pedidos en las últimas dos semanas). "Qué me recomiendas" busca los intereses de la persona (nunca en Farmacia ni Licores) y, sin ellos, responde los ejemplos grabados; los complementos se alternan por persona como en el backend (los dos están grabados). No corrige faltas de tipeo: la muestra graba las del set `rappi-ia/src/rappi_ia/eval/typos.json` y "cervesa", "quiero cervesa" y "pizaa" (también a Mochi), con la corrección de la API ("Mostrando resultados para…"); con otra falta, si no encuentra nada, el buscador avisa que es la demo sin conexión. Una tienda o un restaurante cuya página la muestra no grabó (muchos productos de las búsquedas y respuestas grabadas son de uno así) se abre con lo que la muestra trae de él, en un pasillo "En la muestra de la demo". Lo que no hay sin conexión, para quien presenta: [presentacion/README.md](../presentacion/README.md#lo-que-no-hay-sin-conexión). Los builds normales no la llevan: Vite pliega `VITE_OFFLINE_DEMO` y `src/api/offline/` no entra a `dist/`.

**Panel de la demo** (solo en este HTML, junto al interruptor de modo):

- **Persona:** borra lo de ahora y siembra un historial en la API simulada, de un clic: "Nueva (sin historial)", "Solo Restaurantes", "Restaurantes + Turbo", "Restaurantes + Turbo + Súper", "Todo el catálogo" (Mochi ofrece RappiFavor y, abierto RappiFavor, RappiTravel), "Usa mucho Farmacia" (Farmacia sube primera en la Home y Mochi igual nunca la ofrece) y los seis perfiles de gusto (mexicano, asiático, café, italiano, mascotero y carrete sin alcohol: tres pedidos de un concepto del perfil lo activan, y el buscador con Mochi muestra su perfil y su escalera, grabados de la API real). **La demo arranca con "🌮 Amante de lo mexicano"**, el perfil principal: la primera vez en el navegador, la API simulada siembra su historial (tres pedidos de comida mexicana en restaurantes distintos, `personas.js: startingHistory`), así el buscador con Mochi abre con "Tu perfil", el saludo "¡Hola de nuevo! 🧡 Veo que te gusta lo mexicano 🌮…" y su escalera; "Borrar mis datos" deja a una persona nueva sin volver a sembrarla (la marca `rappi-demo-persona-inicial` queda fuera de `rappi-proto-*`), y la persona sigue en el panel, primera entre las de gusto. `npm run demo:snapshot` graba su historial y su escalera (`snapshot.tastes.mexicano`), con los menús de la cocina "Mexicana". Las personas sin perfil ven la escalera de verticales: sus peldaños son los que la muestra grabó para una persona sin pedidos (`escalera` en `snapshot.json`), en el orden del motor de cada persona (`offers.js: verticalLadder`).
- **Mover la Home:** "+1 visita a Súper", Farmacia, Rappi Mall, Licores, Express o Chocolates registra un toque a ese acceso en el prototipo (no en "Rappi hoy"), cada uno un día antes que el anterior (la Home pide uso en dos días distintos o un pedido para mover un acceso), y la Home se reordena en vivo. Tocar el acceso en la app es una visita de hoy y no lo mueve (tampoco Farmacia), y con una persona que ya pide en otras verticales (los perfiles de gusto) las visitas quedan detrás de los accesos donde pidió: un pedido pesa 5 veces una visita; "Borrar historial" la deja en su orden fijo (saca los pedidos, los toques y "Pedir por mí"; la dieta y las alergias quedan).
- Una línea con la combinación de la persona y el paso que Mochi propondría ("Hoy: Restaurantes y Turbo → siguiente: Súper").
- **Pedido en curso:** "Atrasar el pedido en curso" deja el pedido en su paso unos segundos y sube el tiempo estimado; el seguimiento muestra un mensaje de soporte y, en Turbo, la garantía de ejemplo (15 min o gratis) se paga en Créditos de ejemplo, que se suman al saldo de la demo. Es de demostración y no se guarda en la base.
- **Mochi** (solo en el prototipo final): un botón que oculta a Mochi o lo trae de vuelta ("Ocultar a Mochi" / "Mostrar a Mochi"), con el mismo estado que su menú y Cuenta, sin confirmar, y el mismo evento `agent_visibility` (`origin` `panel-demo`).

La muestra son datos descargados del catálogo, así que no va a git (`.gitignore`). Para regenerarla y armar el HTML:

```bash
# 1. Una API sobre una COPIA de la base, en otro puerto (la muestra crea personas y pedidos de prueba y los borra)
cd rappi-ia
DATABASE_URL=postgresql:///rappi_staging .venv/bin/python -m rappi_ia migrate
DATABASE_URL=postgresql:///rappi_staging HF_HUB_OFFLINE=1 API_PREWARM=0 \
  .venv/bin/python -m uvicorn rappi_ia.api.app:app --host 127.0.0.1 --port 8020
# 2. En otra terminal: la muestra (~2,1 MB) y el HTML (~14,1 MB con las fotos; tope 15 MB), con una copia en el Escritorio
cd prototipo-app
SNAPSHOT_ALLOW_WRITES=1 DEMO_API_URL=http://127.0.0.1:8020 npm run demo:snapshot
DEMO_HTML_COPY="$HOME/Desktop/Prototipo MVP.html" npm run demo:html
```

`demo:snapshot` muestra la API que va a usar antes de escribir nada y se niega con el puerto 8000 (la API de `make mvp`, sobre `rappi`) o con un host que no sea de este equipo; `SNAPSHOT_ALLOW_MAIN_API=1` lo permite, solo si esa API corre sobre una copia.

`demo:html` baja primero una miniatura de cada foto de la muestra (~5.800) del CDN de Rappi con las reglas del scraper (`scripts/demo-photos-gate.py`, con el Python de `rappi-scraper/.venv`): de a una y con pausa, con su User-Agent, con robots.txt de `images.rappi.cl` revisado antes (si no permite una foto, no baja ninguna y sale con 7) y con sus candados de descarga tomados (`rappi-scraper/data/scraper.lock` y el de la base; si otra descarga los tiene, avisa y sale). La primera vez tarda más de una hora; después quedan en `.demo-cache/` y solo baja las nuevas (sin nada nuevo, no pide nada ni toma los candados). Las mete en el HTML como data URI (`src/api/offline/photos.json`); una foto que no se puede bajar queda con el cuadro gris. Con la muestra ya grabada, `npm run demo:html` basta para volver a armar el HTML tras un cambio en la app. Si el HTML pasa de 15 MB, sale con 1 sin escribirlo ni copiarlo: el que ya estaba (y su copia) no se reemplaza.

## Modo demo: Rappi hoy y Prototipo final

La app es el **Prototipo final**. **Rappi hoy** es solo de la demo: una réplica de la app como es hoy, sin Mochi, para compararlas en una presentación. El interruptor junto al teléfono (tecla **D**, o Cuenta → Configuración → Modo demo en el celular) cambia entre los dos, y solo existe en desarrollo o en un build con `VITE_DEMO=1`: en cualquier otro build la app es siempre el prototipo final, aunque el navegador tenga guardado "Rappi hoy" (`src/state/DemoContext.jsx`).

| Rappi hoy | Prototipo final |
|:---:|:---:|
| <img src="docs/screenshots/02-home-rappi-hoy.jpg" width="300" alt="Home de Rappi hoy"> | <img src="docs/screenshots/01-home-final.jpg" width="300" alt="Home del prototipo final con Mochi"> |
| Buscador original | Mochi vive en la Home y la misma barra abre su buscador |

En el **prototipo final** Mochi de cuerpo entero vive en la Home (`src/screens/home/live/`), sin canal aparte para escribirle. Entra a escena sin decir nada: desde el 25-11-2026 no saluda, no hace una guía ni propone una vertical en un globo (Mochi no tiene chat; habla por el buscador y sus tarjetas). En la Home le quedan cuatro globos: "¿Qué plan tienes hoy?" cuando el bloque del plan entra en pantalla (una vez por sesión), lo que dice del kit de la ocasión elegida y al agregarlo, "Moví … al primer lugar" cuando cambia el orden de los accesos y la oferta del carro al volver (abajo). No sugiere productos. La Home suma "¿Qué plan tienes hoy?" (un kit de varias verticales) y, al tocar a Mochi, su menú, con "Muéstrame algo nuevo" (abre el buscador con una vertical por probar), "Silenciar por hoy" y "Ocultar a Mochi".

Mochi salta, apunta y gira según lo que dice, y en espera mira alrededor, baila o se estira; sin nada que decir se asoma desde el borde y al hacer scroll se esconde, para no tapar la Home. Lo que se agrega al carro fuera de la Home (también en el buscador con Mochi) lo comenta al volver con la oferta del carro: algo que combine, de otra vertical si lo hay o de la misma, con sus productos como tarjetas con "+". Un concepto que la persona rechaza no vuelve a ofrecerse en la sesión, ni ahí ni en "¿Me falta algo?", y la oferta pendiente sobrevive a recargar la página. La barra de la Home y la lupa de abajo abren el buscador con Mochi (ver más abajo), y al entregar un pedido ofrece armar el próximo. En el celular, "Repetir escena de Mochi" está en Cuenta. "↺ Repetir escena", junto al interruptor, vuelve a empezar. Respeta "reducir movimiento" del sistema.

## Lo nuevo de la propuesta

### La Home que aprende

La Home del prototipo final se ordena según cada persona, con el [motor multivertical](../docs/capa-de-datos.md#motor-multivertical) de la API:

- **Accesos ordenados por el uso propio:** los 6 accesos pequeños siguen lo que la persona más pide y abre (`GET /profile/{id}/verticales`; cada toque a una vertical es un evento `vertical_open`) y, cuando el orden es suyo, la fila dice "Ordenadas según lo que más usas". Un acceso se mueve con un pedido ahí o con uso en dos días distintos (varios toques el mismo día no bastan), y Licores y Farmacia solo suben por lo suyo: un concepto de alcohol o de salud, o un toque a su acceso (unos snacks de una botillería no cuentan). Restaurantes y Turbo no se mueven, Lealtad y Beneficios Pro van al final y, sin historial, queda el orden de siempre. En "Rappi hoy" no cambia nada.
- **Mochi mueve los accesos:** si el orden cambia con la Home a la vista (por ejemplo, con "+1 visita" del "Panel de la demo", desde el segundo toque: cada toque cuenta como otro día) o al volver a ella (comparado con el último orden que vio la persona, guardado en el navegador), Mochi se para junto a la fila, los accesos se deslizan a su lugar nuevo y el que más subió brilla; en su globo dice cuál movió y por qué ("Moví Rappi Mall al primer lugar: pediste en Rappi Mall.", con la razón de la API: "pediste en …" con un pedido, "pides seguido en …" con dos o más y "entras seguido a …" con visitas en dos días; sin ella, "según lo que más usas"), con "¿Por qué?" y "Entendido". La primera vez no explica nada; con "reducir movimiento" no hay deslizamiento; en silencio u oculto, la fila cambia sin explicación.
- **Sin "¿Repetimos …?" ni "¿Volvemos a…?":** desde el 14-11-2026 la Home no los muestra, para no saturarla. La recompra se pide en el buscador con Mochi ("Repite lo de siempre").
- **Tocar a Mochi:** abre el mismo menú que fuera de la Home (`AgentMenu`): "Muéstrame algo nuevo", "Buscar con Mochi", "Revisar mi carro" (con algo en el carro), "Silenciar por hoy" y "Ocultar a Mochi"; en la Home no se mueve de lado. Silenciado, Mochi sigue a la vista y responde si lo tocan, pero no habla por su cuenta hasta mañana; la opción pasa a ser "Volver a hablar". "Muéstrame algo nuevo" abre el buscador con Mochi y ahí, como tarjeta, el siguiente paso de la escalera de combinaciones (Restaurantes → Turbo → Retail), con su botón para abrir la vertical y "¿Por qué?" para ver la razón (igual que "¿Qué puedo probar?" de Mochi flotante).

| Home que aprende | Mochi propone una vertical |
|:---:|:---:|
| <img src="docs/screenshots/03-home-dinamica.jpg" width="240" alt="Home tras un pedido en Chocolates: Chocolates sube al primer lugar, con la leyenda &quot;Ordenadas según lo que más usas&quot; y Mochi diciendo &quot;Moví Chocolates al primer lugar: pediste en chocolaterías.&quot;"> | <img src="docs/screenshots/22-vertical-por-probar.jpg" width="240" alt="Mochi en la Home pregunta &quot;¿Y si pruebas algo de Turbo?&quot; y, en &quot;¿Por qué?&quot;, dice &quot;Porque aún no pides en Turbo: esto es lo que más se pide.&quot;"> |
| Tras un pedido en Chocolates, Chocolates sube y Mochi dice por qué (abrir un acceso varias veces el mismo día no lo mueve). | Esa persona solo pidió en Chocolates (Retail): Mochi le propone Turbo (en la captura, del 14-11, en un globo de la Home; hoy, con "Muéstrame algo nuevo", como tarjeta en el buscador), como la tabla de Rappi (lo aprendido de los simulados solo cambia ese orden si gana por 2 puntos o más, un supuesto propio). |

### Mochi, el buscador

En el prototipo final la barra de la Home ("¿Qué se te antoja hoy?") abre el buscador con Mochi, que reúne el buscador de siempre y lo que Mochi sabe de ti:

- **Aprendiendo de ti:** arriba muestra lo que va aprendiendo ("🍺 Cerveza · 🥃 Copete") y un botón **Olvidar** (siempre visible; con un perfil de gusto, en la tarjeta "Tu perfil") que, tras la misma confirmación de **Borrar mis datos**, lo borra, también en la API.
- **Puedo ayudarte a:** al abrir, los atajos de lo que Mochi sabe hacer: "Repite lo de siempre" (la recompra), "Arma un kit" (elige una ocasión y trae su kit) y "Algo para ti" (su perfil de gusto o, sin él, lo que le recomienda). Ninguno lleva a salud. Debajo, una línea dice que Mochi usa IA y qué recuerda.
- **Resumen y estado del pedido:** "Revisar mi carro" (en el menú de Mochi) o "quiero pagar" escrito en el buscador arma el resumen con el carro (productos, envío, tarifa, propina, total y tiempo, con el cálculo del checkout y rotulados de ejemplo) y lleva al checkout de siempre: sin "Pedir por mí", Mochi no hace el pedido. "¿Dónde viene mi pedido?" muestra el pedido en curso más reciente (o el último, y dice si se canceló), su estado y cuánto falta, con "Ver seguimiento".
- **Mis preferencias:** la dieta, las alergias, las cocinas y las tiendas favoritas (de las tiendas donde ya pediste) se eligen entre opciones en la hoja "Mis preferencias" (`GET`/`PUT /profile/{id}/preferencias`), sin escribir nada. La dieta y las alergias solo sacan lo que Mochi muestra y ofrece y lo que encuentra el buscador de la propuesta, por el nombre (lo dicen al mostrar comida); las favoritas solo ordenan (en el buscador, no). "Olvidar mis preferencias" y "Olvidar" las borran.
- **Pedir por mí:** en su hoja del buscador con Mochi, "Revisar antes de pedir" (por defecto) o "Pedir por mí" en las tiendas que elijas, con un tope por pedido (`GET`/`PUT`/`DELETE /profile/{id}/autonomia`). "Pide lo de siempre en…" (o "Pide lo de siempre por mí" en la recompra de "Repite lo de siempre") muestra lo de siempre con el cálculo del checkout, sin propina: con permiso, ya enviado y con "Deshacer pedido" unos segundos (el pedido sale al cerrarse la ventana y la API lo vuelve a revisar; la tarjeta queda fija arriba aunque llegue otra respuesta, y cerrar el buscador antes lo deshace); sin permiso, o si pasa el tope con el envío y la tarifa de ejemplo, lleva al checkout de siempre y dice por qué. Nunca alcohol, +18, farmacia, bebé ni salud. Se apaga en un toque.
- **Mientras piensa:** dice qué está haciendo ("Entendiendo tu pedido", "Buscando opciones"…) y deja **Cancelar** la respuesta en curso.
- **Toca y te armo algo:** botones con ideas fijas ("¿Qué almuerzo hoy?", "Arma un carrete", "Algo dulce"). Al tocar uno, Mochi responde con productos y tiendas; si abres una tienda desde ahí y vuelves, la búsqueda sigue donde estaba.
- **El campo de búsqueda** consulta la API y muestra los productos en un grupo por vertical, con la de la pantalla primero y "Ver más" en cada uno; sin resultados, Mochi dice dónde sí hay lo buscado. Antes de escribir muestra las búsquedas recientes de la persona y "Lo más buscado" (con la población de la que sale); sin ninguna de las dos, "Ideas para buscar", que son ideas fijas. Debajo, "Tiendas populares", como en la app.
- **Refinar sin chat:** Mochi no tiene un campo para escribirle; la única entrada de texto es el buscador ("Busca o pídele algo a Mochi"). Debajo de su respuesta, chips de un toque: "Más barato", "Otra opción", "Sin carne" (en restaurantes) y, con una ocasión o personas, "Para N personas". Cada respuesta trae el estado de la conversación (`conversation`) y el chip lo manda como `previous` con la frase que la API ya entiende; lo que nombra otra cosa empieza de nuevo. Arriba queda lo pedido: "Pediste 'asado de 6' · 'más barato'" ([diseño](../docs/diseno/2026-10-25-mochi-conversacion-design.md)).
- **Mi último pedido:** con pedidos en la demo, un botón muestra su estado y lleva a su seguimiento. El buscador con Mochi es del prototipo final: al pasar a "Rappi hoy" se cierra y no se reabre ahí.
- **Descubre con Mochi:** complementos de lo que le gusta a la persona, de `/recommendations`, cada uno con su vertical para abrirla.
- **Tu perfil:** si la persona tiene un perfil de gusto (`GET /profile/{id}/gustos`: mexicano (el principal), asiático, café, italiano, mascotero o carrete, de `rappi-ia/src/rappi_ia/offers/perfiles.toml`), la tarjeta de Mochi lleva arriba "Tu perfil" con su nivel, su porqué, **¿Por qué?** (los pedidos y búsquedas que contó, por concepto) y **Olvidar**; después el saludo con lo que le gusta ("¡Hola de nuevo! 🧡 Veo que te gusta lo asiático 🥢…", el `gusto` del perfil) y "Para ti en otras verticales": la escalera del perfil (el momento `perfil` de `/agent/offer`), un peldaño por vertical con sus productos, de lo más cercano a lo más lejano, y al final una idea para RappiTravel con dos datos y su fuente. Debajo de la escalera, en una sola fila, los atajos, "Mis preferencias" y "Pedir por mí"; luego "Toca y te armo algo" y el aviso de IA.
- **Escalera de verticales (sin perfil):** quien todavía no tiene perfil de gusto ve igual "Para ti en otras verticales" desde la primera visita, bajo la respuesta de Mochi y antes de "Puedo ayudarte a:": la escalera del motor multivertical (el momento `escalera` de `/agent/offer`, `verticalLadder` en `src/api/agent.js`), un peldaño por vertical (sin pedidos: Restaurantes, Turbo y después Retail; nunca Farmacia ni Licores) con lo más pedido o las ofertas de cada una, sin idea para RappiTravel. No supone un gusto: el saludo es el de siempre y su **¿Por qué?** (`OfferWhy`, bajo el título) dice que sale de la escalera de verticales y rotula el supuesto propio. Sus productos cuentan como sugerencias con el origen `agent-escalera`. En "Rappi hoy", con Mochi oculto o con Mochi apagado (el grupo de control) no aparece: el buscador es el de siempre. Sin escalera (la API no contesta o la persona ya usa todas las verticales), el panel queda como siempre.

<img src="docs/screenshots/20-asistente.jpg" width="300" alt="Buscador con Mochi tras tocar &quot;Arma un carrete&quot;">

*Buscador con Mochi tras tocar "Arma un carrete" (con el MVP corriendo).*

| <img src="docs/screenshots/45-conversacion-asado.jpg" width="240" alt="Mochi responde &quot;¿qué llevo para un asado de 6?&quot; con cortes de asado y &quot;Para 6 personas, calcula unos 2,1 kg de carne&quot;; debajo, &quot;Más barato&quot;, &quot;Otra opción&quot;, &quot;Para 8 personas&quot; "> | <img src="docs/screenshots/46-conversacion-mas-barato.jpg" width="240" alt="Tras tocar &quot;Más barato&quot;: &quot;Pediste '¿qué llevo para un asado de 6?' · 'más barato'&quot; y &quot;Lo más barato de asado en el súper&quot;, con los cortes más baratos para las mismas 6 personas"> | <img src="docs/screenshots/48-conversacion-sin-carne.jpg" width="240" alt="&quot;¿tienen pizza?&quot; y después el chip &quot;Sin carne&quot;: &quot;Pediste '¿tienen pizza?' · 'sin carne'&quot; y pizzas veganas y veggie de restaurantes"> |
|---|---|---|
| Lo pedido y los chips para refinarlo | "Más barato": el mismo asado, para 6 | El chip "Sin carne" bajo "¿tienen pizza?" |

*Refinar con chips, sin chat (API sobre una copia de la base). Lo pedido se escribe en el buscador; lo demás es un toque.*

Mochi es la mochila Rappi con bigote. En la app usa 4 poses de una sola imagen (`src/assets/mochi-poses.webp`): frontal (quieto), feliz (saluda o lo señalas con el mouse), tímido (piensa o escucha) y saltando (al tocarlo). Respira, se inclina hacia el mouse y, en la Home, salta, gira y baila según lo que dice.

<img src="docs/screenshots/30-ficha-mochi.jpg" width="640" alt="Ficha de Mochi: giro, expresiones y poses">

*Ficha del personaje: giro, expresiones y poses.*

### Recomendaciones entre verticales

En el prototipo final no hay filas de sugerencias al entrar a una vertical ni en la Home: Mochi recomienda entre verticales cuando se le pide (el buscador con Mochi, "Preguntarle a Mochi" en un producto, "¿Me falta algo?" en el checkout) y, en la Home, comenta lo agregado si combina con algo (de otra vertical si lo hay).

### Mochi en los momentos clave

- **Sin resultados:** si el buscador con Mochi no encuentra nada pero la consulta es de un tema conocido ("chela" → cerveza), Mochi dice "Aquí no hay 'chela', pero en Licores sí" y lleva ahí. Si no reconoce el tema, invita a buscar con otras palabras. Nunca ofrece Farmacia ni cosas de bebé por su cuenta.
- **Pedido en camino:** en el mapa, Mochi baila un momento con el pedido recién confirmado, está tímido mientras se prepara, de frente en camino y feliz con "¡Ya casi!" en el tramo final; al llegar, salta.
- **¿Me falta algo?:** en el checkout, un botón "¿Me falta algo? Pídele a Mochi". Solo al tocarlo, Mochi sugiere UNA cosa (de otra vertical si la hay) con su razón ("Llevas 🍺 Cerveza → 🥩 Carnes"), "Agregar" y "Deshacer". Nada aparece por su cuenta.

### Mochi fuera de la Home

En el prototipo final, Mochi flota a un costado en las demás pantallas (no en la Home, el buscador con Mochi, el checkout ni el seguimiento), sobre la barra inferior o la del carrito. Al hacer scroll se aparta al borde (asoma media cara) y vuelve al parar, salvo que quede sobre un control (un "+", "Ver más", un chip): ahí sigue apartado hasta que deje de taparlo, y sube un poco si lo que asoma pisaría un "+" (`components/assistant/agentSpot.js`). En la Home, con "Ver carro" o "Pedido en curso", se para sobre ellas. Cómo funciona fuera de la Home:

- **Tocarlo:** salta y abre un menú: "Buscar con Mochi", "Revisar mi carro · $total" (o "¿Qué puedo probar?" con el carro vacío), "Mover al otro lado", "Silenciar por hoy" y "Ocultar a Mochi". Escape o tocar fuera lo cierran.
- **Moverlo:** arrastrarlo lo deja en el lado más cercano; el lado se recuerda en el navegador.
- **Al agregar al carro:** "¡Listo! … está en tu carro" con "Deshacer", 4 s. No sugiere nada: eso queda para la Home al volver.
- **Preguntarle por un producto:** mantener presionada una tarjeta muestra "Preguntarle a Mochi" (abre el buscador con "¿Con qué acompaño …?"). En escritorio también se puede arrastrar la tarjeta hasta Mochi.
- **Silencio:** "Silenciar por hoy" lo deja como una pestañita en el borde hasta mañana (tocarla lo despierta). Si se cierran dos globos seguidos, no habla por su cuenta el resto de la sesión. "Repetir escena" lo despierta.
- **Ocultarlo:** "Ocultar a Mochi" (con una confirmación: "Mochi no volverá a aparecer. Puedes traerlo de vuelta en Cuenta.") lo saca de toda la app hasta que se encienda "Mostrar a Mochi" en Cuenta (también se puede ocultar ahí). Oculto no hay mascota, globos ni lo que propone solo (el plan del día, el OnTop, "¿Me falta algo?"), y la barra de la Home y la lupa abren el buscador de siempre, como en "Rappi hoy". Sobrevive a recargar; cambiar de persona en la demo, "Repetir escena" y "Borrar mis datos" lo traen de vuelta.

### Las emociones de Mochi

Mochi no agrega texto: reacciona con el cuerpo (una de sus 4 poses y un movimiento corto) y un adorno pequeño hecho con CSS, siempre por algo que pasó. Un bus de ánimo (`src/state/mochiMood.js`) lleva una emoción a la vez: vuelve sola a quieto, una más importante reemplaza a la que corre y las demás esperan 1,5 s después de la anterior. Los estados de fondo (pensando, con sueño) mandan sobre las emociones. Las disparan los eventos que la app ya registra (`observeMood`, desde `EventsContext`) y lo que ya saben los componentes:

| Ánimo | Qué lo dispara | Cómo se ve |
|---|---|---|
| Pensando (`thinking`) | Una búsqueda o una respuesta del buscador con Mochi que tarda más de 300 ms; "Conectando…" | Pose pensativa, leve balanceo y tres puntos que laten sobre la cabeza |
| Contento (`happy`) | Una búsqueda terminada con resultados; una respuesta de Mochi con productos | Pose feliz y un saltito |
| Celebra (`celebrate`) | Agregar un producto de una sugerencia de Mochi o aceptar su oferta (`suggestion_accepted`) | Pose saltando y un estallido de chispas |
| Baila (`dance`) | El pedido confirmado (también el que hace "Pedir por mí") | Balanceo con saltitos, entre la pose feliz y la saltando, 2,6 s; en el seguimiento, el repartidor |
| Preocupado (`worried`) | Una búsqueda sin resultados o con error, "Sin conexión" en el buscador con Mochi o al abrir la app | Pose tímida, se encoge un poco y una gota de sudor |
| Sorprendido (`surprised`) | Una oferta nueva en la Home (la primera vez que se muestra) | Pose de frente, un salto estirado y un "!" breve |
| Con sueño (`sleepy`) | "Silenciar por hoy" (en la Home y en la pestañita de Mochi flotante) | Ojos cerrados, respira lento, cabecea y suben "z z" |
| En reposo | Nada que contar | Respira y cada tanto mira a un lado y al otro, o sonríe un instante |

Reaccionan las mascotas que acompañan a la persona (la de la Home, la flotante, la del buscador con Mochi y su fila "Pídele a Mochi") y el repartidor del seguimiento; las del checkout y la tarjeta "sin resultado" quedan como estaban. Mochi no aparece donde no estaba: oculto, en el grupo de control y en "Rappi hoy" no hay mascota que reaccione. La mascota sigue con `aria-hidden`, los adornos no reciben toques, nada parpadea más de 3 veces por segundo y todo es `transform` y `opacity` en CSS; con "reducir movimiento" solo cambia la pose. En la demo sin conexión reacciona igual, y el "Panel de la demo" tiene botones para ver cada emoción.

### La pregunta in-app

Tras una búsqueda, al volver a la Home o a donde se empezó, una tarjeta pregunta "¿Encontraste lo que buscabas?" con Sí, En parte y No, con Mochi a la vista o sin él; tras un Sí o un En parte, la misma tarjeta sigue con "¿Fue fácil encontrarlo?" (Sí o No). Con Mochi a la vista, "¿Confías en las sugerencias de Mochi?" (1 a 5) sale después de un "¿Por qué?": sola, cuando se va la oferta cuyo "¿Por qué?" se abrió, o a continuación de la primera si ya se había abierto uno en la sesión; una por día. La primera aparece a lo más una vez por sesión y por día, nunca en el checkout ni en el seguimiento; espera a que Mochi termine de hablar y se puede cerrar sin responder (eventos `survey_shown`, `survey_answer` y `survey_dismissed`; [diseño](../docs/diseno-ia.md#la-pregunta-de-la-h3)).

<img src="docs/screenshots/23-pregunta-in-app.jpg" width="240" alt="Home con la tarjeta &quot;¿Encontraste lo que buscabas?&quot; y los chips Sí, En parte y No">

*Después de buscar "pizza" en el buscador con Mochi y volver a la Home.*

### La guía (`/tutorial`)

Para quien llega por el QR de la presentación: `dlab-mvp.com/tutorial` abre la app con una bienvenida de Mochi en tres tarjetas (qué es el prototipo, los tres pasos y el aviso de privacidad, que "Empezar la guía" da por leído; "Saltar la guía" sale de toda la guía) y deja la dirección en `/#/home`, así una recarga no la repite. Después, tres pasos que la persona hace sola en la app de verdad, en cualquier orden: buscar con Mochi, armar el kit del plan del día y llegar al seguimiento de un pedido. Cada tarjeta dice qué tocar y con el nombre de los botones de la app ("Ir a pagar", "Hacer pedido"); la del primer paso va bajo el buscador de la Home, que queda a la vista mientras pide tocarlo. "Lo hago yo" la pliega, y un atajo lo hace por quien no lo encuentra ("Probar "algo para el bajón"" abre el buscador y busca). Cada paso se cumple con lo que la app ya hace (una búsqueda terminada, el kit, el seguimiento) y se celebra al volver; la tarjeta del paso se pliega en una pestañita roja arriba ("Guía · 1/3") y se puede saltar un paso o salir. Al final, ideas para buscar y el enlace al panel (`/panel/tutorial`); si la persona saltó algún paso, el final no la felicita ("Cuando quieras, pídele algo a Mochi").

- La guía vive en la pestaña (sessionStorage, `rappi-proto-guia`): "Borrar mis datos" también la borra. Cuenta → Configuración → "Ver la guía de la app" la vuelve a empezar.
- Es de Mochi: solo en "Prototipo final" y nunca en el grupo de control. Entrar por `/tutorial` deja guardado el prototipo final (un "Modo demo" que quedó en "Rappi hoy" escondía la guía para siempre en ese teléfono). Si Mochi estaba oculto en ese navegador, la bienvenida lo muestra y lo registra (`agent_visibility` con origen `guia`); ocultarlo después termina la guía.
- El primer paso se cumple con una búsqueda terminada o cuando Mochi contestó lo que se le pidió por escrito (no si la API falló, 429 o 503; sí después de "Reintentar"). Mientras el buscador está abierto, el paso cumplido lo dice un aviso de unos 4 s (los avisos de más de 40 letras duran eso y usan varias líneas). La búsqueda que propone la guía queda como un `search` con `payload.fuente = 'guia'` y no abre "¿Encontraste lo que buscabas?".
- En la demo sin conexión se abre con `#/tutorial` al final de la dirección del archivo. En el teléfono, el botón "Panel de la demo" (abajo a la izquierda) se esconde mientras una tarjeta de la guía está abierta.
- Un teléfono en horizontal (alto de hasta 500 px y pantalla táctil) usa la vista de pantalla completa, como en vertical, entre los bordes seguros (el notch); ahí la bienvenida y el final van sin la mascota grande, los avisos salen abajo y "Panel de la demo" va arriba a la derecha (escondido con el buscador de Mochi abierto). La presentación (`presentacion/build.mjs`) solo achica el teléfono fuera de esa condición.
- Mientras la tarjeta del primer paso señala el buscador, arrastrar lo que queda a la vista no desplaza la Home (el buscador se iría y el velo se quedaría).

### Compra completa

| Checkout | Seguimiento | Entregado |
|:---:|:---:|:---:|
| <img src="docs/screenshots/25-checkout.jpg" width="240" alt="Checkout"> | <img src="docs/screenshots/26-seguimiento.jpg" width="240" alt="Seguimiento"> | <img src="docs/screenshots/27-entregado.jpg" width="240" alt="Pedido entregado"> |
| Un pedido por tienda: envío o retiro (los dos se programan), tipo de entrega, propina, mínimo de compra, Pro, créditos y cupón (los supuestos, rotulados "de ejemplo"), y "Deshacer pedido" unos segundos. El medio de pago es un texto de ejemplo. | Simulado: los pasos de cada vertical avanzan solos y Mochi recorre la ruta en el mapa, con el código de entrega y, si el pedido no es de Turbo, el OnTop ("suma esto antes de las…", de ejemplo). Antes de "En camino", "Cancelar pedido". | Calificación (con 3 estrellas o menos, sus motivos), propina después, "Pídelo de nuevo", "Ayuda con este pedido" y la siguiente sugerencia cruzada. |

También:

- **Hoja de producto:** al tocar un producto se abre una hoja con la cantidad, notas para la tienda y el total, y desde ahí se puede ir a la tienda.
- **Mis pedidos** (en Cuenta): muestra un pedido por tienda (los de una misma compra se recorren con "Pedido 1 · Tienda"), cada uno con su paso, "Por calificar", "Pídelo de nuevo" y "Ayuda con este pedido", y abre su seguimiento. Fuera del seguimiento, la barra "Pedido en curso" lo sigue. El carro (líneas y notas), los favoritos, la dirección y el programa de lealtad se guardan en este navegador y sobreviven a una recarga (los pedidos y los eventos del carro además van a la API: ver Privacidad).
- **Turbo** con los pasillos de su tienda con más productos vigentes (pestañas arriba y en Categorías), con sus productos y "Ver más", que se agregan al carro, además de las pestañas Favoritos y Ofertas.
- **Menús reales** de los restaurantes, con pestañas por sección: salen de la API (`/catalog`), el catálogo que descarga el scraper. La portada es la foto de un plato popular: la base no guarda los logos de los restaurantes.
- **Lealtad**, con tres programas de ejemplo (ficticios) para vincular uno.
- **Si algo falla:** una pantalla con error muestra "Algo salió mal" y "Volver al inicio" sin cerrar la app, y una imagen que no carga muestra un respaldo neutro.

<img src="docs/screenshots/28-loyalty-vinculado.jpg" width="240" alt="Lealtad con un programa de ejemplo vinculado">

*Lealtad con un programa de ejemplo vinculado (con el MVP corriendo).*

## Pantallas replicadas de Rappi

Calcadas de las capturas del iPhone, en modo "Rappi hoy" (sin agregados de la propuesta). El diseño es de las capturas, con los textos en español como la app de Rappi Chile y sin promociones de terceros; las tiendas, los productos y los precios son del catálogo real (ver "De dónde salen las pantallas").

| Restaurantes | Turbo | Ofertas | Favoritos |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/10-restaurants.jpg" width="190" alt="Restaurantes"> | <img src="docs/screenshots/11-turbo.jpg" width="190" alt="Turbo"> | <img src="docs/screenshots/12-deals.jpg" width="190" alt="Ofertas"> | <img src="docs/screenshots/13-favorites.jpg" width="190" alt="Favoritos"> |

| Cuenta | Súper | Licores | RappiTravel |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/14-account.jpg" width="190" alt="Cuenta"> | <img src="docs/screenshots/15-grocery.jpg" width="190" alt="Súper"> | <img src="docs/screenshots/16-liquor.jpg" width="190" alt="Licores"> | <img src="docs/screenshots/17-rappitravel.jpg" width="190" alt="RappiTravel"> |

Además: Farmacia, Rappi Mall, Express, Chocolates, Lealtad, buscador, página de tienda y carrito.

## De dónde salen las pantallas

Las pantallas de catálogo leen la API (`/catalog`, `src/api/catalog.js`) y la app solo pone el diseño:

| Pantalla | Qué viene de la API |
|---|---|
| Verticales (Súper, Farmacia, Rappi Mall, Licores, Express, Chocolates) | Las tiendas (una tarjeta por formato) y "Bajaron de precio" |
| Tienda | Sus pasillos, de a una página de productos (24, con "Ver más") y el precio vigente de cada uno; sus promos publicadas (con la barra "Agrega $X" si la promo dice su mínimo), si estaba cerrada en la descarga y, en la propuesta, "Para ti" |
| Restaurantes | Los chips "Destacados", "35 min", "+ 4,5" y "Con promociones" y "Ordenar" (Recomendado, Tiempo, Envío, Calificación) filtran y ordenan en `/catalog/restaurants`; los cerrados según su horario publicado van al final |
| Ficha de producto | "Disponible en N tiendas" con precio, tiempo y envío, "Mejor precio" y "Más rápido", "Pocas unidades" y, agotado, productos similares de esa tienda |
| Buscador | Las búsquedas recientes y "Lo más buscado" (`/profile/{id}/busquedas`), tiendas y restaurantes además de productos, "Ver todos" y, sin resultados, "Lo que sea" (RappiFavor con lo escrito, si las guardias lo permiten) |
| Restaurante | Su menú con precios; la portada es la foto de un plato popular |
| Turbo | Los pasillos de la tienda Turbo con más productos vigentes y sus productos |
| Ofertas | "Bajaron de precio" por vertical (se excluyen las bajas de más de 60 %: en la base real eran graneles, precio por kilo contra precio por unidad) y "Mejor evaluados" |
| Favoritos e Inicio | "Los mejores" y las listas de la Home (restaurantes rápidos, "Cerca de ti", "Mejor evaluados") |

- **Un producto muestra el precio y la tienda de su oferta vigente más barata entre las tiendas que se pueden abrir**, para que el precio y la tienda nunca se contradigan. Si ninguna de las tiendas que se pueden abrir lo vende, no ofrece "Ver tienda".
- **Horario, stock y promos son los del día de la descarga:** abierto o cerrado sale del horario que publicó el restaurante (comparado con la hora de Santiago) o de cómo estaba la tienda al bajarla, y la app lo dice ("no el estado en vivo"). "Destacados" (nota 4,5 o más con al menos 100 opiniones) y "Pocas unidades" (hasta 5) son reglas de la demo, rotuladas. Si la tienda está cerrada, solo permite programar el pedido (en Envío o Retiro): queda elegida la primera franja, de hoy o de mañana (las del horario publicado; en una tienda sin horario, una ventana de ejemplo de 10:00 a 22:00). Las condiciones de compra (y con ellas el abierto o cerrado) se vuelven a pedir pasados cinco minutos o al cambiar el día. En la demo sin conexión todo está abierto, a cualquier hora: se presenta también de noche (`src/api/offline/catalog.js: alwaysOpen`).
- **Sin "Envío más barato":** el costo de envío es $0 en el 91 % de la base, casi seguro "sin dato", así que la Home y Ofertas muestran "Mejor evaluados" y un envío de $0 no se presenta como gratis.
- **Si la API falla** en una pantalla, esa pantalla muestra "Sin conexión" con "Reintentar" y el resto de la app sigue funcionando. En la Home y en Favoritos no hay aviso: sus listas del catálogo son un extra, y una que no llega no se muestra ni se vuelve a pedir sola (recargar la pide de nuevo); una tienda que no está en la base muestra "Esta tienda no está en el catálogo".
- **Nada local:** el buscador (`/search`), las preguntas a Mochi (`/agent/ask`), sus kits y comentarios (`/agent/plans`, `/agent/offer`), "Para ti" y "Descubre" (`/recommendations`) y lo aprendido (`/profile`) salen de la API: nada se responde en el navegador. Mochi no propone por su cuenta alcohol, farmacia, bebé ni salud: solo el kit de una ocasión elegida puede traer alcohol, con +18.

## Qué es real y qué es simulado

- **Real:** las tiendas, productos, precios, menús y ofertas que muestran las pantallas (vienen de la API, que lee la base que descarga el scraper), el carrito, los pedidos y el historial del navegador.
  - **De la API** vienen también la búsqueda y los productos y precios que muestra Mochi.
- **De las capturas:** el diseño (títulos, filas de categorías, íconos). Los banners y promociones son genéricos o de ejemplo, y los programas de lealtad, ficticios. No son catálogo: no apuntan a ninguna tienda ni producto.
- **Simulado:** el pago y el seguimiento (el pedido "llega" a los 20 s), el agotado en vivo del Súper (rotulado "Demostración"; los sustitutos sí son del catálogo), el atraso (solo desde el "Panel de la demo") y la ayuda, que no mueve dinero ni se guarda en la base.
- **Privacidad:** el id de usuario es seudónimo (`proto-…`, guardado en este navegador). La API lo entrega firmado (`POST /session`). **Al servidor** (con ese id y su token) van las búsquedas y lo que le preguntas a Mochi (el texto que escribes), los eventos de uso (carro con su `cart_id`, sugerencias vistas y aceptadas: `POST /events`), y los pedidos (`POST /orders`: líneas, tienda y vertical, sin la dirección). **Solo en este navegador** quedan las líneas del carro y sus notas, los favoritos, la dirección elegida, el programa de lealtad, y una copia de cada pedido (con la dirección) para su seguimiento. La primera visita muestra un aviso de qué se guarda; **Cuenta → Borrar mis datos** (y **Olvidar** en el buscador con Mochi, que aparece siempre y pide la misma confirmación) borra en la API el perfil, los eventos y los pedidos, vacía las claves `rappi-proto-*` del navegador, genera un id nuevo y recarga la app en la Home. En modo "Rappi hoy" no se aprende.
- **Supuestos:** textos cortados en el borde de las capturas, marcados como "supuesto" en los archivos `data.js`. La nota de un producto no se muestra; el envío y la compra mínima salen del catálogo o son supuestos rotulados "de ejemplo" (`src/screens/checkout/pricing.js`), y un $0 en el catálogo es un dato que falta, no "envío gratis".
- **Créditos y cupones de ejemplo:** un saldo en el navegador (`src/state/credits.js`; "Olvidar" lo borra). Empieza con los $1.900 del banner de la Home, que vencen con su cuenta regresiva (la misma en los dos modos); el checkout los gasta, y la ayuda con reembolso en créditos, la garantía de Turbo y la cancelación de un pedido (lo que había usado) suman. Cada cupón se usa una vez y vuelve si se cancela su pedido. El banner muestra el saldo y desaparece en cero.
- **Montos de un pedido:** "Mis pedidos", Cuenta y "Pídelo de nuevo" muestran el mismo total del seguimiento: con el ajuste de un sustituto o un reembolso del Súper y, si se canceló, solo el costo de cancelación. La ayuda reembolsa lo que llegó (el sustituto, no el agotado).

## Limitaciones conocidas

- **Condiciones de la tienda en el checkout:** el envío, la compra mínima y la tarifa (`/catalog/terms`) se piden al abrir el checkout; mientras llegan, o si fallan, valen los supuestos de ejemplo, y no se vuelven a revisar al cerrarse "Deshacer pedido". Con una red lenta, un pedido puede salir con el mínimo de ejemplo.
- **Franjas de "Programar":** se arman con la hora y el huso del teléfono, desde que se abrió el checkout: en un teléfono con otro huso que el de Chile salen corridas, y con el checkout abierto mucho rato puede ofrecer una que ya pasó.
- **Respuesta de `POST /orders`:** un pedido que no llega se reenvía con su `client_order_id`, pero el checkout no lee la respuesta: uno que la API rechaza (400, 409) o guarda sin alguna línea (`lineas_omitidas`) igual queda confirmado en "Mis pedidos" del teléfono.
- **Demo sin conexión:** la API simulada no revisa un pedido como la real (no resuelve la tienda de un plato sin `store_id` ni revisa el precio o la disponibilidad de cada línea), y "Pedir por mí" solo mira la vertical del pedido y el nombre del plato: la muestra no dice si una tienda es también Farmacia o Licores, ni las otras secciones o la descripción de un plato.

## Estructura

```text
src/
├── api/            Cliente de la API de rappi-ia (catálogo, agente, "Para ti", pedidos, eventos), con tiempo límite y errores tipados; fixtures/ guarda las respuestas de ejemplo que escribe el backend (`make contract` en rappi-ia)
├── agent/          El nombre visible del agente (`name.js`: `AGENT_NAME`, hoy "Mochi")
├── assistant/      El texto con que se le pregunta a Mochi por un producto (`¿Con qué acompaño…?`)
├── assets/         Recortes de las capturas
├── components/     Piezas compartidas; assistant/ tiene la mascota, la barra de la Home, el buscador con Mochi y Descubre
├── data/           Accesos y verticales de la Home
├── hooks/          Navegación con historial, scroll
├── screens/        Una carpeta por pantalla (home, deals, vertical, checkout, tracking…)
├── state/          Carrito, perfil, pedidos, hoja de producto, modo demo, dirección… (varios persisten en localStorage)
├── styles/         Tokens de diseño y estilos globales
├── test/           Ayudas de los tests: la API falsa (`api.js`: `stubApi` y `fixture`) y la muestra mínima de la demo sin conexión (`offlineMeta.js`)
└── utils/          Utilidades sueltas (`today`: la fecha local; `typed`: cortar un texto sin partir un emoji)
docs/screenshots/   Capturas de este README
public/             Íconos para instalar la app (los genera scripts/make-icons.mjs; el manifiesto sale de vite.config.js)
scripts/            Íconos, capturas y el recorrido de `make mvp-check` (Home, compra, kit de Mochi, pedirle algo a Mochi, refinar con chips, Home dinámica, combinación, panel y API caída: 9 revisiones)
```
