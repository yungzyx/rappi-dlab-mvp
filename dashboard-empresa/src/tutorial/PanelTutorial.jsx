import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { appTutorialHref, stepNote, STEPS } from './steps.js'
import './tutorial.css'

const HIGHLIGHT_MS = 2400

/**
 * La tarjeta de la guía (abierta: `step` es el paso). No es modal: la página sigue a la mano detrás. Cada paso lo lleva
 * App (`onStep(paso)`: cambia de vista y llega a la sección sin quitarle el foco a la tarjeta); aquí se marca un momento
 * la sección y se maneja el foco. `onClose` la cierra (Salir, Explorar solo, Terminar o Escape).
 */
export function PanelTutorial({ step, source, onStep, onClose }) {
  const card = useRef(null)
  const advance = useRef(null)
  const stop = STEPS[step]
  const first = step === 0
  const last = step === STEPS.length - 1
  const note = stepNote(stop, source)
  const appHref = last ? appTutorialHref(window.location) : null

  // Una vez montada (en /tutorial o al retomarla tras recargar), lleva a la vista y la sección del paso abierto. En el
  // cuadro siguiente, después de los efectos de App al montar: si no, el primero se llevaría la sección y el siguiente
  // dejaría de esperar a que cargue lo de arriba (la sección quedaría más abajo). Repetirlo al abrir con "Guía" no
  // cambia nada.
  const arrived = useRef(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (arrived.current) return undefined
    const frame = requestAnimationFrame(() => {
      arrived.current = true
      onStep(step)
      setReady(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [step, onStep])

  // Abierta, la página deja lugar abajo: cualquier sección llega arriba sin quedar bajo la tarjeta (tutorial.css). Y al
  // recargar a mitad del recorrido, el navegador no devuelve la página a donde estaba: la lleva la guía, a su paso.
  useEffect(() => {
    document.documentElement.classList.add('tutorial-open')
    window.history.scrollRestoration = 'manual'
    return () => {
      document.documentElement.classList.remove('tutorial-open')
      window.history.scrollRestoration = 'auto'
    }
  }, [])

  // El foco va al botón que avanza al abrir y cuando el paso se lleva el botón que lo tenía ("Atrás", en el primero).
  // Al avanzar sigue en el mismo botón: no se pierde ni salta al título de la sección.
  useEffect(() => {
    if (!card.current.contains(document.activeElement)) advance.current.focus({ preventScroll: true })
  }, [step])

  // Escape cierra la guía desde cualquier parte de la página; con una ayuda abierta, cierra solo la ayuda (se mira en
  // la captura, antes de que la ayuda se cierre con el mismo Escape).
  useEffect(() => {
    const close = (event) => {
      if (event.key === 'Escape' && !document.querySelector('details.help[open]')) onClose()
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [onClose])

  // Marca un momento la sección del paso (o, en el primero, el selector de la fuente). Otra vez cuando la guía llega a su
  // vista (`ready`): al retomarla tras recargar en otra vista, la sección todavía no estaba.
  useEffect(() => {
    const { section, highlight } = STEPS[step]
    const target = section ? document.getElementById(section)?.closest('section') : document.querySelector(highlight)
    if (!target) return undefined
    target.classList.add('tutorial-highlight')
    const timer = setTimeout(() => target.classList.remove('tutorial-highlight'), HIGHLIGHT_MS)
    return () => {
      clearTimeout(timer)
      target.classList.remove('tutorial-highlight')
    }
  }, [step, ready])

  return (
    <div
      className="tutorial"
      role="dialog"
      aria-modal="false"
      aria-labelledby="tutorial-title"
      aria-describedby="tutorial-text"
      ref={card}
    >
      {/* Si el texto no cabe, se desplaza él: la nota de los simulados y los botones quedan siempre a la vista. */}
      <div className="tutorial-content" aria-live="polite">
        <div className="tutorial-scroll">
          <div className="tutorial-head">
            <p className="tutorial-count">
              Paso {step + 1} de {STEPS.length}
            </p>
            <ol className="tutorial-dots" aria-hidden="true">
              {STEPS.map((item, index) => (
                <li key={item.id} className={index === step ? 'is-current' : index < step ? 'is-done' : undefined} />
              ))}
            </ol>
          </div>
          <h2 id="tutorial-title">{stop.title}</h2>
          <div id="tutorial-text" className="tutorial-text">
            {stop.text.map((paragraph) => (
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
      <div className="tutorial-actions">
        {!last && (
          <button type="button" className="tutorial-exit" onClick={onClose}>
            {first ? 'Explorar solo' : 'Salir'}
          </button>
        )}
        {!first && (
          <button type="button" className="text-button" onClick={() => onStep(step - 1)}>
            Atrás
          </button>
        )}
        {/* Un solo botón que avanza: el foco no se pierde al pasar de un paso a otro ni al final. */}
        <button
          type="button"
          className="text-button text-button--go"
          ref={advance}
          onClick={() => (last ? onClose() : onStep(step + 1))}
        >
          {first ? 'Empezar' : last ? 'Terminar' : 'Siguiente'}
        </button>
      </div>
    </div>
  )
}
