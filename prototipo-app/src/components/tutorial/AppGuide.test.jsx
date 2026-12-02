import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { AssistantProvider, useAssistant } from '../../state/AssistantContext'
import { CartProvider } from '../../state/CartContext'
import { DemoProvider } from '../../state/DemoContext'
import { ProfileProvider } from '../../state/ProfileContext'
import { setAgentEnabled } from '../../state/agentEnabled'
import { isAgentHidden, setAgentHidden } from '../../state/agentHidden'
import { GUIDE_KEY, beginSteps, completeStep, endGuide, skipStep, startGuide } from '../../state/tutorial'
import { ToastProvider } from '../Toast'
import AppGuide from './AppGuide'

const events = vi.hoisted(() => ({ track: vi.fn(), flush: async () => {}, clear: () => {}, settled: async () => {} }))
vi.mock('../../state/EventsContext', async (importOriginal) => ({
  ...(await importOriginal()),
  useEvents: () => events,
}))

// El buscador con Mochi, visto desde afuera (se lee después de cada render).
const seen = { current: null }
function Spy() {
  const value = useAssistant()
  useEffect(() => {
    seen.current = value
  })
  return null
}

function renderGuide({ screen: current = 'home', goHome = () => {} } = {}) {
  const tree = (name) => (
    <DemoProvider>
      <ProfileProvider>
        <AssistantProvider>
          <CartProvider>
            <ToastProvider>
              <Spy />
              <AppGuide screen={name} goHome={goHome} />
            </ToastProvider>
          </CartProvider>
        </AssistantProvider>
      </ProfileProvider>
    </DemoProvider>
  )
  const view = render(tree(current))
  return { ...view, at: (name) => view.rerender(tree(name)) }
}

const guide = () => JSON.parse(sessionStorage.getItem(GUIDE_KEY))

afterEach(() => {
  cleanup()
  act(() => endGuide())
  events.track.mockClear()
  localStorage.clear()
  sessionStorage.clear()
})

