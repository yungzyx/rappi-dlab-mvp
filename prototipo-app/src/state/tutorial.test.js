import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  GUIDE_KEY,
  beginSteps,
  completeStep,
  endGuide,
  nextStep,
  observeGuideEvent,
  pendingStep,
  reloadGuideForTests,
  skipStep,
  startGuide,
  startGuideFromUrl,
} from './tutorial'

// El estado vive en el módulo; para leerlo se mira lo guardado en la pestaña.
const saved = () => JSON.parse(sessionStorage.getItem(GUIDE_KEY))

afterEach(() => {
  endGuide()
  sessionStorage.clear()
})

function at(pathname, hash = '', search = '') {
  return {
    location: { pathname, hash, search },
    history: { replaceState: vi.fn() },
  }
}

describe('entrar por /tutorial', () => {
  test('la ruta empieza la guía y deja la dirección en la Home (una recarga no la repite)', () => {
    const { location, history } = at('/tutorial')
    expect(startGuideFromUrl(location, history)).toBe(true)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/#/home')
    expect(saved()).toMatchObject({ phase: 'intro', done: [], skipped: [] })
  })

  test('deja la app en el prototipo final: un "Modo demo" en "Rappi hoy" escondería la guía', () => {
    localStorage.setItem('rappi-proto-demo-mode', 'actual')
    const { location, history } = at('/tutorial')
    expect(startGuideFromUrl(location, history)).toBe(true)
    expect(localStorage.getItem('rappi-proto-demo-mode')).toBe('final')
    localStorage.clear()
  })

  test('otra dirección no cambia el modo', () => {
    localStorage.setItem('rappi-proto-demo-mode', 'actual')
    const { location, history } = at('/', '#/home')
    expect(startGuideFromUrl(location, history)).toBe(false)
    expect(localStorage.getItem('rappi-proto-demo-mode')).toBe('actual')
    localStorage.clear()
  })

  test('con barra final y con parámetros, también', () => {
    const { location, history } = at('/tutorial/', '', '?utm=qr')
    expect(startGuideFromUrl(location, history)).toBe(true)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/?utm=qr#/home')
  })

  test('la demo sin conexión (un archivo) la abre con #/tutorial y conserva su ruta', () => {
    const { location, history } = at('/Users/demo/Prototipo MVP.html', '#/tutorial')
    expect(startGuideFromUrl(location, history)).toBe(true)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/Users/demo/Prototipo MVP.html#/home')
  })

  test('otra dirección no la empieza ni toca el historial', () => {
    for (const [path, hash] of [
      ['/', '#/home'],
      ['/panel/', ''],
      ['/tutoriales', ''],
    ]) {
      const { location, history } = at(path, hash)
      expect(startGuideFromUrl(location, history)).toBe(false)
      expect(history.replaceState).not.toHaveBeenCalled()
    }
    expect(saved()).toBeNull()
  })
})

describe('los pasos', () => {
  test('en la bienvenida nada cuenta como paso; en los pasos, una búsqueda terminada cumple el primero', () => {
    startGuide()
    observeGuideEvent({ type: 'search' })
    expect(saved().done).toEqual([])

    beginSteps()
    observeGuideEvent({ type: 'cart_add' })
    expect(saved().done).toEqual([])
    observeGuideEvent({ type: 'search' })
    expect(saved()).toMatchObject({ phase: 'steps', done: ['search'], celebrate: 'search', open: true })
  })

  test('se cumplen en cualquier orden; el que toca es el primero que falta', () => {
    startGuide()
    beginSteps()
    completeStep('order')
    expect(pendingStep(saved())).toBe('search')
    nextStep()
    completeStep('order') // dos veces no lo celebra de nuevo
    expect(saved().celebrate).toBeNull()
  })

  test('saltar deja el paso marcado como saltado; sin pasos que falten, llega al final', () => {
    startGuide()
    beginSteps()
    skipStep()
    expect(saved()).toMatchObject({ skipped: ['search'], phase: 'steps' })
    completeStep('plan')
    nextStep()
    skipStep()
    expect(saved()).toMatchObject({ phase: 'done', done: ['plan'], skipped: ['search', 'order'] })
  })

  test('una recarga sigue en el mismo paso; lo guardado que no se entiende no empieza nada', () => {
    startGuide()
    beginSteps()
    completeStep('search')
    reloadGuideForTests()
    expect(pendingStep(saved())).toBe('plan')

    sessionStorage.setItem(GUIDE_KEY, JSON.stringify({ phase: 'otra', done: ['x'] }))
    reloadGuideForTests()
    completeStep('plan')
    expect(saved()).toEqual({ phase: 'otra', done: ['x'] }) // no estaba corriendo: no se tocó
  })
})
