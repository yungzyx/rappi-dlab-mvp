"""Contrato API-app: las respuestas reales de la API sobre el catálogo de prueba son los ejemplos que usa la app.

Cada `Example` de `CONTRACT` se pide con servicios livianos (embeddings falsos y redacción por plantilla) sobre el
catálogo de `seed_demo`; su estado y su cuerpo se comparan con `prototipo-app/src/api/fixtures/<nombre>.json`. Los
tests de la app leen esos mismos archivos: si la API cambia una respuesta, este test falla en el CI hasta que se corra
`make contract`, y el cambio queda a la vista en el diff de la app. Un archivo sin su `Example` también falla.

Las métricas del uso del MVP en el panel (`PANEL_METRICS`) siguen la misma regla en `dashboard-empresa/src/fixtures/`:
`prototype` sale de un recorrido por la API y `synthetic` de una simulación chica con semilla fija. Cada archivo lleva
su `guardado` ({origen, fecha}), que el panel muestra cuando usa la respuesta guardada; la fecha es la de la última vez
que se escribió y no cuenta en la comparación. Las demás respuestas del panel (los fixtures de 1.500 usuarios,
`PANEL_SHAPE`) las guarda `npm run fixtures` desde una API en marcha, y aquí solo se revisa su forma: las mismas claves
y tipos que la API sobre el catálogo de prueba.
"""

import json
import os
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

from owner_client import OwnerClient
from rappi_ia.agent.compose import TemplateComposer
from rappi_ia.agent.rappi_agent import RappiAgent
from rappi_ia.api import app as api
from rappi_ia.api import identity
from rappi_ia.api.services import Services
from rappi_ia.demo.seed import seed_demo
from rappi_ia.embeddings.base import HashEmbedder
from rappi_ia.events import store as events
from rappi_ia.events.synth import generate
from rappi_ia.motor.build import build_motor, refresh_user_conn
from rappi_ia.motor.model import TZ
from rappi_ia.offers import autonomy

FIXTURES = Path(__file__).resolve().parents[3] / "prototipo-app" / "src" / "api" / "fixtures"
PANEL_FIXTURES = Path(__file__).resolve().parents[3] / "dashboard-empresa" / "src" / "fixtures"
PANEL_METRICS = (
    "offers",
    "unmet",
    "combos",
    "motor",
    "volver",
    "ctr-posicion",
    "embudo-sesion",
    "pro",
    "presencia",
    "experimentos",
    "verticales",
    "audiencias",
    "guardias",
)
# Las métricas de /analytics que guarda `npm run fixtures` (dashboard-empresa/scripts/update-fixtures.mjs).
PANEL_SHAPE = ("kpis", "weekly", "opportunities", "trends", "at-risk", "suggestions", "services", "assortment")
CATALOG_DAY = datetime(2026, 10, 18, 12, tzinfo=TZ)  # el precio más nuevo de la semilla, en los ejemplos
PANEL_ORIGINS = {
    "prototype": "make contract · recorrido corto sobre el catálogo de prueba inventado",
    "synthetic": "make contract · simulación chica con semilla fija (40 personas, 8 semanas)",
}


@dataclass(frozen=True)
class Example:
    """Una petición a la API cuya respuesta es el ejemplo `<name>.json` que usa la app.

    Con `status=204` no hay cuerpo que guardar: el ejemplo es solo el estado. Cada test parte de una base nueva: un
    ejemplo que lee lo que otro guardó nombra a ese otro en `after`, y el test lo pide antes.
    """

    name: str
    method: str
    path: str  # con su query string, si la tiene
    body: dict | None = None
    status: int = 200
    after: str | None = None  # el Example que se pide antes: cada test parte de una base nueva
    user: str | None = None  # la persona cuyo token va en X-User-Token, si la ruta no lleva su id (GET /session)


