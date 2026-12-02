import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import Sheet from '../components/Sheet'
import { AssistantProvider, useAssistant } from '../state/AssistantContext'

// Lo que ve quien escucha `popstate` después de las hojas (la navegación, el buscador).
let seen = []
const listen = (event) => seen.push(event.state)

beforeEach(() => {
  seen = []
  window.history.replaceState({ nav: 'home' }, '', '/')
  window.history.pushState({ nav: 'store' }, '')
  window.addEventListener('popstate', listen)
})
afterEach(() => {
  cleanup()
  window.removeEventListener('popstate', listen)
})

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

// "Atrás" del navegador. Devuelve si les llegó a los demás que escuchan `popstate`.
async function back() {
  const before = seen.length
  act(() => window.history.back())
  await settle()
  return seen.length > before
}

function WithSheet({ name = 'Tu carro', initial = false, onClose = () => {}, children }) {
  const [open, setOpen] = useState(initial)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        abrir {name}
      </button>
      <Sheet
        open={open}
        title={name}
        onClose={() => {
          setOpen(false)
          onClose()
        }}
      >
        <button type="button" onClick={() => setOpen(false)}>
          listo {name}
        </button>
        {children}
      </Sheet>
    </>
  )
}

const isOpen = (name) =>
  document.querySelector(`[aria-label="${name}"]`)?.closest('.sheet-layer')?.classList.contains('is-open') === true

test('"atrás" cierra la hoja abierta y deja la pantalla de debajo', async () => {
  const onClose = vi.fn()
  render(<WithSheet onClose={onClose} />)
  fireEvent.click(screen.getByText('abrir Tu carro'))
  expect(window.history.state).toMatchObject({ nav: 'store', sheets: [expect.any(String)] })

  const reachedOthers = await back()
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(isOpen('Tu carro')).toBe(false)
  expect(window.history.state).toEqual({ nav: 'store' })
  // Solo cerró la hoja: la navegación no tiene nada que hacer.
  expect(reachedOthers).toBe(false)

  // El siguiente "atrás" ya es el de la pantalla.
  expect(await back()).toBe(true)
  expect(seen.at(-1)).toEqual({ nav: 'home' })
})

test('cerrar con su botón consume la entrada: el siguiente "atrás" es el de la pantalla', async () => {
  render(<WithSheet />)
  fireEvent.click(screen.getByText('abrir Tu carro'))
  fireEvent.click(screen.getByText('listo Tu carro'))
  await waitFor(() => expect(window.history.state).toEqual({ nav: 'store' }))
  expect(seen).toEqual([]) // el retroceso propio no les llega a los demás

  expect(await back()).toBe(true)
  expect(seen).toEqual([{ nav: 'home' }])
})

test('tocar fuera también consume la entrada', async () => {
  render(<WithSheet />)
  fireEvent.click(screen.getByText('abrir Tu carro'))
  fireEvent.click(screen.getByLabelText('Cerrar'))
  await waitFor(() => expect(window.history.state).toEqual({ nav: 'store' }))
  expect(seen).toEqual([])
})

test('dos hojas, una sobre otra: "atrás" cierra primero la de arriba', async () => {
  render(
    <WithSheet name="Tu carro">
      <WithSheet name="¿Vaciar?" />
    </WithSheet>,
  )
  fireEvent.click(screen.getByText('abrir Tu carro'))
  fireEvent.click(screen.getByText('abrir ¿Vaciar?'))
  expect(window.history.state.sheets).toHaveLength(2)

  await back()
  expect(isOpen('¿Vaciar?')).toBe(false)
  expect(isOpen('Tu carro')).toBe(true)
  await back()
  expect(isOpen('Tu carro')).toBe(false)
  expect(window.history.state).toEqual({ nav: 'store' })
  expect(seen).toEqual([])
})

test('una hoja que se cierra mientras se abre otra le deja su entrada', async () => {
  function Swap() {
    const [which, setWhich] = useState('edad')
    return (
      <>
        <Sheet open={which === 'edad'} onClose={() => setWhich(null)} title="Edad">
          <button type="button" onClick={() => setWhich('carro')}>
            seguir
          </button>
        </Sheet>
        <Sheet open={which === 'carro'} onClose={() => setWhich(null)} title="Carro" />
      </>
    )
  }
  render(<Swap />)
  fireEvent.click(screen.getByText('seguir'))
  await settle()
  expect(window.history.state.sheets).toHaveLength(1)
  expect(isOpen('Carro')).toBe(true)

  await back()
  expect(isOpen('Carro')).toBe(false)
  expect(window.history.state).toEqual({ nav: 'store' })
})

