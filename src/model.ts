export type Category = { id: string; name: string; color: string }
export type Item = { id: string; name: string; quantity: string; categoryId: string; bought: boolean; repeatDays: number | null; nextDue: string | null; createdAt: string }
export type Purchase = { id: string; itemId: string; name: string; quantity: string; categoryId: string; store: string; cents: number | null; boughtAt: string; receiptId?: string }
export type GroceryState = { categories: Category[]; items: Item[]; purchases: Purchase[]; currency: string }
export type Action =
  | { type: 'batch'; actions: Action[] }
  | { type: 'add'; item: Item }
  | { type: 'remove'; id: string }
  | { type: 'category'; category: Category }
  | { type: 'removeCategory'; id: string; moveTo: string }
  | { type: 'purchase'; purchase: Purchase; nextDue: string | null }
  | { type: 'repeat'; id: string; days: number | null; nextDue: string | null }
  | { type: 'restock'; ids: string[]; now: string }
  | { type: 'currency'; currency: string }

export const initialState: GroceryState = {
  categories: [
    { id: 'produce', name: 'Fruit & vegetables', color: '#5c8e45' },
    { id: 'dairy', name: 'Dairy & eggs', color: '#cc9942' },
    { id: 'pantry', name: 'Pantry', color: '#ac7863' },
    { id: 'household', name: 'Household', color: '#788ab9' },
  ], items: [], purchases: [], currency: 'AUD',
}

export function reduce(state: GroceryState, action: Action): GroceryState {
  switch (action.type) {
    case 'batch': return action.actions.reduce(reduce, state)
    case 'add': {
      validateRepeatDays(action.item.repeatDays)
      if (!action.item.name.trim() || !state.categories.some(c => c.id === action.item.categoryId)) throw new Error('Choose a name and category for this item.')
      if (state.items.some(i => i.id === action.item.id)) return state
      return { ...state, items: [...state.items, action.item] }
    }
    case 'remove': return { ...state, items: state.items.filter(i => i.id !== action.id) }
    case 'category': {
      if (!action.category.name.trim()) throw new Error('A category needs a name.')
      if (state.categories.some(c => c.id !== action.category.id && c.name.toLowerCase() === action.category.name.trim().toLowerCase())) throw new Error('That category already exists.')
      return { ...state, categories: [...state.categories.filter(c => c.id !== action.category.id), action.category] }
    }
    case 'removeCategory': {
      if (action.id === action.moveTo || !state.categories.some(c => c.id === action.moveTo)) throw new Error('Choose another category for these items.')
      return { ...state, categories: state.categories.filter(c => c.id !== action.id), items: state.items.map(i => i.categoryId === action.id ? { ...i, categoryId: action.moveTo } : i) }
    }
    case 'purchase': {
      if (state.purchases.some(p => p.id === action.purchase.id)) return state
      if (!action.purchase.store.trim()) throw new Error('Enter a store for this purchase.')
      if (action.purchase.cents !== null && (!Number.isSafeInteger(action.purchase.cents) || action.purchase.cents < 0)) throw new Error('Enter a valid price or leave it blank.')
      if (!state.items.some(i => i.id === action.purchase.itemId)) throw new Error('This item was removed. Add it again before recording a purchase.')
      if (state.items.find(i => i.id === action.purchase.itemId)?.bought) throw new Error('This item has already been bought. Add it back to the list first.')
      return { ...state, items: state.items.map(i => i.id === action.purchase.itemId ? { ...i, bought: true, nextDue: action.nextDue } : i), purchases: [...state.purchases, action.purchase] }
    }
    case 'repeat': {
      validateRepeatDays(action.days)
      return { ...state, items: state.items.map(i => i.id === action.id ? { ...i, repeatDays: action.days, nextDue: action.nextDue } : i) }
    }
    case 'restock': return { ...state, items: state.items.map(i => action.ids.includes(i.id) && i.bought && (!i.nextDue || i.nextDue <= action.now) ? { ...i, bought: false, nextDue: null } : i) }
    case 'currency': {
      if (state.purchases.length) throw new Error('Currency cannot change once purchases are recorded.')
      return { ...state, currency: action.currency }
    }
  }
}

export function priceToCents(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) throw new Error('Use a price like 4.50, with up to two decimal places.')
  const [whole, fraction = ''] = value.trim().split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents) || cents > 100_000_000) throw new Error('That price is too large.')
  return cents
}

export function nextDate(days: number | null, from = new Date()): string | null {
  validateRepeatDays(days)
  if (days === null) return null
  const date = new Date(from)
  date.setDate(date.getDate() + days)
  return date.toISOString()
}

export function validateRepeatDays(days: number | null) {
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new Error('Choose a repeat interval from 1 to 365 days, or don’t repeat.')
}

export function optionalPriceToCents(value: string): number | null {
  return value.trim() ? priceToCents(value) : null
}

export function money(cents: number | null, currency: string) {
  if (cents === null) return 'Not recorded'
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100)
}

export type ReceiptLine = { name: string; price: string; quantity: string; itemId: string; categoryId: string; selected: boolean }
export type Receipt = { id: string; store: string; currency: string; lines: ReceiptLine[] }
