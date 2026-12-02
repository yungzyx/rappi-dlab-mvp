import { useEffect, useRef, useState } from 'react'
import { basketsOf, cartEventFields } from '../api/orders'
import { pricedBasket } from '../screens/checkout/pricing'
import { useStoreTerms } from '../screens/checkout/useStoreTerms'
import { OPEN_CART_EVENT } from '../state/cartSheet'
import { formatPrice, lineKey, parsePrice, useCart } from '../state/CartContext'
import { useEvents } from '../state/EventsContext'
import { forgetAdded } from '../state/liveMemory'
import AddButton from './AddButton'
import BasketMinimum from './BasketMinimum'
import { useFloatingInset } from './floatingInset'
import Img from './Img'
import Sheet from './Sheet'
import './cart.css'

/** Barra flotante "Ver carro" (aparece con productos) y la hoja con el detalle del carro, una canasta por tienda. */
export default function CartBar({ raised, push }) {
  const cart = useCart()
  const events = useEvents()
  const [open, setOpen] = useState(false)
  // "Vaciar carro" pide confirmación: un toque de más perdía el carro entero (y contaba como salidas en el panel).
  const [confirming, setConfirming] = useState(false)
  const bar = useRef(null)
  const cancel = useRef(null)
  useFloatingInset(() => bar.current)
  // "Revisar mi carro" desde el menú de Mochi (openCartSheet) abre la misma hoja que "Ver carro".
  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener(OPEN_CART_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_CART_EVENT, onOpen)
  }, [])
  useEffect(() => {
    if (confirming) cancel.current?.focus()
  }, [confirming])

  if (cart.count === 0 && !open) return null

  // Vaciar también se registra (una salida por línea, con sus unidades): si no, el panel lo contaría como abandono.
  const emptyCart = () => {
    cart.items.forEach(({ product, qty }) => events.track('cart_remove', cartEventFields(product, cart.id, { qty })))
    cart.clear()
    forgetAdded() // vaciado, lo agregado ya no está: Mochi no lo comenta al volver a la Home
    setConfirming(false)
  }

  const close = () => {
    setOpen(false)
    setConfirming(false)
  }

  const checkout = () => {
    close()
    push('checkout')
  }

  return (
    <>
      {cart.count > 0 && (
        <button
          ref={bar}
          type="button"
          className={raised ? 'cart-bar is-raised tap' : 'cart-bar tap'}
          onClick={() => setOpen(true)}
        >
          <span className="cart-bar-count">{cart.count}</span>
          Ver carro
          <span className="cart-bar-total">{formatPrice(cart.total)}</span>
        </button>
      )}

      <Sheet open={open} onClose={close} title="Tu carro">
        {cart.items.length === 0 ? (
          <p className="cart-empty">Tu carro está vacío.</p>
        ) : (
          <>
            <CartBaskets items={cart.items} />
            {/* Pegado abajo de la hoja: con un carro largo, en un teléfono chico "Ir a pagar" quedaba fuera de la vista */}
            <div className="cart-footer">
              <div className="cart-summary">
                <span>Subtotal</span>
                <strong>{formatPrice(cart.total)}</strong>
              </div>
              <button type="button" className="cart-checkout tap" onClick={checkout}>
                Ir a pagar
              </button>
            </div>
            {confirming ? (
              <div className="sheet-confirm">
                <p>
                  ¿Vaciar el carro? {cart.count === 1 ? 'Se quita 1 producto.' : `Se quitan ${cart.count} productos.`}
                </p>
                <button type="button" className="sheet-confirm-primary tap" onClick={emptyCart}>
                  Vaciar
                </button>
                <button
                  ref={cancel}
                  type="button"
                  className="sheet-confirm-secondary tap"
                  onClick={() => setConfirming(false)}
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button type="button" className="cart-clear" onClick={() => setConfirming(true)}>
                Vaciar carro
              </button>
            )}
          </>
        )}
      </Sheet>
    </>
  )
}

/** Las líneas del carro agrupadas por tienda (cada una es un pedido), con la compra mínima de cada tienda. */
function CartBaskets({ items }) {
  const baskets = basketsOf(items)
  const termsOf = useStoreTerms(baskets)
  return (
    <>
      {baskets.length > 1 && (
        <p className="cart-split">Tu compra será dividida en {baskets.length} pedidos, uno por tienda.</p>
      )}
      {baskets.map((basket) => (
        <section key={basket.key} className="cart-basket" aria-label={basket.store || 'Tienda'}>
          <h3 className="cart-basket-store">{basket.store || 'Tienda'}</h3>
          <BasketMinimum basket={pricedBasket(basket, termsOf(basket))} />
          <ul className="cart-lines">
            {basket.lines.map(({ product, qty }) => (
              <li key={lineKey(product)} className="cart-line">
                <Img src={product.img} size={56} />
                <span className="cart-line-text">
                  <strong>{product.name}</strong>
                  <span className="cart-line-price">{formatPrice(parsePrice(product.price) * qty)}</span>
                </span>
                <span className="cart-line-stepper">
                  <AddButton product={product} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
