# Panel de negocio (demo)

> **Parte del MVP.** `make mvp` lo levanta junto a la API y la app, y lee la API (`/analytics`). Con la fuente **Simulados** muestra la mecánica del panel; con la fuente **Prototipo**, lo que la gente hizo en la app (ofertas de Mochi por momento, búsquedas sin resultado, a quién invitar a volver), siempre rotulado "uso del MVP, pocas personas: no es evidencia".

> Prototipo del programa dLab desarrollado junto con Rappi Chile: no es un producto oficial de Rappi, y el encabezado del panel lo dice. Las marcas pertenecen a sus dueños.

Panel para dos públicos de Rappi: la **gerencia general** (crecimiento, retención y venta cruzada entre verticales) y **RappiAds** (a quién ofrecer qué, en qué momento y con qué resultado). Se ordena en cuatro preguntas, cada una con su cifra, su comparación y una acción sugerida cuando los datos la sostienen (con los simulados, la de Mochi no da cifra ni acción):

1. **¿Dónde está la venta cruzada?** La tabla de combinaciones que compartió Rappi: cuántos usuarios están en cada combinación de verticales y cuánto más vuelve la combinación con un grupo más.
2. **¿A quién estamos perdiendo?** Personas en riesgo y perdidas según su propio ritmo, a cuántas invitar a volver y qué pedían.
3. **¿Funciona lo que ofrece Mochi?** Ofertas por momento, sugerencias entre verticales, servicios sin catálogo, el motor contra una regla simple y qué se ve y qué se toca en las listas.
4. **¿Qué buscan y no encuentran?** Búsquedas sin resultado con su tendencia, la demanda agrupada con su acción, lo que sube y dónde hay poco surtido.

