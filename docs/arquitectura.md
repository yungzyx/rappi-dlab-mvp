# Arquitectura y mecanismos

Este documento está dirigido a ingenieros que quieren entender cómo funciona el sistema por dentro en unos 10 minutos, antes de entrar en el diseño detallado de [diseno-ia.md](diseno-ia.md). Cada sección resume un mecanismo, muestra su flujo en un diagrama y enlaza al código y a la documentación de respaldo.

## 1. Vista general

El sistema gira alrededor de una única base Postgres 17 + pgvector que concentra el catálogo público, los embeddings, la capa de datos (`capa`), el motor multivertical y los eventos de uso. El proceso offline actualiza el catálogo y calcula los artefactos pesados fuera de línea; en vivo, la API FastAPI (`:8000`) atiende a la app (`:5174`) y al panel de negocio (`:5175`), que nunca acceden directo a la base. En servidor, Caddy actúa como proxy inverso con TLS y puerta de acceso; aparte existen compilaciones sin conexión que reemplazan la API por una copia simplificada en el navegador con una muestra grabada.

```mermaid
flowchart LR
    WEB["rappi.cl (páginas públicas)"] --> SCRAPER["rappi-scraper<br/>(descarga semanal)"]
    SCRAPER --> DB[("Postgres 17 + pgvector<br/>catálogo, search_documents, capa")]
    OFFLINE["rappi-ia offline<br/>(conceptos, e5, layers, motor)"] <--> DB
    DB <--> API["API FastAPI<br/>rappi-ia (:8000)"]
    API <--> CADDY["Caddy<br/>(producción: TLS, /api, puerta)"]
    CADDY <--> APP["prototipo-app<br/>(React + Vite, local :5174)"]
    CADDY <--> PANEL["dashboard-empresa<br/>(React + Vite, local :5175)"]
    API -. "snapshot grabado" .-> OFFLINE_DEMO["Demos sin conexión<br/>(presentacion/ y HTML sueltos)"]
```