test('si la hoja abre una pantalla encima, su entrada se salta al volver', async () => {
  function OpensScreen() {
    const [open, setOpen] = useState(true)
    const goToStore = () => {
      setOpen(false)
      window.history.pushState({ nav: 'tienda' }, '') // como useNavigation.push
    }
    return (
      <Sheet open={open} onClose={() => setOpen(false)} title="Ficha">
        <button type="button" onClick={goToStore}>
          Ver tienda
        </button>
      </Sheet>
    )
  }
  render(<OpensScreen />)
  fireEvent.click(screen.getByText('Ver tienda'))
  await settle()
  expect(window.history.state).toEqual({ nav: 'tienda' })

  // Un solo "atrás" vuelve a la pantalla de debajo: la entrada de la ficha cerrada se salta.
  await back()
  await waitFor(() => expect(window.history.state).toEqual({ nav: 'store' }))
  // Los demás ven el aterrizaje en la entrada de la ficha (con el estado de debajo), no el salto propio.
  expect(seen).toHaveLength(1)
  expect(seen[0]).toMatchObject({ nav: 'store', sheets: [expect.any(String)] })
})

test('si otro retrocede en el mismo toque en que se cierra la hoja, no se retrocede dos veces', async () => {
  function ClosesAndGoesBack() {
    const [open, setOpen] = useState(true)
    const closeAndBack = () => {
      setOpen(false)
      window.history.back() // otro código que vuelve, en el mismo toque
    }
    return (
      <Sheet open={open} onClose={() => setOpen(false)} title="Ficha">
        <button type="button" onClick={closeAndBack}>
          volver
        </button>
      </Sheet>
    )
  }
  render(<ClosesAndGoesBack />)
  fireEvent.click(screen.getByText('volver'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 250))) // pasa el momento en que la hoja suelta su entrada
  expect(window.history.state).toEqual({ nav: 'store' })
})

test('una hoja con inHistory={false} no entra al historial', async () => {
  render(
    <Sheet open onClose={() => {}} title="¡Pedido creado!" inHistory={false}>
      <p>Estamos enviando tu pedido.</p>
    </Sheet>,
  )
  expect(window.history.state).toEqual({ nav: 'store' })
  // "Atrás" es el de la pantalla de debajo.
  expect(await back()).toBe(true)
  expect(seen).toEqual([{ nav: 'home' }])
})

// Como AssistantPanel: con el buscador abierto, si "atrás" deja una entrada sin él, se cierra.
function SearchLayer() {
  const assistant = useAssistant()
  const { isOpen: searching, close } = assistant
  useEffect(() => {
    if (!searching) return undefined
    const onPopState = (event) => {
      if (!event.state?.assistant) close({ viaHistory: true })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [searching, close])
  return (
    <>
      <button type="button" onClick={() => assistant.open()}>
        buscar
      </button>
      {searching && <p>buscador abierto</p>}
    </>
  )
}

test('hoja sobre el buscador: "atrás" cierra la hoja, después el buscador', async () => {
  render(
    <AssistantProvider>
      <SearchLayer />
      <WithSheet name="Ficha" />
    </AssistantProvider>,
  )
  fireEvent.click(screen.getByText('buscar'))
  fireEvent.click(screen.getByText('abrir Ficha'))
  expect(window.history.state).toMatchObject({ assistant: true, sheets: [expect.any(String)] })

  await back()
  expect(isOpen('Ficha')).toBe(false)
  expect(screen.getByText('buscador abierto')).toBeTruthy()

  await back()
  expect(screen.queryByText('buscador abierto')).toBeNull()
  expect(window.history.state).toEqual({ nav: 'store' })
})

test('si el entorno ya no tiene window cuando vence el temporizador, no falla (tests que terminan antes)', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    render(<WithSheet />)
    fireEvent.click(screen.getByText('abrir Tu carro'))
    fireEvent.click(screen.getByText('listo Tu carro'))
    vi.stubGlobal('window', undefined)
    // Vence el temporizador que consume la entrada de la hoja (RELEASE_MS, 100 ms).
    expect(() => vi.advanceTimersByTime(100)).not.toThrow()
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
