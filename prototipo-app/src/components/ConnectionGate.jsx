import { useEffect, useState } from 'react'
import { AGENT_NAME } from '../agent/name'
import { API_URL, checkConnection, ensureSession, isBusy } from '../api/client'
import { userToken } from '../api/user'
import { isAgentEnabled } from '../state/agentEnabled'
import Mascot from './assistant/Mascot'
import './connection-gate.css'

const RETRY_MS = 2000 // sin conexión, se vuelve a preguntar solo: el MVP puede estar arrancando (carga modelos)
// Cada intento fallido espera el doble, hasta 30 s: con la API ocupada (429) varios teléfonos de una misma red no la
// saturan preguntando cada 2 s.
const RETRY_MAX_MS = 30_000

/**
 * Sin la API no hay agente, y la app no arranca con reglas locales: antes de montar `children` revisa la API y saca la
 * sesión de este navegador (la primera vez, `POST /session` con el id que ya tenía): sin sesión es "Sin conexión".
 * Mientras revisa o sin conexión no se monta la app, así que ningún contexto llama a la API. Sin conexión
 * vuelve a preguntar cada 2 s, en silencio (la pantalla no cambia), y "Reintentar" pregunta ya. Con la API llena (un
 * 429, o un 503 con Retry-After: `busy`; ver `isBusy`) dice que hay mucha gente y vuelve a preguntar solo, sin "Reintentar", esperando lo que pida su
 * `Retry-After` (dentro de las mismas esperas, de 2 a 30 s). Una vez dentro, la app sigue sola: sus propios errores de
 * red los maneja ella.
 */
export default function ConnectionGate({ children }) {
  // 'checking' (solo la primera vez) | 'online' | 'offline' | 'busy'
  const [status, setStatus] = useState('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    let timer
    let tries = 0
    const check = async () => {
      // A la vez: la primera visita no espera la respuesta de /health para pedir la sesión (en una red móvil lenta,
      // cada viaje de ida y vuelta es medio segundo). Con la sesión ya guardada, ensureSession no pide nada.
      const [result, sessionError] = await Promise.all([
        checkConnection(),
        ensureSession().then(
          () => null,
          (error) => error ?? new Error('sin sesión'),
        ),
      ])
      if (!current) return
      if (result.ok && !sessionError) {
        setStatus('online')
        return
      }
      const busy = [result, sessionError].find(isBusy)
      setStatus(busy ? 'busy' : 'offline')
      const backoff = RETRY_MS * 2 ** tries++
      timer = setTimeout(check, Math.min(RETRY_MAX_MS, Math.max(backoff, (busy?.retryAfter ?? 0) * 1000)))
    }
    check()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [attempt])

  if (status === 'online') return children

  return <ConnectionNotice status={status} onRetry={() => setAttempt((n) => n + 1)} />
}

/**
 * El aviso de "Conectando…" (`status` 'checking'), "Sin conexión" con "Reintentar" (`status` 'offline') o que hay mucha
 * gente y se reintenta solo (`status` 'busy'): lo usa la puerta de conexión.
 */
function ConnectionNotice({ status, onRetry }) {
  // La mascota y su nombre, solo si se sabe que la persona tiene a Mochi: lo dijo la última sesión de este navegador.
  // En la primera visita (sin sesión) todavía no se sabe si cae en el grupo de control ("Mochi apagado"): la espera es
  // neutra, sin parpadeos de una mascota que después no estaría.
  const agent = Boolean(userToken()) && isAgentEnabled()
  const withAgent = agent ? ` con ${AGENT_NAME}` : ''
  return (
    <main className="connection-gate">
      <div className="connection-card">
        {/* Conectando, piensa; sin conexión, se preocupa (su gota de sudor). */}
        {agent && <Mascot size={96} mood={status === 'checking' ? 'thinking' : 'worried'} />}
        {/* El aviso existe siempre y solo cambia lo de adentro: los lectores de pantalla anuncian el cambio. */}
        <div className="connection-message" role="status">
          {status === 'checking' ? (
            <p className="connection-checking">Conectando{withAgent}…</p>
          ) : status === 'busy' ? (
            <>
              <h1>Hay mucha gente probando {agent ? `a ${AGENT_NAME}` : 'la app'}</h1>
              <p>Reintento solo en un momento…</p>
            </>
          ) : (
            <>
              <h1>Sin conexión{withAgent}</h1>
              {/* Las instrucciones de desarrollador y la dirección de la API solo en desarrollo: no llegan al sitio
                  desplegado, tampoco al de la demo (VITE_DEMO=1, que solo suma el interruptor del modo). */}
              {import.meta.env.DEV ? (
                <>
                  <p>No pude conectar con la API del MVP ({API_URL}).</p>
                  <p className="connection-help">
                    Levanta el MVP con <code>make mvp</code> en la carpeta del proyecto y vuelve a intentar.
                  </p>
                  <p>
                    Si acabas de correr <code>make mvp</code>, espera "MVP listo".
                  </p>
                </>
              ) : (
                <p>Sin conexión. Intenta de nuevo en un momento.</p>
              )}
            </>
          )}
        </div>
        {/* Siempre montado una vez sin conexión: así el foco no cae al body con cada "Reintentar". */}
        {status === 'offline' && (
          <button type="button" className="connection-retry tap" onClick={onRetry}>
            Reintentar
          </button>
        )}
      </div>
    </main>
  )
}
