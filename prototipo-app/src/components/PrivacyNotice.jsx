import { useEffect, useState } from 'react'
import './privacy-notice.css'

// El aviso se muestra una vez por navegador; la clave se borra con "Borrar mis datos" (lleva el prefijo rappi-proto-).
const SEEN_KEY = 'rappi-proto-privacy-seen'

/** Lo avisa al cerrarse: la Home espera para que Mochi entre a escena (si no, el aviso lo taparía). */
export const PRIVACY_CLOSED_EVENT = 'rappi-privacy-closed'

/** ¿Todavía se va a mostrar (o se está mostrando) el aviso? */
export const privacyPending = () => !wasSeen()

function wasSeen() {
  try {
    return localStorage.getItem(SEEN_KEY) !== null
  } catch {
    return false // sin almacenamiento no se puede recordar: se muestra y se cierra para esta visita
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    // Sin almacenamiento: vale lo que dura la visita.
  }
}

/** Da el aviso por leído (la bienvenida de la guía lo muestra con el mismo texto) y avisa como al cerrarlo. */
export function acknowledgePrivacy() {
  if (wasSeen()) return
  markSeen()
  window.dispatchEvent(new Event(PRIVACY_CLOSED_EVENT))
}

/**
 * Qué se guarda y cómo borrarlo, la primera vez que alguien abre la app. "Entendido" lo cierra; "Ir a Cuenta"
 * (`onOpenAccount`) también, y lleva a "Borrar mis datos".
 */
export default function PrivacyNotice({ onOpenAccount }) {
  const [open, setOpen] = useState(() => !wasSeen())
  // Lo dio por leído la bienvenida de la guía: el aviso se va.
  useEffect(() => {
    if (!open) return undefined
    const closed = () => setOpen(false)
    window.addEventListener(PRIVACY_CLOSED_EVENT, closed)
    return () => window.removeEventListener(PRIVACY_CLOSED_EVENT, closed)
  }, [open])
  if (!open) return null

  const close = () => {
    markSeen()
    setOpen(false)
    window.dispatchEvent(new Event(PRIVACY_CLOSED_EVENT))
  }

  return (
    <section className="privacy-notice" role="region" aria-label="Privacidad">
      <p>
        Para recomendarte mejor guardamos tus búsquedas y lo que haces en la app con un identificador anónimo. Puedes
        borrarlo en Cuenta → Borrar mis datos.
      </p>
      <div className="privacy-notice-actions">
        <button
          type="button"
          className="privacy-notice-account tap"
          onClick={() => {
            close()
            onOpenAccount()
          }}
        >
          Ir a Cuenta
        </button>
        <button type="button" className="privacy-notice-ok tap" onClick={close}>
          Entendido
        </button>
      </div>
    </section>
  )
}
