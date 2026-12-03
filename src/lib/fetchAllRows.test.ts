import { describe, expect, it } from 'vitest'
import { fetchAllRows } from './fetchAllRows'

describe('fetchAllRows', () => {
  it('loads records past the Supabase response limit', async () => {
    const rows = Array.from({ length: 1021 }, (_, id) => ({ id }))
    const result = await fetchAllRows(async (start, end) => ({
      data: rows.slice(start, end + 1),
      error: null,
    }))
    expect(result).toEqual({ data: rows, error: null })
  })

  it('returns an error without exposing a partial report', async () => {
    const error = { message: 'Page unavailable' }
    const result = await fetchAllRows(async (start) => start === 0
      ? { data: Array.from({ length: 500 }, (_, id) => ({ id })), error: null }
      : { data: null, error })
    expect(result).toEqual({ data: null, error })
  })

  it('turns a thrown network error into an error result', async () => {
    const result = await fetchAllRows<{ id: number }>(async () => {
      throw new Error('Failed to fetch')
    })
    expect(result).toEqual({ data: null, error: { message: 'Failed to fetch' } })
  })
})
