import { useState } from 'react'

/** Cuadro gris claro para productos sin foto o cuya foto no carga (las de images.rappi.cl necesitan internet). */
export const PLACEHOLDER_IMG =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"%3E%3Crect width="1" height="1" fill="%23f1f1f1"/%3E%3C/svg%3E'

const CDN = 'https://images.rappi.cl/'
// El CDN de Rappi achica la foto con `?d=…&e=webp&q=…` (el mismo formato de scripts/demo-photos.mjs) y redondea el
// tamaño pedido hacia arriba a los suyos: `d=100x100` da 128 px, `d=200x200` 256 px y `d=400x400` 512 px. Se pide el
// doble del tamaño en que se dibuja (pantallas retina), entre estos pocos tamaños fijos para que su caché sirva a todos.
// [hasta cuántos px CSS se dibuja, `d` que se pide]
const THUMBNAILS = [
  [64, 100],
  [128, 200],
  [256, 400],
]
const LARGEST = 800 // fotos de ancho completo (la portada de una tienda, la ficha de un producto)
const QUALITY = 60

/**
 * La dirección de la miniatura de `src` para dibujarla a `size` px CSS (su lado mayor). Solo las fotos del CDN de Rappi
 * que no piden ya un tamaño; lo demás queda igual (la demo sin conexión trae sus fotos como data URI desde
 * src/api/offline/photos.json, que las busca por su dirección original antes de llegar aquí).
 */
export function thumbnailUrl(src, size) {
  if (typeof src !== 'string' || !src.startsWith(CDN) || /[?&]d=/.test(src)) return src
  const d = THUMBNAILS.find(([css]) => size <= css)?.[1] ?? LARGEST
  return `${src}${src.includes('?') ? '&' : '?'}d=${d}x${d}&e=webp&q=${QUALITY}`
}

/**
 * `<img>` para fotos de productos y tiendas: perezosa y decodificada aparte por defecto (`eager` para las que
 * están arriba del todo); si falla o no hay `src`, muestra el cuadro de respaldo. `onError` propio se sigue llamando.
 * `size`: el lado mayor en px CSS con que se dibuja (por defecto, el de una tarjeta, 250): pide la miniatura del CDN.
 */
export default function Img({ src, alt = '', eager = false, size = 250, onError, ...rest }) {
  const [failed, setFailed] = useState(null)
  const broken = !src || failed === src
  return (
    <img
      src={broken ? PLACEHOLDER_IMG : thumbnailUrl(src, size)}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={(event) => {
        setFailed(src)
        onError?.(event)
      }}
      {...rest}
    />
  )
}
