// Los cortes de ancho que decide también el código, no solo el CSS: los mismos de src/components/shell/shell.css (lo
// revisa breakpoints.test.js).

/** Desde aquí, la barra lateral con la marca, la fuente y las vistas; más angosto, las vistas van en una tira fija arriba. */
export const SIDEBAR = '(min-width: 1200px)'

/** Hasta aquí, cada vista con su nombre corto ("Clientes"); más ancho, con el largo ("Retención y venta cruzada"). */
export const SHORT_VIEW_NAMES = '(max-width: 639px)'