# Las etapas siguientes agregan aquí los endpoints que la app consume.
CONTRACT: tuple[Example, ...] = (
    Example("health", "GET", "/health"),
    Example("catalog-vertical-stores", "GET", "/catalog/verticals/supermercado/stores"),
    Example("catalog-store", "GET", "/catalog/stores/9101"),
    Example("catalog-store-page-2", "GET", "/catalog/stores/9101?page=2"),
    Example("catalog-product", "GET", "/catalog/products/catalog_item/91001"),
    Example("catalog-restaurants", "GET", "/catalog/restaurants"),
    # Los chips de la lista: "Destacados" (regla propia) por más opiniones.
    Example("catalog-restaurants-filtros", "GET", "/catalog/restaurants?top=true&sort=recommended"),
    # El chocolate en cuatro tiendas (precio, tiempo y envío) y los tallarines agotados en el súper Centro (similares).
    Example("catalog-product-stores", "GET", "/catalog/products/catalog_item/92002/stores"),
    Example("catalog-product-stores-agotado", "GET", "/catalog/products/catalog_item/91101/stores?store_id=9101"),
    # "Para ti" en la tienda express Centro para quien le gustan los chocolates (u-afin).
    Example("catalog-store-para-ti", "GET", "/catalog/stores/9201/para-ti?user_id=u-afin"),
    Example("catalog-menu", "GET", "/catalog/restaurants/9801/menu"),
    Example("catalog-deals", "GET", "/catalog/deals"),
    Example("catalog-home", "GET", "/catalog/home"),
    Example("catalog-terms", "GET", "/catalog/terms?stores=9101,9102,9201,9301,9801"),
    Example("search-grouped", "GET", "/search?q=cerveza"),
    Example("search-grouped-unmet", "GET", "/search?q=xyzzy"),
    Example("search-grouped-corrected", "GET", "/search?q=cervezaaaa"),
    # Una tienda que se llama así: sale en `places` y la búsqueda no queda "sin resultado".
    Example("search-grouped-places", "GET", "/search?q=chocolateria%20de%20prueba"),
    Example(
        "agent-ask",
        "POST",
        "/agent/ask",
        {"message": "pizza", "vertical": "restaurants", "user_id": "u-contrato", "session_id": "s-contrato"},
    ),
    # Lo que Mochi sabe hacer (atajos de capacidades, sin salud), el resumen antes de pagar (lo arma la app con su
    # carro), el último pedido (la app lo muestra con su seguimiento) y una preferencia dicha por chat.
    Example("agent-ask-ayuda", "POST", "/agent/ask", {"message": "¿qué puedes hacer?", "user_id": "u-contrato"}),
    Example("agent-ask-resumen", "POST", "/agent/ask", {"message": "quiero pagar", "user_id": "u-contrato"}),
    Example("agent-ask-pedido", "POST", "/agent/ask", {"message": "¿dónde viene mi pedido?", "user_id": "u-contrato"}),
    Example(
        "agent-ask-preferencia",
        "POST",
        "/agent/ask",
        {"message": "soy vegetariano", "user_id": "u-contrato", "session_id": "s-contrato"},
    ),
    Example("profile-preferencias", "GET", "/profile/u-contrato/preferencias", after="agent-ask-preferencia"),
    # El buscador con la dieta de quien dijo "soy vegetariano": sin la pizza pepperoni y con el aviso.
    Example("search-grouped-preferencias", "GET", "/search?q=pizza&user_id=u-contrato", after="agent-ask-preferencia"),
    # "Pide lo de siempre en…": con "Pedir por mí" en el súper Centro, Mochi lo pide solo (u-autopedido); sin permiso,
    # lo deja para revisar antes (u-revisar). Y el ajuste de quien lo encendió.
    Example(
        "agent-ask-autopedido",
        "POST",
        "/agent/ask",
        {"message": "pide lo de siempre en el supermercado de prueba centro", "user_id": "u-autopedido"},
    ),
    Example(
        "agent-ask-autopedido-revisar",
        "POST",
        "/agent/ask",
        {"message": "pide lo de siempre en el supermercado de prueba centro", "user_id": "u-revisar"},
    ),
    Example("profile-autonomia", "GET", "/profile/u-autopedido/autonomia"),
    Example("recommendations", "GET", "/recommendations?user_id=u-contrato&vertical=restaurants"),
    Example("agent-plans", "GET", "/agent/plans"),
    Example("agent-plans-afin", "GET", "/agent/plans?user_id=u-afin"),
    Example("agent-offer-plan", "POST", "/agent/offer", {"moment": "plan", "context": {"occasion": "carrete"}}),
    Example(
        "agent-offer-carrito",
        "POST",
        "/agent/offer",
        {"moment": "carrito", "context": {"product": {"entity_type": "catalog_item", "entity_id": "94001"}}},
    ),
    Example(
        "agent-offer-carrito-nada",
        "POST",
        "/agent/offer",
        {"moment": "carrito", "context": {"product": {"entity_type": "catalog_item", "entity_id": "91007"}}},
        status=204,
    ),
    Example(
        "agent-offer-checkout",
        "POST",
        "/agent/offer",
        {
            "moment": "checkout",
            "context": {
                "cart": [
                    {"entity_type": "catalog_item", "entity_id": "94005"},
                    {"entity_type": "catalog_item", "entity_id": "91003"},
                ]
            },
        },
    ),
    Example(
        "agent-offer-sin-resultado",
        "POST",
        "/agent/offer",
        {"moment": "sin_resultado", "context": {"query": "pizza hawaiana"}},
    ),
    Example(
        "agent-offer-proximo-pedido",
        "POST",
        "/agent/offer",
        {"moment": "proximo_pedido", "context": {"items": [{"entity_type": "menu_item", "entity_id": "98001"}]}},
    ),
    Example(
        "agent-offer-vertical-por-probar",
        "POST",
        "/agent/offer",
        {"moment": "vertical_por_probar", "context": {}},
    ),
    Example(
        "agent-offer-vertical-por-probar-afin",
        "POST",
        "/agent/offer",
        {"moment": "vertical_por_probar", "user_id": "u-afin", "context": {}},
    ),
    # Solo pide sushi en restaurantes (u-gustos): la combinación que más retiene le suma Turbo.
    Example(
        "agent-offer-vertical-por-probar-combinacion",
        "POST",
        "/agent/offer",
        {"moment": "vertical_por_probar", "user_id": "u-gustos", "context": {}},
    ),
    # Ya pide en todas las verticales que se ofrecen (u-servicios): el paso es RappiFavor, una oferta sin productos.
    Example(
        "agent-offer-vertical-por-probar-servicio",
        "POST",
        "/agent/offer",
        {"moment": "vertical_por_probar", "user_id": "u-servicios", "context": {}},
    ),
    # Pide café en el súper cada 7 días y el último fue hace 7 (u-recompra): le toca hoy.
    Example(
        "agent-offer-recompra",
        "POST",
        "/agent/offer",
        {"moment": "recompra", "user_id": "u-recompra", "context": {}},
    ),
    # Pedía café en el súper cada 7 días y el último fue hace 20 (u-volver): "¿Volvemos a café?".
    Example(
        "agent-offer-volver",
        "POST",
        "/agent/offer",
        {"moment": "volver", "user_id": "u-volver", "context": {}},
    ),
    # El OnTop de Turbo sobre un pedido de restaurante en curso (sin persona: lo más pedido u ofertas de Turbo).
    Example(
        "agent-offer-ontop",
        "POST",
        "/agent/offer",
        {
            "moment": "ontop",
            "context": {"vertical": "restaurants", "items": [{"entity_type": "menu_item", "entity_id": "98001"}]},
        },
    ),
    # "Pídelo de nuevo": un producto que sigue a la venta en su tienda, uno que esa tienda no vende y un plato.
    Example(
        "catalog-availability",
        "POST",
        "/catalog/availability",
        {
            "lines": [
                {"entity_type": "catalog_item", "entity_id": "91004", "store_id": 9101},
                {"entity_type": "catalog_item", "entity_id": "93001", "store_id": 9101},
                {"entity_type": "menu_item", "entity_id": "98001"},
            ]
        },
    ),
    # La escalera de un perfil elegido, sin persona: lo que usa la demo.
    Example("agent-offer-perfil", "POST", "/agent/offer", {"moment": "perfil", "context": {"perfil": "asiatico"}}),
    # La escalera de verticales de quien no tiene perfil ni pedidos (sin persona): la que el buscador con Mochi muestra
    # desde la primera visita.
    Example("agent-offer-escalera", "POST", "/agent/offer", {"moment": "escalera", "context": {}}),
    Example("profile-gustos", "GET", "/profile/u-gustos/gustos"),
    # El orden de los accesos de la Home: una persona que pide en farmacia (sube primero) y una sin historial.
    Example("profile-verticales", "GET", "/profile/u-verticales/verticales"),
    Example("profile-verticales-nueva", "GET", "/profile/u-nueva/verticales"),
    # Antes de escribir: lo que buscó u-contrato (pizza) y lo más buscado de la población declarada (sin búsquedas).
    Example("profile-busquedas", "GET", "/profile/u-contrato/busquedas"),
    # Se reclama el id viejo de un navegador (de antes de la sesión firmada): la respuesta no cambia en cada corrida.
    # El token sale del secreto de los tests (tests/conftest.py), que no sirve fuera de ellos.
    Example("session", "POST", "/session", {"legacy_user_id": "proto-0123456789abcdef"}),
    # Al volver a abrir, la sesión que ya tenía: con el grupo de control apagado, Mochi está (`agent_enabled`).
    Example("session-actual", "GET", "/session", user="proto-0123456789abcdef"),
)


