"""API de rappi-ia: el agente (texto), búsqueda, perfil, eventos del prototipo y métricas del panel.

make serve   →   http://localhost:8000/docs
"""

import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, nullcontext
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from importlib.metadata import version
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, FastAPI, HTTPException, Path, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg import Connection, DataError, Error, OperationalError
from psycopg.errors import QueryCanceled, UndefinedTable
from psycopg_pool import PoolTimeout
from pydantic import Field, ValidationError, field_validator

from .. import config
from ..agent.grouped_search import GroupedResult, SpareConnector, search_each, search_grouped
from ..agent.rappi_agent import PROTOTYPE_VERTICALS, Context
from ..agent.tools import VERTICAL_LABELS, Suggestion, search_products, suggest_complement
from ..analytics import queries
from ..catalog.restaurants import search_restaurants
from ..catalog.stores import OWN_VERTICAL, line_stores, product_detail, search_stores
from ..concepts.taxonomy import load_taxonomy
from ..db import pending_migrations
from ..embeddings.base import TextEmbedder
from ..eval import human_judgments
from ..events import experiments
from ..events import store as events
from ..events.searches import recent_searches, top_searches
from ..layers.segments import recalculate_user_segments
from ..motor.build import refresh_user, refresh_user_conn
from ..motor.home import home_verticals
from ..motor.predict import next_verticals
from ..offers import autonomy, blocked, preferences
from ..offers.engine import most_ordered
from ..offers.guards import is_offerable, offerable_vertical, whim_allowed
from ..offers.profiles import active_profiles, person_city
from ..retrieval.hybrid import MODES, detect_concepts
from ..safety import BLOCKED_TEXT, CRISIS_TEXT, rules_verdict
from ..text import contract_articles
from . import deps, identity, prewarm
from .agent import AGENT_WITHHELD_HEADER, MOCHI_OFF, WITHHELD_HEADER, agent_enabled, mochi_off, offers_variant
from .agent import router as agent_router
from .analytics_cache import AnalyticsCache, CachedAnalytics
from .autonomy import router as autonomy_router
from .catalog import router as catalog_router
from .deps import (
    Clean,
    backend_vertical,
    get_analytics_conn,
    get_conn,
    get_connector,
    get_services,
    get_spare_connector,
)
from .identity import owner_in_path, owner_in_query, owner_of_body
from .limits import TOO_MANY, MaxBodySize, RateLimit, busy, concurrency_cap
from .logs import AccessLog, configure_logging, rejected, route_template, served_request_id
from .preferences import router as preferences_router
from .services import Services, services

log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Carga los modelos antes de "startup complete": si no, los paga la primera petición (el /health del prototipo,
    que se rinde a los 1,5 s y la app muestra "Sin conexión"). El pool de conexiones vive lo mismo que la app.
    Nunca migra: en local lo hacen `make serve` y `make mvp` antes de arrancarla; en producción, `rappi-ia
    deploy-migrate` (con respaldo antes). Mientras falten migraciones, /health da 503 `migraciones_pendientes`."""
    configure_logging(config.LOG_LEVEL)
    identity.secret()  # sin API_SECRET en producción, la API no arranca
    deps.open_pool()
    try:
        start = time.perf_counter()
        await run_in_threadpool(services)
        # uvicorn solo muestra sus propios loggers: así la duración queda junto a "Application startup complete"
        logging.getLogger("uvicorn.error").info("Servicios cargados en %.1f s", time.perf_counter() - start)
        await run_in_threadpool(prewarm.check_demo_city)  # sin depender de API_PREWARM, apagada al grabar las demos
        prewarm.start()  # en su hilo: ni el arranque ni /health la esperan
        yield
    finally:
        prewarm.stop()
        await run_in_threadpool(deps.close_pool)


# Con API_DOCS apagado (producción) no hay /docs, /redoc ni /openapi.json: el esquema no se publica.
app = FastAPI(
    title="rappi-ia",
    version=version("rappi-ia"),
    description="El agente, búsqueda por vertical y panel empresa",
    lifespan=lifespan,
    docs_url="/docs" if config.API_DOCS else None,
    redoc_url="/redoc" if config.API_DOCS else None,
    openapi_url="/openapi.json" if config.API_DOCS else None,
)


def cors_origin_regex(allow_lan: bool) -> str:
    """Solo este equipo por defecto. La red local (iPhone) se abre con API_ALLOW_LAN=1 (`make serve-lan`): fuera de los
    datos de cada persona (que piden su token) la API es abierta, así que solo en una red de confianza. Redes
    privadas: 192.168/16, 10/8 y 172.16/12 (el hotspot del iPhone da 172.20.10.x), más nombres `.local` (Bonjour)."""
    hosts = r"localhost|127\.0\.0\.1"
    if allow_lan:
        hosts += (
            r"|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+"
            r"|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.local"
        )
    return rf"http://({hosts}):51\d\d"


# En producción no hay patrón: los orígenes son exactamente los de API_CORS_ORIGINS (ni localhost:51xx ni la red local).
CORS_ORIGIN_REGEX = None if config.API_PRODUCTION else cors_origin_regex(config.API_ALLOW_LAN)


def origin_allowed(origin: str) -> bool:
    return origin in config.API_CORS_ORIGINS or (
        CORS_ORIGIN_REGEX is not None and re.fullmatch(CORS_ORIGIN_REGEX, origin) is not None
    )


def is_same_origin(origin: str, host: str | None) -> bool:
    """¿El Origin es el propio sitio? Con la API detrás del mismo dominio (proxy en /api), el navegador manda Origin
    igual a la página, o sea al Host de la petición. Se compara solo el host y el puerto (tras un proxy con TLS la API
    ve http y el navegador manda https). Un navegador no deja a una página ajena fingir el Host; un cliente que no es
    un navegador puede mandar lo que quiera, pero también puede omitir el Origin."""
    parts = urlsplit(origin)
    return bool(host) and parts.scheme in ("http", "https") and parts.netloc.lower() == host.lower()


# Sin tope por IP: en local, este equipo (la demo y `make mvp-check`). En producción nadie: tras un proxy que no pasa la
# IP del cliente, todos llegarían como 127.0.0.1.
NO_LIMIT_HOSTS = () if config.API_PRODUCTION else ("127.0.0.1", "::1")

# La caché del panel, la más interna: un acierto no espera el cupo ni pide conexión, pero pasa igual por el tope por IP,
# CORS y el log. Mira `ANALYTICS` al llegar cada petición (está definido más abajo). En frío, espera a quien calcula lo
# mismo que el panel espera su cupo. "at-risk" no se guarda: son ids seudónimos, como los de una audiencia, y tras
# "Borrar mis datos" seguirían ahí.
ANALYTICS_CACHE = AnalyticsCache(config.API_ANALYTICS_CACHE_S, wait_s=config.API_TIMEOUT_ANALYTICS_MS / 1000)
NOT_CACHED = frozenset({"at-risk"})
app.add_middleware(
    CachedAnalytics,
    cache=ANALYTICS_CACHE,
    cacheable=lambda name: name == "catalog" or (name in ANALYTICS and name not in NOT_CACHED),
)
# Dentro de CORS (se agregan antes: el último queda por fuera), así un 413 o un 429 lleva sus cabeceras y la app lo lee.
app.add_middleware(MaxBodySize, max_bytes=config.API_MAX_BODY_BYTES)
app.add_middleware(
    RateLimit,
    per_minute=config.API_RATE_PER_MIN,
    writes_per_minute=config.API_RATE_WRITE_PER_MIN,
    exempt=NO_LIMIT_HOSTS,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.API_CORS_ORIGINS,
    allow_origin_regex=CORS_ORIGIN_REGEX,
    allow_methods=["GET", "POST", "PUT", "DELETE"],  # PUT: "Mis preferencias" y "Pedir por mí"
    allow_headers=["content-type", identity.TOKEN_HEADER.lower()],
    # La app las lee en otro puerto (en local; en producción es el mismo origen). Con Retry-After, un 429 o un 503 de la
    # API llena dice cuánto esperar antes de volver a preguntar.
    expose_headers=[WITHHELD_HEADER, AGENT_WITHHELD_HEADER, "Retry-After"],
)
app.add_middleware(AccessLog)  # el más externo: también los 413 y 429 llevan su id y su línea


def _is_health(request: Request) -> bool:
    """/health responde en su forma de readiness (`{"ok": false, "motivos": [...]}`) también cuando falla la base."""
    return route_template(request) == "/health"


@app.exception_handler(QueryCanceled)
async def query_too_slow(request: Request, exc: QueryCanceled) -> JSONResponse:
    """Una consulta que pasó el statement_timeout (es un OperationalError, pero la base sí responde): 504, no "Sin
    conexión"."""
    log.warning("Consulta cancelada por tiempo en %s (%s)", route_template(request), _db_error(exc))
    return JSONResponse(status_code=504, content={"detail": "La consulta tardó demasiado"})


