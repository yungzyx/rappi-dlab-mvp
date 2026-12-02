// La guía del panel (/panel/tutorial, el QR de la presentación, o el botón "Guía"): un recorrido corto por lo que mirar
// primero. Instruye y la persona navega: cada paso dice qué tocar y hasta dónde bajar, y la guía sigue cuando la
// persona llega (src/tutorial/useArrival.js). Nunca toca los datos (a diferencia de "Ver cómo funciona", src/demo/, que
// suma eventos de ejemplo). Cada paso apunta a una sección (`view` y `section`, el id de su título, y `heading`, el
// título tal como se ve) o, el último, a la fuente (`source`); `highlight` marca otra cosa mientras el paso espera.
import { AGENT_NAME } from '../lib/agentName.js'
import { SNAPSHOT_FROM_EXAMPLES, SNAPSHOT_INFO } from '../lib/api.js'
import { formatDate } from '../lib/format.js'

// La tarjeta recuerda siempre qué tan lejos están las cifras de ser evidencia (`notes` de un paso cambia la de una
// fuente). "Prototipo" es el uso del MVP, pocas personas; en el HTML armado con los ejemplos de los tests, ni eso.
const SIMULATED = 'Con "Simulados", estas cifras son de ejemplo: no son evidencia.'
const PROTOTYPE_NOTE = SNAPSHOT_FROM_EXAMPLES
  ? 'Con "Prototipo", en este archivo son respuestas de ejemplo de los tests: no son evidencia.'
  : 'Con "Prototipo", es el uso del MVP: pocas personas, no clientes reales. No es evidencia.'
const DEFAULT_NOTES = { synthetic: SIMULATED, prototype: PROTOTYPE_NOTE }

// Qué trae "Prototipo": en el HTML armado con los ejemplos de los tests no es uso real.
const PROTOTYPE = SNAPSHOT_FROM_EXAMPLES
  ? '"Prototipo", respuestas de ejemplo de los tests'
  : '"Prototipo", el uso de la app de demostración (pocas personas)'

// El último paso, verdadero con la API en vivo y en la foto grabada del HTML suelto.
const PROTOTYPE_IS = SNAPSHOT_FROM_EXAMPLES
  ? 'En este archivo, "Prototipo" son respuestas de ejemplo de los tests, no uso real.'
  : SNAPSHOT_INFO
    ? `Las mismas secciones, con lo que hicieron las personas que usaron la app de demostración (foto del ${formatDate(SNAPSHOT_INFO.fecha)}).`
    : 'Las mismas secciones, con lo que hicieron las personas que usaron la app de demostración.'

export const STEPS = [
  {
    id: 'inicio',
    title: 'Lo que ve Rappi del MVP',
    text: [
      'Cómo usan las personas el prototipo y qué conviene decidir, sin nombres ni datos de contacto.',
      `En "Usuarios y eventos" eliges la fuente: "Simulados" son datos de ejemplo; ${PROTOTYPE}.`,
    ],
    highlight: '.app-source .segmented',
    notes: { synthetic: 'Ahora ves "Simulados": cifras de ejemplo, no evidencia.' },
  },
  {
    id: 'como-va',
    view: 'resumen',
    section: 'como-va',
    heading: 'Cómo va',
    text: [
      '"Qué cambió" junta lo que más se movió. "Cómo va" compara 3 indicadores de la última semana completa con la de hace 4 semanas.',
    ],
  },
  {
    id: 'que-decidir',
    view: 'resumen',
    section: 'que-decidir',
    heading: 'Qué decidir',
    text: [
      `Cuatro preguntas con lo que dicen los datos y un enlace al detalle. Con "Simulados", la de ${AGENT_NAME} va sin cifra: su aceptación es un supuesto.`,
    ],
    notes: { synthetic: 'Con "Simulados", son cifras de ejemplo (salvo la de Rappi, rotulada): no son evidencia.' },
  },
  {
    id: 'venta-cruzada',
    view: 'clientes',
    section: 'venta-cruzada',
    heading: 'Dónde está la venta cruzada',
    text: [
      'La tesis: quien combina verticales vuelve más. Cada fila suma un grupo de verticales y cuántos vuelven al mes siguiente.',
    ],
    notes: {
      synthetic: 'Esta tabla es de Rappi y no cambia con la fuente. Con "Simulados", el resto es de ejemplo.',
      prototype: 'Esta tabla es de Rappi y no cambia con la fuente.',
    },
  },
  {
    id: 'ofertas',
    view: 'mochi',
    section: 'ofertas',
    heading: `Lo que ofrece ${AGENT_NAME}`,
    text: [`Cuántas ofertas mostró, cuántas llegaron al carro y en qué momento; más abajo, si ${AGENT_NAME} molesta.`],
  },
  {
    id: 'busquedas',
    view: 'mochi',
    section: 'busquedas',
    heading: 'Qué buscan y no encuentran',
    text: [
      'Lo que buscaron sin resultado, para cuántas personas. Sin un concepto reconocido, se ve tal cual solo si lo escribieron 5 o más personas.',
    ],
  },
  {
    id: 'hipotesis',
    view: 'experimentos',
    section: 'hipotesis',
    heading: 'Las tres hipótesis',
    text: [
      `Contra un control con ${AGENT_NAME} apagado: H1, retención (meta +2 puntos); H2, frecuencia y Restaurantes → Turbo (+10 %); H3, "¿Encontraste lo que buscabas?" (sin umbral).`,
    ],
    // Con los simulados, la H1 puede mostrar una diferencia negativa: que no se lea como que Mochi empeora la retención.
    notes: {
      synthetic: `Con "Simulados", si se ven dos grupos, la diferencia entre ellos la pone el generador de datos de ejemplo: puede salir positiva o negativa y no dice nada de ${AGENT_NAME}. La respuesta real sale del piloto.`,
    },
  },
  {
    id: 'prototipo',
    source: 'prototype',
    highlight: '.app-source .segmented',
    text: [PROTOTYPE_IS],
    // Cuando la persona ya cambió la fuente: el final, con "Terminar" y "Probar la app".
    done: { title: 'Ahora ves "Prototipo"', text: [PROTOTYPE_IS, 'Desde aquí, explora por tu cuenta.'] },
  },
]

