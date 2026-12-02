import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { SHORT_VIEW_NAMES, SIDEBAR } from './breakpoints.js'

const shell = readFileSync(resolve(import.meta.dirname, '../components/shell/shell.css'), 'utf8')

/** Los bloques `@media` de la hoja: { query, body }. */
const mediaBlocks = (css) =>
  css
    .split('@media ')
    .slice(1)
    .map((chunk) => ({ query: chunk.slice(0, chunk.indexOf(' {')), body: chunk }))

describe('the breakpoints the code uses are the ones in the stylesheet', () => {
  test('the short view names show exactly up to SHORT_VIEW_NAMES', () => {
    const shows = mediaBlocks(shell).filter(({ body }) => /\.tab-short \{\s*display: inline;/.test(body))
    expect(shows.map(({ query }) => query)).toEqual([SHORT_VIEW_NAMES])
  })

  test('the sidebar starts at SIDEBAR', () => {
    expect(mediaBlocks(shell).map(({ query }) => query)).toContain(SIDEBAR)
  })
})
