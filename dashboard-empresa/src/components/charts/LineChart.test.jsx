import { act, fireEvent, render } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { LineChart } from './LineChart.jsx'

const POINTS = [
  { date: '2026-10-05', value: 10 },
  { date: '2026-10-12', value: 20 },
  { date: '2026-10-19', value: 30 },
  { date: '2026-10-26', value: 40 },
]

// Sin ResizeObserver (jsdom) el gráfico mide 600 px: las semanas quedan en x = 44, 225, 407 y 588.
function renderChart() {
  const { container } = render(<LineChart points={POINTS} format={String} label="Pedidos" />)
  const plot = container.querySelector('.line-chart-plot')
  const readout = () => container.querySelector('.chart-readout').textContent
  return { plot, readout }
}

describe('LineChart', () => {
  test('a tap picks the week under the finger, and the reading stays after lifting it', async () => {
    const { plot, readout } = renderChart()
    expect(readout()).toBe('Semana del 26 oct: 40')

    await act(async () => fireEvent.pointerDown(plot, { clientX: 50, pointerType: 'touch' }))
    expect(readout()).toBe('Semana del 5 oct: 10')
    await act(async () => fireEvent.pointerUp(plot, { clientX: 50, pointerType: 'touch' }))
    await act(async () => fireEvent.pointerLeave(plot, { pointerType: 'touch' }))
    expect(readout()).toBe('Semana del 5 oct: 10')
  })

  test('sliding the finger moves the reading', async () => {
    const { plot, readout } = renderChart()
    await act(async () => fireEvent.pointerDown(plot, { clientX: 50, pointerType: 'touch' }))
    await act(async () => fireEvent.pointerMove(plot, { clientX: 400, pointerType: 'touch' }))
    expect(readout()).toBe('Semana del 19 oct: 30')
  })

  test('scrolling the page across the chart does not leave a random week picked', async () => {
    const { plot, readout } = renderChart()
    await act(async () => fireEvent.pointerDown(plot, { clientX: 50, pointerType: 'touch' }))
    await act(async () => fireEvent.pointerCancel(plot, { pointerType: 'touch' }))
    await act(async () => fireEvent.pointerLeave(plot, { pointerType: 'touch' }))
    expect(readout()).toBe('Semana del 26 oct: 40')
  })

  test('with the mouse, hovering reads a week and leaving goes back to the last complete one', async () => {
    const { plot, readout } = renderChart()
    await act(async () => fireEvent.pointerMove(plot, { clientX: 230, pointerType: 'mouse' }))
    expect(readout()).toBe('Semana del 12 oct: 20')
    await act(async () => fireEvent.pointerLeave(plot, { pointerType: 'mouse' }))
    expect(readout()).toBe('Semana del 26 oct: 40')
  })
})