@pytest.fixture
def client(db):
    seed_demo(db)
    # La Home dice de qué fecha son los precios (`catalogo`): la semilla los guarda con la hora de hoy, así que se
    # corren (sin cambiar las distancias entre ellos) para que el más nuevo sea de un día fijo y el ejemplo no cambie.
    for table in ("price_snapshots", "menu_price_snapshots"):
        db.execute(
            f"UPDATE {table} SET scraped_at = scraped_at + (%s - (SELECT max(scraped_at) FROM {table}))",
            (CATALOG_DAY,),
        )
    # /health estima los documentos con las estadísticas de Postgres: si el autovacuum analizara solo algunas
    # particiones, la cifra saldría parcial. Con pocas filas ANALYZE las lee todas y la estimación es exacta.
    db.execute("ANALYZE search_documents")
    db.commit()
    embedder = HashEmbedder()

    def conn_override():
        yield db

    @contextmanager
    def shared_connection():  # el recálculo de segmentos después de un pedido, con la conexión del test
        yield db

    api.app.dependency_overrides[api.get_conn] = conn_override
    api.app.dependency_overrides[api.get_connector] = lambda: shared_connection
    api.app.dependency_overrides[api.get_services] = lambda: Services(
        RappiAgent(embedder, TemplateComposer()), embedder
    )
    test_client = OwnerClient(api.app)
    # Un perfil con un interés (pizza) para que /recommendations tenga filas que mostrar.
    interest = {
        "type": "search",
        "session_id": "s-contrato",
        "vertical": "restaurants",
        "concept_id": "pizza",
        "query": "pizza",
    }
    assert test_client.post("/events", json={"user_id": "u-contrato", "events": [interest]}).status_code == 200
    # Una persona con gustos (chocolate y carne) para los ejemplos que se ordenan por afinidad. Los eventos de
    # `/events` no traen hora: se guardan con la de ahora, y su puntaje (sin decaimiento) es el mismo cada vez.
    liked = [
        {"type": "cart_add", "session_id": "s-afin", "concept_id": c, "cart_id": f"c-afin-{c}"}
        for c in ("chocolates", "carnes")
    ]
    assert test_client.post("/events", json={"user_id": "u-afin", "events": liked}).status_code == 200
    # Ya pidió en el súper, en restaurantes y en Turbo (unas papas y una pizza, cada pedido en una tienda de esa
    # vertical: la vertical del pedido es una de su tienda): con los tres grupos el motor sigue dentro de Retail. Las
    # verticales que le faltan suman lo mismo y desempata su predicción (`next_verticals`, que no ve sus gustos: sus
    # `cart_add` no traen vertical), así que el paso es el Mall.
    chips = {"entity_type": "catalog_item", "entity_id": "91001"}
    tried = {
        "supermercado": {**chips, "store_id": 9101},
        "restaurants": {"entity_type": "menu_item", "entity_id": "98002"},
        "turbo": {**chips, "store_id": 9301},
    }
    for vertical, line in tried.items():
        afin_order = {"user_id": "u-afin", "session_id": "s-afin", "cart_id": f"c-afin-{vertical}", "lines": [line]}
        assert test_client.post("/orders", json={**afin_order, "vertical": vertical}).status_code == 200
    # Una persona con un perfil de gusto (lo asiático), para `profile-gustos`: busca ramen y pide sushi dos veces. Cada
    # pedido recalcula sus segmentos. La búsqueda no dice si encontró algo (`unmet`): no cambia el uso del MVP.
    ramen = {"type": "search", "session_id": "s-gustos-1", "concept_id": "asiatica", "query": "ramen", "results": 3}
    assert test_client.post("/events", json={"user_id": "u-gustos", "events": [ramen]}).status_code == 200
    for n, roll in enumerate(("98005", "98006"), start=2):
        line = {"entity_type": "menu_item", "entity_id": roll, "concept_id": "sushi"}
        order = {"user_id": "u-gustos", "session_id": f"s-gustos-{n}", "cart_id": f"c-gustos-{n}"}
        assert (
            test_client.post("/orders", json={**order, "vertical": "restaurants", "lines": [line]}).status_code == 200
        )
    # Una persona que pide seguido en farmacia, para `profile-verticales` (la nueva, `u-nueva`, no tiene historial):
    # paracetamol, porque Farmacia solo sube por lo propio (motor/home.py: OWN_CONCEPT_GROUPS).
    medicine = {"entity_type": "catalog_item", "entity_id": "95001", "concept_id": "medicamentos"}
    for n in range(3):
        farmacia = {"user_id": "u-verticales", "session_id": f"s-verticales-{n}", "cart_id": f"c-verticales-{n}"}
        order = {**farmacia, "vertical": "farmacia", "lines": [medicine]}
        assert test_client.post("/orders", json=order).status_code == 200
    # Una persona que pide café en el súper cada 7 días, el último hace 7, para `agent-offer-recompra`. Los pedidos van
    # a mediodía de Santiago de días contados desde hoy: la respuesta es la misma cada día.
    today = datetime.now(TZ).date()
    coffee = {"entity_type": "catalog_item", "entity_id": "91004", "concept_id": "cafe", "unit_price": 3990}
    for days in (21, 14, 7):
        ts = datetime.combine(today - timedelta(days=days), time(12), TZ)
        cart = f"c-recompra-{days}"
        events.record_order(db, "u-recompra", f"s-recompra-{days}", cart, "supermercado", [coffee], ts=ts)
    refresh_user_conn(db, "u-recompra")
    # Una persona que pedía café en el súper cada 7 días y lo dejó hace 20, para `agent-offer-volver`.
    for days in (34, 27, 20):
        ts = datetime.combine(today - timedelta(days=days), time(12), TZ)
        events.record_order(db, "u-volver", f"s-volver-{days}", f"c-volver-{days}", "supermercado", [coffee], ts=ts)
    refresh_user_conn(db, "u-volver")
    # Lo más pedido en el súper por la población, para la fila "Lo más pedido en…" de `recommendations` (u-contrato
    # tiene un solo interés: le queda una fila libre).
    for rank, product in enumerate(("91004", "91002", "91006"), start=1):
        db.execute(
            """INSERT INTO trends (data_source, scope, vertical, item_key, entity_type, entity_id, orders_now, rank)
               VALUES ('synthetic', 'producto', 'supermercado', %s, 'catalog_item', %s, %s, %s)""",
            (f"catalog_item:{product}", product, 100 - rank, rank),
        )
    # Una persona que ya pide en todas las verticales que el agente ofrece, para el ejemplo
    # `agent-offer-vertical-por-probar-servicio`: el paso de la escalera es RappiFavor, sin productos.
    for vertical in ("restaurantes", "turbo", "supermercado", "conveniencia", "mall", "chocolateria"):
        line = {"entity_type": "catalog_item", "entity_id": "91001", "concept_id": None, "unit_price": 1990}
        events.record_order(db, "u-servicios", f"s-servicios-{vertical}", f"c-servicios-{vertical}", vertical, [line])
    # Dos personas que pidieron café en el súper Centro, para "pide lo de siempre": una con "Pedir por mí" ahí (tope de
    # $20.000) y otra sin permiso.
    for person in ("u-autopedido", "u-revisar"):
        events.record_order(db, person, f"s-{person}", f"c-{person}", "supermercado", [{**coffee, "store_id": 9101}])
    autonomy.save(db, "u-autopedido", [9101], 20_000)
    # Una persona de antes de la identidad firmada, para el ejemplo de `/session`.
    db.execute("INSERT INTO app_users (user_id, source) VALUES ('proto-0123456789abcdef', 'prototype')")
    db.commit()
    yield test_client
    api.app.dependency_overrides.clear()


