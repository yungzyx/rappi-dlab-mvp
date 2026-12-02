import { AGENT_NAME } from './lib/agentName.js'
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Header } from './components/shell/Header.jsx'
import { PageHeader } from './components/shell/PageHeader.jsx'
import { ConnectionNotices } from './components/shell/ProvenanceBanner.jsx'
import { SourceSwitch } from './components/shell/SourceSwitch.jsx'
import { Tabs } from './components/shell/Tabs.jsx'
import {
  isDemoActive,
  LIVE_API,
  refreshSource,
  retryConnection,
  setDemoResponses,
  SNAPSHOT_FROM_EXAMPLES,
  SNAPSHOT_INFO,
} from './lib/api.js'
import { SIDEBAR } from './lib/breakpoints.js'
import { formatDate } from './lib/format.js'
import { useFallbacks, usePrototypeOffline } from './lib/useAnalytics.js'
import { useMediaQuery } from './lib/useMediaQuery.js'
import { useUrlState } from './lib/useUrlState.js'
import { PanelTutorial } from './tutorial/PanelTutorial.jsx'
import { STEPS as GUIDE_STEPS } from './tutorial/steps.js'
import { useTutorialStep } from './tutorial/useTutorialStep.js'
import { CustomersView } from './views/customers/CustomersView.jsx'
import { ExperimentsView } from './views/experiments/ExperimentsView.jsx'
import { MochiView } from './views/mochi/MochiView.jsx'
import { OverviewView } from './views/overview/OverviewView.jsx'

// Cuatro vistas: tres alrededor de 4 preguntas (el porqué, en docs/decisiones.md), el Resumen para la gerencia y RappiAds
// y un detalle para cada público, y al final los experimentos del MVP: cómo leer cada comparación antes de decidir con
// ella.
// `tabs`: las subpestañas de cada vista (?seccion=, la primera por defecto), cada una con los ids de los títulos de sus
// secciones. Una vista con una sola no muestra subpestañas.
export const VIEWS = [
  {
    id: 'resumen',
    label: 'Resumen',
    icon: 'dashboard',
    View: OverviewView,
    tabs: [
      { id: 'resumen', label: 'Resumen', sections: ['que-cambio', 'como-va', 'que-decidir'] },
      { id: 'verticales', label: 'Por vertical', sections: ['por-vertical'] },
    ],
  },
  {
    id: 'clientes',
    label: 'Retención y venta cruzada',
    short: 'Clientes',
    icon: 'users',
    View: CustomersView,
    tabs: [
      { id: 'venta-cruzada', label: 'Venta cruzada', sections: ['venta-cruzada'] },
      { id: 'pro', label: 'Pro y sin Pro', sections: ['pro'] },
      { id: 'perdiendo', label: 'En riesgo', sections: ['perdiendo'] },
      { id: 'audiencias', label: 'Audiencias', sections: ['audiencias'] },
    ],
  },
  {
    id: 'mochi',
    label: `${AGENT_NAME} y búsquedas`,
    short: AGENT_NAME,
    icon: 'search',
    View: MochiView,
    tabs: [
      { id: 'ofertas', label: 'Ofertas', sections: ['ofertas', 'presencia', 'guardias'] },
      { id: 'listas', label: 'Listas y embudo', sections: ['listas'] },
      { id: 'busquedas', label: 'Búsquedas', sections: ['busquedas'] },
      // Escribe en la base: solo con una API detrás (en el HTML suelto no aparece).
      ...(LIVE_API ? [{ id: 'juzgar', label: 'Juzgar la búsqueda', sections: ['juzgar'] }] : []),
    ],
  },
  {
    id: 'experimentos',
    label: 'Experimentos',
    icon: 'columns',
    View: ExperimentsView,
    tabs: [
      {
        id: 'experimentos',
        label: 'Experimentos',
        sections: ['hipotesis', 'valor-meta', 'adopcion', 'satisfaccion', 'experimentos'],
      },
    ],
  },
]

/** La subpestaña de la vista `viewId` que tiene la sección `sectionId`; si ninguna la tiene, la primera. */
export const tabOf = (viewId, sectionId) => {
  const { tabs } = VIEWS.find((item) => item.id === viewId)
  return (tabs.find((tab) => tab.sections.includes(sectionId)) ?? tabs[0]).id
}

// "Ver cómo funciona": solo en el panel en un solo HTML (el modo panel-html de `npm run panel:html`); se decide por el
// modo del armado y no por una variable de entorno, que podría colarse en un build normal.
const DemoTour = import.meta.env.MODE === 'panel-html' ? lazy(() => import('./demo/DemoTour.jsx')) : null

