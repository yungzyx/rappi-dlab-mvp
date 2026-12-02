import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { SHORT_VIEW_NAMES, SIDEBAR } from '../lib/breakpoints.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { appTutorialHref, instruction, stepNote, STEPS } from './steps.js'
import { useArrival } from './useArrival.js'
import './tutorial.css'

const HIGHLIGHT_MS = 2400
// Tras llegar con el atajo, el mismo botón pasa de "Llévame" a "Siguiente": un segundo toque impaciente no se salta la
// explicación.
const SHORTCUT_GUARD_MS = 600

/**
 * La tarjeta de la guía (abierta: `step` es el paso). No es modal y no mueve el panel: dice qué tocar y la persona
 * navega; al llegar a la sección del paso (useArrival), la marca, dice "¡Bien!" y deja a la vista lo que muestra esa
 * sección hasta que la persona toca "Siguiente". El último termina cuando la persona cambia la fuente a "Prototipo".
 * `view` y `tab` (la subpestaña) son donde está la persona; `views`, las vistas del panel. `onStep(paso)` cambia de paso
 * sin mover nada; `onShow(paso)` es el atajo ("Llévame"): lleva a la sección del paso (o, en el último, cambia la
 * fuente). `onClose({ finished })` la cierra (Salir, Explorar solo, Terminar o Escape; `finished`, ya terminada).
 */
