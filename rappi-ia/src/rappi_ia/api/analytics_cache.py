"""Caché en memoria de las métricas del panel (`GET /analytics/{name}` y `GET /analytics/catalog`), por proceso.

Guarda la respuesta entera (estado 200, cabeceras y cuerpo) por métrica y fuente durante API_ANALYTICS_CACHE_S
segundos; lo de `source=prototype`, a lo más PROTOTYPE_TTL_S, para que "Actualizar" en el panel muestre pronto lo que
la gente hace en la app durante la demo. Es un middleware ASGI, el más interno: un acierto responde sin llegar a la
ruta, o sea sin esperar el cupo del panel (ANALYTICS_CAP) ni pedir una conexión, y el log, CORS y el tope por IP siguen
por fuera. Solo pasa por aquí lo que no depende de quién pide ni escribe: un GET de una métrica que `cacheable` acepta
(no los juicios de la búsqueda, ni los ids de una audiencia o de las personas en riesgo). Lo que no sale con 200, o con
una excepción, no se guarda.

- En frío, la primera petición de una clave la calcula y las que llegan mientras tanto esperan ese resultado, a lo más
  `wait_s`. Si no queda guardado (falló o tardó más), cada una va a la ruta como si no hubiera caché: un cálculo que
  falla no deja a las demás en fila, una detrás de otra.
- Vencida, se sigue sirviendo al tiro mientras la primera petición que la encontró vencida la recalcula (esa sí
  espera). Es lo más simple que cumple: sin hilos aparte ni peticiones inventadas, el recálculo es una petición normal,
  con su cupo, su conexión, su log y sus errores, y a lo más una persona por clave espera.

Todo corre en el event loop, sin candados: entre dos `await` nadie más toca los diccionarios.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import anyio
from starlette.datastructures import QueryParams

METRIC_PATH = re.compile(r"/analytics/([^/]+)")
SOURCES = ("synthetic", "prototype")  # los de la ruta: otro valor es un 422 y no pasa por la caché
DEFAULT_SOURCE = "synthetic"  # sin `source`, la misma respuesta que con `source=synthetic`
NO_SOURCE = ("catalog",)  # métricas que no leen `source`: una sola entrada para cualquier valor
PROTOTYPE_TTL_S = 10.0


@dataclass(frozen=True)
class Entry:
    stored_at: float
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes
    route: Any  # la ruta que la calculó: el log de un acierto la nombra igual que el de un cálculo


class AnalyticsCache:
    """Las respuestas guardadas y las claves que alguien está calculando. `ttl_s` <= 0: sin caché. `wait_s`: lo que
    una petición en frío espera a quien calcula su clave."""

    def __init__(self, ttl_s: float, wait_s: float, clock: Callable[[], float] = time.monotonic):
        self.ttl_s = ttl_s
        self.wait_s = wait_s
        self.clock = clock
        self.entries: dict[tuple[str, str], Entry] = {}
        self.computing: dict[tuple[str, str], anyio.Event] = {}

    def fresh(self, key: tuple[str, str], entry: Entry) -> bool:
        ttl = min(self.ttl_s, PROTOTYPE_TTL_S) if key[1] == "prototype" else self.ttl_s
        return self.clock() - entry.stored_at < ttl

    def clear(self) -> None:
        self.entries.clear()
        self.computing.clear()


class CachedAnalytics:
    """Middleware ASGI de la caché. `cacheable(name)`: ¿la métrica de `/analytics/{name}` se puede guardar?"""

    def __init__(self, app, cache: AnalyticsCache, cacheable: Callable[[str], bool]):
        self.app = app
        self.cache = cache
        self.cacheable = cacheable

    async def __call__(self, scope, receive, send):
        key = self._key(scope)
        if key is None:
            await self.app(scope, receive, send)
            return
        cache = self.cache
        entry = cache.entries.get(key)
        computing = cache.computing.get(key)
        if entry is not None and (computing is not None or cache.fresh(key, entry)):
            await _replay(entry, scope, send)
            return
        if computing is not None:  # en frío y alguien la calcula: espera su resultado
            with anyio.move_on_after(cache.wait_s):
                await computing.wait()
            entry = cache.entries.get(key)
            if entry is not None:
                await _replay(entry, scope, send)
            else:  # falló o tarda demasiado: a la ruta, sin volver a la fila
                await self.app(scope, receive, send)
            return
        done = cache.computing[key] = anyio.Event()
        try:
            await self._compute(key, scope, receive, send)
        finally:
            if cache.computing.get(key) is done:
                del cache.computing[key]
            done.set()

    def _key(self, scope) -> tuple[str, str] | None:
        if scope["type"] != "http" or scope["method"] != "GET" or self.cache.ttl_s <= 0:
            return None
        match = METRIC_PATH.fullmatch(scope["path"])
        if match is None or not self.cacheable(match.group(1)):
            return None
        if match.group(1) in NO_SOURCE:
            return scope["path"], ""
        source = QueryParams(scope["query_string"]).get("source", DEFAULT_SOURCE)
        return (scope["path"], source) if source in SOURCES else None

    async def _compute(self, key, scope, receive, send) -> None:
        """Pasa la petición a la ruta y guarda su respuesta si salió con 200."""
        status, headers, chunks = 0, (), []

        async def keep(message):
            nonlocal status, headers
            if message["type"] == "http.response.start":
                # Una copia antes de mandarla: los middlewares de afuera (CORS, el log) agregan cabeceras a esa lista
                status, headers = message["status"], tuple(message.get("headers", ()))
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))
            await send(message)

        await self.app(scope, receive, keep)
        if status == 200:
            self.cache.entries[key] = Entry(self.cache.clock(), headers, b"".join(chunks), scope.get("route"))


async def _replay(entry: Entry, scope, send) -> None:
    if entry.route is not None:
        scope["route"] = entry.route  # el log (`route_template`) la lee del scope al terminar
    await send({"type": "http.response.start", "status": 200, "headers": list(entry.headers)})
    await send({"type": "http.response.body", "body": entry.body})
