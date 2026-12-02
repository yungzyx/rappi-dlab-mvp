import { isBusy } from '../api/client'
import './offline-notice.css'

/**
 * Aviso dentro de una pantalla de catálogo cuando la API no contesta (`offline` o `timeout`): el resto de la app sigue
 * usable. Con `error` de una API llena (`isBusy`: un 429, o un 503 con Retry-After), dice que hay mucha gente en vez de "Sin conexión". Un 404 no es
 * esto: cada pantalla dice lo suyo ("Esta tienda no está en el catálogo").
 */
export default function OfflineNotice({ onRetry, error = null }) {
  const busy = isBusy(error)
  return (
    <div className="offline-notice" role="status">
      <h2>{busy ? 'Hay mucha gente probando la app' : 'Sin conexión'}</h2>
      <p>{busy ? 'Espera unos segundos y vuelve a intentar.' : 'No se pudo cargar esta pantalla.'}</p>
      <button type="button" className="offline-notice-retry tap" onClick={onRetry}>
        Reintentar
      </button>
    </div>
  )
}