def render(body: dict) -> str:
    return json.dumps(body, sort_keys=True, indent=2, ensure_ascii=False) + "\n"


def check_example(example: Example, reply, directory: Path, *, write: bool, origin: str | None = None) -> None:
    """Compara el estado y el cuerpo de `reply` con el ejemplo de `directory`; con `write`, reescribe el cuerpo.

    Con `origin`, el ejemplo lleva además `guardado` = {origen, fecha}: el origen se compara y la fecha (la de la
    última escritura) no, para que el test no falle con el solo paso de los días.
    """
    assert reply.status_code == example.status, reply.text
    if example.status == 204:
        return
    body = reply.json()
    file = directory / f"{example.name}.json"

    if write:
        if origin:
            body = {**body, "guardado": {"origen": origin, "fecha": date.today().isoformat()}}
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(render(body), encoding="utf-8")
        return

    rendered = render({**body, "guardado": {"origen": origin}} if origin else body)
    current = file.read_text(encoding="utf-8") if file.exists() else None
    if origin and current:
        saved = json.loads(current)
        stamp = saved.get("guardado", {}).pop("fecha", None)
        try:
            date.fromisoformat(stamp)
        except (TypeError, ValueError):
            pytest.fail(f"{file.name} no trae la fecha de `guardado`: corre `make contract` en rappi-ia")
        current = render(saved)
    if current != rendered:
        pytest.fail(
            f"La respuesta de {example.path} cambió: corre `make contract` en rappi-ia y revisa el cambio en la app"
            " o en el panel"
        )