@app.exception_handler(PoolTimeout)
async def no_free_connection(request: Request, exc: PoolTimeout) -> JSONResponse:
    """Ninguna conexión libre a tiempo. Si nadie tiene una ocupada, es que Postgres no responde (el pool no logra
    conectarse); si no, la API está llena: 503 con Retry-After."""
    if deps.connections_in_use() == 0:
        return await database_unavailable(request, exc)
    log.warning("Sin conexiones libres en %s", route_template(request))
    error = busy()
    content = {"ok": False, "motivos": ["saturada"]} if _is_health(request) else {"detail": error.detail}
    return JSONResponse(status_code=error.status_code, content=content, headers=error.headers)


@app.exception_handler(OperationalError)
async def database_unavailable(request: Request, exc: OperationalError) -> JSONResponse:
    """Postgres caído o sin respuesta: un 503 claro y rápido, no un 500. Va sin Retry-After: la app muestra "Sin
    conexión", no que la API está llena."""
    log.error("Base de datos no disponible: %s", exc)
    content = {"ok": False, "motivos": ["base"]} if _is_health(request) else {"detail": "Base de datos no disponible"}
    return JSONResponse(status_code=503, content=content)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
    """422 sin repetir la entrada: un NaN o un texto enorme en `input` no se puede volver a mandar como JSON (500)."""
    errors = [{"type": e.get("type"), "loc": e.get("loc"), "msg": e.get("msg")} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


def _db_error(exc: Error) -> str:
    """Un error de Postgres para el log: su clase y su sqlstate. El texto no, porque puede traer la fila que falló
    ("Failing row contains (…)") con lo que escribió la persona."""
    return f"{type(exc).__name__} (sqlstate {exc.sqlstate})"


@app.exception_handler(DataError)
async def invalid_data(request: Request, exc: DataError) -> JSONResponse:
    """Un valor que Postgres no acepta (un \x00 en un parámetro de la URL): es un error de quien pide, no un 500."""
    log.warning("Dato inválido en %s: %s", route_template(request), _db_error(exc))
    return JSONResponse(status_code=400, content={"detail": "Dato inválido"})


EMPTY_VERTICAL_FALLBACK = {"turbo": "conveniencia"}  # mismo tipo de tienda (minimarket con entrega rápida)
MAX_BEACON_BYTES = 512_000  # 200 eventos caben de sobra
MAX_EVENT_VALUE = 100_000_000  # un evento con valor (cart_add) es una línea del carro: el mismo tope que su precio

# Cupos por ruta cara (config.API_MAX_CONCURRENT_*): el de /agent/offer vive en agent.py. /agent/ask, /agent/offer,
# /search y /orders hacen una fila corta (API_CAP_WAIT_S; una búsqueda caliente tarda 0,1-0,2 s y un pedido ~10 ms,
# ~0,6 s con 50 personas pagando a la vez: un pedido sin cupo puede salir con 503 después de su fila); el panel pide
# ~16 métricas a la vez y hace fila hasta su tope (el mismo que su statement_timeout); lo que responde la caché del
# panel no la hace.
ASK_CAP = concurrency_cap("ask", config.API_MAX_CONCURRENT_ASK, wait_s=config.API_CAP_WAIT_S)
SEARCH_CAP = concurrency_cap("search", config.API_MAX_CONCURRENT_SEARCH, wait_s=config.API_CAP_WAIT_S)
ORDERS_CAP = concurrency_cap("orders", config.API_MAX_CONCURRENT_ORDERS, wait_s=config.API_CAP_WAIT_S)
ANALYTICS_CAP = concurrency_cap(
    "analytics", config.API_MAX_CONCURRENT_ANALYTICS, wait_s=config.API_TIMEOUT_ANALYTICS_MS / 1000
)
# Personas nuevas por día de cada IP (`POST /session`): el mismo conteo por IP que el límite de requests, en un día.
# `/session` corre en el threadpool (no en el event loop, como el middleware): su conteo va con candado.
NEW_USERS = RateLimit(
    None, per_minute=config.API_NEW_USERS_PER_IP_DAY, writes_per_minute=0, exempt=NO_LIMIT_HOSTS, window_s=86_400
)
_new_users_lock = threading.Lock()

# Textos cortos de la URL (ids, conceptos, verticales, cocinas): el SQL va con parámetros, pero sin tope se aceptaba
# un texto de cualquier largo.
ShortQuery = Annotated[str, Query(max_length=64)]
ShortPath = Annotated[str, Path(max_length=64)]


# ── Modelos ──────────────────────────────────────────────────────────────────
MAX_PRICE = 100_000_000  # un precio o un tope de precio en pesos: lo que cabe en un pedido de la app


class PreviousTurnIn(Clean):
    """El turno anterior de la conversación: el `conversation` de la respuesta anterior, que la app devuelve tal cual
    (docs/diseno/2026-10-25-mochi-conversacion-design.md). Un seguimiento ("más barato", "sin carne", "para 10
    personas") se lee sobre él. Lo que no existe (una ocasión o un concepto desconocido) se ignora."""

    query: str = Field(default="", max_length=200)
    concepts: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=10)
    occasion: str | None = Field(default=None, max_length=64)
    vertical: str | None = Field(default=None, max_length=64)
    price_max: float | None = Field(default=None, ge=0, le=MAX_PRICE, allow_inf_nan=False)
    people: int | None = Field(default=None, ge=2, le=40)
    order: Literal["barato", "caro"] | None = None
    symptom: bool = False
    product_ids: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=48)
    # El para qué de lo pedido ("pisco" en "bebida para mezclar con pisco"): el seguimiento sigue sin nada +18.
    context: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=10)


class AskIn(Clean):
    message: str = Field(min_length=1, max_length=500)
    vertical: str | None = Field(default=None, max_length=64)
    user_id: str | None = Field(default=None, max_length=64)
    session_id: str | None = Field(default=None, max_length=64)
    profile: dict[str, Annotated[float, Field(allow_inf_nan=False)]] | None = Field(default=None, max_length=200)
    shown_topics: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=50)
    mode: Literal["propuesta", "actual"] = "propuesta"
    previous: PreviousTurnIn | None = None


MAX_PAYLOAD_KEYS = 10
MAX_PAYLOAD_BYTES = 2048


class EventItemIn(Clean):
    """Un elemento de un `list_view`: lo que quedó a la vista en la lista, en su lugar (migración 047)."""

    position: int = Field(ge=0, le=999)
    entity_type: Literal[tuple(sorted(events.ITEM_ENTITY_TYPES))]  # type: ignore[valid-type]
    entity_id: str = Field(min_length=1, max_length=64)
    concept_id: str | None = Field(default=None, max_length=64)
    vertical: str | None = Field(default=None, max_length=64)


