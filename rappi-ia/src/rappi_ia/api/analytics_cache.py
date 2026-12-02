"""Caché en memoria de las métricas del panel (`GET /analytics/{name}` y `GET /analytics/catalog`), por proceso.

Guarda la respuesta entera (estado 200, cabeceras y cuerpo) por métrica y fuente durante API_ANALYTICS_CACHE_S
segundos. Es un middleware ASGI, el más interno: un acierto responde sin llegar a la ruta, o sea sin esperar el cupo del
panel (ANALYTICS_CAP) ni pedir una conexión, y el log, CORS y el tope por IP siguen por fuera. Solo pasa por aquí lo
que no depende de quién pide ni escribe: un GET de una métrica de `ANALYTICS` o del catálogo (no los juicios de la
búsqueda ni los ids de una audiencia). Lo que no sale con 200, o con una excepción, no se guarda.

- En frío, la primera petición de una clave la calcula y las que llegan mientras tanto esperan ese resultado.
- Vencida, se sigue sirviendo al tiro mientras la primera petición que la encontró vencida la recalcula (esa sí
  espera). Es lo más simple que cumple: sin hilos aparte ni peticiones inventadas, el recálculo es una petición normal,
  con su cupo, su conexión, su log y sus errores, y a lo más una persona por clave espera.

Todo corre en el event loop, sin candados: entre dos `await` nadie más toca los diccionarios.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass

import anyio
from starlette.datastructures import QueryParams

METRIC_PATH = re.compile(r"/analytics/([^/]+)")
DEFAULT_SOURCE = "synthetic"  # el de la ruta: sin `source`, la misma respuesta que con `source=synthetic`


@dataclass(frozen=True)
class Entry:
    stored_at: float
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes


class AnalyticsCache:
    """Las respuestas guardadas y las claves que alguien está calculando. `ttl_s` <= 0: sin caché."""

    def __init__(self, ttl_s: float, clock: Callable[[], float] = time.monotonic):
        self.ttl_s = ttl_s
        self.clock = clock
        self.entries: dict[tuple[str, str], Entry] = {}
        self.computing: dict[tuple[str, str], anyio.Event] = {}

    def fresh(self, entry: Entry) -> bool:
        return self.clock() - entry.stored_at < self.ttl_s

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
        while True:
            entry = cache.entries.get(key)
            computing = cache.computing.get(key)
            if entry is not None and (computing is not None or cache.fresh(entry)):
                await _replay(entry, send)
                return
            if computing is None:
                break
            await computing.wait()  # en frío: espera a quien la calcula y vuelve a mirar (si falló, la calcula otro)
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
        return scope["path"], QueryParams(scope["query_string"]).get("source", DEFAULT_SOURCE)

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
            self.cache.entries[key] = Entry(self.cache.clock(), headers, b"".join(chunks))


async def _replay(entry: Entry, send) -> None:
    await send({"type": "http.response.start", "status": 200, "headers": list(entry.headers)})
    await send({"type": "http.response.body", "body": entry.body})
