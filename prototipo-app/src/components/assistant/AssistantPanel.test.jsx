import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { AssistantProvider, useAssistant } from '../../state/AssistantContext'
import { CartProvider } from '../../state/CartContext'
import { DemoProvider } from '../../state/DemoContext'
import { ProductSheetProvider } from '../../state/ProductSheetContext'
import ProductSheet from '../ProductSheet'
import { ProfileProvider } from '../../state/ProfileContext'
import AssistantPanel from './AssistantPanel'
import { OPEN_CACHE_MS } from './useOpenData'
import { routeForScreen } from '../../data/verticals'
import { trackOrder } from '../../api/orders'
import { fixture, stubApi } from '../../test/api'
import { ApiError } from '../../api/client'
import { askAbout } from '../../assistant/agentAsk'
import { reloadToHome } from '../../state/reloadApp'
import { setAgentEnabled } from '../../state/agentEnabled'
import { GUIDE_KEY, beginSteps, endGuide, startGuide } from '../../state/tutorial'

const api = vi.hoisted(() => ({
  health: vi.fn(),
  ask: vi.fn(),
  forget: vi.fn(),
  profile: vi.fn(),
}))
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal()), ...api }))
const events = vi.hoisted(() => ({ track: vi.fn(), flush: vi.fn(), clear: vi.fn(), settled: vi.fn() }))
vi.mock('../../state/EventsContext', async (importOriginal) => ({
  ...(await importOriginal()),
  useEvents: () => events,
}))

function deferred() {
  let resolve
  const promise = new Promise((res) => (resolve = res))
  return { promise, resolve }
}

const apiAnswer = (text, concept) => ({
  text,
  products: [],
  suggestion: concept
    ? { concept, vertical: 'supermercado', reason: 'Porque sí', question: '¿Algo más?', products: [] }
    : null,
})

const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Avanza hasta que no quedan temporizadores: "escribiendo…" y el texto letra por letra ya terminaron. */
async function runUntilIdle() {
  await advance(0) // promesas ya resueltas (sin temporizadores pendientes todavía)
  for (let i = 0; i < 100 && vi.getTimerCount() > 0; i++) await advance(250)
}
/** El catálogo de la API: la Home (tiendas populares) y la búsqueda agrupada ("xyzzy" y "pizza hawaiana" no traen nada). */
function stubCatalog(routes = {}) {
  return stubApi({
    '/catalog/home': fixture('catalog-home'),
    '/search': (req) =>
      ['xyzzy', 'pizza hawaiana'].includes(req.query.get('q'))
        ? fixture('search-grouped-unmet')
        : fixture('search-grouped'),
    ...routes,
  })
}
/** Un producto de la API en el formato del prototipo, como el que se arrastra a Mochi. */
const BEER = {
  id: 'cat-94001',
  name: 'Cerveza negra botella 330 cc (prueba)',
  price: '$1.990',
  entityType: 'catalog_item',
  entityId: '94001',
  vertical: 'liquor',
  concept: 'cerveza',
}
const tracked = (type) => events.track.mock.calls.filter(([name]) => name === type).map(([, fields]) => fields)
const bubbles = () => [...document.querySelectorAll('.agent-msg-bubble')].map((el) => el.textContent)

/** Sin escribir una pregunta, a Mochi se le pregunta abriéndolo con una consulta (como el aviso del carrito o el seguimiento). */
function say(text) {
  const ask = screen.getByText('preguntar')
  ask.dataset.query = text
  fireEvent.click(ask)
}

/** "Olvidar" y su confirmación: la misma hoja de Cuenta → "Borrar mis datos". */
function clickForget() {
  fireEvent.click(screen.getByText('Olvidar'))
  fireEvent.click(screen.getByText('Sí, borrar'))
}
async function forget() {
  clickForget()
  await runUntilIdle()
}

function OpenButton() {
  const assistant = useAssistant()
  return (
    <>
      <button type="button" onClick={() => assistant.open()}>
        abrir
      </button>
      <button type="button" onClick={() => assistant.open({ search: 'cerveza' })}>
        abrir con búsqueda
      </button>
      <button type="button" onClick={(e) => assistant.open({ query: e.currentTarget.dataset.query })}>
        preguntar
      </button>
      <button type="button" onClick={() => assistant.open({ query: askAbout(BEER), product: BEER })}>
        arrastrar
      </button>
      <button
        type="button"
        onClick={() =>
          assistant.open({
            query: 'Muéstrame algo nuevo para probar',
            offer: { moment: 'vertical_por_probar', context: {} },
          })
        }
      >
        qué puedo probar
      </button>
    </>
  )
}

async function renderPanel({ push = () => {}, vertical, open = null, settle = true } = {}) {
  render(
    <DemoProvider>
      <ProfileProvider>
        <AssistantProvider>
          <CartProvider>
            <ProductSheetProvider>
              <OpenButton />
              <AssistantPanel push={push} vertical={vertical} />
              <ProductSheet />
            </ProductSheetProvider>
          </CartProvider>
        </AssistantProvider>
      </ProfileProvider>
    </DemoProvider>,
  )
  screen.getByText('abrir').focus() // como al tocarlo: el foco queda en quien abrió el asistente
  fireEvent.click(screen.getByText(open ? 'abrir con búsqueda' : 'abrir'))
  if (settle) await runUntilIdle()
}

beforeAll(() => {
  Element.prototype.scrollTo = () => {} // jsdom no lo implementa
})
afterAll(() => {
  delete Element.prototype.scrollTo
})
beforeEach(() => {
  vi.mocked(reloadToHome).mockClear()
  vi.useFakeTimers()
  stubCatalog()
  window.history.replaceState(null, '', '/') // cada test parte sin una entrada del asistente debajo
  api.health.mockResolvedValue({ voz: true, fotos: false })
  api.profile.mockResolvedValue({ interests: [] })
  api.forget.mockResolvedValue({})
  events.settled.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  Object.values(api).forEach((mock) => mock.mockReset())
  localStorage.clear()
  sessionStorage.clear() // cada test es una pestaña nueva (otra sesión)
})

describe('las preguntas al agente van en orden', () => {
  test('las respuestas salen en el orden de las preguntas y la siguiente sabe qué tema ya se sugirió', async () => {
    const first = deferred()
    api.ask.mockReturnValueOnce(first.promise).mockResolvedValueOnce(apiAnswer('Respuesta B'))
    await renderPanel()
    say('pregunta A')
    await advance(10) // cada apertura lleva su hora: con el reloj simulado, dos en el mismo instante serían una
    say('pregunta B')
    await advance(1000)
    expect(api.ask).toHaveBeenCalledTimes(1) // B sale cuando A ya está en pantalla

    first.resolve(apiAnswer('Respuesta A', 'snacks-salados'))
    await runUntilIdle()
    expect(api.ask).toHaveBeenCalledTimes(2)
    expect(api.ask.mock.calls[0][0].message).toBe('pregunta A')
    expect(api.ask.mock.calls[1][0].shown_topics).toEqual(['snacks-salados'])
    // Mochi muestra su última respuesta (no un historial)
    expect(bubbles()).toContain('Respuesta B')
    expect(bubbles()).not.toContain('Respuesta A')
  })
})

describe('sugerencia cruzada', () => {
  test('dice de qué vertical viene y su botón abre esa vertical', async () => {
    const push = vi.fn()
    api.ask.mockResolvedValueOnce({
      text: 'Mira estas hamburguesas',
      products: [],
      suggestion: {
        concept: 'gaseosas',
        vertical: 'licores',
        prototype_vertical: 'liquor',
        reason: 'Porque llevas 🍔 hamburguesa',
        question: '¿Te tinca sumar gaseosas?',
        products: [
          {
            id: 'cat-1',
            entity_type: 'catalog_item',
            entity_id: '1',
            name: 'Bebida Pepsi 1,5 L',
            price: '$1.990',
            store: 'Botillería',
            vertical: 'licores',
            concept: 'gaseosas',
          },
        ],
      },
    })
    await renderPanel({ push })
    say('una hamburguesa')
    await runUntilIdle()

    expect(screen.getByText('De Licores')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Ver más en Licores/ }))
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith('vertical', { id: 'liquor' })
  })

  test('tocar un producto abre su tienda con ese producto: la página registra que lo vio', async () => {
    const push = vi.fn()
    api.ask.mockResolvedValueOnce({
      ...apiAnswer('Mira estas hamburguesas', 'gaseosas'),
      suggestion: {
        ...apiAnswer('', 'gaseosas').suggestion,
        products: [
          {
            id: 'cat-1',
            entity_type: 'catalog_item',
            entity_id: '1',
            name: 'Bebida Pepsi 1,5 L',
            store: 'Botillería',
            store_id: 7, // sin tienda conocida la hoja no ofrece "Ver tienda"
            vertical: 'licores',
          },
        ],
      },
    })
    await renderPanel({ push })
    say('una hamburguesa')
    await runUntilIdle()

    fireEvent.click(screen.getByText('Bebida Pepsi 1,5 L'))
    fireEvent.click(screen.getByRole('button', { name: /Ver tienda/ })) // la tarjeta abre la hoja del producto
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith('store', {
      // La tienda de la API se abre por su id, con la vertical del prototipo; no se busca por nombre en el catálogo local.
      store: { id: 7, name: 'Botillería', vertical: 'liquor' },
      item: expect.objectContaining({ entityId: '1', vertical: 'liquor', backendVertical: 'licores' }),
    })
  })

  test('el "Ver tienda" de un plato abre el menú de su restaurante por id', async () => {
    const push = vi.fn()
    api.ask.mockResolvedValueOnce({
      ...apiAnswer('Mira estas hamburguesas', 'hamburguesa'),
      suggestion: {
        ...apiAnswer('', 'hamburguesa').suggestion,
        products: [
          {
            id: 'menu-5',
            entity_type: 'menu_item',
            entity_id: '5',
            name: 'Hamburguesa clásica',
            store: 'Hamburguesería de prueba',
            store_id: 9803,
            vertical: 'restaurantes',
          },
        ],
      },
    })
    await renderPanel({ push })
    say('una hamburguesa')
    await runUntilIdle()

    fireEvent.click(screen.getByText('Hamburguesa clásica'))
    fireEvent.click(screen.getByRole('button', { name: /Ver tienda/ }))
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith(
      'store',
      expect.objectContaining({
        store: { id: 9803, name: 'Hamburguesería de prueba', vertical: 'restaurants' },
      }),
    )
  })
})