class EventIn(Clean):
    type: str = Field(max_length=64)
    session_id: str = Field(max_length=64)
    vertical: str | None = Field(default=None, max_length=64)
    concept_id: str | None = Field(default=None, max_length=64)
    entity_type: Literal["catalog_item", "menu_item", "store"] | None = None
    entity_id: str | None = Field(default=None, max_length=64)
    cart_id: str | None = Field(default=None, max_length=64)
    query: str | None = Field(default=None, max_length=500)
    modality: Literal["texto"] | None = None
    results: int | None = Field(default=None, ge=0, le=1_000_000)
    unmet: bool | None = None
    value: float | None = Field(default=None, ge=0, le=MAX_EVENT_VALUE, allow_inf_nan=False)
    payload: dict = Field(default_factory=dict)
    # El sobre (migración 043; docs/capa-de-datos.md): id, hora y orden según la app; desde dónde; y el `request_id`
    # de la respuesta de la API de donde salió lo que se tocó (en una búsqueda, su propio id).
    client_event_id: UUID | None = None
    client_ts: datetime | None = None
    seq: int | None = Field(default=None, ge=0, le=2**31 - 1)
    surface: Literal[tuple(sorted(events.SURFACES))] | None = None  # type: ignore[valid-type]
    origin: str | None = Field(default=None, pattern=r"^[a-z0-9_-]{1,40}$")
    position: int | None = Field(default=None, ge=0, le=999)
    request_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._-]{1,64}$")
    # Solo en `list_view`: los elementos que quedaron a la vista, cada uno con su lugar (`app_event_items`).
    items: list[EventItemIn] = Field(default_factory=list, max_length=events.MAX_EVENT_ITEMS)

    @field_validator("payload")
    @classmethod
    def small_payload(cls, payload: dict) -> dict:
        """Solo datos chicos (origen, servicio, cantidad…): del payload solo `corregida` (el texto de la búsqueda
        corregida) pasa por la redacción y la purga, como la consulta."""
        if len(payload) > MAX_PAYLOAD_KEYS or len(json.dumps(payload, allow_nan=False)) > MAX_PAYLOAD_BYTES:
            raise ValueError("payload demasiado grande")
        return payload


class AppSessionIn(Clean):
    """Lo que la app cuenta de su sesión, una vez por lote: va a `app_sessions` con el primer evento de cada sesión."""

    app_version: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._+-]{1,32}$")
    platform: Literal["web", "ios", "android"] | None = None
    mode: Literal["propuesta", "actual"] | None = None
    entry: Literal["directa", "enlace", "push"] | None = None


class EventsIn(Clean):
    user_id: str = Field(max_length=64)
    events: list[EventIn] = Field(max_length=200)
    session: AppSessionIn | None = None


class BeaconIn(EventsIn):
    """El beacon no manda cabeceras (sendBeacon): el token de la persona va en el cuerpo."""

    token: str | None = Field(default=None, max_length=200)


class SessionIn(Clean):
    legacy_user_id: str | None = Field(default=None, max_length=64)


class OrderLineIn(Clean):
    entity_type: Literal["catalog_item", "menu_item"]
    entity_id: str = Field(max_length=64)
    concept_id: str | None = Field(default=None, max_length=64)
    store_id: int | None = Field(default=None, ge=0, le=2**63 - 1)  # la tienda de donde se agregó: su precio manda
    qty: int = Field(default=1, ge=1, le=99)
    # Se ignora: el precio de cada línea sale del catálogo. Queda para no romper a un cliente que lo manda.
    unit_price: float | None = Field(default=None, ge=0, le=MAX_PRICE, allow_inf_nan=False)
    from_suggestion: bool = False
    # Qué hacer si se agota (checkout de Súper y Turbo): sustituto, "Si no contesto, elijan por mí" o reembolso.
    substitution: Literal["sustituto", "elijan", "reembolso"] | None = None


class AutoOrderIn(Clean):
    """Un pedido que Mochi hizo solo ("Pedir por mí", offers/autonomy.py): la respuesta de /agent/ask que lo armó."""

    request_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._-]{1,64}$")


class OrderIn(Clean):
    user_id: str = Field(max_length=64)
    session_id: str = Field(max_length=64)
    cart_id: str = Field(max_length=64)
    vertical: str = Field(max_length=64)
    lines: list[OrderLineIn] = Field(min_length=1, max_length=100)
    mode: Literal["propuesta", "actual"] = "propuesta"  # en "Rappi hoy" (actual) el pedido no entra al perfil
    pro: bool | None = None  # si la persona es Rappi Pro en la app (app_users.pro); sin él, no cambia
    autopedido: AutoOrderIn | None = None  # lo pidió Mochi solo: la API vuelve a revisar cada límite
    # Programar: el inicio de la franja de una hora (hoy o mañana). Un pedido de Mochi nunca se programa.
    scheduled_for: datetime | None = None
    # Tipo de entrega (sus montos son supuestos de la app): básica, sin prisa o prioritaria.
    delivery_type: Literal["basica", "sin_prisa", "prioritaria"] | None = None
    # La clave del pedido en la app: un reenvío con la misma devuelve el pedido ya guardado (migración 060).
    client_order_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._-]{1,64}$")

    @field_validator("scheduled_for")
    @classmethod
    def _utc_if_naive(cls, when: datetime | None) -> datetime | None:
        """Una hora sin zona es UTC, la misma con que se valida (`_schedulable`): sin esto, Postgres la guardaba con la
        zona de la sesión (America/Santiago corría la franja 3 horas)."""
        return when.replace(tzinfo=UTC) if when is not None and when.tzinfo is None else when


# ── Agente ──────────────────────────────────────────────────────────────────
@app.get("/live")
def live() -> dict:
    """Liveness del contenedor: el proceso responde. No toca la base ni los servicios (si Postgres cae, no hay nada que
    reiniciar en la API)."""
    return {"ok": True}


def _count_documents(conn: Connection) -> int:
    """Estimación de las estadísticas de Postgres: contar las ~250 mil filas leía ~390 MB en cada chequeo (el prototipo
    lo pide cada 30 s y se rinde a los 1,5 s). Sin estadísticas todavía (base recién creada), se cuenta. Sin la tabla
    (migraciones pendientes), no hay documentos."""
    try:
        with conn.transaction():
            return (
                conn.execute(
                    """SELECT coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint FROM pg_inherits i
                   JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'search_documents'::regclass"""
                ).fetchone()[0]
                or conn.execute("SELECT count(*) FROM search_documents").fetchone()[0]
            )
    except UndefinedTable:
        return 0


@app.get("/health")
def health(conn: Connection = Depends(get_conn), svc: Services = Depends(get_services)):
    """Readiness: 200 si la API puede atender (`ok`, documentos y capacidades), o 503 con `motivos`, códigos de lo que
    falta (`base`, `saturada`, `sin_documentos`, `migraciones_pendientes`, `busqueda_semantica`): nunca texto de una
    excepción ni rutas. La app lo cuenta como "sin conexión", salvo `saturada` (con Retry-After), que es la API llena:
    "Hay mucha gente probando…"."""
    documents = _count_documents(conn)
    reasons = []
    if pending_migrations(conn):
        reasons.append("migraciones_pendientes")
    if documents == 0:
        reasons.append("sin_documentos")
    if config.API_REQUIRE_SEMANTIC and svc.embedder is None:
        reasons.append("busqueda_semantica")
    if reasons:
        log.warning("La API no está lista: %s", ", ".join(reasons))
        return JSONResponse(status_code=503, content={"ok": False, "motivos": reasons})
    return {"ok": True, "documentos": documents, "capacidades": svc.capabilities}


# Los momentos con que el contador de las guardias (offers/blocked.py) anota lo que no son momentos de /agent/offer:
# los del panel de ofertas (analytics/queries.py: OFFER_ORDER).
ASK_MOMENT, FOR_YOU_MOMENT = "pregunta", "para_ti"


@app.post("/agent/ask", dependencies=[Depends(ASK_CAP)])
def ask(
    body: AskIn, request: Request, conn: Connection = Depends(get_conn), svc: Services = Depends(get_services)
) -> dict:
    """La respuesta de Mochi a lo escrito (o a un chip). A quien está en el grupo de control ("Mochi apagado"; la app
    no le muestra este buscador) responde la búsqueda de siempre, con `X-Agent-Withheld: 1`: ver `_withheld_answer`."""
    owner_of_body(request, body.user_id)
    ctx = _context(conn, body.vertical, body.user_id, body.profile, body.shown_topics, body.mode)
    if body.previous and (body.previous.concepts or body.previous.occasion or body.previous.symptom):
        previous = body.previous.model_dump()
        previous["vertical"] = backend_vertical(previous["vertical"])
        ctx = replace(ctx, previous=previous)
    # La variante antes que Mochi: en control, su respuesta es solo la impresión contrafactual y no guarda nada.
    control = offers_variant(conn, body.user_id) == experiments.CONTROL
    if control:
        ctx = replace(ctx, agent_enabled=False)
    try:
        with blocked.counting() as counts:
            response = svc.agent.reply(conn, body.message, ctx)
    except ValueError as exc:
        raise rejected(exc, body.user_id) from exc
    if body.user_id and body.mode == "propuesta":  # sin persona, o en "Rappi hoy", no es uso de la propuesta
        blocked.save(conn, ASK_MOMENT, counts)  # lo que las guardias sacaron de lo que Mochi suma solo a su respuesta
    conn.commit()
    response = {**response, "request_id": served_request_id()}
    if control:
        return _withheld_answer(conn, svc, body, response)
    _log_ask(conn, body.user_id, body.session_id, body.message, response, "texto", body.mode)
    return response


