import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import App from '../App.jsx'
import { renderWithData, resetApi, serveFixtures } from '../test/fixtureApi.js'
import { STEPS } from './steps.js'

const KEY = 'panel-empresa:guia'
const guide = () => screen.queryByRole('dialog', { name: 'Guía del panel' })
const title = () => within(guide()).getByRole('heading').textContent
const click = (name) => act(async () => fireEvent.click(within(guide()).getByRole('button', { name })))
const tap = (element) => act(async () => fireEvent.click(element))
const wait = (ms) => act(async () => vi.advanceTimersByTime(ms))
/** "Atrás" (-1) o "adelante" (1) del navegador: espera el popstate. */
const travel = (delta) =>
  act(async () => {
    const popped = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
    window.history.go(delta)
    await popped
  })
const highlighted = (id) => document.getElementById(id).closest('section').classList.contains('tutorial-highlight')

// jsdom no tiene diseño: cada título está donde el test lo pone (`place`, como si la persona se hubiera desplazado hasta
// ahí); sin lugar, no se ve. La tira de las vistas ocupa los primeros 44 px y la tarjeta, desde los 500.
const positions = new Map()
const place = (id, top) => (top === null ? positions.delete(id) : positions.set(id, top))
const box = (top, height, left = 0, right = 390) => ({ top, bottom: top + height, height, left, right, width: right })

function mockLayout() {
  positions.clear()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    if (this.classList.contains('sidenav')) return box(0, 44)
    if (this.classList.contains('tutorial')) return box(500, 250, 12, 378)
    return positions.has(this.id) ? box(positions.get(this.id), 28, 16, 374) : box(0, 0)
  })
  // El panel solo se mueve con el atajo: el resto del tiempo, nadie lo desplaza.
  const scrolls = vi.fn()
  Element.prototype.scrollIntoView = scrolls
  onTestFinished(() => delete Element.prototype.scrollIntoView)
  return scrolls
}

/**
 * La ventana mide `width` px de ancho: calzan las media queries de ancho que le corresponden (jsdom no tiene
 * matchMedia). Por defecto, un celular de 390 px.
 */
function viewportWidth(width) {
  vi.stubGlobal('matchMedia', (query) => {
    const min = /min-width: (\d+)px/.exec(query)
    const max = /max-width: (\d+)px/.exec(query)
    const matches = Boolean(min || max) && (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]))
    return { matches, addEventListener() {}, removeEventListener() {} }
  })
}

/** Solo los temporizadores son de mentira: los datos y los cuadros de animación siguen de verdad. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })

/**
 * La persona llega al título `id` (y se queda): la guía lo confirma y, cuando la persona leyó y toca "Siguiente", pasa
 * al paso siguiente. Antes, la guía mira una vez: al empezar el paso, el título no estaba a la vista.
 */
async function arrive(id, top = 120) {
  await wait(150)
  place(id, top)
  await wait(450)
  expect(guide().querySelector('.tutorial-title--ok'), id).toBeTruthy()
  await click('Siguiente')
}

