import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { decodeSnapshot } from '../api/offline/snapshot'
import Img, { PLACEHOLDER_IMG, thumbnailUrl } from './Img'

afterEach(cleanup)

describe('Img', () => {
  test('perezosa y decodificada aparte por defecto; eager para las de arriba', () => {
    const { container, rerender } = render(<Img src="a.webp" />)
    const img = container.querySelector('img')
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('decoding')).toBe('async')
    expect(img.getAttribute('alt')).toBe('')
    rerender(<Img src="a.webp" eager alt="Foto" />)
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('alt')).toBe('Foto')
  })

  test('si la foto falla o no hay src, muestra el cuadro de respaldo y avisa al onError propio', () => {
    const onError = vi.fn()
    const { container, rerender } = render(<Img src="rota.webp" onError={onError} />)
    const img = container.querySelector('img')
    fireEvent.error(img)
    expect(img.getAttribute('src')).toBe(PLACEHOLDER_IMG)
    expect(onError).toHaveBeenCalledTimes(1)
    // Otra foto vuelve a intentarse.
    rerender(<Img src="nueva.webp" onError={onError} />)
    expect(img.getAttribute('src')).toBe('nueva.webp')
    rerender(<Img src={undefined} />)
    expect(img.getAttribute('src')).toBe(PLACEHOLDER_IMG)
  })

  test('pide al CDN de Rappi la miniatura al doble del tamaño en que se dibuja, con pocos tamaños fijos', () => {
    const photo = 'https://images.rappi.cl/products/foto.png'
    // El mismo formato que scripts/demo-photos.mjs; el CDN da 128, 256 y 512 px.
    expect(thumbnailUrl(photo, 26)).toBe(`${photo}?d=100x100&e=webp&q=60`)
    expect(thumbnailUrl(photo, 64)).toBe(`${photo}?d=100x100&e=webp&q=60`)
    expect(thumbnailUrl(photo, 99)).toBe(`${photo}?d=200x200&e=webp&q=60`)
    expect(thumbnailUrl(photo, 139)).toBe(`${photo}?d=400x400&e=webp&q=60`)
    expect(thumbnailUrl(photo, 250)).toBe(`${photo}?d=400x400&e=webp&q=60`)
    expect(thumbnailUrl(photo, 393)).toBe(`${photo}?d=800x800&e=webp&q=60`)
    expect(thumbnailUrl(`${photo}?v=2`, 26)).toBe(`${photo}?v=2&d=100x100&e=webp&q=60`)
    // Lo que ya pide un tamaño, lo de otro sitio, las fotos locales y los data URI quedan igual.
    expect(thumbnailUrl(`${photo}?d=100x100&e=webp&q=15`, 250)).toBe(`${photo}?d=100x100&e=webp&q=15`)
    expect(thumbnailUrl('https://otro.cdn.invalid/c.png', 26)).toBe('https://otro.cdn.invalid/c.png')
    expect(thumbnailUrl('/assets/tile.png', 26)).toBe('/assets/tile.png')
    expect(thumbnailUrl('data:image/webp;base64,AAA', 26)).toBe('data:image/webp;base64,AAA')
    expect(thumbnailUrl(undefined, 26)).toBeUndefined()

    const { container } = render(<Img src={photo} size={99} />)
    expect(container.querySelector('img').getAttribute('src')).toBe(`${photo}?d=200x200&e=webp&q=60`)
  })

  test('si la miniatura falla, el cuadro gris de siempre', () => {
    const { container } = render(<Img src="https://images.rappi.cl/products/rota.png" />)
    const img = container.querySelector('img')
    expect(img.getAttribute('src')).toContain('?d=400x400')
    fireEvent.error(img)
    expect(img.getAttribute('src')).toBe(PLACEHOLDER_IMG)
  })

  test('la demo sin conexión sigue encontrando sus fotos: las busca por la dirección original y Img no la toca', () => {
    const raw = {
      productFields: ['entity_type', 'entity_id', 'name', 'img'],
      imgPrefix: 'https://images.rappi.cl/products/',
      products: [['catalog_item', '7', 'Café', '~a.png']],
      search: { cafe: { groups: [{ products: [{ $p: 0 }] }] } },
    }
    const photos = { prefix: 'https://images.rappi.cl/', photos: { 'products/a.png': 'data:image/webp;base64,AAA' } }
    const { img } = decodeSnapshot(raw, photos).search.cafe.groups[0].products[0]
    expect(img).toBe('data:image/webp;base64,AAA')
    const { container } = render(<Img src={img} size={139} />)
    expect(container.querySelector('img').getAttribute('src')).toBe('data:image/webp;base64,AAA')
  })
})