# Lo que una respuesta de Mochi suma a la búsqueda y el grupo de control no ve: `payload.retenido` de su impresión.
WITHHELD_PARTS = (
    ("suggestion", "sugerencia"),
    ("autopedido", "autopedido"),
    ("also_in", "tambien_en"),
    ("actions", "acciones"),
    ("service", "servicio"),
)


def _withheld_answer(conn: Connection, svc: Services, body: AskIn, answer: dict) -> JSONResponse:
    """`/agent/ask` para el grupo de control: la búsqueda de siempre de lo escrito (la de `/search` sin vertical, con la
    pantalla primero y sin las preferencias que la persona le dijo a Mochi), en una lista, sin texto de Mochi, sin plan,
    sin sugerencia cruzada ni acciones, con `X-Agent-Withheld: 1`. Lo que Mochi habría respondido (`answer`, ya
    calculado) queda como impresión contrafactual: un `offer_withheld` de origen `agent-ask` en el buscador (`surface`
    `agent`), con la sugerencia cruzada en sus elementos y lo retenido en `payload.retenido`. La app en control no llama
    aquí (su buscador es el de siempre): solo una app vieja u otro cliente, así que esa impresión no cuenta en la parte
    expuesta, que se cuenta con lo que la app pide igual en los dos grupos. Queda como una búsqueda (`search`), no como
    una pregunta a Mochi (`ask`): para el control no lo fue, y la adopción no la cuenta. Si Mochi lo habría leído como
    una preferencia ("tengo alergia al maní"), no se guarda (`Context.agent_enabled`) y la búsqueda queda sin el texto,
    como la pregunta a Mochi (`_log_ask`)."""
    _note_withheld_answer(conn, body, answer)
    conn.commit()  # el vector de la consulta se calcula sin una lectura abierta (como en `/search`)
    query = body.message.strip()[:200]
    if answer.get("text") in (CRISIS_TEXT, BLOCKED_TEXT):  # "quiero matarme": la respuesta del juez, sin buscar
        return JSONResponse(answer)
    found = (
        search_grouped(conn, query, svc.embedder, backend_vertical(body.vertical), GROUPED_SEARCH_LIMIT)
        if query
        else GroupedResult(query, unmet=True)
    )
    products = [p.to_dict() for group in found.groups for p in group.products]
    concepts = detect_concepts(found.corrected_query or query) if query else []
    plain = {
        "text": f'Resultados para "{query}".' if products else f'Sin resultados para "{query}".',
        "products": products,
        "unmet": found.unmet,
        "corrected_query": found.corrected_query,
        "intent": {"kind": "buscar", "concepts": concepts[:1]},
        "request_id": answer["request_id"],
    }
    private = answer.get("intent", {}).get("kind") == "preferencia"
    _log_ask(conn, body.user_id, body.session_id, body.message, plain, "texto", body.mode, "search", private)
    return JSONResponse(plain, headers={AGENT_WITHHELD_HEADER: "1"})


def _note_withheld_answer(conn: Connection, body: AskIn, answer: dict) -> None:
    """La impresión contrafactual de una respuesta de Mochi retenida al grupo de control (ver `_withheld_answer`); sin
    sesión no se anota, como en `/agent/offer`."""
    if not body.session_id:
        return
    suggestion = answer.get("suggestion") or {}
    products = suggestion.get("products") or []
    held = ["respuesta", *(name for key, name in WITHHELD_PARTS if answer.get(key))]
    event = events.Event(
        user_id=body.user_id,
        session_id=body.session_id,
        type="offer_withheld",
        vertical=suggestion.get("vertical"),
        concept_id=suggestion.get("concept"),
        results=len(products),
        payload={
            "moment": "ask",
            "experiment": experiments.OFFERS_CONTROL,
            "variant": experiments.CONTROL,
            "retenido": held,
        },
        surface=experiments.ASKED_SURFACE,
        origin="agent-ask",
        request_id=answer["request_id"],
        items=[
            {
                "position": position,
                "entity_type": product["entity_type"],
                "entity_id": product["entity_id"],
                "concept_id": product.get("concept"),
                "vertical": product.get("vertical"),
            }
            for position, product in enumerate(products[: events.MAX_EVENT_ITEMS])
        ],
    )
    try:
        with conn.transaction():
            events.record(conn, [event], source="prototype")
    except (ValueError, Error) as exc:  # anotarla es secundario: la respuesta sale igual
        log.warning("No se pudo anotar la respuesta retenida (%s)", type(exc).__name__)
        return
    conn.commit()


GROUPED_SEARCH_LIMIT = 6  # por grupo
VERTICAL_SEARCH_LIMIT = 10


_JUDGE_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="juez")


def _stopped(q: str, vertical: str | None, kind: str) -> dict:
    """Lo que el juez detiene no se busca: sin resultados, y `unmet_reason` ("crisis" o "bloqueado") dice por qué,
    para que la app muestre la línea *4141 o nada."""
    empty = {"unmet": True, "unmet_reason": kind, "corrected_query": None, "preferences_notice": None}
    if vertical is None:
        places = {"stores": [], "restaurants": []}
        return {
            "query": q,
            "groups": [],
            **empty,
            "places": places,
            "whim_allowed": False,
            "request_id": served_request_id(),
        }
    return {"vertical": backend_vertical(vertical), "products": [], **empty, "request_id": served_request_id()}


@app.get("/search", dependencies=[Depends(SEARCH_CAP), Depends(owner_in_query)])
def search(
    q: str = Query(min_length=1, max_length=200),
    vertical: ShortQuery | None = None,
    current: ShortQuery | None = None,
    price_max: float | None = Query(None, ge=0, le=MAX_PRICE, allow_inf_nan=False),
    limit: int | None = Query(None, ge=1, le=50),
    mode: str = Query("hibrido"),
    correct: bool = True,
    user_id: ShortQuery | None = None,
    conn: Connection = Depends(get_conn),
    svc: Services = Depends(get_services),
    spare: SpareConnector = Depends(get_spare_connector),
) -> dict:
    """Con `vertical`, busca solo ahí. Sin `vertical`, en las verticales que corresponden a la consulta (más la de la
    pantalla, `current`) y agrupa: `limit` es por grupo. Las verticales se buscan en paralelo con las conexiones del
    pool que sobran (`spare`, sin tomar su reserva); sin ninguna, en serie. Si queda "sin resultado", corrige los
    errores de tipeo y vuelve a buscar: `corrected_query` dice qué se buscó (null si nada); `correct=false` busca tal
    cual. Con `user_id` (la app lo manda solo en la propuesta), la dieta y las alergias que la persona le dijo a Mochi
    filtran los resultados igual que en el agente (offers/preferences.py), sin ordenar por sus favoritas;
    `preferences_notice` lo dice (null si no filtró). Si sacaron todo lo encontrado, no cuenta como "sin resultado":
    el catálogo lo tiene."""
    if mode not in MODES:
        raise HTTPException(400, f"mode debe ser uno de {MODES}")
    # rappi_ia/safety.py: "quiero matarme" traía yerba mate y "marihuana", semillas. Las reglas, al tiro; Claude
    # (si está) tarda cerca de un segundo, así que juzga en paralelo con la búsqueda y su veredicto se mira al final.
    if not (ruled := rules_verdict(q)).ok:
        return _stopped(q, vertical, ruled.kind)
    judged = _JUDGE_POOL.submit(svc.agent.judge.judge, q)
    mine = preferences.load(conn, user_id).only_filters()
    conn.commit()  # esa lectura no queda abierta mientras se calcula el vector de la consulta: ver `retrieve`
    if vertical is None:
        with preferences.applied(mine):
            grouped = search_grouped(
                conn,
                q,
                svc.embedder,
                backend_vertical(current),
                limit or GROUPED_SEARCH_LIMIT,
                price_max,
                mode,
                spare,
                correct,
            )
        found = grouped.to_dict()
        shown = [p for g in grouped.groups for p in g.products]
        found["preferences_notice"] = mine.notice(shown, grouped.dropped)
        # Además de productos, las tiendas y los restaurantes que se llaman así (o de esa cocina): si los hay, la
        # búsqueda sí encontró algo. Sin nada, `whim_allowed` dice si la app puede ofrecer "Lo que sea" (RappiFavor)
        # con lo escrito, según las guardias.
        places = {"stores": search_stores(conn, q), "restaurants": search_restaurants(conn, q)}
        if places["stores"] or places["restaurants"]:
            found.update(unmet=False, unmet_reason=None)
        if not (verdict := judged.result()).ok:
            return _stopped(q, vertical, verdict.kind)
        return {
            **found,
            "places": places,
            "whim_allowed": found["unmet"] and whim_allowed(q),
            "request_id": served_request_id(),
        }
    code = backend_vertical(vertical)
    try:
        with preferences.applied(mine):
            outcome = search_products(
                conn,
                code,
                q,
                None,
                svc.embedder,
                price_max,
                k=limit or VERTICAL_SEARCH_LIMIT,
                mode=mode,
                correct=correct,
            )
    except ValueError as exc:
        raise rejected(exc) from exc
    emptied = outcome.dropped > 0 and not outcome.products  # lo encontrado lo sacaron sus preferencias
    if not (verdict := judged.result()).ok:
        return _stopped(q, vertical, verdict.kind)
    return {
        "vertical": code,
        "products": [p.to_dict() for p in outcome.products],
        "unmet": outcome.result.unmet and not emptied,
        "unmet_reason": None if emptied else outcome.result.unmet_reason,
        "corrected_query": outcome.corrected_query,
        "preferences_notice": mine.notice(outcome.products, outcome.dropped),
        "request_id": served_request_id(),
    }


