import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AGENT_NAME } from '../../agent/name'
import { useDialog, useOpenDialogs } from '../../hooks/useDialog'
import { useReducedMotion } from '../../hooks/useReducedMotion'
import { useAssistant } from '../../state/AssistantContext'
import { useCart } from '../../state/CartContext'
import { useDemo } from '../../state/DemoContext'
import { useEvents } from '../../state/EventsContext'
import { useAgentEnabled } from '../../state/agentEnabled'
import { setAgentHidden, useAgentHidden } from '../../state/agentHidden'
import { openCartSheet } from '../../state/cartSheet'
import {
  GUIDE_STEPS,
  beginSteps,
  completeStep,
  endGuide,
  nextStep,
  pendingStep,
  setGuideOpen,
  skipStep,
  useGuide,
} from '../../state/tutorial'
import { ChevronDown } from '../Icons'
import { acknowledgePrivacy } from '../PrivacyNotice'
import { useToast } from '../Toast'
import Mascot from '../assistant/Mascot'
import './guide.css'

// Copiadas a mano en FRASES_GUIA (deploy/macos/comun.sh), que las calienta en la API antes de presentar: si cambian,
// cambiarlas también allá.
const FIRST_SEARCH = 'algo para el bajón'
const IDEAS = ['regalo para mi mamá', 'vino para un asado', 'once para 4', 'comida para mi perro']

// Cada paso dice qué tocar y la persona lo hace sola ("Lo hago yo" pliega la tarjeta); `shortcut` es el atajo que lo
// hace por ella, para quien no lo encuentra.
const STEPS = {
  search: {
    title: `Pídele algo a ${AGENT_NAME}`,
    text: `Toca el buscador de arriba y escribe como le hablarías a un amigo, por ejemplo "${FIRST_SEARCH}", "once para 4" o "regalo para mi mamá". ${AGENT_NAME} busca en todas las tiendas a la vez.`,
    shortcut: `Probar "${FIRST_SEARCH}"`,
    done: `Le pediste algo a ${AGENT_NAME}.`,
  },
  plan: {
    title: 'Arma un plan',
    text: `En la Home, baja hasta "¿Qué plan tienes hoy?" y elige uno (un asado, la once, un carrete…). ${AGENT_NAME} arma el kit con productos de varias tiendas.`,
    shortcut: 'Muéstrame dónde',
    done: `${AGENT_NAME} te armó un plan.`,
  },
  order: {
    title: 'Pide y sigue tu pedido',
    text: 'Agrega el kit (o lo que quieras) al carro y toca el carro abajo, "Ir a pagar" y "Hacer pedido". Es de mentira: no se cobra ni llega nada. Luego verás el seguimiento del pedido.',
    shortcut: 'Ver mi carro',
    shortcutEmpty: 'Ir al plan',
    checkout: 'Seguir con el pedido',
    done: 'Ya sabes pedir y seguir un pedido.',
  },
}

const INTRO = [
  {
    title: `Hola, soy ${AGENT_NAME}`,
    body: (
      <>
        <p>
          Soy el asistente de este prototipo de Rappi: busco por ti en todas las tiendas y te armo el pedido, aunque
          venga de varias.
        </p>
        <p className="guide-note">
          Prototipo dLab con Rappi Chile, no es la app oficial. Nada se cobra ni llega a tu casa.
        </p>
      </>
    ),
  },
  {
    title: 'Te muestro lo mejor en 3 pasos',
    body: (
      <>
        <ol className="guide-list">
          {GUIDE_STEPS.map((id) => (
            <li key={id}>{STEPS[id].title}</li>
          ))}
        </ol>
        <p className="guide-note">
          Tú lo haces en la app y yo te digo qué tocar. Toma unos 2 minutos y puedes saltar cualquier paso.
        </p>
      </>
    ),
  },
  {
    title: 'Antes de empezar',
    body: (
      <p>
        Para recomendarte mejor guardamos tus búsquedas y lo que haces en la app con un identificador anónimo. Puedes
        borrarlo en Cuenta → Borrar mis datos.
      </p>
    ),
  },
]

const CheckMark = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
)

/**
 * La guía de la app (state/tutorial.js): la bienvenida (con el aviso de privacidad), una tarjeta arriba con el paso que
 * toca, que se pliega en una pestañita para dejar hacerlo, y el final con ideas para seguir solo. Es de Mochi: solo en el
 * prototipo final con Mochi (en "Rappi hoy" y en el grupo de control no se muestra), y ocultarlo durante los pasos la
 * termina. Mientras se busca (el buscador con Mochi abierto o la pantalla de búsqueda) no se muestra: un paso que se
 * cumple ahí lo dice un aviso. `screen`: la pantalla de arriba de la pila; `goHome()` vuelve a la Home (pestaña Inicio).
 */
