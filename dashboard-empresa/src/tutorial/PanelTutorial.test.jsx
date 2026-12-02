import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import App from '../App.jsx'
import { renderWithData, resetApi, serveFixtures } from '../test/fixtureApi.js'
import { STEPS } from './steps.js'

const KEY = 'panel-empresa:guia'
const guide = () => screen.queryByRole('dialog', { name: /./ })
const click = (name) => act(async () => fireEvent.click(within(guide()).getByRole('button', { name })))

describe('la guía del panel', () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, '', '/')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    serveFixtures()
  })

  afterEach(() => {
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
    expect(card.getAttribute('aria-labelledby')).toBe('tutorial-title')
    expect(within(card).getByRole('heading', { name: 'Lo que ve Rappi del MVP' })).toBeTruthy()
    expect(within(card).getByText(`Paso 1 de ${STEPS.length}`)).toBeTruthy()
    expect(within(card).getByText('Ahora ves "Simulados": cifras de ejemplo, no evidencia.')).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Atrás' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'Explorar solo' })).toBeTruthy()
    expect(document.activeElement).toBe(within(card).getByRole('button', { name: 'Empezar' }))
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toContain('fuente=simulados')
    expect(sessionStorage.getItem(KEY)).toBe('0')
  })

  test('each step opens its view and section without taking the focus from the card; the last one shows the prototype', async () => {
    vi.stubEnv('BASE_URL', '/panel/') // como en producción: el panel bajo /panel/ y la app en la raíz
    onTestFinished(() => vi.unstubAllEnvs())
    window.history.replaceState(null, '', '/tutorial')
    await renderWithData(<App />)
    const advance = within(guide()).getByRole('button', { name: 'Empezar' })

    await click('Empezar')
    expect(within(guide()).getByRole('heading', { name: 'Qué cambió y cómo va' })).toBeTruthy()
    expect(window.location.search).toBe('?vista=resumen&fuente=simulados')
    expect(document.getElementById('que-cambio').closest('section').classList).toContain('tutorial-highlight')
    expect(within(guide()).getByText('Con "Simulados", estas cifras son de ejemplo: no son evidencia.')).toBeTruthy()
    expect(document.activeElement).toBe(advance)
    expect(sessionStorage.getItem(KEY)).toBe('1')

    await click('Siguiente')
    expect(document.getElementById('que-decidir')).toBeTruthy()

    await click('Siguiente')
    expect(window.location.search).toBe('?vista=clientes&fuente=simulados')
    expect(within(guide()).getByText(/Esta tabla es de Rappi/)).toBeTruthy()
    expect(document.getElementById('venta-cruzada').closest('section').classList).toContain('tutorial-highlight')

    await click('Siguiente')
    expect(window.location.search).toBe('?vista=mochi&fuente=simulados')
    expect(within(guide()).getByRole('heading', { name: 'Lo que ofrece Mochi' })).toBeTruthy()

    await click('Siguiente')
    expect(window.location.search).toBe('?vista=mochi&fuente=simulados&seccion=busquedas')

    await click('Siguiente')
    expect(window.location.search).toBe('?vista=experimentos&fuente=simulados')
    expect(document.getElementById('hipotesis')).toBeTruthy()

    await click('Siguiente')
    expect(window.location.search).toBe('?vista=resumen&fuente=prototipo')
    expect(screen.getByRole('radio', { name: 'Prototipo' }).checked).toBe(true)
    expect(within(guide()).getByText(`Paso ${STEPS.length} de ${STEPS.length}`)).toBeTruthy()
    expect(within(guide()).queryByText(/"Simulados"/)).toBeNull()
    expect(within(guide()).getByRole('link', { name: 'Probar la app' }).getAttribute('href')).toBe('/tutorial')
    expect(within(guide()).queryByRole('button', { name: 'Salir' })).toBeNull()
    expect(document.activeElement).toBe(within(guide()).getByRole('button', { name: 'Terminar' }))

    // Atrás vuelve al paso anterior (y a su vista); la fuente queda como está.
    await click('Atrás')
    expect(window.location.search).toBe('?vista=experimentos&fuente=prototipo')
    expect(within(guide()).getByRole('heading', { name: 'Las tres hipótesis' })).toBeTruthy()

    await click('Siguiente')
    await click('Terminar')
    expect(guide()).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ver la guía del panel' }))
  })

  test('back to the first step, the focus stays in the card (its "Atrás" is gone)', async () => {
    window.history.replaceState(null, '', '/tutorial')
    await renderWithData(<App />)
    await click('Empezar')
    within(guide()).getByRole('button', { name: 'Atrás' }).focus()
    await click('Atrás')
    expect(document.activeElement).toBe(within(guide()).getByRole('button', { name: 'Empezar' }))
  })

  test('a reload mid-way resumes the saved step, back at its view even if the panel had moved', async () => {
    sessionStorage.setItem(KEY, '3')
    window.history.replaceState(null, '', '/?vista=mochi&fuente=simulados')
    await renderWithData(<App />)
    expect(within(guide()).getByRole('heading', { name: 'Dónde está la venta cruzada' })).toBeTruthy()
    expect(within(guide()).getByText(`Paso 4 de ${STEPS.length}`)).toBeTruthy()
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve))) // lleva al paso en el cuadro siguiente
    expect(window.location.search).toBe('?vista=clientes&fuente=simulados')
    expect(document.getElementById('venta-cruzada')).toBeTruthy()
  })

  test('Escape closes it from anywhere, and "Salir" too; "Guía" opens it again from the start', async () => {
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
    expect(within(guide()).getByRole('heading', { name: 'Lo que ve Rappi del MVP' })).toBeTruthy()
    expect(document.documentElement.classList).toContain('tutorial-open')
    expect(document.activeElement).toBe(within(guide()).getByRole('button', { name: 'Empezar' }))
    await click('Empezar')
    await click('Salir')
    expect(guide()).toBeNull()
  })

  test('"Explorar solo" closes it on the first step without moving the panel', async () => {
    window.history.replaceState(null, '', '/tutorial?vista=mochi')
    await renderWithData(<App />)
    await click('Explorar solo')
    expect(guide()).toBeNull()
    expect(window.location.search).toBe('?vista=mochi&fuente=simulados')
  })
})