@app.get("/recommendations", dependencies=[Depends(owner_in_query)])
def recommendations(
    user_id: ShortQuery,
    vertical: ShortQuery | None = None,
    limit: int = Query(3, ge=1, le=6),
    conn: Connection = Depends(get_conn),
    svc: Services = Depends(get_services),
    spare: SpareConnector = Depends(get_spare_connector),
) -> dict:
    """ "Para ti, de otras tiendas": intereses del usuario → complementos → productos de otro vertical
    (`_complements`, a la vez con las conexiones que sobran, como `/search`). Si quedan filas libres, una más con lo
    más pedido de la vertical que mejor le calza (`_top_row`). Una fila con concepto trae su nombre visible
    (`concept_label`, el de la taxonomía: "Café", no el id "cafe")."""
    interests = list(events.profile(conn, user_id))
    taxonomy = load_taxonomy()
    mine = preferences.load(
        conn, user_id
    )  # "Para ti" es del agente: su dieta y alergias filtran, sus favoritas ordenan
    # La razón nombra el interés ("Por tu interés en…"): el agente no nombra por su cuenta alcohol, salud ni lo
    # sensible, así que esos intereses no son fuente de una fila (como en `RappiAgent._top_interest`). El perfil los
    # conserva.
    sources = [c for c in interests if c in taxonomy.concepts and is_offerable(taxonomy.concepts[c])]
    with preferences.applied(mine), blocked.counting() as counts:
        found = _complements(conn, sources, backend_vertical(vertical), svc.embedder, limit, spare)
    blocked.save(conn, FOR_YOU_MOMENT, counts)  # lo que las guardias sacaron, sin persona ni producto
    conn.commit()
    rows = []
    for concept, suggestion in found:
        interest = taxonomy.concepts[concept]
        rows.append(
            {
                # En el inicio no hay carro: la razón es el interés aprendido, no "porque llevas".
                "reason": f"Por tu interés en {interest.emoji} {interest.name.lower()}",
                "concept": suggestion.concept,
                "concept_label": label.name if (label := taxonomy.concepts.get(suggestion.concept)) else None,
                "vertical": suggestion.vertical,
                "prototype_vertical": PROTOTYPE_VERTICALS.get(suggestion.vertical),
                "products": [p.to_dict() for p in suggestion.products],
            }
        )
    taken = {row["vertical"] for row in rows}
    if len(rows) < limit and (top := _top_row(conn, user_id, backend_vertical(vertical), taken)):
        rows.append(top)
    for row in rows:
        row["products"] = preferences.keep_dicts(mine, row["products"])
    rows = [row for row in rows if row["products"]]
    return {"user_id": user_id, "interests": interests[:5], "rows": rows, "request_id": served_request_id()}


COMPLEMENT_SOURCES = 4  # intereses de los que "Para ti" busca complemento


def _complements(
    conn: Connection,
    sources: list[str],
    current: str | None,
    embedder: TextEmbedder | None,
    limit: int,
    spare: SpareConnector | None,
) -> list[tuple[str, Suggestion]]:
    """(interés, complemento) de las filas con concepto, en el orden de los intereses (de los primeros
    COMPLEMENT_SOURCES), hasta `limit` y sin repetir un complemento: lo mismo que buscarlos uno tras otro, cada uno sin
    los de las filas anteriores. Los primeros `limit` se buscan a la vez (`search_each`: hasta 3 conexiones extra y
    nunca la reserva del pool; sin ninguna, en serie), cada uno sin saber de los otros. Al juntarlos, uno que repite el
    complemento de una fila anterior se busca otra vez sin él; los demás quedan igual, porque `suggest_complement` sin
    persona da el primer candidato con productos y sacar otros candidatos no lo cambia. Si faltan filas, los intereses
    que siguen, en serie."""
    sources = sources[:COMPLEMENT_SOURCES]
    ahead = search_each(
        conn,
        sources[:limit],
        lambda connection, concept: suggest_complement(connection, [concept], current, embedder),
        spare,
    )
    shown: set[str] = set()
    found = []
    for i, concept in enumerate(sources):
        if len(found) >= limit:
            break
        suggestion = ahead[i] if i < len(ahead) else None
        if i >= len(ahead) or (suggestion is not None and suggestion.concept in shown):
            suggestion = suggest_complement(conn, [concept], current, embedder, shown)
        if suggestion is not None:
            shown.add(suggestion.concept)
            found.append((concept, suggestion))
    return found


TOP_REASON = "Lo más pedido estas semanas en {vertical}"


def _top_row(conn: Connection, user_id: str, current: str | None, taken: set[str]) -> dict | None:
    """ "Lo más pedido en…": la primera vertical, en el orden de la predicción para la persona (`next_verticals`), que
    el agente puede proponer (nunca Farmacia ni Licores), que no es la de la pantalla ni la de otra fila y que tiene
    algo que mostrar: hasta tres de los productos que más pide la población ahí (`trends`), con el precio de esa
    vertical, las guardias de las ofertas y las reglas de lo destacado, con los platos de su ciudad
    (`offers.engine.most_ordered`). La fila no tiene concepto; su `basis` dice la fuente."""
    population = config.MOTOR_POBLACION
    city = person_city(conn, user_id)
    for score in next_verticals(conn, user_id, population):
        vertical = score.vertical
        if not offerable_vertical(vertical) or vertical == current or vertical in taken:
            continue
        if products := most_ordered(conn, vertical, population, city):
            label = VERTICAL_LABELS.get(vertical, vertical)
            return {
                "kind": "lo_mas_pedido",
                "reason": contract_articles(TOP_REASON.format(vertical=label)),
                "concept": None,
                "vertical": vertical,
                "prototype_vertical": PROTOTYPE_VERTICALS.get(vertical),
                "products": products,
                "basis": [{"kind": "lo_mas_pedido", "id": vertical, "source": f"poblacion:{population}"}],
            }
    return None


# ── Sesión, perfil y eventos ────────────────────────────────────────────────
@app.post("/session")
def new_session(body: SessionIn, request: Request, conn: Connection = Depends(get_conn)) -> dict:
    """El id de este navegador y su token (X-User-Token). Un id viejo de la app (de antes de la identidad firmada) se
    reclama una sola vez y conserva lo que ya tenía; si no, una persona nueva, con un tope por IP al día (429). Aquí se
    le asigna su variante del grupo de control de las ofertas (`ofertas_control`, si está encendido): una vez y estable.
    `agent_enabled` es falso si quedó en el grupo de control ("Mochi apagado": la app no muestra a Mochi)."""
    user_id = identity.claim_legacy(conn, body.legacy_user_id)
    if user_id is None:
        client = request.client
        with _new_users_lock:
            retry = NEW_USERS.wait(client.host if client else "", write=False)
        if retry:
            conn.rollback()
            raise HTTPException(429, TOO_MANY, headers={"Retry-After": str(retry)})
        user_id = identity.create_user(conn)
    conn.commit()
    return {"user_id": user_id, "token": identity.sign(user_id), "agent_enabled": agent_enabled(conn, user_id)}