describe('también en otras verticales', () => {
  test('muestra las verticales con sus tiendas (logo o inicial) y cada una abre su vertical', async () => {
    const push = vi.fn()
    api.ask.mockResolvedValueOnce({
      text: 'Mira estas cervezas',
      products: [],
      also_in: {
        concept: 'cerveza',
        label: '🍺 Cerveza',
        verticals: [
          {
            vertical: 'supermercado',
            prototype_vertical: 'grocery',
            items: 262,
            stores: [
              { name: 'Unimarc', logo: 'https://x/u.png' },
              { name: 'Lider', logo: null },
            ],
          },
        ],
      },
    })
    await renderPanel({ push })
    say('cerveza')
    await runUntilIdle()

    expect(screen.getByText('También en')).toBeTruthy()
    const button = screen.getByRole('button', { name: /Súper.*Unimarc · Lider.*262 productos/ })
    expect(button.querySelector('img').getAttribute('src')).toBe('https://x/u.png')
    expect(button.textContent).toContain('L') // Lider sin logo: su inicial
    fireEvent.click(button)
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith('vertical', { id: 'grocery' })
  })
})

describe('teclado y lector de pantalla', () => {
  test('al abrir, el foco entra al campo para escribir; Escape lo cierra y el foco vuelve a quien lo abrió', async () => {
    await renderPanel()
    expect(document.activeElement).toBe(screen.getByLabelText('Buscar en Rappi'))

    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await runUntilIdle()

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByText('abrir'))
  })

  test('si abre a mostrar una respuesta (lo que se le pidió), el foco no va al campo: el teclado la taparía', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estas opciones'))
    await renderPanel()
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await runUntilIdle()
    say('algo para el bajón')
    await runUntilIdle()
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(screen.getByLabelText('Buscar en Rappi'))
  })

  test('si abre con una búsqueda ya escrita (una categoría, volver desde un producto), el foco no va al campo ni se registra', async () => {
    startGuide()
    beginSteps()
    try {
      await renderPanel({ open: true })
      const field = screen.getByLabelText('Buscar en Rappi')
      expect(field.value).toBe('cerveza')
      expect(document.activeElement).not.toBe(field)
      fireEvent.keyDown(document.activeElement, { key: 'Escape' })
      await runUntilIdle()
      expect(tracked('search')).toEqual([]) // la persona no la escribió
      expect(JSON.parse(sessionStorage.getItem(GUIDE_KEY))).toMatchObject({ done: [] })
    } finally {
      endGuide()
    }
  })

  test('Tab no se sale del asistente', async () => {
    await renderPanel()
    const dialog = screen.getByRole('dialog')
    const focusable = dialog.querySelectorAll('button:not([disabled]), input:not([disabled]):not([hidden])')
    focusable[focusable.length - 1].focus()

    fireEvent.keyDown(document.activeElement, { key: 'Tab' })

    expect(document.activeElement).toBe(focusable[0])
  })

  test('con el panel y la hoja de producto abiertos, Tab llega al segundo control de la hoja y Escape cierra solo la hoja', async () => {
    await renderPanel()
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: 'cerveza' } })
    await runUntilIdle()
    fireEvent.click(screen.getByText('Cerveza negra botella 330 cc (prueba)')) // la hoja del producto, sobre el panel
    await runUntilIdle()
    const sheet = document.querySelector('.product-sheet')
    const inSheet = [...sheet.querySelectorAll('button:not([disabled]), [href], input:not([disabled])')]
    expect(inSheet.length).toBeGreaterThan(1)
    expect(document.activeElement).toBe(inSheet[0])
    // Tab desde el primer control no se cancela ni lo recoge el panel: el navegador sigue al segundo.
    expect(fireEvent.keyDown(inSheet[0], { key: 'Tab' })).toBe(true)
    inSheet[1].focus()
    expect(sheet.contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await runUntilIdle()
    expect(document.querySelector('.product-sheet')).toBeNull()
    expect(screen.getByRole('dialog')).toBeTruthy() // el panel de Mochi sigue abierto
  })

  test('cada respuesta completa se anuncia una vez al lector de pantalla', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estas cervezas'))
    await renderPanel()
    say('cerveza')
    await runUntilIdle()

    expect(screen.getByTestId('assistant-announcer').textContent).toBe('Mira estas cervezas')
  })
})

describe('si la pregunta al agente falla', () => {
  test('si ask falla se ve Sin conexión y Reintentar reenvía la pregunta', async () => {
    api.ask.mockRejectedValueOnce(new Error('API caída')).mockResolvedValueOnce(apiAnswer('Desde la API'))
    await renderPanel()
    say('cerveza')
    await runUntilIdle()

    expect(bubbles()).toContain('Sin conexión')
    expect(screen.queryByText('Respuesta local')).toBeNull() // no hay respaldo local
    expect(screen.getByTestId('assistant-announcer').textContent).toBe('Sin conexión')

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()

    expect(api.ask).toHaveBeenCalledTimes(2)
    expect(api.ask.mock.calls[1][0]).toEqual(api.ask.mock.calls[0][0]) // la misma pregunta, el mismo pedido
    expect(bubbles()).toContain('Desde la API')
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
    expect(screen.getAllByText(/Elegiste/)).toHaveLength(1) // reintentar no es otra pregunta
  })

  test('dos toques en Reintentar piden la respuesta una sola vez', async () => {
    api.ask.mockRejectedValueOnce(new Error('API caída')).mockResolvedValue(apiAnswer('Desde la API'))
    await renderPanel()
    say('cerveza')
    await runUntilIdle()

    const retry = screen.getByRole('button', { name: 'Reintentar' })
    fireEvent.click(retry)
    fireEvent.click(retry)
    await runUntilIdle()

    expect(api.ask).toHaveBeenCalledTimes(2) // la pregunta y un solo reintento
    expect(bubbles().filter((text) => text.includes('Desde la API'))).toHaveLength(1)
  })

  test('Reintentar sigue fallando: vuelve a decir Sin conexión', async () => {
    api.ask.mockRejectedValue(new Error('API caída'))
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()

    expect(api.ask).toHaveBeenCalledTimes(2)
    expect(bubbles()).toContain('Sin conexión')
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })
})

describe('con la API llena (429, o 503 con Retry-After)', () => {
  const BUSY = 'Hay mucha gente probándome ahora. Toca "Reintentar" en unos segundos.'

  test.each([429, 503])(
    'con un %s Mochi dice que hay mucha gente, no "Sin conexión", y Reintentar reenvía',
    async (status) => {
      api.ask
        .mockRejectedValueOnce(new ApiError('http', { status, retryAfter: 2, busy: true }))
        .mockResolvedValueOnce(apiAnswer('Desde la API'))
      await renderPanel()
      say('cerveza')
      await runUntilIdle()

      expect(bubbles()).toContain(BUSY)
      expect(bubbles()).not.toContain('Sin conexión')
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      await runUntilIdle()
      expect(bubbles()).toContain('Desde la API')
    },
  )

  test('el buscador con la API llena dice que hay mucha gente, con Reintentar', async () => {
    let busy = true
    const full = () => new Response('{}', { status: 503, headers: { 'Retry-After': '2' } })
    stubCatalog({ '/search': () => (busy ? full() : fixture('search-grouped')) })
    await renderPanel()
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: 'cerveza' } })
    await runUntilIdle()
    expect(screen.getByRole('heading', { name: 'Hay mucha gente probando la app' })).toBeTruthy()
    expect(screen.queryByText('Sin conexión')).toBeNull()

    busy = false
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()
    expect(screen.getByRole('heading', { name: 'Licores' })).toBeTruthy()
  })
})

describe('temas ya sugeridos', () => {
  test('recargar la página no olvida lo ya sugerido en la sesión', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estos jugos', 'jugos')).mockResolvedValueOnce(apiAnswer('Ok'))
    await renderPanel()
    say('algo para el desayuno')
    await runUntilIdle()
    cleanup() // recarga: el panel se monta de nuevo y la sesión sigue en sessionStorage
    await renderPanel()
    say('y algo más')
    await runUntilIdle()

    expect(api.ask.mock.calls[1][0].shown_topics).toEqual(['jugos'])
  })
})

const VINO = { concept: 'vino', label: '🍷 Vino' }

