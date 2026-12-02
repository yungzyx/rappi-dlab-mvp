import { describe, expect, test } from 'vitest'
import { basketsOf } from '../../api/orders'
import { fillLabel, fillMinimum, fillPreview, shortName } from './minimum'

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
  test('una tienda: lo que menos se pasa y, entre esos montos, la menor cantidad de unidades', () => {
    const [basket] = basketsOf([
      { product: PAN, qty: 1 },
      { product: LECHE, qty: 1 },
      { product: QUESO, qty: 1 },
    ])
    // $2.000: dos panes llegan justo; un queso ($4.000) sería una unidad menos, pero se pasa $2.000.
    expect(fillMinimum(basket, 2000)).toEqual({ adds: [{ product: PAN, units: 2 }], amount: 2000 })
    // $5.000: queso + pan llegan justo con 2 unidades (2 leches + 2 panes también, pero son 4; 5 panes, 5).
    const fill = fillMinimum(basket, 5000)
    expect(units(fill)).toEqual({ Queso: 1, 'Pan amasado': 1 })
    expect(fill.amount).toBe(5000)
    expect(fillLabel(fill)).toBe('Sumamos 1 Pan amasado y 1 Queso (+$5.000)')
  })

  test('no se pasa mucho del mínimo por sumar menos unidades', () => {
    const caro = product('caro', 'Pack de regalo', 25990)
    const barato = product('barato', 'Bebida', 1990)
    const [basket] = basketsOf([
      { product: caro, qty: 1 },
      { product: barato, qty: 1 },
    ])
    expect(fillMinimum(basket, 2500)).toEqual({ adds: [{ product: barato, units: 2 }], amount: 3980 })
  })

  test('el botón dice antes qué va a sumar, con el nombre corto', () => {
    const bilz = product('bilz', 'Bilz Bebida Gaseosa Sabor Frutal 1.5L', 1790)
    const [basket] = basketsOf([{ product: bilz, qty: 1 }])
    const fill = fillMinimum(basket, 6700)
    expect(fillPreview(fill)).toBe('Sumar 4 Bilz Bebida Gaseosa… (+$7.160)')
    expect(fillLabel(fill)).toBe('Sumamos 4 Bilz Bebida Gaseosa Sabor Frutal 1.5L (+$7.160)')
    expect(shortName('Pan amasado')).toBe('Pan amasado')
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
    // Sin ese tope (el de POST /orders: 99 por línea) da lo mismo: $7.000 justo.
    expect(fillMinimum(basket, 7000).amount).toBe(7000)
    // Con tope 4 el queso no sube y el pan, solo 3 unidades: $3.000 no llegan a $5.000.
    expect(fillMinimum(basket, 5000, 4)).toBeNull()
  })
})
