import { useEffect, useEffectEvent, useRef } from 'react'

// Cada cuánto se mira, y cuántas miradas seguidas tiene que estar el título a la vista: al llegar, ~0,45 s (pasar de
// largo con el dedo no cuenta); si ya estaba a la vista cuando empezó el paso, ~3 s (que alcance a leer el paso antes),
// salvo que la persona se desplace y lo deje a la vista.
const TICK_MS = 150
const ARRIVE_TICKS = 3
const DWELL_TICKS = 20
const SCROLLED_PX = 8

/** Si la caja `box` (de getBoundingClientRect) se ve entera entre `top` y `bottom`, con 1 px de tolerancia. */
export function inView(box, { top, bottom }) {
  return box.height > 0 && box.top >= top - 1 && box.bottom <= bottom + 1
}

const overlapsX = (a, b) => a.left < b.right && b.left < a.right

/**
 * La franja de la ventana donde se ve `box`: bajo la tira fija de las vistas (en angosto; desde 1200 px va al costado) y
 * sobre la tarjeta de la guía, si están encima de esa columna.
 */
export function visibleArea(box, card) {
  const nav = document.querySelector('.sidenav')?.getBoundingClientRect()
  const sheet = card?.getBoundingClientRect()
  return {
    top: nav && overlapsX(nav, box) ? Math.max(0, nav.bottom) : 0,
    bottom: sheet && overlapsX(sheet, box) ? sheet.top : window.innerHeight,
  }
}

/**
 * Avisa (`onArrive(shortcut)`) cuando la persona llega al título `section`: está en la página (su vista y su subpestaña
 * abiertas) y se ve entero, sobre la tarjeta `card`. Una sección que ya estaba a la vista al empezar el paso no cuenta
 * enseguida: espera unos segundos o a que la persona se desplace; si se entró al paso con "Atrás" (`back.current`),
 * espera a que se vaya y vuelva. Mientras `paused`, no mira. `onSide('above' | 'below' | '')` dice dónde quedó el
 * título (arriba de la franja visible, abajo, o a la vista o fuera de la página). Devuelve `expectShortcut()`: lo que
 * viene es una llegada por el atajo ("Llévame").
 */
export function useArrival(section, { card, back, paused, onArrive, onSide }) {
  const track = useRef(null)
  const arrive = useEffectEvent((shortcut) => onArrive(shortcut))
  const side = useEffectEvent((where) => onSide(where))

  useEffect(() => {
    if (!section || paused) return undefined
    // mode: null (aún no se miró), 'armed' (llega al verse), 'dwell' (ya estaba: espera) o 'away' (espera que se vaya)
    track.current = { mode: null, ticks: 0, shortcut: false, scrollY: window.scrollY }
    const timer = setInterval(() => {
      const state = track.current
      const box = document.getElementById(section)?.getBoundingClientRect()
      const area = box && visibleArea(box, card.current)
      const visible = Boolean(box) && inView(box, area)
      side(!box || !box.height || visible ? '' : box.top < area.top ? 'above' : 'below')
      if (state.mode === null) state.mode = !visible ? 'armed' : back.current ? 'away' : 'dwell'
      if (!visible) {
        state.mode = 'armed'
        state.ticks = 0
        return
      }
      if (state.mode === 'dwell' && Math.abs(window.scrollY - state.scrollY) > SCROLLED_PX) {
        state.mode = 'armed' // la persona se movió y la dejó a la vista: llegó
        state.ticks = 0
      }
      state.ticks += 1
      const needed = { armed: ARRIVE_TICKS, dwell: DWELL_TICKS }[state.mode] ?? Infinity
      if (state.ticks >= needed) {
        clearInterval(timer)
        arrive(state.shortcut)
      }
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [section, paused, card, back])

  return () => {
    track.current = { mode: 'armed', ticks: 0, shortcut: true, scrollY: window.scrollY }
  }
}
