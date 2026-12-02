# Guía de traspaso

Esta guía está pensada para ingenieros de Rappi que heredan el repositorio. En unos 15 minutos explica qué hay construido, cómo levantarlo el primer día, dónde vive cada mecanismo, qué invariantes no se pueden romper y qué habría que cambiar para conectar el prototipo a los sistemas internos de Rappi.

## 1. En cinco minutos

`rappi-dlab` fue desarrollado junto con Rappi Chile, en el programa dLab; es un prototipo con una demo cerrada, no un producto oficial de Rappi ni un sistema en producción.

El proyecto reúne cuatro piezas que trabajan juntas sobre Postgres 17 + pgvector:

1. **Scraper del catálogo público** (`rappi-scraper/`): descarga páginas públicas de rappi.cl (tiendas, productos, menús y precios con historial) y arma `search_documents` particionado por vertical.
2. **Capa de IA, motor multivertical y API** (`rappi-ia/`): asigna conceptos y embeddings locales (`intfloat/multilingual-e5-base`), construye la capa de datos y el motor multivertical en el esquema `capa`, expone búsqueda híbrida, ofertas con guardias, el asistente **Mochi** (sin chat) y las métricas de `/analytics`.
3. **App navegable** (`prototipo-app/`): maqueta en React 19 + Vite 8 con Home dinámica, buscador con Mochi, ofertas con "¿Por qué?", checkout por tienda, seguimiento simulado, "Pedir por mí" y guía por QR (`/tutorial`).
4. **Panel de negocio** (`dashboard-empresa/`): cuatro vistas en React 19 para gerencia y RappiAds, más la herramienta "Juzgar la búsqueda" y su guía (`/panel/tutorial`).