- **Código:** [`rappi-scraper/src/rappi_scraper/`](../rappi-scraper/src/rappi_scraper/), [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`prototipo-app/src/api/`](../prototipo-app/src/api/), [`dashboard-empresa/src/`](../dashboard-empresa/src/) y [`presentacion/`](../presentacion/).
- **Detalle:** [README.md](../README.md#cómo-funciona), [diseno-ia.md](diseno-ia.md) y [diagramas/rag-datos.png](diagramas/rag-datos.png).

## 2. Del catálogo a la base

La actualización semanal corre en dos bloques secuenciales, siempre con una sola descarga activa a la vez (`scraper.lock` y candado Postgres `72002`). Primero `rappi refresh` descubre tiendas y restaurantes, descarga sus páginas públicas en Astro (con `robots.txt` revisado antes de cada salto), reconstruye `search_documents` por vertical y respalda la base. Si la descarga termina sin bloqueo ni prohibición de `robots.txt` (salvo códigos 4 y 7), `make post-refresh` corre la purga, etiqueta categorías nuevas con Jev si está adoptado, asigna conceptos, calcula embeddings incrementales e índices HNSW, evalúa la búsqueda, regenera la población simulada y recalcula toda la capa de datos y el motor.

```mermaid
flowchart LR
    START["rappi refresh"] --> DISC["pipeline/discover.py<br/>(cola de jobs)"]
    DISC --> STORES["pipeline/stores.py<br/>y restaurants.py"]
    STORES --> SD["storage/search.py<br/>(search_documents)"]
    SD --> BKP["storage/backup.py<br/>(respaldo .dump)"]
    BKP --> PR["make post-refresh"]
    PR --> PURGE1["rappi-ia purge<br/>(90 d / 180 d)"]
    PURGE1 --> JEV["jev-categorias<br/>(opcional, apagado)"]
    JEV --> CONC["rappi-ia concepts<br/>(item_concepts)"]
    CONC --> EMB["rappi-ia embed<br/>(e5 + HNSW por vertical)"]
    EMB --> EVAL["make eval y make synth<br/>(reporte y simulados)"]
    EVAL --> LAYERS["make layers<br/>(medidas a segmentos + motor)"]
    LAYERS --> PRUNE["prune-embeddings<br/>y purge final"]
```

- **Código:** [`rappi-scraper/src/rappi_scraper/pipeline/refresh.py`](../rappi-scraper/src/rappi_scraper/pipeline/refresh.py), [`rappi-scraper/scripts/refresh-semanal.sh`](../rappi-scraper/scripts/refresh-semanal.sh) y [`rappi-ia/Makefile`](../rappi-ia/Makefile).
- **Detalle:** [rappi-scraper/README.md](../rappi-scraper/README.md#actualización-semanal-automática), [rappi-ia/README.md](../rappi-ia/README.md#correr) y [capa-de-datos.md](capa-de-datos.md#cómo-se-arma).

## 3. Una búsqueda (`GET /search`)

La regla base es buscar dentro de cada vertical sin mezclar índices. Al llegar `GET /search`, la API aplica primero las reglas síncronas de `safety.py` y lanza en paralelo el juez LLM si hay clave; luego carga las preferencias de dieta/alergias y cierra la transacción antes de calcular el embedding de la consulta (evitando `idle_in_transaction_session_timeout` de 10 s). Con `vertical` busca en esa partición; sin `vertical`, `search_grouped` elige las verticales relevantes y las consulta en paralelo con hasta 3 conexiones extra del pool (`search_each`). Dentro de cada vertical se separa lo pedido de su para qué (`concepts/need.py`), se fusionan el recuperador léxico (`tsv_unaccent`) y el vectorial (e5 + HNSW) con RRF (k = 60) más refuerzo por concepto, se corrige el tipeo con `search_vocabulary` si nada calzó y se hidratan los precios vigentes priorizando `PROFILE_CITY`.

```mermaid
sequenceDiagram
    participant App as prototipo-app<br/>(api/search.js)
    participant API as api/app.py<br/>(search)
    participant Safe as safety.py<br/>(rules_verdict / LLMJudge)
    participant Grp as agent/grouped_search.py<br/>(search_grouped)
    participant Need as agent/tools.py<br/>+ concepts/need.py
    participant Ret as retrieval/hybrid.py<br/>(retrieve)
    participant Spl as retrieval/spelling.py<br/>(correct_query)
    participant DB as Postgres + pgvector

    App->>API: GET /search?q=...&vertical?...&user_id?...
    API->>Safe: rules_verdict(q) (+ LLMJudge en hilo si hay clave)
    alt crisis o bloqueado
        Safe-->>API: Verdict(crisis | bloqueado)
        API-->>App: unmet=true, unmet_reason
    else ok
        API->>Grp: search_grouped(...) o search_products(...)
        Grp->>Need: read_query / read_need / occasion_in
        Need->>Ret: retrieve(vertical, query, embedder)
        Ret->>DB: léxico (tsv_unaccent) + vectorial (HNSW) -> RRF + concepto
        DB-->>Ret: candidatos + strict_lexical_matches
        opt sin calce léxico (o nombre con NAME_RATIO)
            Need->>Spl: correct_query(conn, query, vertical)
            Spl->>DB: search_vocabulary (pg_trgm)
            Spl-->>Need: corrected_query y nueva búsqueda
        end
        Need->>DB: precios vigentes (v_latest_offers / latest_menu_prices) + PROFILE_CITY
        API->>DB: search_stores y search_restaurants (en búsqueda agrupada)
        API->>Safe: judged.result()
        API-->>App: groups / products, places, corrected_query, request_id
    end
```

- **Código:** [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`rappi-ia/src/rappi_ia/safety.py`](../rappi-ia/src/rappi_ia/safety.py), [`rappi-ia/src/rappi_ia/agent/grouped_search.py`](../rappi-ia/src/rappi_ia/agent/grouped_search.py), [`rappi-ia/src/rappi_ia/agent/tools.py`](../rappi-ia/src/rappi_ia/agent/tools.py), [`rappi-ia/src/rappi_ia/concepts/need.py`](../rappi-ia/src/rappi_ia/concepts/need.py), [`rappi-ia/src/rappi_ia/retrieval/hybrid.py`](../rappi-ia/src/rappi_ia/retrieval/hybrid.py) y [`rappi-ia/src/rappi_ia/retrieval/spelling.py`](../rappi-ia/src/rappi_ia/retrieval/spelling.py).
- **Detalle:** [diseno-ia.md §1](diseno-ia.md#1-cómo-funciona-el-rag) y [rappi-ia/README.md](../rappi-ia/README.md#búsqueda).

## 4. Una pregunta a Mochi (`POST /agent/ask`)

Mochi no es un chat y la API no guarda estado de conversación: si la persona toca un chip ("Más barato", "Otra opción", "Sin carne"), la app reenvía el turno anterior en `previous`. El código decide todo el flujo: `Understander.understand` clasifica la intención con reglas y datos (sin LLM), `safety.py` filtra crisis o contenido bloqueado, y `RappiAgent` ejecuta las herramientas de búsqueda y complementos respetando las guardias y el tope diario (`DAILY_CROSS_CAP = 5`). Si no entendió nada y falló, `RappiAgent._misspelled` corrige el mensaje y vuelve a entenderlo. Al final arma un `Draft` con los hechos cerrados; si hay `ANTHROPIC_API_KEY`, `ClaudeComposer` solo redacta la frase principal sobre una lista blanca de hechos y pasa por `verify_llm_text` (cualquier fallo vuelve a `TemplateComposer`).

```mermaid
sequenceDiagram
    participant App as prototipo-app<br/>(api/agent.js)
    participant API as api/app.py<br/>(ask)
    participant Ag as agent/rappi_agent.py<br/>(RappiAgent.reply)
    participant Und as agent/understand.py<br/>(Understander)
    participant Tools as agent/tools.py<br/>+ offers/guards.py
    participant Comp as agent/compose.py<br/>(Template / ClaudeComposer)

    App->>API: POST /agent/ask {message, vertical, previous, ...}
    API->>API: owner_of_body + offers_variant (control?)
    API->>Ag: reply(conn, message, ctx)
    Ag->>Und: understand(conn, message, vertical, previous)
    Und-->>Ag: Intent (kind, concepts, occasion, price_max, ...)
    Ag->>Ag: safety.judge(message)
    Ag->>Tools: search_products / suggest_complement / search_remedies
    Tools-->>Ag: productos con precio vigente + sugerencia (filtrada por guards)
    opt sin entender y sin resultados
        Ag->>Ag: _misspelled -> spelling.correct_query -> reintenta _reply
    end
    Ag->>Comp: compose(Draft)
    alt ANTHROPIC_API_KEY y dentro de LLM_DAILY_CALL_CAP
        Comp->>Comp: Claude redacta JSON -> verify_llm_text (o fallback a plantilla)
    else sin clave o fallback
        Comp->>Comp: TemplateComposer + notices(Draft)
    end
    Comp-->>Ag: texto verificado
    Ag-->>API: tarjeta {text, products, suggestion, actions, conversation}
    API->>API: en control, _withheld_answer (X-Agent-Withheld: 1) y, si no, _log_ask
    API-->>App: respuesta con request_id
```

- **Código:** [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`rappi-ia/src/rappi_ia/agent/rappi_agent.py`](../rappi-ia/src/rappi_ia/agent/rappi_agent.py), [`rappi-ia/src/rappi_ia/agent/understand.py`](../rappi-ia/src/rappi_ia/agent/understand.py), [`rappi-ia/src/rappi_ia/agent/tools.py`](../rappi-ia/src/rappi_ia/agent/tools.py) y [`rappi-ia/src/rappi_ia/agent/compose.py`](../rappi-ia/src/rappi_ia/agent/compose.py).
- **Detalle:** [diseno-ia.md §4](diseno-ia.md#4-comportamiento-del-agente-mochi).

## 5. Una oferta de Mochi (`POST /agent/offer`)

Todas las iniciativas de Mochi pasan por `POST /agent/offer`, que despacha 11 momentos (`plan`, `carrito`, `checkout`, `proximo_pedido`, `sin_resultado`, `vertical_por_probar`, `recompra`, `volver`, `ontop`, `perfil` y `escalera`). Cada momento consulta la fuente que le corresponde (el motor multivertical, `winback.py`, `profiles.py` o complementos), arma su `reason` con la procedencia en `basis`, y pasa por las guardias de `offers/guards.py`, que descartan alcohol, +18, Farmacia, bebé, salud y conceptos sensibles (registrando cada descarte agregado en `guard_blocks`). Después se filtran las tiendas a la ciudad de la demo (`_in_demo_city`) y se aplican la dieta y las alergias (`_with_preferences`); si no queda nada válido, responde `204`. Antes de responder, `_withheld` revisa `ofertas_control`: en control devuelve `204` con `X-Offer-Withheld: 1` y, para los momentos de `EXPOSURE_MOMENTS`, registra `offer_withheld` (o `offer_eligible` en tratamiento).

```mermaid
flowchart TD
    REQ["POST /agent/offer<br/>(api/agent.py: offer)"] --> PREFS["Cargar dieta/alergias<br/>(offers/preferences.py)"]
    PREFS --> DISP["offers/engine.py: make_offer<br/>(11 momentos)"]
    DISP --> SRC["Fuentes según momento:<br/>motor/predict.py, motor/recommend.py,<br/>offers/winback.py, offers/profiles.py, tools.py"]
    SRC --> GUARDS{"offers/guards.py<br/>¿Alcohol, +18, Farmacia,<br/>bebé, salud o sensible?"}
    GUARDS -- "Sí (salvo alcohol en plan elegido)" --> DROP["Descarta candidato<br/>y suma en guard_blocks"]
    GUARDS -- "Pasa" --> CITY["Ciudad de la demo (_in_demo_city)<br/>y filtro dieta/alergias (_with_preferences)"]
    CITY --> EMPTY{"¿Queda oferta<br/>con productos / paso?"}
    EMPTY -- "No" --> NO204["HTTP 204<br/>(Mochi calla)"]
    EMPTY -- "Sí" --> CTRL{"_withheld:<br/>¿ofertas_control?"}
    CTRL -- "control" --> W204["Anota offer_withheld si EXPOSURE_MOMENTS<br/>HTTP 204 + X-Offer-Withheld: 1"]
    CTRL -- "tratamiento / apagado" --> OK["Anota offer_eligible si aplica<br/>HTTP 200 {text, products, reason (con su basis), request_id}"]
```

- **Código:** [`rappi-ia/src/rappi_ia/api/agent.py`](../rappi-ia/src/rappi_ia/api/agent.py), [`rappi-ia/src/rappi_ia/offers/engine.py`](../rappi-ia/src/rappi_ia/offers/engine.py), [`rappi-ia/src/rappi_ia/offers/guards.py`](../rappi-ia/src/rappi_ia/offers/guards.py), [`rappi-ia/src/rappi_ia/offers/winback.py`](../rappi-ia/src/rappi_ia/offers/winback.py), [`rappi-ia/src/rappi_ia/offers/profiles.py`](../rappi-ia/src/rappi_ia/offers/profiles.py) y [`rappi-ia/src/rappi_ia/offers/blocked.py`](../rappi-ia/src/rappi_ia/offers/blocked.py).
- **Detalle:** [diseno-ia.md §4 y §4b](diseno-ia.md#4-comportamiento-del-agente-mochi).

## 6. El motor multivertical y la Home

El motor calcula siete tablas (migraciones `036` y `037`), separando siempre población y persona, y sin leer eventos de "Rappi hoy" ni pedidos cancelados. A partir de `MOTOR_POBLACION` (hoy `synthetic`), `motor/build.py` llena las cinco tablas de población (`vertical_transitions`, `combo_stats`, `combo_steps`, `cross_sell_rules` y `trends`) y evalúa por fechas (`motor/evaluate.py`) para elegir los pesos del ranking y el λ de compra cruzada. Por persona mantiene `user_vertical_affinity` y `replenishment`, recalculados tras cada pedido o "Olvidar". En vivo, `motor/home.py` ordena los 6 accesos pequeños de la Home (`Restaurantes` y `Turbo` quedan fijos) exigiendo al menos un pedido o señales en 2 días distintos (`MIN_USE_DAYS = 2`), y para Farmacia y Licores solo conceptos de su propio grupo (`OWN_CONCEPT_GROUPS`); mientras tanto `motor/predict.py` y `motor/combos.py` combinan `combos.toml` con `combo_stats` para calcular el siguiente paso de la escalera fina. También puedes ver la versión ilustrada en [diagramas/motor-flujo.png](diagramas/motor-flujo.png).

```mermaid
flowchart LR
    DATA["Pedidos confirmados y señales<br/>(sin 'Rappi hoy', por fuente)"] --> BUILD["motor/build.py: build_motor<br/>+ motor/evaluate.py"]
    COMBOS["motor/combos.toml<br/>(tabla de Rappi + supuestos)"] --> BUILD
    BUILD --> POP["Tablas de población (data_source):<br/>vertical_transitions, combo_stats,<br/>combo_steps, cross_sell_rules, trends"]
    BUILD --> PER["Tablas por persona:<br/>user_vertical_affinity, replenishment"]
    POP --> CAPA["Vistas en esquema capa.*"]
    PER --> CAPA
    PER --> HOME["motor/home.py: home_verticals<br/>GET /profile/{id}/verticales<br/>(2 fijos + 6 ordenables, MIN_USE_DAYS=2)"]
    POP --> PRED["motor/predict.py: target_step / ladder_steps<br/>+ motor/recommend.py: cross_picks"]
    COMBOS --> PRED
    PER --> PRED
    PRED --> OFF["POST /agent/offer<br/>(vertical_por_probar, escalera, ontop, recompra)"]
```

- **Código:** [`rappi-ia/src/rappi_ia/motor/build.py`](../rappi-ia/src/rappi_ia/motor/build.py), [`rappi-ia/src/rappi_ia/motor/model.py`](../rappi-ia/src/rappi_ia/motor/model.py), [`rappi-ia/src/rappi_ia/motor/combos.py`](../rappi-ia/src/rappi_ia/motor/combos.py), [`rappi-ia/src/rappi_ia/motor/combos.toml`](../rappi-ia/src/rappi_ia/motor/combos.toml), [`rappi-ia/src/rappi_ia/motor/home.py`](../rappi-ia/src/rappi_ia/motor/home.py), [`rappi-ia/src/rappi_ia/motor/predict.py`](../rappi-ia/src/rappi_ia/motor/predict.py) y [`rappi-ia/src/rappi_ia/motor/recommend.py`](../rappi-ia/src/rappi_ia/motor/recommend.py).
- **Detalle:** [capa-de-datos.md](capa-de-datos.md#motor-multivertical) y [diseno-ia.md §4b](diseno-ia.md#4b-motor-multivertical-y-home-dinámica).

## 7. Un pedido (`POST /orders`)

Igual que en la app de Rappi, un pedido pertenece a una sola tienda: si el carro mezcla dos tiendas, la app (`basketsOf`) envía un `POST /orders` por tienda, cada uno con su `client_order_id` para garantizar idempotencia ante reintentos (migración `060`). En el servidor, `post_order` valida el dueño del token, resuelve la tienda real de cada línea (`catalog/stores.py: line_stores`, rechazando con 400 si detecta dos tiendas), revisa límites de "Pedir por mí" si llega con `autopedido` (`offers/autonomy.py: check_order`, 409 si no pasa), cotiza precios vigentes desde la base (`events/store.py: catalog_prices`) y asigna los conceptos del catálogo. Luego guarda `app_orders`, `app_order_lines` y el evento `order_placed` (respetando una `order_cancelled` que hubiera llegado antes), suelta la conexión del request y agenda en segundo plano el recálculo de segmentos, afinidad y recompra de esa persona.

```mermaid
sequenceDiagram
    participant App as prototipo-app<br/>(api/orders.js)
    participant API as api/app.py<br/>(post_order)
    participant Cat as catalog/stores.py<br/>+ offers/autonomy.py
    participant Ev as events/store.py<br/>(record_order)
    participant DB as Postgres
    participant BG as BackgroundTasks<br/>(layers + motor)

    App->>API: POST /orders {user_id, cart_id, client_order_id, lines, autopedido?}
    API->>Ev: saved_order(user_id, client_order_id)
    alt pedido ya guardado
        Ev-->>API: (order_id, count)
        API-->>App: {order_id, lineas_omitidas}
    else nuevo pedido
        API->>Cat: _one_store -> line_stores (rechaza >1 tienda con 400)
        opt autopedido
            API->>Cat: autonomy.check_order (tope, tienda, guardias -> 409 si falla)
        end
        API->>Ev: catalog_prices + _catalog_concepts (v_latest_offers / latest_menu_prices)
        API->>Ev: record_order (crea app_orders, app_order_lines, order_placed)
        Ev->>DB: INSERT (si ya hubo order_cancelled, queda cancelado)
        API-->>App: HTTP 200 {order_id, lineas_omitidas} (suelta conexión)
        API-)BG: recalculate_user_segments(user_id)
        API-)BG: refresh_user(user_id) (afinidad y recompra)
        BG->>DB: actualiza user_segments, user_vertical_affinity, replenishment
    end
```

- **Código:** [`rappi-ia/src/rappi_ia/api/app.py`](../rappi-ia/src/rappi_ia/api/app.py), [`rappi-ia/src/rappi_ia/events/store.py`](../rappi-ia/src/rappi_ia/events/store.py), [`rappi-ia/src/rappi_ia/catalog/stores.py`](../rappi-ia/src/rappi_ia/catalog/stores.py), [`rappi-ia/src/rappi_ia/offers/autonomy.py`](../rappi-ia/src/rappi_ia/offers/autonomy.py) y [`prototipo-app/src/api/orders.js`](../prototipo-app/src/api/orders.js).
- **Detalle:** [capa-de-datos.md](capa-de-datos.md#eventos-de-la-app-y-su-sobre) y [decisiones.md](decisiones.md#modelo-de-datos).

## 8. Eventos, impresiones y experimentos

Cada interacción que envía la app lleva un sobre armado en un solo lugar (`prototipo-app/src/api/attribution.js`): `client_event_id`, `client_ts`, `seq`, `surface`, `origin`, `position` y `request_id`. Las listas miden visibilidad real con `useImpressions` (`api/impressions.js`: cuenta lo que queda al menos un 50 % en pantalla, lo junta y lo manda cada segundo en eventos `list_view` de hasta 20 elementos), que la API desglosa en `app_event_items`. Al recibir un lote en `POST /events` o `POST /events/beacon`, `events/store.py: record` evita duplicados por `(user_id, client_event_id)`, enmascara datos personales en `query` y `payload.corregida`, deduce el concepto de cada búsqueda y adjunta el estado del catálogo (`events/catalog_context.py`). Para medir efecto causal sin sesgo de selección, `events/experiments.py` asigna una variante estable por hash en `ofertas_control`: con `OFFERS_CONTROL_PCT > 0`, el control recibe `agent_enabled: false` en `/session` ("Mochi apagado") y la exposición en `EXPOSURE_MOMENTS` se cuenta igual en ambos grupos desde el servidor (`offer_withheld` y `offer_eligible`).

```mermaid
flowchart LR
    UI["Pantallas de la app<br/>(placeList + useImpressions)"] --> ATTR["api/attribution.js<br/>+ api/impressions.js"]
    ATTR --> SEND["POST /events<br/>y POST /events/beacon"]
    SEND --> REC["events/store.py: record<br/>(idempotencia, redact, catalog_context)"]
    SESS["POST / GET /session"] --> EXP["events/experiments.py<br/>(ofertas_control: bucket estable)"]
    EXP -->|"control: agent_enabled=false"| OFFER["POST /agent/offer<br/>anota offer_withheld / offer_eligible"]
    REC --> TBLS[("app_events, app_event_items,<br/>app_sessions, experiment_assignments")]
    OFFER --> TBLS
    TBLS --> VIEWS["Vistas capa:<br/>v_eventos_amplitude, v_ctr_posicion,<br/>v_embudo_sesion, v_carros_abandonados"]
    VIEWS --> ANA["GET /analytics/*<br/>y panel de negocio"]
```

- **Código:** [`prototipo-app/src/api/attribution.js`](../prototipo-app/src/api/attribution.js), [`prototipo-app/src/api/impressions.js`](../prototipo-app/src/api/impressions.js), [`rappi-ia/src/rappi_ia/events/store.py`](../rappi-ia/src/rappi_ia/events/store.py), [`rappi-ia/src/rappi_ia/events/experiments.py`](../rappi-ia/src/rappi_ia/events/experiments.py) y [`rappi-ia/src/rappi_ia/events/catalog_context.py`](../rappi-ia/src/rappi_ia/events/catalog_context.py).
- **Detalle:** [capa-de-datos.md](capa-de-datos.md#impresiones-experimentos-y-vistas-derivadas) y [plan-piloto.md](plan-piloto.md#el-control-mochi-apagado).

## 9. Datos y privacidad en una tabla

El prototipo no maneja cuentas ni datos identificatorios directos: todas las personas del MVP son ids seudónimos (`proto-…`) y todo lo borrable está listado en `PERSON_TABLES` (`rappi_ia/delivery.py`).

| Qué se guarda | Dónde | Bajo qué id | Cuánto tiempo | Cómo se borra |
|---|---|---|---|---|
| Persona del prototipo (alta, sesión, Pro) | `app_users`, `app_sessions` | `user_id` seudónimo (`proto-…`) | Hasta borrar o 180 días sin actividad (`PROTOTYPE_USER_RETENTION_DAYS`) | "Borrar mis datos" (`DELETE /profile/{id}`), `rappi-ia olvidar` o `rappi-ia purge` |
| Eventos de uso y texto de búsquedas/preguntas | `app_events` (datos personales enmascarados en `query` y `payload.corregida`) | `user_id` | Texto (`query`, `corregida`): 90 días (`QUERY_RETENTION_DAYS`); resto del evento: lo que dure la persona | Purga diaria (`rappi-ia purge`) para texto; cascada al borrar persona o concepto |
| Ítems vistos en listas y ofertas retenidas/elegibles | `app_event_items` | `event_id` → `user_id` | 90 días (`IMPRESSION_RETENTION_DAYS`), queda `list_view` | Purga diaria (`purge_old_impressions`) o cascada al borrar persona/concepto |
| Pedidos, preferencias, "Pedir por mí", variantes, segmentos y motor personal | `app_orders`, `app_order_lines`, `agent_preferences`, `agent_autonomy`, `experiment_assignments`, `user_segments`, `user_vertical_affinity`, `replenishment` | `user_id` | Lo que dure la persona | Borrado en cascada (`DELETE /profile/{id}`, `rappi-ia olvidar` o `rappi-ia purge`) |
| Huella de personas borradas | `forgotten_users` | SHA-256 del `user_id` (nunca el id) | Sin plazo (invalida tokens viejos) | No viaja en `make dump-entrega` |
| Conteo de guardias y juicios de búsqueda | `guard_blocks`, `search_judgments` | Sin `user_id` (solo fecha/momento/motivo o rótulo de juez como "J1") | Sin plazo | Lo `prototype` de `guard_blocks` no viaja en `dump-entrega` |
| Carro, notas, favoritos, dirección y copia de pedidos | `localStorage` y `sessionStorage` del navegador (`rappi-proto-*`) | Este navegador | Hasta borrar datos del navegador o "Borrar mis datos" | "Borrar mis datos" / "Olvidar" limpia las claves `rappi-proto-*` |
| Logs de API y respaldos | Docker (5 × 10 MB, sin ids, IP ni query) y volumen `backups` + restic | Logs sin id; respaldos contienen la base completa | Restic: 7 diarios y 4 semanales; volumen: 3 nocturnos, 4 pre-migración, 4 semanales | Rotación automática (lo borrado permanece en respaldos hasta rotar) |

- **Código:** [`rappi-ia/src/rappi_ia/events/store.py`](../rappi-ia/src/rappi_ia/events/store.py), [`rappi-ia/src/rappi_ia/delivery.py`](../rappi-ia/src/rappi_ia/delivery.py) y [`prototipo-app/src/api/user.js`](../prototipo-app/src/api/user.js).
- **Detalle:** [despliegue.md](despliegue.md) y [SECURITY.md](../SECURITY.md).

## 10. Despliegue

El servidor de producción corre un stack de Docker Compose (`deploy/docker-compose.yml`, proyecto `rappi`) sobre una red interna en la que solo `web` expone la entrada HTTP/HTTPS (en la demo en línea actual desde el 02-12-2026, detrás de Cloudflare Tunnel). `web` corre Caddy sin root con la puerta `basic_auth`, cabeceras CSP estrictas, los estáticos de la app en `/` y del panel en `/panel/` (si `WITH_PANEL=1`), y reenvía `/api/*` a `api`. `api` ejecuta FastAPI con 1 worker conectado como `rappi_api` (sin permiso DDL ni escritura sobre el catálogo) y el modelo e5 horneado en la imagen (`/opt/hf`, `HF_HUB_OFFLINE=1`). `migrate` corre `rappi-ia deploy-migrate` como `rappi_owner` antes de levantar la API, y `jobs` ejecuta los timers diarios de purga y respaldo con restic.

```mermaid
flowchart TB
    USR["Navegador<br/>(dlab-mvp.com y /panel/)"] --> CF["Cloudflare Tunnel<br/>(o TLS directo en 80/443)"]
    CF --> WEB["web (rappi-web: Caddy)<br/>puerta basic_auth, CSP<br/>/ app · /panel/ panel · /api/*"]
    WEB --> API["api (rappi-api: FastAPI, 1 worker)<br/>API_ENV=production · e5 en /opt/hf<br/>rol rappi_api"]
    API --> DB[("db (pgvector 0.8.7 / Postgres 17)<br/>volumen pgdata · shm_size 2g")]
    MIG["migrate (rappi-jobs)<br/>rappi-ia deploy-migrate<br/>rol rappi_owner"] --> DB
    MIG --> BKP[("volumen backups")]
    JOBS["jobs (rappi-jobs, perfil jobs)<br/>systemd: purge 04:00 · backup 04:15<br/>(refresh apagado) · rol rappi_owner"] --> DB
    JOBS --> BKP
    JOBS --> RESTIC["Repositorio restic<br/>(fuera del servidor)"]
```

- **Código:** [`deploy/docker-compose.yml`](../deploy/docker-compose.yml), [`deploy/Caddyfile`](../deploy/Caddyfile), [`deploy/db/grants.sql`](../deploy/db/grants.sql), [`deploy/smoke.sh`](../deploy/smoke.sh) y [`deploy/systemd/`](../deploy/systemd/).
- **Detalle:** [despliegue.md](despliegue.md) (el túnel, en [§3.11](despliegue.md#311-variante-detrás-de-cloudflare-tunnel)), [diagramas/despliegue.png](diagramas/despliegue.png) y la reserva en Mac en [deploy/macos/README.md](../deploy/macos/README.md).
