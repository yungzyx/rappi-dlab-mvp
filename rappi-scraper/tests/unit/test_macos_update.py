"""deploy/macos/actualizar.sh (la demo desde un Mac se pone al día con origin/main) y los trabajos de launchd que
avisan (vigilante, purga, resumen y respaldo), corridos de verdad con /bin/bash (el 3.2 de macOS; en el CI de Ubuntu,
bash 5) sobre un clon con git real y `make`, `caddy`, `launchctl`, `osascript`, `curl` y `brew` falsos en el PATH."""

import http.server
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[3] / "deploy" / "macos"


def _write_fake(path: Path, body: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"#!/bin/bash\n{body}\n")
    path.chmod(0o755)


class Demo:
    """Un origin bare, una copia de trabajo para empujarle commits y el clon que se sirve (REPO_DIR), con TUNEL_DIR y
    los falsos: `make` anota cómo lo llamaron y falla mientras exista `make-falla`; `caddy validate` anota el archivo
    que valida y sale con lo que diga `caddy-falla`; `launchctl`, `osascript` y `curl` anotan (`curl` falla con las URL
    de `curl-falla` y, con `-w`, responde 401, lo de la puerta de Caddy); `sleep` no hace nada. Los servicios de launchd
    ya están instalados (el plist de la API en ~/Library/LaunchAgents)."""

    def __init__(self, tmp_path: Path):
        self.tmp = tmp_path
        self.rec = tmp_path / "rec"
        self.rec.mkdir()
        self.tunel = tmp_path / "rappi-tunel"
        self.tunel.mkdir()
        self.repo = tmp_path / "rappi-prod"
        self.work = tmp_path / "work"
        self.bin = tmp_path / "bin"
        (tmp_path / "gitconfig").write_text("[user]\n\tname = Prueba\n\temail = prueba@example.com\n")
        self.env = {
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "HOME": str(tmp_path),
            "TUNEL_DIR": str(self.tunel),
            "GIT_CONFIG_GLOBAL": str(tmp_path / "gitconfig"),
            "GIT_CONFIG_NOSYSTEM": "1",
        }
        self.git("init", "-q", "--bare", "-b", "main", str(tmp_path / "origin.git"))
        self.git("clone", "-q", str(tmp_path / "origin.git"), str(self.work))
        self.commit("README.md", "primera versión\n")
        self.git("clone", "-q", str(tmp_path / "origin.git"), str(self.repo))
        _write_fake(self.repo / "rappi-ia" / ".venv" / "bin" / "python", "exit 0")  # sin migraciones pendientes
        (self.tunel / "tunel.env").write_text(f"REPO_DIR='{self.repo}'\nLABEL=test\n")
        (self.tunel / "srv" / "app").mkdir(parents=True)  # lo que ya se servía
        _write_fake(self.bin / "brew", "exit 0")
        # El disco libre en KB sale de `df-libre` (por defecto, de sobra); `trash` mueve a `papelera/` (nunca a la
        # Papelera de verdad del equipo que corre los tests, ni falta en el CI de Ubuntu).
        _write_fake(
            self.bin / "df",
            'echo "Filesystem 1K-blocks Used Available"\n'
            f'echo "disco 1 1 $(cat {tmp_path}/df-libre 2>/dev/null || echo 999999999)"',
        )
        _write_fake(self.bin / "trash", f'mkdir -p {tmp_path}/papelera && mv "$@" {tmp_path}/papelera/')
        _write_fake(self.bin / "launchctl", f'echo "$*" >> {self.rec}/launchctl.txt')
        self.api_plist = tmp_path / "Library" / "LaunchAgents" / "test.api.plist"
        self.api_plist.parent.mkdir(parents=True)
        self.api_plist.write_text("<plist/>\n")
        _write_fake(self.bin / "osascript", f'echo "$*" >> {self.rec}/osascript.txt')
        _write_fake(
            self.bin / "curl",
            f'echo "$*" >> {self.rec}/curl.txt\nfor a in "$@"; do url=$a; done\n'
            f'! grep -qxF "$url" {tmp_path}/curl-falla 2>/dev/null || exit 7\n'
            'case " $* " in *" -w "*) printf 401;; esac',
        )
        _write_fake(self.bin / "sleep", "exit 0")
        _write_fake(
            self.bin / "caddy",
            f'echo "$*" >> {self.rec}/caddy.txt; cat "$3" > {self.rec}/caddy-validado.txt\n'
            f"[ ! -e {tmp_path}/caddy-falla ]",
        )
        _write_fake(
            self.bin / "make",
            f'echo "$*" >> {self.rec}/make.txt\n[ ! -e {tmp_path}/make-falla ] || exit 2\n'
            "mkdir -p prototipo-app/dist dashboard-empresa/dist",
        )

    def git(self, *args: str, cwd: Path | None = None) -> str:
        return subprocess.run(
            ["git", *args], cwd=cwd, env=self.env, check=True, capture_output=True, text=True
        ).stdout.strip()

    def commit(self, path: str, text: str) -> str:
        """Un commit nuevo en origin/main que cambia `path`; devuelve su sha."""
        (self.work / path).parent.mkdir(parents=True, exist_ok=True)
        (self.work / path).write_text(text)
        self.git("add", path, cwd=self.work)
        self.git("commit", "-q", "-m", f"cambia {path}", cwd=self.work)
        self.git("push", "-q", "origin", "HEAD:main", cwd=self.work)
        return self.git("rev-parse", "HEAD", cwd=self.work)

    def run(self, script: str = "actualizar.sh", *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(["/bin/bash", str(SCRIPTS / script), *args], env=self.env, capture_output=True, text=True)

    def python(self, body: str) -> None:
        """El `.venv/bin/python` de rappi-ia del clon (el que corren purga.sh y resumen.sh)."""
        _write_fake(self.repo / "rappi-ia" / ".venv" / "bin" / "python", body)

    def recorded(self, name: str) -> list[str]:
        path = self.rec / f"{name}.txt"
        return path.read_text().splitlines() if path.exists() else []

    def deployed(self) -> str:
        return (self.tunel / "desplegado.txt").read_text().strip()


@pytest.fixture
def demo(tmp_path) -> Demo:
    return Demo(tmp_path)


def _config_python(demo: Demo) -> None:
    """El `.venv/bin/python` del clon, para el chequeo: responde OFFERS_CONTROL_PCT como `rappi_ia.config` (la variable
    del entorno, que trae tunel.env; si no está, la del .env de rappi-ia, porque load_dotenv no sobreescribe; si no,
    0), solo si lo llaman desde rappi-ia con ese import."""
    demo.python(
        'case "$*" in *"from rappi_ia import config"*"config.OFFERS_CONTROL_PCT"*) ;; *) exit 0;; esac\n'
        f'[ "$PWD" = "{demo.repo}/rappi-ia" ] || exit 1\n'
        'if [ -n "${OFFERS_CONTROL_PCT+x}" ]; then echo "$OFFERS_CONTROL_PCT"; exit 0; fi\n'
        "v=$(sed -n 's/^OFFERS_CONTROL_PCT=//p' .env 2>/dev/null | tail -n 1)\n"
        'echo "${v:-0}"'
    )


def test_a_failed_update_warns_and_the_next_round_retries(demo):
    """Antes, el merge iba primero: si un paso fallaba, la vuelta siguiente veía HEAD == origin/main, anotaba "Al día"
    y no reintentaba nunca. Ahora la referencia es lo que quedó desplegado, y un reintento vuelve a ver las
    dependencias que cambiaron."""
    first = demo.git("rev-parse", "HEAD", cwd=demo.repo)
    new = demo.commit("rappi-ia/requirements.lock.txt", "fastapi==1\n")
    (demo.tmp / "make-falla").touch()

    failed = demo.run()

    assert failed.returncode != 0
    assert demo.recorded("make") == ["-s install"]  # sin install-ml ni build: el fallo de install corta
    assert any("actualizar.sh falló en la línea" in line for line in demo.recorded("osascript"))
    assert demo.deployed() == first != new

    (demo.tmp / "make-falla").unlink()
    retried = demo.run()

    assert retried.returncode == 0, retried.stdout + retried.stderr
    assert "Al día" not in retried.stdout
    assert demo.recorded("make")[1:] == ["-s install", "-s -C rappi-ia install-ml", "-s build"]
    assert demo.deployed() == new == demo.git("rev-parse", "origin/main", cwd=demo.repo)
    assert (demo.tunel / "srv" / "app").is_dir() and (demo.tunel / "srv" / "panel").is_dir()
    assert any("Demo actualizada" in line for line in demo.recorded("osascript"))
    assert demo.recorded("launchctl") == [f"kickstart -k gui/{os.getuid()}/test.api"]

    third = demo.run()

    assert third.returncode == 0 and "Al día" in third.stdout
    assert len(demo.recorded("make")) == 4  # no volvió a construir


def test_a_new_caddyfile_restarts_caddy_after_validating_it(demo):
    demo.commit("deploy/macos/Caddyfile", ":8080 {}\n")

    result = demo.run()

    assert result.returncode == 0, result.stdout + result.stderr
    assert demo.recorded("caddy") == [f"validate --config {demo.tunel}/Caddyfile.nuevo --adapter caddyfile"]
    assert demo.recorded("caddy-validado") == [":8080 {}"]  # el de origin/main, antes de traerlo
    uid = os.getuid()
    assert demo.recorded("launchctl") == [f"kickstart -k gui/{uid}/test.caddy", f"kickstart -k gui/{uid}/test.api"]


def test_a_caddyfile_that_does_not_validate_stops_the_update_until_it_is_fixed(demo):
    """Antes avisaba y seguía: reiniciaba la API y anotaba el commit como desplegado, así que la vuelta siguiente decía
    "Al día" y la copia que se sirve quedaba con un Caddyfile que Caddy rechazaría al reiniciarse por otra razón. Ahora
    se valida antes de traer los cambios: no se despliega nada, Caddy (y la copia que lee) y la API siguen con lo
    anterior, y cada vuelta lo vuelve a probar y avisa hasta que main lo arregle."""
    first = demo.git("rev-parse", "HEAD", cwd=demo.repo)
    demo.commit("deploy/macos/Caddyfile", "esto no es un Caddyfile\n")
    (demo.tmp / "caddy-falla").touch()

    result = demo.run()

    assert result.returncode == 1
    assert "El Caddyfile nuevo no valida: no despliego" in result.stdout
    assert demo.recorded("make") == [] and demo.recorded("launchctl") == []
    assert demo.git("rev-parse", "HEAD", cwd=demo.repo) == first == demo.deployed()
    assert not (demo.tunel / "Caddyfile.nuevo").exists()
    assert demo.run().returncode == 1
    assert len(demo.recorded("caddy")) == 2

    (demo.tmp / "caddy-falla").unlink()
    fixed = demo.commit("deploy/macos/Caddyfile", ":8080 {}\n")
    result = demo.run()

    assert result.returncode == 0, result.stdout + result.stderr
    assert demo.deployed() == fixed
    assert f"kickstart -k gui/{os.getuid()}/test.caddy" in demo.recorded("launchctl")


def test_the_first_install_publishes_where_caddy_serves_and_leaves_the_start_to_the_installer(demo):
    """En un Mac recién configurado comun.sh deja `srv/` vacío: el build quedaba en `srv/srv.nuevo/`, fuera de lo que
    sirve Caddy, y el reinicio de la API fallaba porque sus servicios los registra instalar.sh, el paso siguiente."""
    shutil.rmtree(demo.tunel / "srv")
    demo.api_plist.unlink()

    result = demo.run("actualizar.sh", "--forzar")

    assert result.returncode == 0, result.stdout + result.stderr
    assert sorted(path.name for path in (demo.tunel / "srv").iterdir()) == ["app", "panel"]
    assert "los arranca deploy/macos/instalar.sh" in result.stdout
    assert demo.recorded("launchctl") == []


def test_a_new_tunnel_script_restarts_it_only_with_a_fixed_url(demo):
    """Un túnel rápido cambiaría de URL al reiniciarse: solo avisa."""
    demo.commit("deploy/macos/tunel.sh", "# cambio\n")

    result = demo.run()

    assert result.returncode == 0, result.stdout + result.stderr
    assert "Cambió tunel.sh" in result.stdout
    assert not any(line.endswith(".tunel") for line in demo.recorded("launchctl"))

    with (demo.tunel / "tunel.env").open("a") as env:
        env.write("PUBLIC_URL=https://demo.example.com\n")
    demo.commit("deploy/macos/tunel.sh", "# otro cambio\n")
    demo.run()

    assert f"kickstart -k gui/{os.getuid()}/test.tunel" in demo.recorded("launchctl")


def test_a_pause_file_stops_updates_unless_forced(demo):
    """Durante la prueba con usuarios un despliegue reiniciaba la API y recargaba la pestaña del participante: con
    TUNEL_DIR/pausa-actualizar no se despliega nada, salvo con --forzar; al borrarlo, la vuelta siguiente se pone al
    día."""
    first = demo.git("rev-parse", "HEAD", cwd=demo.repo)
    new = demo.commit("rappi-ia/src/app.py", "x = 1\n")
    (demo.tunel / "pausa-actualizar").touch()

    paused = demo.run()

    assert paused.returncode == 0, paused.stdout + paused.stderr
    assert "Pausado" in paused.stdout
    assert demo.recorded("make") == [] and demo.recorded("launchctl") == []
    assert demo.git("rev-parse", "HEAD", cwd=demo.repo) == first != new

    forced = demo.run("actualizar.sh", "--forzar")

    assert forced.returncode == 0, forced.stdout + forced.stderr
    assert demo.recorded("make") == ["-s build"]
    assert demo.deployed() == new

    (demo.tunel / "pausa-actualizar").unlink()
    newer = demo.commit("rappi-ia/src/app.py", "x = 2\n")
    assert demo.run().returncode == 0
    assert demo.deployed() == newer


def test_a_docs_only_change_is_merged_without_building_or_restarting(demo):
    """El #87 solo tocaba 5 archivos .md y aun así construyó y reinició la API: nada se construye desde los .md."""
    docs = demo.commit("docs/guia.md", "# Guía\n")
    demo.commit("deploy/macos/README.md", "# Demo\n")

    result = demo.run()

    assert result.returncode == 0, result.stdout + result.stderr
    assert "Solo cambió documentación" in result.stdout
    assert demo.recorded("make") == [] and demo.recorded("launchctl") == []
    head = demo.git("rev-parse", "HEAD", cwd=demo.repo)
    assert demo.deployed() == head == demo.git("rev-parse", "origin/main", cwd=demo.repo) != docs
    assert "Al día" in demo.run().stdout

    demo.commit("docs/guia.md", "# Guía 2\n")
    code = demo.commit("prototipo-app/src/main.js", "x\n")
    assert demo.run().returncode == 0
    assert demo.recorded("make") == ["-s build"]  # un .md junto con código construye
    assert demo.deployed() == code

    assert demo.run("actualizar.sh", "--forzar").returncode == 0
    assert demo.recorded("make") == ["-s build", "-s build"]  # --forzar construye aunque no haya cambios

    # Un .js que pasa a .md: con la detección de renombres el diff solo nombraría el .md.
    demo.git("mv", "prototipo-app/src/main.js", "prototipo-app/src/notas.md", cwd=demo.work)
    demo.git("commit", "-q", "-m", "renombra main.js", cwd=demo.work)
    demo.git("push", "-q", "origin", "HEAD:main", cwd=demo.work)
    assert demo.run().returncode == 0
    assert demo.recorded("make") == ["-s build"] * 3

    # Un .md en public/ se copia a dist y se sirve.
    demo.commit("prototipo-app/public/ayuda.md", "# Ayuda\n")
    assert demo.run().returncode == 0
    assert demo.recorded("make") == ["-s build"] * 4


def test_the_session_check_marks_its_searches_and_warns_about_slow_ones(demo):
    """El chequeo de antes de cada participante solo lee, y sus búsquedas llevan un id con el prefijo que el resumen
    diario (rappi_ia/api/log_summary.py, UPKEEP_PREFIX) deja fuera de las visitas."""
    _write_fake(
        demo.bin / "curl",
        f'echo "$*" >> {demo.rec}/curl.txt\n'
        'case " $* " in\n'
        '  *"/health "*) echo \'{"ok":true,"documentos":3}\';;\n'
        f'  *"q=pizza"*) [ -e {demo.tmp}/lenta ] && printf "200 1.734" || printf "200 0.080";;\n'
        '  *) printf "200 0.120";;\n'
        "esac",
    )
    _write_fake(demo.bin / "psql", 'echo "tiendas 18-10-2026 · restaurantes 05-10-2026"')
    _write_fake(demo.bin / "pgrep", 'case " $* " in *" -P "*) echo 11;; *) echo 10;; esac')  # el proceso de la API
    _write_fake(demo.bin / "ps", 'echo " 51200"')
    _write_fake(demo.bin / "top", 'echo "PID MEM"; echo "1800M"')
    _config_python(demo)
    (demo.tunel / "pausa-actualizar").touch()

    result = demo.run("chequeo-sesion.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    assert "API: lista" in result.stdout and "Despliegues: en pausa" in result.stdout
    assert "Catálogo: tiendas 18-10-2026" in result.stdout
    assert "Proceso 11 de la API: RSS 50 MB, footprint 1800 MB (RSS/footprint 2 %)" in result.stdout
    assert "Máximo: 120 ms" in result.stdout and result.stdout.rstrip().endswith("Listo para la sesión")
    searches = [call for call in demo.recorded("curl") if "/search" in call]
    assert len(searches) == 8
    summary = (SCRIPTS.parents[1] / "rappi-ia" / "src" / "rappi_ia" / "api" / "log_summary.py").read_text()
    prefix = re.search(r'UPKEEP_PREFIX = "([^"]+)"', summary)[1]
    assert all(re.search(rf"-H X-Request-ID: {prefix}chequeo-\d+-[1-8] ", call) for call in searches)
    assert not any(call for call in demo.recorded("curl") if "-X" in call.split() or "--data " in call)

    (demo.tmp / "lenta").touch()
    (demo.tunel / "pausa-actualizar").unlink()
    slow = demo.run("chequeo-sesion.sh")

    assert slow.returncode == 1
    assert "pizza: 1734 ms (más de 1 s)" in slow.stdout and "Máximo: 1734 ms" in slow.stdout
    assert "los despliegues no están en pausa" in slow.stdout
    assert demo.recorded("osascript") == []  # un chequeo con avisos no es un trabajo que falló
    assert "Grupo de control: 0 %" in result.stdout  # sin la variable en tunel.env ni en rappi-ia/.env, apagado


def test_the_session_check_fails_with_the_control_group_on(demo):
    """Con OFFERS_CONTROL_PCT distinto de 0, a un participante se le pueden retener las ofertas: el chequeo lo calcula
    como la API (de tunel.env o, si no lo define, del .env de rappi-ia), lo dice y sale con 1. Si no lo puede calcular,
    tampoco da la sesión por lista. De esos archivos no imprime nada más."""
    _write_fake(
        demo.bin / "curl",
        'case " $* " in *"/health "*) echo \'{"ok":true}\';; *) printf "200 0.100";; esac',
    )
    _write_fake(demo.bin / "psql", "exit 0")
    _config_python(demo)
    (demo.tunel / "pausa-actualizar").touch()
    (demo.repo / "rappi-ia" / ".env").write_text("OFFERS_CONTROL_PCT=10\nAPI_SECRET=no-se-imprime-env\n")

    from_dotenv = demo.run("chequeo-sesion.sh")

    assert from_dotenv.returncode == 1, from_dotenv.stdout + from_dotenv.stderr
    assert "Grupo de control: 10 %" in from_dotenv.stdout
    assert "el grupo de control está en 10 %" in from_dotenv.stdout

    with (demo.tunel / "tunel.env").open("a") as env:
        env.write("OFFERS_CONTROL_PCT=20\nAPI_SECRET=no-se-imprime\n")
    from_tunel = demo.run("chequeo-sesion.sh")  # tunel.env gana: la API lo recibe en su entorno

    assert from_tunel.returncode == 1 and "Grupo de control: 20 %" in from_tunel.stdout
    for result in (from_dotenv, from_tunel):
        assert "no-se-imprime" not in result.stdout + result.stderr

    demo.python("exit 1")  # p. ej. un valor fuera de rango: rappi_ia.config no carga
    unreadable = demo.run("chequeo-sesion.sh")

    assert unreadable.returncode == 1 and "Grupo de control: no pude leerlo" in unreadable.stdout


def test_the_watchdog_marks_its_searches_and_beats_only_when_all_respond(demo):
    """Las búsquedas de calentamiento llevan el id que el resumen diario deja aparte, y el latido de HEARTBEAT_URL sale
    solo si la API, Caddy y el túnel respondieron: si no llega, avisa el monitor externo."""
    with (demo.tunel / "tunel.env").open("a") as env:
        env.write("HEARTBEAT_URL=https://latido.example.com/abc\n")

    assert demo.run("vigilante.sh").returncode == 0

    calls = demo.recorded("curl")
    searches = [call for call in calls if call.endswith("/search")]
    assert len(searches) == 2
    assert all(re.search(r"-H X-Request-ID: vigilante-\d+-[12] ", call) for call in searches)
    # Una frase de la guía de la app, otra en cada vuelta: también quedan calientes.
    assert all(re.search(r"--data-urlencode q=\S", call) for call in searches)
    assert calls[-1].endswith(" https://latido.example.com/abc")

    (demo.rec / "curl.txt").unlink()
    (demo.tmp / "curl-falla").write_text("http://127.0.0.1:8080/\n")  # Caddy no responde
    result = demo.run("vigilante.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    assert "caddy no responde (1)" in result.stdout
    assert not any("latido" in call for call in demo.recorded("curl"))
    assert demo.recorded("osascript") == []  # una primera falla no avisa, y el $(curl …) que falla no es un error


def test_the_purge_logs_its_three_lines_and_warns_when_it_fails(demo):
    demo.python("echo 'Consultas borradas: 1'; echo 'Impresiones borradas: 2'; echo 'Usuarios borrados: 3'")

    result = demo.run("purga.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    assert [line.split(" ", 2)[2] for line in result.stdout.splitlines()] == [
        "purga: Consultas borradas: 1",
        "purga: Impresiones borradas: 2",
        "purga: Usuarios borrados: 3",
    ]

    demo.python("echo 'Traceback: sin conexión'; exit 1")
    failed = demo.run("purga.sh")

    assert failed.returncode == 1
    assert "Traceback: sin conexión" in failed.stdout
    [notice] = demo.recorded("osascript")  # un solo aviso, el de la purga
    assert "La purga falló" in notice


def test_the_summary_reads_the_rotated_log_only_when_it_is_recent(demo):
    logs = demo.tunel / "logs"
    logs.mkdir()
    (logs / "api.log").write_text("")
    (logs / "api.log.1").write_text("")
    old = time.time() - 10 * 86400
    os.utime(logs / "api.log.1", (old, old))
    demo.python(f'echo "$*" >> {demo.rec}/python.txt; printf "Resumen\\n3 peticiones\\n"')

    assert demo.run("resumen.sh").returncode == 0
    os.utime(logs / "api.log.1")
    assert demo.run("resumen.sh").returncode == 0

    old_copy, recent_copy = demo.recorded("python")
    assert "api.log.1" not in old_copy and old_copy.endswith(f"--log {logs}/api.log")
    assert recent_copy.endswith(f"--log {logs}/api.log --log {logs}/api.log.1")
    assert "API de ayer: 3 peticiones" in demo.recorded("osascript")[-1]


def test_a_failed_dump_leaves_no_temporary_file(demo):
    _write_fake(demo.bin / "df", 'echo "Filesystem 1K-blocks Used Available"; echo "disco 1 1 999999999"')
    _write_fake(demo.bin / "pg_dump", 'for a in "$@"; do out=$a; done; echo parcial > "$out"; exit 1')

    result = demo.run("respaldo.sh")

    assert result.returncode != 0
    assert list((demo.tunel / "respaldos").iterdir()) == []
    assert any("respaldo.sh falló en la línea" in line for line in demo.recorded("osascript"))


def test_an_unreadable_deployed_file_falls_back_to_head(demo):
    """Un desplegado.txt vacío (una escritura que falló con el disco lleno) hacía morir cada vuelta en el git diff."""
    (demo.tunel / "desplegado.txt").write_text("")
    new = demo.commit("README.md", "segunda versión\n")

    result = demo.run()

    assert result.returncode == 0, result.stdout + result.stderr
    assert "desplegado.txt no es un commit: comparo con HEAD" in result.stdout
    assert demo.deployed() == new
    assert not (demo.tunel / "desplegado.txt.tmp").exists()


def test_a_failed_migration_is_retried_without_a_new_backup(demo):
    """Un reintento no vuelve a respaldar: con RESPALDOS_A_GUARDAR=3, tres reintentos borraban el respaldo de antes del
    primer intento. Un despliegue nuevo, una vez que el anterior quedó bien, sí respalda."""
    _write_fake(demo.bin / "df", 'echo "Filesystem 1K-blocks Used Available"; echo "disco 1 1 999999999"')
    _write_fake(
        demo.bin / "pg_dump",
        f'echo "$*" >> {demo.rec}/pg_dump.txt; for a in "$@"; do out=$a; done; echo respaldo > "$out"',
    )
    _write_fake(demo.bin / "pg_restore", "exit 0")
    demo.python(f'case "$*" in *--solo-revisar*) exit 1;; esac; [ ! -e {demo.tmp}/migrate-falla ]')
    (demo.tmp / "migrate-falla").touch()
    first = demo.commit("rappi-scraper/src/rappi_scraper/storage/migrations/099_a.sql", "select 1;\n")

    assert demo.run().returncode != 0
    retried = demo.run()

    assert retried.returncode != 0
    assert "ya hay un respaldo de este despliegue" in retried.stdout
    assert len(demo.recorded("pg_dump")) == 1

    (demo.tmp / "migrate-falla").unlink()
    assert demo.run().returncode == 0
    assert demo.deployed() == first
    assert len(demo.recorded("pg_dump")) == 1

    demo.commit("rappi-scraper/src/rappi_scraper/storage/migrations/100_b.sql", "select 2;\n")
    assert demo.run().returncode == 0
    assert len(demo.recorded("pg_dump")) == 2


# Retención de los respaldos (deploy/macos/retencion.sh), sola y desde respaldo.sh.

DAY = 86400


def _backup(folder: Path, name: str, days_ago: float, size: int = 100) -> Path:
    path = folder / name
    path.write_bytes(b"x" * size)
    when = time.time() - days_ago * DAY
    os.utime(path, (when, when))
    return path


def _tree(root: Path) -> set[str]:
    return {str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()}


def _retention(tmp_path: Path, new: Path, trash: str | None = "mv", **env: str) -> subprocess.CompletedProcess:
    """Corre retencion.sh con un `trash` falso que mueve a `papelera/` ("mv"), uno que falla ("falla") o ninguno."""
    fake_bin = tmp_path / "bin"
    if trash == "mv":
        _write_fake(fake_bin / "trash", f'mkdir -p {tmp_path}/papelera && mv "$@" {tmp_path}/papelera/')
    elif trash == "falla":
        _write_fake(fake_bin / "trash", "exit 1")
    else:
        fake_bin.mkdir(exist_ok=True)
    path = f"{fake_bin}:{os.environ['PATH']}"
    if trash is None:  # sin trash (macOS trae /usr/bin/trash): solo las herramientas que usa el script
        for tool in ("dirname", "basename", "date", "wc", "tr", "ls", "tail", "mkdir", "mv", "find"):
            (fake_bin / tool).symlink_to(shutil.which(tool))
        path = str(fake_bin)
    return subprocess.run(
        ["/bin/bash", str(SCRIPTS / "retencion.sh"), str(new)],
        env={"PATH": path, "HOME": str(tmp_path), **env},
        capture_output=True,
        text=True,
    )


@pytest.fixture
def backups(tmp_path) -> Path:
    """Cinco nocturnos y cuatro de antes de migrar de `rappi`, y lo que no es de la retención: los de la descarga
    semanal, los de `rappi_staging` (el patrón `nocturno_rappi_*` también los tomaría), uno a mano, uno con otro
    nombre, una nota y dos `.tmp` (uno de hace dos días y uno de hace una hora, quizá de un respaldo en curso)."""
    folder = tmp_path / "respaldos"
    folder.mkdir()
    for day in range(1, 6):
        _backup(folder, f"nocturno_rappi_2026110{day}-033000.dump", 10 - day)
    for day in range(1, 5):
        _backup(folder, f"pre-migracion_rappi_2026110{day}-220000.dump", 10 - day - 0.5)
    _backup(folder, "rappi_20261101-040000.dump", 20)
    _backup(folder, "nocturno_rappi_staging_20261101-033000.dump", 20)
    _backup(folder, "pre-migracion_rappi_staging_20261101-033000.dump", 20)
    _backup(folder, "manual.dump", 20)
    _backup(folder, "nocturno_rappi_copia.dump", 20)
    _backup(folder, "notas.txt", 20)
    _backup(folder, "nocturno_rappi_20261101-033000.dump.tmp", 2)
    _backup(folder, "pre-migracion_rappi_20261108-220000.dump.tmp", 1 / 24)
    return folder


GONE = {
    "nocturno_rappi_20261101-033000.dump",
    "nocturno_rappi_20261102-033000.dump",
    "nocturno_rappi_20261103-033000.dump",
    "pre-migracion_rappi_20261101-220000.dump",
    "pre-migracion_rappi_20261102-220000.dump",
    "nocturno_rappi_20261101-033000.dump.tmp",
}


def test_retention_deletes_the_rotated_ones_by_default_and_nothing_else(tmp_path, backups):
    """Por defecto borra, como la rotación de antes: lo rotado libera el disco."""
    before = _tree(backups)
    new = _backup(backups, "nocturno_rappi_20261106-033000.dump", 0)

    result = _retention(tmp_path, new)

    assert result.returncode == 0, result.stdout + result.stderr
    assert _tree(backups) == (before | {new.name}) - GONE  # 3 nocturnos con el nuevo, 2 pre-migracion, lo demás igual
    assert not (tmp_path / "papelera").exists() and not (backups / "para-borrar").exists()
    assert result.stdout.count("borrado: ") == len(GONE)


def test_retention_can_send_the_rotated_ones_to_the_trash(tmp_path, backups):
    before = _tree(backups)
    new = _backup(backups, "nocturno_rappi_20261106-033000.dump", 0)

    result = _retention(tmp_path, new, RESPALDOS_A_PAPELERA="1")

    assert result.returncode == 0, result.stdout + result.stderr
    assert _tree(tmp_path / "papelera") == GONE
    assert _tree(backups) == (before | {new.name}) - GONE
    assert result.stdout.count("a la Papelera: ") == len(GONE)


def test_retention_counts_come_from_the_environment(tmp_path, backups):
    new = _backup(backups, "pre-migracion_rappi_20261106-220000.dump", 0)

    result = _retention(
        tmp_path, new, RESPALDOS_A_GUARDAR="2", RESPALDOS_PRE_MIGRACION_A_GUARDAR="1"
    )  # RESPALDOS_A_GUARDAR, el nombre anterior, vale para los nocturnos

    assert result.returncode == 0, result.stdout + result.stderr
    left = {name for name in _tree(backups) if re.fullmatch(r"(nocturno|pre-migracion)_rappi_\d{8}-\d{6}\.dump", name)}
    assert left == {
        "nocturno_rappi_20261105-033000.dump",
        "nocturno_rappi_20261104-033000.dump",
        "pre-migracion_rappi_20261106-220000.dump",
    }

    newer = _backup(backups, "nocturno_rappi_20261107-033000.dump", 0)
    os.utime(newer, (time.time() - 30 * DAY,) * 2)  # el reloj corrido: el nuevo parece el más viejo
    assert _retention(tmp_path, newer, RESPALDOS_NOCTURNOS_A_GUARDAR="1").returncode == 0
    assert newer.exists()  # el recién hecho nunca sale, aunque no sea el más nuevo por fecha


@pytest.mark.parametrize("value", ["0", "dos", "-1", ""])
def test_retention_moves_nothing_with_a_count_that_is_not_a_positive_integer(tmp_path, backups, value):
    new = _backup(backups, "nocturno_rappi_20261106-033000.dump", 0)
    before = _tree(backups)

    result = _retention(tmp_path, new, RESPALDOS_NOCTURNOS_A_GUARDAR=value)

    if value == "":  # vacía es como no ponerla: 3
        assert result.returncode == 0
        return
    assert result.returncode == 2 and "no es un entero mayor que 0" in result.stdout
    assert _tree(backups) == before and not (tmp_path / "papelera").exists()


def test_retention_does_not_run_when_the_new_backup_is_missing_or_suspicious(tmp_path, backups):
    """respaldo.sh la llama solo si pg_dump, pg_restore --list y el mv salieron bien; aun así se revisa el archivo."""
    before = _tree(backups)
    cases = [
        (backups / "nocturno_rappi_20261107-033000.dump", "no existe"),
        (backups / "pre-migracion_rappi_20261108-220000.dump.tmp", "no es un respaldo"),
        (backups / "manual.dump", "no es un respaldo"),
        ("pre-migracion_rappi_20261106-220000.dump", "menos de la mitad"),  # 40 bytes, los otros 100
        ("nocturno_rappi_20261106-033000.dump", "está vacío"),
    ]

    for new, reason in cases:
        if isinstance(new, str):
            new = _backup(backups, new, 0, size=0 if reason == "está vacío" else 40)
            before.add(new.name)
        result = _retention(tmp_path, new)
        assert result.returncode == 2, (new, result.stdout + result.stderr)
        assert reason in result.stdout

    assert _tree(backups) == before
    assert not (tmp_path / "papelera").exists()


@pytest.mark.parametrize("trash", ["falla", None])
def test_retention_without_trash_moves_to_a_folder_and_never_deletes(tmp_path, backups, trash):
    new = _backup(backups, "nocturno_rappi_20261106-033000.dump", 0)
    before = _tree(backups) | {new.name}

    result = _retention(tmp_path, new, trash=trash, RESPALDOS_A_PAPELERA="1")

    assert result.returncode == 3, result.stdout + result.stderr
    moved = _tree(backups / "para-borrar")
    assert len(moved) == 6 and "nocturno_rappi_20261101-033000.dump" in moved
    assert {name.removeprefix("para-borrar/") for name in _tree(backups)} == before  # nada se borró
    assert "sigue ocupando disco" in result.stdout


def test_a_nightly_backup_rotates_the_old_ones_only_after_it_worked(demo):
    folder = demo.tunel / "respaldos"
    folder.mkdir()
    for day in range(1, 4):
        _backup(folder, f"nocturno_rappi_2026110{day}-033000.dump", 10 - day, size=9)
    for day in range(1, 4):
        _backup(folder, f"pre-migracion_rappi_2026110{day}-220000.dump", 10 - day, size=9)
    before = _tree(folder)
    _write_fake(demo.bin / "pg_dump", 'for a in "$@"; do out=$a; done; echo parcial > "$out"; exit 1')

    failed = demo.run("respaldo.sh")

    assert failed.returncode != 0
    assert _tree(folder) == before and not (demo.tmp / "papelera").exists()

    _write_fake(demo.bin / "pg_dump", 'for a in "$@"; do out=$a; done; echo respaldo > "$out"')
    _write_fake(demo.bin / "pg_restore", "exit 0")
    result = demo.run("respaldo.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    assert not (folder / "nocturno_rappi_20261101-033000.dump").exists()
    assert not (folder / "pre-migracion_rappi_20261101-220000.dump").exists()
    assert not (demo.tmp / "papelera").exists()  # por defecto se borran: liberan el disco
    assert len([name for name in _tree(folder) if name.startswith("nocturno_")]) == 3
    assert len([name for name in _tree(folder) if name.startswith("pre-migracion_")]) == 2
    assert not any("Retención" in notice or "para-borrar" in notice for notice in demo.recorded("osascript")[1:])


def test_low_disk_is_said_by_the_backup_the_check_and_the_daily_summary(demo):
    """Lo que pide respaldo.sh: el doble del último respaldo y 5 GB. Con menos, el respaldo no se toma, el chequeo de
    antes de una sesión lo lista y el resumen diario lo escribe y lo avisa aparte."""
    folder = demo.tunel / "respaldos"
    folder.mkdir()
    _backup(folder, "nocturno_rappi_20261101-033000.dump", 1, size=2 * 1024 * 1024)  # 2 MB: pide 5 GB + 4 MB
    (demo.tmp / "df-libre").write_text(str(5 * 1024 * 1024 + 1024))  # 5 GB + 1 MB libres

    backup = demo.run("respaldo.sh")

    assert backup.returncode == 1
    assert any("Respaldo omitido: poco espacio en disco, 5 GB libres" in n for n in demo.recorded("osascript"))

    _write_fake(demo.bin / "curl", 'case " $* " in *"/health "*) echo \'{"ok":true}\';; *) printf "200 0.100";; esac')
    _write_fake(demo.bin / "psql", "exit 0")
    _config_python(demo)
    (demo.tunel / "pausa-actualizar").touch()
    check = demo.run("chequeo-sesion.sh")

    assert check.returncode == 1
    assert "poco espacio en disco" in check.stdout.split("Revisar antes de la sesión:")[1]

    (demo.tunel / "logs").mkdir(exist_ok=True)
    (demo.tunel / "logs" / "api.log").write_text("")
    demo.python('printf "Resumen\\n3 peticiones\\n"')
    assert demo.run("resumen.sh").returncode == 0
    assert "Disco: poco espacio en disco" in (demo.tunel / "resumen-api.txt").read_text()
    assert "Respaldo en riesgo: poco espacio" in demo.recorded("osascript")[-1]

    (demo.tmp / "df-libre").write_text("999999999")
    assert demo.run("resumen.sh").returncode == 0
    assert "Disco:" not in (demo.tunel / "resumen-api.txt").read_text()
    assert "API de ayer" in demo.recorded("osascript")[-1]


def test_the_external_copy_does_nothing_unless_configured_and_checks_what_it_copied(demo):
    folder = demo.tunel / "respaldos"
    folder.mkdir()
    _backup(folder, "nocturno_rappi_20261101-033000.dump", 2)
    newest = _backup(folder, "pre-migracion_rappi_20261102-220000.dump", 1, size=300)
    target = demo.tmp / "disco-externo" / "rappi"

    off = demo.run("respaldo-externo.sh")

    assert off.returncode == 0 and "Sin RESPALDO_EXTERNO_DIR" in off.stdout

    with (demo.tunel / "tunel.env").open("a") as env:
        env.write(f"RESPALDO_EXTERNO_DIR='{target}'\n")
    unmounted = demo.run("respaldo-externo.sh")

    assert unmounted.returncode == 1 and not target.exists()  # no crea la carpeta de un disco sin montar
    assert "¿el disco no está conectado?" in demo.recorded("osascript")[-1]

    target.mkdir(parents=True)
    copied = demo.run("respaldo-externo.sh")

    assert copied.returncode == 0, copied.stdout + copied.stderr
    assert _tree(target) == {newest.name}
    assert (target / newest.name).read_bytes() == newest.read_bytes()
    again = demo.run("respaldo-externo.sh")
    assert again.returncode == 0 and "Copia externa al día" in again.stdout
    assert _tree(folder) == {"nocturno_rappi_20261101-033000.dump", newest.name}  # el origen no cambia


def _postgres(demo: Demo, role: bool = True, up: bool = True) -> None:
    """`psql` falso: con `up=False` Postgres no responde; si no, el rol de la API existe según `role`."""
    _write_fake(
        demo.bin / "psql",
        f'echo "$*" >> {demo.rec}/psql.txt\n'
        + ("" if up else 'echo "could not connect to server" >&2; exit 2\n')
        + ('case "$*" in *pg_roles*) echo 1;; esac' if role else "exit 0"),
    )
    demo.python(f'echo "PGUSER=${{PGUSER:-}} $*" >> {demo.rec}/python.txt')


def test_the_api_starts_with_its_own_role(demo):
    _postgres(demo)

    result = demo.run("api.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    assert demo.recorded("python")[0].startswith("PGUSER=rappi_api -m uvicorn rappi_ia.api.app:app")


def test_without_its_role_the_api_does_not_start_unless_told_to(demo):
    """Antes arrancaba con el usuario del Mac, que puede tocar el catálogo y el esquema."""
    _postgres(demo, role=False)

    refused = demo.run("api.sh")

    assert refused.returncode == 1
    assert demo.recorded("python") == []
    assert "Sin el rol rappi_api la API no arranca" in demo.recorded("osascript")[-1]
    assert "deploy/macos/rol-api.sh" in demo.recorded("osascript")[-1]

    with (demo.tunel / "tunel.env").open("a") as env:
        env.write("API_SIN_ROL=1\n")
    allowed = demo.run("api.sh")

    assert allowed.returncode == 0, allowed.stdout + allowed.stderr
    assert "API_SIN_ROL=1" in allowed.stdout
    assert demo.recorded("python")[0].startswith("PGUSER= -m uvicorn")


def test_the_install_creates_the_api_role_before_starting_the_services(demo):
    _write_fake(demo.bin / "plutil", "exit 0")
    _postgres(demo, up=False)

    failed = demo.run("instalar.sh")

    assert failed.returncode == 1
    assert "Postgres no responde" in failed.stderr
    assert demo.recorded("launchctl") == []  # los servicios de antes siguen arriba

    _postgres(demo, role=False)
    installed = demo.run("instalar.sh")

    assert installed.returncode == 0, installed.stdout + installed.stderr
    assert "CREATE ROLE rappi_api LOGIN" in "\n".join(demo.recorded("psql"))
    # Sin --sin-respaldo: si entre su revisión y este paso llegara una migración (un despliegue a la vez),
    # deploy-migrate respalda antes de aplicarla. Sin pendientes, solo da los permisos.
    deploy_migrate = [line for line in demo.recorded("python") if "deploy-migrate" in line]
    assert deploy_migrate == ["PGUSER= -m rappi_ia deploy-migrate"]
    assert any(line.startswith("bootstrap") and line.endswith("test.api.plist") for line in demo.recorded("launchctl"))


@pytest.fixture
def fake_api():
    """Una API de mentira en 127.0.0.1: `POST /session` da una persona nueva (p-1, p-2…); lo demás responde {}."""
    created = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def _reply(self, body: dict) -> None:
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            self._reply({})

        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self.path == "/session":
                created.append(f"p-{len(created) + 1}")
                self._reply({"token": "t", "user_id": created[-1]})
            else:
                self._reply({})

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}", created
    server.shutdown()


def _load_test(monkeypatch, *args: str) -> None:
    real_sleep = time.sleep
    monkeypatch.setattr(time, "sleep", lambda seconds: real_sleep(min(seconds, 0.05)))  # las pausas de 1 a 3 s
    monkeypatch.setattr(sys, "argv", ["prueba-carga.py", *args])
    runpy.run_path(str(SCRIPTS / "prueba-carga.py"), run_name="__main__")


def test_the_load_test_has_no_default_api(monkeypatch):
    """Escribe en la base de la API a la que apunta (una persona `prototype` por cada simulada): antes, sin argumentos,
    iba a la de la demo (127.0.0.1:8100) sobre la base real. Sin red: si volviera a tener una API por defecto, el test
    falla sin pedirle nada."""

    def no_network(*args, **kwargs):
        pytest.fail("prueba-carga.py se conectó a una API sin que se la dieran")

    monkeypatch.setattr(urllib.request, "urlopen", no_network)
    with pytest.raises(SystemExit) as refused:
        _load_test(monkeypatch)

    assert "Uso:" in str(refused.value.code) and "8100" not in str(refused.value.code)


def test_the_load_test_prints_the_people_it_created_and_how_to_forget_them(monkeypatch, capsys, fake_api):
    api, created = fake_api

    _load_test(monkeypatch, api, "3", "1")

    out = capsys.readouterr().out
    assert sorted(created) == ["p-1", "p-2", "p-3"]
    assert re.search(r"rappi-ia olvidar p-\d p-\d p-\d", out)
    assert all(person in out for person in created)


def test_the_nightly_purge_runs_before_the_backup(demo):
    """Como en el servidor (purga 04:00, respaldo 04:15): el respaldo nocturno ya no lleva lo que la purga borra. Antes,
    en el Mac, el respaldo (03:30) iba antes que la purga (04:15)."""
    _write_fake(demo.bin / "plutil", "exit 0")
    _postgres(demo)

    assert demo.run("instalar.sh").returncode == 0

    def when(service: str) -> tuple[int, int]:
        plist = (demo.tmp / "Library" / "LaunchAgents" / f"test.{service}.plist").read_text()
        hour = re.search(r"<key>Hour</key><integer>(\d+)</integer>", plist)
        minute = re.search(r"<key>Minute</key><integer>(\d+)</integer>", plist)
        return int(hour.group(1)), int(minute.group(1))

    assert when("purga") < when("respaldo")