Estado verificado sobre `main` (commit `311fad0`, 02-12-2026): migraciones hasta la `063`, `make mvp-check` en 9 de 9 y tests en verde (`rappi-ia` 3.903 y 1 omitido, `rappi-scraper` 343, `prototipo-app` 1.405 y `dashboard-empresa` 310). La demo en línea corre en [dlab-mvp.com](https://dlab-mvp.com) y [dlab-mvp.com/panel/](https://dlab-mvp.com/panel/) con puerta de usuario y clave (el equipo las entrega aparte).

| Categoría | Qué incluye | Notas |
|---|---|---|
| **Real** | Catálogo, precios y menús de rappi.cl; conceptos, embeddings, capa de datos, búsqueda híbrida, respuestas y ofertas de Mochi; envío y compra mínima cuando la descarga los trae | En tiendas es una muestra pública parcial; las imágenes y marcas pertenecen a Rappi y a sus comercios |
| **Simulado** | Personas, eventos y pedidos de la población `synthetic` (`events/synth.py`, 3.000 usuarios × 26 semanas, semilla 7); pago y seguimiento (llega en 20 s); agotado en vivo, atraso y ayuda | Las métricas simuladas muestran la mecánica, nunca son evidencia |
| **Supuestos rotulados "de ejemplo"** | Envío/mínimo faltantes, Rappi Pro, créditos, cupones, tipos de entrega, costo de cancelar, garantía de Turbo, plazos de ayuda (`screens/checkout/pricing.js`, `screens/tracking/`), plazo de OnTop (15 min), pausa de 30 días por calificación ≤ 3 estrellas, agrupación gruesa y rendimiento decreciente en `combos.toml` | Ninguno es tarifa ni política oficial de Rappi |
| **Uso del MVP (`prototype`)** | Sesiones, búsquedas, eventos y pedidos de las pocas personas que probaron la demo, bajo un id seudónimo (`proto-…`) | El panel lo rotula "uso del MVP, pocas personas: no es evidencia"; nunca se mezcla con `synthetic` |
| **Compartido por Rappi** | Tabla de combinaciones de verticales y retención M+1 en Chile (cohortes de enero a junio de 2026), en `rappi-ia/src/rappi_ia/motor/combos.toml` | Es una correlación, no un efecto causal |

## 2. Tu primer día

Sigue este orden, desde la verificación más barata (sin cargar la base real) hasta el MVP completo. Requisitos: Python 3.13, Node 22.22+ o 24.15+ y Postgres 17 con pgvector. Detalle completo en [instalacion.md](instalacion.md).

### Paso 1: instalar dependencias y levantar Postgres

Desde la raíz del repositorio:

```bash
make install                                    # .venv de rappi-scraper y rappi-ia (con el lock), app y panel
cd rappi-scraper && make db && cd ..            # Postgres 17 + pgvector con Homebrew (en Linux o sin Homebrew: `make db-docker`)
cd rappi-ia && make install-ml db-test && cd .. # modelo local e5 (~1 GB) y base de pruebas rappi_ia_test
```

Si usaste `make db-docker`, configura `DATABASE_URL` y `DATABASE_URL_TEST` en `rappi-scraper/.env` y `rappi-ia/.env` apuntando a `localhost:5432` ([instalacion.md §3](instalacion.md#3-base-de-datos)).

### Paso 2: probar el flujo completo sin la base real

```bash
make mvp-check
```

Siembra un catálogo inventado en `rappi_ia_test`, levanta una API liviana en `:8010`, la app en `:5184` y el panel en `:5185`, y corre 9 revisiones de punta a punta con Chrome (Home, compra, kit, preguntas a Mochi, refinamiento por chips, Home dinámica, combinación, panel y API caída). No toca la base `rappi`.

### Paso 3: cargar el respaldo de entrega y correr `make mvp`

Para correr contra el catálogo real hace falta la base `rappi`. El equipo entrega el **respaldo de entrega** (`make dump-entrega`, carpeta `entrega_<fecha>/` con `catalogo.dump`, `poblacion-simulada.sql` y `LEEME.txt`) por un canal acordado, nunca por git: trae catálogo, capa de IA, motor y población `synthetic`, sin ninguna persona `prototype`.

Restáuralo en tres pasos desde la carpeta del respaldo:

```bash
dropdb --if-exists rappi && createdb rappi
pg_restore --no-owner --no-privileges --section=pre-data --section=data --dbname=rappi catalogo.dump
psql --dbname=rappi --file=poblacion-simulada.sql
pg_restore --no-owner --no-privileges --section=post-data --dbname=rappi catalogo.dump
vacuumdb --analyze-only --dbname=rappi
```

Luego levanta el MVP desde la raíz:

```bash
make mvp          # API :8000, app :5174 y panel :5175 (LAN=1 los abre a la red local)
```

| Servicio | Puerto local (`make mvp`) | Puerto en `make mvp-check` | Notas |
|---|---:|---:|---|
| Postgres 17 + pgvector | `5432` | `5432` | `rappi`, `rappi_test`, `rappi_ia_test` |
| API FastAPI (`rappi-ia`) | `8000` | `8010` | En local expone `/docs`; en producción viene apagado |
| App (`prototipo-app`) | `5174` | `5184` | No abre sin la API |
| Panel (`dashboard-empresa`) | `5175` | `5185` | También sirve `presentacion.html` en dev |

### Paso 4: tests, lint y verificaciones antes de un PR

```bash
make test                                      # corre los 4 subproyectos (rappi_test y rappi_ia_test)
make lint                                      # ruff, eslint y prettier en los 4 subproyectos
python3 scripts/check-doc-links.py             # enlaces relativos, anclas y tablas de los .md
```

Dos verificaciones adicionales que conviene conocer desde el inicio ([CONTRIBUTING.md](../CONTRIBUTING.md)):

- Si cambias una respuesta de la API: `cd rappi-ia && make contract` regenera las fixtures de `prototipo-app/src/api/fixtures/` y `dashboard-empresa/src/fixtures/` (el CI falla si quedan desactualizadas).
- Si cambias `rappi-ia/src/rappi_ia/retrieval/` o `agent/`: `cd rappi-ia && DATABASE_URL=postgresql:///rappi_staging make eval-check` valida que no haya regresiones sobre el catálogo real (el CI no tiene el catálogo).

### Qué leer después

1. [arquitectura.md](arquitectura.md): los flujos internos en diagramas (10 minutos).
2. [../CLAUDE.md](../CLAUDE.md): convenciones e invariantes del repositorio.
3. El código, en este orden: [`rappi-ia/src/rappi_ia/motor/`](../rappi-ia/src/rappi_ia/motor/) (con [`combos.toml`](../rappi-ia/src/rappi_ia/motor/combos.toml)), [`rappi-ia/src/rappi_ia/offers/`](../rappi-ia/src/rappi_ia/offers/), [`rappi-ia/src/rappi_ia/retrieval/`](../rappi-ia/src/rappi_ia/retrieval/), [`prototipo-app/src/components/assistant/`](../prototipo-app/src/components/assistant/) y [`dashboard-empresa/src/`](../dashboard-empresa/src/).
4. Para profundizar: [diseno-ia.md](diseno-ia.md), [capa-de-datos.md](capa-de-datos.md) y [decisiones.md](decisiones.md).

## 3. Mapa del repositorio

| Carpeta | Qué es | Lenguaje / stack | Comando principal | README / guía |
|---|---|---|---|---|
| `rappi-scraper/` | Descarga del catálogo público de rappi.cl hacia Postgres y migraciones de toda la base (`001` a `063`) | Python 3.13, Postgres 17 + pgvector | `rappi refresh`, `make test`, `make migrate` | [rappi-scraper/README.md](../rappi-scraper/README.md) |
| `rappi-ia/` | Conceptos, embeddings, búsqueda híbrida, capa de datos, motor multivertical, ofertas, Mochi, analítica y API | Python 3.13, FastAPI, `multilingual-e5-base`, Claude opcional | `make serve`, `make post-refresh`, `make test` | [rappi-ia/README.md](../rappi-ia/README.md) |
| `prototipo-app/` | App navegable (Home dinámica, buscador con Mochi, checkout, seguimiento, guía `/tutorial` y demo offline) | JavaScript, React 19, Vite 8 | `npm run dev`, `npm test`, `npm run demo:html` | [prototipo-app/README.md](../prototipo-app/README.md) |
| `dashboard-empresa/` | Panel de negocio en 4 vistas, "Juzgar la búsqueda", guía `/panel/tutorial` y presentación HTML | JavaScript, React 19, Vite 8 | `npm run dev`, `npm test`, `npm run panel:html` | [dashboard-empresa/README.md](../dashboard-empresa/README.md) |
| `presentacion/` | Empaquetado sin conexión que junta app, panel y recorrido automático en un solo HTML (escritorio y móvil) | Node.js, HTML/JS | `make presentacion` (desde la raíz) | [presentacion/README.md](../presentacion/README.md) |
| `deploy/` | Despliegue en servidor con Docker Compose, Caddy, roles SQL, respaldos y timers systemd | Docker, Caddy, Bash, SQL | `docker compose -f deploy/docker-compose.yml up -d` | [docs/despliegue.md](despliegue.md) |
| `deploy/macos/` | Despliegue alternativo desde un Mac con launchd y Cloudflare Tunnel (queda de reserva) | Bash, Caddy, launchd | `deploy/macos/instalar.sh`, `actualizar.sh` | [deploy/macos/README.md](../deploy/macos/README.md) |
| `infra/oci/` | Provisión de máquina ARM en Oracle Cloud Always Free (Terraform; aún sin probar contra máquina real) | Terraform, cloud-init | `terraform apply` | [infra/oci/README.md](../infra/oci/README.md) |
| `docs/` | Documentación de contexto, diseño, decisiones, operación, piloto, diagramas y reportes de resultados | Markdown, SQL, Archify | `python3 scripts/check-doc-links.py` | [docs/README.md](README.md) |
| `scripts/` y `Makefile` | Orquestación desde la raíz (`make mvp`, `make mvp-check`, revisión de `dist/` y de enlaces en docs) | Make, Bash, Python | `make help` | [CONTRIBUTING.md](../CONTRIBUTING.md) |

## 4. Los mecanismos y dónde viven

Para ver cada flujo en diagramas de secuencia o de bloques, revisa [arquitectura.md](arquitectura.md).

| Mecanismo | Qué hace | Código | Detalle | Cómo se mide o prueba |
|---|---|---|---|---|
| **Descarga del catálogo** | Lee páginas públicas de rappi.cl (en Astro desde el 25-11-2026) respetando `robots.txt` y guarda historial de precios y menús | [`rappi-scraper/src/rappi_scraper/scraping/`](../rappi-scraper/src/rappi_scraper/scraping/), [`pipeline/`](../rappi-scraper/src/rappi_scraper/pipeline/) | [rappi-scraper/README.md](../rappi-scraper/README.md) | `make test` en `rappi-scraper/` (fixtures reales) y `rappi report` |
| **Conceptos y embeddings** | Asigna uno de los 136 conceptos por producto/plato (categoría, reglas, kNN) y calcula embeddings e5 con caché por `content_hash` e índices HNSW por vertical | [`rappi-ia/src/rappi_ia/concepts/`](../rappi-ia/src/rappi_ia/concepts/), [`embeddings/`](../rappi-ia/src/rappi_ia/embeddings/) | [diseno-ia.md §1 y §3](diseno-ia.md#1-cómo-funciona-el-rag) | `rappi-ia concepts --solo-reporte`, `rappi-ia layer-precision` |
| **Capa de datos** | Calcula medidas, marcas, canónicos, atributos, grafo de conocimiento, segmentos y motor, y los expone en vistas estables del esquema `capa` | [`rappi-ia/src/rappi_ia/layers/`](../rappi-ia/src/rappi_ia/layers/) | [capa-de-datos.md](capa-de-datos.md) | `make layers`, `make layer-report`, `rappi-ia layer-precision` |
| **Búsqueda híbrida y tipeo** | Combina léxico sin tildes ni ñ + vectorial por vertical (RRF k=60 + refuerzo por concepto), regla de "sin resultado" y corrección con `search_vocabulary` | [`rappi-ia/src/rappi_ia/retrieval/`](../rappi-ia/src/rappi_ia/retrieval/), [`agent/grouped_search.py`](../rappi-ia/src/rappi_ia/agent/grouped_search.py) | [diseno-ia.md §1](diseno-ia.md#1-cómo-funciona-el-rag) | `make eval`, `rappi-ia eval-typos`, `rappi-ia eval-graded`, `make eval-check` |
| **Lo pedido y su para qué** | En "X para Y" o "X con Y" separa lo pedido (X) de su contexto (Y) según `complements.toml`, evitando productos +18 cuando el alcohol es solo el contexto | [`rappi-ia/src/rappi_ia/concepts/need.py`](../rappi-ia/src/rappi_ia/concepts/need.py), [`agent/tools.py`](../rappi-ia/src/rappi_ia/agent/tools.py) | [diseno-ia.md §1](diseno-ia.md#1-cómo-funciona-el-rag) | `rappi-ia eval-necesidades` (`eval/necesidades.json`) |
| **Mochi sin chat** | Única entrada de texto en el buscador; entiende con reglas (`understand.py`), responde tarjetas con chips de seguimiento (`previous`) y redacta con plantillas o Claude | [`rappi-ia/src/rappi_ia/agent/`](../rappi-ia/src/rappi_ia/agent/), [`prototipo-app/src/components/assistant/`](../prototipo-app/src/components/assistant/) | [diseno-ia.md §4](diseno-ia.md#4-comportamiento-del-agente-mochi) | `rappi-ia eval-mochi`, `make eval-check`, `make probar-agente` |
| **Ofertas con razón y guardias** | Genera ofertas en 11 momentos (`POST /agent/offer`) con `reason` y `basis`, filtrando alcohol, +18, Farmacia, bebé, salud y sensibles (salvo alcohol en kits elegidos) | [`rappi-ia/src/rappi_ia/offers/`](../rappi-ia/src/rappi_ia/offers/), [`api/agent.py`](../rappi-ia/src/rappi_ia/api/agent.py) | [diseno-ia.md §4](diseno-ia.md#4-comportamiento-del-agente-mochi) | Tests de `offers/guards.py`, `scripts/qa_motor.py` y `/analytics/guardias` |
| **Juez de lo escrito** | Detiene en `/search` y `/agent/ask` consultas de autolesión (`crisis`, muestra *4141) y contenido prohibido o inyección (`bloqueado`); reglas siempre, Claude Haiku 5.5 opcional | [`rappi-ia/src/rappi_ia/safety.py`](../rappi-ia/src/rappi_ia/safety.py) | [decisiones.md](decisiones.md) | Tests unitarios y de integración en `rappi-ia/` (reglas y cliente falso) |
| **Motor multivertical y Home dinámica** | Calcula afinidad, transiciones, combinaciones, compra cruzada, tendencias y recompra; ordena los 6 accesos chicos de la Home (`GET /profile/{id}/verticales`) y la escalera fina | [`rappi-ia/src/rappi_ia/motor/`](../rappi-ia/src/rappi_ia/motor/) | [capa-de-datos.md](capa-de-datos.md#motor-multivertical), [diseno-ia.md §4b](diseno-ia.md#4b-motor-multivertical-y-home-dinámica) | `make motor` (evaluación temporal en `motor-{fuente}.md`) y `make mvp-check` |
| **Recompra y "volver"** | Detecta conceptos con ritmo (`replenishment`) y abandono de concepto o vertical (`winback.py`), con pausa de 7 días y de 30 días tras calificación ≤ 3 estrellas; fuera de la Home desde el 14-11-2026 | [`rappi-ia/src/rappi_ia/offers/winback.py`](../rappi-ia/src/rappi_ia/offers/winback.py), [`offers/engine.py`](../rappi-ia/src/rappi_ia/offers/engine.py) | [diseno-ia.md §4b](diseno-ia.md#4b-motor-multivertical-y-home-dinámica) | `make motor` (contra mediana de población) y `/analytics/volver` |
| **"Pedir por mí"** | Con permiso explícito, repite solo el último pedido en tiendas elegidas (nunca Farmacia ni Licores) bajo un tope, con ventana de deshacer y doble validación (`check_order`) | [`rappi-ia/src/rappi_ia/offers/autonomy.py`](../rappi-ia/src/rappi_ia/offers/autonomy.py), [`api/autonomy.py`](../rappi-ia/src/rappi_ia/api/autonomy.py), [`prototipo-app/src/api/autonomy.js`](../prototipo-app/src/api/autonomy.js) | [diseno-ia.md §4](diseno-ia.md#pedir-por-mí) | Tests de límites (409/400) y conteo `autopedidos` en `/analytics/offers` |
| **Preferencias de dieta y alergias** | Filtran comida por nombre en Mochi y `/search` de la propuesta; cocinas y tiendas favoritas solo ordenan; nunca entran a segmentos, motor ni `reason` | [`rappi-ia/src/rappi_ia/offers/preferences.py`](../rappi-ia/src/rappi_ia/offers/preferences.py), [`api/preferences.py`](../rappi-ia/src/rappi_ia/api/preferences.py) | [diseno-ia.md §4](diseno-ia.md#preferencias-resumen-y-estado-del-pedido) | Tests unitarios e integración de `preferences.py` y `api/preferences.py` |
| **Eventos, impresiones y experimentos** | Sobre de eventos idempotente (`client_event_id`, `surface`, `origin`, `position`, `request_id`), `list_view` en `app_event_items`, `ofertas_control` ("Mochi apagado") y puente `capa.v_eventos_amplitude` | [`rappi-ia/src/rappi_ia/events/`](../rappi-ia/src/rappi_ia/events/), [`prototipo-app/src/api/attribution.js`](../prototipo-app/src/api/attribution.js), [`impressions.js`](../prototipo-app/src/api/impressions.js) | [capa-de-datos.md](capa-de-datos.md#eventos-de-la-app-y-su-sobre), [plan-piloto.md](plan-piloto.md) | Tests de `events/`, `make contract`, `/analytics/experimentos` |
| **Pedidos y checkout** | Un pedido por tienda con `client_order_id`, precios y tienda resueltos en el servidor, cancelación y recálculo en segundo plano; supuestos rotulados en la app | [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`prototipo-app/src/api/orders.js`](../prototipo-app/src/api/orders.js), [`screens/checkout/`](../prototipo-app/src/screens/checkout/) | [diseno-ia.md §6](diseno-ia.md#6-modelo-de-datos-nuevo) | Tests de `POST /orders`, `order_cancelled` y `make mvp-check` |
| **Panel de negocio** | 4 vistas sobre `/analytics/*` (Resumen, Retención y venta cruzada, Mochi y búsquedas, Experimentos) más "Juzgar la búsqueda" (`search_judgments`) | [`dashboard-empresa/src/`](../dashboard-empresa/src/), [`rappi-ia/src/rappi_ia/analytics/`](../rappi-ia/src/rappi_ia/analytics/) | [dashboard-empresa/README.md](../dashboard-empresa/README.md), [diseno-ia.md §5](diseno-ia.md#5-panel-para-la-empresa-vale-la-pena) | `npm test` en `dashboard-empresa/`, `make contract` y `make mvp-check` |
| **Demos sin conexión** | App y panel autocontenidos en un solo HTML (API simulada con snapshot grabado y fotos embebidas) y presentación con recorrido automático | [`prototipo-app/src/api/offline/`](../prototipo-app/src/api/offline/), [`presentacion/`](../presentacion/) | [presentacion/README.md](../presentacion/README.md) | Tests de paridad en `prototipo-app/` y build en CI |
| **Despliegue** | Stack Docker Compose (`web`, `api`, `db`, `migrate`, `jobs`) con Caddy, puerta `basic_auth`, roles `rappi_api`/`rappi_owner` y respaldos restic; alternativa en Mac | [`deploy/`](../deploy/), [`deploy/macos/`](../deploy/macos/) | [despliegue.md](despliegue.md) | `deploy/smoke.sh` y tests de `deploy/` en `rappi-scraper/tests/unit/` y `rappi-ia/tests/unit/test_smoke_script.py` |

## 5. Las reglas que no se pueden romper

Estas invariantes salen de [CLAUDE.md](../CLAUDE.md) y evitan los errores más costosos al modificar el repositorio:

- **Un solo historial de migraciones, inmutable:** todas las migraciones viven en `rappi-scraper/src/rappi_scraper/storage/migrations/` (también las de `rappi-ia`). Nunca edites una ya aplicada porque se valida su checksum md5, y nunca migres `rappi` desde una rama sin fusionar (`rappi-ia check-migrations` lo bloquea; prueba sobre `rappi_staging`).
- **Bases de test aisladas:** los tests corren solo contra `rappi_test` y `rappi_ia_test`, nunca contra `rappi`. `make test`, `make contract` y `make mvp-check` comparten el candado `.git/rappi-ia-test-db.lock` para no pisarse; no lances `pytest` directo en paralelo con ellos.
- **Una única definición de precio vigente:** usa siempre `v_latest_offers` para productos, `latest_menu_prices` para platos y `store_last_snapshot` para la corrida de cada formato. No recalcules vigencia sobre `price_snapshots` ni ordenando `menu_price_snapshots`, o el tope de precio y el precio mostrado se desincronizan.
- **Guardias de ofertas obligatorias:** todo lo que Mochi propone por iniciativa propia pasa por `offers/guards.py` (nunca alcohol, +18, Farmacia, bebé, salud ni conceptos sensibles). La única excepción es el alcohol en el kit de una ocasión que la persona eligió, con aviso +18.
- **Poblaciones estrictamente separadas:** `synthetic` y `prototype` nunca se mezclan en una métrica ni en una corrida del motor, y lo simulado nunca se presenta como evidencia. Toda tabla nueva con `user_id`, `session_id` o `data_source` debe agregarse a `PERSON_TABLES` en `rappi_ia/delivery.py` (si falta, `dump-entrega` falla) y a `deploy/db/grants.sql` si la API la escribe. Además, los pedidos cancelados (`status = 'cancelado'`) no cuentan en métricas ni en aprendizaje.
- **Scraper responsable y en serie:** solo páginas públicas, una descarga a la vez (`scraper.lock` y candado Postgres `72002`), User-Agent propio y `robots.txt` revisado antes de cada página y redirección. Si `robots.txt` prohíbe una página necesaria, se detiene con código 7; si aparece una redirección a `/login`, se detiene con código 4 sin reiniciar la sesión ni cambiar de red.
- **Privacidad en eventos y borrado único:** el `payload` de `app_events` es JSON libre y no se purga ni se enmascara, así que nunca debe guardar texto escrito por la persona (solo `query` y `payload.corregida` pasan por enmascarado y purga a 90 días). Borrar una persona pasa siempre por `events/store.py: forget`, compartido entre `DELETE /profile/{id}` y `rappi-ia olvidar`.
- **Copias sin conexión sincronizadas:** `prototipo-app/src/api/offline/` replica la lista de módulos del backend documentada al inicio de `src/api/offline/index.js` y toma las guardias de `meta.guards` del snapshot. Si cambias esa lógica en Python, revisa la copia en JS.
- **Contrato API-app verificado:** cualquier cambio en las respuestas de la API exige correr `make contract` en `rappi-ia/` para actualizar las fixtures de la app y del panel; el CI falla si divergen.
- **Idioma y nombre de la mascota:** el código usa inglés y nombres neutros (`RappiAgent`, `/agent/ask`, `agent-*`), mientras que todo texto visible va en español. El nombre visible ("Mochi") vive solo en `config.AGENT_NAME` y `prototipo-app/src/agent/name.js`.

## 6. Qué habría que cambiar para conectarlo a Rappi

El prototipo fue diseñado para que las decisiones de producto (conceptos, búsqueda híbrida por vertical, motor multivertical, guardias, sobre de eventos y piloto) puedan pasar a la infraestructura de Rappi cambiando las fuentes y los bordes de integración sin rehacer la lógica central.

| Punto de integración | Hoy en el prototipo | En los sistemas de Rappi | Punto de cambio en el código |
|---|---|---|---|
| **Catálogo y precios** | Descarga pública semanal de rappi.cl (`rappi refresh`, muestra parcial en tiendas) hacia tablas núcleo y `search_documents` | Ingesta directa desde el catálogo interno de Rappi (tiendas, productos, menús, precios, stock y horarios en vivo) | [`rappi-scraper/src/rappi_scraper/storage/repository.py`](../rappi-scraper/src/rappi_scraper/storage/repository.py), [`storage/search.py`](../rappi-scraper/src/rappi_scraper/storage/search.py) y vistas `v_latest_offers` / `latest_menu_prices` |
| **Identidad y sesión** | Id seudónimo del navegador (`proto-…`) firmado con HMAC-SHA256 (`API_SECRET`, `POST /session`, `X-User-Token`), sin cuentas ni vencimiento | Autenticación y `user_id` de cuentas de Rappi (tokens con expiración y permisos propios) | [`rappi-ia/src/rappi_ia/api/identity.py`](../rappi-ia/src/rappi_ia/api/identity.py), `/session` en [`api/app.py`](../rappi-ia/src/rappi_ia/api/app.py) y [`prototipo-app/src/api/user.js`](../prototipo-app/src/api/user.js) |
| **Eventos e impresiones** | `POST /events` y `POST /events/beacon` guardan en `app_events` y `app_event_items` con el sobre de la migración 043; `capa.v_eventos_amplitude` traduce al plan de tracking de Rappi | Enviar directo al pipeline de Amplitude/telemetría de Rappi o mapear las consultas del motor y del piloto sobre sus tablas de eventos | [`prototipo-app/src/api/attribution.js`](../prototipo-app/src/api/attribution.js), [`impressions.js`](../prototipo-app/src/api/impressions.js), [`rappi-ia/src/rappi_ia/events/store.py`](../rappi-ia/src/rappi_ia/events/store.py) y vista `capa.v_eventos_amplitude` |
| **Pedidos y pagos** | Simulados: `POST /orders` registra el pedido por tienda con `client_order_id` y precios del catálogo; sin cobro real ni despacho | Checkout, medios de pago, promociones y sistema transaccional de órdenes de Rappi | `post_order` en [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`prototipo-app/src/api/orders.js`](../prototipo-app/src/api/orders.js) y [`prototipo-app/src/screens/checkout/`](../prototipo-app/src/screens/checkout/) |
| **Población del motor** | `MOTOR_POBLACION` por defecto en `synthetic` (simulada); con datos de Rappi se cambia la fuente, no el mecanismo | Pedidos confirmados y eventos reales de Rappi (recalibrando umbrales de `segments.toml` y eligiendo pesos y λ en validación real) | `MOTOR_POBLACION` en [`rappi-ia/src/rappi_ia/config.py`](../rappi-ia/src/rappi_ia/config.py), [`motor/data.py`](../rappi-ia/src/rappi_ia/motor/data.py), [`motor/build.py`](../rappi-ia/src/rappi_ia/motor/build.py) y [`layers/segments.py`](../rappi-ia/src/rappi_ia/layers/segments.py) |
| **Tabla de combinaciones** | Cohortes Chile ene–jun 2026 con agrupación gruesa (`rest`, `turbo`, `retail`) y supuestos propios `[rendimiento_decreciente]` y `[margen_tabla]` | Reemplazar por la tabla actualizada de Rappi por vertical real o dejar que `combo_stats` con datos reales (n ≥ 30) reemplace el supuesto automáticamente | [`rappi-ia/src/rappi_ia/motor/combos.toml`](../rappi-ia/src/rappi_ia/motor/combos.toml) y [`motor/combos.py`](../rappi-ia/src/rappi_ia/motor/combos.py) |
| **Supuestos "de ejemplo" de checkout y seguimiento** | Envío/mínimo faltantes, Rappi Pro, créditos, cupones, tipos de entrega, costo de cancelar, garantía de Turbo, atraso, agotado en vivo, ayuda y plazo de OnTop (15 min) | Servicios reales de pricing, membresía Pro, cupones, logística en vivo y soporte de Rappi | [`prototipo-app/src/screens/checkout/pricing.js`](../prototipo-app/src/screens/checkout/pricing.js), [`screens/tracking/`](../prototipo-app/src/screens/tracking/), [`rappi-ia/src/rappi_ia/catalog/terms.py`](../rappi-ia/src/rappi_ia/catalog/terms.py) y `ONTOP_WINDOW_MIN` en [`offers/engine.py`](../rappi-ia/src/rappi_ia/offers/engine.py) |
| **LLM opcional y juez de seguridad** | Plantillas por defecto; con `ANTHROPIC_API_KEY`, Claude solo redacta (`ClaudeComposer`, tope `LLM_DAILY_CALL_CAP`) y complementa las reglas en `safety.py` (`JUEZ_LLM=1`) | Decidir si se corre con plantillas o con el proveedor LLM aprobado por Rappi, bajo sus límites de latencia y costo | [`rappi-ia/src/rappi_ia/agent/compose.py`](../rappi-ia/src/rappi_ia/agent/compose.py) y [`rappi-ia/src/rappi_ia/safety.py`](../rappi-ia/src/rappi_ia/safety.py) |
| **Medición causal (piloto)** | `ofertas_control` apagado (`OFFERS_CONTROL_PCT=0`); dlab-mvp.com no tiene volumen para concluir | Piloto A/B dentro de la app de Rappi ("Mochi activo" vs "Mochi apagado") sobre usuarios de una sola vertical en M−1, midiendo H1, H2 y H3 según las consultas SQL de referencia | [`rappi-ia/src/rappi_ia/events/experiments.py`](../rappi-ia/src/rappi_ia/events/experiments.py), [`analytics/queries.py`](../rappi-ia/src/rappi_ia/analytics/queries.py), [plan-piloto.md](plan-piloto.md) y [especificacion-metricas-piloto.md](especificacion-metricas-piloto.md) |

> [!NOTE]
> **Sugerencias para pasar a tráfico real (no implementadas en el prototipo):**
> - **Estado fuera de memoria de proceso:** los contadores de rate limit, usuarios nuevos por IP, tope diario de Claude y caché de `/analytics` viven en la memoria de cada worker (`api/limits.py`, `agent/compose.py`, `api/analytics_cache.py`). Con múltiples réplicas conviene moverlos a un almacén compartido (por ejemplo Redis).
> - **Permisos de la capa `capa`:** hoy el aislamiento de segmentos sensibles en las vistas `capa.*` es una convención, no una frontera de permisos en Postgres ([capa-de-datos.md](capa-de-datos.md#privacidad)). Al conectar herramientas internas de BI conviene crear un rol de solo lectura limitado al esquema `capa`.
> - **Separar actualización de catálogo y datos de usuarios:** en el servidor actual restaurar un dump de catálogo reemplaza la base entera. En integración real el catálogo y los datos transaccionales deben vivir en flujos independientes.

## 7. Operación

- **Dónde corre la demo:** desde el 02-12-2026 la demo en línea ([dlab-mvp.com](https://dlab-mvp.com) y [dlab-mvp.com/panel/](https://dlab-mvp.com/panel/)) corre en un servidor con el stack de Docker Compose de [`deploy/`](../deploy/), detrás de Cloudflare Tunnel ([despliegue.md §3.11](despliegue.md#311-variante-detrás-de-cloudflare-tunnel)). El montaje anterior en un Mac ([deploy/macos/README.md](../deploy/macos/README.md)) queda de reserva.
- **Despliegue y actualizaciones:** el procedimiento completo (variables en `/etc/rappi/rappi.env`, construcción, roles `rappi_owner`/`rappi_api`, actualización y rollback) está en [despliegue.md](despliegue.md). En producción ni la API ni la tarea semanal migran: solo corre `rappi-ia deploy-migrate` (servicio `migrate`), que respalda antes de aplicar migraciones y reaplica `deploy/db/grants.sql`.
- **Respaldos y restauración:** `rappi-backup.timer` corre cada noche a las 04:15 (`deploy/scripts/backup-nightly.sh`), conserva 3 dumps en el volumen y rota en restic (7 diarios, 4 semanales). `migrate` guarda `pre-migracion_*.dump` (últimos 4). Una vez al mes se valida con `deploy/scripts/restore-check.sh`.
- **Purga:** `rappi-purge.timer` corre todos los días a las 04:00 (`rappi-ia purge`): borra texto de consultas e `app_event_items` con más de 90 días y personas `prototype` sin actividad en 180 días (`PROTOTYPE_USER_RETENTION_DAYS`).
- **Tarea semanal:** `rappi-refresh.timer` viene apagado en el servidor (riesgo de freno en IP de datacenter y límite de invitado de rappi.cl en Astro). Cuando se programa en un equipo local (`make schedule` en `rappi-scraper/`), corre los domingos a las 03:00 en un solo equipo.
- **Salud:** `/live` devuelve 200 si el proceso responde (sin tocar la base); `/health` revisa base, pool, documentos, migraciones al día y modelo cargado, y responde 503 con `motivos` si algo falta.
- **Antes de una presentación:** calentar la API (`cd rappi-ia && make warm`, o `deploy/macos/calentar.sh` en el Mac de reserva), revisar los límites por IP (`API_RATE_PER_MIN`, `API_RATE_WRITE_PER_MIN`, `API_NEW_USERS_PER_IP_DAY`) si el auditorio comparte red, pausar actualizaciones automáticas si corren y tener la presentación sin conexión (`make presentacion`) como respaldo. Detalle en [despliegue.md](despliegue.md) y [prueba-usuarios.md](prueba-usuarios.md).

## 8. Lo que falta y los riesgos conocidos

- **Sin juicio humano de la búsqueda:** todas las métricas de búsqueda son automáticas por concepto o con jueces LLM. La interfaz "Juzgar la búsqueda" ya existe en el panel (`search_judgments`, migración 063) y `rappi-ia eval-human --desde-base` la lee, pero todavía faltan los juicios humanos.
- **Motor entrenado sobre datos simulados:** con los simulados vigentes (14-11, semilla 7), `make motor` deja λ = 0 y la variante de compra cruzada "Para tu pedido de …" no aparece; además, la retención fina aprendida sobre `synthetic` es circular porque el simulador usa el mismo supuesto de supervivencia. El efecto de sumar verticales no está probado hasta correr el piloto con grupo de control.
- **Cobertura parcial del catálogo:** en tiendas la muestra pública ya era parcial (hasta 24 productos por sub-pasillo y una sucursal por formato) y bajó tras el paso de rappi.cl a Astro el 25-11-2026 (~10 pasillos, 5 sub-pasillos, 15 productos). Faltan Mascotas y las opciones obligatorias de platos (`has_toppings`); Turbo conserva precios del 27-09-2026.
- **Dependencia del frontend de rappi.cl y tope de invitado:** si rappi.cl cambia su estructura, hay que ajustar los parsers de `rappi-scraper`. Desde el 25-11-2026 una sesión de invitado llega a unas 10 páginas y redirige a `/login?…&logout=guest_limit` (código 4), por lo que hoy una descarga completa pública no se puede repetir sin evadir ese límite (lo que el proyecto no hace).
- **Demo cerrada y límites de arquitectura:** un solo servidor con 1 worker, sin cuentas ni pagos reales, tokens de sesión sin expiración y límites por IP/Claude en memoria por proceso. Además, en `rappi-ia`, cambiar `TEXT_EMBEDDING_REVISION` no invalida los vectores cacheados de `text_embeddings` porque se indexan por nombre de modelo, y en la app el checkout no revisa un 400/409 de `POST /orders` tras confirmar localmente ([rappi-ia/README.md](../rappi-ia/README.md#limitaciones-conocidas), [prototipo-app/README.md](../prototipo-app/README.md#limitaciones-conocidas)).

## 9. Glosario

- **vertical:** cada línea de negocio del catálogo (`supermercado`, `conveniencia`, `turbo`, `mall`, `farmacia`, `licores`, `chocolateria`, `restaurantes`); los índices de búsqueda están aislados por vertical.
- **concepto:** categoría propia y estable (136 en `taxonomy.toml`, 116 tipos de producto en 20 grupos) que sirve de puente entre productos, platos y verticales.
- **capa (esquema `capa`):** esquema de Postgres con vistas estables y comentadas en español para que el panel y otras herramientas lean datos enriquecidos sin acoplarse a tablas internas.
- **Mochi:** la mochila de Rappi con bigote, asistente visible de la app (antes llamado Bigotes); el código usa nombres neutros (`RappiAgent`, `/agent/ask`).
- **escalera:** secuencia de verticales ordenadas según cuánto suben la retención esperada desde la combinación actual de la persona (de partida Restaurantes → Turbo → Retail, luego vertical por vertical y al final RappiFavor y RappiTravel).
- **guardias:** reglas de `offers/guards.py` que impiden que Mochi proponga por iniciativa propia alcohol, +18, Farmacia, bebé, salud o conceptos sensibles.
- **sobre del evento:** conjunto de campos comunes de cada evento en `app_events` (`client_event_id`, `client_ts`, `seq`, `surface`, `origin`, `position`, `request_id`) alineados con el tracking de la app de Rappi.
- **τ:** umbral de similitud coseno (e5) por vertical (`eval/thresholds.json`, más `0,85` sin concepto ni ocasión) bajo el cual una búsqueda sin coincidencia léxica se declara "sin resultado".
- **λ:** peso aprendido en validación por `rappi-ia motor` que combina la popularidad con las reglas de compra cruzada (`popularidad × (1 + λ·max(0, lift − 1))`); en 0 equivale a solo lo más pedido.
- **"Propuesta" y "Rappi hoy":** los dos modos de la demo (tecla **D**); "Propuesta" (`propuesta`) muestra el prototipo con Mochi y Home dinámica, y "Rappi hoy" (`actual`) replica la app sin Mochi ni aprendizaje.
- **población `synthetic` y `prototype`:** las dos fuentes de personas, que nunca se mezclan; `synthetic` son 3.000 usuarios generados con semilla para mostrar la mecánica y `prototype` son las personas reales que probaron la demo bajo id seudónimo.
- **kit:** selección de hasta 4 productos de una ocasión elegida por la persona (`moment: "plan"`, como "Carrete" o "Asado"), repartidos en la menor cantidad posible de tiendas.
- **recompra:** detección en `replenishment` de conceptos que una persona pide con ritmo regular (al menos 3 días distintos y variación ≤ 0,6) para ofrecer "¿Repetimos…?" cuando se acerca la fecha esperada (`due_on`).

## 10. A quién preguntar y licencia

- **Autores:** Yung Chung ([yungzyx](https://github.com/yungzyx)) y el equipo Rappitouille, programa dLab (2026).
- **Seguridad:** reporta vulnerabilidades o secretos en privado al mantenedor o por el canal acordado entre Rappi y el equipo, nunca en un issue ni en un PR ([SECURITY.md](../SECURITY.md)).
- **Licencia:** todos los derechos reservados, con permiso gratuito, no exclusivo y sin plazo de uso, copia y modificación internos para Rappi S.A.S. y sus filiales ([LICENSE](../LICENSE)). Las marcas, capturas y contenido del catálogo pertenecen a Rappi y a sus comercios.
