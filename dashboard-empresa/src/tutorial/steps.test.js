import { afterEach, describe, expect, test } from 'vitest'
import { tabOf, VIEWS } from '../App.jsx'
import { visitTheme } from '../lib/useTheme.js'
import { appTutorialHref, isTutorialPath, stepNote, STEPS, withoutTutorial } from './steps.js'
import TEMA_JS from '../../public/tema.js?raw'

describe('STEPS', () => {
  test('every step but the first points to a section heading of a view (the one ?seccion= reaches)', () => {
    const [first, ...rest] = STEPS
    expect(first.section).toBeUndefined()
    expect(first.highlight).toBeTruthy()
    for (const step of rest) {
      const view = VIEWS.find((item) => item.id === step.view)
      expect(view, step.id).toBeTruthy()
      const tab = view.tabs.find((item) => item.id === tabOf(step.view, step.section))
      expect(tab.sections, step.id).toContain(step.section)
    }
    expect(STEPS.map((step) => step.id)).toEqual([...new Set(STEPS.map((step) => step.id))])
  })

  test('only the last step changes the source, to the prototype', () => {
    expect(STEPS.filter((step) => step.source)).toEqual([STEPS.at(-1)])
    expect(STEPS.at(-1).source).toBe('prototype')
  })

  test('with "Simulados" every step says the figures are examples or not from this source; new text uses straight quotes', () => {
    for (const step of STEPS) {
      expect(stepNote(step, 'synthetic'), step.id).toMatch(/"Simulados"/)
      const text = [step.title, ...step.text, stepNote(step, 'synthetic'), stepNote(step, 'prototype') ?? ''].join(' ')
      expect(text, step.id).not.toMatch(/[«»“”]/)
    }
    expect(stepNote(STEPS[1], 'prototype')).toMatch(/no es evidencia/i)
    expect(
      stepNote(
        STEPS.find((step) => step.id === 'venta-cruzada'),
        'prototype',
      ),
    ).toMatch(/tabla es de Rappi/)
  })
})

describe('the guide address', () => {
  test('/tutorial, with or without the final slash and under the panel base, starts the guide', () => {
    expect(isTutorialPath('/tutorial')).toBe(true)
    expect(isTutorialPath('/panel/tutorial')).toBe(true)
    expect(isTutorialPath('/panel/tutorial/')).toBe(true)
    expect(isTutorialPath('/panel/')).toBe(false)
    expect(isTutorialPath('/panel/tutoriales')).toBe(false)
    expect(isTutorialPath('/C:/Panel de negocio (demo).html')).toBe(false)
  })

  test('without "tutorial" it is the panel root, with the query and the hash', () => {
    expect(withoutTutorial({ pathname: '/panel/tutorial', search: '?fuente=prototipo', hash: '' })).toBe(
      '/panel/?fuente=prototipo',
    )
    expect(withoutTutorial({ pathname: '/panel/tutorial/', search: '', hash: '#x' })).toBe('/panel/#x')
    expect(withoutTutorial({ pathname: '/tutorial', search: '', hash: '' })).toBe('/')
  })

  test('"Probar la app" goes to /tutorial on the same site, and is not offered when opened as a file', () => {
    expect(appTutorialHref({ protocol: 'https:' }, '/panel/')).toBe('/tutorial')
    expect(appTutorialHref({ protocol: 'http:' }, '/panel/')).toBe('/tutorial')
    expect(appTutorialHref({ protocol: 'file:' }, './')).toBeNull()
    // Con el panel en la raíz (desarrollo), /tutorial sería la guía del panel
    expect(appTutorialHref({ protocol: 'http:' }, '/')).toBeNull()
  })
})

// public/tema.js corre antes de pintar (un script clásico): se prueba corriéndolo tal cual.
const runTemaJs = () => new Function(TEMA_JS)()

describe('theme on the guide address', () => {
  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    delete document.documentElement.dataset.theme
    window.history.replaceState(null, '', '/')
  })

  test('/tutorial without a chosen theme opens light, only for this visit (not saved as a choice)', () => {
    window.history.replaceState(null, '', '/panel/tutorial')
    runTemaJs()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('panel-empresa:tema')).toBeNull()
    // Tras sacar "tutorial" de la dirección y recargar, sigue claro en esta pestaña; useTheme lo lee igual.
    delete document.documentElement.dataset.theme
    window.history.replaceState(null, '', '/panel/')
    runTemaJs()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(visitTheme()).toBe('light')
  })

  test('a chosen theme or ?tema= wins over the guide default', () => {
    localStorage.setItem('panel-empresa:tema', 'dark')
    window.history.replaceState(null, '', '/panel/tutorial')
    runTemaJs()
    expect(document.documentElement.dataset.theme).toBe('dark')

    localStorage.clear()
    delete document.documentElement.dataset.theme
    window.history.replaceState(null, '', '/panel/tutorial?tema=oscuro')
    runTemaJs()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  test('elsewhere, without a visit theme, it follows the system', () => {
    window.history.replaceState(null, '', '/panel/')
    runTemaJs()
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(visitTheme()).toBeNull()
  })
})
