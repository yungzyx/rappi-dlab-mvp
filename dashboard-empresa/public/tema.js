// Aplica el tema elegido antes de pintar, para no mostrar un destello del otro tema. Es un archivo (no un script en
// línea) para que la CSP del servidor (script-src 'self') lo deje correr; se carga sin `defer` ni `type="module"`.
// ?tema=claro u ?tema=oscuro en la dirección (p. ej. el QR de una presentación) lo fija como el botón (src/lib/useTheme.js).
const fromUrl = { claro: 'light', oscuro: 'dark' }[new URLSearchParams(location.search).get('tema')]
if (fromUrl) document.documentElement.dataset.theme = fromUrl
try {
  if (fromUrl) localStorage.setItem('panel-empresa:tema', fromUrl)
  const theme = localStorage.getItem('panel-empresa:tema')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {
  // Sin almacenamiento se sigue al sistema (o al de la dirección).
}
// En /tutorial (el QR de la presentación), sin tema en la dirección ni elegido: el claro, solo por esta visita
// (sessionStorage; no se guarda como elección y la próxima vez se sigue al sistema). Dura aunque la guía saque
// "tutorial" de la dirección (src/tutorial/) y se recargue; src/lib/useTheme.js lo lee igual.
if (!document.documentElement.dataset.theme) {
  const tutorial = /\/tutorial\/?$/.test(location.pathname)
  let visit = tutorial
  try {
    if (tutorial) sessionStorage.setItem('panel-empresa:tema-visita', 'light')
    visit = sessionStorage.getItem('panel-empresa:tema-visita') === 'light'
  } catch {
    // sin almacenamiento: solo en /tutorial
  }
  if (visit) document.documentElement.dataset.theme = 'light'
}
// Aplicado y guardado, se saca de la dirección: si no, el botón de tema no duraba (cada recarga volvía al de la
// dirección) y un enlace copiado lo arrastraba. Sin almacenamiento se queda: useTheme.js lo lee de ahí.
let saved = false
try {
  saved = Boolean(fromUrl) && localStorage.getItem('panel-empresa:tema') === fromUrl
} catch {
  // sin almacenamiento
}
if (saved) {
  const url = new URL(location.href)
  url.searchParams.delete('tema')
  history.replaceState(history.state, '', url)
}
