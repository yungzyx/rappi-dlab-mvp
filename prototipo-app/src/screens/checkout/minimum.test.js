import { describe, expect, test } from 'vitest'
import { basketsOf } from '../../api/orders'
import { fillLabel, fillMinimum } from './minimum'

const product = (id, name, price, storeId = 1) => ({
  id,
  name,
  price: `$${price.toLocaleString('es-CL')}`,
  storeId,
  store: `Tienda ${storeId}`,
  vertical: 'grocery',
})
const PAN = product('pan', 'Pan amasado', 1000)
const LECHE = product('leche', 'Leche', 1500)
const QUESO = product('queso', 'Queso', 4000)
const VINO = product('vino', 'Vino', 6000, 2)

const units = (fill) => Object.fromEntries(fill.adds.map(({ product: p, units: n }) => [p.name, n]))

describe('completar el mínimo', () => {
  test('una tienda: la menor cantidad de unidades y, entre esas, la que menos se pasa', () => {
    const [basket] = basketsOf([
      { product: PAN, qty: 1 },
      { product: LECHE, qty: 1 },
      { product: QUESO, qty: 1 },
    ])
    // $2.000: con una unidad solo llega el queso ($4.000); pan + leche se pasarían menos, pero son dos unidades.
    expect(fillMinimum(basket, 2000)).toEqual({ adds: [{ product: QUESO, units: 1 }], amount: 4000 })
    // $5.000: dos unidades; queso + pan ($5.000) justo, mejor que dos quesos ($8.000).
    const fill = fillMinimum(basket, 5000)
    expect(units(fill)).toEqual({ Queso: 1, 'Pan amasado': 1 })
    expect(fill.amount).toBe(5000)
    expect(fillLabel(fill)).toBe('Sumamos 1 Queso y 1 Pan amasado (+$5.000)')
  })

  test('dos tiendas: solo suma productos de la tienda que no llega', () => {
    const [first, second] = basketsOf([
      { product: PAN, qty: 2 },
      { product: VINO, qty: 1 },
    ])
    expect(second.store).toBe('Tienda 2')
    const fill = fillMinimum(first, 1800)
    expect(fill).toEqual({ adds: [{ product: PAN, units: 2 }], amount: 2000 })
    expect(fillLabel(fill)).toBe('Sumamos 2 Pan amasado (+$2.000)')
    expect(fillMinimum(second, 5600).adds).toEqual([{ product: VINO, units: 1 }])
  })

  test('si ya cumple, no suma nada', () => {
    const [basket] = basketsOf([{ product: PAN, qty: 1 }])
    expect(fillMinimum(basket, 0)).toEqual({ adds: [], amount: 0 })
  })

  test('respeta el tope de unidades por línea; si no alcanza, null', () => {
    const [basket] = basketsOf([
      { product: QUESO, qty: 4 },
      { product: PAN, qty: 1 },
    ])
    // Con tope 5, el queso solo sube una unidad; el resto va en pan.
    const fill = fillMinimum(basket, 7000, 5)
    expect(units(fill)).toEqual({ Queso: 1, 'Pan amasado': 3 })
    expect(fill.amount).toBe(7000)
    expect(fillMinimum(basket, 9000, 5)).toBeNull() // 1 queso + 4 pan = $8.000
    // El tope por defecto es el de POST /orders (99 por línea).
    expect(fillMinimum(basket, 7000).adds).toEqual([{ product: QUESO, units: 2 }])
  })
})