export default function AppGuide({ screen, goHome }) {
  const guide = useGuide()
  const assistant = useAssistant()
  const searching = assistant?.isOpen === true || screen === 'search'
  const demo = useDemo()
  const agentEnabled = useAgentEnabled()
  const hidden = useAgentHidden()
  const events = useEvents()
  const toast = useToast()
  const step = pendingStep(guide)
  const available = demo?.isFinal !== false && agentEnabled
  const phase = available ? (guide?.phase ?? null) : null

  // Quien entra por la guía con Mochi oculto en este navegador lo ve de vuelta (como "Mostrar a Mochi" en Cuenta), una
  // vez, en la bienvenida. Ocultarlo después, en los pasos o en el final, es salir de la guía.
  useEffect(() => {
    if (!phase || !hidden) return
    if (phase !== 'intro') {
      endGuide()
      return
    }
    setAgentHidden(false)
    events.track('agent_visibility', { origin: 'guia', payload: { visible: true } })
  }, [phase, hidden, events])

  // Llegar al seguimiento de un pedido cumple el último paso.
  useEffect(() => {
    if (available && screen === 'tracking') completeStep('order')
  }, [available, screen])

  // Un paso cumplido mientras se busca: un aviso (la tarjeta espera a que se cierre el buscador).
  const told = useRef(null)
  const celebrate = guide?.celebrate ?? null
  useEffect(() => {
    if (!celebrate) told.current = null
    if (!phase || !celebrate || !searching || told.current === celebrate) return
    told.current = celebrate
    toast(`✓ ${STEPS[celebrate].done} Cierra el buscador para seguir con la guía.`)
  }, [phase, celebrate, searching, toast])

  if (!phase) return null
  if (phase === 'intro') return <GuideIntro />
  if (searching) return null
  if (phase === 'done')
    return <GuideDone onExplore={endGuide} assistant={assistant} all={guide.done.length === GUIDE_STEPS.length} />
  return <GuideStep guide={guide} step={step} goHome={goHome} screen={screen} />
}

