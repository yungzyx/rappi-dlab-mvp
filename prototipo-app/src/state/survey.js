import { useSyncExternalStore } from 'react'
import { localStore, tabStore } from './storage'

// La pregunta in-app de la H3 (docs/diseno-ia.md, "La pregunta de la H3"): "¿Encontraste lo que buscabas?" (p1) para
// todos, con Mochi o sin él; "¿Fue fácil encontrarlo?" (p2, el esfuerzo), también para todos, en la misma tarjeta tras
// un "Sí" o un "En parte" a la p1 (es parte de la p1: no tiene topes propios), y "¿Confías en las sugerencias de Mochi?"
// (p3) solo si la persona ve a Mochi, después de un "¿Por qué?": sigue a la p1 (o a la p2) si ya abrió uno en la sesión,
// o sale sola cuando se va la oferta cuyo "¿Por qué?" abrió.
// Aquí viven sus topes, el recorrido de búsqueda que hace aparecer la p1 y la oferta que se fue; la tarjeta es
// components/survey/FoundItCard.jsx.
//
// Topes de la p1: una vez por sesión de los eventos (la de EventsContext: 30 min sin actividad la terminan; se guarda su
// id en sessionStorage) y una vez por día por persona (la fecha, en localStorage, como el silencio de agentQuiet.js).
// La p3 tiene el suyo: una vez por día por persona (otra fecha en localStorage; la p1 no la bloquea). Llevan
// el prefijo `rappi-proto-`: "Borrar mis datos" los borra con lo demás. Sin almacenamiento viven en memoria (storage.js):
// la pregunta sigue saliendo una vez en la pestaña y la app no se cae.

export const SURVEY_SESSION_KEY = 'rappi-proto-encuesta-sesion'
export const SURVEY_DAY_KEY = 'rappi-proto-encuesta-dia'
export const SURVEY_P3_DAY_KEY = 'rappi-proto-encuesta-p3-dia'
const WHY_KEY = 'rappi-proto-encuesta-porque' // la sesión en que la persona abrió un "¿Por qué?"

/** Las preguntas y sus respuestas, con los códigos que acepta la API (events/store.py: SURVEY_ANSWERS). */
export const P1_ANSWERS = [
  { id: 'si', label: 'Sí' },
  { id: 'en_parte', label: 'En parte' },
  { id: 'no', label: 'No' },
]
export const P2_ANSWERS = [
  { id: 'si', label: 'Sí' },
  { id: 'no', label: 'No' },
]
/** Las respuestas de la p1 tras las que sigue la p2: con "No" no tiene sentido preguntar si fue fácil. */
export const P2_AFTER = new Set(['si', 'en_parte'])
export const P3_ANSWERS = [1, 2, 3, 4, 5]

// Los toques que salen de una lista de resultados (los mismos que cuenta el panel: analytics/queries.py, SEARCH_CLICKS).
const SEARCH_CLICKS = new Set(['view_store', 'view_item', 'recommendation_click', 'cart_add', 'suggestion_accepted'])
// Un recorrido más viejo que esto no se pregunta: la sesión de los eventos ya terminó (EventsContext: SESSION_IDLE_MS).
const JOURNEY_MAX_MS = 30 * 60 * 1000

// El recorrido de búsqueda en curso, desde la primera búsqueda que todavía no se preguntó: las búsquedas que hizo
// (`requestIds`, los `request_id` de sus respuestas), si tocó algún resultado y si agregó algo al carro. Vive en la
// memoria de la pestaña: recargar en medio de una búsqueda no la pregunta.
let journey = null
// Cuándo se fue la última oferta de Mochi con su "¿Por qué?" abierto (OfferWhy lo avisa al desmontarse), mientras la p3
// no haya salido por ella. También en la memoria de la pestaña.
let whyLeftAt = null
const listeners = new Set()
const notify = () => listeners.forEach((listener) => listener())

/**
 * Mira cada evento que registra la app (EventsContext: `track`) y arma el recorrido: una búsqueda lo empieza o lo
 * sigue, un toque en sus resultados (mismo `request_id`) lo marca como tocado y un `cart_add` de sus resultados, o
 * después de tocar uno, como con carro. Abrir un "¿Por qué?" queda anotado para la p3.
 */
