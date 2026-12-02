# Demo desde un Mac (Cloudflare Tunnel, con puerta de acceso)

Publica el MVP desde un Mac con la base ya cargada, sin servidor ni Docker: la API en modo producción, Caddy con la puerta de acceso y un túnel de Cloudflare con HTTPS. Sirve para pruebas con personas mientras no hay un servidor; para un servidor está [docs/despliegue.md](../../docs/despliegue.md).

```
visitante ──HTTPS──▶ Cloudflare ──túnel──▶ Caddy 127.0.0.1:8080 (puerta, CSP) ─┬─▶ archivos de la app y el panel
                                                                               └─▶ API 127.0.0.1:8100 (/api)
```

Nada escucha hacia la red: Caddy y la API solo atienden en `127.0.0.1`, y se entra únicamente por el túnel.

## Qué corre

`instalar.sh` deja estos servicios de launchd en `~/Library/LaunchAgents` (etiquetas `cl.rappidlab.*`):

| Servicio | Cuándo | Qué hace |
|---|---|---|
| `api` | siempre (se reinicia si se cae) | `api.sh`: la API con `API_ENV=production`, `/analytics` encendido para el panel, 2 procesos; el modelo de texto solo de la caché (`HF_HUB_OFFLINE=1`) y, sin él, no está lista (`API_REQUIRE_SEMANTIC=1`: `/health` da 503 y el vigilante avisa), como en el servidor |
| `caddy` | siempre | `caddy.sh`: la puerta (`basic_auth`; con `PANEL_AUTH_USER` y `PANEL_AUTH_HASH` en `tunel.env`, `/panel` y `/api/analytics` piden una credencial propia y no la de la puerta; con `PUERTA_ABIERTA=1` no hay puerta y el sitio queda público), las cabeceras y la CSP (las de `deploy/Caddyfile`, copiadas en `deploy/macos/Caddyfile`: el CI revisa que sean las mismas), la API en `/api` |
| `tunel` | siempre | `tunel.sh`: un túnel con nombre y URL fija (`TUNNEL_NAME` o `TUNNEL_TOKEN`) o, sin ellos, un túnel rápido (URL `….trycloudflare.com` que cambia en cada inicio) |
| `vigilante` | cada 5 min | `vigilante.sh`: reinicia lo que lleve dos revisiones caído, hace dos búsquedas chicas para que el modelo de texto no salga de la memoria (de una frase de la guía de la app, otra en cada vuelta; con el id `vigilante-…`, que el resumen cuenta aparte), anota la URL vigente en `url.txt` y avisa con una notificación, rota los registros de más de 20 MB y, si todo respondió, llama a `HEARTBEAT_URL` (opcional, ver Límites) |
| `actualizar` | cada 15 min | `actualizar.sh`: si `origin/main` no es lo último desplegado (`~/rappi-tunel/desplegado.txt`), trae los cambios, instala dependencias si cambiaron, respalda y migra si hay migraciones, construye y reinicia la API (la URL no cambia). Si cambiaron, reinicia Caddy (el Caddyfile nuevo se valida antes de traer los cambios; si no valida, avisa y no despliega nada, y cada vuelta lo vuelve a probar hasta que `main` lo arregle) o el túnel con nombre (el rápido cambiaría de URL: solo avisa), y avisa si cambió `instalar.sh`. Si un paso falla, avisa y la vuelta siguiente lo reintenta (sin volver a respaldar: se queda el respaldo de antes del primer intento). Si solo cambiaron archivos `.md` (fuera de un `public/`, que se copia a lo servido), trae los cambios y anota el commit sin construir ni reiniciar (nada se construye ni se sirve desde ellos). Mientras exista `~/rappi-tunel/pausa-actualizar` no hace nada (ver "Pausar los despliegues") |
| `respaldo` | 04:15 | `respaldo.sh`: `pg_dump -Fc` de la base, comprobado con `pg_restore --list`; no respalda si falta espacio y, cuando el respaldo terminó bien, `retencion.sh` borra los antiguos (ver "Respaldos") |
| `purga` | 04:00 | `purga.sh`: la retención de datos de personas (`rappi-ia purge`); anota sus tres cifras y avisa si falla. Va antes del respaldo, como en el servidor: el respaldo nocturno ya no lleva lo purgado. Una instalación anterior sigue con su horario (respaldo 03:30 y purga 04:15) hasta volver a correr `instalar.sh` |
| `resumen` | 08:00 | `resumen.sh`: el resumen de la API del día anterior (`rappi-ia resumen-api`: peticiones por ruta, promedio y máximo, las de más de 1 s, los errores 5xx con su `request_id` y las personas nuevas del prototipo, contadas en el registro (`POST /session`) y, entre paréntesis, las que siguen en la base: "Borrar mis datos" borra la fila). La mantención del vigilante va en una línea aparte y no cuenta en las cifras. Lee la copia rotada (`api.log.1`) solo si es de los dos últimos días. Lo deja en `RESUMEN_API_TXT` (por defecto `~/rappi-tunel/resumen-api.txt`) y avisa con una línea. Si el disco no alcanza para el próximo respaldo, lo agrega al final y lo avisa aparte. Solo lee el registro y la base |

