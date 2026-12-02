import { useEffect, useRef } from 'react'

/*
 * Hojas e historial del navegador. Cada hoja abierta suma una entrada: la de abajo (pantalla o buscador) con el id de
 * la hoja al final de `sheets`. Así "atrás" del navegador o el gesto de Android cierra primero la hoja de más arriba,
 * después el buscador y después la pantalla.
 * - Cerrarla de otra forma (su botón, tocar fuera, Escape) consume su entrada con history.back(). Ese retroceso es
 *   nuestro: la navegación y el buscador, que también escuchan `popstate`, no lo ven (este oyente va en la fase de
 *   captura: en `window` corre antes que los suyos, sin importar quién se registró primero).
 * - Un "atrás" que solo cierra hojas y vuelve a la entrada de abajo tampoco les llega: para ellos no cambió nada.
 * - Si la hoja se cierra porque abrió una pantalla encima (la ficha → "Ver tienda", el carro → "Ir a pagar"), su
 *   entrada queda debajo de la pantalla: al volver se salta sola. Antes de saltarla, el aterrizaje sí les llega a los
 *   demás (con el buscador debajo, la entrada guarda su búsqueda y lo reabre con ella).
 * - Una hoja que se cierra y otra que se abre en el mismo momento comparten la entrada.
 */

// Los ids de una carga no se confunden con los que quedaron en el historial de una carga anterior (recargar).
const RUN = Math.random().toString(36).slice(2, 8)
let counter = 0
// Las hojas abiertas con entrada propia, en el orden en que se abrieron: id → { onBack, base }.
const openSheets = new Map()
// Retrocesos propios que todavía no llegan como `popstate`.
let ownPops = 0
// La hoja que se acaba de cerrar y cuya entrada se va a consumir en un momento (si otra se abre antes, la reutiliza).
let releasing = null
// Ese momento: deja terminar un history.back() que otro código pidió en el mismo toque (el navegador lo hace después),
// para ver si la entrada sigue arriba.
const RELEASE_MS = 100

const sheetsOf = (state) => (Array.isArray(state?.sheets) ? state.sheets : [])
const snapshot = (state) => JSON.stringify(state ?? null)

function goBack() {
  ownPops += 1
  window.history.back()
}

function onPopState(event) {
  const own = ownPops > 0
  if (own) ownPops -= 1
  const ids = sheetsOf(event.state)
  // Las hojas que quedaron por encima de la entrada de destino se cierran, de arriba hacia abajo.
  const passed = [...openSheets].filter(([id]) => !ids.includes(id)).reverse()
  passed.forEach(([id]) => openSheets.delete(id))
  passed.forEach(([, sheet]) => sheet.onBack())
  // La entrada de una hoja que ya no está abierta (abrió una pantalla encima, o es de antes de recargar) se salta.
  const stale = ids.some((id) => !openSheets.has(id))
  if (stale) goBack()
  const onlySheets = passed.length > 0 && !stale && snapshot(event.state) === passed.at(-1)[1].base
  if (own || onlySheets) event.stopImmediatePropagation()
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', onPopState, { capture: true })
  // Recargar con una hoja abierta: la hoja no vuelve, así que su entrada se deja (se vuelve a la de abajo).
  if (sheetsOf(window.history.state).length > 0) goBack()
}

/** Da a una hoja su entrada en el historial mientras `open`; "atrás" la cierra con `onClose`. */
export function useSheetHistory(open, onClose, enabled = true) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open || !enabled) return undefined
    counter += 1
    const id = `${RUN}-${counter}`
    const { state } = window.history
    const below = sheetsOf(state)
    let base = snapshot(state)
    if (releasing && below.at(-1) === releasing.id) {
      clearTimeout(releasing.timer)
      base = releasing.base
      releasing = null
      window.history.replaceState({ ...state, sheets: [...below.slice(0, -1), id] }, '')
    } else {
      window.history.pushState({ ...state, sheets: [...below, id] }, '')
    }
    openSheets.set(id, { onBack: () => onCloseRef.current(), base })

    return () => {
      // Ya la cerró "atrás": su entrada no está.
      if (!openSheets.delete(id)) return
      // Algo quedó encima de su entrada (una pantalla): se salta al volver a ella.
      if (sheetsOf(window.history.state).at(-1) !== id) return
      const timer = setTimeout(() => {
        if (releasing?.id !== id) return
        releasing = null
        // Sin window, el entorno ya se desmontó (un test que terminó antes de que esto venciera): no hay historial.
        if (typeof window === 'undefined') return
        // Si otro retrocedió en el mismo toque, su entrada ya no está arriba: no se retrocede dos veces.
        if (sheetsOf(window.history.state).at(-1) === id) goBack()
      }, RELEASE_MS)
      releasing = { id, timer, base }
    }
  }, [open, enabled])
}
