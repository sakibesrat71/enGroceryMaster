import { get, set } from 'idb-keyval'
import { createClient } from '@supabase/supabase-js'
import { initialState, reduce, type Action, type GroceryState } from './model'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const supabase = url && key ? createClient(url, key) : null
type Operation = { id: string; action: Action }
type Envelope = { base: GroceryState; pending: Operation[]; version: number }
type Snapshot = { data: GroceryState; ready: boolean; householdId: string | null; pending: number; status: string; error: string | null }
const empty = (): Envelope => ({ base: structuredClone(initialState), pending: [], version: 0 })

export class GroceryStore {
  private value = empty()
  private scope = 'device'
  private listeners = new Set<() => void>()
  private queue: Promise<unknown> = Promise.resolve()
  private snapshot: Snapshot = { data: initialState, ready: false, householdId: null, pending: 0, status: 'Loading your list…', error: null }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = () => this.snapshot
  private emit(status?: string, error: string | null = null) {
    let data = this.value.base
    try { for (const op of this.value.pending) data = reduce(data, op.action) } catch (e) { error = `${(e as Error).message} Your pending changes are preserved on this device.` }
    this.snapshot = { data, ready: true, householdId: this.scope === 'device' ? null : this.scope, pending: this.value.pending.length, status: status ?? (this.scope === 'device' ? 'Saved on this device' : this.value.pending.length ? 'Changes waiting to sync' : 'Household is up to date'), error }
    this.listeners.forEach(f => f())
  }
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn)
    this.queue = result.catch(e => { this.emit(undefined, (e as Error).message) })
    return result
  }
  private async persist(next: Envelope) {
    try { await set(`engrocery-v1:${this.scope}`, next) }
    catch { throw new Error('Could not save on this device. Free some storage and try again; this change was not saved.') }
    this.value = next
  }
  open = (householdId: string | null = null) => this.run(async () => {
    this.scope = householdId ?? 'device'
    this.value = await get<Envelope>(`engrocery-v1:${this.scope}`) ?? empty()
    this.emit()
  }).then(() => this.sync())
  dispatch = (action: Action) => this.run(async () => {
    // Validate against the current optimistic state before accepting the operation.
    reduce(this.snapshot.data, action)
    const next = this.scope === 'device'
      ? { ...this.value, base: reduce(this.value.base, action) }
      : { ...this.value, pending: [...this.value.pending, { id: crypto.randomUUID(), action }] }
    await this.persist(next)
    this.emit()
  }).then(() => { void this.sync(); })
  sync = () => this.run(async () => {
    if (!supabase || this.scope === 'device' || !navigator.onLine) { this.emit(); return }
    try {
      this.emit('Syncing household…')
      for (let attempt = 0; attempt < 20; attempt++) {
        const { data: remote, error } = await supabase.from('households').select('state,version').eq('id', this.scope).single()
        if (error) throw error
        await this.persist({ ...this.value, base: remote.state as GroceryState, version: remote.version })
        this.emit('Syncing household…')
        const operation = this.value.pending[0]
        if (!operation) { this.emit(); return }
        let next: GroceryState
        try { next = reduce(this.value.base, operation.action) }
        catch (e) { throw new Error(`Sync needs attention: ${(e as Error).message} Export your data before discarding pending changes.`) }
        const { data: result, error: writeError } = await supabase.rpc('save_household', {
          p_household: this.scope, p_version: this.value.version, p_state: next, p_mutation: operation.id,
        })
        if (writeError) throw writeError
        if (result?.applied === true) await this.persist({ ...this.value, base: result.state as GroceryState, pending: this.value.pending.slice(1), version: result.version })
      }
      this.emit('Still syncing. Tap refresh to continue.')
    } catch (e) { this.emit('Saved here · sync pending', (e as Error).message) }
  })
  discardPending = () => this.run(async () => {
    await this.persist({ ...this.value, pending: [] })
    this.emit()
  }).then(() => this.sync())
}

export const groceries = new GroceryStore()
