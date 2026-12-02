"""La caché del panel (`api/analytics_cache.py`), sin base: un acierto no recalcula, ni espera el cupo, ni pide
conexión; vencida, se sirve mientras una sola petición la recalcula; en frío se calcula una vez, y si eso falla las
demás no hacen fila; con 0 no guarda; los errores y lo que no es una métrica de solo lectura no se guardan."""

import logging
import threading
import time
from contextlib import contextmanager
from types import SimpleNamespace

import anyio
import pytest
from fastapi import HTTPException

from owner_client import OwnerClient
from rappi_ia.api import app as api
from rappi_ia.api.analytics_cache import PROTOTYPE_TTL_S

TTL_S = 60


@pytest.fixture
def opened():
    return []


@pytest.fixture
def now(monkeypatch):
    """El reloj de la caché: los tests lo adelantan para vencer una entrada."""
    clock = [1000.0]
    monkeypatch.setattr(api.ANALYTICS_CACHE, "clock", lambda: clock[0])
    return clock


@pytest.fixture
def client(opened, now, monkeypatch):
    def conn_override():
        opened.append("get_conn")
        yield SimpleNamespace(commit=lambda: None, execute=lambda *_: None)  # solo el statement_timeout del panel

    monkeypatch.setattr(api.ANALYTICS_CACHE, "ttl_s", TTL_S)
    api.ANALYTICS_CACHE.clear()
    api.app.dependency_overrides[api.get_conn] = conn_override
    try:
        with OwnerClient(api.app) as test_client:
            yield test_client
    finally:
        api.app.dependency_overrides.clear()
        api.ANALYTICS_CACHE.clear()  # nada queda para el test siguiente


class Metric:
    """Una métrica falsa que cuenta sus cálculos. Con `hold`, el cálculo número `hold` se queda esperando `release`."""

    def __init__(self, hold: int | None = None):
        self.calls = 0
        self.hold = hold
        self.inside = threading.Event()
        self.release = threading.Event()

    def __call__(self, conn, source):
        self.calls += 1
        n = self.calls
        if n == self.hold:
            self.inside.set()
            assert self.release.wait(timeout=10)
        return {"calculo": n, "source": source}


@pytest.fixture
def kpis(monkeypatch):
    metric = Metric()
    monkeypatch.setitem(api.ANALYTICS, "kpis", metric)
    return metric


@contextmanager
def full(client, cap):
    """Todos los cupos ocupados, como si otros requests estuvieran adentro."""

    def take():
        taken = 0
        while True:
            try:
                cap.slots.acquire_nowait()
            except anyio.WouldBlock:
                return taken
            taken += 1

    taken = client.portal.call(take)
    try:
        yield
    finally:
        for _ in range(taken):
            client.portal.call(cap.slots.release)


def test_a_hit_does_not_recompute_wait_for_its_slot_or_ask_for_a_connection(client, opened, kpis):
    first = client.get("/analytics/kpis", params={"source": "synthetic"})
    assert first.json() == {"source": "synthetic", "data": {"calculo": 1, "source": "synthetic"}}
    assert opened == ["get_conn"]

    with full(client, api.ANALYTICS_CAP):  # sin cupo libre, un acierto responde igual (y al tiro)
        start = time.monotonic()
        again = client.get("/analytics/kpis")  # sin `source` es la misma clave que `source=synthetic`
        assert time.monotonic() - start < 1

    assert again.status_code == 200 and again.content == first.content
    assert again.headers["content-type"] == "application/json"
    assert kpis.calls == 1 and opened == ["get_conn"]

    assert client.get("/analytics/kpis", params={"source": "prototype"}).json()["data"]["calculo"] == 2  # otra fuente


def test_the_catalog_is_cached_too(client, opened, monkeypatch):
    health = Metric()
    monkeypatch.setattr(api.queries, "catalog_health", lambda conn: health(conn, None))

    assert client.get("/analytics/catalog").json()["data"]["calculo"] == 1
    assert client.get("/analytics/catalog").json()["data"]["calculo"] == 1
    assert health.calls == 1 and opened == ["get_conn"]


def test_a_stale_entry_is_served_while_one_request_recomputes_it(client, now, kpis):
    assert client.get("/analytics/kpis").json()["data"]["calculo"] == 1
    now[0] += TTL_S + 1
    kpis.hold = 2
    refreshed = []
    refresher = threading.Thread(target=lambda: refreshed.append(client.get("/analytics/kpis").json()))
    refresher.start()
    assert kpis.inside.wait(timeout=5)  # la primera que la encontró vencida la recalcula

    meanwhile = [client.get("/analytics/kpis").json()["data"]["calculo"] for _ in range(3)]
    assert meanwhile == [1, 1, 1]  # las demás reciben la vieja, sin esperar ni recalcular
    kpis.release.set()
    refresher.join(timeout=10)

    assert refreshed[0]["data"]["calculo"] == 2
    assert client.get("/analytics/kpis").json()["data"]["calculo"] == 2  # ya guardada, fresca
    assert kpis.calls == 2


