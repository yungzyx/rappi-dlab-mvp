// La guía del panel (/panel/tutorial, el QR de la presentación, o el botón "Guía"): un recorrido corto por lo que mirar
// primero. Es en vivo: solo cambia de vista, de sección y, al final, de fuente; nunca toca los datos (a diferencia de
// "Ver cómo funciona", src/demo/, que suma eventos de ejemplo). Cada paso dice dónde mirar (`view` y `section`, el id
// del título de la sección; sin `section`, `highlight` marca otra cosa) y, si hace falta, `source`.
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
const PROTOTYPE_NOW = SNAPSHOT_FROM_EXAMPLES
  ? 'Cambiamos la fuente a "Prototipo": en este archivo son respuestas de ejemplo de los tests, no uso real.'
  : SNAPSHOT_INFO
    ? `Cambiamos la fuente a "Prototipo": las mismas secciones, con lo que hicieron las personas que usaron la app de demostración (foto del ${formatDate(SNAPSHOT_INFO.fecha)}).`
    : 'Cambiamos la fuente a "Prototipo": las mismas secciones, con lo que hicieron las personas que usaron la app de demostración.'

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
    id: 'que-cambio',
    title: 'Qué cambió y cómo va',
    text: [
      '"Qué cambió" junta hasta 4 movimientos, lo más urgente primero.',
      'Debajo, "Cómo va": 3 indicadores de la última semana completa comparados con la de hace 4 semanas, y la frecuencia y quienes piden en 2 o más verticales, de 30 y 60 días.',
    ],
    view: 'resumen',
    section: 'que-cambio',
  },
  {
    id: 'que-decidir',
    title: 'Qué decidir',
    text: [
      `Cuatro preguntas: dónde está la venta cruzada, a quién estamos perdiendo, si funciona lo que ofrece ${AGENT_NAME} y qué buscan sin encontrar.`,
      `Cada una trae lo que dicen los datos y un enlace a su detalle (con "Simulados", la de ${AGENT_NAME} va sin cifra a propósito: ahí la aceptación es un supuesto).`,
    ],
    view: 'resumen',
    section: 'que-decidir',
    notes: { synthetic: 'Con "Simulados", son cifras de ejemplo (salvo la de Rappi, rotulada): no son evidencia.' },
  },
  {
    id: 'venta-cruzada',
    title: 'Dónde está la venta cruzada',
    text: [
      'La tesis del proyecto: quien combina verticales vuelve más.',
      'La escalera sale de la tabla que compartió Rappi: cada fila suma un grupo de verticales y muestra cuántos vuelven al mes siguiente.',
    ],
    view: 'clientes',
    section: 'venta-cruzada',
    // La sección es la tabla de Rappi (su rótulo lo dice): no cambia con la fuente.
    notes: {
      synthetic: 'Esta tabla es de Rappi y no cambia con la fuente. Con "Simulados", el resto es de ejemplo.',
      prototype: 'Esta tabla es de Rappi y no cambia con la fuente.',
    },
  },
  {
    id: 'ofertas',
    title: `Lo que ofrece ${AGENT_NAME}`,
    text: [
      'Cuántas ofertas mostró, cuántas se aceptaron (llegaron al carro) y en qué momento.',
      `Más abajo, "¿${AGENT_NAME} molesta?" cuenta a quienes lo ocultaron o lo silenciaron.`,
    ],
    view: 'mochi',
    section: 'ofertas',
  },
  {
    id: 'busquedas',
    title: 'Qué buscan y no encuentran',
    text: [
      `Búsquedas y preguntas a ${AGENT_NAME} sin resultado: qué falta, en qué vertical y para cuántas personas.`,
      'Lo buscado sin un concepto reconocido se ve tal cual solo si lo escribieron 5 o más personas; nunca un concepto sensible.',
    ],
    view: 'mochi',
    section: 'busquedas',
  },
  {
    id: 'hipotesis',
    title: 'Las tres hipótesis',
    text: [
      `H1: retención al mes siguiente (meta +2 puntos). H2: frecuencia y Restaurantes → Turbo (meta +10 %). H3: "¿Encontraste lo que buscabas?", sin umbral. Todas, contra un grupo de control con ${AGENT_NAME} apagado.`,
    ],
    view: 'experimentos',
    section: 'hipotesis',
  },
  {
    id: 'prototipo',
    title: 'Ahora, con "Prototipo"',
    text: [PROTOTYPE_NOW, 'Desde aquí, explora por tu cuenta.'],
    view: 'resumen',
    section: 'como-va',
    source: 'prototype',
  },
]

/** La nota de un paso con la fuente `source` a la vista, o null. */
export const stepNote = (step, source) => ({ ...DEFAULT_NOTES, ...step.notes })[source] ?? null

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
