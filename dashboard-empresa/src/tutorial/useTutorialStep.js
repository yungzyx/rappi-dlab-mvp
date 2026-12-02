import { useEffect, useState } from 'react'
import { isTutorialPath, STEPS, withoutTutorial } from './steps.js'

// El paso abierto de la guía, por pestaña: una recarga a mitad del recorrido vuelve al mismo paso.
const STORAGE_KEY = 'panel-empresa:guia'

function readStep() {
  try {
    const step = Number.parseInt(sessionStorage.getItem(STORAGE_KEY), 10)
    return step >= 0 && step < STEPS.length ? step : null
  } catch {
    return null // sin almacenamiento, la guía solo dura mientras la página siga abierta
  }
}

function saveStep(step) {
  try {
    if (step === null) sessionStorage.removeItem(STORAGE_KEY)
    else sessionStorage.setItem(STORAGE_KEY, String(step))
  } catch {
    // sin almacenamiento
  }
}

/**
 * El paso de la guía (0…N-1) o null si está cerrada. En /tutorial empieza en el primero y saca "tutorial" de la
 * dirección (queda la del panel, con su consulta), así una recarga no la vuelve a empezar: retoma el paso guardado.
 */
export function useTutorialStep() {
  const [step, setStep] = useState(() => (isTutorialPath(window.location.pathname) ? 0 : readStep()))

  useEffect(() => {
    if (isTutorialPath(window.location.pathname)) {
      window.history.replaceState(window.history.state, '', withoutTutorial(window.location))
    }
  }, [])

  useEffect(() => saveStep(step), [step])

  return [step, setStep]
}