def waiting_for(client, path: str, source: str = "synthetic") -> int:
    """Cuántas peticiones esperan a quien calcula esa clave (leído en el loop de la app)."""

    def count() -> int:
        computing = api.ANALYTICS_CACHE.computing.get((path, source))
        return computing.statistics().tasks_waiting if computing else 0

    return client.portal.call(count)


def until(condition, timeout: float = 5) -> bool:
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.01)
    return True


def test_cold_concurrent_requests_compute_once(client, opened, monkeypatch):
    kpis = Metric(hold=1)
    monkeypatch.setitem(api.ANALYTICS, "kpis", kpis)
    replies = []
    threads = [threading.Thread(target=lambda: replies.append(client.get("/analytics/kpis"))) for _ in range(8)]
    for thread in threads:
        thread.start()
    assert kpis.inside.wait(timeout=5)
    assert until(lambda: waiting_for(client, "/analytics/kpis") == 7)  # las demás esperan el resultado
    kpis.release.set()
    for thread in threads:
        thread.join(timeout=10)

    assert [r.status_code for r in replies] == [200] * 8
    assert {r.json()["data"]["calculo"] for r in replies} == {1}
    assert kpis.calls == 1 and opened == ["get_conn"]


def test_when_the_cold_computation_fails_the_others_go_to_the_route_without_queueing(client, monkeypatch):
    """Antes, cada una que esperaba lo volvía a intentar de a una: con un 504 a los 30 s, la persona k esperaba k×30 s.
    Ahora, si al despertar no hay nada guardado, todas van a la ruta a la vez (dentro del cupo del panel)."""
    first_inside, first_release = threading.Event(), threading.Event()
    later_inside, later_release = [threading.Event(), threading.Event()], threading.Event()
    calls = []

    def failing(conn, source):
        calls.append(source)
        n = len(calls)
        if n == 1:
            first_inside.set()
            assert first_release.wait(timeout=10)
        else:
            later_inside[n - 2].set()
            assert later_release.wait(timeout=10)
        raise HTTPException(504, "La consulta tardó demasiado")

    monkeypatch.setitem(api.ANALYTICS, "kpis", failing)
    replies = []
    threads = [threading.Thread(target=lambda: replies.append(client.get("/analytics/kpis"))) for _ in range(3)]
    for thread in threads:
        thread.start()
    assert first_inside.wait(timeout=5)
    assert until(lambda: waiting_for(client, "/analytics/kpis") == 2)
    first_release.set()

    # Las dos que esperaban están adentro de la ruta al mismo tiempo, no una detrás de la otra
    assert later_inside[0].wait(timeout=5) and later_inside[1].wait(timeout=5)
    later_release.set()
    for thread in threads:
        thread.join(timeout=10)

    assert [r.status_code for r in replies] == [504] * 3
    assert api.ANALYTICS_CACHE.entries == {} and api.ANALYTICS_CACHE.computing == {}


def test_a_cold_wait_has_a_limit(client, monkeypatch):
    """Quien espera a un cálculo lento se rinde a los `wait_s` y va a la ruta por su cuenta."""
    kpis = Metric(hold=1)
    monkeypatch.setitem(api.ANALYTICS, "kpis", kpis)
    monkeypatch.setattr(api.ANALYTICS_CACHE, "wait_s", 0.2)
    slow = []
    first = threading.Thread(target=lambda: slow.append(client.get("/analytics/kpis").json()))
    first.start()
    assert kpis.inside.wait(timeout=5)

    assert client.get("/analytics/kpis").json()["data"]["calculo"] == 2  # no esperó al primero
    kpis.release.set()
    first.join(timeout=10)

    assert slow[0]["data"]["calculo"] == 1


def test_the_cold_wait_is_the_panel_limit():
    assert api.ANALYTICS_CACHE.wait_s == api.config.API_TIMEOUT_ANALYTICS_MS / 1000


def test_prototype_numbers_expire_sooner(client, now, kpis):
    """Con "Prototipo", "Actualizar" muestra pronto lo que la gente hizo en la app; lo simulado dura
    API_ANALYTICS_CACHE_S."""
    assert client.get("/analytics/kpis", params={"source": "prototype"}).json()["data"]["calculo"] == 1
    assert client.get("/analytics/kpis", params={"source": "synthetic"}).json()["data"]["calculo"] == 2
    now[0] += PROTOTYPE_TTL_S + 1

    assert client.get("/analytics/kpis", params={"source": "prototype"}).json()["data"]["calculo"] == 3
    assert client.get("/analytics/kpis", params={"source": "synthetic"}).json()["data"]["calculo"] == 2


