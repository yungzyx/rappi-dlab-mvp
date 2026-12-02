import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { API_URL } from '../api/client'
import { fixture, stubApi } from '../test/api'
import { userId, userToken } from '../api/user'
import { isAgentEnabled, setAgentEnabled } from '../state/agentEnabled'
import ConnectionGate from './ConnectionGate'

// Un navegador que ya tiene su sesión: la puerta solo revisa la API. La primera carga (sin token) se prueba aparte.
beforeEach(() => {
  localStorage.setItem('rappi-proto-user', 'proto-1111111111111111')
  localStorage.setItem('rappi-proto-token', 'proto-1111111111111111.firma')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  localStorage.clear()
})

// Las veces que la puerta preguntó por la API (/health): con sesión, también confirma la suya (GET /session).
const healthCalls = (api) => api.mock.calls.filter(([url]) => new URL(url).pathname === '/health').length

const renderGate = () =>
  render(
    <ConnectionGate>
      <p>La app</p>
    </ConnectionGate>,
  )

describe('ConnectionGate', () => {
  test('con la API arriba muestra la app', async () => {
    const api = stubApi({ '/health': fixture('health'), 'GET /session': fixture('session-actual') })
    renderGate()
    expect(await screen.findByText('La app')).toBeTruthy()
    expect(screen.queryByText('Sin conexión con Mochi')).toBeNull()
    // Con la sesión ya guardada no pide otra: la confirma, y así sabe si Mochi está (el grupo de control).
    expect(api.mock.calls.map(([url, init]) => `${init.method ?? 'GET'} ${url}`)).toEqual([
      `GET ${API_URL}/health`,
      `GET ${API_URL}/session`,
    ])
    expect(isAgentEnabled()).toBe(true)
  })

  test('en el grupo de control (Mochi apagado) entra igual y lo recuerda: al recargar, la espera es sin Mochi', async () => {
    stubApi({ '/health': fixture('health'), 'GET /session': { ...fixture('session-actual'), agent_enabled: false } })
    renderGate()
    expect(await screen.findByText('La app')).toBeTruthy()
    expect(isAgentEnabled()).toBe(false)
    cleanup()

    vi.useFakeTimers()
    stubApi({ '/health': 'slow:3000', 'GET /session': 'slow:3000' })
    const { container } = renderGate()
    expect(screen.getByText('Conectando…')).toBeTruthy()
    expect(container.querySelector('.mascot, svg, img')).toBeNull()
    stubApi({ '/health': 'offline' })
    await act(() => vi.advanceTimersByTimeAsync(3000))
  })

  test('sin conexión y con Mochi apagado, el aviso no lo nombra', async () => {
    setAgentEnabled(false)
    stubApi({ '/health': 'offline', 'GET /session': 'offline' })
    renderGate()
    expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeTruthy()
    expect(screen.queryByText(/Mochi/)).toBeNull()
  })

  test('la primera carga migra el id viejo', async () => {
    localStorage.removeItem('rappi-proto-token')
    localStorage.setItem('rappi-proto-user', 'proto-0123456789abcdef') // el id de antes de la sesión firmada
    const api = stubApi({
      '/health': fixture('health'),
      'POST /session': (req) => ({ user_id: req.body.legacy_user_id, token: `${req.body.legacy_user_id}.firma` }),
    })
    renderGate()
    expect(await screen.findByText('La app')).toBeTruthy()
    expect(api.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/health', '/session'])
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ legacy_user_id: 'proto-0123456789abcdef' })
    expect(userId()).toBe('proto-0123456789abcdef')
    expect(userToken()).toBe('proto-0123456789abcdef.firma')
  })

  test('la primera carga pide la sesión sin esperar a /health', async () => {
    vi.useFakeTimers()
    localStorage.removeItem('rappi-proto-token')
    const api = stubApi({ '/health': 'slow:1000' })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(api.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/health', '/session'])
    expect(screen.queryByText('La app')).toBeNull() // entra cuando contestan las dos

    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByText('La app')).toBeTruthy()
  })

  test('la primera carga sin id viejo recibe uno nuevo del servidor', async () => {
    localStorage.clear()
    const session = fixture('session')
    stubApi({ '/health': fixture('health'), 'POST /session': session })
    renderGate()
    expect(await screen.findByText('La app')).toBeTruthy()
    expect(userId()).toBe(session.user_id)
    expect(userToken()).toBe(session.token)
  })

  test('si no consigue sesión, no abre la app', async () => {
    localStorage.removeItem('rappi-proto-token')
    stubApi({ '/health': fixture('health'), 'POST /session': 500 })
    renderGate()
    // Primera visita: sin sesión no se sabe si tiene a Mochi, así que el aviso no lo nombra.
    expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeTruthy()
    expect(screen.queryByText('La app')).toBeNull()
  })

  test('en la primera visita la espera es neutra (sin la mascota ni su nombre) hasta saber si tiene a Mochi', async () => {
    vi.useFakeTimers()
    localStorage.clear()
    stubApi({ '/health': 'slow:1000', 'POST /session': { ...fixture('session'), agent_enabled: true } })
    const { container } = renderGate()
    expect(screen.getByText('Conectando…')).toBeTruthy()
    expect(container.querySelector('.mascot, svg, img')).toBeNull()
    expect(screen.queryByText(/Mochi/)).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByText('La app')).toBeTruthy()
    expect(isAgentEnabled()).toBe(true)
  })

  test('sin API muestra "Sin conexión con Mochi" y no la app', async () => {
    stubApi({ '/health': 'offline' })
    renderGate()
    expect(await screen.findByRole('heading', { name: 'Sin conexión con Mochi' })).toBeTruthy()
    expect(screen.getByText(`No pude conectar con la API del MVP (${API_URL}).`)).toBeTruthy()
    const [help, wait] = screen.getAllByText('make mvp')
    expect(help.tagName).toBe('CODE')
    expect(help.parentElement.textContent).toBe(
      'Levanta el MVP con make mvp en la carpeta del proyecto y vuelve a intentar.',
    )
    expect(wait.parentElement.textContent).toBe('Si acabas de correr make mvp, espera "MVP listo".')
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    expect(screen.queryByText('La app')).toBeNull()
  })

  test.each([
    ['sin VITE_DEMO', ''],
    ['con VITE_DEMO=1 (la demo desplegada)', '1'],
  ])('%s, un build de producción no trae el texto make mvp ni la URL de la API', async (_, demo) => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_DEMO', demo)
    stubApi({ '/health': 'offline' })
    const { container } = renderGate()
    expect(await screen.findByRole('heading', { name: 'Sin conexión con Mochi' })).toBeTruthy()
    expect(screen.getByText('Sin conexión. Intenta de nuevo en un momento.')).toBeTruthy()
    expect(container.textContent).not.toContain('make mvp')
    expect(container.textContent).not.toContain(API_URL)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })

  test('the app-wide gate has no Salir button', async () => {
    stubApi({ '/health': 'offline' })
    renderGate()
    await screen.findByText('Sin conexión con Mochi')
    expect(screen.queryByRole('button', { name: 'Salir' })).toBeNull()
  })

  test('una API lenta muestra "Conectando con Mochi…" y después entra', async () => {
    vi.useFakeTimers()
    stubApi({ '/health': 'slow:3000' })
    renderGate()
    expect(screen.getByText('Conectando con Mochi…')).toBeTruthy()
    expect(screen.queryByText('La app')).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(screen.getByText('La app')).toBeTruthy()
    expect(screen.queryByText('Conectando con Mochi…')).toBeNull()
    expect(screen.queryByText('Sin conexión con Mochi')).toBeNull()
  })

  test('Reintentar vuelve a probar y entra cuando la API responde', async () => {
    const offline = stubApi({ '/health': 'offline' })
    renderGate()
    await screen.findByText('Sin conexión con Mochi')
    expect(healthCalls(offline)).toBe(1)

    const online = stubApi({ '/health': fixture('health') })
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('La app')).toBeTruthy()
    expect(healthCalls(online)).toBe(1)
    expect(screen.queryByText('Sin conexión con Mochi')).toBeNull()
  })

  test('sin conexión reintenta en silencio a los 2 s, luego espera el doble, y entra solo cuando la API responde', async () => {
    vi.useFakeTimers()
    const offline = stubApi({ '/health': 'offline' })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('heading', { name: 'Sin conexión con Mochi' })).toBeTruthy()
    const retry = screen.getByRole('button', { name: 'Reintentar' })
    expect(healthCalls(offline)).toBe(1)

    await act(() => vi.advanceTimersByTimeAsync(1999))
    expect(healthCalls(offline)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(healthCalls(offline)).toBe(2)
    // En silencio: sigue la misma pantalla y el mismo botón, sin pasar por "Conectando…".
    expect(screen.queryByText('Conectando con Mochi…')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBe(retry)

    const online = stubApi({ '/health': fixture('health') })
    await act(() => vi.advanceTimersByTimeAsync(3999))
    expect(healthCalls(online)).toBe(0)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(healthCalls(online)).toBe(1)
    expect(screen.getByText('La app')).toBeTruthy()
    expect(screen.queryByText('Sin conexión con Mochi')).toBeNull()
  })

  test('con la API llena (429 en /session) dice que hay mucha gente, sin "Sin conexión" ni Reintentar, y reintenta solo', async () => {
    vi.useFakeTimers()
    localStorage.removeItem('rappi-proto-token')
    const busy = stubApi({ '/health': fixture('health'), 'POST /session': 429 })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    // Primera visita: todavía no se sabe si tiene a Mochi, así que nombra la app.
    expect(screen.getByRole('heading', { name: 'Hay mucha gente probando la app' })).toBeTruthy()
    expect(screen.getByText('Reintento solo en un momento…')).toBeTruthy()
    expect(screen.queryByText(/Sin conexión/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
    expect(healthCalls(busy)).toBe(1)

    const online = stubApi({ '/health': fixture('health') })
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(healthCalls(online)).toBe(1)
    expect(screen.getByText('La app')).toBeTruthy()
  })

  test('con un 503 con Retry-After y Mochi conocido lo nombra, y espera lo que pide Retry-After (hasta 30 s)', async () => {
    vi.useFakeTimers()
    const busy = new Response('{}', { status: 503, headers: { 'Retry-After': '7' } })
    const api = stubApi({ '/health': () => busy.clone() })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('heading', { name: 'Hay mucha gente probando a Mochi' })).toBeTruthy()
    expect(healthCalls(api)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(6999)) // no a los 2 s: la API pidió 7
    expect(healthCalls(api)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(healthCalls(api)).toBe(2)

    // Un Retry-After enorme (el tope diario de sesiones nuevas) no deja la pantalla quieta más de 30 s.
    const long = new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } })
    const capped = stubApi({ '/health': () => long.clone() })
    await act(() => vi.advanceTimersByTimeAsync(7000))
    expect(healthCalls(capped)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(29_999))
    expect(healthCalls(capped)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(healthCalls(capped)).toBe(2)
  })

  test('un 503 de una API que no está lista (Postgres caído, sin Retry-After) sigue siendo "Sin conexión"', async () => {
    stubApi({ '/health': new Response(JSON.stringify({ ok: false, motivos: ['base'] }), { status: 503 }) })
    renderGate()
    expect(await screen.findByRole('heading', { name: 'Sin conexión con Mochi' })).toBeTruthy()
    expect(screen.queryByText(/mucha gente/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })

  test('dentro de la app no sigue preguntando por la API', async () => {
    vi.useFakeTimers()
    const api = stubApi({ '/health': fixture('health') })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByText('La app')).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(healthCalls(api)).toBe(1)
    expect(api).toHaveBeenCalledTimes(2) // y su sesión, una vez
  })

  test('Reintentar no desmonta el botón: el foco se queda en él', async () => {
    vi.useFakeTimers()
    const api = stubApi({ '/health': 'offline' })
    renderGate()
    await act(() => vi.advanceTimersByTimeAsync(0))
    const retry = screen.getByRole('button', { name: 'Reintentar' })
    retry.focus()

    fireEvent.click(retry)
    expect(screen.queryByText('Conectando con Mochi…')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBe(retry)
    await act(() => vi.advanceTimersByTimeAsync(0))

    expect(healthCalls(api)).toBe(2)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBe(retry)
    expect(document.activeElement).toBe(retry)
  })

  test('el aviso para lectores de pantalla existe siempre y solo cambia su texto', async () => {
    vi.useFakeTimers()
    stubApi({ '/health': 'offline' })
    renderGate()
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('Conectando con Mochi…')

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('status')).toBe(status)
    expect(status.textContent).toContain('Sin conexión con Mochi')
    expect(status.textContent).not.toContain('Conectando con Mochi…')
  })
})