describe('lo aprendido y Olvidar', () => {
  test('Aprendiendo de ti usa solo el perfil del servidor', async () => {
    localStorage.setItem('rappi-proto-profile', JSON.stringify({ cerveza: 3 })) // el perfil local ya no cuenta
    api.profile.mockResolvedValue({ interests: [VINO] })
    await renderPanel()
    expect(screen.getByText('Aprendiendo de ti:')).toBeTruthy()
    expect(screen.getByText('🍷 Vino')).toBeTruthy()
    expect(screen.queryByText('🍺 Cerveza')).toBeNull()
    expect(screen.getByText('Olvidar')).toBeTruthy()
  })

  test('Aprendiendo de ti se oculta si el servidor no aprendió nada o no contesta, pero Olvidar sigue ahí', async () => {
    localStorage.setItem('rappi-proto-profile', JSON.stringify({ cerveza: 3 }))
    await renderPanel() // interests: []
    expect(screen.queryByText('Aprendiendo de ti:')).toBeNull()
    // Aunque no haya intereses que mostrar, se enviaron búsquedas y eventos: borrarlos no depende del perfil.
    expect(screen.getByText('Olvidar')).toBeTruthy()

    cleanup()
    api.profile.mockRejectedValue(new Error('API caída'))
    await renderPanel()
    expect(screen.queryByText('Aprendiendo de ti:')).toBeNull()
    expect(screen.queryByText('🍺 Cerveza')).toBeNull()
    expect(screen.getByText('Olvidar')).toBeTruthy()
  })

  test('Olvidar pide la misma confirmación que "Borrar mis datos" y solo borra al confirmar', async () => {
    api.profile.mockResolvedValue({ interests: [VINO] })
    stubCatalog({ '/recommendations': fixture('recommendations') })
    await renderPanel()
    expect(screen.getByText('Gaseosa cola 500 cc (prueba)')).toBeTruthy()
    fireEvent.click(screen.getByText('Olvidar'))
    await runUntilIdle()
    expect(screen.getByRole('dialog', { name: 'Borrar mis datos' })).toBeTruthy()
    expect(screen.getByText(/No se puede deshacer/)).toBeTruthy()
    expect(api.forget).not.toHaveBeenCalled()
    expect(screen.getByText('Gaseosa cola 500 cc (prueba)')).toBeTruthy() // nada se tocó todavía

    fireEvent.click(screen.getByText('Cancelar'))
    await runUntilIdle()
    expect(api.forget).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Borrar mis datos' })).toBeNull()

    await forget()
    expect(screen.queryByText('Descubre con Mochi')).toBeNull()
    expect(api.forget).toHaveBeenCalledTimes(1)
    expect(reloadToHome).toHaveBeenCalledTimes(1) // la app se recarga en la Home: no queda un mensaje que mostrar
  })

  test('Olvidar espera la pregunta en curso y el lote de eventos antes del DELETE, y mientras no se envía nada', async () => {
    api.profile.mockResolvedValue({ interests: [VINO] })
    const pendingAsk = deferred()
    const pendingFlush = deferred()
    api.ask.mockReturnValueOnce(pendingAsk.promise)
    events.settled.mockReturnValueOnce(pendingFlush.promise)
    await renderPanel()
    say('pregunta A')
    await advance(500) // sale al terminar de abrir
    clickForget()
    await advance(100)
    say('pregunta mientras se olvida')
    await advance(500)
    expect(api.ask).toHaveBeenCalledTimes(1)
    expect(api.forget).not.toHaveBeenCalled()

    pendingAsk.resolve(apiAnswer('Respuesta A'))
    await runUntilIdle()
    expect(events.clear).toHaveBeenCalled() // lo que dejó en cola la respuesta no se envía
    expect(api.forget).not.toHaveBeenCalled() // falta que termine el lote en camino

    pendingFlush.resolve()
    await advance(0)
    expect(api.forget).toHaveBeenCalledTimes(1)
    expect(events.settled.mock.invocationCallOrder[0]).toBeLessThan(api.forget.mock.invocationCallOrder[0])
  })

  test('si el DELETE falla, Olvidar no recarga la app: no se borró nada', async () => {
    api.profile.mockResolvedValue({ interests: [VINO] })
    api.forget.mockRejectedValueOnce(new Error('API caída'))
    await renderPanel()
    clickForget()
    await runUntilIdle()
    expect(reloadToHome).not.toHaveBeenCalled() // no se borró nada: la app sigue como estaba
  })

  test('Olvidar waits for an order in flight', async () => {
    api.profile.mockResolvedValue({ interests: [VINO] })
    const sending = deferred()
    trackOrder(sending.promise)
    await renderPanel()
    clickForget()
    await advance(100)
    expect(api.forget).not.toHaveBeenCalled() // el pedido todavía va en camino

    sending.resolve()
    await runUntilIdle()
    expect(api.forget).toHaveBeenCalledTimes(1)
  })

  test('Olvidar recarga la app en la Home solo si el servidor borró', async () => {
    api.profile.mockResolvedValue({ interests: [VINO] })
    await renderPanel()
    clickForget()
    await runUntilIdle()
    expect(api.forget).toHaveBeenCalledTimes(1)
    expect(reloadToHome).toHaveBeenCalledTimes(1) // borrado todo, la app arranca de cero en la Home
  })

  test('un perfil remoto que llega después de Olvidar no revive lo olvidado', async () => {
    api.profile.mockResolvedValueOnce({ interests: [VINO] })
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    await runUntilIdle()

    const remote = deferred()
    api.profile.mockReturnValueOnce(remote.promise) // al reabrir, esta respuesta queda pendiente
    fireEvent.click(screen.getByText('abrir'))
    await runUntilIdle()
    clickForget()
    remote.resolve({ interests: [{ concept: 'pisco', label: '🍸 Pisco' }] })
    await runUntilIdle()
    expect(screen.queryByText('🍸 Pisco')).toBeNull()
    expect(screen.queryByText('Aprendiendo de ti:')).toBeNull()
  })
})

describe('sin escribir una pregunta', () => {
  test('no hay dónde escribirle a Mochi: se le pide con un toque y se ve lo elegido', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Para el carrete'))
    await renderPanel()
    expect(screen.queryByPlaceholderText(/Escríbele/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '🍻 Arma un carrete' }))
    await runUntilIdle()
    expect(api.ask.mock.calls[0][0].message).toBe('Arma un carrete')
    expect(screen.getByText('Elegiste "Arma un carrete"')).toBeTruthy()
    expect(bubbles()).toContain('Para el carrete')
  })

  test('lo escrito en el buscador busca en el catálogo de la API (como en "Rappi hoy"), no le pregunta a Mochi', async () => {
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    expect(field.maxLength).toBe(500)
    fireEvent.change(field, { target: { value: 'cerveza' } })
    await runUntilIdle()
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(api.ask).not.toHaveBeenCalled()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Licores',
      'Express',
      'Súper',
    ])
    expect(screen.queryByText('Descubre con Mochi')).toBeNull()
    expect(events.track).toHaveBeenCalledWith(
      'search',
      expect.objectContaining({ query: 'cerveza', modality: 'texto', results: 4, unmet: false }),
    )
  })

  test('abierto desde una categoría, busca de una vez con la vertical de la pantalla', async () => {
    const fetchMock = stubCatalog()
    await renderPanel({ vertical: 'liquor', open: true })
    expect(screen.getByLabelText('Buscar en Rappi').value).toBe('cerveza')
    const url = new URL(fetchMock.mock.calls.map(([u]) => u).find((u) => u.includes('/search')))
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ q: 'cerveza', current: 'liquor' })
    expect(screen.getByRole('heading', { name: 'Licores' })).toBeTruthy()
  })

  test('sin API el buscador de Mochi muestra Sin conexión y Reintentar', async () => {
    let online = false
    stubCatalog({ '/search': () => (online ? fixture('search-grouped') : 'offline') })
    await renderPanel()
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: 'cerveza' } })
    await runUntilIdle()
    expect(screen.getByText('Sin conexión')).toBeTruthy()

    online = true
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()
    expect(screen.queryByText('Sin conexión')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Licores' })).toBeTruthy()
  })
})

