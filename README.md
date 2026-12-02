# rappi-dlab · Un motor que conecta las verticales de Rappi

[![CI](https://github.com/yungzyx/rappi-dlab-mvp/actions/workflows/ci.yml/badge.svg)](https://github.com/yungzyx/rappi-dlab-mvp/actions/workflows/ci.yml)

Prototipo desarrollado junto con Rappi Chile, en el programa dLab. Reúne un **motor multivertical** en Postgres + pgvector (aprende qué verticales usa cada persona, cuál conviene sumarle y qué le toca pedir de nuevo), una **app navegable** que lo muestra, con **Mochi**, la mochila de Rappi con bigote, como asistente, y un **panel de negocio** para la gerencia y RappiAds. Todo corre sobre el catálogo público de rappi.cl.

Es un prototipo con una demo cerrada, no un producto oficial de Rappi ni un sistema en producción: las personas, los pedidos y los pagos son simulados o de prueba. Lo hizo Yung Chung con el equipo Rappitouille entre septiembre y noviembre de 2026.

<p align="center">
  <img src="prototipo-app/docs/screenshots/01-home-final.jpg" width="195" alt="Home del prototipo: el buscador &quot;Busca o pídele ideas a Mochi&quot;, los accesos Restaurantes y Turbo y la fila de verticales">
  <img src="prototipo-app/docs/screenshots/45-conversacion-asado.jpg" width="195" alt="Mochi responde &quot;¿qué llevo para un asado de 6?&quot; con cortes de asado y chips para refinar: &quot;Más barato&quot;, &quot;Otra opción&quot;, &quot;Para 8 personas&quot;">
  <img src="prototipo-app/docs/screenshots/25-checkout.jpg" width="195" alt="Checkout de un pedido de una tienda: los tipos de entrega, el producto con su precio y el envío, rotulados &quot;de ejemplo&quot;">
  <img src="prototipo-app/docs/screenshots/26-seguimiento.jpg" width="195" alt="Seguimiento del pedido: el mapa con Mochi en camino, los pasos y el código de entrega de ejemplo">
</p>

*La Home, una respuesta de Mochi, el checkout y el seguimiento. Capturas del 02-12-2026 sobre el catálogo real, con una persona de prueba; hay más en [prototipo-app/README.md](prototipo-app/README.md#lo-nuevo-de-la-propuesta) y en [dashboard-empresa/README.md](dashboard-empresa/README.md).*

Este README resume el problema, la propuesta, los resultados y cómo probarlo. Las primeras secciones sirven a quien viene del negocio; quien vaya a evaluar o heredar el código tiene su entrada en la tabla que sigue.

## Empieza por aquí

| Qué necesitas | Por dónde empezar |
|---|---|
| Verlo funcionando | Demo en línea: [dlab-mvp.com](https://dlab-mvp.com) (app, guía por QR en `/tutorial`) y [dlab-mvp.com/panel/](https://dlab-mvp.com/panel/) (panel, guía en `/panel/tutorial`), detrás de una puerta de usuario y clave que entrega el equipo (salvo cuando se abre para una presentación). Sin internet: presentación en un solo HTML ([presentacion/README.md](presentacion/README.md)). Guion de 12 minutos: [docs/demo.md](docs/demo.md). |
| Entender la propuesta (negocio) | [El problema](#el-problema), [La propuesta](#la-propuesta), [Resultados](#resultados) y [Panel de negocio](#panel-de-negocio). Detalle del problema en [docs/contexto-y-problema.md](docs/contexto-y-problema.md) y diseño del experimento en [docs/plan-piloto.md](docs/plan-piloto.md). |
| Heredar el código | [Guía de traspaso](docs/traspaso.md), [Arquitectura y mecanismos](docs/arquitectura.md) y las reglas del repositorio en [CLAUDE.md](CLAUDE.md). |
| Correrlo en tu equipo | [Probarlo](#probarlo) y el paso a paso en [docs/instalacion.md](docs/instalacion.md). |
| Desplegarlo | Stack de Docker Compose en servidor: [docs/despliegue.md](docs/despliegue.md). Alternativa desde un Mac (reserva): [deploy/macos/README.md](deploy/macos/README.md). |
| Entender una decisión | Registro fechado con sus motivos en [docs/decisiones.md](docs/decisiones.md). |

**Stack:** Python 3.13 con FastAPI y embeddings locales (`intfloat/multilingual-e5-base`), Postgres 17 + pgvector, React 19 + Vite 8 (Node 22.22+ o 24.15+), y Docker Compose con Caddy en el servidor (con TLS propio o detrás de Cloudflare Tunnel). Claude (API de Anthropic) es opcional y solo redacta.

## El problema

Vista desde fuera, cada vertical de Rappi parece un silo: lo que una persona compra en el supermercado no cambia lo que se le recomienda en licores, farmacia o restaurantes. La tabla que compartió el equipo de Rappi apunta a que la mayoría usa una sola vertical en el mes, y quienes combinan más vuelven más:

| Verticales usadas en el mes | % de usuarios | Pedidos por usuario | Vuelven al mes siguiente |
|---|---:|---:|---:|
| Solo Restaurantes | 62,6 % | 1,9 | 47 % |
| Restaurantes + Turbo | 6,6 % | 5,5 | 82 % |
| Restaurantes + Retail | 5,4 % | 4,7 | 76 % |
| Restaurantes + Turbo + Retail | 4,7 % | 10,5 | 93 % |
| Todo Chile | 100 % | 3,0 | 55 % |

*Dato compartido por Rappi: cohortes de enero a junio de 2026, agrupación gruesa de verticales. Tabla completa y contexto en [docs/contexto-y-problema.md](docs/contexto-y-problema.md).*

Es una **correlación, no un efecto**: quien ya pide mucho usa más verticales y además vuelve más. Solo un experimento con grupo de control mide si sumar una vertical retiene.

## La propuesta

**Buscar dentro de la vertical, entender a través de las verticales e invitar a descubrir las que la persona no usa.** La búsqueda responde en las verticales que corresponden a la consulta, sin mezclar sus índices. Los intereses se guardan como conceptos comunes a todas (cerveza, snacks salados, pañales...), y la tabla de Rappi sirve de punto de partida para elegir qué vertical sumar, mezclada con lo que el motor aprende de la población (hoy simulada). Cada sugerencia explica por qué aparece.

| Pieza | Qué hace |
|---|---|
| **Motor multivertical** | Siete tablas en la base con vistas estables en el esquema `capa`: afinidad por vertical de cada persona, transiciones y combinaciones con su retención, compra cruzada, lo más pedido y recompra (qué pide cada persona con ritmo y cuándo le toca). Se evalúa por fechas y elige sus pesos en validación. Lo personal sale del historial de cada persona; lo de la población, de una fuente declarada en cada oferta. |
| **Home que aprende el orden** | Los seis accesos pequeños se ordenan según lo que cada persona pide y abre ("Ordenadas según lo que más usas"), y Mochi dice cuál movió y por qué. Restaurantes y Turbo no se mueven, Lealtad y Pro van al final y "Rappi hoy" no aprende. |
| **Mochi en la Home** | Acompaña el plan del día (un kit de varias verticales), dice por qué movió un acceso y, al volver con algo en el carro, ofrece lo que combina. Al tocarlo, "Muéstrame algo nuevo" propone en el buscador la siguiente vertical de la escalera, con su porqué. Desde el 14-11-2026 la Home no muestra la recompra ni "¿Volvemos a…?"; desde el 25-11 Mochi no saluda ni propone en un globo por su cuenta. Se puede ocultar. |
| **Buscador con Mochi** | La única entrada de texto (desde el 26-10 Mochi no es un chat). Lo que suena a pedido o pregunta ("¿qué llevo para un asado de 6?") pasa a Mochi, que responde con una tarjeta de productos reales y su razón, refinable con chips ("Más barato", "Sin carne"). Muestra lo aprendido (con "Olvidar") y el perfil de gusto con su escalera. Sin consejo médico. |
| **El pedido como en la app de Rappi** | Un pedido por tienda, con envío y compra mínima del catálogo (o supuestos rotulados "de ejemplo"), Pro, créditos, cupón, +18 y "Deshacer pedido". Después: seguimiento, calificación, cancelar con rescate, cambios en vivo y ayuda. Con permiso, Mochi pide solo "lo de siempre" ("Pedir por mí"), con tope y las mismas guardias. |
| **Eventos con el sobre de Rappi** | Cada evento lleva id, hora y orden del cliente, pantalla, origen, posición y el `request_id` de la respuesta que lo originó. Las listas cuentan lo que quedó a la vista y hay experimentos declarados con grupo de control. `capa.v_eventos_amplitude` los traduce al plan de tracking de Rappi. |
| **Panel de negocio** | Cuatro vistas para la gerencia y RappiAds: dónde está la venta cruzada, a quién estamos perdiendo, si funciona lo que ofrece Mochi, qué buscan y no encuentran, y los experimentos ([más abajo](#panel-de-negocio)). |

| La Home que aprende | Mochi propone una vertical | El buscador con Mochi |
|:---:|:---:|:---:|
| <img src="prototipo-app/docs/screenshots/03-home-dinamica.jpg" width="190" alt="Home tras un pedido en Chocolates: Chocolates sube al primer lugar, con la leyenda &quot;Ordenadas según lo que más usas&quot; y Mochi diciendo &quot;Moví Chocolates al primer lugar: pediste en chocolaterías.&quot;"> | <img src="prototipo-app/docs/screenshots/22-vertical-por-probar.jpg" width="190" alt="Buscador con Mochi tras elegir &quot;Muéstrame algo nuevo para probar&quot;: &quot;Lo más pedido en Turbo&quot; con tres productos, el &quot;¿Por qué?&quot; abierto (&quot;Porque aún no pides en Turbo: esto es lo que más se pide.&quot;) y el botón Abrir Turbo"> | <img src="prototipo-app/docs/screenshots/20-asistente.jpg" width="190" alt="Buscador con Mochi tras tocar &quot;Arma un carrete&quot;: bebidas, hielo y snacks de Express, y la sugerencia de sumar jugos del Súper"> |

**Cómo cruza las verticales.** Una recomendación cruzada sigue el camino concepto → complemento → búsqueda en la otra vertical: quien pide cerveza en Licores ve snacks salados de Express ("Porque llevas 🍺 cerveza"); quien pide pizza ve bebidas gaseosas, porque Mochi no ofrece su primer complemento (cerveza); quien busca pañales no ve nada, porque sus complementos son de bebé y salud. Para elegir la vertical, el motor parte de la tabla de Rappi y la mezcla con la retención aprendida, vertical por vertical, dejando RappiFavor y RappiTravel al final. Dentro de cada vertical, combina lo más pedido con las reglas aprendidas usando un peso λ elegido en validación (se calcula en cada corrida del motor; con los simulados de la demo, `make motor` lo deja en 0: ver [Límites](#límites)). Reglas de confianza: una sugerencia cruzada por respuesta con su razón; nunca productos sensibles por iniciativa propia (medicamentos, salud sexual, tabaco, alcohol, bebé); Farmacia y Licores solo suben por señales de la propia persona; lo aprendido se ve y se borra.

## Cómo funciona

![Motor multivertical: señales y pedidos de la persona, y la tabla de Rappi, pasan por afinidad, recompra, paso de combinación y compra cruzada hasta la Home dinámica y las ofertas de Mochi](docs/diagramas/motor-flujo.png)

1. **Descarga (semanal).** `rappi refresh` lee las páginas públicas de rappi.cl y guarda catálogo, menús y precios con historial, respetando robots.txt.
2. **Postgres + pgvector.** Almacena el catálogo y `search_documents`, con una partición por vertical.
3. **IA offline.** Cada producto recibe un concepto y un embedding de un modelo local (`intfloat/multilingual-e5-base`). Una capa de datos suma atributos, marcas, grafo y segmentos, y al final corre el motor multivertical (`make layers`), todo expuesto en el esquema `capa` ([docs/capa-de-datos.md](docs/capa-de-datos.md)). Jev (TypeSafe) es opcional y viene apagado ([docs/jev.md](docs/jev.md)).
4. **Consulta.** Búsqueda híbrida por vertical (léxica + vectorial, combinadas por posición con RRF y reforzadas por concepto); si nada calza, corrige el tipeo con el vocabulario del catálogo. Mochi entiende la consulta con reglas y datos, sin LLM; con clave de API, el LLM solo redacta sobre lo recuperado.
5. **API y prototipo.** FastAPI (`:8000`) atiende a la app (`:5174`) y al panel (`:5175`): orden de la Home (`GET /profile/{id}/verticales`), ofertas (`POST /agent/offer`), consultas a Mochi (`POST /agent/ask`) y catálogo real (`/catalog`). Tras cada pedido recalcula la afinidad y la recompra de esa persona. La app no abre sin la API.

### Los mecanismos, uno por uno

Cada mecanismo tiene su diagrama y los archivos donde vive en [docs/arquitectura.md](docs/arquitectura.md):

| Mecanismo | En una línea | Diagrama |
|---|---|---|
| Del catálogo a la base | La descarga semanal y todo lo que se recalcula después: conceptos, embeddings, capa de datos y motor | [§2](docs/arquitectura.md#2-del-catálogo-a-la-base) |
| Una búsqueda | El juez de lo escrito, las verticales en paralelo, lo pedido y su para qué, léxico + vectorial con RRF y la corrección del tipeo | [§3](docs/arquitectura.md#3-una-búsqueda-get-search) |
| Una pregunta a Mochi | Entiende con reglas, busca con las mismas herramientas, pasa por las guardias y recién al final redacta (plantilla o Claude) | [§4](docs/arquitectura.md#4-una-pregunta-a-mochi-post-agentask) |
| Una oferta de Mochi | Los 11 momentos, su razón y su fuente, las guardias y el grupo de control | [§5](docs/arquitectura.md#5-una-oferta-de-mochi-post-agentoffer) |
| El motor y la Home | Las siete tablas, qué es de la población y qué de la persona, y cómo se ordenan los accesos | [§6](docs/arquitectura.md#6-el-motor-multivertical-y-la-home) |
| Un pedido | Un pedido por tienda, precios y tienda resueltos en el servidor, y el recálculo en segundo plano | [§7](docs/arquitectura.md#7-un-pedido-post-orders) |
| Eventos y experimentos | El sobre de cada evento, las impresiones y "Mochi apagado" como control | [§8](docs/arquitectura.md#8-eventos-impresiones-y-experimentos) |
| Datos y privacidad | Qué se guarda, bajo qué id, cuánto tiempo y cómo se borra | [§9](docs/arquitectura.md#9-datos-y-privacidad-en-una-tabla) |

Diseño completo: [docs/diseno-ia.md](docs/diseno-ia.md). Diagramas interactivos y mapas: [docs/README.md → Diagramas y mapas](docs/README.md#diagramas-y-mapas).

## Probarlo

Requisitos: Python 3.13, Node 22.22+ o 24.15+ y Postgres 17 con pgvector. Paso a paso, con la base y la actualización semanal: [docs/instalacion.md](docs/instalacion.md).

```bash
make install                                    # desde la raíz: los .venv de rappi-scraper y rappi-ia, la app y el panel
cd rappi-scraper && make db && cd ..            # Postgres 17 + pgvector con Homebrew (o `make db-docker`, con Docker)
cd rappi-ia && make install-ml db-test && cd .. # los modelos de IA (~1 GB) y la base rappi_ia_test
make mvp-check                                  # sin la base: siembra un catálogo inventado y recorre el MVP con Chrome (9 revisiones)
make mvp                                        # con el catálogo real: API (:8000), app (:5174) y panel (:5175); LAN=1 lo abre a la red local
```

`make mvp` necesita la base `rappi`. La forma rápida de cargarla es el **respaldo de entrega** (`make dump-entrega`), que el equipo entrega por un canal acordado, nunca por git: trae el catálogo, la capa de IA, el motor y las personas simuladas, sin el uso del MVP ([restaurarlo](docs/instalacion.md#3-base-de-datos)). Al arrancar, `make mvp` revisa dependencias, puertos y base, aplica las migraciones pendientes (salvo las de una rama sin fusionar) y no descarga nada de rappi.cl. La tecla **D** alterna entre "Prototipo final" y "Rappi hoy"; el guion de demo está en [docs/demo.md](docs/demo.md).

- **Demo en línea:** [dlab-mvp.com](https://dlab-mvp.com) (app; guía por QR en `/tutorial`) y [dlab-mvp.com/panel/](https://dlab-mvp.com/panel/) (panel; guía en `/panel/tutorial`). Desde el 02-12-2026 corre en un servidor con el stack de Docker Compose de `deploy/`, detrás de Cloudflare Tunnel ([docs/despliegue.md §3.11](docs/despliegue.md#311-variante-detrás-de-cloudflare-tunnel)). Antes salía de un Mac ([deploy/macos/README.md](deploy/macos/README.md)), que queda de reserva.
- **Demos sin conexión:** la app y el panel en un solo HTML cada uno, y `make presentacion` los junta con un recorrido automático ([prototipo-app/README.md](prototipo-app/README.md#demo-sin-conexión-prototipo-mvphtml), [dashboard-empresa/README.md](dashboard-empresa/README.md#panel-en-un-solo-html), [presentacion/README.md](presentacion/README.md)).
- **En un servidor:** demo cerrada con Docker Compose, Caddy con TLS y puerta de usuario y clave, identidad firmada, roles separados en la base y respaldos ([docs/despliegue.md](docs/despliegue.md)).

## Resultados

Cada cifra declara qué tipo de dato es. El detalle, con los reportes fechados, está en [docs/resultados/](docs/resultados/README.md).

| Qué | Cifra | Tipo de dato |
|---|---|---|
| Catálogo | 253.945 documentos de búsqueda (84.024 productos, 165.623 platos y 4.298 tiendas), todos con embedding | Real (catálogo público): contado el 05-10 sobre la descarga del 04-10-2026; las descargas posteriores no se recontaron |
| Búsqueda | nDCG@10: híbrido 0,905 · sin refuerzo por concepto 0,842 · vectorial 0,835 · léxico 0,765 | Evaluación automática: 131 consultas en las 8 verticales ([22-10-2026](docs/resultados/busqueda-2026-10-22.md)) |
| Búsqueda: juicio LLM | 95 % de los 3 primeros resultados sirven o sirven a medias (66 % "sirve"); el juez por concepto coincide en el 70 % (κ 0,32) | Juicio LLM doble ciego de 200 pares, no humano ([25-10-2026](docs/resultados/juicio-llm-busqueda-2026-10-25.md)) |
| Búsqueda: juez de tres niveles | Lo que ve la persona, nDCG@10 0,906 → 0,952 y P@3 "sirve" 0,75 → 0,81; necesidades ("algo para la once") 0,80 → 0,91 y Rappi Mall 0,83 → 0,96 | Juicio LLM, no humano: 88 consultas con todo lo mostrado juzgado, antes y después de los cambios del 25-10 ([25-10-2026](docs/resultados/busqueda-2026-10-25.md)) |
| "Sin resultado" | precisión 1,00 (0 falsas alarmas) · recall 0,93 (54 de 58 negativas) | Evaluación automática ([22-10-2026](docs/resultados/busqueda-2026-10-22.md)) |
| Errores de tipeo | 53 de 53 recuperados en la búsqueda de la app (37 sin corregir), 52 por vertical y 51 por Mochi (31 sin corregir) | Evaluación automática ([25-10-2026](docs/resultados/busqueda-2026-10-25.md), [04-11-2026](docs/resultados/tipeo-2026-11-04.md)) |
| Seguimientos de Mochi (chips) | 25 conversaciones de 2 o 3 turnos: 21 bien, 4 a medias, 0 mal (antes 7, 8 y 10); las 40 preguntas libres, bien | Juicio propio sobre una copia de la base, no humano externo, medido el 25-10 con el campo de seguimiento; desde el 26-10 los mismos seguimientos van por chips, con la misma API ([25-10-2026](docs/resultados/mochi-conversacion-2026-10-25.md)) |
| Mochi: primer turno | 140 frases (con un set apartado de 42 que no se usa para ajustar): ningún texto contradice lo que muestra (0 de 127 que anuncian un concepto u ocasión); en 25 necesidades, nDCG@6 0,846 frente a 0,838 de `/search` en sus 6 primeros: no se distinguen | Evaluación automática y juicio LLM de tres niveles, no humano, sobre una copia de la base ([05-11-2026](docs/resultados/mochi-2026-11-05.md)) |
| Guardias de ofertas | 0 casos de alcohol, Farmacia, bebé, salud o sensibles en 2.851 productos ofrecidos | QA sobre el catálogo real con 200 personas simuladas y las 44 del prototipo, en solo lectura ([16-10-2026](docs/resultados/qa-motor-2026-10-16.md)) |
| Motor: próxima vertical | nDCG@8 0,972 frente a 0,916 del orden fijo (semilla 7; 0,971 a 0,972 en tres semillas) | Simulado, con el generador con grupo de control: prueba la mecánica, no el efecto ([14-11-2026](docs/resultados/simulados-2026-11-14.md)) |
| Conceptos | 86 a 88 % de precisión en la asignación de conceptos | Estimación con jueces LLM ([06-10-2026](docs/resultados/capas-precision-2026-10-06-nueva-muestra.md)) |
| Tests | rappi-ia 3.903 (y 1 omitido) · scraper 343 · prototipo 1.405 · panel 310 | Al 02-12-2026: `make test` y `npm test` sobre `main` en `311fad0`, `make mvp-check` 9 de 9, migraciones hasta la 063 |

> [!IMPORTANT]
> **Qué no es evidencia**
>
> - **Usuarios y eventos simulados.** El motor, los segmentos y las métricas de negocio usan personas simuladas (`source = 'synthetic'`): muestran la mecánica, no un resultado.
> - **La tabla de Rappi** es una correlación: no dice que sumar una vertical retenga.
> - **La ventaja del híbrido.** La relevancia se juzga por concepto y el híbrido recibe un refuerzo por ese mismo concepto; sin él, no se distingue del vectorial (0,842 frente a 0,835). El juicio LLM del 25-10 muestra que ese juez es generoso, así que el nDCG es optimista; el juez de tres niveles tampoco es humano. Falta el juicio humano.
> - **Las precisiones de la capa 2 y de la capa de datos** son estimaciones con jueces LLM.
> - **Lo que Mochi aprende de la persona** es de demo: se guarda bajo un id seudónimo del navegador, sin cuenta, y se borra con "Borrar mis datos".
> - **"No está en el catálogo"** no significa "Rappi no lo vende": en tiendas el catálogo es una muestra.

## Qué es real y qué es simulado

- **Real:** el catálogo, los precios y los menús (de rappi.cl), los conceptos, la capa de datos, la búsqueda y las respuestas de Mochi. Lo que muestran las pantallas sale de la API; su diseño (títulos, banners) viene de recortes de capturas de la app. El envío y la compra mínima salen del catálogo cuando la descarga los trae; si no, son supuestos rotulados "de ejemplo".
- **Simulado:** el pago, el seguimiento del pedido (llega a los 20 s) y las personas, eventos y pedidos de los que el motor aprende la población y con los que se calculan segmentos y métricas.
- **Supuestos rotulados "de ejemplo"** (`prototipo-app/src/screens/checkout/pricing.js` y `screens/tracking/`): Rappi Pro, créditos, cupones, tipos de entrega, costo de cancelar, garantía de Turbo, atraso, agotado en vivo y plazos de la ayuda. Ninguno es una tarifa ni una política de Rappi.
- **Compartido por Rappi:** la tabla de combinaciones de verticales y su retención (`rappi-ia/src/rappi_ia/motor/combos.toml`). Una correlación, no un efecto.
- **Uso del MVP:** lo que hicieron en la app las pocas personas que la probaron (`source = 'prototype'`). El panel lo rotula "uso del MVP, pocas personas: no es evidencia".
- **Uso responsable:** solo páginas públicas sin barreras técnicas, una descarga a la vez con pausas de 1,5 a 3 s, una actualización por semana, User-Agent propio y robots.txt respetado. Sin datos personales: los usuarios son simulados o del prototipo (id seudónimo). Los datos descargados no se versionan. Fines de investigación y demostración; un uso comercial requeriría autorización de Rappi.

## Límites

- **El motor aprende de una población simulada** (`MOTOR_POBLACION`; con datos de Rappi se cambia la fuente, no el mecanismo). Con los simulados de `rappi_staging` y del panel (14-11, semilla 7), `make motor` deja λ = 0, como con los del 04-11: ahí un λ mayor ganaba solo 2 aciertos de 1.509 en validación, bajo el mínimo de 5 (desde el 05-11), y las reglas aprendidas llegaban a pocas personas (17 de 505); en la prueba la mezcla acertaba lo mismo que lo más pedido. Con otra semilla puede quedar en 1 (la 11 del 14-11): elegirlo depende de pocos aciertos. Entonces Mochi ofrece lo más pedido y la variante "Para tu pedido de …" no aparece. El λ se lee de la última corrida del motor: una base cuyo motor corrió antes del 05-11 sigue con λ = 1 hasta el próximo `make motor` (en `rappi-ia/`) o `make post-refresh`.
- **La escalera parte de una correlación**, y la agrupación en `rest`, `turbo` y `retail` y el rendimiento decreciente de la escalera fina son supuestos propios. El efecto solo se mide con datos de Rappi y un grupo de control.
- **Cobertura parcial en tiendas:** hasta 24 productos por sub-pasillo y una sucursal por marca o formato (y menos tras el paso de rappi.cl a Astro el 25-11-2026); sin Mascotas. Las opciones obligatorias de un plato ("Elige 1 salsa") no están. Turbo tiene precios del 27-09-2026.
- **Mochi no ofrece por su cuenta alcohol, farmacia, bebé ni salud:** menos complementos ("playa" no sugiere protector solar). Entiende los pedidos con reglas, no con un LLM; no es un chat y la API no guarda historial.
- **Evaluación automática:** sin juicio humano; el refuerzo por concepto favorece al híbrido; el umbral de "sin resultado" se calibró sobre el mismo set.
- **Demo cerrada:** sin cuentas ni lanzamiento abierto. Si rappi.cl cambia su frontend, hay que ajustar los parsers.

Detalle y porqués en [docs/decisiones.md](docs/decisiones.md).

## Panel de negocio

[`dashboard-empresa/`](dashboard-empresa/) lee las métricas de la API (`/analytics`) y `make mvp` lo levanta junto a la app, en `http://localhost:5175/`. Está pensado para la gerencia y RappiAds en cuatro vistas; cada pregunta muestra su cifra, una comparación y una acción sugerida cuando los datos la sostienen (con los simulados, "¿Funciona lo que ofrece Mochi?" no da cifra ni acción):

- **Resumen:** estado del piloto, qué cambió, venta cruzada, a quién estamos perdiendo, si funciona lo que ofrece Mochi, qué buscan y no encuentran, y la subpestaña "Por vertical".
- **Retención y venta cruzada:** la escalera de Rappi, Pro y sin Pro, a quién estamos perdiendo y las audiencias para campañas.
- **Mochi y búsquedas:** ofertas por momento, el motor contra una regla simple, "¿Mochi molesta?", lo que Mochi no ofreció por sus guardias, qué se ve y qué se toca, demanda no satisfecha y "Juzgar la búsqueda" (que guarda en la base los juicios de personas).
- **Experimentos:** las tres hipótesis, "¿Cuánto vale la meta?", adopción, satisfacción y cada experimento por variante, indicando cuál mide un efecto y cuál solo describe. La retención M+1 por grupo muestra intervalo solo con el prototipo y cuando cada grupo llega al mínimo del [plan de piloto](docs/plan-piloto.md).

![Panel de negocio, vista Resumen: el estado del piloto, qué cambió, cómo va con la serie semanal y qué decidir](dashboard-empresa/docs/screenshots/1-resumen-escritorio-claro.jpg)

*La vista Resumen con la fuente "Simulados" (captura del 02-12-2026): las cifras muestran la mecánica, no un resultado.*

Ningún pedido cancelado cuenta. La fuente se elige y nunca se mezcla: **Simulados** (por defecto; muestran la mecánica) o **Prototipo** (uso de pocas personas, rotulado "no es evidencia"; las personas se cuentan, nunca se nombran).

## Dónde está cada cosa

```text
.
├── prototipo-app/          el prototipo final (Vite + React): la Home que aprende, Mochi y el buscador con Mochi
├── rappi-ia/               conceptos, embeddings, búsqueda, capa de datos, motor multivertical, Mochi y API (comando `rappi-ia`)
├── rappi-scraper/          descarga del catálogo público → Postgres + pgvector (comando `rappi`; migraciones de toda la base)
├── dashboard-empresa/      panel de negocio (Vite + React; lee la API) y la página de presentación
├── presentacion/           la presentación del MVP sin conexión (app, panel y recorrido automático en un solo HTML)
├── docs/                   traspaso.md, arquitectura.md, contexto, diseño, decisiones, demo, instalación, despliegue, cambios y resultados (índice en docs/README.md)
├── deploy/                 despliegue en un servidor (compose, Caddy, roles, respaldos, timers) y macos/ (la demo desde un Mac)
├── infra/                  infraestructura como código en Oracle Cloud (Terraform, oci/)
├── Makefile, scripts/      `make mvp`, `make mvp-check`, `make presentacion` y revisiones del repositorio
├── .github/                CI (los cuatro subproyectos, `make mvp-check`, el stack de Docker, gitleaks), Dependabot y plantillas
└── CLAUDE.md               convenciones e invariantes del repositorio (para el equipo y para asistentes de código)
```

**Fuera del repositorio:** la base Postgres `rappi`, `rappi-scraper/data/` y `rappi-ia/data/`.

## Documentación

- **Para ingenieros que toman el proyecto:** [docs/traspaso.md](docs/traspaso.md) y [docs/arquitectura.md](docs/arquitectura.md).
- **Índice completo:** [docs/README.md](docs/README.md).
- **Decisiones con su porqué:** [docs/decisiones.md](docs/decisiones.md).
- **Historial de cambios desde el 25-10-2026:** PR por PR y con sus migraciones en [docs/cambios.md](docs/cambios.md).
- **Contribuir y seguridad:** [CONTRIBUTING.md](CONTRIBUTING.md) y [SECURITY.md](SECURITY.md).

## Autor y licencia

Yung Chung ([yungzyx](https://github.com/yungzyx)) y el equipo Rappitouille, programa dLab (2026).

Todos los derechos reservados, con permiso de uso, copia y modificación internos para Rappi S.A.S. y sus filiales: ver [LICENSE](LICENSE). El repositorio incluye capturas, marcas y contenido de Rappi y de sus comercios, que pertenecen a sus dueños.