describe('la guía del panel', () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, '', '/')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    viewportWidth(390)
    serveFixtures()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    resetApi()
    sessionStorage.clear()
  })

  test('without /tutorial and nothing saved, the panel opens without the guide', async () => {
    await renderWithData(<App />)
    expect(guide()).toBeNull()
    expect(screen.getByRole('button', { name: 'Ver la guía del panel' }).textContent).toBe('Guía')
  })

  test('/tutorial starts it from the first step and leaves the address of the panel (a reload does not restart it)', async () => {
    window.history.replaceState(null, '', '/tutorial?fuente=simulados')
    await renderWithData(<App />)

    const card = guide()
    expect(within(card).getByRole('heading', { name: 'Lo que ve Rappi del MVP' })).toBeTruthy()
    expect(within(card).getByText(`Paso 1 de ${STEPS.length}`)).toBeTruthy()
    expect(within(card).getByText('Ahora ves "Simulados": cifras de ejemplo, no evidencia.')).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Atrás' })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Saltar' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'Explorar solo' })).toBeTruthy()
    expect(document.activeElement).toBe(within(card).getByRole('button', { name: 'Empezar' }))
    expect(document.querySelector('.app-source .segmented').classList).toContain('tutorial-highlight')
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toContain('fuente=simulados')
    expect(sessionStorage.getItem(KEY)).toBe('0')
  })

  test('each step says what to tap; the person navigates and the guide moves on when they get there', async () => {
    vi.stubEnv('BASE_URL', '/panel/') // como en producción: el panel bajo /panel/ y la app en la raíz
    onTestFinished(() => vi.unstubAllEnvs())
    const scrolls = mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)

    await click('Empezar')
    expect(title()).toBe('Baja hasta "Cómo va".')
    expect(within(guide()).getByText('Con "Simulados", estas cifras son de ejemplo: no son evidencia.')).toBeTruthy()
    expect(sessionStorage.getItem(KEY)).toBe('1')
    expect(document.activeElement).toBe(guide()) // la tarjeta, no "Llévame": el atajo no es lo principal
    expect(document.getElementById('como-va').textContent).toBe(STEPS[1].heading)

    // Al llegar: la sección marcada y "¡Bien!", con lo que muestra la sección a la vista hasta que la persona toca
    // "Siguiente" (sin "Saltar", que sobra).
    await wait(150)
    place('como-va', 120)
    await wait(450)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
    expect(highlighted('como-va')).toBe(true)
    expect(within(guide()).queryByRole('button', { name: 'Saltar' })).toBeNull()
    await wait(10000)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
    expect(within(guide()).getByText(STEPS[1].text[0])).toBeTruthy()
    expect(within(guide()).getByText(`Paso 2 de ${STEPS.length}`)).toBeTruthy()
    await click('Siguiente')
    expect(title()).toBe('Baja hasta "Qué decidir".')
    expect(within(guide()).getByText(`Paso 3 de ${STEPS.length}`)).toBeTruthy()

    await arrive('que-decidir')
    expect(title()).toBe('Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".')
    expect(within(guide()).getByText(/Esta tabla es de Rappi/)).toBeTruthy()

    // La persona toca la vista: la instrucción sigue desde donde está.
    await tap(screen.getByRole('tab', { name: 'Retención y venta cruzada' }))
    expect(window.location.search).toBe('?vista=clientes&fuente=simulados')
    expect(title()).toBe('Baja hasta "Dónde está la venta cruzada".')
    await arrive('venta-cruzada', 60)

    expect(title()).toBe('Toca "Mochi" arriba y baja hasta "Lo que ofrece Mochi".')
    await tap(screen.getByRole('tab', { name: 'Mochi y búsquedas' }))
    await arrive('ofertas')

    // Ya en la vista, igual nombra la vista: sus subpestañas pueden haber quedado muy arriba.
    expect(title()).toBe('Toca "Mochi" arriba, luego "Búsquedas", y baja hasta "Qué buscan y no encuentran".')
    await tap(screen.getByRole('button', { name: 'Búsquedas' }))
    expect(window.location.search).toBe('?vista=mochi&fuente=simulados&seccion=busquedas')
    await arrive('busquedas')

    expect(title()).toBe('Toca "Experimentos" arriba y baja hasta "Las tres hipótesis".')
    await tap(screen.getByRole('tab', { name: 'Experimentos' }))
    await arrive('hipotesis')

    // El último: la persona cambia la fuente; entonces, "Terminar" y "Probar la app".
    expect(title()).toBe('Sube hasta arriba y, en "Usuarios y eventos", toca "Prototipo".')
    expect(within(guide()).getByText(`Paso ${STEPS.length} de ${STEPS.length}`)).toBeTruthy()
    expect(within(guide()).queryByRole('button', { name: 'Saltar' })).toBeNull()
    expect(within(guide()).queryByRole('link', { name: 'Probar la app' })).toBeNull()
    expect(document.querySelector('.app-source .segmented').classList).toContain('tutorial-highlight')
    await tap(screen.getByRole('radio', { name: 'Prototipo' }))
    expect(window.location.search).toBe('?vista=experimentos&fuente=prototipo')
    expect(title()).toBe('Ahora ves "Prototipo"')
    expect(within(guide()).queryByText(/"Simulados"/)).toBeNull()
    expect(within(guide()).getByRole('link', { name: 'Probar la app' }).getAttribute('href')).toBe('/tutorial')
    expect(within(guide()).queryByRole('button', { name: 'Salir' })).toBeNull()

    // La guía nunca desplazó el panel: lo hizo la persona.
    expect(scrolls).not.toHaveBeenCalled()

    await click('Terminar')
    expect(guide()).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ver la guía del panel' }))
  })

  test('a section already in view when the step starts does not skip it: it waits a few seconds', async () => {
    mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)
    place('como-va', 200)

    await click('Empezar')
    await wait(1500)
    expect(title()).toBe('Baja hasta "Cómo va".')
    await wait(1650)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
  })

  test('a section already in view counts once the person scrolls and leaves it in view', async () => {
    mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)
    place('como-va', 400)
    await click('Empezar')
    await wait(300)

    const scrollY = Object.getOwnPropertyDescriptor(window, 'scrollY')
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true })
    onTestFinished(() => (scrollY ? Object.defineProperty(window, 'scrollY', scrollY) : delete window.scrollY))
    place('como-va', 280)
    await wait(450)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
  })

  test('if the person goes past the heading, the instruction says to go back up', async () => {
    mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)
    await click('Empezar')

    place('como-va', -300)
    await wait(150)
    expect(title()).toBe('Sube hasta "Cómo va".')
    place('como-va', 520) // bajo la tarjeta: otra vez más abajo
    await wait(150)
    expect(title()).toBe('Baja hasta "Cómo va".')
  })

  test('only a heading seen whole, below the strip of views and above the card, counts; passing by does not', async () => {
    mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)
    await click('Empezar')

    place('como-va', 520) // bajo la tarjeta
    await wait(1000)
    place('como-va', 20) // bajo la tira de las vistas
    await wait(1000)
    place('como-va', 300) // a la vista, pero solo un instante
    await wait(150)
    place('como-va', null)
    await wait(1000)
    expect(title()).toBe('Baja hasta "Cómo va".')

    place('como-va', 300)
    await wait(450)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
  })

  test('"Atrás" goes back to the previous instruction; its section, still in view, counts only once it comes back', async () => {
    mockLayout()
    window.history.replaceState(null, '', '/tutorial')
    fakeTimers()
    await renderWithData(<App />)
    await click('Empezar')
    await arrive('como-va')
    expect(title()).toBe('Baja hasta "Qué decidir".')

    await click('Atrás')
    expect(title()).toBe('Baja hasta "Cómo va".')
    await wait(5000)
    expect(title()).toBe('Baja hasta "Cómo va".')

    place('como-va', null)
    await wait(300)
    place('como-va', 120)
    await wait(450)
    expect(title()).toBe('¡Bien! Llegaste a "Cómo va".')
  })

  test('the back and forward of the browser change the view, not the step: no false arrival, and a reload resumes', async () => {
    mockLayout()
    window.history.pushState(null, '', '/tutorial') // sin entradas hacia adelante de otro test
    const start = window.history.length
    fakeTimers()
    const { unmount } = await renderWithData(<App />)
    expect(window.history.length).toBe(start) // la entrada de /tutorial no se duplica: se reescribe
    expect(window.location.pathname).toBe('/')
    await click('Empezar')
    await arrive('como-va')
    await arrive('que-decidir')
    expect(title()).toBe('Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".')

    await tap(screen.getByRole('tab', { name: 'Retención y venta cruzada' }))
    expect(title()).toBe('Baja hasta "Dónde está la venta cruzada".')
    expect(window.history.length).toBe(start + 1)

    // "Atrás" vuelve al Resumen y la instrucción con él; el título del paso no está en la página: no cuenta.
    await travel(-1)
    expect(screen.getByRole('tabpanel').id).toBe('panel-resumen')
    expect(title()).toBe('Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".')
    place('venta-cruzada', 120)
    await wait(1000)
    expect(title()).toBe('Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".')
    expect(sessionStorage.getItem(KEY)).toBe('3')

    // "Adelante" vuelve a Clientes: ahí la sección sí está y la guía sigue.
    await travel(1)
    expect(screen.getByRole('tabpanel').id).toBe('panel-clientes')
    await wait(450)
    expect(title()).toBe('¡Bien! Llegaste a "Dónde está la venta cruzada".')
    await click('Siguiente')
    expect(title()).toBe('Toca "Mochi" arriba y baja hasta "Lo que ofrece Mochi".')

    // Otra vez "atrás", y una recarga: el mismo paso, en la vista de esa entrada.
    await travel(-1)
    expect(window.location.search).toBe('?vista=resumen&fuente=simulados')
    unmount()
    place('venta-cruzada', null)
    await renderWithData(<App />)
    expect(screen.getByRole('tabpanel').id).toBe('panel-resumen')
    expect(within(guide()).getByText(`Paso 5 de ${STEPS.length}`)).toBeTruthy()
    expect(title()).toBe('Toca "Mochi" arriba y baja hasta "Lo que ofrece Mochi".')
    await tap(screen.getByRole('tab', { name: 'Mochi y búsquedas' }))
    await arrive('ofertas')
    expect(title()).toBe('Toca "Mochi" arriba, luego "Búsquedas", y baja hasta "Qué buscan y no encuentran".')
  })

  test('back to the first step, the focus stays in the card (its "Atrás" is gone)', async () => {
    window.history.replaceState(null, '', '/tutorial')
    await renderWithData(<App />)
    await click('Empezar')
    within(guide()).getByRole('button', { name: 'Atrás' }).focus()
    await click('Atrás')
    expect(document.activeElement).toBe(within(guide()).getByRole('button', { name: 'Empezar' }))
  })

  test('a reload mid-way resumes the saved step where the person is, and "Llévame" takes them there', async () => {
    const scrolls = mockLayout()
    sessionStorage.setItem(KEY, '3')
    window.history.replaceState(null, '', '/?vista=resumen&fuente=simulados')
    fakeTimers()
    await renderWithData(<App />)
    await wait(300)
    expect(within(guide()).getByText(`Paso 4 de ${STEPS.length}`)).toBeTruthy()
    expect(title()).toBe('Toca "Clientes" arriba y baja hasta "Dónde está la venta cruzada".')
    expect(window.location.search).toBe('?vista=resumen&fuente=simulados') // retomar no mueve el panel

    // El atajo: abre la vista, lleva a la sección y, al verla, sigue ("Aquí está" en vez de "¡Bien!").
    const shortcut = within(guide()).getByRole('button', { name: 'Llévame' })
    shortcut.focus()
    await click('Llévame')
    expect(window.location.search).toBe('?vista=clientes&fuente=simulados')
    expect(scrolls.mock.contexts.map((element) => element.id)).toContain('venta-cruzada')
    place('venta-cruzada', 56)
    await wait(450)
    expect(title()).toBe('Aquí está "Dónde está la venta cruzada".')
    await click('Siguiente') // un segundo toque justo al llegar (el mismo botón): no se salta la explicación
    expect(title()).toBe('Aquí está "Dónde está la venta cruzada".')
    await wait(600)
    await click('Siguiente')
    expect(title()).toBe('Toca "Mochi" arriba y baja hasta "Lo que ofrece Mochi".')
    expect(document.activeElement).toBe(shortcut) // el foco sigue en el mismo botón
  })

  test('"Saltar" moves on without moving the panel; on the last step the shortcut switches the source', async () => {
    const scrolls = mockLayout()
    sessionStorage.setItem(KEY, '6')
    window.history.replaceState(null, '', '/?vista=resumen&fuente=simulados')
    fakeTimers()
    await renderWithData(<App />)
    expect(title()).toBe('Toca "Experimentos" arriba y baja hasta "Las tres hipótesis".')

    await click('Saltar')
    expect(title()).toBe('Sube hasta arriba y, en "Usuarios y eventos", toca "Prototipo".')
    expect(window.location.search).toBe('?vista=resumen&fuente=simulados')
    expect(scrolls).not.toHaveBeenCalled()

    within(guide()).getByRole('button', { name: 'Hazlo por mí' }).focus()
    await click('Hazlo por mí')
    expect(screen.getByRole('radio', { name: 'Prototipo' }).checked).toBe(true)
    expect(title()).toBe('Ahora ves "Prototipo"')
    expect(document.activeElement).toBe(within(guide()).getByRole('button', { name: 'Terminar' }))
  })

  test('Escape closes it from anywhere, and "Salir" too; "Guía" opens it again where the person left', async () => {
    window.history.replaceState(null, '', '/tutorial')
    await renderWithData(<App />)
    await click('Empezar')

    // Con una ayuda abierta, Escape cierra solo la ayuda.
    const help = document.getElementById('que-cambio').closest('.section-head').querySelector('details.help')
    help.open = true
    await act(async () => fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(help.open).toBe(false)
    expect(guide()).toBeTruthy()

    await act(async () => fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(guide()).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(document.documentElement.classList).not.toContain('tutorial-open')
    const open = screen.getByRole('button', { name: 'Ver la guía del panel' })
    expect(document.activeElement).toBe(open)

    await act(async () => fireEvent.click(open))
    expect(title()).toBe('Baja hasta "Cómo va".')
    expect(document.documentElement.classList).toContain('tutorial-open')
    await click('Salir')
    expect(guide()).toBeNull()
  })

  test('"Guía" after "Salir" resumes the step where the person left; once finished, it starts again', async () => {
    window.history.replaceState(null, '', '/tutorial')
    await renderWithData(<App />)
    const open = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ver la guía del panel' })))
    await click('Empezar')
    await click('Saltar')
    await click('Saltar')
    expect(within(guide()).getByText(`Paso 4 de ${STEPS.length}`)).toBeTruthy()

    await click('Salir')
    expect(guide()).toBeNull()
    await open()
    expect(within(guide()).getByText(`Paso 4 de ${STEPS.length}`)).toBeTruthy()

    // "Guía" con la guía abierta la empieza de nuevo.
    await open()
    expect(within(guide()).getByRole('heading', { name: 'Lo que ve Rappi del MVP' })).toBeTruthy()

    // Terminada, empieza de nuevo.
    await click('Empezar')
    for (let step = 2; step < STEPS.length; step += 1) await click('Saltar')
    await click('Hazlo por mí')
    await click('Terminar')
    await open()
    expect(within(guide()).getByRole('heading', { name: 'Lo que ve Rappi del MVP' })).toBeTruthy()
  })

  test('in landscape (640 to 1199 px) it names the views by their long name, as the strip shows them', async () => {
    viewportWidth(852)
    sessionStorage.setItem(KEY, '3')
    window.history.replaceState(null, '', '/?vista=resumen&fuente=simulados')
    await renderWithData(<App />)
    expect(title()).toBe('Toca "Retención y venta cruzada" arriba y baja hasta "Dónde está la venta cruzada".')
  })

  test('"Explorar solo" closes it on the first step without moving the panel', async () => {
    window.history.replaceState(null, '', '/tutorial?vista=mochi')
    await renderWithData(<App />)
    await click('Explorar solo')
    expect(guide()).toBeNull()
    expect(window.location.search).toBe('?vista=mochi&fuente=simulados')
  })
})