export function PanelTutorial({ step, source, view, tab, views, onStep, onShow, onClose }) {
  const card = useRef(null)
  const advance = useRef(null)
  // Si el foco estaba en la tarjeta al cambiar de paso (para devolverlo si el botón que lo tenía ya no está), y si se
  // entró al paso con "Atrás" (su sección no cuenta hasta que se vaya y vuelva).
  const keepFocus = useRef(false)
  const back = useRef(false)
  const opened = useRef(false)
  const scroller = useRef(null)
  const guarded = useRef(false)
  const wide = useMediaQuery(SIDEBAR)
  const short = useMediaQuery(SHORT_VIEW_NAMES)
  // La llegada a la sección de un paso: { step, shortcut }; mientras es la del paso abierto, la tarjeta dice "¡Bien!".
  const [arrival, setArrival] = useState(null)
  // Dónde quedó el título del paso si no se ve ("paso:above" o "paso:below"): si la persona pasó de largo, "Sube hasta".
  const [side, setSide] = useState('')
  // Si el texto de la tarjeta sigue más abajo (no cabe): se desvanece abajo, como pista de que hay más.
  const [more, setMore] = useState(false)
  const stop = STEPS[step]
  const first = step === 0
  const last = step === STEPS.length - 1
  const done = last && source === 'prototype'
  const confirmed = arrival?.step === step ? arrival : null
  const confirming = Boolean(confirmed)
  const note = stepNote(stop, source)
  const appHref = done ? appTutorialHref(window.location) : null
  const todo = instruction(stop, { view, tab, wide, short, above: side === `${step}:above` }, views)
  const close = () => onClose({ finished: done })

  const go = (next, { fromBack = false } = {}) => {
    keepFocus.current = card.current.contains(document.activeElement)
    back.current = fromBack
    setArrival(null)
    onStep(next)
  }

  const expectShortcut = useArrival(stop.section, {
    card,
    back,
    paused: confirming,
    onArrive: (shortcut) => {
      // Si el foco estaba en la tarjeta ("Saltar" desaparece al llegar), pasa a "Siguiente".
      keepFocus.current = card.current.contains(document.activeElement)
      guarded.current = shortcut
      setArrival({ step, shortcut })
    },
    onSide: (where) => setSide(`${step}:${where}`),
  })

  // Un paso nuevo empieza a leerse desde arriba. Y tras cada cambio (o al desplazar el texto, o al cambiar el alto de la
  // ventana) se mira si queda texto más abajo.
  useLayoutEffect(() => {
    scroller.current.scrollTop = 0
  }, [step, done, confirming])
  const measure = () => {
    const box = scroller.current
    setMore(box.scrollHeight - box.scrollTop - box.clientHeight > 1)
  }
  useLayoutEffect(measure)
  const onResize = useEffectEvent(measure)
  useEffect(() => {
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Abierta, la página deja lugar abajo: cualquier sección puede subir sobre la tarjeta (tutorial.css). Y al recargar a
  // mitad del recorrido, la página vuelve arriba: el paso se retoma desde su instrucción (la sección que quedó a la vista
  // no cuenta como llegada).
  useEffect(() => {
    document.documentElement.classList.add('tutorial-open')
    window.history.scrollRestoration = 'manual'
    return () => {
      document.documentElement.classList.remove('tutorial-open')
      window.history.scrollRestoration = 'auto'
    }
  }, [])

  // El foco: en el primer paso, en "Empezar"; en los otros, en la tarjeta misma (no en "Llévame": el atajo no es lo
  // principal), al abrir o si estaba en la tarjeta y el botón que lo tenía ya no está. Si la persona está en la página
  // (una pestaña, la fuente), no se lo quita.
  useEffect(() => {
    const inside = card.current.contains(document.activeElement)
    if (first) {
      if (!inside) advance.current.focus({ preventScroll: true })
    } else if (!opened.current || (keepFocus.current && !inside)) card.current.focus({ preventScroll: true })
    opened.current = true
    keepFocus.current = false
  }, [step, first])

  useEffect(() => {
    if (!confirming) return undefined
    const timer = setTimeout(() => (guarded.current = false), SHORTCUT_GUARD_MS)
    return () => clearTimeout(timer)
  }, [confirming])

  // Al llegar, "Saltar" desaparece: si tenía el foco, lo toma "Siguiente" (si no, el foco queda en la página).
  useEffect(() => {
    if (confirming && keepFocus.current && !card.current.contains(document.activeElement)) {
      advance.current.focus({ preventScroll: true })
    }
    keepFocus.current = false
  }, [confirming])

  // Escape cierra la guía desde cualquier parte de la página; con una ayuda abierta, cierra solo la ayuda (se mira en
  // la captura, antes de que la ayuda se cierre con el mismo Escape).
  const onEscape = useEffectEvent((event) => {
    if (event.key === 'Escape' && !document.querySelector('details.help[open]')) close()
  })
  useEffect(() => {
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [])

  // Marca un momento la sección a la que se llegó, o, mientras el primer y el último paso esperan, el selector de la
  // fuente.
  useEffect(() => {
    const { section, highlight } = STEPS[step]
    const target = confirming
      ? document.getElementById(section)?.closest('section')
      : highlight && !done && document.querySelector(highlight)
    if (!target) return undefined
    target.classList.add('tutorial-highlight')
    const timer = setTimeout(() => target.classList.remove('tutorial-highlight'), HIGHLIGHT_MS)
    return () => {
      clearTimeout(timer)
      target.classList.remove('tutorial-highlight')
    }
  }, [step, confirming, done])

  const title = first ? stop.title : done ? stop.done.title : todo
  const text = done ? stop.done.text : stop.text

  return (
    <div className="tutorial" role="dialog" aria-modal="false" aria-label="Guía del panel" tabIndex={-1} ref={card}>
      {/* Si el texto no cabe, se desplaza él: la nota de los simulados y los botones quedan siempre a la vista. */}
      <div className="tutorial-content" aria-live="polite">
        <div
          className={more ? 'tutorial-scroll tutorial-scroll--more' : 'tutorial-scroll'}
          ref={scroller}
          onScroll={measure}
        >
          <div className="tutorial-head">
            <p className="tutorial-count">
              Paso {step + 1} de {STEPS.length}
            </p>
            <ol className="tutorial-dots" aria-hidden="true">
              {STEPS.map((item, index) => (
                <li
                  key={item.id}
                  className={
                    index === step && !confirming && !done ? 'is-current' : index <= step ? 'is-done' : undefined
                  }
                />
              ))}
            </ol>
          </div>
          {confirmed ? (
            <h2 className="tutorial-title tutorial-title--ok">
              <Icon name="check" />
              {confirmed.shortcut ? `Aquí está "${stop.heading}".` : `¡Bien! Llegaste a "${stop.heading}".`}
            </h2>
          ) : (
            <h2 className={done ? 'tutorial-title tutorial-title--ok' : 'tutorial-title'}>
              {done && <Icon name="check" />}
              {title}
            </h2>
          )}
          <div className="tutorial-text">
            {text.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </div>
        {note && <p className="tutorial-note">{note}</p>}
      </div>
      {appHref && (
        <a className="tutorial-app" href={appHref}>
          Probar la app
          <Icon name="arrowRight" />
        </a>
      )}
      {/* Las posiciones de los botones no cambian de un paso a otro: el foco sigue donde estaba. Al llegar, el principal
          pasa a "Siguiente" y "Saltar" sobra. */}
      <div className="tutorial-actions">
        {!done && (
          <button type="button" className="tutorial-link" onClick={close}>
            {first ? 'Explorar solo' : 'Salir'}
          </button>
        )}
        {!first && !last && !confirming && (
          <button type="button" className="tutorial-link" onClick={() => go(step + 1)}>
            Saltar
          </button>
        )}
        <span className="tutorial-gap" />
        {!first && (
          <button type="button" className="text-button" onClick={() => go(step - 1, { fromBack: true })}>
            Atrás
          </button>
        )}
        <button
          type="button"
          className={first || done || confirming ? 'text-button text-button--go' : 'text-button'}
          ref={advance}
          onClick={() => {
            if (first) {
              card.current.focus({ preventScroll: true })
              go(1)
            } else if (done) close()
            else if (confirming) {
              if (!guarded.current) go(step + 1)
            } else {
              expectShortcut()
              onShow(step)
            }
          }}
        >
          {first ? 'Empezar' : done ? 'Terminar' : confirming ? 'Siguiente' : last ? 'Hazlo por mí' : 'Llévame'}
        </button>
      </div>
    </div>
  )
}