def fixtures_without_example(directory: Path) -> list[str]:
    """Los ejemplos de `directory` que ningún `Example` de `CONTRACT` escribe ni compara."""
    names = {example.name for example in CONTRACT}
    return sorted(file.stem for file in directory.glob("*.json") if file.stem not in names)


def response(status: int, body: dict | None = None) -> SimpleNamespace:
    """Una respuesta ya hecha, para probar la comparación sin pedir nada a la API."""
    return SimpleNamespace(status_code=status, text=json.dumps(body), json=lambda: body)


@pytest.mark.parametrize("example", CONTRACT, ids=lambda example: example.name)
def test_contract_examples_are_up_to_date(client, example):
    if example.after:
        before = {e.name: e for e in CONTRACT}.get(example.after)
        assert before, f'El Example {example.name} pide antes a "{example.after}", que no está en CONTRACT'
        assert client.request(before.method, before.path, json=before.body).status_code == before.status
    # El `request_id` de las respuestas que ordenan cosas es el X-Request-ID del pedido: fijo, el ejemplo no cambia.
    headers = {"X-Request-ID": f"contrato-{example.name}"}
    if example.user:
        headers[identity.TOKEN_HEADER] = identity.sign(example.user)
    reply = client.request(example.method, example.path, json=example.body, headers=headers)
    check_example(example, reply, FIXTURES, write=os.environ.get("RAPPI_CONTRACT_WRITE") == "1")


