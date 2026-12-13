import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { initialState, reduce, type Item } from './model'

// Real PostgreSQL engine in WASM. Supabase's auth schema and pgcrypto-only
// functions are stand-ins here; actual crypto and Auth need hosted smoke tests.
const db = new PGlite()
const owner = '00000000-0000-0000-0000-000000000001'
const partner = '00000000-0000-0000-0000-000000000002'
const stranger = '00000000-0000-0000-0000-000000000003'
const item: Item = { id: 'milk', name: 'Milk', quantity: '2 L', categoryId: 'dairy', bought: false, repeatDays: null, nextDue: null, createdAt: '2026-12-01T10:00:00Z' }
let household: string
const asUser = async (id: string) => { await db.exec(`reset role; set role authenticated; set request.jwt.claim.sub = '${id}';`) }

beforeAll(async () => {
  await db.exec(`
    create schema auth; create schema extensions;
    create role anon; create role authenticated;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${owner}'),('${partner}'),('${stranger}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$ select decode(md5(random()::text), 'hex') $$;
    create function extensions.digest(input text, kind text) returns bytea language sql as $$ select decode(md5(input)||md5(input),'hex') $$;
    create publication supabase_realtime;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const file of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    const migration = readFileSync(new URL(file, directory), 'utf8').replace('create extension if not exists pgcrypto with schema extensions;', '')
    await db.exec(migration)
  }
  await asUser(owner)
  const result = await db.query<{ id: string }>('select public.create_household($1::jsonb) as id', [JSON.stringify(initialState)])
  household = result.rows[0].id
}, 60_000)
afterAll(async () => { await db.close() })

describe.sequential('household database isolation and writes', () => {
  it('allows the owner to read only their household', async () => {
    await asUser(owner)
    expect((await db.query('select * from public.households')).rows).toHaveLength(1)
    await asUser(stranger)
    expect((await db.query('select * from public.households')).rows).toHaveLength(0)
    await expect(db.query('select public.save_household($1,0,$2::jsonb,gen_random_uuid())', [household, JSON.stringify(initialState)])).rejects.toThrow('access denied')
  })
  it('rejects direct writes even for household members', async () => {
    await asUser(owner)
    const before = (await db.query('select version from public.households')).rows
    await expect(db.query('update public.households set version = 99')).rejects.toThrow('permission denied')
    expect((await db.query('select version from public.households')).rows).toEqual(before)
  })
  it('uses compare-and-swap and accepts retries without writing twice', async () => {
    await asUser(owner)
    const state = reduce(initialState, { type: 'add', item })
    const mutation = '00000000-0000-0000-0000-000000000011'
    const write = () => db.query<{ result: { applied: boolean; version: number } }>('select public.save_household($1,0,$2::jsonb,$3) as result', [household, JSON.stringify(state), mutation])
    expect((await write()).rows[0].result).toMatchObject({ applied: true, version: 1 })
    expect((await write()).rows[0].result).toMatchObject({ applied: true, version: 1 })
    const stale = await db.query<{ result: unknown }>('select public.save_household($1,0,$2::jsonb,gen_random_uuid()) as result', [household, JSON.stringify(state)])
    expect(stale.rows[0].result).toEqual({ applied: false })
  })
  it('enforces one category per item and a store/price on purchases', async () => {
    await asUser(owner)
    const invalid = { ...initialState, items: [{ ...item, categoryId: 'missing' }] }
    await expect(db.query('select public.save_household($1,1,$2::jsonb,gen_random_uuid())', [household, JSON.stringify(invalid)])).rejects.toThrow('Invalid grocery data')
    const missingPrice = { ...initialState, items: [{ ...item, bought: true }], purchases: [{ id: 'p', itemId: item.id, name: 'Milk', quantity: '2 L', categoryId: 'dairy', store: '', boughtAt: '2026-12-01T10:00:00Z' }] }
    await expect(db.query('select public.save_household($1,1,$2::jsonb,gen_random_uuid())', [household, JSON.stringify(missingPrice)])).rejects.toThrow('Invalid grocery data')
  })
  it('lets a partner join once and prevents a third member', async () => {
    await asUser(owner)
    const { rows } = await db.query<{ code: string }>('select public.new_invite($1) as code', [household])
    await asUser(partner)
    expect((await db.query('select public.join_household($1) as id', [rows[0].code])).rows[0]).toEqual({ id: household })
    expect((await db.query('select * from public.households')).rows).toHaveLength(1)
    await asUser(stranger)
    await expect(db.query('select public.join_household($1)', [rows[0].code])).rejects.toThrow('invalid or expired')
    await asUser(owner)
    await expect(db.query('select public.new_invite($1)', [household])).rejects.toThrow('two members')
  })
  it('bounds receipt model calls for each authenticated user', async () => {
    await asUser(owner)
    for (let i = 0; i < 20; i++) expect((await db.query('select public.reserve_receipt_scan($1) as ok', [household])).rows[0]).toEqual({ ok: true })
    expect((await db.query('select public.reserve_receipt_scan($1) as ok', [household])).rows[0]).toEqual({ ok: false })
    await asUser(stranger)
    await expect(db.query('select public.reserve_receipt_scan($1)', [household])).rejects.toThrow('access denied')
  })
  it('accepts a bought item with a store and unknown price', async () => {
    await asUser(owner)
    const state = reduce(reduce(initialState, { type: 'add', item }), { type: 'purchase', nextDue: null, purchase: { id: 'unknown-price', itemId: item.id, name: item.name, quantity: item.quantity, categoryId: item.categoryId, store: 'Aldi', cents: null, boughtAt: '2026-12-13T10:00:00Z' } })
    const result = await db.query<{ result: { applied: boolean; state: typeof state } }>('select public.save_household($1,1,$2::jsonb,gen_random_uuid()) as result', [household, JSON.stringify(state)])
    expect(result.rows[0].result.applied).toBe(true)
    expect(result.rows[0].result.state.purchases[0].cents).toBeNull()
  })
})