def test_only_known_sources_are_keys(client, monkeypatch, kpis):
    """El catálogo no lee `source`: una sola entrada para cualquier valor. Las demás, solo las dos fuentes."""
    health = Metric()
    monkeypatch.setattr(api.queries, "catalog_health", lambda conn: health(conn, None))
    for n in range(5):
        assert client.get("/analytics/catalog", params={"source": f"z{n}"}).status_code == 200
    assert client.get("/analytics/kpis", params={"source": "z0"}).status_code == 422

    assert health.calls == 1 and kpis.calls == 0
    assert list(api.ANALYTICS_CACHE.entries) == [("/analytics/catalog", "")]
    assert api.ANALYTICS_CACHE.computing == {}


def test_a_hit_is_logged_with_its_route(client, kpis, caplog):
    """El log de un acierto nombra la ruta, como el de un cálculo, y no queda entre los "<sin ruta>" (404) del
    resumen."""
    caplog.set_level(logging.INFO, logger="rappi_ia.api.logs")
    for _ in range(2):
        assert client.get("/analytics/kpis").status_code == 200

    lines = [r.getMessage() for r in caplog.records if r.name == "rappi_ia.api.logs"]
    assert [line.rsplit(" ", 2)[0] for line in lines] == ["GET /analytics/{name} 200"] * 2
    assert kpis.calls == 1


def test_zero_turns_it_off(client, opened, kpis, monkeypatch):
    monkeypatch.setattr(api.ANALYTICS_CACHE, "ttl_s", 0)

    assert [client.get("/analytics/kpis").json()["data"]["calculo"] for _ in range(2)] == [1, 2]
    assert api.ANALYTICS_CACHE.entries == {} and opened == ["get_conn", "get_conn"]


def test_errors_are_not_cached(client, monkeypatch):
    calls = []

    def flaky(conn, source):
        calls.append(source)
        if len(calls) == 1:
            raise HTTPException(503, "ocupada")
        if len(calls) == 2:
            raise RuntimeError("se cayó")
        return {"ok": True}

    monkeypatch.setitem(api.ANALYTICS, "kpis", flaky)

    assert client.get("/analytics/kpis").status_code == 503
    with pytest.raises(RuntimeError):
        client.get("/analytics/kpis")
    assert api.ANALYTICS_CACHE.entries == {} and api.ANALYTICS_CACHE.computing == {}
    assert client.get("/analytics/kpis").json()["data"] == {"ok": True}
    assert len(calls) == 3


def test_judgments_and_person_ids_are_not_cached(client, opened, monkeypatch):
    """Los juicios de la búsqueda dependen de quién juzga y cambian con cada PUT; los ids seudónimos de una audiencia o
    de las personas en riesgo no se guardan en memoria (tras "Borrar mis datos" seguirían ahí)."""
    progress, members, at_risk = [], [], Metric()
    monkeypatch.setattr(api.human_judgments, "progress", lambda conn, judge: progress.append(judge) or {"n": 0})
    monkeypatch.setattr(api.queries, "audience_members", lambda conn, a, s: members.append(a) or ["u1"])
    monkeypatch.setitem(api.ANALYTICS, "at-risk", at_risk)

    for _ in range(2):
        assert client.get("/analytics/juicio-busqueda/avance", params={"juez": "J1"}).status_code == 200
        assert client.get("/analytics/audiencias/a1").status_code == 200
        assert client.get("/analytics/at-risk").status_code == 200

    assert progress == ["J1", "J1"] and members == ["a1", "a1"] and at_risk.calls == 2
    assert api.ANALYTICS_CACHE.entries == {} and len(opened) == 6


def test_a_hit_gets_the_cors_headers_of_its_own_request(client, kpis):
    """La entrada guarda las cabeceras de la ruta, no las que CORS le agregó a quien la calculó."""
    first = client.get("/analytics/kpis", headers={"Origin": "http://localhost:5175"})
    second = client.get("/analytics/kpis", headers={"Origin": "http://localhost:5174"})
    other = client.get("/analytics/kpis", headers={"Origin": "https://otro.example"})

    assert first.headers["access-control-allow-origin"] == "http://localhost:5175"
    assert second.headers.get_list("access-control-allow-origin") == ["http://localhost:5174"]
    assert "access-control-allow-origin" not in other.headers
    assert kpis.calls == 1