Lo que no responde a una de esas preguntas no está en el panel; el porqué del diseño está en [docs/decisiones.md](../docs/decisiones.md#datos-simulados-y-panel). Las definiciones de cada métrica vienen de [docs/diseno-ia.md §5](../docs/diseno-ia.md#5-panel-para-la-empresa-vale-la-pena). Los datos salen de la API de [`rappi-ia`](../rappi-ia/).

> **Usuarios, eventos y pedidos SIMULADOS.** Se generan con `rappi-ia/src/rappi_ia/events/synth.py` (3.000 usuarios × 26 semanas, semilla 7, `source = 'synthetic'`) y supuestos explícitos. El panel **muestra la mecánica, no evidencia**. Por ejemplo, el simulador asume que quien usa más verticales se va menos, así que esa relación aparece por construcción. La tabla de Rappi sí es un dato real (agregado, cohortes de enero a junio de 2026), y es una correlación, no un efecto.

El panel lo dice siempre:

- una etiqueta ámbar bajo el título de cada página ("Datos simulados: no son evidencia" o "Datos del prototipo: …"; no queda fija al bajar: en una sección larga, lo que sigue a la vista es la insignia de su título);
- una insignia de procedencia en cada sección y en cada pregunta del Resumen ("Simulado", "Prototipo" o "Dato de Rappi");
- con la fuente del prototipo, el rótulo "uso del MVP, pocas personas: no es evidencia" en cada sección que la usa.

Las fuentes nunca se mezclan: cada respuesta se valida contra la fuente pedida.

La carpeta trae además una página de presentación de la propuesta (`presentacion.html`, en la misma raíz de Vite): problema, propuesta, la red que el catálogo ya comparte entre verticales (`public/presentacion/mapa-multivertical.html`, copia de `docs/mapas/` tras correr `rappi-ia multivertical`), arquitectura y resultados, pensada para abrirla antes del panel. Con el servidor de desarrollo arriba está en `http://localhost:5175/presentacion.html`.

## Cómo correrlo

Desde la raíz del repositorio:

1. Levantar la API de `rappi-ia` y esperar a "Application startup complete" (carga los modelos al arrancar). El panel la busca por defecto en el mismo host desde el que se abrió la página, puerto 8000 (`http://localhost:8000`):

   ```bash
   cd rappi-ia
   make serve
   ```

2. En otra terminal, levantar el panel:

   ```bash
   cd dashboard-empresa
   npm ci
   npm run dev          # http://localhost:5175
   ```

La URL de la API se cambia con `VITE_API_URL`, por ejemplo `VITE_API_URL=http://localhost:8001 npm run dev` o en `.env.local`. La API ya acepta peticiones desde `localhost:51xx` (CORS). Desde el iPhone (`make mvp LAN=1`) no hace falta configurar nada: busca la API en el mismo host. En el build de producción, sin `VITE_API_URL`, la busca en `/api` (el mismo origen); `PANEL_BASE=/panel/` lo construye para servirlo bajo una subruta. En un servidor el panel es opcional: se construye en `/panel/` con `WITH_PANEL=1` y necesita `API_ENABLE_ANALYTICS=1`, porque en producción `/analytics` viene apagado ([docs/despliegue.md](../docs/despliegue.md)).

**Sin la API** el panel funciona con datos **simulados**: cada consulta que falla, o que tarda más de 30 s, cae a la respuesta guardada en `src/fixtures/sin-conexion/`. Esas respuestas salen de `npm run fixtures` (ver abajo) sobre `rappi_staging`, con las 3.000 personas simuladas, aunque no todas pertenecen a la misma foto: 17 son del 04-11-2026 ([simulados del 04-11](../docs/resultados/simulados-2026-11-04.md)), `experimentos.json` es del 13-11 (antes de los simulados con grupo de control: sin conexión, las hipótesis salen "sin grupo de control"), `audiencias.json` y `verticales.json` son del 25-11, y `guardias.json` está hecho a mano (los simulados no pasan por las guardias). Por eso algunas cifras no calzan entre sí (las 280 personas en riesgo de `kpis.json` contra las 267 de la audiencia "en riesgo con algo que pedía"); una sola `npm run panel:snapshot` seguida de `npm run fixtures` las vuelve a alinear. Cada archivo trae su `guardado` (`origen` y `fecha`), y el aviso "Modo sin conexión (datos guardados)" lo cita, además de decir qué consultas fallaron y por qué. La tabla de Rappi viene en la misma respuesta de combinaciones, así que también se ve sin conexión.

Con la fuente **Prototipo** no hay respaldo: el uso del MVP solo se ve con la base viva, y sin la API las cifras guardadas serían de un recorrido de prueba, no de nadie. El aviso de arriba lo dice una sola vez ("Sin conexión con la API"), con un botón *Reintentar*; cada bloque queda en "Sin conexión con la API", sin otro aviso ni botón, y la fecha de corte dice "sin conexión".

**Datos nuevos.** Cada consulta se pide una vez por fuente y queda en memoria mientras la página esté abierta (`/analytics/weekly` tarda varios segundos). El botón *Actualizar*, junto a la fecha de corte, vuelve a pedir solo la fuente elegida: así se ve lo que se acaba de hacer en el prototipo sin recargar la página.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo en el puerto 5175 |
| `npm test` | Tests (Vitest + Testing Library, sin red: usan `src/fixtures/`) |
| `npm run lint` | ESLint (reglas de React Hooks 7) |
| `npm run format:check` | Revisa el formato con Prettier sin cambiar nada (lo que corre el CI); `npm run format` lo arregla |
| `npm run build` | Build de producción en `dist/` |
| `npm run fixtures` | Guarda en el repo las respuestas simuladas de la última foto de `npm run panel:snapshot`: las de `src/fixtures/sin-conexion/` (lo que se ve sin la API) y los ejemplos `*.synthetic.json` de los tests. Correrlo tras `make synth` o una actualización del catálogo, después de grabar la foto. El uso del prototipo no se guarda (lleva lo que hizo la gente). Los ejemplos de las métricas de `CONTRACT_METRICS` (`src/lib/metrics.js`: ofertas, búsquedas sin resultado, combinaciones, motor, volver, CTR por posición, embudo, Pro, presencia, experimentos, verticales, audiencias y guardias) no pasan por aquí: los escribe `make contract` en `rappi-ia/` (con su simulación chica) y el CI falla si quedan desactualizados; un test compara esa lista con la de `rappi-ia/tests/integration/test_contract.py` |
| `npm run screenshots` | Regenera `docs/screenshots/` con el Chrome instalado y un Vite propio en el 5198 (con `VITE_API_URL`, contra otra API: las de este README se tomaron el 25-11-2026 contra una API sobre `rappi_staging`) |
| `npm run panel:snapshot` | Graba las respuestas que lee el panel (solo GET) desde una API sobre una copia de la base, en `snapshot/panel.json` (ignorada en git). La usan `npm run fixtures` y el [panel en un solo HTML](#panel-en-un-solo-html) |
| `npm run panel:html` | Arma `dist-html/Panel de negocio (demo).html`: el panel con esas respuestas adentro, que abre con doble clic sin la API ni internet |
| `npm run panel:snapshot:fixtures` | Arma `snapshot/panel.json` desde los ejemplos de `src/fixtures/` (sin API), para probar `npm run panel:html` (lo hace el CI). No pisa una foto grabada |

Tests: las cifras vigentes están en [README.md#resultados](../README.md#resultados) (fila "Tests"). CI en GitHub Actions: lint, tests y build.

## Vistas

Desde 1200 px, la barra lateral lleva la marca y el tema, la fuente de usuarios y eventos (**Simulados** o **Prototipo**, lo hecho en `prototipo-app`) y las cuatro vistas; en pantallas más angostas, la marca y la fuente van arriba y las vistas en una tira fija. Cada página tiene su título y, debajo, una etiqueta ámbar que indica la fuente elegida y recuerda que no es evidencia, con "¿Qué es real?" a demanda. Luego muestra de dónde salen los datos ("API en vivo", "Datos guardados", "API sin conexión", "Foto grabada" o, con una foto armada con los ejemplos de los tests, "Foto de ejemplos"), la fecha de corte, el botón "Actualizar" y, si la vista tiene varias, sus subpestañas (una pregunta por pantalla).

La vista, la fuente y la subpestaña quedan en la URL (`?vista=clientes&fuente=prototipo&seccion=pro`; la primera subpestaña no se escribe), así que un enlace abre exactamente lo mismo; si la vista o subpestaña no existe, abre la primera. Cambiar de vista o de subpestaña deja una entrada en el historial: "atrás" y "adelante" del navegador (o el gesto del celular) vuelven a la vista anterior (con la guía abierta, al comienzo de su contenido; sin ella, el navegador repone donde estaba la página en esa entrada), y "atrás" desde la primera sale del panel. La fuente no es navegación: reescribe la entrada actual y "atrás" la deja como está. Las definiciones van a demanda (el botón ⓘ junto a cada título, que se cierra con Escape o al tocar fuera); lo que siempre se ve es la cifra, su unidad y su salvedad en una línea. Ningún pedido cancelado cuenta en las cifras (migración 051). El encabezado indica de qué fecha son los precios ("Precios de Rappi Chile del … al …", el `catalogo` de `/catalog/home`; en el panel en un solo HTML, el de su foto); sin la API no lo muestra, porque los datos guardados no son del catálogo.

### 1. Resumen

Dos subpestañas: **Resumen** (el estado del piloto, qué cambió, cómo va y qué decidir) y **Por vertical** (la ficha de las verticales).

Arriba de todo, el enlace a "Las tres hipótesis" de Experimentos y, en el mismo vidrio, el **estado del piloto**: cuánto lleva cada hipótesis del mínimo de personas que pide el plan para poder concluir, contado por el grupo que va más atrás ("34 % del mínimo · 300 de 871 en control"). Si la API trae el ritmo de asignación (`ritmo`: personas asignadas por semana a cada grupo, promedio de las últimas 4 semanas completas), dice además cuántas semanas de asignación faltan, como piso, y el plazo que viene después ("al menos 16 semanas más de asignación, y después el mes siguiente completo"). Cuenta contra las personas ya asignadas, aunque todavía no cumplan su plazo; si ya hay tantas como pide el mínimo, dice que solo falta ese plazo. Es un piso porque no toda persona asignada cuenta para cada hipótesis. La H3 avanza con respuestas y no se estima. Con los simulados no hay piloto: una línea dice que su avance se ve con el uso del MVP (sus grupos los pone el generador, igual que "Simulado: sin veredicto" en las hipótesis). Con el prototipo y un grupo sin personas lo dice: todavía no hay qué medir. Con el grupo de control apagado pero grupos de antes, muestra su avance con una línea que dice que no entran personas nuevas, sin semanas de asignación. Los mínimos y el ritmo los calcula la API (`/analytics/experimentos`).

**Qué cambió:** hasta 4 cambios para mirar primero, de más a menos urgente: lo que empeora, lo que mejora y, en gris, la demanda que crece. Un indicador semanal entra si se movió 5 % o más (1 punto, si es una tasa) frente a hace 4 semanas; una búsqueda sin resultado o un concepto, si creció 20 % o más. No son cifras nuevas: son las del panel, ordenadas (`views/overview/changes.js`). El que tiene su detalle en otra vista lleva un botón "Ver".

**Por vertical** (`/analytics/verticales`): las verticales lado a lado, de más a menos personas. Cada una con sus personas con pedido y sus pedidos de 30 días (y el cambio contra los 30 anteriores), el abandono de los carros que tuvieron algo suyo, las búsquedas sin resultado y cuántos de quienes pidieron ahí en 60 días pidieron además en otra. Una tasa aparece desde 10 casos; una vertical con menos de 20 personas con pedido en 60 días no se muestra, aunque la columna sea de 30 días (privacidad: con pocas personas, Farmacia o Licores dirían demasiado) y el pie dice cuántas quedaron fuera.

**Qué decidir:** las cuatro preguntas, cada una en su tarjeta. Cada una trae su procedencia, la cifra que se mira primero, su contexto (una comparación o la tendencia de 4 semanas), una acción sugerida que sale de los datos y el enlace a su detalle:

- **Venta cruzada** (dato de Rappi): la combinación donde están más usuarios (hoy, solo Restaurantes) y cuánto más vuelve quien suma el grupo siguiente. Acción: que Mochi lo ofrezca como "vertical por probar" y medirlo contra un grupo de control.
- **A quién estamos perdiendo:** las personas en riesgo según su propio ritmo, con las perdidas como comparación. Acción: "¿Volvemos a…?" a quienes califican; fuera de la app, solo con consentimiento.
- **Mochi:** la aceptación de sus ofertas, con sus cuentas y el momento con mayor y menor aceptación (o, sin momentos, cuánto de lo aceptado llega a pedido). Acción: revisar el momento que no convierte, dar espacio al que más acepta o empujar la sugerencia que más se acepta (solo entre las de 50 o más mostradas y si se distingue de la siguiente con una prueba de dos proporciones, p < 0,05: si no, es ruido y no hay acción). Con los simulados, ni cifra ni acción: la aceptación es un supuesto del generador y no dice si Mochi funciona.
- Con la fuente del prototipo la acción se llama "Para revisar en el MVP": esos datos no son evidencia.
- **Búsquedas:** el % sin resultado de la última semana contra 4 semanas antes y lo que más falta. Acción: la que da la API para esa demanda; si es "sumar comercios", primero revisar el buscador (un sinónimo o una categoría que falta).

**Cómo va:** cinco indicadores en mosaico, con la serie semanal al lado. Personas activas, pedidos y abandono de carrito con su cambio contra 4 semanas antes y la tendencia de 12 semanas (la línea aparece desde 5 semanas completas); frecuencia (30 días) y el % que pide en 2 o más verticales (60 días), con lo que los explica. **Serie semanal:** las 27 semanas en una línea, un indicador a la vez (Personas activas, Pedidos, Abandono de carrito o Búsquedas sin resultado), con la semana parcial punteada (una semana está completa recién cuando llega el lunes siguiente: un corte el domingo la deja parcial) y un selector de período (todo, o las últimas 4, 12 o 26 semanas); *Ver tabla* muestra la serie completa. Las diferencias de tasas van en "puntos" (puntos porcentuales).

![Resumen: el estado del piloto, qué cambió, cómo va con la serie semanal y qué decidir](docs/screenshots/1-resumen-escritorio-claro.jpg)

*Datos simulados, salvo la tarjeta de venta cruzada (dato de Rappi): muestran la mecánica, no evidencia.*

### 2. Retención y venta cruzada

Para la gerencia. Cuatro subpestañas: Venta cruzada (`seccion` sin valor), Pro y sin Pro (`pro`), En riesgo (`perdiendo`) y Audiencias (`audiencias`).

- **Dónde está la venta cruzada:** las cifras de toda la tabla de Rappi (usuarios, cuántos vuelven al mes siguiente y pedidos por usuario) y la tabla como gráfico de pesas. Cada fila es una combinación (Solo Restaurantes, Restaurantes + Turbo…), con la parte de los usuarios que está ahí, cuántos vuelven al mes siguiente, cuántos vuelven entre quienes además usan el grupo siguiente que más retiene, la diferencia en puntos y los pedidos por usuario de una y otra. *Ver tabla* muestra la tabla completa de Rappi con su total. Debajo, barras con el % de los usuarios y el % de los pedidos de cada combinación. Es una correlación, no un efecto: quien pide mucho usa más verticales y además vuelve más.
- **Pro y sin Pro** (desde el 26-10): las personas con pedidos de cada grupo (`app_users.pro`, de `/analytics/pro`): pedidos de 30 días y por persona, cuántas volvieron a comprar, cuántas combinan verticales (60 días) y la retención de los días 61 a 120; un grupo con menos de 20 personas no se muestra. Cuatro facetas de barras (cada una con su escala desde 0) y su tabla. Es una comparación, no un efecto, y en los simulados la marca Pro es un supuesto del generador que sigue a su combinación de verticales: el panel lo dice. En la foto sin conexión (04-11) están los dos grupos, Pro (887 personas con pedidos) y sin Pro (1.404), todos simulados.
- **A quién estamos perdiendo:** en riesgo (el doble de su ritmo sin pedir, mínimo 21 días), perdidas (el triple, mínimo 45), cuántas califican para "¿Volvemos a…?" (por un concepto o por una vertical que dejaron) y a cuántas les toca "¿Repetimos?". Debajo, las personas que entrega la API (hasta 100, primero las personas en riesgo con más atraso) agrupadas por lo que más pedían, con cuántas aceptan avisos; la lista con id seudónimo queda a un clic. El concepto top nunca es sensible. En el panel en un solo HTML, la lista del prototipo no viaja: solo las audiencias por concepto (ver abajo).
- **Audiencias para campañas** (`/analytics/audiencias`): grupos de personas que cumplen una regla, para RappiAds o una campaña propia. Cada una con su regla, cuántas personas son, cuántas aceptan avisos (fuera de la app solo se les escribe a ellas) y qué ofrecerles. Son cinco: solo Restaurantes con hábito, en riesgo con algo que pedía, probó Turbo una vez, Pro que no combina y ya combina 3 o más (a esa, nada: no molestar). Una persona puede estar en más de una. Ninguna se arma con un concepto sensible ni por pedir en Farmacia o Licores, y una con menos de 20 personas no se muestra.

![Retención y venta cruzada, subpestaña Venta cruzada: las cifras de la tabla de Rappi, la escalera y las barras de usuarios y pedidos](docs/screenshots/2-clientes-escritorio-claro.jpg)

*Venta cruzada es toda dato de Rappi; Pro y sin Pro, En riesgo y Audiencias, simulados.*

### 3. Mochi y búsquedas

Para RappiAds. Tres subpestañas: Ofertas (`seccion` sin valor, con "¿Mochi molesta?" y "Lo que Mochi no ofreció" debajo), Listas y embudo (`listas`) y Búsquedas (`busquedas`); con la API, una cuarta, Juzgar la búsqueda (`juzgar`), que es una herramienta y no una métrica.

- **Lo que ofrece Mochi:** muestra ofertas mostradas, tasa de aceptación y cuánto de lo aceptado entre verticales llega a pedido. Debajo, a todo el ancho, van las **ofertas por momento**, cada una con una línea que indica dónde ocurre (en un plan, con el carro armado, antes de pagar, para el próximo pedido, cuando una búsqueda no encontró nada, para probar otro vertical, en la recompra, al volver a pedir, en un perfil de gusto, mientras llega otro pedido como OnTop de Turbo, al preguntarle o en "Para ti"). Por momento se muestran las rechazadas ("Ahora no" en el Carro; "Después" en Vertical por probar hasta el 25-11-2026 y en Recompra y Volver a pedir hasta el 14-11-2026, mientras estuvieron en un globo de la Home; "—" en los momentos sin ese botón; la oferta que se fue sola del globo no cuenta como rechazo), las abiertas (la vertical abierta desde el botón de la oferta, "Ver …" o "Abrir …", en Carro, Vertical por probar, Sin resultado y Perfil de gusto; no cuenta como aceptación) y los "¿Por qué?" abiertos.

  Lado a lado aparecen las **sugerencias entre verticales** que más se muestran ("212 de 944" aceptadas, la tasa y cuántas llegaron a pedido; incluyen lo que la persona pidió al preguntarle, y Mochi no propone alcohol por su cuenta) y los **servicios sin catálogo** (RappiTravel y RappiFavor: ofrecidos, abiertos y el gancho del catálogo aceptado). A todo el ancho va **el motor contra una regla simple** (próximo vertical contra el orden fijo, compra cruzada contra lo más pedido y el paso de la escalera contra la vertical que más se suma, en el tramo de prueba de su evaluación por fechas). Los pedidos que Mochi hizo solo, con el permiso de "Pedir por mí", van en una línea aparte: no son ofertas aceptadas. Se considera aceptada una oferta que se agregó al carro (también en la recompra, aunque su botón sea "Ver producto"). La tasa aparece desde 10 mostradas, o desde 10 aceptadas para lo que llega a pedido; antes, solo los conteos. El simulador no guarda el momento de la oferta: con los simulados el panel lo indica en una línea en su lugar, y agrega la salvedad de que la aceptación y la llegada a pedido son supuestos del generador (por eso el Resumen, con esa fuente, no da la cifra).
- **¿Mochi molesta?** (`/analytics/presencia`, últimos 30 días, como las personas activas del Resumen): cuántas personas activas tienen a Mochi oculto (su último cambio, `agent_visibility`, fue ocultarlo) y qué % son, cuántas veces lo ocultaron, cuántas lo silenciaron por hoy (personas, veces y su % de las activas; silenciar no cuenta como ocultar), cuántas lo trajeron de vuelta en Cuenta y cuántas veces explicó por qué movió los accesos de la Home (`vertical_reorder_shown`), a cuántas personas. Si muchas lo ocultan o lo silencian, Mochi molesta: hay que revisar cada cuánto habla y propone. La app no anota "¿Por qué?" ni "Entendido" del globo, así que no se cuentan. El simulador no genera estos eventos: con los simulados, un estado vacío que lo dice.
- **Lo que Mochi no ofreció** (`guardias`, `views/mochi/GuardBlocks.jsx`, `/analytics/guardias`): cuántos candidatos sacaron las guardias de ofertas (alcohol, +18, Farmacia, bebé y salud), por motivo y por momento, sin persona ni producto: muestra que Mochi no propone eso por su cuenta. Cuenta candidatos, no ofertas. Los simulados no pasan por las guardias: con ellos, un estado vacío que lo dice.
- **Qué se ve y qué se toca:** de lo que cada lista de la app dejó a la vista (al menos la mitad en pantalla), el CTR por posición (`/analytics/ctr-posicion`) y el embudo por sesión: vio una lista → tocó algo → agregó al carro → pidió (`/analytics/embudo-sesion`), los dos en barras con su tabla. El primer lugar se toca más también por estar primero: es el sesgo que hay que descontar antes de comparar órdenes. Sale de las impresiones registradas (migraciones 047 y 048): sin ellas, la tabla queda vacía.
- **Qué buscan y no encuentran:** la demanda no satisfecha agrupada por concepto y vertical (5 o más personas), con su crecimiento, dónde existe y la acción sugerida; si ninguna llega a ese mínimo (lo normal con el prototipo), las búsquedas sin resultado por vertical y concepto, nunca con el texto que escribió cada persona. Junto a las cuentas, el **abandono de búsqueda** (`abandono` en `/analytics/unmet`): las búsquedas que no terminaron en ningún toque ni en otra búsqueda con toque en 2 minutos, con cuántas se salvaron al reformularlas; el % aparece desde 10 búsquedas. Al lado, **lo que sube** (señales de interés, 4 semanas contra las 4 anteriores, con "sin oferta" si además es demanda no satisfecha) y **poco surtido** (más personas buscando que ítems en la muestra pública).

- **Juzgar la búsqueda** (`juzgar`, `views/mochi/JudgeSearch.jsx`): el juicio de personas que le falta a la evaluación de la búsqueda. Muestra los 200 pares (consulta, resultado) de la muestra de `rappi-ia/src/rappi_ia/eval/planilla-busqueda-ids.json` de a uno, en un orden barajado fijo y a ciegas: la consulta, la vertical y lo que se mostró (nombre, presentación, categoría, tienda o local, precio y foto), sin la posición, el método ni lo que dijo el juez por concepto o el LLM. Tres botones grandes, **Sirve**, **A medias** y **No sirve** (teclas 2, 1 y 0; nunca mientras se escribe en un campo), más Anterior y Saltar; cada juicio se guarda al tocar (`PUT /analytics/juicio-busqueda/pares/{id}`) y el avance (n de 200) queda en la base, así que se retoma donde quedó. Antes pide un rótulo de juez, como "J1", que separa a dos personas que juzgan: nunca un nombre ni un correo (de 1 a 16 letras, números, - o _; vacío no vale, porque dos personas sin rótulo se pisarían los juicios; se recuerda en el navegador). Mientras se guarda un juicio, Anterior y Saltar esperan: el avance y un error quedan en el par que se guardaba. La muestra guarda solo el id del resultado: la tarjeta lo muestra como está hoy en el catálogo de la base, y lo dice ("y le mostramos (como está hoy en el catálogo)"). No depende de la fuente: es el catálogo real. Un par cuyo producto ya no está en la base no se puede juzgar y se cuenta aparte. El κ sale con `rappi-ia eval-human --desde-base` ([rappi-ia/README.md](../rappi-ia/README.md)). En el panel en un solo HTML la subpestaña no aparece: no hay API y nada se escribe.

`make mvp-check` abre esta vista (la subpestaña Ofertas) con la fuente del prototipo (puerto 5185) y comprueba que "Ofertas del agente por momento" muestra lo que dejaron las revisiones anteriores (qué revisa, en [docs/instalacion.md](../docs/instalacion.md#5-el-mvp)).

![Mochi y búsquedas, subpestaña Ofertas: las cifras, sugerencias entre verticales, servicios, el motor y si Mochi molesta](docs/screenshots/3-mochi-escritorio-claro.jpg)

*Datos simulados: muestran la mecánica, no evidencia.*

### 4. Experimentos

Desde el 31-10. Los experimentos del MVP (`/analytics/experimentos`, migración 047), con la fuente elegida: las poblaciones nunca se mezclan. Desde el 13-11, en el orden que pidió Rappi: primero las tres hipótesis del piloto, después la adopción y el apagado de Mochi, la satisfacción y el esfuerzo (desde el 14-11) y al final la mecánica (el detalle, en [docs/plan-piloto.md](../docs/plan-piloto.md#qué-hace-hoy-el-mvp)).

Entre paréntesis, el id del título de cada sección (Experimentos tiene una sola subpestaña, así que `?seccion=` no cambia lo que se ve: el id sirve para enlazar el título).

- **Las tres hipótesis** (`hipotesis`, `views/experiments/Hypotheses.jsx`): tres tarjetas de igual estructura, una al lado de la otra desde 960 px de sección y una debajo de la otra más angosto. **H1, retención M+1** (meta +2 puntos), **H2, frecuencia y Restaurantes → Turbo** (pedidos por persona en 30 días y, de los clientes de Restaurantes, la parte que pide en Turbo en 28 días; meta +10 % relativo sobre el control) y **H3, "¿Encontraste lo que buscabas?"** (el % de "Sí", sin umbral: la diferencia con su intervalo y la prueba a una cola). Con los dos grupos con personas, cada tarjeta trae una tabla corta (tratamiento, control y la diferencia), su estado ("No es concluyente" bajo el mínimo; con el mínimo, lo que dice el intervalo, o el p de una cola en la H3; con los simulados, "Simulado: sin veredicto", sin intervalo y con un aviso de que la diferencia la pone el generador) y el tamaño de la muestra. Sin grupos (con `OFFERS_CONTROL_PCT` en 0, lo de hoy), el valor de toda la población de la fuente, rotulado "Sin grupo de control: describe, no mide un efecto", y cómo encender el control. Una respuesta sin las hipótesis (una foto grabada antes del 13-11) lo dice en vez de caerse.
- **¿Cuánto vale la meta?** (`valor-meta`, `views/experiments/GoalValue.jsx`; la lógica, pura y con tests, en `goalValue.js`): traduce las metas a margen con el método del gerente (pedidos de más × valor del pedido × margen por pedido, mes a mes). Quien presenta escribe sus supuestos: usuarios activos al mes, retención base, pedidos por usuario, valor promedio del pedido y margen por pedido; para la H2, los clientes de Restaurantes y el % que hoy compra en Turbo; las metas (+2 puntos y +10 % relativo, editables), la cobertura (por defecto 100 %) y, si quiere, el costo de implementación y el mensual.

  Arriba aparece una línea con el margen del primer año de cada meta. La H1 trae los retenidos, pedidos y margen de más del primer mes y dos lecturas: **techo** (+Δ % de usuarios cada mes, compuesto, y ninguno se va: en el mes k, usuarios × cobertura × ((1 + Δ)ᵏ − 1), el modelo del gerente; con +2, el 26,8 % de los usuarios en el mes 12) y **prudente** (después se van a la tasa normal de fuga, 1 − retención base), con los retenidos del mes 12, el margen del primer año y, con costos, el mes en que se recupera la inversión (o "no se recupera en 36 meses"; mientras un costo esté mal escrito, no se muestra: nunca cuenta como 0). La H2 muestra los clientes nuevos en Turbo (un pedido de Turbo al mes cada uno) y su margen. Cada fórmula está en la ayuda de su bloque, rotulado "Con tus supuestos: no son datos del panel ni evidencia" y "la meta solo vale … si el grupo de control la confirma". **Los campos parten vacíos: ninguna cifra de Rappi vive en el repositorio**, ni en los tests (números redondos inventados). Lo escrito no va a la API: queda en `sessionStorage` de la pestaña (para no perderlo al cambiar de vista) hasta cerrarla o tocar "Borrar". Corre por completo en el navegador, así que funciona igual en el panel en un solo HTML. Montos sin símbolo: en la moneda que escriba la persona; decimales con coma.
- **Adopción y apagado** (`adopcion`): por grupo, quienes usaron a Mochi desde su asignación (buscaron o preguntaron en su buscador, o aceptaron una oferta suya), quienes lo tienen oculto y quienes lo silenciaron por hoy (en control, 0 por diseño: tiene a Mochi apagado); sin grupos, el % de las personas activas de 30 días.
- **Satisfacción y esfuerzo** (`satisfaccion`, `views/experiments/Satisfaction.jsx`; desde el 14-11): cuatro tarjetas con la estructura de las hipótesis, de a dos desde 640 px de sección, las cuatro en una fila desde 1200 px y una debajo de la otra más angosto. **Encontró lo que buscaba** (el "Sí" de la P1, el mismo número de la H3), **Fue fácil encontrarlo** (el "Sí" de la P2, "¿Fue fácil encontrarlo?", tras un "Sí" o un "En parte"), **Confía en Mochi** (el promedio de la P3, de 1 a 5; solo tratamiento, sin comparar) y **Pedidos bien calificados** (la parte de los pedidos calificados con 4 o 5 estrellas en el seguimiento). Por grupo, cada una con su n, la diferencia y su estado como la H3 (desde 100 por grupo, con su intervalo y la prueba a una cola; antes, "No es concluyente"; con los simulados, "Simulado: sin veredicto" y un aviso). Sin grupos, la cifra de toda la fuente, rotulada "Sin grupo de control: describe, no mide un efecto". Lee `encuesta`, `satisfaccion` y `poblacion.satisfaccion` de `/analytics/experimentos`; una respuesta grabada antes del 14-11 dice que no la trae.
- **La mecánica** (`experimentos`): una tabla por experimento, con sus variantes: personas asignadas, cuántas tienen pedido (y su %) y las verticales por persona con pedido, todo desde que se asignó la variante. Cada experimento dice si es al azar y cómo leerlo:
  - **Modo de la app** (propuesta o "Rappi hoy"): lo elige quien presenta la demo, así que lleva el rótulo "describe, no mide efecto".
  - **Grupo de control: Mochi apagado** (al azar, con `OFFERS_CONTROL_PCT`; desde el 14-11-2026 el control no tiene a Mochi: sin la mascota, sus ofertas ni su buscador, con "Para ti" y el orden de la Home, [plan de piloto](../docs/plan-piloto.md#el-control-mochi-apagado)): además, las ofertas de los momentos que Mochi propone solo (mostradas al tratamiento, retenidas al control), las personas expuestas (con una oferta desde su asignación, y su % del grupo; se cuentan igual en los dos grupos, con lo que anota la API de lo que la app pide en los dos), las aceptadas y los pedidos después de la primera oferta. Arriba de la tabla, el tamaño de cada grupo junto al que haría falta para medir +2 puntos de retención M+1 (la meta de la H1; el de +5, como referencia en la ayuda), y el aviso de que con menos personas la diferencia no es concluyente. Debajo, en la cohorte con su mes siguiente completo, la retención M+1 y la parte que suma una vertical nueva en 28 días, por grupo y con la diferencia entre ellos; el intervalo de 95 % aparece solo cuando cada grupo llega a ese mínimo ([plan de piloto](../docs/plan-piloto.md)) y nunca con los simulados (la diferencia la pone el generador: va sin intervalo ni veredicto, como en las hipótesis). Con `OFFERS_CONTROL_PCT` en 0 (lo de siempre) nadie tiene variante: un estado vacío dice que está apagado y cómo encenderlo.

El simulador pone a todas sus personas en la propuesta y, desde el 14-11-2026, también las reparte en el grupo de control (la mitad, con su propio porcentaje), con la pregunta in-app y ocultar y silenciar en una parte chica del tratamiento. Las diferencias entre los grupos simulados son supuestos puestos a mano en el generador, no resultados ([capa de datos](../docs/capa-de-datos.md#datos-simulados-y-datos-reales)).

![Experimentos con los simulados: las tres hipótesis con tratamiento y control, ¿Cuánto vale la meta? con los campos vacíos, Adopción y apagado y la mecánica](docs/screenshots/4-experimentos-escritorio-claro.jpg)

*Datos simulados: los dos grupos y sus diferencias salen de supuestos del generador; muestran cómo se lee cada hipótesis, sin veredicto.*

Todas las vistas tienen versión móvil (sin scroll horizontal; las tablas pasan a tarjetas) y tema claro y oscuro: sigue al sistema y se puede fijar con el botón o con `?tema=claro` u `?tema=oscuro` en la dirección (p. ej. el QR de una presentación: `/panel/?tema=claro`).

<p>
  <img src="docs/screenshots/1-resumen-movil-claro.jpg" alt="Resumen en móvil" width="260" />
  <img src="docs/screenshots/2-clientes-escritorio-oscuro.jpg" alt="Retención y venta cruzada (Venta cruzada) en tema oscuro" width="520" />
</p>

*Resumen en móvil y Retención y venta cruzada en tema oscuro.*

## La guía (`/panel/tutorial`)

Para quien llega por el QR de la presentación: `dlab-mvp.com/panel/tutorial` abre el panel en claro (sin guardarlo como su elección) con una guía de 8 pasos que instruye y deja navegar: no mueve el panel. Después de presentar la fuente de datos, cada paso dice qué tocar y hasta dónde bajar, con los nombres que se ven (bajo 640 px, "Clientes" arriba; hasta 1199 px, "Retención y venta cruzada" arriba; desde 1200 px, a la izquierda: los cortes, en `src/lib/breakpoints.js`, son los del CSS y un test lo revisa). Si la sección está en otra subpestaña, nombra primero la vista (Toca "Mochi" arriba, luego "Búsquedas"…), también si la persona ya está en ella: tocarla vuelve arriba, donde están las subpestañas. Cada paso trae una línea de qué muestra la sección: "Cómo va", "Qué decidir", la venta cruzada, lo que ofrece Mochi, lo que buscan y no encuentran y las tres hipótesis. Cuando el título de la sección se ve entero sobre la tarjeta, la guía la marca, dice "¡Bien!" y deja a la vista lo que muestra la sección hasta que la persona toca "Siguiente"; si la persona pasó de largo, dice "Sube hasta". Una sección que ya estaba a la vista al empezar el paso no lo salta: cuenta si la persona se desplaza o tras unos segundos (con "Atrás", solo si se va y vuelve). "Llévame" es el atajo: abre la vista y llega a la sección. El último paso pide cambiar la fuente a "Prototipo"; hecho eso, quedan "Terminar" y "Probar la app" (`/tutorial`, solo con el panel bajo `/panel/`, como en el sitio). Cada paso recuerda qué tan lejos están las cifras de ser evidencia: de ejemplo con "Simulados" (en las hipótesis, que la diferencia la pone el generador de datos y puede salir positiva o negativa), pocas personas con "Prototipo". La tarjeta va abajo en el celular (hasta 45 % del alto; en una pantalla de 560 px de alto o menos, más compacta, sin los puntos del avance y hasta la mitad) y en la esquina en pantalla ancha; si el texto no cabe, se desvanece abajo mientras haya más; la página se desplaza y se toca igual detrás. La dirección queda en `/panel/` (sin una entrada más en el historial) y una recarga sigue en el mismo paso; "atrás" en el navegador cambia la vista, no el paso; el botón "Guía" del encabezado la retoma en el paso donde la persona salió o, si la terminó, la empieza de nuevo. No toca los datos (a diferencia de "Ver cómo funciona"). Código en `src/tutorial/` (la llegada, en `useArrival.js`).

## Panel en un solo HTML

"Panel de negocio (demo).html" es el panel en un archivo que abre con doble clic, sin la API ni internet, y funciona como el de verdad: las cuatro vistas, las dos fuentes, los enlaces del Resumen, las tablas con "Ver tabla" y "Ver las N", y el tema claro u oscuro, todo con las respuestas de la API grabadas adentro (con las fuentes y los íconos). Se arma en dos pasos, desde una API propia sobre una **copia** de la base (`rappi_staging`), nunca sobre `rappi` ni en el puerto 8000:

```bash
cd rappi-ia
DATABASE_URL=postgresql:///rappi_staging HF_HUB_OFFLINE=1 API_PREWARM=0 .venv/bin/python -m uvicorn rappi_ia.api.app:app --host 127.0.0.1 --port 8020
```

```bash
cd dashboard-empresa
PANEL_API_URL=http://127.0.0.1:8020 npm run panel:snapshot
PANEL_HTML_COPY="$HOME/Desktop/Panel de negocio (demo).html" npm run panel:html
```

`panel:snapshot` solo pide (GET) las métricas de `src/lib/metrics.js` con las dos fuentes y se niega al puerto 8000 y a hosts de otro equipo. La API no dice sobre qué base corre: el nombre que muestra el archivo es el que declara `PANEL_SNAPSHOT_BASE` (por defecto, `rappi_staging`), y quien graba responde por él. `panel:html` construye el modo `panel-html` (las respuestas llegan por el módulo `virtual:panel-snapshot` de `vite.config.js`; en la app normal ese módulo vale `null`, así la foto nunca entra en `dist/`) y mete el JS, el CSS, el tema y el ícono en el HTML (~0,5 MB).

Se ve todo lo del panel con las dos fuentes, los rótulos de procedencia de siempre y, arriba del contenido (no queda fijo al bajar), el aviso "Foto de demostración" con la fecha (la base de donde salió va en el pie). Una foto armada con `npm run panel:snapshot:fixtures` lo dice en su lugar: "Foto de ejemplos" en el aviso, el estado, el pie y el título del archivo. El archivo se comparte suelto, así que no lleva datos por persona del prototipo: al armarlo (`src/lib/shareable.js`), la lista de riesgo del prototipo queda solo con lo que cuentan sus audiencias (estado, concepto top y si acepta avisos), sin id, perfil, ritmo ni días, y En riesgo dice que no trae la lista de personas; tampoco viajan las listas de las audiencias. Una foto grabada antes del 31-10 no trae los experimentos: la pestaña lo dice hasta la próxima `npm run panel:snapshot`.

**"Ver cómo funciona".** Un botón abajo a la derecha abre un recorrido corto de una persona nueva en el prototipo: Mochi le ofrece el kit "Carrete" (momento "Plan"), lo acepta, paga el pedido, busca algo que no hay y oculta a Mochi. Cada paso suma ese evento a las respuestas grabadas de la fuente del prototipo, en memoria (`src/demo/tour.js`), y lleva a la sección que cambia: "Plan" suma una mostrada y después una aceptada, la frecuencia de 30 días cuenta el pedido, "Qué buscan y no encuentran" suma una búsqueda sin resultado y "¿Mochi molesta?" suma una persona que lo ocultó. La tarjeta dice siempre "Demostración: eventos de ejemplo sobre la foto grabada, no son datos reales", y al cerrarla todo vuelve a la foto. Mientras dura, bajo el título se suma una segunda etiqueta, "Demostración: las cifras traen eventos de ejemplo, no son datos reales.", y cada sección del prototipo dice además "con eventos de ejemplo de la demostración: no son datos reales". Solo entra en este armado (se decide por el modo `panel-html`, como `VITE_OFFLINE_DEMO` en la app): el panel con la API no la trae. Escape la cierra.

No se puede: actualizar (no hay API; el botón no aparece), ver la presentación de la propuesta (no viaja en el archivo) ni ver nada más nuevo que la foto.

## Cómo se lee

- **Cada número con su contexto.** Una comparación (la combinación siguiente, las perdidas, la regla simple), la tendencia de 4 semanas o lo que lo explica. La aceptación de las ofertas y de las sugerencias, el abandono de búsqueda y las tasas de la ficha por vertical aparecen desde 10 casos en su denominador; antes, solo las cuentas. Los indicadores de "Cómo va" y la serie semanal muestran su tasa con cualquier denominador. Rojo solo para lo que empeora y verde para lo que mejora, siempre con flecha y texto; la demanda que crece va en gris, porque no es un resultado bueno ni malo.
- **Vidrio líquido.** Las superficies son translúcidas y flotan sobre un fondo de luz naranja: la barra lateral, los paneles, los indicadores y los botones desenfocan lo que tienen detrás, con un brillo fino arriba y una sombra suave. En el Resumen, los 5 indicadores van en mosaico junto a la serie semanal y las 4 preguntas, cada una en su tarjeta. Con `prefers-reduced-transparency`, o en un navegador sin `backdrop-filter`, el vidrio se vuelve opaco. Los tokens y sus reglas están en `src/styles/tokens.css`.
- **Color con significado.** El naranja Rappi es la marca: el logo, la luz del fondo, la vista y la subpestaña activas, el botón que lleva a las hipótesis, la serie principal de cada gráfico y el punto "después" de la escalera; no indica estado ni magnitud en las tablas. La segunda serie va en un neutro (3:1 o más con el fondo en los dos temas; con la primera, 3:1 en claro, y siempre con su rótulo y su leyenda, nunca solo por color). El texto blanco va sobre un naranja más oscuro (4,5:1). El ámbar es solo la etiqueta de procedencia, bajo el título. Lo simulado y lo del prototipo llevan un rótulo gris en su sección; "Dato de Rappi" va sólido, así lo real es lo único que resalta.
- **Todo valor se puede leer sin el gráfico, y llevarse.** Cada panel con tabla permite descargarla en CSV (el botón *CSV* de su cabecera: las mismas filas y el mismo texto que se ven, todas sus tablas si tiene más de una, cada una bajo su título, con `;` y BOM para abrirla en una planilla en español). Arriba de la tabla figura de dónde salen sus cifras: la fuente de su bloque o sección ("Datos simulados: no son evidencia", la del prototipo, más "Demostración" con eventos de ejemplo, o "Dato de Rappi") y, con datos de personas, la línea de estado de la página (API en vivo, datos guardados o foto, y la fecha de corte); el nombre del archivo lleva la fuente (`serie-semanal-simulados.csv`). La lista de una audiencia, bajada o copiada, trae la fuente en cada fila. Cada gráfico tiene su tabla (*Ver tabla*): la de la serie semanal, las barras y las facetas está siempre en el DOM para el lector de pantalla, y la escalera incluye su descripción fila por fila.
- **Accesibilidad.** Pestañas accesibles (← → y ↑ ↓, Inicio y Fin; en el teléfono, con nombres cortos: Resumen, Clientes, Mochi y Experimentos); las subpestañas son botones con `aria-current` (el foco queda en el botón); los enlaces del Resumen abren la subpestaña y llevan el foco al título de la sección; las ayudas se abren con Enter y se cierran con Escape; bajo 900 px las tablas pasan a tarjetas; respeto de `prefers-reduced-motion`.

## Estructura

```text
src/
├── App.jsx                 vistas y subpestañas, fuente, enlaces a una sección
├── presentacion.js         página de presentación de la propuesta (con presentacion.html y public/presentacion/)
├── lib/                    api.js (API, respaldo y foto), metrics.js (lo que lee el panel), agentName.js (el nombre visible del agente), format.js (es-CL), labels.js, hooks
├── components/             tabla, panel, ayuda (Help), salvedad (Caveat), insignias, cifras, estados vacío/carga/error
│   ├── charts/             chispa, LineChart (serie semanal) y BarRows (barras), sin librerías
│   └── shell/              marca, cabecera de página, selector de fuente, tema, vistas y subpestañas
├── views/
│   ├── overview/           Resumen: las 4 decisiones (decisions.js) y cómo va (weekly.js)
│   ├── customers/          Retención y venta cruzada: la escalera (ladder.js) y el rescate (audiences.js)
│   ├── mochi/              Mochi y búsquedas: ofertas (offers.js), motor (motor.js) y demanda (demand.js)
│   └── experiments/        Experimentos: las tres hipótesis y la adopción (Hypotheses.jsx, hypotheses.js), cuánto vale la meta (GoalValue.jsx, goalValue.js) y una tabla por experimento (etiquetas en experiments.js)
├── demo/                   "Ver cómo funciona" (solo en el panel en un solo HTML): el recorrido (tour.js) y su tarjeta
├── tutorial/               la guía de /panel/tutorial y del botón "Guía": los pasos (steps.js) y su tarjeta
├── fixtures/               respuestas de ejemplo de la API para los tests; sin-conexion/, las que se ven sin la API
├── styles/                 tokens, estilos globales y shared.css (marca y pie, compartidos con la presentación)
└── test/                   API falsa para los tests de render
scripts/                    panel-snapshot.mjs (la foto de la API), fixtures-snapshot.mjs (la foto chica que usa el CI), update-fixtures.mjs, screenshots.mjs y panel-html.mjs (el HTML suelto)
docs/screenshots/           capturas (en git solo las 6 que usa este README, comprimidas)
```

## Límites conocidos

**Datos simulados.** Los gráficos de usuarios, eventos y pedidos confirman los supuestos del simulador. No sirven para decidir hasta tener datos reales.

**La tabla de Rappi es una correlación.** Quien combina verticales vuelve más, pero no dice si sumarle una vertical a alguien lo hace volver: eso solo lo mide un A/B con grupo de control (holdout).

**Catálogo como muestra.** El surtido es la muestra pública: hasta 24 productos por sub-pasillo. "No está" no significa "Rappi no lo vende".

**La lista de riesgo llega con máximo 100 filas**, primero las personas en riesgo (las más fáciles de recuperar) y después las perdidas; las audiencias se arman con esas filas y lo dicen. Si en una respuesta no viniera ninguna persona en riesgo habiendo alguna, el panel lo avisa en vez de esconderlo.

**La API no entrega todo lo que pide §5.** Faltan los cambios de precio del catálogo.