## Instalar

1. Una copia de `main` solo para servir (no la de desarrollo): `git worktree add ~/rappi-prod origin/main`, con `make install`, `make -C rappi-ia install-ml` y los `.env` de `rappi-ia` y `rappi-scraper` apuntando a la base.
2. Las herramientas: `brew install caddy cloudflared` (los scripts encuentran Homebrew en el PATH, en `/opt/homebrew` o en `/usr/local`).
3. La carpeta de trabajo, fuera del repo: `mkdir -m 700 ~/rappi-tunel` y `~/rappi-tunel/tunel.env` desde [`env.example`](env.example) (modo 600). El hash de la puerta sale de `caddy hash-password`; la clave se guarda aparte.
4. Los archivos servidos la primera vez: `deploy/macos/actualizar.sh --forzar` (o copiar `prototipo-app/dist` y `dashboard-empresa/dist` a `~/rappi-tunel/srv/app` y `srv/panel`). Sin los servicios de launchd todavía, solo deja los archivos en su lugar: los arranca el paso 5.
5. `deploy/macos/instalar.sh` desde la copia de `~/rappi-prod`. Si el modelo de texto no está en la caché de Hugging Face (en el commit fijado en `rappi-ia/src/rappi_ia/config.py`), primero lo descarga (una vez, ~1 GB); después crea el rol de la API (paso 6) y recién entonces instala y arranca los servicios. La URL queda en `~/rappi-tunel/url.txt`.

6. El rol de la API: `deploy/macos/rol-api.sh` (`instalar.sh` lo corre con `--sin-reiniciar`; a mano, también reinicia la API). Crea `rappi_api` (o `API_DB_ROLE`) en el Postgres del Mac y le da los permisos de [`deploy/db/grants.sql`](../db/grants.sql) (lee todo y escribe solo los datos de las personas); la API se conecta con ese rol en vez del usuario del Mac (`api.sh` lo pone en `PGUSER`). Con Postgres de Homebrew la conexión local es "trust": el rol no lleva clave, y el límite protege contra un error de la API, no contra alguien con acceso al Mac. Cada actualización vuelve a aplicar los permisos (`deploy-migrate` con `DB_API_ROLE`).

   Si Postgres no responde al arrancar, la API espera (launchd la relanza) en vez de entrar como el usuario del Mac. **Después de restaurar la base o de cambiar la de `DATABASE_URL`, vuelve a correr `rol-api.sh`:** un respaldo restaurado sin permisos deja al rol sin poder leer. **Sin el rol, la API no arranca:** avisa "Sin el rol rappi_api la API no arranca" y launchd la vuelve a probar más o menos cada minuto. Con `API_SIN_ROL=1` en `tunel.env`, `instalar.sh` no crea el rol y la API, si no lo encuentra, arranca como antes con el usuario del Mac (que puede tocar el catálogo y el esquema).