export default function App() {
  const [{ view, source, section }, setUrlState] = useUrlState(VIEWS)
  // La guía (src/tutorial/): el paso abierto o null (en /tutorial, el primero; tras recargar, el que estaba abierto).
  const [guide, setGuide, guideControls] = useTutorialStep()
  const fallbacks = useFallbacks()
  const prototypeOffline = usePrototypeOffline()
  const [reloadKey, setReloadKey] = useState(0)
  // Vuelve a correr el efecto que lleva a una sección aunque la vista y la subpestaña no cambien (el atajo de la guía).
  const [anchorKey, setAnchorKey] = useState(0)
  const main = useRef(null)
  const nav = useRef(null)
  const anchor = useRef(null)
  const guideButton = useRef(null)
  // Desde 1200 px: barra lateral con la marca, la fuente y las vistas; más angosto, las vistas son una tira fija arriba.
  const wide = useMediaQuery(SIDEBAR)
  const { View, label, tabs } = VIEWS.find((item) => item.id === view)

  /** Vuelve al comienzo del contenido (bajo lo que queda fijo arriba) si se está más abajo. */
  const toContentStart = () => {
    const fixed = wide ? 0 : nav.current.offsetHeight
    const start = main.current.getBoundingClientRect().top + window.scrollY - fixed
    if (window.scrollY > start) window.scrollTo({ top: start })
  }

  // "Atrás" y "adelante" del navegador cambian de vista (useUrlState) como tocarla: vuelven al comienzo del contenido.
  const onHistoryMove = useEffectEvent(toContentStart)
  useEffect(() => {
    window.addEventListener('popstate', onHistoryMove)
    return () => window.removeEventListener('popstate', onHistoryMove)
  }, [])

  /**
   * Cambia de vista; con `section` (el id del título de una sección), abre su subpestaña, llega a esa sección y le pasa
   * el foco. Sin `section`, la primera subpestaña de la vista.
   */
  const selectView = (id, target) => {
    if (target) {
      const tab = tabOf(id, target)
      // Ya a la vista: el efecto de abajo no vuelve a correr; se lleva a la sección aquí mismo.
      if (id === view && tab === section) {
        const heading = document.getElementById(target)
        heading?.scrollIntoView?.({ block: 'start' })
        heading?.focus({ preventScroll: true })
        return
      }
      anchor.current = { id: target, focus: true }
      setUrlState((state) => ({ ...state, view: id, section: tab }))
      return
    }
    setUrlState((state) => ({ ...state, view: id, section: null }))
    toContentStart()
  }

  /** Cambia de subpestaña dentro de la vista; el foco sigue en su botón. */
  const selectTab = (tab) => {
    setUrlState((state) => ({ ...state, section: tab }))
    toContentStart()
  }

  // También tras recargar los datos: la demostración vuelve a pintar la vista y lleva a la sección que cambió. Lo que
  // está más arriba puede seguir cargando (y un gráfico, acomodarse después) y mover la sección: se vuelve a llevar
  // arriba cuando termina y la sección queda quieta unos cuadros (hasta ~2 s; si la persona se mueve antes, no se la
  // interrumpe).
  // El enlace de una decisión pasa el foco al título; la demostración y la guía solo desplazan (el foco sigue en su
  // tarjeta).
  useEffect(() => {
    const pending = anchor.current
    anchor.current = null
    const target = pending && document.getElementById(pending.id)
    if (!target) return undefined
    target.scrollIntoView?.({ block: 'start' })
    if (pending.focus) target.focus({ preventScroll: true })
    const position = () => target.getBoundingClientRect().top + window.scrollY
    const start = position()
    let last = start
    let still = 0
    let frames = 0
    let frame
    const settle = () => {
      if (pending.focus && document.activeElement !== target) return
      const now = position()
      // Con tolerancia: la posición puede traer decimales que no coinciden exactos de un cuadro a otro.
      still = Math.abs(now - last) < 1 && !main.current?.querySelector('.state--loading') ? still + 1 : 0
      last = now
      if (still < 6 && frames < 120) {
        frames += 1
        frame = requestAnimationFrame(settle)
      } else if (Math.abs(now - start) >= 1) target.scrollIntoView?.({ block: 'start' })
    }
    frame = requestAnimationFrame(settle)
    return () => cancelAnimationFrame(frame)
  }, [view, section, reloadKey, anchorKey])

  /**
   * La guía (src/tutorial/) instruye y la persona navega: el panel solo se mueve con su atajo ("Llévame"), que lleva a la
   * sección del paso `index` como el enlace de una decisión, pero sin quitarle el foco a la tarjeta; el último cambia la
   * fuente al prototipo y vuelve arriba, donde está el selector.
   */
  const showGuideTarget = (index) => {
    const step = GUIDE_STEPS[index]
    if (!step.section) {
      setUrlState((state) => ({ ...state, source: step.source ?? state.source }))
      if (window.scrollY > 0) window.scrollTo({ top: 0 })
      return
    }
    anchor.current = { id: step.section, focus: false }
    setUrlState((state) => ({ ...state, view: step.view, section: tabOf(step.view, step.section) }))
    setAnchorKey((key) => key + 1)
  }

  /**
   * "Guía": la retoma en el paso donde la persona salió o, si la terminó (o ya está abierta), la empieza de nuevo. Nunca
   * toca los datos: si "Ver cómo funciona" dejó eventos de ejemplo, vuelve a la foto.
   */
  const openGuide = () => {
    if (guide === null && isDemoActive()) {
      setDemoResponses({})
      setReloadKey((key) => key + 1)
    }
    guideControls.open()
  }

  /** Cierra la guía; `finished` (con "Terminar"): la próxima vez empieza de nuevo. */
  const closeGuide = ({ finished = false } = {}) => {
    guideControls.close({ finished })
    guideButton.current?.focus({ preventScroll: true })
  }

  const retry = () => {
    retryConnection()
    setReloadKey((key) => key + 1)
  }

  // Vuelve a pedir la fuente elegida (lo nuevo del prototipo) sin recargar la página ni repetir la otra fuente.
  const refresh = () => {
    refreshSource(source)
    setReloadKey((key) => key + 1)
  }

  return (
    <div className="app">
      <div className="sidebar">
        <Header onGuide={openGuide} guideRef={guideButton} />
        <div className="app-source">
          <SourceSwitch value={source} onChange={(next) => setUrlState((state) => ({ ...state, source: next }))} />
        </div>
        <div className="sidenav" ref={nav}>
          <Tabs views={VIEWS} active={view} onSelect={selectView} orientation={wide ? 'vertical' : 'horizontal'} />
        </div>
      </div>
      <div className="app-main">
        <ConnectionNotices source={source} fallbacks={fallbacks} prototypeOffline={prototypeOffline} onRetry={retry} />
        <main ref={main} id={`panel-${view}`} role="tabpanel" aria-labelledby={`tab-${view}`} className="app-content">
          <PageHeader
            title={label}
            source={source}
            reloadKey={reloadKey}
            fallbacks={fallbacks}
            prototypeOffline={prototypeOffline}
            onRefresh={refresh}
            tabs={tabs}
            tab={section}
            onTab={selectTab}
          />
          <View key={`${view}-${source}-${reloadKey}`} source={source} tab={section} onNavigate={selectView} />
        </main>
        <footer className="site-footer">
          <div className="site-footer-inner">
            {SNAPSHOT_FROM_EXAMPLES ? (
              <p>
                Las definiciones de las métricas están en sus botones de ayuda (?). Respuestas de ejemplo de los tests,
                armadas el {formatDate(SNAPSHOT_INFO.fecha)}: no se grabaron desde una base.
              </p>
            ) : SNAPSHOT_INFO ? (
              // El archivo suelto no lleva la presentación ni habla con una API.
              <p>
                Las definiciones de las métricas están en sus botones de ayuda (?). Datos grabados el{' '}
                {formatDate(SNAPSHOT_INFO.fecha)} desde una copia de la base del prototipo.
              </p>
            ) : (
              <p>
                Las definiciones de las métricas están en sus botones de ayuda (?). Cifras consultadas en vivo.{' '}
                <a href={`${import.meta.env.BASE_URL}presentacion.html`}>Presentación de la propuesta</a>.
              </p>
            )}
            <p>Prototipo dLab con Rappi · demo, no es un producto oficial de Rappi.</p>
            <p>
              Personas con id seudónimo; las listas por persona nunca muestran conceptos sensibles. Ninguna palanca se
              escala sin compararla antes con un grupo de control que no la recibe.
            </p>
          </div>
        </footer>
      </div>
      {guide !== null && (
        <PanelTutorial
          step={guide}
          source={source}
          view={view}
          tab={section}
          views={VIEWS}
          onStep={setGuide}
          onShow={showGuideTarget}
          onClose={closeGuide}
        />
      )}
      {/* Ocupa el mismo rincón que la guía: mientras la guía está abierta, no se ve. */}
      {DemoTour && guide === null && (
        <Suspense fallback={null}>
          <DemoTour
            onShow={(target) => {
              // El recorrido es del prototipo: lleva a esa fuente y a la sección que cambia; al cerrar, solo repinta.
              if (target) {
                anchor.current = { id: target.section, focus: false }
                setUrlState({ view: target.view, source: 'prototype', section: tabOf(target.view, target.section) })
              }
              setReloadKey((key) => key + 1)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