def prototype_journey(client) -> None:
    """Lo que manda la app en un recorrido corto: acepta un plan, ve una oferta en el carro, busca algo que no hay, ve a
    Mochi explicar un cambio de la Home y lo oculta."""
    plan = client.post("/agent/offer", json={"moment": "plan", "context": {"occasion": "carrete"}}).json()
    cart = client.post(
        "/agent/offer",
        json={"moment": "carrito", "context": {"product": {"entity_type": "catalog_item", "entity_id": "94001"}}},
    ).json()
    search = client.get("/search?q=xyzzy&current=supermercado").json()
    assert search["unmet"]

    def offered(kind, offer):
        product = offer["products"][0]
        return {
            "type": kind,
            "session_id": "s-panel",
            "vertical": offer["prototype_vertical"],
            "concept_id": product["concept"],
            "payload": {"origen": f"agent-{offer['moment']}"},
        }

    sent = [
        offered("suggestion_shown", plan),
        offered("suggestion_accepted", plan),
        offered("suggestion_shown", cart),
        {
            "type": "search",
            "session_id": "s-panel",
            "vertical": "grocery",
            "query": "xyzzy",
            "results": 0,
            "unmet": search["unmet"],
        },
        # Mochi explica por qué movió un acceso de la Home; la persona lo silencia por hoy y después lo oculta.
        {
            "type": "vertical_reorder_shown",
            "session_id": "s-panel",
            "vertical": "mall",
            "position": 0,
            "origin": "agent-reorden",
            "payload": {"antes": 2},
        },
        {
            "type": "agent_visibility",
            "session_id": "s-panel",
            "origin": "menu-mochi",
            "payload": {"visible": True, "quiet": True},
        },
        {"type": "agent_visibility", "session_id": "s-panel", "origin": "menu-mochi", "payload": {"visible": False}},
    ]
    assert client.post("/events", json={"user_id": "u-panel", "events": sent}).json() == {"guardados": len(sent)}
    # Y un pedido que Mochi hizo solo con permiso ("Pedir por mí"): el panel lo cuenta aparte.
    usual = {"entity_type": "catalog_item", "entity_id": "91004", "store_id": 9101}
    auto = {"user_id": "u-autopedido", "session_id": "s-panel", "cart_id": "c-panel-auto", "vertical": "supermercado"}
    placed = client.post("/orders", json={**auto, "lines": [usual], "autopedido": {"request_id": "r-panel"}})
    assert placed.status_code == 200, placed.text


