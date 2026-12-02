import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ToastProvider, useToast } from './Toast'

const GUIDE = '✓ Le pediste algo a Mochi. Cierra el buscador para seguir con la guía.'

function Show({ text }) {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast(text)}>
      avisar
    </button>
  )
}

const shown = () => screen.getByRole('status').classList.contains('is-visible')

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('el aviso', () => {
  test('uno corto dura 1,8 s', () => {
    render(
      <ToastProvider>
        <Show text="Agregado" />
      </ToastProvider>,
    )
    fireEvent.click(screen.getByText('avisar'))
    expect(shown()).toBe(true)
    act(() => vi.advanceTimersByTime(1900))
    expect(shown()).toBe(false)
  })

  test('uno largo (como el de la guía, que dice cómo seguir) dura unos 4 s', () => {
    render(
      <ToastProvider>
        <Show text={GUIDE} />
      </ToastProvider>,
    )
    fireEvent.click(screen.getByText('avisar'))
    act(() => vi.advanceTimersByTime(3500))
    expect(shown()).toBe(true)
    expect(screen.getByRole('status').textContent).toBe(GUIDE)
    act(() => vi.advanceTimersByTime(600))
    expect(shown()).toBe(false)
  })
})
