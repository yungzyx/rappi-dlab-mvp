import { createContext, useCallback, useContext, useRef, useState } from 'react'
import './toast.css'

const TOAST_MS = 1800
// Un aviso largo (como el de la guía, que dice cómo seguir) dura más: en 1,8 s no alcanza a leerse.
const LONG_TOAST_MS = 4000
const LONG_TOAST_CHARS = 40
const toastDuration = (text) => (text?.length > LONG_TOAST_CHARS ? LONG_TOAST_MS : TOAST_MS)
const ToastContext = createContext(() => {})

const NOT_REPLICATED = 'Esta sección no está en el prototipo'

export function ToastProvider({ children }) {
  const [message, setMessage] = useState(null)
  const timer = useRef(null)

  const show = useCallback((text = NOT_REPLICATED) => {
    clearTimeout(timer.current)
    setMessage(text)
    timer.current = setTimeout(() => setMessage(null), toastDuration(text))
  }, [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className={message ? 'toast is-visible' : 'toast'} role="status" aria-live="polite">
        {message}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
