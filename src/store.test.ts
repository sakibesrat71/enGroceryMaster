import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initialState, reduce, type GroceryState, type Item } from './model'

const fake = vi.hoisted(() => ({ disk: new Map(), remote: null as unknown, version: 0, mutations: new Set(), fail: false, conflict: false, lostResponse: false, failDisk: false }))
vi.mock('idb-keyval', () => ({ get: async (key: string) => structuredClone(fake.disk.get(key)), set: async (key: string, value: unknown) => { if (fake.failDisk) throw new Error('Quota'); fake.disk.set(key, structuredClone(value)) } }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ single: async () => fake.fail ? { error: new Error('Offline') } : { data: { state: structuredClone(fake.remote), version: fake.version } } }) }) }),
  rpc: async (_name: string, args: { p_mutation: string; p_version: number; p_state: GroceryState }) => {
    if (fake.fail) return { error: new Error('Offline') }
    if (fake.conflict) { fake.conflict = false; fake.remote = reduce(fake.remote as GroceryState, { type: 'add', item: { ...item, id: 'wife', name: 'Bread' } }); fake.version++ }
    if (fake.mutations.has(args.p_mutation)) return { data: { applied: true, state: structuredClone(fake.remote), version: fake.version } }
    if (args.p_version !== fake.version) return { data: { applied: false } }
    fake.remote = structuredClone(args.p_state); fake.version++; fake.mutations.add(args.p_mutation)
    if (fake.lostResponse) { fake.lostResponse = false; return { error: new Error('Response lost after server commit') } }
    return { data: { applied: true, state: structuredClone(fake.remote), version: fake.version } }
  },
}) }))
const item: Item = { id: 'mine', name: 'Milk', quantity: '2 L', categoryId: 'dairy', bought: false, repeatDays: null, nextDue: null, createdAt: '2026-12-01T10:00:00Z' }

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co'); vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable')
  vi.stubGlobal('navigator', { onLine: true })
  fake.disk.clear(); fake.remote = structuredClone(initialState); fake.version = 0; fake.mutations.clear(); fake.fail = false; fake.conflict = false; fake.lostResponse = false; fake.failDisk = false
  vi.resetModules()
})

describe('persistent household sync', () => {
  it('rebases a local edit when the other phone writes first', async () => {
    const { GroceryStore } = await import('./store'); const store = new GroceryStore()
    await store.open('home'); fake.conflict = true
    await store.dispatch({ type: 'add', item }); await store.sync()
    expect((fake.remote as GroceryState).items.map(i => i.name).sort()).toEqual(['Bread', 'Milk'])
    expect(store.getSnapshot().pending).toBe(0)
  })
  it('keeps offline changes after a reload and uploads them on reconnection', async () => {
    const { GroceryStore } = await import('./store'); const store = new GroceryStore()
    await store.open('home'); fake.fail = true
    await store.dispatch({ type: 'add', item }); await store.sync()
    const reloaded = new GroceryStore(); await reloaded.open('home')
    expect(reloaded.getSnapshot().data.items[0].name).toBe('Milk')
    expect(reloaded.getSnapshot().pending).toBe(1)
    fake.fail = false; await reloaded.sync()
    expect((fake.remote as GroceryState).items).toHaveLength(1)
    expect(reloaded.getSnapshot().pending).toBe(0)
  })
  it('does not duplicate a purchase when the server response was lost', async () => {
    const { GroceryStore } = await import('./store'); const store = new GroceryStore()
    await store.open('home'); await store.dispatch({ type: 'add', item }); await store.sync()
    fake.lostResponse = true
    await store.dispatch({ type: 'purchase', nextDue: null, purchase: { id: 'purchase', itemId: item.id, name: item.name, quantity: item.quantity, categoryId: item.categoryId, store: 'Market', cents: 450, boughtAt: '2026-12-01T10:00:00Z' } }); await store.sync()
    expect((fake.remote as GroceryState).purchases).toHaveLength(1)
    expect(store.getSnapshot().pending).toBe(0)
  })
  it('does not report success when device storage fails', async () => {
    const { GroceryStore } = await import('./store'); const store = new GroceryStore()
    await store.open(); fake.failDisk = true
    await expect(store.dispatch({ type: 'add', item })).rejects.toThrow('Could not save')
    expect(store.getSnapshot().data.items).toHaveLength(0)
  })
  it('keeps a device list separate from the household list', async () => {
    const { GroceryStore } = await import('./store'); const store = new GroceryStore()
    await store.open(); await store.dispatch({ type: 'add', item })
    await store.open('home'); expect(store.getSnapshot().data.items).toHaveLength(0)
    await store.open(); expect(store.getSnapshot().data.items).toHaveLength(1)
  })
})
