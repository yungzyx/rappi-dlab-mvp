import { useCallback, useEffect, useRef, useState } from 'react'

// La vista, la fuente y la subpestaña viven en la URL (?vista=clientes&fuente=prototipo&seccion=pro) para compartir un
// enlace exacto. La primera subpestaña de cada vista no se escribe: así los enlaces de antes siguen abriendo lo mismo.
// Cambiar de vista o de subpestaña es navegar: deja una entrada en el historial, y "atrás" y "adelante" vuelven a ella.
// Lo demás (la fuente) solo reescribe la entrada actual, y "atrás" no la cambia.
const SOURCE_PARAMS = { synthetic: 'simulados', prototype: 'prototipo' }

/** Un estado válido: una vista conocida (si no, la primera) y una subpestaña de esa vista (si no, su primera). */
function resolve(state, views) {
  const view = views.find((item) => item.id === state.view) ?? views[0]
  const section = view.tabs.some((tab) => tab.id === state.section) ? state.section : view.tabs[0].id
  return { view: view.id, source: state.source, section }
}

function readUrlState(search, views) {
  const params = new URLSearchParams(search)
  const source = params.get('fuente') === SOURCE_PARAMS.prototype ? 'prototype' : 'synthetic'
  return resolve({ view: params.get('vista'), source, section: params.get('seccion') }, views)
}

const samePlace = (a, b) => a.view === b.view && a.section === b.section

/** `views`: las vistas del panel, cada una con su `id` y sus `tabs` (la primera, la de por defecto). */
export function useUrlState(views) {
  const [state, setRawState] = useState(() => readUrlState(window.location.search, views))
  // La vista y la subpestaña de la entrada actual del historial (null antes de escribirla: la primera no se duplica).
  const written = useRef(null)

  // Cambiar de vista sin decir la subpestaña lleva a la primera de esa vista.
  const setState = useCallback(
    (update) => setRawState((previous) => resolve(typeof update === 'function' ? update(previous) : update, views)),
    [views],
  )

  // "Atrás" y "adelante": la vista y la subpestaña de esa entrada, con la fuente elegida ahora.
  useEffect(() => {
    const onPop = () => {
      const place = readUrlState(window.location.search, views)
      written.current = place
      setRawState((previous) => resolve({ ...place, source: previous.source }, views))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [views])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('vista', state.view)
    params.set('fuente', SOURCE_PARAMS[state.source])
    const first = views.find((item) => item.id === state.view).tabs[0].id
    if (state.section === first) params.delete('seccion')
    else params.set('seccion', state.section)
    const moved = written.current !== null && !samePlace(written.current, state)
    written.current = state
    const url = `?${params}${window.location.hash}`
    if (moved) window.history.pushState(null, '', url)
    else window.history.replaceState(window.history.state, '', url)
  }, [state, views])

  return [state, setState]
}