describe('pedirle algo a Mochi desde el buscador', () => {
  const QUESTION = '¿qué llevo para un asado de 6?'

  test('el campo invita a buscar o pedirle algo y lo escrito trae primero "Pídele a Mochi"', async () => {
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    expect(field.placeholder).toBe('Busca o pídele algo a Mochi')
    fireEvent.change(field, { target: { value: 'cerveza' } })
    await runUntilIdle()
    const row = screen.getByRole('button', { name: 'Pídele a Mochi: "cerveza"' })
    // Antes que los resultados de la búsqueda, y sin resaltar: "cerveza" es un producto.
    expect(row.compareDocumentPosition(screen.getByRole('heading', { name: 'Licores' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(row.classList.contains('is-question')).toBe(false)
  })

  test('con un error de tipeo corregido, conviven "Pídele a Mochi" y "Mostrando resultados para…"', async () => {
    stubCatalog({ '/search': fixture('search-grouped-corrected') })
    await renderPanel()
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: 'cervezaaaa' } })
    await runUntilIdle()
    const row = screen.getByRole('button', { name: 'Pídele a Mochi: "cervezaaaa"' })
    const notice = screen.getByText(/^Mostrando resultados para "cerveza"/)
    expect(row.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  test('una pregunta va resaltada y Enter se la pide a Mochi, no la busca', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estas opciones de asado 🔥 en el súper.'))
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: QUESTION } })
    await runUntilIdle()
    expect(screen.getByRole('button', { name: `Pídele a Mochi: "${QUESTION}"` }).classList).toContain('is-question')

    // Como al escribir: el foco está en el campo, y al pedírsela a Mochi el campo lo suelta (blur)
    field.focus()
    fireEvent.keyDown(field, { key: 'Enter' })
    await runUntilIdle()
    expect(api.ask.mock.calls[0][0].message).toBe(QUESTION)
    expect(field.value).toBe('')
    expect(screen.getByText(`Pediste "${QUESTION}"`)).toBeTruthy()
    expect(bubbles()).toContain('Mira estas opciones de asado 🔥 en el súper.')
    expect(tracked('search')).toEqual([]) // es una pregunta a Mochi, no una búsqueda
  })

  test('con la guía en sus pasos, pedirle algo escrito a Mochi cumple el primer paso (no es una búsqueda)', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estas opciones de asado 🔥 en el súper.'))
    startGuide()
    beginSteps()
    try {
      await renderPanel()
      const field = screen.getByLabelText('Buscar en Rappi')
      fireEvent.change(field, { target: { value: QUESTION } })
      await runUntilIdle()
      fireEvent.keyDown(field, { key: 'Enter' })
      await runUntilIdle()
      expect(JSON.parse(sessionStorage.getItem(GUIDE_KEY))).toMatchObject({ done: ['search'], celebrate: 'search' })
    } finally {
      endGuide()
    }
  })

  test('con la guía, si la API no contesta (429, 503) el primer paso no se cumple; con "Reintentar" y respuesta, sí', async () => {
    api.ask
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce(apiAnswer('Mira estas opciones de asado 🔥 en el súper.'))
    startGuide()
    beginSteps()
    try {
      await renderPanel()
      const field = screen.getByLabelText('Buscar en Rappi')
      fireEvent.change(field, { target: { value: QUESTION } })
      await runUntilIdle()
      fireEvent.keyDown(field, { key: 'Enter' })
      await runUntilIdle()
      expect(bubbles()).toContain('Sin conexión')
      expect(JSON.parse(sessionStorage.getItem(GUIDE_KEY))).toMatchObject({ done: [], celebrate: null })

      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      await runUntilIdle()
      expect(JSON.parse(sessionStorage.getItem(GUIDE_KEY))).toMatchObject({ done: ['search'], celebrate: 'search' })
    } finally {
      endGuide()
    }
  })

  test('la fila resaltada dice que Enter se lo pide, también al lector de pantalla; sin resaltar, no', async () => {
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: QUESTION } })
    await runUntilIdle()
    expect(screen.getByText('Enter')).toBeTruthy()
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toBe('Enter se lo pide a Mochi')
    fireEvent.change(field, { target: { value: 'cerveza' } })
    await runUntilIdle()
    expect(screen.queryByText('Enter')).toBeNull()
    expect(field.getAttribute('aria-describedby')).toBeNull()
  })

  test('pasar con Tab a la fila no registra la búsqueda', async () => {
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: QUESTION } })
    await runUntilIdle()
    const row = screen.getByRole('button', { name: `Pídele a Mochi: "${QUESTION}"` })
    fireEvent.blur(field, { relatedTarget: row })
    await runUntilIdle()
    expect(tracked('search')).toEqual([])
  })

  test('tocar la fila no le quita el foco al campo: bloquea el pointerdown (Safari de iOS) y el mousedown', async () => {
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: QUESTION } })
    await runUntilIdle()
    const row = screen.getByRole('button', { name: `Pídele a Mochi: "${QUESTION}"` })
    // En el celular el toque llega como pointerdown, antes que el mousedown: si no se bloquea, el campo pierde el foco
    // y el blur anota una búsqueda que la persona no hizo.
    expect(fireEvent.pointerDown(row)).toBe(false)
    expect(fireEvent.mouseDown(row)).toBe(false)
  })

  test('bajo una respuesta de salud no salen las ideas de siempre ("Arma un carrete")', async () => {
    api.ask.mockResolvedValueOnce({ ...apiAnswer('No puedo decirte qué remedio tomar…'), intent: { symptom: true } })
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: 'mi hijo tiene fiebre, ¿qué le doy?' } })
    await runUntilIdle()
    fireEvent.keyDown(field, { key: 'Enter' })
    await runUntilIdle()
    expect(bubbles()).toContain('No puedo decirte qué remedio tomar…')
    expect(screen.queryByRole('button', { name: '🍻 Arma un carrete' })).toBeNull()
  })

  test('tocar "Pídele a Mochi" se lo pide aunque lo escrito sea un producto', async () => {
    api.ask.mockResolvedValueOnce(apiAnswer('Mira estas cervezas'))
    await renderPanel()
    const field = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(field, { target: { value: 'cerveza' } })
    await runUntilIdle()
    fireEvent.click(screen.getByRole('button', { name: 'Pídele a Mochi: "cerveza"' }))
    await runUntilIdle()
    expect(api.ask.mock.calls[0][0].message).toBe('cerveza')
    expect(screen.getByText('Pediste "cerveza"')).toBeTruthy()
    expect(tracked('search')).toEqual([])
  })
})

describe('sin resultados', () => {
  const type = async (text) => {
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: text } })
    await runUntilIdle()
  }

  test('sin resultados, Mochi ofrece la vertical que sí lo tiene', async () => {
    stubCatalog({ 'POST /agent/offer': fixture('agent-offer-sin-resultado') })
    const push = vi.fn()
    await renderPanel({ push })
    await type('pizza hawaiana')
    expect(screen.getByText('No encontré "pizza hawaiana", pero pizza sí hay en restaurantes.')).toBeTruthy()
    expect(document.querySelector('.search-agent .mascot')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver en Restaurantes' }))
    expect(push.mock.calls[0][0]).toBe(routeForScreen('restaurants')[0])
  })

  test('sin una oferta (204), Mochi lo dice y ofrece otra búsqueda', async () => {
    stubCatalog({ 'POST /agent/offer': 204 })
    await renderPanel()
    await type('xyzzy')
    expect(screen.getByText('No encontré "xyzzy". ¿Lo buscamos con otras palabras?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Probar otra búsqueda' }))
    const field = screen.getByLabelText('Buscar en Rappi')
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
  })
})

