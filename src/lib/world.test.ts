import { describe, expect, it } from 'vitest'
import { buildWorld } from './data'

describe('buildWorld from the joined map file', () => {
  it('matches the world built from separate items, pages and positions', () => {
    const items = [
      { id: 'aaaaaaaaaaa', url: 'https://a.example/post', host: 'a.example', status: 'Done', status_at: 1, saved_at: 2, saves: 1 },
      { id: 'bbbbbbbbbbb', url: 'https://b.example/x', host: 'b.example', status: 'Queue', status_at: 3, saved_at: 4, saves: 2 }
    ]
    const pages = [{ id: 'aaaaaaaaaaa', title: 'A post', image: '/i.png', site: 'A', words: 120, text_start: 10, text_bytes: 20 }]
    const positions = [{ id: 'aaaaaaaaaaa', x: 1.5, y: -2, region: 3, row: 0 }]
    const split = buildWorld({ items, pages, positions, regions: [], connections: [] })
    // The joined file has one row per item with nulls where a table had no row.
    const joined = items.map((item) => {
      const page = pages.find((row) => row.id === item.id)
      const place = positions.find((row) => row.id === item.id)
      return { ...item, title: null, image: null, site: null, words: null, text_start: null, text_bytes: null, x: null, y: null, region: null, row: null, ...page, ...place }
    })
    const merged = buildWorld({ items: joined, pages: joined, positions: joined.filter((row) => row.x != null), regions: [], connections: [] })
    expect(merged.items).toEqual(split.items)
    expect(merged.placed.map((item) => item.id)).toEqual(['aaaaaaaaaaa'])
    expect(merged.byId.get('bbbbbbbbbbb')?.x).toBeUndefined()
  })
})