/** La nota de un paso con la fuente `source` a la vista, o null. */
export const stepNote = (step, source) => ({ ...DEFAULT_NOTES, ...step.notes })[source] ?? null

/**
 * Qué tocar para llegar al paso desde donde está la persona (`view` y `tab`, la subpestaña), con los nombres que ve: las
 * vistas van arriba, en una tira, y desde 1200 px (`wide`) a la izquierda; bajo 640 px (`short`) con su nombre corto
 * (los cortes, en src/lib/breakpoints.js). `above`: ya pasó de largo el título (quedó más arriba). `views`: las vistas
 * del panel (VIEWS de App). El primer paso no tiene instrucción.
 */
export function instruction(step, { view, tab, wide, short = false, above = false }, views) {
  if (step.source) {
    return wide
      ? 'A la izquierda, en "Usuarios y eventos", toca "Prototipo".'
      : 'Sube hasta arriba y, en "Usuarios y eventos", toca "Prototipo".'
  }
  if (!step.section) return null
  const target = views.find((item) => item.id === step.view)
  const subtab = target.tabs.find((item) => item.sections.includes(step.section))
  const reach = `baja hasta "${step.heading}".`
  if (view !== step.view || tab !== subtab.id) {
    // Se pide tocar la vista también si ya está abierta: sus subpestañas pueden haber quedado muy arriba, y tocarla
    // vuelve arriba, a su primera subpestaña.
    const name = short ? (target.short ?? target.label) : target.label
    const where = `"${name}" ${wide ? 'a la izquierda' : 'arriba'}`
    return subtab === target.tabs[0] ? `Toca ${where} y ${reach}` : `Toca ${where}, luego "${subtab.label}", y ${reach}`
  }
  return `${above ? 'Sube' : 'Baja'} hasta "${step.heading}".`
}

/** Si la dirección es la de la guía: termina en /tutorial (o /tutorial/), p. ej. /panel/tutorial. */
export const isTutorialPath = (pathname) => /\/tutorial\/?$/.test(pathname)

/** La dirección del panel sin "tutorial" al final (/panel/tutorial → /panel/), con su consulta y su ancla. */
export const withoutTutorial = ({ pathname, search, hash }) => `${pathname.replace(/tutorial\/?$/, '')}${search}${hash}`

/**
 * "Probar la app": /tutorial en el mismo sitio, donde la app vive en la raíz y el panel bajo /panel/ (`base`, la base del
 * armado). Abierto como archivo (el HTML suelto, file://) no hay app a la que ir; con el panel en la raíz (en desarrollo,
 * `make mvp`), /tutorial sería la guía del propio panel: en los dos casos no se muestra.
 */
export const appTutorialHref = ({ protocol }, base = import.meta.env.BASE_URL) =>
  (protocol === 'http:' || protocol === 'https:') && base !== '/' && base !== './' ? '/tutorial' : null