function GuideIntro() {
  const [index, setIndex] = useState(0)
  const ref = useRef(null)
  const titleId = useId()
  const card = INTRO[index]
  const last = index === INTRO.length - 1
  // Saltar antes de leer el aviso de privacidad no lo da por leído: sale igual, abajo, como siempre.
  useDialog(ref, true, endGuide)
  // Cada tarjeta se monta de nuevo (para animarse): el foco pasa a su botón principal en vez de perderse.
  useEffect(() => {
    if (index > 0) ref.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true })
  }, [index])

  const start = (alone) => {
    acknowledgePrivacy()
    if (alone) endGuide()
    else beginSteps()
  }

  return (
    <div className="guide-intro" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
      <div className="guide-intro-card" key={index}>
        <div className="guide-intro-top">
          <span className="guide-dots" aria-hidden="true">
            {INTRO.map((_, i) => (
              <i key={i} className={i === index ? 'is-on' : undefined} />
            ))}
          </span>
          {!last && (
            <button type="button" className="guide-text-button tap" onClick={endGuide}>
              Saltar la guía
            </button>
          )}
        </div>
        <div className="guide-intro-mascot" aria-hidden="true">
          <Mascot size={index === 0 ? 132 : 96} mood={index === 0 ? 'wave' : 'idle'} />
        </div>
        <h2 id={titleId}>{card.title}</h2>
        <div className="guide-intro-body" aria-live="polite">
          {card.body}
        </div>
        <div className="guide-actions">
          {last ? (
            <>
              <button type="button" className="guide-primary tap" data-autofocus onClick={() => start(false)}>
                Empezar la guía
              </button>
              <button type="button" className="guide-secondary tap" onClick={() => start(true)}>
                Explorar por mi cuenta
              </button>
            </>
          ) : (
            <>
              <button type="button" className="guide-primary tap" data-autofocus onClick={() => setIndex(index + 1)}>
                Siguiente
              </button>
              {index > 0 && (
                <button type="button" className="guide-secondary tap" onClick={() => setIndex(index - 1)}>
                  Atrás
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Dónde termina el buscador de la Home (en px desde arriba del teléfono), si se ve arriba de la pantalla; si no, null.
 * El primer paso pide tocarlo: su tarjeta va debajo para no taparlo. Con el teléfono achicado en el escritorio (`zoom`)
 * se pasa a las medidas sin achicar.
 */
function searchBarBottom(card) {
  const phone = card?.offsetParent
  const bar = phone?.querySelector('.screen-wrap:not(.is-under) .smart-bar')
  if (!bar) return null
  const rect = bar.getBoundingClientRect()
  if (rect.height === 0 || rect.top < 0 || rect.bottom > window.innerHeight / 2) return null
  const outer = phone.getBoundingClientRect()
  return Math.round((rect.bottom - outer.top) / (outer.height / phone.offsetHeight || 1))
}

function GuideStep({ guide, step, goHome, screen }) {
  const cart = useCart()
  const reduceMotion = useReducedMotion()
  const ref = useRef(null)
  const titleId = useId()
  const assistant = useAssistant()
  const open = guide.open || Boolean(guide.celebrate)
  // Plegarla a mano (Escape, el velo o la flecha) deja el foco en la pestañita; plegarla para hacer el paso, no.
  const handleRef = useRef(null)
  const refocus = useRef(false)
  const fold = () => {
    // Un "¡Bien!" no se pliega: cerrarlo es seguir.
    if (guide.celebrate) {
      nextStep()
      return
    }
    refocus.current = true
    setGuideOpen(false)
  }
  useDialog(ref, open, fold)
  // Plegada, la pestañita no va sobre una hoja (el carro, un producto): espera a que se cierre.
  const covered = useOpenDialogs() > 0
  // La tarjeta todavía cuenta como diálogo abierto en el render que la pliega: la pestañita aparece en el siguiente.
  useEffect(() => {
    if (open || covered || !refocus.current) return
    refocus.current = false
    handleRef.current?.focus({ preventScroll: true })
  }, [open, covered])

  // Dos toques seguidos en "Saltar paso" (el del paso siguiente queda bajo el dedo) saltan uno solo.
  const skippedAt = useRef(0)

  const shown = guide.celebrate ?? step
  // "Toca el buscador de arriba": mientras la tarjeta lo pide, ella y el velo empiezan bajo el buscador, que queda a la
  // vista y se puede tocar. Se vuelve a medir si cambia el tamaño de la pantalla (girar el teléfono). Arrastrar lo que
  // queda a la vista (la dirección, el buscador) no desplaza la Home: el buscador se iría y el velo se quedaría; la
  // tarjeta sí se desplaza por dentro (en horizontal no cabe entera).
  const asksForSearch = open && !guide.celebrate && shown === 'search'
  const [below, setBelow] = useState(null)
  useLayoutEffect(() => {
    const measure = () => setBelow(asksForSearch ? searchBarBottom(ref.current) : null)
    measure()
    if (!asksForSearch) return undefined
    const hold = (event) => {
      if (!ref.current?.contains(event.target)) event.preventDefault()
    }
    const options = { passive: false, capture: true }
    window.addEventListener('resize', measure)
    document.addEventListener('touchmove', hold, options)
    document.addEventListener('wheel', hold, options)
    return () => {
      window.removeEventListener('resize', measure)
      document.removeEventListener('touchmove', hold, options)
      document.removeEventListener('wheel', hold, options)
    }
  }, [asksForSearch, screen])

  if (!shown) return null
  const number = GUIDE_STEPS.indexOf(shown) + 1
  const copy = STEPS[shown]
  const following = guide.celebrate ? step : null

  const toPlan = () => {
    goHome()
    // La Home tiene que estar montada para llevar la vista hasta el plan.
    setTimeout(() => {
      document
        .querySelector('.live-block--plan')
        ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
    }, 350)
  }

  // En el pago no hay atajo: la persona ya está donde termina el paso.
  const paying = shown === 'order' && screen === 'checkout'
  const shortcut = () => {
    setGuideOpen(false)
    if (shown === 'search') assistant.open({ suggest: FIRST_SEARCH })
    else if (shown === 'plan' || cart.count === 0) toPlan()
    else openCartSheet()
  }

  const skip = (event) => {
    if (event.timeStamp - skippedAt.current < 600) return
    skippedAt.current = event.timeStamp
    skipStep()
  }

  if (!open) {
    if (covered) return null
    return (
      <button
        ref={handleRef}
        type="button"
        // En el pago el título ("Tu pedido") va arriba a la izquierda: la pestañita se corre a la derecha.
        className={screen === 'checkout' ? 'guide-handle is-right tap' : 'guide-handle tap'}
        aria-label={`Abrir la guía: paso ${number} de ${GUIDE_STEPS.length}, ${copy.title}`}
        onClick={() => setGuideOpen(true)}
      >
        <Mascot size={22} />
        <span>
          Guía · {number}/{GUIDE_STEPS.length}
        </span>
        <ChevronDown size={14} />
      </button>
    )
  }

  return (
    <>
      <div
        className={below === null ? 'guide-scrim' : 'guide-scrim is-below-search'}
        style={below === null ? undefined : { '--guide-below': `${below}px` }}
        aria-hidden="true"
        onClick={fold}
      />
      <section
        className={below === null ? 'guide-card' : 'guide-card is-below-search'}
        style={below === null ? undefined : { '--guide-below': `${below}px` }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
      >
        <div className="guide-card-top">
          <span className="guide-count">
            Paso {number} de {GUIDE_STEPS.length}
          </span>
          <span className="guide-dots" aria-hidden="true">
            {GUIDE_STEPS.map((id) => (
              <i
                key={id}
                className={
                  guide.done.includes(id)
                    ? 'is-done'
                    : guide.skipped.includes(id)
                      ? 'is-skipped'
                      : id === shown
                        ? 'is-on'
                        : undefined
                }
              />
            ))}
          </span>
          {!guide.celebrate && (
            <button type="button" className="guide-fold tap" aria-label="Plegar la guía" onClick={fold}>
              <ChevronDown size={18} />
            </button>
          )}
        </div>
        {guide.celebrate ? (
          <div aria-live="polite">
            <h2 id={titleId} className="guide-done-title">
              <span className="guide-check">
                <CheckMark />
              </span>
              ¡Bien! {copy.done}
            </h2>
            <p>
              {following
                ? `Lo que sigue: ${STEPS[following].title}.`
                : guide.done.length === GUIDE_STEPS.length
                  ? 'Ya hiciste todos los pasos.'
                  : 'Era el último paso.'}
            </p>
            <div className="guide-actions">
              <button type="button" className="guide-primary tap" data-autofocus onClick={nextStep}>
                {following ? 'Siguiente' : 'Terminar'}
              </button>
            </div>
          </div>
        ) : (
          <div aria-live="polite">
            <h2 id={titleId}>{copy.title}</h2>
            <p>{copy.text}</p>
            <p className="guide-note">Cuando lo hagas, la guía sigue sola.</p>
            <div className="guide-actions">
              <button type="button" className="guide-primary tap" data-autofocus onClick={() => setGuideOpen(false)}>
                {paying ? copy.checkout : 'Lo hago yo'}
              </button>
              {!paying && (
                <button type="button" className="guide-secondary tap" onClick={shortcut}>
                  {shown === 'order' && cart.count === 0 ? copy.shortcutEmpty : copy.shortcut}
                </button>
              )}
              <button type="button" className="guide-text-button tap" onClick={skip}>
                Saltar paso
              </button>
            </div>
          </div>
        )}
        <button type="button" className="guide-exit tap" onClick={endGuide}>
          Salir de la guía
        </button>
      </section>
    </>
  )
}

/** El final; `all`: hizo los tres pasos (si saltó alguno, no lo felicita por lo que no hizo). */
function GuideDone({ onExplore, assistant, all }) {
  const ref = useRef(null)
  const titleId = useId()
  useDialog(ref, true, onExplore)
  // El panel de negocio vive junto a la app en el sitio desplegado; la demo sin conexión es un archivo y no lo tiene.
  const panel = window.location.protocol.startsWith('http') && !import.meta.env.DEV

  const tryIdea = (idea) => {
    onExplore()
    assistant.open({ suggest: idea })
  }

  return (
    <div className="guide-intro" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
      <div className="guide-intro-card">
        <div className="guide-intro-mascot" aria-hidden="true">
          <Mascot size={110} mood={all ? 'celebrate' : 'wave'} />
        </div>
        <h2 id={titleId}>
          {all ? `¡Listo! Ya sabes usar a ${AGENT_NAME}` : `Cuando quieras, pídele algo a ${AGENT_NAME}`}
        </h2>
        <div className="guide-intro-body">
          <p>{all ? 'Ahora explora por tu cuenta. Prueba, por ejemplo:' : 'Pruébalo en el buscador. Por ejemplo:'}</p>
          <div className="guide-ideas">
            {IDEAS.map((idea) => (
              <button key={idea} type="button" className="guide-idea tap" onClick={() => tryIdea(idea)}>
                {idea}
              </button>
            ))}
          </div>
          <ul className="guide-tips">
            <li>En Ofertas ves lo que bajó de precio.</li>
            <li>En Cuenta puedes ocultar a {AGENT_NAME}, ver esta guía otra vez o borrar tus datos.</li>
          </ul>
        </div>
        <div className="guide-actions">
          <button type="button" className="guide-primary tap" data-autofocus onClick={onExplore}>
            Explorar la app
          </button>
          {panel && (
            <a className="guide-secondary tap" href="/panel/tutorial">
              Ver lo que ve Rappi (panel)
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
