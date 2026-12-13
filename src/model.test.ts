import { describe, expect, it } from 'vitest'
import { initialState, money, nextDate, optionalPriceToCents, priceToCents, reduce, type Item, type Purchase } from './model'

const item: Item = { id: 'milk', name: 'Milk', quantity: '2 L', categoryId: 'dairy', bought: false, repeatDays: 7, nextDue: null, createdAt: '2026-12-01T10:00:00Z' }
const purchase: Purchase = { id: 'purchase-1', itemId: item.id, name: item.name, quantity: item.quantity, categoryId: item.categoryId, store: 'Local market', cents: 450, boughtAt: '2026-12-01T10:00:00Z' }
const withItem = () => reduce(initialState, { type: 'add', item })

describe('purchase rules', () => {
  it('records an unknown price separately from a free purchase', () => {
    const unknown = reduce(withItem(), { type: 'purchase', purchase: { ...purchase, cents: optionalPriceToCents(' ') }, nextDue: null })
    expect(unknown.items[0].bought).toBe(true)
    expect(unknown.purchases[0].cents).toBeNull()
    expect(money(unknown.purchases[0].cents, 'AUD')).toBe('Not recorded')
    expect(optionalPriceToCents('0')).toBe(0)
    expect(() => optionalPriceToCents('abc')).toThrow()
  })
  it('applies a receipt atomically so a bad line cannot partially change the list', () => {
    const before = withItem()
    expect(() => reduce(before, { type: 'batch', actions: [
      { type: 'purchase', purchase, nextDue: null },
      { type: 'add', item: { ...item, id: 'bad-line', categoryId: 'missing' } },
    ] })).toThrow()
    expect(before.purchases).toHaveLength(0)
    expect(before.items[0].bought).toBe(false)
  })
  it('rejects uncategorized items', () => expect(() => reduce(initialState, { type: 'add', item: { ...item, categoryId: 'missing' } })).toThrow())
  it('requires a store and an exact nonnegative cent amount', () => {
    for (const p of [{ ...purchase, store: ' ' }, { ...purchase, cents: -1 }, { ...purchase, cents: 4.5 }]) expect(() => reduce(withItem(), { type: 'purchase', purchase: p, nextDue: null })).toThrow()
  })
  it('records a purchase once even when an operation is retried', () => {
    const action = { type: 'purchase' as const, purchase, nextDue: '2026-12-08T10:00:00Z' }
    const bought = reduce(withItem(), action)
    expect(reduce(bought, action).purchases).toHaveLength(1)
    expect(bought.items[0].bought).toBe(true)
  })
  it('does not let concurrent purchases double-buy the same item', () => {
    const bought = reduce(withItem(), { type: 'purchase', purchase, nextDue: null })
    expect(() => reduce(bought, { type: 'purchase', purchase: { ...purchase, id: 'another-phone' }, nextDue: null })).toThrow('already been bought')
  })
  it('retains history when an item is removed', () => {
    const bought = reduce(withItem(), { type: 'purchase', purchase, nextDue: null })
    expect(reduce(bought, { type: 'remove', id: item.id }).purchases).toHaveLength(1)
  })
})
describe('recurrence and categories', () => {
  it.each([4, 14])('returns items after a custom %i-day interval', days => {
    const state = reduce(initialState, { type: 'add', item: { ...item, repeatDays: days } })
    const from = new Date('2026-12-01T10:00:00Z')
    const due = nextDate(days, from)!
    expect(new Date(due).getTime() - from.getTime()).toBe(days * 86400000)
    const bought = reduce(state, { type: 'purchase', purchase, nextDue: due })
    expect(reduce(bought, { type: 'restock', ids: [item.id], now: new Date(new Date(due).getTime() - 1).toISOString() }).items[0].bought).toBe(true)
    expect(reduce(bought, { type: 'restock', ids: [item.id], now: due }).items[0].bought).toBe(false)
  })
  it('rejects invalid repeat intervals', () => {
    for (const days of [0, -1, 1.5, 366, NaN]) expect(() => reduce(withItem(), { type: 'repeat', id: item.id, days, nextDue: null })).toThrow()
  })
  it('only returns bought staples after their due date', () => {
    const nextDue = '2026-12-08T10:00:00.000Z'
    const bought = reduce(withItem(), { type: 'purchase', purchase, nextDue })
    expect(reduce(bought, { type: 'restock', ids: ['milk'], now: '2026-12-07T10:00:00.000Z' }).items[0].bought).toBe(true)
    expect(reduce(bought, { type: 'restock', ids: ['milk'], now: nextDue }).items[0].bought).toBe(false)
    expect(nextDate(7, new Date('2026-12-01T10:00:00Z'))).toBe(nextDue)
  })
  it('moves items when deleting their category', () => {
    const moved = reduce(withItem(), { type: 'removeCategory', id: 'dairy', moveTo: 'pantry' })
    expect(moved.items[0].categoryId).toBe('pantry')
    expect(moved.categories.some(c => c.id === 'dairy')).toBe(false)
  })
  it('cannot delete the last category', () => expect(() => reduce(withItem(), { type: 'removeCategory', id: 'dairy', moveTo: 'dairy' })).toThrow())
})
describe('decimal money input', () => {
  it('converts decimal text without floating point rounding', () => {
    expect(priceToCents('0.29')).toBe(29)
    expect(priceToCents('4.5')).toBe(450)
    expect(priceToCents('0')).toBe(0)
  })
  it('rejects empty, signed, overprecise, exponential and nonfinite values', () => {
    for (const value of ['', '-2', '1.234', '1e3', 'NaN', 'Infinity', '0x10', '99999999999999999']) expect(() => priceToCents(value)).toThrow()
  })
})