Los tests de estos scripts (y de `deploy/scripts/`, `deploy/db/init-roles.sh` y los dos Caddyfile) están en `rappi-scraper/tests/unit/` (`test_macos_update.py`, `test_deploy_scripts.py` y `test_caddyfiles.py`) y corren con `make test` del scraper; los de `deploy/smoke.sh`, en `rappi-ia/tests/unit/test_smoke_script.py`.

Para cambiar la clave de la puerta: `deploy/macos/cambiar-clave.sh` (la pide dos veces sin mostrarla, guarda solo su hash y reinicia Caddy). Para quitar todo: `deploy/macos/instalar.sh --quitar`. Registros en `~/rappi-tunel/logs/`.

## Pausar los despliegues y chequear antes de una sesión

Para la prueba con usuarios ([docs/prueba-usuarios.md](../../docs/prueba-usuarios.md), secciones 3 y 6):

- **Antes de presentar o de una prueba con personas**, pausar: un despliegue reinicia la API y deja la demo unos segundos sin Mochi.
- **Pausa:** `touch ~/rappi-tunel/pausa-actualizar`. Mientras exista, `actualizar.sh` solo anota "Pausado" y sale: lo que se fusione a `main` no llega a la demo, no se reinicia la API ni se toma un respaldo antes de migrar. `deploy/macos/actualizar.sh --forzar` actualiza igual. Para reanudar, `rm ~/rappi-tunel/pausa-actualizar`: la vuelta siguiente despliega lo pendiente. En la prueba, recién después de `rappi-ia olvidar`.
- **Chequeo:** `deploy/macos/chequeo-sesion.sh`, justo antes de cada participante. Solo lee: `/health`, la swap, el disco libre, la fecha del catálogo (la última corrida terminada de tiendas y de restaurantes), si los despliegues están en pausa, el grupo de control ("Grupo de control: N %": `OFFERS_CONTROL_PCT` calculado como la API, desde `tunel.env` o, si no lo define, desde el `.env` de `rappi-ia` de la copia que se sirve) y 8 búsquedas variadas contra la API local, con el tiempo de cada una y el máximo. Sale con 1 y lo lista en "Revisar antes de la sesión" si la API no está lista, si una búsqueda falla o pasa de 1 s, si no hay pausa, si el grupo de control no está en 0 o no lo pudo leer, o si el disco no alcanza para el próximo respaldo.

  Ese valor de control es el que usará la API al arrancar (la instancia en ejecución leyó el que había al reiniciarse). De esos archivos no imprime ninguna clave, solo ese número y, si no pudo leer la base, su nombre. El RSS y el footprint de cada proceso de la API salen como dato informativo (con la mayor parte en swap, la primera búsqueda tarda segundos), no como criterio de fallo. Sus búsquedas llevan el id `vigilante-chequeo-…`, así que el resumen diario las cuenta en la línea de mantención del vigilante, no como visitas. No pausa los despliegues ni calienta con seguridad los dos procesos, porque las búsquedas pueden caer todas en el mismo.

## Calentar antes de presentar