describe('la guía de la app', () => {
  test('sin guía no muestra nada', () => {
    renderGuide()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('la bienvenida tiene tres tarjetas; empezar da por leído el aviso de privacidad y abre el primer paso', () => {
    act(() => startGuide())
    renderGuide()
    expect(screen.getByRole('dialog', { name: 'Hola, soy Mochi' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    expect(screen.getByRole('dialog', { name: 'Te muestro lo mejor en 3 pasos' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    expect(screen.getByText(/identificador anónimo/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Empezar la guía' }))

    expect(localStorage.getItem('rappi-proto-privacy-seen')).not.toBeNull()
    expect(screen.getByRole('dialog', { name: 'Pídele algo a Mochi' })).toBeTruthy()
    expect(screen.getByText('Paso 1 de 3')).toBeTruthy()
  })

  test('"Saltar la guía" antes de leer el aviso sale de la guía sin darlo por leído', () => {
    act(() => startGuide())
    renderGuide()
    expect(screen.queryByRole('button', { name: 'Saltar' })).toBeNull() // dice que termina la guía entera
    fireEvent.click(screen.getByRole('button', { name: 'Saltar la guía' }))
    expect(guide()).toBeNull()
    expect(localStorage.getItem('rappi-proto-privacy-seen')).toBeNull()
  })

  test('probar la búsqueda abre el buscador con Mochi; la guía espera a que se cierre para celebrar', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Probar "algo para el bajón"' }))
    expect(seen.current.isOpen).toBe(true)
    expect(seen.current.session.suggest).toBe('algo para el bajón')

    act(() => completeStep('search'))
    expect(screen.queryByRole('dialog')).toBeNull() // dentro del buscador, solo un aviso
    expect(screen.getByRole('status').textContent).toMatch(/Le pediste algo a Mochi/)

    act(() => seen.current.close())
    expect(screen.getByRole('dialog', { name: '¡Bien! Le pediste algo a Mochi.' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    expect(screen.getByRole('dialog', { name: 'Arma un plan' })).toBeTruthy()
  })

  test('cada paso dice qué tocar: "Lo hago yo" pliega la tarjeta sin abrir nada (el atajo queda aparte)', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    expect(screen.getByText(/Toca el buscador de arriba/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Probar "algo para el bajón"' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Lo hago yo' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(seen.current.isOpen).toBe(false)
    expect(screen.getByRole('button', { name: /^Abrir la guía: paso 1 de 3/ })).toBeTruthy()
  })

  test('mientras el paso 1 señala el buscador, arrastrar fuera de la tarjeta no desplaza la Home; plegada, sí', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    const drag = (target) => {
      const event = new Event('touchmove', { bubbles: true, cancelable: true })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(drag(document.body)).toBe(true)
    expect(drag(screen.getByRole('dialog', { name: 'Pídele algo a Mochi' }).querySelector('p'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Lo hago yo' }))
    expect(drag(document.body)).toBe(false)
  })

  test('plegada queda una pestañita con el paso; al tocarla vuelve la tarjeta', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Plegar la guía' }))
    const handle = screen.getByRole('button', { name: 'Abrir la guía: paso 1 de 3, Pídele algo a Mochi' })
    expect(handle.textContent).toContain('Guía · 1/3')
    expect(document.activeElement).toBe(handle) // plegada a mano, el foco queda en la pestañita
    fireEvent.click(handle)
    expect(screen.getByRole('dialog', { name: 'Pídele algo a Mochi' })).toBeTruthy()
  })

  test('un "¡Bien!" no se pliega: Escape sigue al paso que falta', () => {
    act(() => {
      startGuide()
      beginSteps()
      completeStep('search')
    })
    renderGuide()
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Arma un plan' })).toBeTruthy()
  })

  test('dos toques seguidos en "Saltar paso" saltan uno solo', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Saltar paso' }))
    fireEvent.click(screen.getByRole('button', { name: 'Saltar paso' }))
    expect(guide().skipped).toEqual(['search'])
  })

  test('en el pago, el paso del pedido solo se pliega', () => {
    act(() => {
      startGuide()
      beginSteps()
      completeStep('search')
      completeStep('plan')
    })
    renderGuide({ screen: 'checkout' })
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Seguir con el pedido' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Corrida a la derecha: al centro quedaba pegada al título "Tu pedido"
    expect(screen.getByRole('button', { name: /^Abrir la guía: paso 3 de 3/ }).classList).toContain('is-right')
  })

  test('el paso del pedido nombra los botones de la app ("Ir a pagar", "Hacer pedido"), no "paga"', () => {
    act(() => {
      startGuide()
      beginSteps()
      completeStep('search')
      completeStep('plan')
    })
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    const card = screen.getByRole('dialog', { name: 'Pide y sigue tu pedido' })
    expect(card.textContent).toContain('"Hacer pedido"')
    expect(card.textContent).toContain('"Ir a pagar"')
    expect(card.textContent).not.toMatch(/\bpaga\b/)
    fireEvent.click(screen.getByRole('button', { name: 'Lo hago yo' }))
    expect(screen.getByRole('button', { name: /^Abrir la guía: paso 3 de 3/ }).classList).not.toContain('is-right')
  })

  test('si saltó los tres pasos, el final no lo felicita por lo que no hizo', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    act(() => {
      skipStep()
      skipStep()
      skipStep()
    })
    expect(screen.queryByRole('dialog', { name: /Ya sabes usar/ })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Cuando quieras, pídele algo a Mochi' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'vino para un asado' })).toBeTruthy()
  })

  test('si saltó los primeros y cumplió el último, no dice que hizo todos los pasos', () => {
    act(() => {
      startGuide()
      beginSteps()
      skipStep()
      skipStep()
      completeStep('order')
    })
    renderGuide()
    expect(screen.getByText('Era el último paso.')).toBeTruthy()
    expect(screen.queryByText('Ya hiciste todos los pasos.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Terminar' }))
    expect(screen.getByRole('dialog', { name: 'Cuando quieras, pídele algo a Mochi' })).toBeTruthy()
  })

  test('llegar al seguimiento cumple el pedido; al terminar, el final con ideas y "Explorar la app" la cierra', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    const view = renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Saltar paso' }))
    act(() => skipStep()) // un segundo después (dos toques seguidos saltan uno solo)
    expect(screen.getByRole('dialog', { name: 'Pide y sigue tu pedido' })).toBeTruthy()
    // Sin nada en el carro, lleva al plan
    expect(screen.getByRole('button', { name: 'Ir al plan' })).toBeTruthy()

    view.at('tracking')
    expect(screen.getByRole('dialog', { name: '¡Bien! Ya sabes pedir y seguir un pedido.' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Terminar' }))
    // Saltó dos pasos: el final no lo felicita
    expect(screen.getByRole('dialog', { name: 'Cuando quieras, pídele algo a Mochi' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'vino para un asado' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Explorar la app' }))
    expect(guide()).toBeNull()
  })

  test('una idea del final la busca con Mochi y cierra la guía', () => {
    act(() => {
      startGuide()
      beginSteps()
      completeStep('search')
      completeStep('plan')
      completeStep('order')
    })
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Terminar' }))
    expect(screen.getByRole('dialog', { name: '¡Listo! Ya sabes usar a Mochi' })).toBeTruthy() // hizo los tres
    fireEvent.click(screen.getByRole('button', { name: 'regalo para mi mamá' }))
    expect(guide()).toBeNull()
    expect(seen.current.session.suggest).toBe('regalo para mi mamá')
  })

  test('es de Mochi: en el grupo de control ("Mochi apagado") no se muestra ni lo trae de vuelta', () => {
    setAgentEnabled(false)
    setAgentHidden(true)
    act(() => startGuide())
    renderGuide()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(isAgentHidden()).toBe(true)
    expect(events.track).not.toHaveBeenCalled()
  })

  test('ocultar a Mochi durante los pasos termina la guía', () => {
    act(() => {
      startGuide()
      beginSteps()
    })
    renderGuide()
    act(() => setAgentHidden(true))
    expect(guide()).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('si Mochi estaba oculto en este navegador, la guía lo trae de vuelta y lo registra', () => {
    setAgentHidden(true)
    act(() => startGuide())
    renderGuide()
    expect(isAgentHidden()).toBe(false)
    expect(events.track).toHaveBeenCalledWith('agent_visibility', { origin: 'guia', payload: { visible: true } })
  })
})