@app.get("/session")
def current_session(request: Request, conn: Connection = Depends(get_conn)) -> dict:
    """La sesión que ya tiene este navegador (la de su X-User-Token; sin él o con uno que no es de esta API, 401): su id
    y `agent_enabled`. La app la pide cada vez que abre, así sabe si la persona está en el grupo de control también al
    recargar, y quien ya tenía token recibe aquí su variante si el experimento se encendió después. El token de una
    persona borrada ya no sirve: 401, y la app pide una sesión nueva."""
    user_id = identity.current_user(request)
    if user_id is None or events.is_forgotten(conn, user_id):
        raise HTTPException(401, identity.NO_SESSION)
    return {"user_id": user_id, "agent_enabled": agent_enabled(conn, user_id)}


@app.get("/profile/{user_id}", dependencies=[Depends(owner_in_path)])
def get_profile(user_id: ShortPath, conn: Connection = Depends(get_conn)) -> dict:
    taxonomy = load_taxonomy()
    scores = events.profile(conn, user_id)
    return {
        "user_id": user_id,
        "interests": [
            {"concept": c, "label": taxonomy.concepts[c].label, "score": s}
            for c, s in scores.items()
            if c in taxonomy.concepts
        ],
    }


@app.get("/profile/{user_id}/gustos", dependencies=[Depends(owner_in_path)])
def tastes(user_id: ShortPath, conn: Connection = Depends(get_conn)) -> dict:
    """Los perfiles de gusto de la persona (`offers/profiles.py`): `{ perfiles: [{ id, nombre, emoji, gusto, nivel,
    principal, por_que, basis, conceptos }] }`, el principal primero; la lista va vacía sin perfiles. `gusto` completa
    "Veo que te gusta…" ("lo asiático") y `conceptos` da el nombre y el emoji de lo que cuenta el "por qué" (`pedidos` y
    `busquedas` de la `basis`). "Olvidar" borra o recalcula sus segmentos, y el perfil se va con ellos. Los perfiles son
    de Mochi: el grupo de control ("Mochi apagado") no tiene."""
    if mochi_off(conn, user_id):
        return {"perfiles": []}
    return {"perfiles": [profile.to_dict() for profile in active_profiles(conn, user_id)]}


@app.get("/profile/{user_id}/verticales", dependencies=[Depends(owner_in_path)])
def home_shortcuts(user_id: ShortPath, conn: Connection = Depends(get_conn)) -> dict:
    """El orden de los accesos de la Home (`motor/home.py`): `{ fixed, order: [{ id, score, reason }], personalized }`.
    Restaurantes y Turbo van fijos; los otros seis se ordenan por lo que la persona más usa. `request_id` es el id de
    esta respuesta: los toques a los accesos lo devuelven en sus eventos."""
    return {**home_verticals(conn, user_id), "request_id": served_request_id()}


@app.get("/profile/{user_id}/busquedas", dependencies=[Depends(owner_in_path)])
def searches_before_typing(user_id: ShortPath, conn: Connection = Depends(get_conn)) -> dict:
    """Lo que el buscador muestra antes de escribir (`events/searches.py`): `recientes` de la persona y `mas_buscado`
    de la población declarada (`poblacion`), con el id de esta respuesta para los eventos de lo que se toque."""
    return {
        "recientes": recent_searches(conn, user_id),
        "mas_buscado": top_searches(conn),
        "poblacion": config.MOTOR_POBLACION,
        "request_id": served_request_id(),
    }


@app.delete("/profile/{user_id}", dependencies=[Depends(owner_in_path)])
def forget(user_id: ShortPath, concept: ShortQuery | None = None, conn: Connection = Depends(get_conn)) -> dict:
    deleted = events.forget(conn, user_id, concept)
    if concept is not None:  # sin concepto se fue la persona entera, y sus preferencias en cascada
        deleted += preferences.forget_concept(conn, user_id, concept)
    refresh_user_conn(conn, user_id)  # la afinidad y la recompra, sin lo que olvidó
    conn.commit()
    return {"user_id": user_id, "concept": concept, "eventos_borrados": deleted}


@app.post("/events")
def post_events(
    body: EventsIn,
    request: Request,
    background: BackgroundTasks,
    # Alcance `function`, como /orders: la conexión se suelta antes del recálculo en segundo plano.
    conn: Connection = Depends(get_conn, scope="function"),
    connector=Depends(get_connector),
) -> dict:
    """Guarda los eventos del lote. Si trae la cancelación de un pedido, ya respondido recalcula el motor y los
    segmentos de la persona (un pedido cancelado deja de contar), como después de un pedido."""
    owner_of_body(request, body.user_id)
    saved = _save_events(lambda: nullcontext(conn), body)
    _recalc_if_cancelled(background, connector, body)
    return {"guardados": saved}


def _recalc_if_cancelled(background: BackgroundTasks, connector, body: EventsIn) -> None:
    """Una cancelación recalcula el motor y los segmentos de la persona, ya respondido: un pedido cancelado deja de
    contar. También una de "Rappi hoy": cancela el pedido en los dos modos (`events.store._record_cancellations`), y el
    de la propuesta pudo cancelarse con la app ya en "Rappi hoy". Vale para /events y para el beacon (lo que quedó en
    cola al cerrar la pestaña)."""
    if any(e.type == "order_cancelled" for e in body.events):
        background.add_task(recalculate_user_segments, connector, body.user_id)
        background.add_task(refresh_user, connector, body.user_id)


@app.post("/events/beacon", status_code=204)
async def post_events_beacon(request: Request, background: BackgroundTasks, connector=Depends(get_connector)) -> None:
    """Lo que queda en cola al cerrar la pestaña (navigator.sendBeacon). Llega como text/plain, que no necesita
    preflight de CORS; el contenido es el mismo JSON de /events, más el token de la persona (`token`: sendBeacon no
    manda cabeceras). Valida el origen, el tamaño y el token antes de pedir una conexión: una página ajena no gasta
    las del pool."""
    origin = request.headers.get("origin")
    # text/plain no tiene preflight: sin esta revisión, cualquier página abierta podía escribir eventos
    if origin and not origin_allowed(origin) and not is_same_origin(origin, request.headers.get("host")):
        raise HTTPException(403, "Origen no permitido")
    raw = await request.body()
    if len(raw) > MAX_BEACON_BYTES:
        raise HTTPException(413, "Demasiados eventos")
    try:
        body = BeaconIn.model_validate_json(raw)
    except ValidationError as exc:
        raise HTTPException(422, "Eventos inválidos") from exc
    identity.require_user(body.user_id, identity.verify(body.token))
    await run_in_threadpool(_save_events, connector, body)
    _recalc_if_cancelled(background, connector, body)


def _search_concept(e: EventIn) -> str | None:
    """El concepto de una búsqueda lo deduce el servidor (no se le cree al cliente), del texto corregido si lo hay:
    "paracetamool" no nombra nada, "paracetamol" sí. En "Rappi hoy" (`payload.mode` 'actual') no se aprende."""
    if e.payload.get("mode") == "actual":
        return None
    corrected = e.payload.get("corregida")
    text = corrected if isinstance(corrected, str) and corrected else e.query
    concepts = detect_concepts(text) if text else []
    return concepts[0] if concepts else None


def _save_events(connect, body: EventsIn) -> int:
    """`connect()` da la conexión (la del request, o una del pool para el beacon): se pide después de revisar los
    tipos."""
    if any(e.type not in events.CLIENT_EVENT_TYPES for e in body.events):
        raise HTTPException(400, "Tipo de evento no permitido")
    with connect() as conn:
        try:
            n = events.record(
                conn,
                [
                    events.Event(
                        user_id=body.user_id,
                        **{
                            **e.model_dump(),
                            "vertical": backend_vertical(e.vertical),
                            **({"concept_id": _search_concept(e)} if e.type == "search" else {}),
                            "items": [
                                {**item.model_dump(), "vertical": backend_vertical(item.vertical)} for item in e.items
                            ],
                        },
                    )
                    for e in body.events
                ],
                source="prototype",
                session=events.SessionInfo(**body.session.model_dump()) if body.session else None,
            )
        except ValueError as exc:
            raise rejected(exc, body.user_id) from exc
        conn.commit()
    return n


