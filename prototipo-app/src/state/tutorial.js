import { useSyncExternalStore } from 'react'
import { resetDemoMode } from './DemoContext'
import { tabStore } from './storage'

// La guía de la app (`/tutorial`, el QR de la presentación, o Cuenta → "Ver la guía"): una bienvenida y tres pasos que
// la persona hace en la app de verdad. Cada paso se cumple con lo que la app ya hace (una búsqueda terminada, un kit del
// plan del día, llegar al seguimiento de un pedido), en cualquier orden; se puede saltar un paso o salir. Vive en la
// pestaña (sessionStorage, con el prefijo `rappi-proto-`: "Borrar mis datos" también la borra), así una recarga sigue
// en el mismo paso y abrir la app otro día no la repite.

export const GUIDE_KEY = 'rappi-proto-guia'
export const GUIDE_STEPS = ['search', 'plan', 'order']
const PHASES = new Set(['intro', 'steps', 'done'])

const listeners = new Set()
let state = load()

function load() {
  try {
    const saved = JSON.parse(tabStore.get(GUIDE_KEY))
    if (!saved || !PHASES.has(saved.phase)) return null
    const known = (list) => (Array.isArray(list) ? list.filter((id) => GUIDE_STEPS.includes(id)) : [])
    return {
      phase: saved.phase,
      done: known(saved.done),
      skipped: known(saved.skipped),
      open: saved.open !== false,
      celebrate: GUIDE_STEPS.includes(saved.celebrate) ? saved.celebrate : null,
    }
  } catch {
    return null
  }
}

function set(next) {
  state = next
  if (next) tabStore.set(GUIDE_KEY, JSON.stringify(next))
  else tabStore.remove(GUIDE_KEY)
  listeners.forEach((listener) => listener())
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** El estado de la guía (`null`: no está corriendo). */
export const useGuide = () => useSyncExternalStore(subscribe, () => state)

/** El primer paso que falta (ni hecho ni saltado), o null. */
export const pendingStep = (guide) =>
  guide ? (GUIDE_STEPS.find((id) => !guide.done.includes(id) && !guide.skipped.includes(id)) ?? null) : null

/** Empieza la guía desde la bienvenida (también si ya estaba corriendo). */
export function startGuide() {
  set({ phase: 'intro', done: [], skipped: [], open: true, celebrate: null })
}

/** De la bienvenida a los pasos. */
export function beginSteps() {
  if (state) set({ ...state, phase: 'steps', open: true })
}

/** Sale de la guía (desde la bienvenida, un paso o el final). */
export function endGuide() {
  set(null)
}

/** Abre (`true`) o pliega la tarjeta del paso en una pestañita arriba. */
export function setGuideOpen(open) {
  if (state && state.open !== open) set({ ...state, open })
}

/** Se cumplió un paso: queda hecho y la tarjeta se abre para celebrarlo. Fuera de los pasos, no hace nada. */
export function completeStep(id) {
  if (state?.phase !== 'steps' || !GUIDE_STEPS.includes(id) || state.done.includes(id)) return
  set({
    ...state,
    done: [...state.done, id],
    skipped: state.skipped.filter((s) => s !== id),
    open: true,
    celebrate: id,
  })
}

/** Salta el paso que toca. */
export function skipStep() {
  const id = pendingStep(state)
  if (state?.phase !== 'steps' || !id) return
  next({ ...state, skipped: [...state.skipped, id] })
}

/** Después de celebrar: el paso que falta o, si no queda ninguno, el final. */
export function nextStep() {
  if (state?.phase === 'steps') next(state)
}

function next(guide) {
  const after = { ...guide, celebrate: null, open: true }
  set(pendingStep(after) ? after : { ...after, phase: 'done' })
}

/**
 * Lo que la app registra también cuenta para la guía (lo llama EventsContext con cada evento): una búsqueda terminada
 * cumple "Pídele algo a Mochi". El plan y el pedido los avisan la Home y el seguimiento con `completeStep`.
 */
export function observeGuideEvent(event) {
  if (event?.type === 'search') completeStep('search')
}

const TUTORIAL_PATH = /\/tutorial\/?$/

/**
 * El QR de la presentación abre `/tutorial`: empieza la guía, deja la app en el prototipo final (la guía es de Mochi: un
 * "Modo demo" que quedó en "Rappi hoy" la escondería) y deja la dirección en la Home (`/#/home`), para que una
 * recarga no la vuelva a empezar. La demo sin conexión (un archivo, sin rutas) la abre con `#/tutorial`. Se llama antes
 * de montar la app. Devuelve si la empezó.
 */
export function startGuideFromUrl(location = window.location, history = window.history) {
  const byPath = TUTORIAL_PATH.test(location.pathname)
  if (!byPath && location.hash !== '#/tutorial') return false
  startGuide()
  resetDemoMode()
  const path = byPath ? location.pathname.replace(TUTORIAL_PATH, '/') : location.pathname
  history.replaceState(null, '', `${path}${location.search}#/home`)
  return true
}

/** Solo para los tests: vuelve a leer lo guardado. */
export function reloadGuideForTests() {
  state = load()
}