export function observeEvent(event, now = Date.now()) {
  const { type, request_id: requestId } = event
  if (type === 'offer_why_open') {
    tabStore.set(WHY_KEY, event.session_id ?? '')
    return
  }
  if (type === 'search') {
    // Lo que propuso la guía (/tutorial) no lo buscó la persona: no se le pregunta si lo encontró.
    if (event.payload?.fuente === 'guia') return
    const current = journey && now - journey.at < JOURNEY_MAX_MS ? journey : null
    journey = {
      requestIds: [...(current?.requestIds ?? []), ...(requestId ? [requestId] : [])],
      requestId: current?.touched ? current.requestId : (requestId ?? current?.requestId ?? null),
      touched: current?.touched ?? false,
      carted: current?.carted ?? false,
      at: now,
    }
    notify()
    return
  }
  if (!journey || !SEARCH_CLICKS.has(type)) return
  const fromResults = Boolean(requestId) && journey.requestIds.includes(requestId)
  if (!fromResults && !(type === 'cart_add' && journey.touched)) return
  journey = {
    ...journey,
    ...(fromResults ? { touched: true, requestId } : {}),
    carted: journey.carted || type === 'cart_add',
    at: now,
  }
  notify()
}

/** Lo que hizo aparecer la pregunta: algo al carro, un resultado tocado o una búsqueda sin toques (abandono). */
export const surveyTrigger = (path) => (path.carted ? 'carro' : path.touched ? 'busqueda' : 'abandono')

/** El recorrido en curso (o null), si no es de una sesión que ya terminó. */
export function currentJourney(now = Date.now()) {
  return journey && now - journey.at < JOURNEY_MAX_MS ? journey : null
}

/** La pregunta salió: el recorrido termina (otra búsqueda empieza uno nuevo). */
export function endJourney() {
  journey = null
  notify()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** El recorrido en curso; se actualiza con cada búsqueda y cada toque. */
export function useSurveyJourney() {
  return useSyncExternalStore(subscribe, () => journey)
}

/** ¿Se puede preguntar en la sesión `session` del día `day` (AAAA-MM-DD)? Una por sesión y una por día. */
export function canAsk(session, day) {
  return tabStore.get(SURVEY_SESSION_KEY) !== session && localStore.get(SURVEY_DAY_KEY) !== day
}

/** La pregunta se mostró: no vuelve en esta sesión ni en este día. */
export function markAsked(session, day) {
  tabStore.set(SURVEY_SESSION_KEY, session)
  localStore.set(SURVEY_DAY_KEY, day)
}

/** ¿Abrió un "¿Por qué?" en la sesión `session`? */
export const whyOpened = (session) => tabStore.get(WHY_KEY) === session

/** Se fue (se aceptó, se dejó para después o se cerró) una oferta de Mochi cuyo "¿Por qué?" se abrió: toca la p3. */
export function offerLeft(now = Date.now()) {
  whyLeftAt = now
  notify()
}

/** ¿Hay una p3 pendiente por una oferta que se fue? No si fue hace más que una sesión de los eventos. */
export const pendingP3 = (now = Date.now()) => whyLeftAt !== null && now - whyLeftAt < JOURNEY_MAX_MS

/** La p3 pendiente ya salió o ya no corresponde. */
export function clearP3() {
  if (whyLeftAt === null) return
  whyLeftAt = null
  notify()
}

/** Cuándo se fue la oferta que deja pendiente la p3 (o null); se actualiza con cada una. */
export function useP3Pending() {
  return useSyncExternalStore(subscribe, () => whyLeftAt)
}

/** ¿Se puede hacer la p3 el día `day` (AAAA-MM-DD)? Una por día, aparte de la p1. */
export const canAskP3 = (day) => localStore.get(SURVEY_P3_DAY_KEY) !== day

/** La p3 se mostró: no vuelve en este día. */
export function markAskedP3(day) {
  localStore.set(SURVEY_P3_DAY_KEY, day)
}

/** Para los tests: como una pestaña nueva. */
export function resetSurvey() {
  journey = null
  whyLeftAt = null
  for (const key of [SURVEY_SESSION_KEY, WHY_KEY]) tabStore.remove(key)
  for (const key of [SURVEY_DAY_KEY, SURVEY_P3_DAY_KEY]) localStore.remove(key)
  notify()
}
