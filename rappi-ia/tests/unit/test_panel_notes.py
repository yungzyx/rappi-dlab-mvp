"""Las notas que el backend escribe para el panel las lee gente que no programa: sin rutas de archivos, variables de
entorno ni comandos (QA del 02-12-2026: la nota de "Experimentos del MVP" decía "(docs/plan-piloto.md)")."""

import re

import pytest

from rappi_ia.analytics import queries
from rappi_ia.motor.combos import load_combos

# Rutas (con extensión o una carpeta), variables de entorno y comandos; no "y/o", "24/7" ni "Restaurantes/Turbo".
JARGON = re.compile(
    r"\b[\w-]+\.(?:md|py|toml|json|sql|js|jsx|html)\b"
    r"|\b(?:docs|src|eval|scripts|deploy|tests|rappi_ia|rappi-ia|prototipo-app|dashboard-empresa)/"
    r"|`|\b[A-Z]+_[A-Z_]+\b|\bmake \w|\brappi-ia \w|\bnpm run\b"
)

NOTES = [
    *queries.EXPERIMENT_NOTES.values(),
    *queries.COMBO_NOTES.values(),
    load_combos().source_note,
    load_combos().diminishing.note,
]


@pytest.mark.parametrize("note", NOTES)
def test_panel_notes_have_no_paths_variables_or_commands(note):
    assert not JARGON.search(note), note


@pytest.mark.parametrize("text", ["docs/plan-piloto.md", "(plan-piloto.md)", "OFFERS_CONTROL_PCT", "make motor"])
def test_jargon_is_caught(text):
    assert JARGON.search(text)


@pytest.mark.parametrize("text", ["y/o", "24/7", "1/3 de las personas", "Restaurantes/Turbo", "MX crosswalk"])
def test_plain_text_is_not_jargon(text):
    assert not JARGON.search(text)