describe('Para ti y Descubre con Mochi', () => {
  // Concepto propio de este test: lo mostrado se recuerda en la pestaña y otros tests usan la fila de ejemplo tal cual.
  const rows = () => {
    const data = fixture('recommendations')
    data.rows[0].concept = 'jugos'
    data.rows[0].products[0].concept = 'jugos'
    return data
  }

  test('Para ti sale de recommendations y se cuenta como mostrado una vez', async () => {
    const fetchMock = stubCatalog({ '/recommendations': rows() })
    await renderPanel()

    expect(bubbles()[0]).toBe('¡Hola! Soy Mochi, tu asistente de compras 🧡 Toca una idea o busca lo que quieras.')
    expect(screen.getByText('Gaseosa cola 500 cc (prueba)')).toBeTruthy()
    expect(document.querySelector('.agent-msg-reason').textContent).toBe('Por tu interés en 🍕 pizza')
    // Una sola petición sirve a "Para ti" y a "Descubre con Mochi".
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('/recommendations'))).toHaveLength(1)
    const shown = tracked('suggestion_shown').filter((fields) => fields.origin === 'para-ti')
    // Con el sobre: el buscador con Mochi, "Para ti" y la respuesta de /recommendations.
    expect(shown).toEqual([
      {
        concept_id: 'jugos',
        vertical: 'express',
        surface: 'agent',
        origin: 'para-ti',
        request_id: 'contrato-recommendations',
      },
    ])

    // Cerrar y volver a abrir (o recargar la pantalla) no la cuenta otra vez.
    cleanup()
    stubCatalog({ '/recommendations': rows() })
    await renderPanel()
    expect(screen.getByText('Gaseosa cola 500 cc (prueba)')).toBeTruthy()
    expect(tracked('suggestion_shown').filter((fields) => fields.origin === 'para-ti')).toHaveLength(1)
  })

  test('abrirlo dos veces no repite lo que pide al abrir; tras "Olvidar" lo vuelve a pedir', async () => {
    const fetchMock = stubCatalog({
      '/recommendations': rows(),
      'GET /profile/*': { perfiles: [] },
      'POST /agent/offer': 204, // sin escalera de verticales: lo que responde se guarda como lo demás
    })
    const calls = (part) => fetchMock.mock.calls.filter(([url]) => url.includes(part)).length
    const reopen = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
      await runUntilIdle()
      fireEvent.click(screen.getByText('abrir'))
      await runUntilIdle()
    }
    await renderPanel()
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([1, 1, 1])

    await reopen()
    expect(screen.getByText('Gaseosa cola 500 cc (prueba)')).toBeTruthy() // "Para ti" sigue, sin pedirlo otra vez
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([1, 1, 1])

    await forget()
    await reopen()
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([2, 2, 2])
  })

  test('lo guardado al abrir dura un minuto: dentro de 60 s no lo repite; pasado el minuto, sí', async () => {
    const fetchMock = stubCatalog({
      '/recommendations': rows(),
      'GET /profile/*': { perfiles: [] },
      'POST /agent/offer': 204, // sin escalera de verticales: lo que responde se guarda como lo demás
    })
    const calls = (part) => fetchMock.mock.calls.filter(([url]) => url.includes(part)).length
    const reopen = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
      await runUntilIdle()
      fireEvent.click(screen.getByText('abrir'))
      await runUntilIdle()
    }
    await renderPanel()
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([1, 1, 1])

    await advance(OPEN_CACHE_MS - 10_000)
    await reopen()
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([1, 1, 1])

    await advance(10_000) // pasado el minuto: lo aprendido (una búsqueda nueva) se vuelve a pedir
    await reopen()
    expect([api.profile.mock.calls.length, calls('/recommendations'), calls('/gustos')]).toEqual([2, 2, 2])
  })

  test('lo que falló al abrir se vuelve a pedir en la próxima apertura', async () => {
    const fetchMock = stubCatalog({ '/recommendations': 'offline' })
    const calls = () => fetchMock.mock.calls.filter(([url]) => url.includes('/recommendations')).length
    await renderPanel()
    expect(calls()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    await runUntilIdle()
    fireEvent.click(screen.getByText('abrir'))
    await runUntilIdle()
    expect(calls()).toBe(2)
  })

  test('la fila "Lo más pedido" de Para ti se cuenta como mostrada con su tipo', async () => {
    const data = fixture('recommendations')
    data.rows = data.rows.filter((row) => row.kind === 'lo_mas_pedido')
    stubCatalog({ '/recommendations': data })
    await renderPanel()

    expect(document.querySelector('.agent-msg-reason').textContent).toBe('Lo más pedido estas semanas en el súper')
    const shown = tracked('suggestion_shown').filter((fields) => fields.origin === 'para-ti')
    expect(shown).toEqual([
      {
        concept_id: 'cafe',
        vertical: 'grocery',
        surface: 'agent',
        origin: 'para-ti',
        request_id: 'contrato-recommendations',
        payload: { kind: 'lo_mas_pedido' },
      },
    ])
  })

  test('lo que se agrega desde Para ti se cuenta como aceptado con ese origen', async () => {
    stubCatalog({ '/recommendations': rows() })
    await renderPanel()
    fireEvent.click(screen.getByLabelText('Agregar Gaseosa cola 500 cc (prueba)'))
    expect(tracked('suggestion_accepted')).toContainEqual(
      expect.objectContaining({ concept_id: 'jugos', origin: 'para-ti' }),
    )
  })

  test('Para ti se oculta si recommendations viene vacío o falla', async () => {
    stubCatalog({ '/recommendations': { user_id: 'u', interests: [], rows: [] } })
    await renderPanel()
    expect(bubbles()[0]).toBe('¡Hola! Soy Mochi, tu asistente de compras 🧡 Toca una idea o busca lo que quieras.')
    expect(document.querySelector('.agent-msg-products')).toBeNull()
    expect(screen.queryByText('Descubre con Mochi')).toBeNull()

    cleanup()
    stubCatalog({ '/recommendations': 'offline' })
    await renderPanel()
    expect(bubbles().at(-1)).toMatch(/Soy Mochi/)
    expect(document.querySelector('.agent-msg-products')).toBeNull()
    expect(screen.queryByText('Descubre con Mochi')).toBeNull()
    expect(tracked('suggestion_shown')).toEqual([])
  })

  test('Descubre con Mochi muestra hasta 3 filas y cada tarjeta abre su vertical', async () => {
    const data = fixture('recommendations')
    const [row] = data.rows
    data.rows = [
      row,
      {
        ...row,
        concept: 'helados',
        concept_label: undefined, // sin el nombre de la API, el título sale del id
        prototype_vertical: 'grocery',
        vertical: 'supermercado',
        reason: 'Por tu interés en 🍫 chocolate',
      },
      {
        ...row,
        concept: 'snacks-salados',
        concept_label: 'Snacks salados',
        prototype_vertical: 'liquor',
        vertical: 'licores',
      },
      { ...row, concept: 'jugos', concept_label: 'Jugos', prototype_vertical: 'restaurants', vertical: 'restaurantes' },
    ]
    stubCatalog({ '/recommendations': data })
    const push = vi.fn()
    await renderPanel({ push })

    const cards = document.querySelectorAll('.discover-card')
    expect(cards).toHaveLength(3)
    expect(cards[0].textContent).toContain('Bebidas gaseosas en Express') // el nombre de la taxonomía (ui C1)
    expect(cards[1].textContent).toContain('Helados en Súper')
    fireEvent.click(cards[1])
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith(...routeForScreen('grocery'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('¿Con qué acompaño…?', () => {
  const dropBeer = async () => {
    fireEvent.click(screen.getByText('arrastrar'))
    await runUntilIdle()
  }

  test('arrastrar un producto a Mochi muestra su complemento de la API', async () => {
    const fetchMock = stubCatalog({ 'POST /agent/offer': fixture('agent-offer-carrito') })
    await renderPanel()
    await dropBeer()

    expect(api.ask).not.toHaveBeenCalled()
    const call = fetchMock.mock.calls.find(([url]) => url.includes('/agent/offer'))
    expect(JSON.parse(call[1].body)).toMatchObject({
      moment: 'carrito',
      context: { product: { entity_type: 'catalog_item', entity_id: '94001' } },
    })
    expect(screen.getByText(`Elegiste "${askAbout(BEER)}"`)).toBeTruthy()
    expect(bubbles()).toContain('Para completar tu pedido: snacks salados, en Express.')
    fireEvent.click(screen.getByLabelText('Agregar Papas fritas clásicas 180 g (prueba)'))
    expect(tracked('suggestion_accepted')).toContainEqual(
      expect.objectContaining({ concept_id: 'snacks-salados', origin: 'agent-carrito' }),
    )
  })

  test('the offer has ¿Por qué?', async () => {
    stubCatalog({ 'POST /agent/offer': fixture('agent-offer-carrito') })
    await renderPanel()
    await dropBeer()
    await runUntilIdle()
    fireEvent.click(screen.getByRole('button', { name: '¿Por qué?' }))
    expect(screen.getByText(fixture('agent-offer-carrito').reason.text)).toBeTruthy()
  })

  test('sin una oferta (204), Mochi dice que no se le ocurre nada', async () => {
    stubCatalog({ 'POST /agent/offer': 204 })
    await renderPanel()
    await dropBeer()
    expect(bubbles()).toContain('No se me ocurre nada para acompañar eso')
  })

  test('si la API no contesta, Sin conexión y Reintentar vuelve a pedir la oferta', async () => {
    let online = false
    stubCatalog({ 'POST /agent/offer': () => (online ? fixture('agent-offer-carrito') : 'offline') })
    await renderPanel()
    await dropBeer()
    expect(bubbles()).toContain('Sin conexión')

    online = true
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()
    expect(bubbles()).toContain('Para completar tu pedido: snacks salados, en Express.')
  })
})

describe('"¿Qué puedo probar?" (una oferta pedida desde fuera)', () => {
  const askToTry = async () => {
    fireEvent.click(screen.getByText('qué puedo probar'))
    await runUntilIdle()
  }

  test('muestra la vertical por probar de la API, sin pasar por una pregunta al agente', async () => {
    const push = vi.fn()
    const fetchMock = stubCatalog({ 'POST /agent/offer': fixture('agent-offer-vertical-por-probar') })
    await renderPanel({ push })
    await askToTry()

    expect(api.ask).not.toHaveBeenCalled()
    const call = fetchMock.mock.calls.find(([url]) => url.includes('/agent/offer'))
    expect(JSON.parse(call[1].body)).toMatchObject({ moment: 'vertical_por_probar', context: {} })
    expect(screen.getByText('Elegiste "Muéstrame algo nuevo para probar"')).toBeTruthy()
    const made = fixture('agent-offer-vertical-por-probar')
    expect(bubbles()).toContain(made.text)
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + made.actions[0].label) }))
    expect(push).toHaveBeenCalledWith(...routeForScreen(made.actions[0].route[0]))
    // Abrir su vertical cuenta como abrirla desde la oferta (el panel cuenta las abiertas por momento).
    expect(tracked('vertical_open')).toEqual([
      {
        vertical: made.vertical,
        surface: 'agent',
        origin: 'agent-vertical_por_probar',
        request_id: 'contrato-agent-offer-vertical-por-probar',
      },
    ])
  })

  test('el paso a RappiFavor no trae productos: su texto, su acción a su pantalla y el servicio ofrecido y abierto', async () => {
    const push = vi.fn()
    const made = fixture('agent-offer-vertical-por-probar-servicio')
    stubCatalog({ 'POST /agent/offer': made })
    await renderPanel({ push })
    await askToTry()

    expect(made.products).toEqual([])
    expect(bubbles()).toContain(made.text)
    // Con el sobre de la oferta: el buscador, el momento y su respuesta.
    expect(tracked('service_shown')).toEqual([
      expect.objectContaining({
        surface: 'agent',
        origin: 'agent-vertical_por_probar',
        payload: { servicio: 'rappifavor' },
      }),
    ])
    fireEvent.click(screen.getByRole('button', { name: /^Abrir RappiFavor/ }))
    expect(tracked('service_opened')).toEqual([
      expect.objectContaining({
        surface: 'agent',
        origin: 'agent-vertical_por_probar',
        payload: { servicio: 'rappifavor' },
      }),
    ])
    expect(tracked('vertical_open')).toEqual([]) // un servicio no es una vertical: ya deja service_opened
    expect(push).toHaveBeenCalledWith('favor', undefined)
  })

  test('sin una oferta (204) lo dice, y si la API no contesta, Sin conexión y Reintentar', async () => {
    let online = false
    stubCatalog({
      'POST /agent/offer': () => (online ? 204 : 'offline'),
    })
    await renderPanel()
    await askToTry()
    expect(bubbles()).toContain('Sin conexión')

    online = true
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await runUntilIdle()
    expect(bubbles()).toContain('No se me ocurre nada nuevo para probar')
  })
})

describe('servicios sin catálogo', () => {
  test('RappiTravel queda registrado como ofrecido y abierto, y su gancho con su origen', async () => {
    const push = vi.fn()
    api.ask.mockResolvedValueOnce({
      text: 'Para eso está ✈️ RappiTravel',
      products: [],
      service: 'rappitravel',
      actions: [{ label: 'Abrir RappiTravel', route: ['travel'], service: 'rappitravel' }],
      suggestion: {
        concept: 'dermocosmetica',
        vertical: 'farmacia',
        reason: 'Para tu viaje ✈️',
        question: '¿Llevas protector solar?',
        products: [],
      },
    })
    await renderPanel({ push })
    say('me voy de vacaciones')
    await runUntilIdle()

    expect(tracked('service_shown')).toEqual([
      expect.objectContaining({ surface: 'agent', payload: { servicio: 'rappitravel' } }),
    ])
    expect(tracked('suggestion_shown')).toContainEqual({
      concept_id: 'dermocosmetica',
      vertical: 'farmacia',
      surface: 'agent',
      origin: 'rappitravel',
    })

    fireEvent.click(screen.getByText('Abrir RappiTravel →'))
    await runUntilIdle()
    expect(tracked('service_opened')).toEqual([
      expect.objectContaining({ surface: 'agent', payload: { servicio: 'rappitravel' } }),
    ])
    expect(push).toHaveBeenCalledWith('travel', undefined)
  })
})

describe('sugerencias mostradas', () => {
  test('la misma sugerencia mostrada dos veces en la pestaña cuenta una sola vez para el panel', async () => {
    api.ask.mockResolvedValue(apiAnswer('Aquí tienes cervezas', 'helados'))
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    say('otra cerveza')
    await runUntilIdle()
    const shown = events.track.mock.calls.filter(
      ([name, f]) => name === 'suggestion_shown' && f.concept_id === 'helados',
    )
    expect(shown).toHaveLength(1)
  })
})

describe('aceptar una sugerencia de la API', () => {
  test('la pregunta y el "+" cuentan la mostrada una sola vez, aunque la vertical llegue como código del backend y como id del prototipo', async () => {
    api.ask.mockResolvedValueOnce({
      text: 'Mira estas hamburguesas',
      products: [],
      suggestion: {
        // Concepto propio de este test: lo mostrado se recuerda en la pestaña y otros tests ya usaron "gaseosas".
        concept: 'jugos',
        vertical: 'licores', // el código del backend, como lo deja toMessage en la sugerencia
        prototype_vertical: 'liquor',
        reason: 'Porque llevas 🍔 hamburguesa',
        question: '¿Te tinca sumar jugos?',
        products: [
          {
            id: 'cat-1',
            entity_type: 'catalog_item',
            entity_id: '1',
            name: 'Jugo de naranja 1 L',
            price: '$1.990',
            store: 'Botillería',
            vertical: 'licores',
            concept: 'jugos',
          },
        ],
      },
    })
    await renderPanel()
    say('una hamburguesa')
    await runUntilIdle()

    fireEvent.click(screen.getByLabelText('Agregar Jugo de naranja 1 L'))
    expect(tracked('suggestion_shown')).toHaveLength(1)
    expect(tracked('suggestion_accepted')).toHaveLength(1)
    expect(tracked('suggestion_accepted')[0]).toMatchObject({ concept_id: 'jugos', origin: 'agent-ask' })
  })
})

describe('conversación', () => {
  const BEERS = {
    text: 'Mira estas cervezas',
    vertical: 'licores',
    intent: { query: 'cerveza', concepts: ['cerveza'], follow_up: false },
    products: [{ id: 'cat-1', entity_type: 'catalog_item', entity_id: '1', name: 'Escudo', price: '$1.290' }],
    conversation: {
      query: 'cerveza',
      concepts: ['cerveza'],
      occasion: null,
      vertical: 'licores',
      price_max: null,
      people: null,
      order: null,
      symptom: false,
      product_ids: ['1'],
    },
  }
  const CHEAPER = { ...BEERS, text: 'Lo más barato de cerveza', intent: { ...BEERS.intent, follow_up: true } }

  test('el mensaje siguiente lleva, tal cual, el `conversation` de la respuesta anterior', async () => {
    api.ask.mockResolvedValueOnce(BEERS)
    api.ask.mockResolvedValueOnce({ text: 'Las más baratas', products: [] })
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    say('más barata')
    await runUntilIdle()

    expect(api.ask.mock.calls[0][0].previous).toBeUndefined()
    expect(api.ask.mock.calls[1][0].previous).toEqual(BEERS.conversation)
  })

  test('una respuesta que no se sigue (un saludo) no borra el pedido de antes', async () => {
    api.ask.mockResolvedValueOnce(BEERS)
    api.ask.mockResolvedValueOnce({ text: '¡De nada!', products: [], conversation: null })
    api.ask.mockResolvedValueOnce(CHEAPER)
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    say('gracias')
    await runUntilIdle()
    say('más barata')
    await runUntilIdle()
    expect(api.ask.mock.calls[2][0].previous).toEqual(BEERS.conversation)
  })

  test('bajo la respuesta, chips para refinarla y ningún campo para escribirle a Mochi', async () => {
    api.ask.mockResolvedValue(CHEAPER)
    api.ask.mockResolvedValueOnce(BEERS)
    await renderPanel()
    say('cerveza')
    await runUntilIdle()

    // La única entrada de texto es el buscador de siempre
    const dialog = screen.getByRole('dialog', { name: 'Buscador con Mochi' })
    expect([...dialog.querySelectorAll('input, textarea, [contenteditable]')]).toEqual([
      screen.getByLabelText('Buscar en Rappi'),
    ])
    expect(screen.queryByText(/Sigue con Mochi/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Más barato' }))
    await runUntilIdle()
    // El chip manda la frase que el seguimiento de la API ya entiende, con el turno anterior: no se escribe nada
    expect(api.ask.mock.calls[1][0]).toMatchObject({ message: 'más barato', previous: BEERS.conversation })
    expect(screen.getByText('Elegiste "cerveza" · "más barato"')).toBeTruthy()
    expect(tracked('search')).toEqual([])
  })

  test('en restaurantes, "Sin carne" refina con un toque; si ya no lleva carne, no se ofrece', async () => {
    const pizza = { ...BEERS.conversation, query: 'pizza', concepts: ['pizza'], vertical: 'restaurantes' }
    api.ask.mockResolvedValueOnce({
      ...BEERS,
      text: 'Mira estas pizzas',
      vertical: 'restaurantes',
      conversation: pizza,
    })
    api.ask.mockResolvedValueOnce({
      ...BEERS,
      text: 'Mira estas pizzas sin carne',
      conversation: { ...pizza, query: 'pizza sin carne' },
    })
    await renderPanel()
    say('pizza')
    await runUntilIdle()
    fireEvent.click(screen.getByRole('button', { name: 'Sin carne' }))
    await runUntilIdle()
    expect(api.ask.mock.calls[1][0]).toMatchObject({ message: 'sin carne', previous: pizza })
    expect(screen.queryByRole('button', { name: 'Sin carne' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Otra opción' })).toBeTruthy()
  })

  test('fuera de restaurantes no hay "Sin carne"', async () => {
    api.ask.mockResolvedValueOnce(BEERS)
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    expect(screen.queryByRole('button', { name: 'Sin carne' })).toBeNull()
  })

  test('ya ordenado por precio no ofrece "Más barato"; "Otra opción" sí', async () => {
    api.ask.mockResolvedValueOnce({ ...CHEAPER, conversation: { ...BEERS.conversation, order: 'barato' } })
    await renderPanel()
    say('cerveza barata')
    await runUntilIdle()
    expect(screen.queryByRole('button', { name: 'Más barato' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Otra opción' })).toBeTruthy()
  })

  test('con personas o una ocasión, "Para N personas" suma dos', async () => {
    const asado = { ...BEERS.conversation, concepts: ['carnes'], occasion: 'asado', people: 6 }
    api.ask.mockResolvedValueOnce({ ...BEERS, text: 'Mira estas opciones de asado', conversation: asado })
    api.ask.mockResolvedValueOnce(CHEAPER)
    await renderPanel()
    say('¿qué llevo para un asado de 6?')
    await runUntilIdle()
    fireEvent.click(screen.getByRole('button', { name: 'Para 8 personas' }))
    await runUntilIdle()
    expect(api.ask.mock.calls[1][0].message).toBe('para 8 personas')
  })

  test('lo dicho en la conversación queda arriba de la respuesta; un tema nuevo empieza de nuevo', async () => {
    api.ask.mockResolvedValueOnce(BEERS)
    api.ask.mockResolvedValueOnce(CHEAPER)
    api.ask.mockResolvedValueOnce({ ...BEERS, text: 'Mira estos pañales' })
    await renderPanel()
    say('cerveza')
    await runUntilIdle()
    say('más barata')
    await runUntilIdle()
    expect(screen.getByText('Elegiste "cerveza" · "más barata"')).toBeTruthy()
    say('pañales')
    await runUntilIdle()
    expect(screen.getByText('Elegiste "pañales"')).toBeTruthy()
  })

  test('bajo una respuesta de salud no hay chips para refinarla ni campo', async () => {
    api.ask.mockResolvedValueOnce({
      ...BEERS,
      text: 'Mira estas opciones de medicamentos',
      intent: { ...BEERS.intent, symptom: true },
      conversation: { ...BEERS.conversation, symptom: true },
    })
    await renderPanel()
    say('algo para el resfrío')
    await runUntilIdle()
    expect(screen.queryByRole('button', { name: 'Más barato' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Otra opción' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Refinar' })).toBeNull()
  })
})

describe('volver a Mochi desde una tienda', () => {
  test('abrir una tienda apila la pantalla y, al volver, el panel se reabre con la búsqueda que tenía', async () => {
    const push = vi.fn(() => window.history.pushState({ nav: 'store' }, '')) // como useNavigation.push
    await renderPanel({ push })
    const assistantEntry = window.history.state
    expect(assistantEntry.assistant).toBe(true)

    const input = screen.getByLabelText('Buscar en Rappi')
    fireEvent.change(input, { target: { value: 'cerveza' } })
    await runUntilIdle()
    fireEvent.click(screen.getByText('Cerveza negra botella 330 cc (prueba)')) // la hoja del producto
    fireEvent.click(document.querySelector('.product-sheet-store')) // "Ver tienda"
    expect(push).toHaveBeenCalledWith(
      'store',
      expect.objectContaining({ store: expect.objectContaining({ id: 9401 }), item: expect.anything() }),
    )
    // La tienda se apila encima (sin replace) de la entrada del asistente, que guarda su búsqueda (en la de la hoja).
    expect(window.history.state).toEqual({ nav: 'store' })
    await runUntilIdle()
    expect(screen.queryByRole('dialog')).toBeNull()

    // Gesto volver desde la tienda: el navegador vuelve a la entrada del asistente (la de la hoja, que se salta después).
    act(() => window.history.back())
    await runUntilIdle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByLabelText('Buscar en Rappi').value).toBe('cerveza')
    expect(window.history.state).toEqual(assistantEntry) // la entrada de la hoja cerrada quedó atrás
  })
})

describe('barra del carrito dentro del panel', () => {
  test('con productos en el carro el panel deja espacio abajo para la barra', async () => {
    await renderPanel()
    expect(document.querySelector('.assistant.has-cart')).toBeNull()
    fireEvent.change(screen.getByLabelText('Buscar en Rappi'), { target: { value: 'cerveza' } })
    await runUntilIdle()
    fireEvent.click(screen.getAllByLabelText(/^Agregar /)[0])
    expect(document.querySelector('.assistant.has-cart')).toBeTruthy()
  })
})

// Lo de abajo del saludo no debe moverse mientras el panel carga (los "escribiendo…" miden menos que el saludo y su
// "Para ti"): espera sin verse hasta el saludo y aparece con él, ya en su lugar.
describe('al abrir, nada se mueve', () => {
  test('hasta el saludo, lo de abajo de "escribiendo…" espera sin verse y aparece con él', async () => {
    stubCatalog({ '/recommendations': { slow: 1000, body: fixture('recommendations') } })
    await renderPanel({ settle: false })
    await advance(600)
    const panel = screen.getByRole('dialog')
    expect(document.querySelector('.agent-msg-typing')).toBeTruthy()
    expect(panel.classList.contains('is-waiting')).toBe(true)

    await runUntilIdle()
    expect(bubbles()[0]).toMatch(/Soy Mochi/)
    expect(panel.classList.contains('is-waiting')).toBe(false)
  })

  test('los resultados de una búsqueda no esperan el saludo', async () => {
    stubCatalog({ '/recommendations': { slow: 1000, body: fixture('recommendations') } })
    await renderPanel({ open: 'búsqueda', settle: false })
    await advance(100)
    expect(document.querySelector('.agent-msg-typing')).toBeNull() // con búsqueda no se ve la franja de Mochi
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(false)
  })

  test('el saludo espera también lo aprendido: "Aprendiendo de ti" aparece con él', async () => {
    api.profile.mockReturnValue(
      new Promise((resolve) =>
        setTimeout(() => resolve({ interests: [{ concept: 'pizza', label: '🍕 Pizza' }] }), 1500),
      ),
    )
    await renderPanel({ settle: false })
    await advance(1000)
    expect(document.querySelector('.agent-msg-typing')).toBeTruthy()
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(true)

    await runUntilIdle()
    expect(bubbles()[0]).toMatch(/Soy Mochi/)
    expect(screen.getByText('🍕 Pizza')).toBeTruthy()
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(false)
  })

  test('si lo aprendido tarda más que el tope, el saludo sale igual con "Para ti" si ya llegó', async () => {
    const data = fixture('recommendations')
    data.rows = data.rows.slice(0, 1)
    data.rows[0].concept = 'jugos-tope' // propio: lo mostrado se recuerda en la pestaña
    stubCatalog({ '/recommendations': data })
    api.profile.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve({ interests: [] }), 8000)))
    await renderPanel({ settle: false })
    for (let ms = 0; ms < 5000; ms += 250) await advance(250) // el tope del saludo son 3 s; después se escribe
    expect(bubbles()[0]).toMatch(/Soy Mochi/)
    expect(document.querySelector('.agent-msg-products')).not.toBeNull()
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(false)
  })

  test('el saludo espera también el perfil de gusto: el perfil, el saludo con su gusto y la escalera aparecen juntos', async () => {
    // Conceptos propios: lo mostrado se recuerda en la pestaña y los tests del perfil cuentan los de la fixture.
    const ladder = fixture('agent-offer-perfil')
    for (const step of ladder.escalera)
      for (const product of step.products) product.concept = `${product.concept}-espera`
    stubCatalog({
      'GET /profile/*': fixture('profile-gustos'),
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? { slow: 1500, body: ladder } : 204),
    })
    await renderPanel({ settle: false })
    await advance(1000)
    expect(document.querySelector('.agent-msg-typing')).toBeTruthy()
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(true)

    await runUntilIdle()
    expect(bubbles()[0]).toMatch(/^¡Hola de nuevo! 🧡 Veo que te gusta lo asiático 🥢/)
    expect(screen.getByRole('region', { name: 'Tu perfil' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Para ti en otras verticales' })).toBeTruthy()
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(false)
  })

  test('con perfil de gusto, el saludo no espera "Para ti": no lo muestra', async () => {
    const ladder = fixture('agent-offer-perfil')
    for (const step of ladder.escalera)
      for (const product of step.products) product.concept = `${product.concept}-sin-para-ti`
    stubCatalog({
      'GET /profile/*': fixture('profile-gustos'),
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? ladder : 204),
      '/recommendations': { slow: 2900, body: fixture('recommendations') }, // justo bajo el tope de 3 s
    })
    await renderPanel({ settle: false })
    for (let ms = 0; ms < 1500; ms += 250) await advance(250) // "Para ti" sigue en camino
    expect(bubbles()[0]).toMatch(/^¡Hola de nuevo! 🧡/)
    expect(screen.getByRole('dialog').classList.contains('is-waiting')).toBe(false)
  })
})

describe('perfil de gusto', () => {
  const offers = () => tracked('suggestion_shown').filter((fields) => fields.origin === 'agent-perfil')

  test('con un perfil activo, muestra el perfil, su escalera de verticales con productos y la idea para RappiTravel', async () => {
    const push = vi.fn()
    const fetchMock = stubCatalog({
      'GET /profile/*': fixture('profile-gustos'),
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? fixture('agent-offer-perfil') : 204),
    })
    await renderPanel({ push })

    const card = screen.getByRole('region', { name: 'Tu perfil' })
    expect(card.textContent).toContain('Amante de lo asiático')
    expect(card.textContent).toContain('nivel medio')
    expect(card.textContent).toContain('Pediste 🍣 sushi 2 veces')
    // Pide la escalera del perfil principal, como esta persona.
    const asked = fetchMock.mock.calls.find(
      ([url, init]) => url.endsWith('/agent/offer') && init.body.includes('perfil'),
    )
    expect(JSON.parse(asked[1].body)).toMatchObject({ moment: 'perfil', context: { perfil: 'asiatico' } })

    const ladder = screen.getByRole('region', { name: 'Para ti en otras verticales' })
    const steps = [...ladder.querySelectorAll('.taste-step')].map((step) => step.getAttribute('aria-label'))
    expect(steps).toEqual([
      '1. Restaurantes',
      '2. Turbo',
      '3. Express',
      '4. Súper',
      '5. Chocolatería',
      '6. RappiTravel',
    ])
    expect(ladder.textContent).toContain('Roll salmón palta 10 piezas (prueba)')
    expect(ladder.textContent).toContain('Idea para RappiTravel')
    expect(ladder.textContent).toContain('¿Y si un día vas a Japón?')
    // Cada peldaño cuenta como sugerencia mostrada de Mochi.
    expect(offers().map((fields) => fields.concept_id)).toEqual([
      'sushi',
      'despensa-asiatica',
      'snacks-asiaticos',
      'bebidas-asiaticas',
      'chocolates',
    ])

    fireEvent.click(screen.getByText('Ver Súper ›'))
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith(...routeForScreen('grocery'))
  })

  const withTaste = (routes = {}) =>
    stubCatalog({
      'GET /profile/*': (req) =>
        req.path.endsWith('/gustos')
          ? fixture('profile-gustos')
          : req.path.endsWith('/preferencias')
            ? fixture('profile-preferencias')
            : req.path.endsWith('/autonomia')
              ? fixture('profile-autonomia')
              : undefined,
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? fixture('agent-offer-perfil') : 204),
      ...routes,
    })

  test('con perfil de gusto: Mochi, el perfil, el saludo con su gusto y la escalera, todo en la tarjeta', async () => {
    withTaste()
    await renderPanel()

    const card = document.querySelector('.agent-card')
    expect(card.querySelector('.agent-card-head').textContent).toContain('Tu asistente Rappi')
    // Un solo saludo, corto y sin "Para ti" debajo: la escalera va justo después.
    expect(bubbles()).toEqual([
      '¡Hola de nuevo! 🧡 Veo que te gusta lo asiático 🥢 Te armé ideas en otras verticales 👇',
    ])
    expect(card.querySelector('.agent-msg-products')).toBeNull()
    const order = [
      '.taste-card',
      '.agent-msg-bubble',
      '.taste-ladder',
      '.agent-more',
      '.agent-picks',
      '.agent-ai-notice',
    ].map((selector) => card.querySelector(selector))
    expect(order.every(Boolean)).toBe(true)
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // El perfil ya dice lo aprendido; "Olvidar" va en su tarjeta, una sola vez.
    expect(screen.queryByText('Aprendiendo de ti:')).toBeNull()
    expect(screen.queryByText('Puedo ayudarte a:')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Olvidar' })).toHaveLength(1)
    expect(card.querySelector('.taste-card .taste-forget')).toBeTruthy()
  })

  test('"Olvidar" en la tarjeta del perfil pide la misma confirmación', async () => {
    withTaste()
    await renderPanel()
    fireEvent.click(document.querySelector('.taste-forget'))
    const sheet = screen.getByRole('dialog', { name: 'Borrar mis datos' })
    expect(within(sheet).getByText('Sí, borrar')).toBeTruthy()
    expect(api.forget).not.toHaveBeenCalled()
  })

  test('"¿Por qué?" muestra lo que contó: pedidos y búsquedas por concepto, con su nombre', async () => {
    withTaste()
    await renderPanel()
    const toggle = screen.getByRole('button', { name: /¿Por qué\?/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.taste-why')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const items = [...document.querySelectorAll('.taste-why li')].map((li) => li.textContent)
    // Los segmentos de la basis no se listan, y cada concepto sale una vez.
    expect(items).toEqual(['🍣 Sushi · 2 pedidos', '🥡 Comida asiática · 1 búsqueda'])

    fireEvent.click(toggle)
    expect(document.querySelector('.taste-why')).toBeNull()
  })

  test('sin `gusto` (una muestra grabada antes), saluda como siempre y el perfil sigue', async () => {
    const { gusto, ...old } = fixture('profile-gustos').perfiles[0]
    expect(gusto).toBe('lo asiático')
    withTaste({
      'GET /profile/*': (req) => (req.path.endsWith('/gustos') ? { perfiles: [old] } : undefined),
    })
    await renderPanel()
    expect(bubbles()[0]).toMatch(/Soy Mochi/)
    expect(screen.getByRole('region', { name: 'Tu perfil' })).toBeTruthy()
  })

  test('debajo de la escalera, una fila con los atajos, "Mis preferencias" y "Pedir por mí", que siguen andando', async () => {
    const fetchMock = withTaste()
    await renderPanel()
    const row = document.querySelector('.agent-more')
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      '🔁 Repite lo de siempre',
      '🧺 Arma un kit',
      '✨ Algo para ti',
      'Mis preferencias',
      'Pedir por mí',
    ])

    fireEvent.click(within(row).getByRole('button', { name: 'Mis preferencias' }))
    await runUntilIdle()
    expect(screen.getByRole('dialog', { name: 'Mis preferencias' })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Pedir por mí' }))
    await runUntilIdle()
    expect(screen.getByRole('dialog', { name: 'Pedir por mí' })).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: '🔁 Repite lo de siempre' }))
    await runUntilIdle()
    const offered = fetchMock.mock.calls.filter(([url]) => url.endsWith('/agent/offer'))
    expect(JSON.parse(offered.at(-1)[1].body).moment).toBe('recompra')
    // La respuesta reemplaza al saludo (una sola burbuja, arriba de la escalera), con lo elegido encima.
    expect(bubbles()).toHaveLength(1)
    expect(document.querySelector('.agent-asked').textContent).toBe('Elegiste "Repite lo de siempre"')
    expect(
      document.querySelector('.agent-msg-bubble').compareDocumentPosition(document.querySelector('.taste-ladder')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  test('"Olvidar" quita el perfil del panel', async () => {
    stubCatalog({
      'GET /profile/*': fixture('profile-gustos'),
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? fixture('agent-offer-perfil') : 204),
    })
    await renderPanel()
    expect(screen.getByRole('region', { name: 'Tu perfil' })).toBeTruthy()
    await forget()
    expect(screen.queryByRole('region', { name: 'Tu perfil' })).toBeNull()
    expect(screen.queryByText('Para ti en otras verticales')).toBeNull()
  })

  test('sin perfil activo ni escalera de verticales, el panel queda como siempre', async () => {
    const fetchMock = stubCatalog({ 'GET /profile/*': { perfiles: [] }, 'POST /agent/offer': 204 })
    await renderPanel()
    expect(screen.queryByRole('region', { name: 'Tu perfil' })).toBeNull()
    expect(screen.queryByText('Para ti en otras verticales')).toBeNull()
    // Sin perfil no se pide la escalera de un perfil: se pide la de verticales.
    const moments = fetchMock.mock.calls
      .filter(([url]) => url.endsWith('/agent/offer'))
      .map(([, init]) => JSON.parse(init.body).moment)
    expect(moments).toEqual(['escalera'])
    expect(offers()).toEqual([])
  })

  test('si la API no responde los gustos, tampoco hay perfil', async () => {
    stubCatalog({ 'GET /profile/*': 'offline' })
    await renderPanel()
    expect(screen.queryByRole('region', { name: 'Tu perfil' })).toBeNull()
  })
})

describe('escalera de verticales (sin perfil de gusto)', () => {
  const shown = () => tracked('suggestion_shown').filter((fields) => fields.origin === 'agent-escalera')
  // Conceptos propios: lo mostrado se recuerda en la pestaña (una vez por concepto y origen).
  const ladderReply = (tag) => {
    const reply = fixture('agent-offer-escalera')
    for (const step of reply.escalera)
      for (const product of step.products) product.concept = `${product.concept}-${tag}`
    return reply
  }
  const withoutTaste = (reply, routes = {}) =>
    stubCatalog({
      'GET /profile/*': (req) => (req.path.endsWith('/gustos') ? { perfiles: [] } : undefined),
      'POST /agent/offer': (req) => (req.body.moment === 'escalera' ? reply : 204),
      ...routes,
    })

  test('quien no tiene perfil ve "Para ti en otras verticales" desde la primera visita, de Restaurantes a Turbo y después Retail', async () => {
    const push = vi.fn()
    const reply = ladderReply('primera')
    withoutTaste(reply)
    await renderPanel({ push })

    const ladder = screen.getByRole('region', { name: 'Para ti en otras verticales' })
    const steps = [...ladder.querySelectorAll('.taste-step')].map((step) => step.getAttribute('aria-label'))
    expect(steps.slice(0, 2)).toEqual(['1. Restaurantes', '2. Turbo'])
    expect(steps).toHaveLength(reply.escalera.length) // sin idea para RappiTravel: no hay perfil que la traiga
    expect(ladder.textContent).toContain(reply.escalera[0].products[0].name)
    // Sin perfil no hay tarjeta de perfil: "Olvidar" y lo aprendido siguen donde siempre, y los atajos debajo.
    expect(screen.queryByRole('region', { name: 'Tu perfil' })).toBeNull()
    expect(screen.getByText('Puedo ayudarte a:')).toBeTruthy()
    expect(
      ladder.compareDocumentPosition(screen.getByText('Puedo ayudarte a:')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // Cada producto cuenta como sugerencia mostrada, con su propio origen (no el del perfil).
    expect(shown().length).toBeGreaterThan(0)
    expect(tracked('suggestion_shown').some((fields) => fields.origin === 'agent-perfil')).toBe(false)

    fireEvent.click(screen.getByText('Ver Turbo ›'))
    await runUntilIdle()
    expect(push).toHaveBeenCalledWith(...routeForScreen('turbo'), undefined)
    expect(tracked('vertical_open').at(-1)).toMatchObject({ origin: 'agent-escalera' })
  })

  test('el texto es honesto: saluda como siempre y su "¿Por qué?" dice que sale de la escalera de verticales', async () => {
    withoutTaste(ladderReply('honesto'), { '/recommendations': fixture('recommendations') })
    await renderPanel()

    expect(bubbles()).toHaveLength(1)
    expect(bubbles()[0]).toMatch(/Soy Mochi/)
    // Sin "Para ti" en el saludo: la escalera va debajo y su primer peldaño ya muestra lo de restaurantes.
    expect(document.querySelector('.agent-msg-products')).toBeNull()
    const ladder = screen.getByRole('region', { name: 'Para ti en otras verticales' })
    const said = () => document.querySelector('.agent-card').textContent.toLowerCase()
    for (const words of ['te gusta', 'por tu gusto', 'tu perfil']) expect(said()).not.toContain(words)

    const toggle = within(ladder).getByRole('button', { name: '¿Por qué?' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    const why = ladder.querySelector('.offer-why-text').textContent
    expect(why).toMatch(/^Todavía no conozco tus gustos, así que esto sigue la escalera de verticales/)
    expect(why).toContain('tabla de combinaciones de Rappi')
    expect(why).toContain('supuesto propio')
    expect(tracked('offer_why_open').at(-1)).toMatchObject({ origin: 'agent-escalera' })
    for (const words of ['te gusta', 'por tu gusto']) expect(said()).not.toContain(words)
  })

  test('con perfil se ve la escalera del perfil, sin "¿Por qué?" propio, y no se pide la de verticales', async () => {
    const fetchMock = stubCatalog({
      'GET /profile/*': (req) => (req.path.endsWith('/gustos') ? fixture('profile-gustos') : undefined),
      'POST /agent/offer': (req) => (req.body.moment === 'perfil' ? fixture('agent-offer-perfil') : 204),
    })
    await renderPanel()
    const ladder = screen.getByRole('region', { name: 'Para ti en otras verticales' })
    expect(ladder.querySelector('.offer-why')).toBeNull()
    const moments = fetchMock.mock.calls
      .filter(([url]) => url.endsWith('/agent/offer'))
      .map(([, init]) => JSON.parse(init.body).moment)
    expect(moments).not.toContain('escalera')
  })

  test('"Algo para ti" sin perfil sigue siendo lo que Mochi recomienda, no la escalera', async () => {
    withoutTaste(ladderReply('algo'))
    api.ask.mockResolvedValue(apiAnswer('Te recomiendo esto'))
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '✨ Algo para ti' }))
    await runUntilIdle()
    expect(api.ask).toHaveBeenCalledWith(expect.objectContaining({ message: 'qué me recomiendas' }), expect.anything())
  })

  test('con Mochi apagado (el grupo de control) el buscador con Mochi no abre ni pide la escalera', async () => {
    const fetchMock = withoutTaste(ladderReply('control'))
    setAgentEnabled(false)
    try {
      await renderPanel()
      expect(screen.queryByRole('region', { name: 'Para ti en otras verticales' })).toBeNull()
      expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/agent/offer'))).toBe(false)
      expect(shown()).toEqual([])
    } finally {
      setAgentEnabled(true)
    }
  })

  test('"Olvidar" la quita del panel', async () => {
    withoutTaste(ladderReply('olvidar'))
    await renderPanel()
    expect(screen.getByRole('region', { name: 'Para ti en otras verticales' })).toBeTruthy()
    await forget()
    expect(screen.queryByRole('region', { name: 'Para ti en otras verticales' })).toBeNull()
  })
})