@pytest.mark.parametrize("source", ["prototype", "synthetic"])
@pytest.mark.parametrize("name", PANEL_METRICS)
def test_panel_examples_are_up_to_date(client, db, name, source):
    if source == "prototype":
        prototype_journey(client)
    else:
        generate(db, users=40, weeks=8, seed=11, until=date(2026, 10, 4))
    # Lo que muestran `motor` y `combos` sale de la corrida del motor, y `volver`, de su recompra. Las combinaciones del
    # prototipo salen de pedidos fechados desde hoy (cambian con el mes): su ejemplo es el de "sin pedidos propios".
    if name == "motor" or (name in ("combos", "volver") and source == "synthetic"):
        build_motor(db, source)
        db.execute("UPDATE layer_runs SET finished_at = '2026-10-04 12:00+00' WHERE layer = 'motor'")  # la fecha varía
        db.commit()
    if name == "experimentos" and source == "prototype":
        # La retención M+1 es la del último mes completo antes del último evento: con el recorrido de hoy y pedidos
        # fechados desde hoy, el mes cambia con la fecha. Todo se mide desde el último evento, así que correr las horas
        # del prototipo para que el último caiga el 02-10-2026 deja la misma respuesta cualquier día (con días de
        # margen: el pedido de hace 34 días queda a fines de agosto y los de hace 27 y 20, en septiembre).
        db.execute(
            """WITH shift AS (
                   SELECT timestamptz '2026-10-02 12:00 America/Santiago' - max(ts) AS by
                   FROM app_events WHERE source = 'prototype'
               ),
               orders AS (UPDATE app_orders SET ts = ts + (SELECT by FROM shift) WHERE source = 'prototype'),
               assigned AS (
                   UPDATE experiment_assignments SET assigned_at = assigned_at + (SELECT by FROM shift)
                   WHERE user_id IN (SELECT user_id FROM app_events WHERE source = 'prototype')
               )
               UPDATE app_events SET ts = ts + (SELECT by FROM shift) WHERE source = 'prototype'"""
        )
        db.commit()
    if name == "guardias":  # el contador de las guardias guarda el día de hoy
        db.execute("UPDATE guard_blocks SET day = '2026-10-04'")
        db.commit()
    example = Example(f"{name}.{source}", "GET", f"/analytics/{name}?source={source}")
    reply = client.request(example.method, example.path)
    write = os.environ.get("RAPPI_CONTRACT_WRITE") == "1"
    check_example(example, reply, PANEL_FIXTURES, write=write, origin=PANEL_ORIGINS[source])


