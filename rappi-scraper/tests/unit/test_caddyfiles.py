"""La puerta de acceso de deploy/Caddyfile (el servidor) y deploy/macos/Caddyfile (la demo desde un Mac), con un
`caddy` de verdad: sin PANEL_AUTH_*, la misma puerta abre todo el sitio, como antes; con ellas, /panel y /api/analytics
piden la credencial del panel y no la de la puerta. Se salta si `caddy` no está instalado (en el CI lo cubre
deploy/smoke.sh contra el stack, con el panel y su credencial).

También lo propio de Cloudflare Tunnel: el Mac siempre va detrás del túnel y el servidor solo con TUNEL=1
(deploy/docker-compose.tunel.yml). Ahí la IP del visitante es la de Cf-Connecting-Ip y quien entra por http va a
https."""

import http.client
import json
import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from base64 import b64encode
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

DEPLOY = Path(__file__).resolve().parents[3] / "deploy"
CADDY = shutil.which("caddy")
pytestmark = pytest.mark.skipif(CADDY is None, reason="sin caddy")

DEMO = ("demo", "clave-de-la-puerta")
PANEL = ("panel", "clave-del-panel")
PANEL_PATHS = ["/panel", "/panel/", "/api/analytics/kpis", "/api//analytics/kpis", "/api/%61nalytics/kpis"]
APP_PATHS = ["/", "/api/search?q=pan"]


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _hash(password: str) -> str:
    return subprocess.run(
        [CADDY, "hash-password", "--plaintext", password, "--algorithm", "bcrypt", "--bcrypt-cost", "4"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


def _status(port: int, path: str, account: tuple[str, str] | None) -> int:
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}")
    if account:
        request.add_header("Authorization", "Basic " + b64encode(":".join(account).encode()).decode())
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


def _get(port: int, path: str, headers: dict[str, str]) -> http.client.HTTPResponse:
    """Como `_status`, pero con cabeceras propias y sin seguir la redirección."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    connection.request(
        "GET", path, headers={"Authorization": "Basic " + b64encode(":".join(DEMO).encode()).decode(), **headers}
    )
    response = connection.getresponse()
    response.read()
    connection.close()
    return response


@pytest.fixture
def api():
    """Una API de mentira que anota el X-Forwarded-For que le llega: la IP que la API de verdad usa en sus cupos."""

    class Echo(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append(self.headers.get("X-Forwarded-For"))
            self.send_response(200)
            self.end_headers()

        def log_message(self, *args):
            pass

    seen: list[str | None] = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), Echo)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1], seen
    server.shutdown()
    server.server_close()


@pytest.fixture(params=["servidor", "mac"])
def caddy(request, tmp_path):
    """Arranca el Caddyfile pedido (sin la API detrás, salvo con `api_port`: lo que pasa la puerta da 502 o 404, nunca
    401) y devuelve su puerto. El del servidor, adaptado a JSON y sin su API de administración (el :2019 de este
    equipo); con `tunnel`, como lo deja docker-compose.tunel.yml (el del Mac siempre va detrás del túnel)."""

    def start(panel: bool, tunnel: bool = False, api_port: int | None = None) -> int:
        port = _free_port()
        srv = tmp_path / "srv"
        for app in ("app", "panel"):
            (srv / app).mkdir(parents=True, exist_ok=True)
            (srv / app / "index.html").write_text("<!doctype html>")
        env = {k: v for k, v in os.environ.items() if not k.startswith(("BASIC_AUTH_", "PANEL_AUTH_", "TUNEL"))}
        env.update(BASIC_AUTH_USER=DEMO[0], BASIC_AUTH_HASH=_hash(DEMO[1]), HOME=str(tmp_path))
        if panel:
            env.update(PANEL_AUTH_USER=PANEL[0], PANEL_AUTH_HASH=_hash(PANEL[1]))
        if request.param == "mac":
            env.update(SRV_DIR=str(srv), CADDY_PORT=str(port), API_PORT=str(api_port or _free_port()))
            config, adapter = DEPLOY / "macos" / "Caddyfile", ["--adapter", "caddyfile"]
        else:
            env.update(DOMAIN=f"http://127.0.0.1:{port}", **({"TUNEL": "1"} if tunnel else {}))
            # El del stack, con la API y los archivos en este equipo y no en los contenedores.
            local = {"api:8000": f"127.0.0.1:{api_port or _free_port()}", "* /srv/": f"* {srv}/"}
            text = (DEPLOY / "Caddyfile").read_text()
            for inside, here in local.items():
                assert inside in text, inside
                text = text.replace(inside, here)
            source = tmp_path / "Caddyfile"
            source.write_text(text)
            adapted = subprocess.run(
                [CADDY, "adapt", "--config", str(source), "--adapter", "caddyfile"],
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )
            settings = json.loads(adapted.stdout)
            settings["admin"] = {"disabled": True}
            config, adapter = tmp_path / "caddy.json", []
            config.write_text(json.dumps(settings))
        command = [CADDY, "run", "--config", str(config), *adapter]
        process = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        started.append(process)
        deadline = time.monotonic() + 15
        while _status_or_none(port) is None:
            assert process.poll() is None, process.stderr.read().decode()
            assert time.monotonic() < deadline, "Caddy no respondió"
            time.sleep(0.1)
        return port

    started: list[subprocess.Popen] = []
    start.variant = request.param
    yield start
    for process in started:
        process.terminate()
        process.wait(timeout=10)


def _status_or_none(port: int) -> int | None:
    try:
        return _status(port, "/", None)
    except OSError:
        return None


def test_without_a_panel_credential_the_gate_opens_everything_as_before(caddy):
    port = caddy(panel=False)

    for path in APP_PATHS + PANEL_PATHS:
        assert _status(port, path, None) == 401, path
        assert _status(port, path, DEMO) != 401, path


def test_with_a_panel_credential_only_it_opens_the_panel_and_its_api(caddy):
    """Antes la misma clave de la demo, que se reparte a quienes prueban la app, abría /panel y /api/analytics
    (audiencias con ids por persona y los juicios de la búsqueda, que escriben)."""
    port = caddy(panel=True)

    for path in PANEL_PATHS:
        assert _status(port, path, None) == 401, path
        assert _status(port, path, DEMO) == 401, path
        assert _status(port, path, PANEL) != 401, path
    for path in APP_PATHS:
        assert _status(port, path, DEMO) != 401, path
        assert _status(port, path, PANEL) == 401, path


VISITOR = {"Cf-Connecting-Ip": "203.0.113.9", "X-Forwarded-For": "198.51.100.7"}


def test_behind_the_tunnel_the_api_gets_the_visitor_ip_from_cloudflare(caddy, api):
    """Detrás del túnel toda conexión viene de cloudflared: sin esto, los cupos por IP serían uno solo para todos."""
    api_port, seen = api
    port = caddy(panel=False, tunnel=True, api_port=api_port)

    assert _get(port, "/api/search?q=pan", VISITOR).status == 200
    assert seen == ["203.0.113.9"]


def test_without_the_tunnel_no_header_from_the_client_sets_its_ip(caddy, api):
    """Con los puertos abiertos a internet cualquiera puede mandar Cf-Connecting-Ip: vale la IP de la conexión."""
    if caddy.variant == "mac":
        pytest.skip("el Mac siempre va detrás del túnel")
    api_port, seen = api
    port = caddy(panel=False, api_port=api_port)

    assert _get(port, "/api/search?q=pan", VISITOR).status == 200
    assert seen == ["127.0.0.1"]


def test_behind_the_tunnel_a_visit_over_http_goes_to_https(caddy):
    """Cloudflare no redirige si "Always Use HTTPS" está apagado; cloudflared dice el esquema en X-Forwarded-Proto."""
    port = caddy(panel=False, tunnel=True)

    plain = _get(port, "/tutorial?x=1", {"X-Forwarded-Proto": "http"})
    assert (plain.status, plain.headers["Location"]) == (308, "https://127.0.0.1/tutorial?x=1")
    assert _get(port, "/tutorial", {"X-Forwarded-Proto": "https"}).status == 200
    assert _get(port, "/tutorial", {}).status == 200  # directo al puerto, como calentar.sh


def test_without_the_tunnel_the_client_cannot_ask_for_a_redirect(caddy):
    if caddy.variant == "mac":
        pytest.skip("el Mac siempre va detrás del túnel")
    port = caddy(panel=False)

    assert _get(port, "/tutorial", {"X-Forwarded-Proto": "http"}).status == 200


def test_the_html_asks_cloudflare_not_to_touch_it(caddy):
    """Con no-transform Cloudflare no inyecta su script de Web Analytics, que la CSP bloquea igual."""
    port = caddy(panel=False)

    assert _get(port, "/tutorial", {}).headers["Cache-Control"] == "no-cache, no-transform"