# Alcance `function`: la conexión, su turno y el cupo se sueltan al terminar el endpoint. Con el de siempre (`request`)
# FastAPI los suelta después de las tareas en segundo plano, y el recálculo pediría una segunda conexión con la primera
# todavía tomada.
@app.post("/orders", dependencies=[Depends(ORDERS_CAP, scope="function")])
def post_order(
    body: OrderIn,
    request: Request,
    background: BackgroundTasks,
    conn: Connection = Depends(get_conn, scope="function"),
    connector=Depends(get_connector),
) -> dict:
    """Guarda el pedido con el precio del catálogo en la tienda de cada línea (las que no tienen precio vigente quedan
    fuera y se cuentan en `lineas_omitidas`) y, ya respondido, recalcula los segmentos y el motor (afinidad y recompra)
    de esa persona (solo lo suyo, con otra conexión del pool, ya devuelta la del pedido). La vertical (una de su
    tienda) y el concepto de cada línea (el del catálogo) también los dice el servidor: alimentan el motor, los
    segmentos y el panel. Un reenvío con la misma `client_order_id` devuelve el pedido ya guardado."""
    owner_of_body(request, body.user_id)
    if body.client_order_id and (saved := events.saved_order(conn, body.user_id, body.client_order_id)):
        return {"order_id": saved[0], "lineas_omitidas": max(len(body.lines) - saved[1], 0)}
    vertical = backend_vertical(body.vertical)
    if vertical is None:  # un pedido es de una tienda: sin vertical del catálogo no se puede guardar
        raise HTTPException(400, f"Vertical desconocido: {body.vertical}")
    if body.autopedido and body.scheduled_for is not None:  # "Pedir por mí" pide para ahora, nunca programa
        raise HTTPException(400, "Un pedido de Mochi no se programa")
    if body.scheduled_for is not None and not _schedulable(body.scheduled_for):
        raise HTTPException(400, "Solo se programa para hoy o mañana")
    ordered = _one_store([line.model_dump() for line in body.lines], conn)
    store_id = next((line["store_id"] for line in ordered if line["store_id"] is not None), None)
    vertical = _order_vertical(conn, vertical, store_id)
    placed = _auto_order(conn, body) if body.autopedido else None
    lines, skipped = events.catalog_prices(conn, ordered)
    if not lines:  # sin decir cuál: la respuesta no sirve para sondear el catálogo
        raise HTTPException(400, "Producto no disponible")
    lines = _catalog_concepts(conn, lines)
    try:
        order_id = events.record_order(
            conn,
            body.user_id,
            body.session_id,
            body.cart_id,
            vertical,
            lines,
            source="prototype",
            mode=body.mode,
            pro=body.pro,
            placed=placed,
            scheduled_for=body.scheduled_for,
            delivery_type=body.delivery_type,
            client_order_id=body.client_order_id,
        )
    except ValueError as exc:  # un usuario de otra fuente (simulado)
        raise rejected(exc, body.user_id) from exc
    conn.commit()
    if skipped:
        log.warning("Pedido %s: %d línea(s) sin precio vigente quedaron fuera", order_id, skipped)
    background.add_task(recalculate_user_segments, connector, body.user_id)
    background.add_task(refresh_user, connector, body.user_id)
    return {"order_id": order_id, "lineas_omitidas": skipped}


def _one_store(lines: list[dict], conn: Connection) -> list[dict]:
    """Un pedido es de una tienda: un carro con dos restaurantes son dos pedidos (la app manda uno por tienda). La
    tienda de cada línea la dice el servidor (`line_stores`: la que trae o, en un plato, su restaurante), no solo la
    que manda el cliente; con dos, un 400. Cada plato queda con su restaurante. Un producto del catálogo sin tienda va
    en la del pedido, si otra línea la dice (con su precio de ahí, o fuera si ahí no se vende); si ninguna la dice, en
    la de su ficha (la oferta más barata, la que pone su precio): dos así de tiendas distintas también son un 400."""
    stores = line_stores(conn, lines)
    if not set(stores) - {None}:
        stores = [
            _detail_store(conn, line) if store is None and line["entity_type"] == "catalog_item" else store
            for line, store in zip(lines, stores, strict=True)
        ]
    known = set(stores) - {None}
    if len(known) > 1:
        raise HTTPException(400, "Un pedido es de una sola tienda")
    order_store = next(iter(known), None)
    return [
        {**line, "store_id": order_store if store is None and line["entity_type"] == "catalog_item" else store}
        for line, store in zip(lines, stores, strict=True)
    ]


def _detail_store(conn: Connection, line: dict) -> int | None:
    """La tienda de la ficha de un producto del catálogo (la de su oferta vigente más barata), o None."""
    detail = product_detail(conn, "catalog_item", line["entity_id"])
    return detail["store_id"] if detail else None


def _order_vertical(conn: Connection, vertical: str, store_id: int | None) -> str:
    """La vertical de un pedido es una de su tienda: la que manda la app si la tienda es de esa (una tienda puede ser de
    dos, como un súper que también es express) y, si no, la suya (`OWN_VERTICAL`; la de un restaurante es
    restaurantes). Sin tienda conocida, la que manda la app."""
    if store_id is None:
        return vertical
    row = conn.execute(
        f"""SELECT EXISTS (SELECT 1 FROM v_store_verticals v WHERE v.store_id = s.store_id AND v.vertical = %s),
                   {OWN_VERTICAL}
            FROM stores s WHERE s.store_id = %s""",
        (vertical, store_id),
    ).fetchone()
    return vertical if row is None or row[0] or row[1] is None else row[1]


def _catalog_concepts(conn: Connection, lines: list[dict]) -> list[dict]:
    """Las líneas con el concepto del catálogo (`item_concepts`), no el que manda el cliente (como el de una búsqueda,
    `_search_concept`); sin concepto asignado, ninguno."""
    rows = conn.execute(
        """SELECT ic.entity_type, ic.entity_id, ic.concept_id
           FROM unnest(%s::text[], %s::text[]) AS w(entity_type, entity_id)
           JOIN item_concepts ic USING (entity_type, entity_id)""",
        ([line["entity_type"] for line in lines], [line["entity_id"] for line in lines]),
    ).fetchall()
    found = {(kind, entity_id): concept for kind, entity_id, concept in rows}
    return [{**line, "concept_id": found.get((line["entity_type"], line["entity_id"]))} for line in lines]


SCHEDULE_AHEAD = timedelta(days=2)  # la app ofrece franjas de hoy y de mañana


def _schedulable(when: datetime) -> bool:
    """Una franja programada es futura (con un margen para el reloj del teléfono) y de hoy o mañana."""
    now = datetime.now(UTC)
    return now - timedelta(hours=1) <= when <= now + SCHEDULE_AHEAD


@app.get("/concepts")
def concepts() -> dict:
    taxonomy = load_taxonomy()
    return {
        "version": taxonomy.version,
        "concepts": [
            {"id": c.id, "name": c.name, "emoji": c.emoji, "group": c.parent, "sensitive": c.sensitive}
            for c in taxonomy.concepts.values()
        ],
    }


# ── Panel empresa ────────────────────────────────────────────────────────────
ANALYTICS = {
    "kpis": queries.kpis,
    "weekly": queries.weekly,
    "opportunities": queries.opportunities,
    "trends": queries.trends,
    "funnel": queries.funnel,
    "cohorts": queries.cohorts,
    "rhythm": queries.rhythm_histogram,
    "at-risk": queries.at_risk,
    "suggestions": queries.suggestions,
    "services": queries.services,
    "offers": queries.offers,
    "volver": queries.winback,
    "unmet": queries.unmet,
    "multi-vertical": queries.multi_vertical_retention,
    "pro": queries.pro_split,
    "affinity": queries.affinity,
    "assortment": queries.assortment_vs_demand,
    "combos": queries.combos,
    "motor": queries.motor,
    "home": queries.home,
    "presencia": queries.presence,
    "encuesta": queries.survey,
    "ctr-posicion": queries.ctr_by_position,
    "embudo-sesion": queries.session_funnel,
    "experimentos": queries.experiment_results,
    "verticales": queries.verticals,
    "audiencias": queries.audiences,
    "guardias": queries.guard_blocks,
}


