// "Completar el mínimo" del checkout: con qué unidades de lo que ya lleva una canasta llega a su compra mínima.
import { formatPrice, parsePrice } from '../../state/CartContext'

// El tope de unidades de una línea: el mismo que acepta POST /orders (rappi-ia api/app.py: qty ≤ 99).
export const MAX_LINE_QTY = 99

const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b))

/**
 * Las unidades que llevan la canasta (`basketsOf`) de `missing` a su mínimo, solo de productos que ya están en ella:
 * `{ adds: [{ product, units }], amount }`, con el menor monto extra (lo que menos se pasa) y, entre esos, la menor
 * cantidad de unidades. Cada línea queda en `maxQty` o menos. `null` si con los topes no alcanza.
 */
export function fillMinimum(basket, missing, maxQty = MAX_LINE_QTY) {
  if (missing <= 0) return { adds: [], amount: 0 }
  const options = basket.lines
    .map(({ product, qty }) => ({ product, price: parsePrice(product.price), room: Math.max(0, maxQty - qty) }))
    .filter((option) => option.price > 0 && option.room > 0)
  if (options.length === 0) return null

  // Los montos en pasos del máximo común divisor de los precios (en Chile, de a $10): la tabla queda chica.
  const step = options.reduce((acc, option) => gcd(acc, option.price), 0)
  const target = Math.ceil(missing / step)
  const sizes = options.map((option) => option.price / step)
  // El mejor monto queda bajo `target + el precio más alto`: si no, sacar una unidad igual llegaría.
  const limit = target + Math.max(...sizes)
  // Más unidades de un producto que las que llegan solas al mínimo nunca sirven.
  const caps = options.map((option, i) => Math.min(option.room, Math.ceil(target / sizes[i])))

  // table[i][s]: las menores unidades que suman exactamente s pasos con los primeros i productos.
  const table = [Array.from({ length: limit }, (_, s) => (s === 0 ? 0 : Infinity))]
  options.forEach((_, i) => {
    const prev = table[i]
    const next = prev.slice()
    for (let s = 0; s < limit; s++)
      for (let k = 1; k <= caps[i] && k * sizes[i] <= s; k++) next[s] = Math.min(next[s], prev[s - k * sizes[i]] + k)
    table.push(next)
  })

  const last = table[options.length]
  let sum = target
  while (sum < limit && last[sum] === Infinity) sum++
  if (sum === limit) return null

  // De vuelta: cuántas unidades de cada producto dan ese monto.
  const units = []
  let left = sum
  for (let i = options.length - 1; i >= 0; i--) {
    let k = 0
    while (table[i][left - k * sizes[i]] + k !== table[i + 1][left]) k++
    units[i] = k
    left -= k * sizes[i]
  }
  const adds = options.map((option, i) => ({ product: option.product, units: units[i] })).filter((add) => add.units > 0)
  return { adds, amount: sum * step }
}

/** Un nombre largo, cortado en una palabra: "Bilz Bebida Gaseosa…". */
export function shortName(name, max = 22) {
  if (name.length <= max) return name
  const cut = name.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`
}

const listOf = (adds, nameOf) => {
  const names = adds.map(({ product, units }) => `${units} ${nameOf(product.name)}`)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0]
}

/** Lo que va a sumar, en el botón: "Sumar 4 Bilz Bebida Gaseosa… (+$7.160)". */
export const fillPreview = ({ adds, amount }) => `Sumar ${listOf(adds, shortName)} (+${formatPrice(amount)})`

/** Lo que sumó: "Sumamos 2 Pan amasado (+$2.000)"; con más de un producto, "Sumamos 1 Pan amasado y 2 Leche (+$3.000)". */
export const fillLabel = ({ adds, amount }) => `Sumamos ${listOf(adds, (name) => name)} (+${formatPrice(amount)})`