def shape_differences(live, saved, path="data") -> list[str]:
    """Dónde difieren las claves o los tipos de `live` y `saved`. Un None o una lista vacía no dicen nada."""
    if live is None or saved is None:
        return []
    numbers = (int, float)
    if isinstance(live, bool) or isinstance(saved, bool):
        return (
            []
            if isinstance(live, bool) and isinstance(saved, bool)
            else [f"{path}: {type(live).__name__} y {type(saved).__name__}"]
        )
    if isinstance(live, numbers) and isinstance(saved, numbers):
        return []
    if isinstance(live, dict) and isinstance(saved, dict):
        if live.keys() != saved.keys():
            only_live, only_saved = sorted(live.keys() - saved.keys()), sorted(saved.keys() - live.keys())
            return [f"{path}: claves distintas (solo en la API: {only_live}; solo en lo guardado: {only_saved})"]
        return [d for key in live for d in shape_differences(live[key], saved[key], f"{path}.{key}")]
    if isinstance(live, list) and isinstance(saved, list):
        return [d for row in live for guarded in saved for d in shape_differences(row, guarded, f"{path}[]")][:5]
    if type(live) is not type(saved):
        return [f"{path}: {type(live).__name__} y {type(saved).__name__}"]
    return []


@pytest.mark.parametrize("source", ["prototype", "synthetic"])
@pytest.mark.parametrize("name", PANEL_SHAPE)
def test_panel_saved_responses_keep_the_api_shape(client, db, name, source):
    """Los fixtures de 1.500 usuarios del panel (modo sin conexión y tests) tienen las claves y tipos de la API."""
    if source == "prototype":
        prototype_journey(client)
    else:
        generate(db, users=40, weeks=8, seed=11, until=date(2026, 10, 4))
    live = client.get(f"/analytics/{name}?source={source}")
    saved = json.loads((PANEL_FIXTURES / f"{name}.{source}.json").read_text(encoding="utf-8"))

    assert live.status_code == 200, live.text
    assert shape_differences(live.json()["data"], saved["data"]) == []


def test_the_shape_check_sees_a_renamed_key_or_a_changed_type():
    saved = {"filas": [{"a": 1, "b": "x"}], "n": 3}

    assert shape_differences({"filas": [{"a": 2.5, "b": "y"}], "n": 7}, saved) == []
    assert shape_differences({"filas": [], "n": None}, saved) == []
    assert "claves distintas" in shape_differences({"filas": [{"a": 1, "c": "x"}], "n": 3}, saved)[0]
    assert shape_differences({"filas": [{"a": "1", "b": "x"}], "n": 3}, saved) == ["data.filas[].a: str y int"]


def test_a_changed_body_fails_pointing_to_make_contract(tmp_path):
    (tmp_path / "ruta.json").write_text(render({"a": 1}), encoding="utf-8")
    example = Example("ruta", "GET", "/ruta")

    check_example(example, response(200, {"a": 1}), tmp_path, write=False)
    with pytest.raises(
        pytest.fail.Exception,
        match="La respuesta de /ruta cambió: corre `make contract` en rappi-ia y revisa el cambio en la app"
        " o en el panel",
    ):
        check_example(example, response(200, {"a": 2}), tmp_path, write=False)


def test_a_different_status_fails_even_when_writing(tmp_path):
    example = Example("ruta", "GET", "/ruta")

    with pytest.raises(AssertionError):
        check_example(example, response(500, {"detail": "error"}), tmp_path, write=True)
    assert list(tmp_path.iterdir()) == []


def test_a_204_example_is_only_the_status_and_writes_no_file(tmp_path):
    example = Example("aviso", "POST", "/aviso", body={"x": 1}, status=204)

    check_example(example, response(204), tmp_path, write=True)
    check_example(example, response(204), tmp_path, write=False)
    assert list(tmp_path.iterdir()) == []
    with pytest.raises(AssertionError):
        check_example(example, response(200, {}), tmp_path, write=False)


def test_every_fixture_has_an_example():
    assert fixtures_without_example(FIXTURES) == [], "Hay respuestas de ejemplo sin su Example en CONTRACT: bórralas"


def test_an_orphan_fixture_is_reported(tmp_path):
    for example in CONTRACT:
        (tmp_path / f"{example.name}.json").write_text("{}\n", encoding="utf-8")
    assert fixtures_without_example(tmp_path) == []

    (tmp_path / "orphan.json").write_text("{}\n", encoding="utf-8")

    assert fixtures_without_example(tmp_path) == ["orphan"]


def test_health_example_counts_every_seeded_document(client, db):
    body = client.get("/health").json()

    seeded = db.execute("SELECT count(*) FROM search_documents").fetchone()[0]
    assert body["ok"] is True
    assert seeded > 0
    assert body["documentos"] == seeded
