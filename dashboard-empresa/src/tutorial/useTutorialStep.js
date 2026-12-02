import { useEffect, useState } from 'react'
import { isTutorialPath, STEPS, withoutTutorial } from './steps.js'

// Por pestaña: el paso abierto de la guía (una recarga a mitad del recorrido vuelve al mismo paso) y, cerrada sin
// terminar, el paso donde quedó (el botón "Guía" la retoma ahí).
const STORAGE_KEY = 'panel-empresa:guia'
const PAUSED_KEY = 'panel-empresa:guia-pausada'

function readStep(key) {
  try {
    const step = Number.parseInt(sessionStorage.getItem(key), 10)
    return step >= 0 && step < STEPS.length ? step : null
  } catch {
    return null // sin almacenamiento, la guía solo dura mientras la página siga abierta
  }
}

function saveStep(key, step) {
  try {
    if (step === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, String(step))
  } catch {
    // sin almacenamiento
  }
}

/**
 * El paso de la guía (0…N-1) o null si está cerrada. En /tutorial empieza en el primero y saca "tutorial" de la
 * dirección (queda la del panel, con su consulta), así una recarga no la vuelve a empezar: retoma el paso guardado.
 * Devuelve [paso, cambiarPaso, { open, close }]: `close({ finished })` la cierra y, si no la terminó, recuerda el paso;
 * `open()` la abre en ese paso o, si la terminó (o ya está abierta), desde el primero.
 */
export function useTutorialStep() {
  const [step, setStep] = useState(() => (isTutorialPath(window.location.pathname) ? 0 : readStep(STORAGE_KEY)))

  useEffect(() => {
    if (isTutorialPath(window.location.pathname)) {
      window.history.replaceState(window.history.state, '', withoutTutorial(window.location))
    }
  }, [])

  useEffect(() => saveStep(STORAGE_KEY, step), [step])

  const close = ({ finished = false } = {}) => {
    saveStep(PAUSED_KEY, finished ? null : step)
    setStep(null)
  }

  const open = () => {
    setStep(step === null ? (readStep(PAUSED_KEY) ?? 0) : 0)
    saveStep(PAUSED_KEY, null)
  }

  return [step, setStep, { open, close }]
}
