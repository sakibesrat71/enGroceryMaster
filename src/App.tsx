import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { ShoppingBag, Plus, Search, Check, X, Leaf, Milk, Package, House, MoreHorizontal, ReceiptText, Repeat2, Settings2, Users, Download, Camera, LoaderCircle, WifiOff, RefreshCw, Trash2, ChevronDown, CalendarDays, ArrowUpRight, CircleHelp, LogOut } from 'lucide-react'
import { groceries, supabase } from './store'
import RepeatInterval from './RepeatInterval'
import { initialState, money, nextDate, optionalPriceToCents, type Action, type Item, type Receipt, type ReceiptLine } from './model'
import type { Session } from '@supabase/supabase-js'

type Tab = 'list' | 'history' | 'repeat' | 'settings'
type Modal = 'add' | 'categories' | 'household' | 'install' | 'receipt' | null
const categoryIcons = [Leaf, Milk, Package, House]
const dateLabel = (date: string) => new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const ErrorContext = createContext<string | null>(null)

function Dialog({ title, subtitle, children, close }: { title: string; subtitle?: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const error = useContext(ErrorContext)
  useEffect(() => { ref.current?.showModal(); return () => ref.current?.close() }, [])
  return <dialog ref={ref} className="dialog" onCancel={close} onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div className="dialog-top"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={20} /></button></div>{error && <p className="error-banner" role="alert">{error}</p>}{children}
  </dialog>
}

export default function App() {
  const snapshot = useSyncExternalStore(groceries.subscribe, groceries.getSnapshot)
  const { data, ready, householdId } = snapshot
  const [tab, setTab] = useState<Tab>('list')
  const [modal, setModal] = useState<Modal>(null)
  const [buying, setBuying] = useState<Item | null>(null)
  const [repeatingItem, setRepeatingItem] = useState<Item | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [showBought, setShowBought] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [session, setSession] = useState<Session | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [scanning, setScanning] = useState(false)
  const [addDocked, setAddDocked] = useState(false)
  const [installEvent, setInstallEvent] = useState<(Event & { prompt: () => Promise<void> }) | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW()
  const notify = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(''), 4500) }
  const act = async (fn: () => Promise<unknown>, success?: string) => { try { setError(''); await fn(); if (success) notify(success); return true } catch (e) { setError((e as Error).message); return false } }

  useEffect(() => {
    if (tab !== 'list' || !ready) { setAddDocked(false); return }
    const updateDock = () => {
      const remaining = document.documentElement.scrollHeight - window.innerHeight - window.scrollY
      setAddDocked(remaining <= 8)
    }
    updateDock()
    window.addEventListener('scroll', updateDock, { passive: true })
    window.addEventListener('resize', updateDock)
    const observer = new ResizeObserver(updateDock)
    observer.observe(document.body)
    return () => { observer.disconnect(); window.removeEventListener('scroll', updateDock); window.removeEventListener('resize', updateDock) }
  }, [tab, ready])

  useEffect(() => {
    void groceries.open().catch(e => setError(e.message))
    const change = () => { setOnline(navigator.onLine); if (navigator.onLine) void groceries.sync() }
    const install = (e: Event) => { e.preventDefault(); setInstallEvent(e as typeof installEvent) }
    window.addEventListener('online', change); window.addEventListener('offline', change); window.addEventListener('beforeinstallprompt', install)
    return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); window.removeEventListener('beforeinstallprompt', install) }
  }, [])
  useEffect(() => {
    if (!supabase) return
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: auth } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => auth.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!supabase || !session) return
    let cancelled = false
    void supabase.from('memberships').select('household_id').eq('user_id', session.user.id).limit(1).then(({ data: rows, error }) => {
      if (error) setError(error.message)
      if (!cancelled && rows?.[0]) void groceries.open(rows[0].household_id).catch(e => setError(e.message))
    })
    return () => { cancelled = true }
  }, [session?.user.id])
  useEffect(() => {
    if (!supabase || !householdId) return
    const channel = supabase.channel(`household:${householdId}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'households', filter: `id=eq.${householdId}` }, () => { void groceries.sync() }).subscribe()
    const interval = window.setInterval(() => { void groceries.sync() }, 30_000)
    return () => { void supabase?.removeChannel(channel); clearInterval(interval) }
  }, [householdId])
  useEffect(() => {
    if (!ready) return
    const restock = () => {
      const now = new Date().toISOString()
      const ids = groceries.getSnapshot().data.items.filter(i => i.bought && i.repeatDays && i.nextDue && i.nextDue <= now).map(i => i.id)
      if (ids.length) void groceries.dispatch({ type: 'restock', ids, now }).catch(e => setError(e.message))
    }
    restock(); const interval = window.setInterval(restock, 60_000)
    return () => clearInterval(interval)
  }, [ready, data.items])

  const pending = data.items.filter(i => !i.bought)
  const bought = data.items.filter(i => i.bought)
  const repeat = data.items.filter(i => i.repeatDays)
  const recentPurchases = [...data.purchases].reverse()
  const now = new Date()
  const monthSpend = data.purchases.filter(p => { const date = new Date(p.boughtAt); return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() }).reduce((sum, p) => sum + (p.cents ?? 0), 0)
  const visible = (showBought ? bought : pending).filter(i => (filter === 'all' || i.categoryId === filter) && i.name.toLowerCase().includes(search.toLowerCase()))
  const getCategory = (id: string) => data.categories.find(c => c.id === id)
  const lastPrice = (id: string) => recentPurchases.find(p => p.itemId === id && p.cents !== null)
  const exportData = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'enGroceryMaster-backup.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const scan = async (file?: File) => {
    if (!file) return
    if (!supabase || !session || !householdId) { setError('Receipt scanning needs a connected household and the Gemini function. Your photo has not been uploaded.'); setModal('household'); return }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError('Choose a JPEG, PNG or WebP receipt. On iPhone, take a new photo or export HEIC as JPEG.'); return }
    if (file.size > 6 * 1024 * 1024) { setError('Choose a receipt photo smaller than 6 MB.'); return }
    setScanning(true); setError('')
    try {
      const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file) })
      const { data: result, error } = await supabase.functions.invoke('scan-receipt', { body: { householdId, mimeType: file.type, image: base64 } })
      if (error) throw new Error('Could not scan the receipt. Check the deployed function and Gemini configuration, then try again.')
      const lines: ReceiptLine[] = result.items.map((line: { name: string; price: number; quantity?: string }) => ({ name: line.name, price: Number(line.price).toFixed(2), quantity: line.quantity || '1', itemId: pending.find(i => i.name.toLowerCase() === line.name.toLowerCase())?.id ?? '', categoryId: data.categories[0].id, selected: true }))
      setReceipt({ id: crypto.randomUUID(), store: result.store ?? '', currency: result.currency ?? '', lines }); setModal('receipt')
    } catch (e) { setError((e as Error).message) } finally { setScanning(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const startScan = () => {
    if (!supabase || !session || !householdId) { setModal('household'); return }
    fileRef.current?.click()
  }

  const navigation = [
    { id: 'list' as Tab, icon: ShoppingBag, title: 'Shopping list', badge: pending.length },
    { id: 'history' as Tab, icon: ReceiptText, title: 'Purchase history' },
    { id: 'repeat' as Tab, icon: Repeat2, title: 'Regular buys', badge: repeat.length || undefined },
  ]
  return <ErrorContext.Provider value={error || snapshot.error}><div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#" onClick={e => { e.preventDefault(); setTab('list') }}><span className="brand-icon"><ShoppingBag size={23} /></span><span><b>enGrocery<span>Master</span></b><small>A little more together.</small></span></a>
      <button className="household-switch" onClick={() => setModal('household')}><span className="household-icon"><House size={18} /></span><span><strong>Our household</strong><small>{householdId ? 'Shared with your household' : 'Personal device · not shared'}</small></span><ChevronDown size={16} /></button>
      <p className="nav-label">YOUR EVERYDAY</p>
      <nav aria-label="Main navigation">{navigation.map(({ id, icon: Icon, title, badge }) => <button key={id} className={`nav-item ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}><Icon size={20} /><span>{title}</span>{badge !== undefined && <span className="nav-badge">{badge}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="together-card"><div className="avatar-stack"><span>S</span><span><Users size={15} /></span></div><strong>Better with your other half.</strong><p>One list. Fewer “did you get the milk?” messages.</p><button onClick={() => setModal('household')}>{householdId ? 'Manage household' : 'Connect your household'}<ArrowUpRight size={15} /></button></div><button className={`nav-item ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}><Settings2 size={19} /><span>Settings</span></button><div className="sidebar-foot"><span className="mini-logo">en</span><span>Made for your everyday.</span></div></div>
    </aside>
    <main>
      <header className="topbar"><span className="breadcrumb">Our household <span>/</span> {tab === 'list' ? 'Shopping list' : tab === 'history' ? 'Purchase history' : tab === 'repeat' ? 'Regular buys' : 'Settings'}</span><div className="topbar-actions"><span className={`sync-label ${!online ? 'offline' : ''}`}>{!online ? <WifiOff size={14} /> : <span className="status-dot" />}{!online ? 'Offline · saved here' : householdId ? snapshot.status : 'On this device'}</span><button className="icon-button help" aria-label="Installation help" onClick={() => setModal('install')}><CircleHelp size={19} /></button><button className="profile-avatar" onClick={() => setModal('household')} aria-label="Household account">{session?.user.email?.[0]?.toUpperCase() ?? 'S'}</button></div></header>
      <div className="main-content">
        {needRefresh && <div className="banner">A new version is ready.<button onClick={() => void updateServiceWorker(true)}>Update app</button></div>}
        {(error || snapshot.error) && <div className="error-banner" role="alert">{error || snapshot.error}<button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
        {!ready ? <div className="empty"><LoaderCircle className="spin" />Loading your list…</div> : <>
          <div className="page-heading"><div><p className="eyebrow">LESS REMEMBERING, MORE LIVING</p><h1>{tab === 'list' ? 'Let’s get the good stuff.' : tab === 'history' ? 'Every little purchase.' : tab === 'repeat' ? 'The things you always need.' : 'Make yourself at home.'}</h1><p>{tab === 'list' ? 'Your everyday essentials, all in one happy little list.' : tab === 'history' ? 'What you bought, where you found it, and what you paid.' : tab === 'repeat' ? 'Your staples return to the list when it’s time to stock up.' : 'Your household, your categories, your way.'}</p></div>{tab === 'list' && <button className="primary" onClick={() => setModal('add')}><Plus size={19} /> Add item</button>}</div>
          {tab === 'list' && <>
            <div className="stat-grid"><div className="stat" role="group" aria-label={`${pending.length} items to buy`} title="Items to buy"><span className="stat-icon green"><ShoppingBag size={21} /></span><div><span>On your list</span><strong>{pending.length}<small>items to pick up</small></strong></div></div><div className="stat" role="group" aria-label={`${bought.length} items bought`} title="Items bought"><span className="stat-icon amber"><Check size={21} /></span><div><span>All picked up</span><strong>{bought.length}<small>little wins</small></strong></div></div><div className="stat" role="group" aria-label={`Recorded this month: ${money(monthSpend, data.currency)}`} title={`Recorded this month (${data.currency})`}><span className="stat-icon lavender"><ReceiptText size={21} /></span><div><span>Recorded this month</span><strong>{money(monthSpend, data.currency)}<small>{data.currency}</small></strong></div></div></div>
            <div className="list-layout"><section className="list-panel"><div className="list-toolbar"><div className="segmented"><button className={!showBought ? 'selected' : ''} onClick={() => setShowBought(false)}>To buy <span>{pending.length}</span></button><button className={showBought ? 'selected' : ''} onClick={() => setShowBought(true)}>Bought <span>{bought.length}</span></button></div><button className="icon-button" aria-label="Manage categories" onClick={() => setModal('categories')}><Settings2 size={19} /></button></div>
              <div className="list-filters"><label className="search-field"><Search size={17} /><input aria-label="Search items" placeholder="Find something on your list…" value={search} onChange={e => setSearch(e.target.value)} /></label><select aria-label="Filter by category" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All categories</option>{data.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div className="groups">{data.categories.map((category, index) => { const items = visible.filter(i => i.categoryId === category.id); const Icon = categoryIcons[index % categoryIcons.length]; if (!items.length) return null; return <div className="category-group" key={category.id}><div className="category-title"><span style={{ color: category.color }}><Icon size={17} /></span><h2>{category.name}</h2><span className="count">{items.length}</span><span className="category-line" /></div>{items.map(item => { const last = lastPrice(item.id); return <div className={`item-row ${item.bought ? 'bought' : ''}`} key={item.id}><button className="item-check" aria-label={item.bought ? `Add ${item.name} back to list` : `Buy ${item.name}`} onClick={() => item.bought ? void act(() => groceries.dispatch({ type: 'restock', ids: [item.id], now: '9999-12-31T00:00:00.000Z' }), 'Back on your list') : setBuying(item)}>{item.bought && <Check size={15} />}</button><div className="item-info"><strong>{item.name}</strong><span>{item.quantity}{last && <> <i>·</i> Last paid {money(last.cents, data.currency)} at {last.store}</>}</span></div>{item.repeatDays && <span className="repeat-tag"><Repeat2 size={12} /><span>Every {item.repeatDays === 1 ? 'day' : `${item.repeatDays} days`}</span></span>}<details className="item-menu"><summary aria-label={`Options for ${item.name}`}><MoreHorizontal size={19} /></summary><div><button onClick={() => setRepeatingItem(item)}><Repeat2 size={15} />{item.repeatDays ? 'Change repeat interval' : 'Set repeat interval'}</button><button className="danger" onClick={() => void act(() => groceries.dispatch({ type: 'remove', id: item.id }), 'Item removed; purchase history kept')}><Trash2 size={15} />Remove item</button></div></details></div> })}</div> })}
                {!visible.length && <div className="empty"><span className="empty-icon"><ShoppingBag size={29} /></span><h3>{search || filter !== 'all' ? 'Nothing matches just yet.' : showBought ? 'Your little wins will live here.' : 'A fresh list, a fresh start.'}</h3><p>{search || filter !== 'all' ? 'Try another search or category.' : showBought ? 'Record a store and price when you pick something up.' : 'Add what you need. We’ll keep it all together.'}</p>{!showBought && !search && filter === 'all' && <button className="primary" onClick={() => setModal('add')}><Plus size={17} />Add your first item</button>}</div>}
              </div><button className="inline-add" onClick={() => setModal('add')}><Plus size={18} />Forgot something? Add it here.</button><div className="list-footer"><span>{visible.length} {showBought ? 'bought' : 'to buy'} · {data.categories.filter(c => visible.some(i => i.categoryId === c.id)).length} categories</span><span><Check size={13} />{householdId ? snapshot.pending ? `${snapshot.pending} waiting to sync` : 'Shared household' : 'Saved on this device'}</span></div>
            </section><aside className="right-rail"><div className="receipt-card"><span className="receipt-art"><ReceiptText size={41} strokeWidth={1.4} /><span><Check size={13} /></span></span><span className="pill">LESS TYPING, MORE TIME</span><h2>Receipt? Meet list.</h2><p>Snap your receipt. Review the items and prices, then tick off what made it home.</p><button className="primary" disabled={scanning} onClick={startScan}>{scanning ? <LoaderCircle className="spin" size={17} /> : <Camera size={17} />}{scanning ? 'Reading receipt…' : 'Scan a receipt'}</button><small>{householdId ? 'Photos are processed by Gemini. Review before saving.' : 'Connect your household to enable scanning.'}</small></div><div className="regular-card"><span className="rail-icon"><Repeat2 size={20} /></span><h3>Milk. Bread. Repeat.</h3><p>Set your usuals to repeat and they’ll return when you need them.</p><button onClick={() => setTab('repeat')}>Meet your regular buys <ArrowUpRight size={15} /></button></div><div className="tiny-note"><Leaf size={17} /><p>A little planning goes a long way.<br />Buy what you need. Waste a little less.</p></div></aside></div>
          </>}
          {tab === 'history' && <section className="content-panel"><div className="panel-heading"><div><h2>Purchase history <span className="count">{data.purchases.length}</span></h2><p>Recorded prices are totals for each quantity. Blank prices are shown as “Not recorded”.</p></div><button className="secondary" onClick={exportData}><Download size={16} />Export</button></div>{!recentPurchases.length ? <div className="empty"><ReceiptText size={32} /><h3>Your story starts with the first shop.</h3><p>Mark an item bought to record its price and store.</p></div> : recentPurchases.map(p => <div className="purchase-row" key={p.id}><span className="purchase-icon"><ShoppingBag size={19} /></span><div><strong>{p.name}</strong><p>{p.store} <i>·</i> {p.quantity} <i>·</i> {dateLabel(p.boughtAt)}</p></div><strong>{money(p.cents, data.currency)}</strong></div>)}</section>}
          {tab === 'repeat' && <section className="content-panel"><div className="panel-heading"><div><h2>Your regular buys</h2><p>Due items return when the app opens. Background push reminders are coming next.</p></div><Repeat2 size={23} /></div>{!repeat.length ? <div className="empty"><Repeat2 size={32} /><h3>Make room for your usuals.</h3><p>Choose a repeat interval when adding an item, or from its options menu.</p><button className="primary" onClick={() => setModal('add')}><Plus size={17} />Add a regular buy</button></div> : repeat.map(item => <div className="purchase-row" key={item.id}><span className="purchase-icon"><CalendarDays size={19} /></span><div><strong>{item.name}</strong><p>{item.repeatDays === 1 ? 'Every day' : `Every ${item.repeatDays} days`} <i>·</i> {item.nextDue ? `Next: ${dateLabel(item.nextDue)}` : 'On your shopping list'}</p></div><button className="text-button" onClick={() => setRepeatingItem(item)}>Change interval</button></div>)}</section>}
          {tab === 'settings' && <section className="settings-grid"><div className="content-panel settings-panel"><h2>A home for everything</h2><p>Organize your list with categories that make sense to you.</p><button className="secondary" onClick={() => setModal('categories')}><Settings2 size={16} />Manage categories</button><hr /><h2>Your household</h2><p>{householdId ? 'Your list is connected. Changes sync while both devices are online.' : 'Your list currently lives on this device. Connect a household to shop together.'}</p><button className="secondary" onClick={() => setModal('household')}><Users size={16} />{householdId ? 'Manage household' : 'Connect household'}</button><hr /><h2>Currency</h2><label className="field"><span>Used for every price in your household</span><select disabled={data.purchases.length > 0} value={data.currency} onChange={e => void act(() => groceries.dispatch({ type: 'currency', currency: e.target.value }))}>{['AUD', 'USD', 'GBP', 'EUR', 'BDT', 'CAD', 'NZD', 'INR'].map(c => <option key={c}>{c}</option>)}</select></label>{data.purchases.length > 0 && <small>Currency is fixed after the first purchase so history stays accurate.</small>}</div><div className="content-panel settings-panel"><h2>Take your list with you</h2><p>Install enGroceryMaster on your Home Screen for quick access, including when you’re offline.</p><button className="secondary" onClick={() => setModal('install')}><Download size={16} />Install app</button><hr /><h2>Your data, yours to keep</h2><p>Download your items, categories, and purchase history as a JSON backup.</p><button className="secondary" onClick={exportData}><Download size={16} />Export backup</button>{snapshot.pending > 0 && <><hr /><h2>Pending changes</h2><p>{snapshot.pending} changes are saved here and waiting to sync.</p><button className="secondary" onClick={() => void groceries.sync()}><RefreshCw size={16} />Retry sync</button><button className="text-button danger" onClick={() => { if (window.confirm('Discard ALL unsynced changes on this device and use the household copy? Export a backup first.')) void act(groceries.discardPending) }}>Discard unsynced changes</button></>}</div></section>}
        </>}
        <footer className="page-footer"><span>enGroceryMaster</span><span>A little less remembering. A little more together.</span><button onClick={() => setModal('install')}>Get the app <Download size={12} /></button></footer>
        {tab === 'list' && ready && <div className="add-dock" aria-hidden="true" />}
      </div>
    </main>
    {tab === 'list' && ready && <button className={`thumb-add ${addDocked ? 'is-docked' : ''}`} aria-label="Add item to shopping list" title="Add item" onClick={() => setModal('add')}><Plus size={30} strokeWidth={2.5} aria-hidden="true" /></button>}
    <nav className="mobile-nav" aria-label="Mobile navigation">{[...navigation, { id: 'settings' as Tab, icon: Settings2, title: 'Settings' }].map(({ id, icon: Icon, title }) => <button className={tab === id ? 'active' : ''} key={id} onClick={() => setTab(id)}><Icon size={21} /><span>{id === 'list' ? 'List' : id === 'history' ? 'History' : id === 'repeat' ? 'Regulars' : title}</span></button>)}</nav>
    {notice && <div className="toast" role="status"><Check size={17} />{notice}</div>}
    <input ref={fileRef} type="file" className="visually-hidden" aria-label="Choose receipt photo" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e => void scan(e.target.files?.[0])} />
    {modal === 'add' && <Dialog title="Something for the list?" subtitle="Give it a home, and we’ll remember the rest." close={() => setModal(null)}><form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = new FormData(e.currentTarget); const item: Item = { id: crypto.randomUUID(), name: String(form.get('name')).trim(), quantity: String(form.get('quantity')).trim() || '1', categoryId: String(form.get('category')), repeatDays: form.get('repeatDays') ? Number(form.get('repeatDays')) : null, nextDue: null, bought: false, createdAt: new Date().toISOString() }; if (await act(() => groceries.dispatch({ type: 'add', item }), `${item.name} added to your list`)) setModal(null) }}><label className="field"><span>Item name</span><input autoFocus name="name" placeholder="e.g. Whole milk" required maxLength={120} /></label><div className="form-grid"><label className="field"><span>Quantity / size</span><input name="quantity" placeholder="e.g. 2 litres" maxLength={60} /></label><label className="field"><span>Category</span><select name="category" required>{data.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div><RepeatInterval /><button className="primary full" type="submit"><Plus size={18} />Add to shopping list</button></form></Dialog>}
    {repeatingItem && <Dialog title={`Repeat ${repeatingItem.name}`} subtitle="Choose when this item should return to your list." close={() => setRepeatingItem(null)}><form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = new FormData(e.currentTarget); const days = form.get('repeatDays') ? Number(form.get('repeatDays')) : null; const lastBought = recentPurchases.find(p => p.itemId === repeatingItem.id); if (await act(() => groceries.dispatch({ type: 'repeat', id: repeatingItem.id, days, nextDue: repeatingItem.bought ? nextDate(days, lastBought ? new Date(lastBought.boughtAt) : new Date()) : null }), 'Repeat interval updated')) setRepeatingItem(null) }}><RepeatInterval defaultDays={repeatingItem.repeatDays} /><button className="primary full" type="submit"><Check size={18} />Save repeat interval</button></form></Dialog>}
    {buying && <Dialog title={`Picked up ${buying.name}?`} subtitle="Record the store. Add a price now, or leave it blank." close={() => setBuying(null)}><form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = new FormData(e.currentTarget); await act(async () => { const cents = optionalPriceToCents(String(form.get('price'))); await groceries.dispatch({ type: 'purchase', purchase: { id: crypto.randomUUID(), itemId: buying.id, name: buying.name, quantity: buying.quantity, categoryId: buying.categoryId, store: String(form.get('store')).trim(), cents, boughtAt: new Date().toISOString() }, nextDue: nextDate(buying.repeatDays) }); setBuying(null) }, 'Purchase saved. One less thing to remember.') }}><label className="field"><span>Where did you buy it?</span><input autoFocus name="store" placeholder="Store name" defaultValue={lastPrice(buying.id)?.store} required maxLength={100} list="stores" /></label><datalist id="stores">{[...new Set(data.purchases.map(p => p.store))].map(s => <option key={s}>{s}</option>)}</datalist><label className="field"><span>Total paid for {buying.quantity} ({data.currency}) · optional</span><input name="price" inputMode="decimal" placeholder="Leave blank if unknown" pattern="[0-9]+(\.[0-9]{1,2})?" /></label><p className="form-note">{buying.repeatDays ? `We’ll put this back on the list in ${buying.repeatDays} days.` : 'A blank price is saved as “Not recorded” and excluded from spending totals.'}</p><button className="primary full" type="submit"><Check size={18} />Mark as bought</button></form></Dialog>}
    {modal === 'categories' && <Dialog title="A home for every item" subtitle="Create categories to match how you shop." close={() => setModal(null)}><div className="category-editor">{data.categories.map(c => <div key={c.id}><span className="category-dot" style={{ background: c.color }} /><strong>{c.name}</strong><small>{data.items.filter(i => i.categoryId === c.id).length} items</small>{data.categories.length > 1 && <button className="icon-button danger" aria-label={`Remove ${c.name}`} onClick={() => { const other = data.categories.find(cat => cat.id !== c.id)!; if (window.confirm(`Remove ${c.name}? Its items will move to ${other.name}.`)) void act(() => groceries.dispatch({ type: 'removeCategory', id: c.id, moveTo: other.id })) }}><Trash2 size={16} /></button>}</div>)}</div><form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const formElement = e.currentTarget; const form = new FormData(formElement); if (await act(() => groceries.dispatch({ type: 'category', category: { id: crypto.randomUUID(), name: String(form.get('name')).trim(), color: String(form.get('color')) } }), 'Category added')) formElement.reset() }}><label className="field"><span>New category</span><input name="name" placeholder="e.g. Snacks & treats" required maxLength={60} /></label><div className="color-field"><label>Colour <input type="color" name="color" defaultValue="#678f72" /></label><button className="primary" type="submit"><Plus size={17} />Add category</button></div></form></Dialog>}
    {modal === 'install' && <Dialog title="Your list, one tap away." subtitle="Install on your phone. No app store needed." close={() => setModal(null)}><div className="install-steps"><h3>On iPhone</h3><p>Open your hosted app link in Safari. Tap <strong>Share</strong>, choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>. Enable “Open as Web App” if shown.</p><h3>On Android</h3><p>Open the hosted link in Chrome, tap its menu, then <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>{installEvent && <button className="primary full" onClick={() => { void installEvent.prompt(); setInstallEvent(null) }}><Download size={17} />Install enGroceryMaster</button>}<p className="form-note">Installation needs an HTTPS deployment. Offline lists work after your first visit. Receipt scanning and household sync need an internet connection.</p></div></Dialog>}
    {modal === 'household' && <Household session={session} householdId={householdId} close={() => setModal(null)} act={act} />}
    {modal === 'receipt' && receipt && <ReceiptReview receipt={receipt} pending={pending} categories={data.categories} currency={data.currency} close={() => { setModal(null); setReceipt(null) }} save={async (reviewed) => {
      await act(async () => {
        if (!reviewed.store.trim()) throw new Error('Enter the receipt’s store name.')
        if (reviewed.currency && reviewed.currency.toUpperCase() !== data.currency) throw new Error(`This receipt uses ${reviewed.currency}; your household uses ${data.currency}. Use manual entry for a converted amount.`)
        const selected = reviewed.lines.filter(l => l.selected)
        if (!selected.length) throw new Error('Select at least one receipt item.')
        selected.forEach(l => { optionalPriceToCents(l.price); if (!l.name.trim()) throw new Error('Every selected line needs a name.') })
        const matched = selected.filter(l => l.itemId).map(l => l.itemId)
        if (new Set(matched).size !== matched.length) throw new Error('Two receipt lines match the same item. Combine their prices or choose “Add as a new item”.')
        const actions: Action[] = []
        for (const line of selected) {
          let item = groceries.getSnapshot().data.items.find(i => i.id === line.itemId)
          if (!item) { item = { id: crypto.randomUUID(), name: line.name, quantity: line.quantity, categoryId: line.categoryId, bought: false, repeatDays: null, nextDue: null, createdAt: new Date().toISOString() }; actions.push({ type: 'add', item }) }
          actions.push({ type: 'purchase', purchase: { id: `${reviewed.id}:${selected.indexOf(line)}`, itemId: item.id, name: item.name, categoryId: item.categoryId, quantity: line.quantity, store: reviewed.store.trim(), cents: optionalPriceToCents(line.price), boughtAt: new Date().toISOString(), receiptId: reviewed.id }, nextDue: nextDate(item.repeatDays) })
        }
        await groceries.dispatch({ type: 'batch', actions })
        setReceipt(null); setModal(null)
      }, 'Reviewed purchases saved')
    }} />}
  </div></ErrorContext.Provider>
}

function Household({ session, householdId, close, act }: { session: Session | null; householdId: string | null; close: () => void; act: (fn: () => Promise<unknown>, success?: string) => Promise<boolean> }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [invite, setInvite] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="Shopping is better together." subtitle="One private household. The same list on both phones." close={close}>
    {!supabase ? <div className="setup-message"><Users size={32} /><h3>Your list works here already.</h3><p>Household sharing needs the Supabase connection. The repository includes the database migration and a step-by-step setup guide.</p><p>Until setup is complete, this list stays on this device. Receipt scanning and background reminders aren’t active.</p><button className="primary full" onClick={close}>Keep building my list</button></div>
      : !session ? <form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = new FormData(e.currentTarget); setBusy(true); await act(async () => { const credentials = { email: String(form.get('email')), password: String(form.get('password')) }; const { data, error } = mode === 'signin' ? await supabase!.auth.signInWithPassword(credentials) : await supabase!.auth.signUp(credentials); if (error) throw error; if (mode === 'signup' && !data.session) setInvite('Check your email to confirm your account, then sign in here.') }); setBusy(false) }}><div className="segmented auth-tabs"><button type="button" className={mode === 'signin' ? 'selected' : ''} onClick={() => setMode('signin')}>Sign in</button><button type="button" className={mode === 'signup' ? 'selected' : ''} onClick={() => setMode('signup')}>Create account</button></div><label className="field"><span>Email</span><input name="email" type="email" autoComplete="email" required /></label><label className="field"><span>Password</span><input name="password" type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={8} required /></label>{invite && <p className="form-note">{invite}</p>}<button className="primary full" disabled={busy}>{busy && <LoaderCircle size={17} className="spin" />}{mode === 'signin' ? 'Sign in' : 'Create account'}</button></form>
        : householdId ? <div className="setup-message"><div className="connected-badge"><Check size={18} />Household connected</div><p>Signed in as {session.user.email}. Each partner uses their own account.</p><button className="secondary full" onClick={() => void act(async () => { const { data, error } = await supabase!.rpc('new_invite', { p_household: householdId }); if (error) throw error; setInvite(data) })}><Users size={17} />Generate partner invite</button>{invite && <div className="invite-code"><p>Ask your partner to create an account and enter this code. Single use, expires in 24 hours. Generating another invalidates this one.</p><code>{invite}</code><button className="text-button" onClick={() => void navigator.clipboard.writeText(invite)}>Copy code</button></div>}<button className="text-button" onClick={() => void act(async () => { await supabase!.auth.signOut(); await groceries.open(); close() })}><LogOut size={16} />Sign out</button></div>
          : <div className="setup-message"><p>Create a household using your current device list, or join your partner’s household. Joining keeps your device list separate.</p><button className="primary full" disabled={busy} onClick={async () => { setBusy(true); await act(async () => { const { data, error } = await supabase!.rpc('create_household', { p_state: groceries.getSnapshot().data }); if (error) throw error; await groceries.open(data); close() }); setBusy(false) }}><House size={17} />Create our household</button><div className="or-divider">or join your partner</div><form onSubmit={async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = new FormData(e.currentTarget); setBusy(true); await act(async () => { const { data, error } = await supabase!.rpc('join_household', { p_code: String(form.get('code')).trim() }); if (error) throw error; await groceries.open(data); close() }); setBusy(false) }}><label className="field"><span>Partner’s invitation code</span><input name="code" required autoComplete="off" /></label><button className="secondary full" disabled={busy}>Join household</button></form></div>}
  </Dialog>
}

function ReceiptReview({ receipt, pending, categories, currency, close, save }: { receipt: Receipt; pending: Item[]; categories: typeof initialState.categories; currency: string; close: () => void; save: (r: Receipt) => Promise<void> }) {
  const [reviewed, setReviewed] = useState(receipt)
  const [busy, setBusy] = useState(false)
  const patch = (index: number, update: Partial<ReceiptLine>) => setReviewed(r => ({ ...r, lines: r.lines.map((l, i) => i === index ? { ...l, ...update } : l) }))
  return <Dialog title="Let’s check that receipt." subtitle="AI can misread receipts. Check every price and match before saving." close={close}><form onSubmit={async e => { e.preventDefault(); setBusy(true); await save(reviewed); setBusy(false) }}><label className="field"><span>Store</span><input required value={reviewed.store} onChange={e => setReviewed(r => ({ ...r, store: e.target.value }))} /></label>{reviewed.currency && reviewed.currency !== currency && <p className="error-banner">Receipt currency: {reviewed.currency}. Household currency: {currency}.</p>}<div className="receipt-lines">{reviewed.lines.map((line, index) => <div className="receipt-line" key={index}><label className="check-field"><input type="checkbox" checked={line.selected} onChange={e => patch(index, { selected: e.target.checked })} /><input aria-label={`Receipt item ${index + 1}`} required={line.selected} value={line.name} onChange={e => patch(index, { name: e.target.value })} /></label><div className="form-grid"><label className="field"><span>Total price ({currency}) · optional</span><input inputMode="decimal" placeholder="Not recorded" value={line.price} onChange={e => patch(index, { price: e.target.value })} /></label><label className="field"><span>Match to list</span><select value={line.itemId} onChange={e => patch(index, { itemId: e.target.value })}><option value="">Add as a new item</option>{pending.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label></div>{!line.itemId && <label className="field"><span>Category</span><select value={line.categoryId} onChange={e => patch(index, { categoryId: e.target.value })}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}</div>)}</div><button className="primary full" disabled={busy || !reviewed.lines.some(l => l.selected)}>{busy ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}Save reviewed purchases</button></form></Dialog>
}
