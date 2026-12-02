import { afterEach, describe, expect, test } from 'vitest'
import { tabOf, VIEWS } from '../App.jsx'
import { visitTheme } from '../lib/useTheme.js'
import { appTutorialHref, instruction, isTutorialPath, stepNote, STEPS, withoutTutorial } from './steps.js'
import TEMA_JS from '../../public/tema.js?raw'

describe('STEPS', () => {
  test('every step between the first and the last points to a section heading of a view (the one ?seccion= reaches)', () => {
    const [first, ...rest] = STEPS
    const last = rest.pop()
    expect(first.section).toBeUndefined()
    expect(first.highlight).toBeTruthy()
    expect(last.section).toBeUndefined()
    expect(last.done.title).toBeTruthy()
    for (const step of rest) {
      const view = VIEWS.find((item) => item.id === step.view)
      expect(view, step.id).toBeTruthy()
      const tab = view.tabs.find((item) => item.id === tabOf(step.view, step.section))
      expect(tab.sections, step.id).toContain(step.section)
      expect(step.heading, step.id).toBeTruthy()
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
      const text = [
        step.title ?? '',
        ...step.text,
        ...(step.done ? [step.done.title, ...step.done.text] : []),
        stepNote(step, 'synthetic'),
        stepNote(step, 'prototype') ?? '',
        ...[true, false].map((wide) => instruction(step, { view: 'resumen', tab: 'resumen', wide }, VIEWS) ?? ''),
      ].join(' ')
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

describe('instruction', () => {
  const step = (id) => STEPS.find((item) => item.id === id)
  const narrow = (view, tab) => ({ view, tab, wide: false })
  const wide = (view, tab) => ({ view, tab, wide: true })

  test('from another view it names the tab the person sees: short at the top, long in the sidebar', () => {
    expect(instruction(step('venta-cruzada'), narrow('resumen', 'resumen'), VIEWS)).toBe(
      'Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".',
    )
    expect(instruction(step('venta-cruzada'), wide('resumen', 'resumen'), VIEWS)).toBe(
      'Toca "Retención y venta cruzada" a la izquierda y baja hasta "Dónde está la venta cruzada".',
    )
  })

  test('a section in another subtab adds that subtab; once in the view, only the subtab; once there, only how far', () => {
    expect(instruction(step('busquedas'), narrow('resumen', 'resumen'), VIEWS)).toBe(
      'Toca "Mochi" arriba, luego "Búsquedas", y baja hasta "Qué buscan y no encuentran".',
    )
    expect(instruction(step('busquedas'), narrow('mochi', 'ofertas'), VIEWS)).toBe(
      'Toca "Búsquedas" y baja hasta "Qué buscan y no encuentran".',
    )
    expect(instruction(step('busquedas'), wide('mochi', 'busquedas'), VIEWS)).toBe(
      'Baja hasta "Qué buscan y no encuentran".',
    )
    expect(instruction(step('busquedas'), { ...narrow('mochi', 'busquedas'), above: true }, VIEWS)).toBe(
      'Sube hasta "Qué buscan y no encuentran".',
    )
  })

  test('the last one asks to switch the source; the first one has no instruction', () => {
    expect(instruction(STEPS.at(-1), narrow('clientes', 'pro'), VIEWS)).toBe(
      'Sube hasta arriba y, en "Usuarios y eventos", toca "Prototipo".',
    )
    expect(instruction(STEPS.at(-1), wide('clientes', 'pro'), VIEWS)).toBe(
      'A la izquierda, en "Usuarios y eventos", toca "Prototipo".',
    )
    expect(instruction(STEPS[0], narrow('resumen', 'resumen'), VIEWS)).toBeNull()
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