# El panel: solo si API_ENABLE_ANALYTICS (apagado en producción, donde estas rutas responden 404). Se incluye al final.
analytics_router = APIRouter(prefix="/analytics", dependencies=[Depends(ANALYTICS_CAP)])


@analytics_router.get("/catalog")
def analytics_catalog(conn: Connection = Depends(get_analytics_conn)) -> dict:
    return {"source": "catalogo_real", "data": queries.catalog_health(conn)}


# "Juzgar la búsqueda": la muestra de pares a ciegas (sin método ni posición) y el juicio de quien juzga, que se guarda
# en search_judgments (eval/human_judgments.py). `juez` es un rótulo como "J1", nunca un nombre.
Judge = Annotated[str, Query(pattern=human_judgments.JUDGE.pattern)]


class JudgmentIn(Clean):
    nivel: Literal[0, 1, 2]  # 2 "sirve", 1 "a medias", 0 "no sirve"
    juez: str = Field(default="", pattern=human_judgments.JUDGE.pattern)


@analytics_router.get("/juicio-busqueda/pares")
def judging_pairs(juez: Judge = "", conn: Connection = Depends(get_analytics_conn)) -> dict:
    return human_judgments.pairs_to_judge(conn, juez)


@analytics_router.get("/juicio-busqueda/avance")
def judging_progress(juez: Judge = "", conn: Connection = Depends(get_analytics_conn)) -> dict:
    return human_judgments.progress(conn, juez)


@analytics_router.put("/juicio-busqueda/pares/{pair_id}")
def judge_pair(
    body: JudgmentIn, pair_id: str = Path(pattern=r"^P[0-9a-f]{10}$"), conn: Connection = Depends(get_analytics_conn)
) -> dict:
    """Guarda (o reemplaza) el juicio y devuelve el avance de ese juez."""
    try:
        human_judgments.save(conn, pair_id, body.nivel, body.juez)
    except human_judgments.UnknownPair:
        raise HTTPException(404, "Ese par no es de la muestra") from None
    conn.commit()
    return human_judgments.progress(conn, body.juez)


@analytics_router.get("/audiencias/{audience_id}")
def analytics_audience(
    audience_id: str,
    source: Literal["synthetic", "prototype"] = "synthetic",
    conn: Connection = Depends(get_analytics_conn),
) -> dict:
    """Los ids seudónimos de una audiencia, para llevarla a una campaña. 404 si no existe o no llega al mínimo de
    personas: una audiencia que el panel no muestra tampoco se entrega."""
    members = queries.audience_members(conn, audience_id, source)
    if members is None:
        raise HTTPException(404, f"Audiencia desconocida o bajo el mínimo de personas: {audience_id}")
    return {"source": source, "data": members}


@analytics_router.get("/{name}")
def analytics(
    name: str, source: Literal["synthetic", "prototype"] = "synthetic", conn: Connection = Depends(get_analytics_conn)
) -> dict:
    if name not in ANALYTICS:
        raise HTTPException(404, f"Métrica desconocida: {name}")
    return {"source": source, "data": ANALYTICS[name](conn, source)}


# ── Auxiliares ───────────────────────────────────────────────────────────────
def _auto_order(conn: Connection, body: OrderIn) -> dict:
    """Un pedido que Mochi hizo solo, ya cerrada la ventana de deshacer: solo en la propuesta, fuera del grupo de
    control ("Mochi apagado": uno que la app tenía pendiente de antes no se guarda) y si sigue siendo lo de siempre y
    pasa cada límite (`autonomy.check_order`). Si no, un 409 con el motivo (`detail.motivo`): la app lo deja para
    revisar antes. Devuelve el sobre de su `order_placed`: origen `agent-autopedido` y la `basis`."""
    if mochi_off(conn, body.user_id):
        raise HTTPException(409, {"codigo": "mochi_apagado", "motivo": MOCHI_OFF})
    stores = {line.store_id for line in body.lines}
    decision, why = (
        autonomy.check_order(conn, body.user_id, next(iter(stores)), [line.model_dump() for line in body.lines])
        if body.mode == "propuesta" and len(stores) == 1
        else (autonomy.Decision(False, "distinto", autonomy.REASONS["distinto"]), [])
    )
    if not decision.allowed:
        raise HTTPException(409, {"codigo": decision.code, "motivo": decision.text})
    return {
        "surface": "agent",
        "origin": autonomy.ORIGIN,
        "request_id": body.autopedido.request_id,
        "payload": {"autopedido": True, "basis": why},
    }


def _context(conn, vertical, user_id, profile, shown_topics, mode) -> Context:
    if profile is None and user_id and mode == "propuesta":
        profile = events.profile(conn, user_id)
    vertical = _searchable(conn, backend_vertical(vertical))
    mine = preferences.load(conn, user_id) if mode == "propuesta" else None  # en "Rappi hoy", ninguna
    cross_today = events.cross_suggestions_today(conn, user_id) if user_id and mode == "propuesta" else 0
    # Estas lecturas no quedan abiertas mientras se calcula el vector del mensaje (como en `/search`: ver `retrieve`).
    conn.commit()
    return Context(
        vertical, profile or {}, list(shown_topics), mode, user_id=user_id, preferences=mine, cross_today=cross_today
    )


def _searchable(conn: Connection, vertical: str | None) -> str | None:
    """Un vertical todavía sin documentos (Turbo, antes de que termine la descarga) haría que todo diera "no está"
    y se anotara como demanda: se usa el más parecido o, si tampoco tiene, el agente deduce el vertical del mensaje."""
    for candidate in (vertical, EMPTY_VERTICAL_FALLBACK.get(vertical)):
        if (
            candidate
            and conn.execute(
                "SELECT EXISTS (SELECT 1 FROM search_documents WHERE vertical = %s)", (candidate,)
            ).fetchone()[0]
        ):
            return candidate
    return None


def _log_ask(conn, user_id, session_id, text, response, modality, mode, kind="ask", private=False) -> None:
    """Registra la consulta (redactada) para tendencias y demanda no satisfecha. En "Rappi hoy" no se aprende. `kind` es
    `ask` (una pregunta a Mochi) o `search` (la búsqueda de siempre que responde al grupo de control). `private`: lo
    escrito es una preferencia aunque `response` no lo diga (la búsqueda del grupo de control)."""
    if not user_id or not session_id:
        return
    concepts = response.get("intent", {}).get("concepts") or []
    # Lo que dice de sí misma ("no como maní") no queda como consulta: una alergia es un dato de salud y no va a las
    # tendencias, la demanda ni el panel.
    private = private or response.get("intent", {}).get("kind") == "preferencia"
    event = events.Event(
        user_id=user_id,
        session_id=session_id,
        type=kind,
        vertical=response.get("vertical"),
        concept_id=concepts[0] if concepts and mode == "propuesta" and not private else None,
        query=None if private else text,
        modality=modality,
        results=len(response.get("products", [])),
        unmet=bool(response.get("unmet")) and not private,
        # Como en la búsqueda, lo que se buscó si Mochi corrigió un error de tipeo.
        payload={
            "mode": mode,
            "intent": response.get("intent", {}).get("kind"),
            **({"corregida": response["corrected_query"]} if response.get("corrected_query") and not private else {}),
        },
        surface="agent",
        request_id=response.get("request_id"),
    )
    try:
        with conn.transaction():  # un error deja la conexión lista para lo que sigue
            events.record(conn, [event], source="prototype")
    except ValueError:  # un id de usuario simulado: la respuesta sale igual, no se registra
        return
    except Error as exc:  # registrar es secundario: la respuesta ya está calculada y sale igual
        log.warning("No se pudo registrar la consulta; la respuesta sale igual (%s)", _db_error(exc))
        return
    conn.commit()


if config.API_ENABLE_ANALYTICS:
    app.include_router(analytics_router)
app.include_router(catalog_router)
app.include_router(agent_router)
app.include_router(preferences_router)
app.include_router(autonomy_router)
