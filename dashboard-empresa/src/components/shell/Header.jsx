import { RappiLogo } from './RappiLogo.jsx'
import { ThemeToggle } from './ThemeToggle.jsx'

/**
 * La marca del panel, la guía y el tema: arriba de la barra lateral (en angosto, la primera fila). `onGuide` abre la
 * guía desde el primer paso; `guideRef`, su botón (el foco vuelve a él al cerrarla).
 */
export function Header({ onGuide, guideRef }) {
  return (
    <header className="masthead">
      <div className="brand">
        <RappiLogo />
        <div className="brand-text">
          <p className="brand-name">Panel de negocio</p>
          <p className="masthead-sub">Prototipo dLab con Rappi, no oficial</p>
        </div>
      </div>
      <div className="masthead-actions">
        <button
          type="button"
          className="guide-button"
          ref={guideRef}
          onClick={onGuide}
          aria-label="Ver la guía del panel"
        >
          Guía
        </button>
        <ThemeToggle />
      </div>
    </header>
  )
}
