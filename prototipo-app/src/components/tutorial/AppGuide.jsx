import { useEffect, useId, useRef, useState } from 'react'
import { AGENT_NAME } from '../../agent/name'
import { useDialog, useOpenDialogs } from '../../hooks/useDialog'
import { useReducedMotion } from '../../hooks/useReducedMotion'
import { useAssistant } from '../../state/AssistantContext'
import { useCart } from '../../state/CartContext'
import { useDemo } from '../../state/DemoContext'
import { useEvents } from '../../state/EventsContext'
import { useAgentEnabled } from '../../state/agentEnabled'
import { isAgentHidden, setAgentHidden } from '../../state/agentHidden'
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

const FIRST_SEARCH = 'algo para el bajón'
const IDEAS = ['regalo para mi mamá', 'vino para un asado', 'once para 4', 'comida para mi perro']

const STEPS = {
  search: {
    title: `Pídele algo a ${AGENT_NAME}`,
    text: `Toca el buscador de arriba y escribe como le hablarías a un amigo: "${FIRST_SEARCH}", "once para 4" o "regalo para mi mamá". ${AGENT_NAME} busca en todas las tiendas a la vez.`,
    action: `Probar "${FIRST_SEARCH}"`,
    done: `Buscaste con ${AGENT_NAME}.`,
  },
  plan: {
    title: 'Arma un plan',
    text: `En la Home, en "¿Qué plan tienes hoy?", elige uno (un asado, la once, un carrete…). ${AGENT_NAME} arma el kit completo con productos de varias tiendas.`,
    action: 'Llévame al plan',
    done: `${AGENT_NAME} te armó un plan.`,
  },
  order: {
    title: 'Pide y sigue tu pedido',
    text: 'Agrega algo al carro (el kit del plan, por ejemplo) y paga. Es de mentira: no se cobra nada ni llega nada. Después verás el seguimiento del pedido.',
    action: 'Ver mi carro',
    actionEmpty: 'Ir al plan',
    done: 'Hiciste tu primer pedido.',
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
        <p className="guide-note">Toma unos 2 minutos y puedes saltar cualquier paso.</p>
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
 * toca, que se pliega en una pestañita para dejar hacerlo, y el final con ideas para seguir solo. Mientras el buscador
 * con Mochi está abierto no se muestra (un paso que se cumple ahí lo dice un aviso). `screen`: la pantalla de arriba de
 * la pila; `goHome()` vuelve a la Home (pestaña Inicio).
 */
export default function AppGuide({ screen, goHome }) {
  const guide = useGuide()
  const assistant = useAssistant()
  const searching = assistant?.isOpen === true
  const demo = useDemo()
  const agentEnabled = useAgentEnabled()
  const events = useEvents()
  const toast = useToast()
  const step = pendingStep(guide)
  // El plan del día lo arma Mochi: sin él (grupo de control o "Rappi hoy") ese paso no se puede hacer.
  const planPossible = demo?.isFinal !== false && agentEnabled

  // La guía es de Mochi: si estaba oculto en este navegador, vuelve (como "Mostrar a Mochi" en Cuenta).
  const active = Boolean(guide)
  useEffect(() => {
    if (!active || !isAgentHidden()) return
    setAgentHidden(false)
    events.track('agent_visibility', { origin: 'guia', payload: { visible: true } })
  }, [active, events])

  useEffect(() => {
    if (guide?.phase === 'steps' && step === 'plan' && !planPossible) skipStep()
  }, [guide?.phase, step, planPossible])

  // Llegar al seguimiento de un pedido cumple el último paso.
  useEffect(() => {
    if (screen === 'tracking') completeStep('order')
  }, [screen])

  // Un paso cumplido dentro del buscador: un aviso (la tarjeta espera a que se cierre).
  const told = useRef(null)
  const celebrate = guide?.celebrate ?? null
  useEffect(() => {
    if (!celebrate || !searching || told.current === celebrate) return
    told.current = celebrate
    toast(`✓ ${STEPS[celebrate].done} Cierra el buscador para seguir con la guía.`)
  }, [celebrate, searching, toast])

  if (!guide) return null
  if (guide.phase === 'intro') return <GuideIntro />
  if (searching) return null
  if (guide.phase === 'done') return <GuideDone onExplore={endGuide} assistant={assistant} />
  return <GuideStep guide={guide} step={step} goHome={goHome} />
}

function GuideIntro() {
  const [index, setIndex] = useState(0)
  const ref = useRef(null)
  const titleId = useId()
  const card = INTRO[index]
  const last = index === INTRO.length - 1
  // Saltar antes de leer el aviso de privacidad no lo da por leído: sale igual, abajo, como siempre.
  useDialog(ref, true, endGuide)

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
              Saltar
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

function GuideStep({ guide, step, goHome }) {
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

  const shown = guide.celebrate ?? step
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

  const act = () => {
    setGuideOpen(false)
    if (shown === 'search') assistant.open({ suggest: FIRST_SEARCH })
    else if (shown === 'plan') toPlan()
    else if (cart.count > 0) openCartSheet()
    else toPlan()
  }

  if (!open) {
    if (covered) return null
    return (
      <button
        ref={handleRef}
        type="button"
        className="guide-handle tap"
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
      <div className="guide-scrim" aria-hidden="true" onClick={fold} />
      <section className="guide-card" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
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
            <p>{following ? `Lo que sigue: ${STEPS[following].title}.` : 'Ya hiciste todos los pasos.'}</p>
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
            <div className="guide-actions">
              <button type="button" className="guide-primary tap" data-autofocus onClick={act}>
                {shown === 'order' && cart.count === 0 ? copy.actionEmpty : copy.action}
              </button>
              <button type="button" className="guide-text-button tap" onClick={skipStep}>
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

function GuideDone({ onExplore, assistant }) {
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
          <Mascot size={110} mood="celebrate" />
        </div>
        <h2 id={titleId}>¡Listo! Ya sabes usar a {AGENT_NAME}</h2>
        <div className="guide-intro-body">
          <p>Ahora explora por tu cuenta. Prueba, por ejemplo:</p>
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
