#!/usr/bin/env bash
# Calienta la API justo antes de una presentación (docs/despliegue.md, "Antes de presentar"), 10 a 30 minutos antes,
# en el Mac que sirve la demo y desde su copia del repo. Pide lo primero que pide la gente al escanear el QR: las
# frases de la guía de la app (FRASES_GUIA, en comun.sh) y sus inicios mientras se escriben ("al", "algo",
# "algo para"…), unas búsquedas típicas, la respuesta de Mochi a cada frase y las métricas que el panel carga al abrir
# (el Resumen), con las dos fuentes.
# Cada petición va REPETIR veces seguidas (por defecto 4): la API tiene dos procesos, cada uno con su caché (el vector
# de la consulta, el veredicto del juez de lo escrito y la caché del panel, API_ANALYTICS_CACHE_S), y cada petición cae
# en cualquiera de los dos (con 4, los dos quedan calientes en 7 de cada 8 casos). La caché del panel vence a los 60 s
# (10 con la fuente prototype), pero después sigue sirviendo su última respuesta mientras una petición la recalcula: con
# una entrada en cada proceso, solo esa espera. Una repetición en el mismo proceso es un acierto y no calcula nada.
# Al final, el tiempo de cada cosa: la primera vez y, de las demás, la más lenta. Sigue lenta si dos o más de las demás
# pasan de 1 s (una métrica, de 3 s): la primera que cae en el otro proceso puede tardar como la primera (el juez, el
# cálculo de la métrica). Sale con 1 si algo falló o sigue lento.
# Todo lleva el id "vigilante-calentar-…" (X-Request-ID): el resumen diario lo cuenta como mantención, no como visitas.
# Solo lee: sin persona (user_id), ni la búsqueda ni Mochi guardan lo escrito. Con la llave de Claude, el juez de lo
# escrito llama a Claude una vez por texto y proceso (guarda su veredicto); con LLM_REDACCION encendido (lo que rige si
# no se pone LLM_REDACCION=0), Mochi redacta con Claude cada respuesta: hasta 20 llamadas más por corrida, sin caché.
# Uso: deploy/macos/calentar.sh
# shellcheck source=deploy/macos/comun.sh
. "$(dirname "$0")/comun.sh"
REPETIR=${REPETIR:-4}
LENTA_MS=1000
LENTA_PANEL_MS=3000
BUSQUEDAS=("pizza" "sushi" "completos" "hamburguesa" "empanadas" "helado" "coca cola" "leche")
# Las del Resumen del panel (dashboard-empresa/src/views/overview/ y su encabezado), que abre primero.
METRICAS_PANEL=("kpis" "weekly" "trends" "opportunities" "unmet" "combos" "volver" "offers" "suggestions" "experimentos")
API="http://127.0.0.1:$API_PORT"
PYTHON="$REPO_DIR/rappi-ia/.venv/bin/python"
lentas=()
fallas=()
n=0

# "algo para el bajón" → "al", "algo", "algo para", "algo para el", "algo para el bajón"
inicios() {
  local frase=$1 acumulado="" palabra palabras
  read -ra palabras <<< "$frase"
  printf '%s\n' "${frase:0:2}"
  for palabra in "${palabras[@]}"; do
    acumulado=${acumulado:+$acumulado }$palabra
    [ "$acumulado" = "${frase:0:2}" ] || printf '%s\n' "$acumulado"
  done
}

# $1 rótulo, $2 veces, $3 tope en ms, $4… lo que va a curl después de sus opciones (la URL al final).
pedir() {
  local rotulo=$1 veces=$2 tope=$3 vez medida codigo ms primera=0 despues=0 lentas_despues=0 fallo=""
  shift 3
  for vez in $(seq 1 "$veces"); do
    n=$(( n + 1 ))
    medida=$(curl -sS -o /dev/null --max-time 30 -w '%{http_code} %{time_total}' \
      -H "X-Request-ID: vigilante-calentar-$(date +%s)-$n" "$@" 2>/dev/null || true)
    codigo=${medida%% *}
    ms=$(LC_ALL=C awk -v s="${medida#* }" 'BEGIN { printf "%d", s * 1000 }')
    [ "$codigo" = 200 ] || fallo=${codigo:-sin respuesta}
    if [ "$vez" = 1 ]; then
      primera=$ms
    else
      [ "$ms" -le "$despues" ] || despues=$ms
      [ "$ms" -le "$tope" ] || lentas_despues=$(( lentas_despues + 1 ))
    fi
  done
  if [ -n "$fallo" ]; then
    echo "  $rotulo: falló ($fallo)"
    fallas+=("$rotulo ($fallo)")
  elif [ "$veces" -lt 2 ]; then
    echo "  $rotulo: $primera ms"
    [ "$primera" -le "$tope" ] || lentas+=("$rotulo: $primera ms")
  else
    echo "  $rotulo: $primera ms la primera vez, después hasta $despues ms"
    [ "$lentas_despues" -lt 2 ] || lentas+=("$rotulo: $lentas_despues de $(( veces - 1 )) veces sobre $tope ms después de la primera")
  fi
}

if ! api_sana; then
  echo "La API no está lista (http://127.0.0.1:$API_PORT/health): revisarla antes de calentar"
  exit 1
fi
echo "Calentando la API del puerto $API_PORT ($REPETIR veces cada cosa)"
inicio=$(date +%s)

echo "Frases de la guía, mientras se escriben:"
for frase in "${FRASES_GUIA[@]}"; do
  while IFS= read -r q; do
    pedir "$q" "$REPETIR" "$LENTA_MS" --get --data-urlencode "q=$q" "$API/search"
  done < <(inicios "$frase")
done

echo "Búsquedas típicas:"
for q in "${BUSQUEDAS[@]}"; do
  pedir "$q" "$REPETIR" "$LENTA_MS" --get --data-urlencode "q=$q" "$API/search"
done

echo "Mochi (lo que responde a cada frase de la guía):"
for frase in "${FRASES_GUIA[@]}"; do
  cuerpo=$("$PYTHON" -c 'import json, sys; print(json.dumps({"message": sys.argv[1]}))' "$frase")
  pedir "$frase" "$REPETIR" "$LENTA_MS" -H 'Content-Type: application/json' --data "$cuerpo" "$API/agent/ask"
done

echo "Panel (el Resumen, con las dos fuentes):"
for fuente in synthetic prototype; do
  for metrica in "${METRICAS_PANEL[@]}"; do
    pedir "$metrica ($fuente)" "$REPETIR" "$LENTA_PANEL_MS" --get --data "source=$fuente" "$API/analytics/$metrica"
  done
done

echo "$n peticiones en $(( $(date +%s) - inicio )) s"
if [ ${#fallas[@]} -eq 0 ] && [ ${#lentas[@]} -eq 0 ]; then
  echo "Caliente: listo para presentar"
  exit 0
fi
if [ ${#fallas[@]} -gt 0 ]; then
  echo "Fallaron:"
  printf '  - %s\n' "${fallas[@]}"
fi
if [ ${#lentas[@]} -gt 0 ]; then
  echo "Siguen lentas (correrlo otra vez; si siguen, revisar la memoria y la swap con chequeo-sesion.sh):"
  printf '  - %s\n' "${lentas[@]}"
fi
exit 1