`deploy/macos/calentar.sh`, 10 a 30 minutos antes de una presentación (la lista completa, en [docs/despliegue.md](../../docs/despliegue.md#antes-de-presentar)). Pide a la API local lo primero que pide la gente: las frases de la guía de la app (`FRASES_GUIA`, en `comun.sh`, copiadas de `AppGuide.jsx`) y sus inicios mientras se escriben, unas búsquedas típicas, la respuesta de Mochi a cada frase y las métricas del Resumen del panel con las dos fuentes. Cada petición va 4 veces (`REPETIR=…` lo cambia), para que los dos procesos de la API queden calientes. Dice el tiempo de cada cosa (la primera vez y la más lenta de las demás) y sale con 1 si algo falló o sigue lento después de la primera vez (más de 1 s una búsqueda o Mochi, más de 3 s una métrica). Solo lee; lleva el id `vigilante-calentar-…`, que el resumen diario cuenta como mantención. Con la llave de Claude, el juez de lo escrito llama a Claude una vez por texto y proceso (guarda su veredicto), y con `LLM_REDACCION` encendido (lo que rige si `tunel.env` no pone `LLM_REDACCION=0`) Mochi redacta con Claude cada respuesta: hasta 20 llamadas más por corrida, sin caché.

## Respaldos

Quedan en `~/rappi-tunel/respaldos/`, ~2 GB cada uno: `nocturno_rappi_<fecha>.dump` (cada noche) y `pre-migracion_rappi_<fecha>.dump` (antes de cada despliegue con migraciones).

- **Retención:** `retencion.sh`, que `respaldo.sh` llama solo cuando el respaldo nuevo terminó bien (`pg_dump`, `pg_restore --list` y el archivo en su nombre final; si algo falla antes, no corre). Conserva los `RESPALDOS_NOCTURNOS_A_GUARDAR` nocturnos más nuevos (3; también vale `RESPALDOS_A_GUARDAR`, el nombre anterior) y los `RESPALDOS_PRE_MIGRACION_A_GUARDAR` previos a migración (2), revisando ambos tipos en cada respaldo, y saca los `.dump.tmp` de esos tipos con más de un día (de un respaldo cortado de golpe). Lo que saca **lo borra**, como la rotación de antes, para que el disco se libere. Nunca saca el respaldo recién hecho (siempre queda al menos uno de cada tipo) y no toca otros archivos de la carpeta. No saca nada, y avisa, si el respaldo nuevo está vacío o mide menos de la mitad del anterior, o si una cantidad no es un entero mayor que 0.
- **A la Papelera en vez de borrar (opcional, apagado):** con `RESPALDOS_A_PAPELERA=1` en `tunel.env`, lo que sale va a la Papelera (`trash`, que trae macOS; si no hay o falla, a `respaldos/para-borrar/`, y avisa). Se puede recuperar, pero **el disco no se libera hasta vaciar la Papelera**: con un respaldo de ~2 GB cada noche, unos 20 GB libres se acaban en unos 10 días y desde ahí los respaldos se omiten. Úsalo solo si alguien la vacía seguido.
- **Aviso de disco:** el respaldo pide libre el doble del último respaldo más 5 GB; si no está, no respalda y avisa. El resumen diario y el chequeo de antes de una sesión dicen "poco espacio en disco" con ese mismo umbral, antes de que un respaldo se omita.
- **Copia fuera del equipo (apagada):** `respaldo-externo.sh` copia el respaldo más nuevo a `RESPALDO_EXTERNO_DIR` (una carpeta de un disco externo o una carpeta sincronizada) y comprueba que la copia tenga el mismo tamaño y la misma suma SHA-256 antes de darle su nombre final. Sin la variable no hace nada; si la carpeta no existe (el disco no está conectado), avisa y no copia; no borra nada en el destino. **El respaldo trae los datos de las personas del prototipo (sus búsquedas, eventos y pedidos de prueba): el destino tiene que ser privado**, no una carpeta compartida, y lo que "Borrar mis datos" u `olvidar` borran de la base sigue en esas copias hasta que se borran allá. Para encenderla:
  1. Elegir el destino y crear la carpeta (por ejemplo `/Volumes/<disco>/rappi-respaldos`, o una carpeta de iCloud Drive o de otro servicio que sincronice solo con la cuenta propia).
  2. En `~/rappi-tunel/tunel.env`: `RESPALDO_EXTERNO_DIR="/Volumes/<disco>/rappi-respaldos"`.
  3. Probarla a mano: `deploy/macos/respaldo-externo.sh` (dice "Copia externa lista" con la suma, o "al día" si ya estaba).
  4. Si se quiere cada día, después del respaldo nocturno, sumarle un servicio de launchd (por ejemplo a las 05:00) en `instalar.sh`; no viene programada. El destino no rota: borrar allá las copias viejas.

## Requisitos del Mac

- **Que no se duerma** (Ajustes del Sistema → Energía) y que **arranque solo tras un corte de luz**.
- **Inicio de sesión automático** del usuario: los servicios son de launchd del usuario y arrancan al iniciar su sesión.
- Espacio para los respaldos: ~2 GB cada uno, 5 con la retención por defecto (~10 GB), más el doble del último y 5 GB libres para el siguiente (y, con `RESPALDOS_A_PAPELERA=1`, lo que esté en la Papelera sin vaciar).

## Capacidad medida

Con [`prueba-carga.py`](prueba-carga.py) (personas simuladas, cada una con su IP y su sesión: Home, búsqueda en todas las verticales, una pregunta a Mochi y una búsqueda por vertical, con pausas de 1 a 3 s), contra la API de un Mac con 16 GB y 2 procesos, sobre el catálogo real:

| Personas a la vez | Requests/s | Mochi p95 | Búsqueda p95 | Errores |
|---:|---:|---:|---:|---|
| 10 | 5 | 0,5 s | 0,5 s | 0 |
| 60 | 33 | 0,2 s | 0,09 s | 0 |
| 120 | 62 | 0,2 s | 0,1 s | 0 |
| 200 | 96 | 0,75 s | 0,17 s | 3,7 % de las búsquedas con 503 (el cupo de búsquedas a la vez) |

Medido antes de que la búsqueda hiciera fila (02-12-2026, [decisiones.md](../../docs/decisiones.md)): desde entonces, una búsqueda sin cupo espera hasta `API_CAP_WAIT_S` (1,5 s) antes del 503.

La prueba escribe en la base de la API a la que apunta: cada persona simulada queda como una persona del prototipo, con sus búsquedas y preguntas. Por eso la API se da siempre a mano (`python3 deploy/macos/prueba-carga.py <api> [personas] [segundos]`, sin valor por defecto) y conviene una API sobre una copia (`rappi_staging`, en otro puerto) en vez de la de la demo. Al final imprime los ids creados y el comando para borrarlos (`rappi-ia olvidar <ids>`, lo mismo que "Borrar mis datos"), para que no cuenten en "Uso del MVP".

## Límites

- **El túnel rápido** no tiene garantía de disponibilidad y su URL cambia en cada inicio. Para una URL fija, con una cuenta de Cloudflare y un dominio: `cloudflared tunnel login` (autoriza el dominio en el navegador), `cloudflared tunnel create <nombre>`, `cloudflared tunnel route dns <nombre> <dominio>`, y en `tunel.env` `TUNNEL_NAME=<nombre>` y `PUBLIC_URL=https://<dominio>`. La credencial del túnel queda en `~/.cloudflared/`, fuera del repo.
- **Depende del Mac:** si se apaga o pierde internet, la demo cae. Para algo permanente, un servidor ([docs/despliegue.md](../../docs/despliegue.md)).
- **Los avisos son notificaciones del Mac** (y una línea en su registro): cuando un trabajo falla, cuando el vigilante reinicia algo o cuando la URL cambia. Sin red, ninguno sale del Mac; solo avisa un monitor externo: `HEARTBEAT_URL` en `tunel.env` (healthchecks.io u otro, que avisa si el vigilante deja de llamarla) o, con un túnel con nombre, la notificación de salud del túnel en el panel de Cloudflare.
- **Los respaldos quedan en el mismo Mac** mientras no se encienda la copia fuera del equipo (`respaldo-externo.sh`, ver "Respaldos"): si el disco del Mac se pierde, se pierden con él.
- **La base del respaldo y la de la migración se configuran aparte:** `respaldo.sh` respalda `RESPALDO_BASE` (por defecto `rappi`, con las opciones de conexión de `pg_dump`) y `actualizar.sh` migra la de `DATABASE_URL` en `rappi-ia/.env`. Si la demo pasa a otra base, hay que cambiar las dos: de lo contrario, el respaldo previo a migrar se haría sobre la base anterior.
- **El rol de la API va en `PGUSER`:** `api.sh` comprueba que el rol exista, pero si `DATABASE_URL` en `rappi-ia/.env` nombra un usuario, libpq usa ese. La URL de la demo no lleva usuario (`postgresql:///rappi`): si la cambias, déjala sin usuario.
