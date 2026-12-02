// "Completar el mínimo" del checkout: con qué unidades de lo que ya lleva una canasta llega a su compra mínima.
import { formatPrice, parsePrice } from '../../state/CartContext'

// El tope de unidades de una línea: el mismo que acepta POST /orders (rappi-ia api/app.py: qty ≤ 99).
export const MAX_LINE_QTY = 99

/**
 * Las unidades que llevan la canasta (`basketsOf`) de `missing` a su mínimo, solo de productos que ya están en ella:
 * `{ adds: [{ product, units }], amount }`, con la menor cantidad de unidades extra y, entre esas, el menor monto. Cada
 * línea queda en `maxQty` o menos. `null` si con los topes no alcanza.
 */
export function fillMinimum(basket, missing, maxQty = MAX_LINE_QTY) {
  if (missing <= 0) return { adds: [], amount: 0 }
  const options = basket.lines
    .map(({ product, qty }) => ({ product, price: parsePrice(product.price), room: Math.max(0, maxQty - qty) }))
    .filter((option) => option.price > 0 && option.room > 0)
    .sort((a, b) => b.price - a.price)

  // Lo más que suman `left` unidades desde la opción `from` (las más caras primero).
  const most = (from, left) => {
    let total = 0
    for (let i = from; i < options.length && left > 0; i++) {
      const take = Math.min(left, options[i].room)
      total += take * options[i].price
      left -= take
    }
    return total
  }

  // La menor cantidad de unidades: con las más caras primero no hay otra combinación que llegue con menos.
  let units = 0
  while (most(0, units) < missing) {
    if (units >= options.reduce((sum, option) => sum + option.room, 0)) return null
    units++
  }

  // Con esas unidades, la combinación que se pasa por menos.
  const counts = options.map(() => 0)
  let best = null
  const search = (i, left, total) => {
    if (best && total >= best.amount) return
    if (total >= missing) {
      best = { amount: total, counts: [...counts] }
      return
    }
    if (i === options.length || left === 0 || total + most(i, left) < missing) return
    for (let n = Math.min(left, options[i].room); n >= 0; n--) {
      counts[i] = n
      search(i + 1, left - n, total + n * options[i].price)
    }
    counts[i] = 0
  }
  search(0, units, 0)

  const adds = options
    .map((option, i) => ({ product: option.product, units: best.counts[i] }))
    .filter((add) => add.units > 0)
  return { adds, amount: best.amount }
}

/** "Sumamos 2 Pan amasado (+$2.000)"; con más de un producto, "Sumamos 1 Pan amasado y 2 Leche (+$3.000)". */
export function fillLabel({ adds, amount }) {
  const names = adds.map(({ product, units }) => `${units} ${product.name}`)
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0]
  return `Sumamos ${list} (+${formatPrice(amount)})`
}
