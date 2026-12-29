// Data layer. Two backends with the same API:
//  - Supabase (production): set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. Team signs in with email and password.
//  - Demo (default): fictional seed data kept in this browser (localStorage, wrapped in try/catch).
import { seed } from './seed.js'
import { t } from './i18n.js'
import { score, derive, DEFAULT_WEIGHTS } from './score.js'

const KEY = 'iam_portal_demo_v1'
const SB_URL = import.meta.env.VITE_SUPABASE_URL
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
// ?demo in the URL always forces the sample-data demo (for sales presentations), even when Supabase is configured.
const FORCE_DEMO = (() => { try { return new URLSearchParams(location.search).has('demo') } catch { return false } })()
export const MODE = SB_URL && SB_KEY && !FORCE_DEMO ? 'supabase' : 'demo'

let db = null          // { parcels, inventory, lists, imports, settings }
let sb = null
let session = null
const subs = new Set()
export const onChange = f => { subs.add(f); return () => subs.delete(f) }
// During bulk work (skip trace of 80 homes, imports) hold repaints and paint once at the end.
let hold = 0, missed = false
const emit = () => { if (hold) { missed = true; return } subs.forEach(f => f()) }
export async function quietly(fn) {
  hold++
  try { return await fn() } finally { hold--; if (!hold && missed) { missed = false; emit() } }
}
const uid = p => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const weights = () => ({ ...DEFAULT_WEIGHTS, ...(db?.settings?.weights || {}) })

function enrich(p) {
  const s = score(p, weights())
  p._score = s.score; p._parts = s.parts; p._d = s.d
  const tags = new Set(p.tags || [])
  if (s.d.equityPct >= 40) tags.add('high_equity'); else tags.delete('high_equity')
  if (s.d.absentee) tags.add('absentee')
  if (s.d.taxDue > 0) tags.add('tax_delinquent')
  if (p.foreclosure) tags.add('foreclosure')
  if (p.homestead) tags.add('homestead')
  if (p.over65) tags.add('over65')
  if (p.valueEstimated) tags.add('value_est'); else tags.delete('value_est')
  p.tags = [...tags]
  return p
}
export const rescoreAll = () => { db.parcels.forEach(enrich); persist(); emit() }

function persist() {
  if (MODE !== 'demo') return
  try {
    const clean = { ...db, parcels: db.parcels.map(({ _score, _parts, _d, ...p }) => p) }
    localStorage.setItem(KEY, JSON.stringify(clean))
  } catch { /* storage full or blocked: keep working in memory */ }
}

// ---------- init / auth ----------
export async function init() {
  if (MODE === 'demo') {
    try { const raw = localStorage.getItem(KEY); if (raw) db = JSON.parse(raw) } catch { db = null }
    if (!db || !Array.isArray(db.parcels)) db = seed()
    db.parcels.forEach(enrich)
    persist()
    return { ready: true }
  }
  const { createClient } = await import('@supabase/supabase-js')
  sb = createClient(SB_URL, SB_KEY)
  const { data } = await sb.auth.getSession()
  session = data.session
  sb.auth.onAuthStateChange((_e, s) => { session = s })
  if (!session) return { ready: false, needsLogin: true }
  await loadRole()
  await loadRemote()
  loadMessages().catch(() => {})
  loadSequences().catch(() => {})
  loadVoiceCalls().catch(() => {})
  loadFinance().catch(() => {})
  setInterval(() => { if (!document.hidden) loadMessages().catch(() => {}) }, 30000)
  return { ready: true }
}
export const client = () => sb
export const authHeader = () => (session ? { Authorization: `Bearer ${session.access_token}` } : {})
export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email: String(email).trim(), password })
  if (error) throw error
  session = data.session
}
export async function changePassword(password) {
  if (MODE === 'demo') return
  const { error } = await sb.auth.updateUser({ password })
  if (error) throw error
}
export async function signOut(stay = false) { if (sb) await sb.auth.signOut(); session = null; if (!stay) location.reload() }
// Role of the signed in user: admin / agent / viewer. Demo acts as admin.
let myRole = MODE === 'demo' ? 'admin' : null
export const role = () => myRole
let myOrg = MODE === 'demo' ? 'I AM Real Estate' : null, platform = MODE === 'demo', myOrgId = null
export const orgName = () => myOrg
let myBrand = {}
export const brand = () => (MODE === 'demo' ? (db.settings.demoBrand || {}) : myBrand)
export async function saveBrand(b) {
  const clean = { logo: b.logo || null, color: b.color || null, website: b.website || null }
  if (MODE === 'demo') { db.settings.demoBrand = clean; persist(); emit(); return }
  const { error } = await sb.rpc('set_brand', { p_logo: clean.logo, p_color: clean.color, p_website: clean.website })
  if (error) throw new Error(/function|schema/i.test(error.message) ? t('brand.e_sql') : t('team.e_error'))
  myBrand = clean; emit()
}
export async function brandFromSite(url) {
  if (MODE === 'demo') throw new Error(t('brand.e_demo'))
  const r = await fetch('/api/brand?url=' + encodeURIComponent(url), { headers: authHeader() })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(t('brand.e_site'))
  return j
}
export const isPlatform = () => platform
export const isAdmin = () => myRole === 'admin'
// Technical tools only for admins who open the portal with ?advanced (or #advanced).
const ADV = 'iam_adv'
export function advanced() {
  if (!isAdmin()) return false
  try {
    if (/[?&]advanced\b/.test(location.search) || /[?&]advanced\b/.test(location.hash)) sessionStorage.setItem(ADV, '1')
    return sessionStorage.getItem(ADV) === '1'
  } catch { return /advanced/.test(location.search + location.hash) }
}
export function leaveAdvanced() { try { sessionStorage.removeItem(ADV) } catch {} }

// ---------- team (admins) ----------
// Production: /api/admin/users (service role stays on the server). Demo: a local mock list.
async function adminApi(method, payload, query = '') {
  const r = await fetch('/api/admin/users' + query, { method, headers: { 'Content-Type': 'application/json', ...authHeader() }, body: payload ? JSON.stringify(payload) : undefined })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { const k = 'team.e_' + (j.code || 'error'); throw new Error(t(k) !== k ? t(k) : t('team.e_error')) }
  return j
}
const demoTeam = () => {
  if (!db.settings.demoTeam) db.settings.demoTeam = [
    { id: 'u-1', name: 'Nadim', email: 'nadim@iamrealestate.co', role: 'admin', created_at: '2026-10-02T15:00:00Z' },
    { id: 'u-2', name: 'Andrea Ruiz', email: 'andrea@iamrealestate.co', role: 'agent', created_at: '2026-10-20T15:00:00Z' },
    { id: 'u-3', name: 'Luis Ortega', email: 'luis@iamrealestate.co', role: 'viewer', created_at: '2026-11-04T15:00:00Z' },
  ]
  return db.settings.demoTeam
}
export async function teamList() {
  if (MODE === 'demo') return demoTeam().map(m => ({ ...m }))
  return (await adminApi('GET')).members || []
}
export async function teamCreate(m) {
  if (MODE === 'demo') { demoTeam().push({ id: uid('u'), name: m.name, email: m.email, role: m.role, created_at: new Date().toISOString() }); persist(); return }
  await adminApi('POST', m)
}
export async function teamUpdate(id, patch) {
  if (MODE === 'demo') { const m = demoTeam().find(x => x.id === id); if (m && patch.role) m.role = patch.role; persist(); return }
  await adminApi('PATCH', { id, ...patch })
}
export async function teamRemove(id) {
  if (MODE === 'demo') { db.settings.demoTeam = demoTeam().filter(x => x.id !== id); persist(); return }
  await adminApi('DELETE', { id })
}
// ---------- companies (platform owner) ----------
async function orgApi(method, payload) {
  const r = await fetch('/api/admin/orgs', { method, headers: { 'Content-Type': 'application/json', ...authHeader() }, body: payload ? JSON.stringify(payload) : undefined })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { const k = 'org.e_' + (j.code || 'error'); throw new Error(t(k) !== k ? t(k) : (t('team.e_' + (j.code || 'error')) !== 'team.e_' + (j.code || 'error') ? t('team.e_' + j.code) : t('team.e_error'))) }
  return j
}
const demoOrgs = () => {
  if (!db.settings.demoOrgs) db.settings.demoOrgs = [
    { id: 'o-1', name: 'I AM Real Estate', active: true, members: 3, properties: 42, current: true, created_at: '2026-10-02T15:00:00Z' },
    { id: 'o-2', name: 'Sun City Home Buyers', active: true, members: 2, properties: 0, current: false, created_at: '2026-11-15T15:00:00Z' },
  ]
  return db.settings.demoOrgs
}
export async function orgList() { return MODE === 'demo' ? demoOrgs().map(o => ({ ...o })) : (await orgApi('GET')).orgs || [] }
export async function orgCreate(o) {
  if (MODE === 'demo') { demoOrgs().push({ id: uid('o'), name: o.name, active: true, members: 1, properties: 0, current: false, created_at: new Date().toISOString() }); persist(); return }
  await orgApi('POST', o)
}
export async function orgEnter(id) {
  if (MODE === 'demo') { demoOrgs().forEach(o => { o.current = o.id === id }); persist(); return }
  await orgApi('POST', { action: 'enter', id }); location.reload()
}
export async function orgUpdate(id, patch) {
  if (MODE === 'demo') { const o = demoOrgs().find(x => x.id === id); if (o) Object.assign(o, patch); persist(); return }
  await orgApi('PATCH', { id, ...patch })
}
export async function orgRemove(id, confirm) {
  if (MODE === 'demo') { db.settings.demoOrgs = demoOrgs().filter(x => x.id !== id); persist(); return }
  await orgApi('DELETE', { id, confirm })
}
export const myId = () => session?.user?.id || (MODE === 'demo' ? 'u-1' : null)
async function loadRole() {
  try {
    // First run: the API makes the first signed in user admin when the team is empty.
    const r = await fetch('/api/admin/users?me=1', { headers: authHeader() })
    if (r.ok) { const j = await r.json(); myRole = j.role || null; myOrg = j.org || null; myOrgId = j.orgId || null; platform = !!j.platform; myBrand = j.brand || {}; return }
  } catch {}
  try {
    const { data } = await sb.from('team_members').select('role').eq('user_id', session.user.id).maybeSingle()
    myRole = data?.role || null
  } catch { myRole = null }
}
export const userName = () => (MODE === 'demo' ? 'Robert' : session?.user?.user_metadata?.name || session?.user?.user_metadata?.full_name || '')
export const userEmail = () => session?.user?.email || (MODE === 'demo' ? 'demo@iam.portal' : '')

export function resetDemo() { try { localStorage.removeItem(KEY) } catch {} db = seed(); db.parcels.forEach(enrich); persist(); emit() }

// ---------- reads ----------
export const parcels = () => db.parcels
export const parcel = id => db.parcels.find(p => p.id === id)
export const inventory = () => db.inventory
export const lists = () => db.lists
export const imports = () => db.imports
export const settings = () => db.settings

// ---------- writes ----------
export async function updateParcel(id, patch) {
  const p = parcel(id); if (!p) return
  Object.assign(p, patch); enrich(p)
  if (sb) await sbUpdateParcel(p, patch)
  persist(); emit()
}
export async function addActivity(id, kind, body) {
  const p = parcel(id); if (!p) return
  const a = { id: uid('a'), kind, body, at: new Date().toISOString(), by: userEmail() }
  p.activities = [a, ...(p.activities || [])]
  if (sb) { const { data } = await sb.from('activities').insert({ parcel_id: id, kind, body }).select('id').single(); if (data) a.id = data.id }
  persist(); emit()
}
export async function addTask(id, title, due) {
  const p = parcel(id); if (!p) return
  const tk = { id: uid('t'), title, due: due || null, done: false }
  p.tasks = [...(p.tasks || []), tk]
  if (sb) { const { data, error } = await sb.from('tasks').insert({ parcel_id: id, title, due_on: due || null }).select('id').single(); if (error) { p.tasks = p.tasks.filter(x => x !== tk); throw new Error(t('team.e_error') + ' (' + error.message + ')') } tk.id = data.id }
  persist(); emit()
}
export async function toggleTask(id, taskId) {
  const p = parcel(id); const tk = p?.tasks?.find(x => x.id === taskId); if (!tk) return
  tk.done = !tk.done
  if (sb) await sb.from('tasks').update({ done: tk.done }).eq('id', taskId)
  persist(); emit()
}
// Undo and fix on a property: remove a phone, a lien, a task or a note entered by mistake; fix a lien; delete the property.
export async function removeContact(id, value) {
  const p = parcel(id); if (!p) return
  if (sb && isUuid(id)) { const { error } = await sb.from('contacts').delete().eq('parcel_id', id).eq('value', value); if (error) throw error }
  p.contacts = (p.contacts || []).filter(c => c.value !== value)
  persist(); emit()
}
export async function updateLien(id, idx, patch) {
  const p = parcel(id); const l = p?.liens?.[idx]; if (!l) return
  if (sb && isUuid(l.id)) { const { error } = await sb.from('liens').update({ lien_type: patch.type ?? l.type, holder: patch.holder ?? l.holder, amount: patch.amount ?? l.amount, recorded_date: (patch.recorded ?? l.recorded) || null }).eq('id', l.id); if (error) throw error }
  Object.assign(l, patch); enrich(p); persist(); emit()
}
export async function removeLien(id, idx) {
  const p = parcel(id); const l = p?.liens?.[idx]; if (!l) return
  if (sb && isUuid(id)) {
    let q = sb.from('liens').delete()
    q = isUuid(l.id) ? q.eq('id', l.id) : q.eq('parcel_id', id).eq('lien_type', l.type).eq('holder', l.holder || '')
    const { error } = await q; if (error) throw error
  }
  p.liens = p.liens.filter((_, i) => i !== idx); enrich(p); persist(); emit()
}
export async function removeTask(id, taskId) {
  const p = parcel(id); if (!p) return
  if (sb && isUuid(taskId)) { const { error } = await sb.from('tasks').delete().eq('id', taskId); if (error) throw error }
  p.tasks = (p.tasks || []).filter(x => x.id !== taskId); persist(); emit()
}
export async function removeActivity(id, actId) {
  const p = parcel(id); if (!p) return
  if (sb && isUuid(actId)) { const { error } = await sb.from('activities').delete().eq('id', actId); if (error) throw error }
  p.activities = (p.activities || []).filter(x => x.id !== actId); persist(); emit()
}
export async function deleteParcel(id) {
  if (sb && isUuid(id)) { const { error } = await sb.from('parcels').delete().eq('id', id); if (error) throw error }
  db.parcels = db.parcels.filter(p => p.id !== id); persist(); emit()
}
export async function addContacts(id, contacts) {
  const p = parcel(id); if (!p) return
  const have = new Set((p.contacts || []).map(c => c.value))
  const fresh = contacts.filter(c => !have.has(c.value))
  p.contacts = [...(p.contacts || []), ...fresh]
  if (sb && fresh.length) await sb.from('contacts').insert(fresh.map(c => ({ parcel_id: id, kind: c.kind, value: c.value, phone_type: c.phoneType, dnc: c.dnc, litigator: c.litigator, confidence: c.confidence, provider: c.provider })))
  persist(); emit()
}

export async function createList(name, ids = []) {
  const l = { id: uid('list'), name, desc: '', ids: [...new Set(ids)], createdAt: new Date().toISOString() }
  if (sb) {
    const { data } = await sb.from('lists').insert({ name }).select('id').single()
    if (data) l.id = data.id
    if (ids.length) await sb.from('list_items').insert(l.ids.map(parcel_id => ({ list_id: l.id, parcel_id })))
  }
  db.lists.unshift(l); persist(); emit(); return l
}
export async function addToList(listId, ids) {
  const l = db.lists.find(x => x.id === listId); if (!l) return
  const add = ids.filter(id => !l.ids.includes(id))
  l.ids.push(...add)
  if (sb && add.length) await sb.from('list_items').upsert(add.map(parcel_id => ({ list_id: listId, parcel_id })))
  persist(); emit()
}
export async function removeFromList(listId, id) {
  const l = db.lists.find(x => x.id === listId); if (!l) return
  l.ids = l.ids.filter(x => x !== id)
  if (sb) await sb.from('list_items').delete().eq('list_id', listId).eq('parcel_id', id)
  persist(); emit()
}
export async function deleteList(listId) {
  db.lists = db.lists.filter(x => x.id !== listId)
  if (sb) await sb.from('lists').delete().eq('id', listId)
  persist(); emit()
}
// Dedupe: same normalized address appearing twice in parcels collapses into the richer record.
export function dedupeIds(ids) {
  const seen = new Map()
  for (const id of ids) {
    const p = parcel(id); if (!p) continue
    const k = normAddr(p.address) + '|' + (p.zip || '')
    if (!seen.has(k)) seen.set(k, id)
  }
  return [...seen.values()]
}
export const normAddr = s => String(s || '').toUpperCase().replace(/[.,#]/g, '').replace(/\s+/g, ' ')
  .replace(/\bSTREET\b/g, 'ST').replace(/\bAVENUE\b/g, 'AVE').replace(/\bDRIVE\b/g, 'DR').replace(/\bROAD\b/g, 'RD').replace(/\bBOULEVARD\b/g, 'BLVD').trim()

// Delete a home entered by mistake (its statements, rents and bills go with it). For a home they sold or no longer own,
// use "No longer ours" instead, which keeps the history.
export async function deleteInventory(id) {
  if (sb && isUuid(id)) { const { error } = await sb.from('inventory').delete().eq('id', id); if (error) throw error }
  db.inventory = db.inventory.filter(x => x.id !== id)
  if (db.obligations) db.obligations = db.obligations.filter(o => o.invId !== id)
  persist(); emit()
}
export async function saveInventory(item) {
  const fromOb = item._fromOb; delete item._fromOb
  const before = db.inventory.find(x => x.id === item.id)
  const i = db.inventory.findIndex(x => x.id === item.id)
  if (!item.id) item.id = uid('inv')
  if (i >= 0) db.inventory[i] = item; else db.inventory.unshift(item)
  if (sb) {
    const row = { address: item.address, zip: item.zip, status: item.status, acquired_on: item.acquiredOn || null, purchase_price: item.purchasePrice, rehab_budget: item.rehabBudget, rehab_actual: item.rehabActual, arv: item.arv, list_price: item.listPrice || null, sold_price: item.soldPrice || null, sold_on: item.soldOn || null, tenant_name: item.tenant || null, monthly_rent: item.rent || null, holding_cost_month: item.holdingMonth || null, notes: item.notes || null, ...(item.listing ? { listing: item.listing } : {}), ...(isUuid(item.parcelId) ? { parcel_id: item.parcelId } : {}) }
    const { data, error } = isUuid(item.id) ? await sb.from('inventory').update(row).eq('id', item.id) : await sb.from('inventory').insert(row).select('id').single()
    if (error) { if (before) db.inventory[i] = before; else db.inventory = db.inventory.filter(x => x !== item); emit(); throw new Error(t('team.e_error') + ' (' + error.message + ')') }
    if (data) item.id = data.id
  }
  persist(); emit()
  // The other way: rent or tenant changed on the home card updates its rent in Cartera (same numbers everywhere).
  if (!fromOb && before && (+before.rent !== +item.rent || before.tenant !== item.tenant)) {
    const ob = soleRent(item.id)
    if (ob && (+ob.amount !== +item.rent || (item.tenant && ob.party !== item.tenant))) await saveObligation({ ...ob, amount: +item.rent || ob.amount, party: item.tenant || ob.party }).catch(() => {})
  }
  return item
}
// Rehab: itemized repairs per home. Loaded when the rehab window opens; the total spent updates the home.
export async function rehabItems(invId) {
  if (!sb || !isUuid(invId)) return (db.rehab ||= {})[invId] || []
  const { data, error } = await sb.from('rehab_items').select('*').eq('inventory_id', invId).order('created_at')
  if (error) throw new Error(/relation|schema cache/i.test(error.message) ? t('rh.e_sql') : t('team.e_error'))
  return (data || []).map(r => ({ id: r.id, area: r.area || '', item: r.item, vendor: r.vendor || '', estimate: r.estimate == null ? null : +r.estimate, actual: r.actual == null ? null : +r.actual, status: r.status, notes: r.notes || '', at: r.paid_at || r.created_at || null }))
}
async function rehabTotals(invId, list) {
  const v = db.inventory.find(x => x.id === invId); if (!v) return
  const spent = list.reduce((a, r) => a + (+r.actual || 0), 0)
  v.rehabItems = list
  if (list.length && spent !== (v.rehabActual || 0)) await saveInventory({ ...v, rehabActual: spent })
  else { persist(); emit() }
}
export async function saveRehabItem(invId, it) {
  const row = { inventory_id: invId, area: it.area || null, item: it.item, vendor: it.vendor || null, estimate: it.estimate === '' || it.estimate == null ? null : +it.estimate, actual: it.actual === '' || it.actual == null ? null : +it.actual, status: it.status || 'todo', notes: it.notes || null }
  if (!sb || !isUuid(invId)) {
    const l = ((db.rehab ||= {})[invId] ||= []); const i = l.findIndex(x => x.id === it.id)
    const v = { ...it, id: it.id || uid('rh'), estimate: row.estimate, actual: row.actual }; if (i >= 0) l[i] = v; else l.push(v)
    return rehabTotals(invId, l)
  }
  const q = it.id && isUuid(it.id) ? sb.from('rehab_items').update(row).eq('id', it.id) : sb.from('rehab_items').insert(row)
  const { error } = await q; if (error) throw new Error(/relation|schema cache/i.test(error.message) ? t('rh.e_sql') : t('team.e_error'))
  return rehabTotals(invId, await rehabItems(invId))
}
export async function deleteRehabItem(invId, id) {
  if (!sb || !isUuid(invId)) { db.rehab[invId] = (db.rehab[invId] || []).filter(x => x.id !== id); return rehabTotals(invId, db.rehab[invId]) }
  await sb.from('rehab_items').delete().eq('id', id)
  return rehabTotals(invId, await rehabItems(invId))
}
// Save map coordinates for several homes at once (one repaint, not one per home).
export async function setInventoryGeo(pairs) {
  for (const { id, lat, lng } of pairs) {
    const v = db.inventory.find(x => x.id === id); if (!v) continue
    v.listing = { ...(v.listing || {}), geo: { lat, lng } }
    if (sb && isUuid(id)) await sb.from('inventory').update({ listing: v.listing }).eq('id', id)
  }
  if (pairs.length) { persist(); emit() }
}
export async function addStatement(invId, st) {
  const v = db.inventory.find(x => x.id === invId); if (!v) return
  st.id = uid('st')
  v.statements = [...(v.statements || []), st].sort((a, b) => (a.statementDate || '').localeCompare(b.statementDate || ''))
  if (!v.mortgage && (st.lender || st.payment)) v.mortgage = { lender: st.lender, last4: st.last4, rate: st.rate, payment: st.payment, escrow: st.escrow, dueDay: st.dueDate ? +st.dueDate.slice(8, 10) : 1 }
  if (sb) {
    const { data, error } = await sb.from('statements').insert({ inventory_id: invId, statement_date: st.statementDate || null, payment_due_date: st.dueDate || null, amount_due: st.amountDue, principal_balance: st.balance, interest_rate: st.rate, escrow: st.escrow, late_fee: st.lateFee, past_due_amount: st.pastDue, paid: !!st.paid, file_path: st.filePath || st.fileName || null, extracted: st.extracted || null }).select('id').single()
    if (error) throw error
    if (data?.id) st.id = data.id // the real id, so it can be edited or deleted later
  }
  persist(); emit()
}
// Fix a statement: change its numbers, mark it paid or unpaid, or move it to the right home.
export async function updateStatement(invId, stId, patch, toInvId = invId) {
  const v = db.inventory.find(x => x.id === invId); const st = v?.statements?.find(s => s.id === stId); if (!st) return
  Object.assign(st, patch)
  if (toInvId !== invId) {
    const to = db.inventory.find(x => x.id === toInvId); if (!to) throw new Error('home not found')
    v.statements = v.statements.filter(s => s.id !== stId)
    to.statements = [...(to.statements || []), st].sort((a, b) => (a.statementDate || '').localeCompare(b.statementDate || ''))
  }
  if (sb && isUuid(stId)) {
    const { error } = await sb.from('statements').update({ inventory_id: toInvId, statement_date: st.statementDate || null, payment_due_date: st.dueDate || null, amount_due: st.amountDue, principal_balance: st.balance, interest_rate: st.rate, escrow: st.escrow, late_fee: st.lateFee, past_due_amount: st.pastDue, paid: !!st.paid }).eq('id', stId)
    if (error) throw error
  }
  persist(); emit()
}
export async function deleteStatement(invId, stId) {
  const v = db.inventory.find(x => x.id === invId); if (!v) return
  if (sb && isUuid(stId)) { const { error } = await sb.from('statements').delete().eq('id', stId); if (error) throw error }
  v.statements = (v.statements || []).filter(s => s.id !== stId)
  persist(); emit()
}
export async function markPaid(invId, stId) {
  const v = db.inventory.find(x => x.id === invId); const st = v?.statements?.find(s => s.id === stId); if (!st) return
  st.paid = true
  if (sb && isUuid(stId)) await sb.from('statements').update({ paid: true }).eq('id', stId)
  persist(); emit()
}

// Import parcels (from notices, CSV lists). Returns { added, updated }.
export async function importParcels(rows, { tag, source }) {
  let added = 0, updated = 0
  const byAddr = new Map(db.parcels.map(p => [normAddr(p.address) + '|' + (p.zip || ''), p]))
  const byEp = new Map(db.parcels.filter(p => p.epcadId).map(p => [String(p.epcadId), p]))
  const ids = []
  for (const row of rows) {
    const k = normAddr(row.address) + '|' + (row.zip || '')
    const ex = (row.epcadId && byEp.get(String(row.epcadId))) || byAddr.get(k) || (row.zip ? null : db.parcels.find(p => normAddr(p.address) === normAddr(row.address)))
    if (ex) {
      for (const f of ['marketValue', 'yearBuilt', 'sqft', 'beds', 'baths', 'lastDeedDate', 'legal', 'epcadId', 'lot']) if (row[f] != null && row[f] !== '') ex[f] = row[f]
      if (row.owners?.length && !ex.owners?.length) ex.owners = row.owners
      if (row.foreclosure) {
        // A new sale date for a home we already have (postponed or reposted): record it as its own foreclosure row.
        // A notice read from its document corrects the upcoming sale we already have (the date in a list can be wrong).
        const today = new Date().toISOString().slice(0, 10)
        const fix = source === 'notice' && ex.foreclosure?.id && ex.foreclosure.saleDate >= today && ex.foreclosure.saleDate !== row.foreclosure.saleDate
        const isNew = !fix && (!ex.foreclosure || ex.foreclosure.saleDate !== row.foreclosure.saleDate)
        const f = row.foreclosure
        const cols = { sale_date: f.saleDate, sale_location: f.saleLocation || null, source_url: f.sourceUrl || null,
          ...(f.saleWindow ? { sale_time_window: f.saleWindow } : {}), ...(f.filingDate ? { filing_date: f.filingDate } : {}), ...(f.trustees?.length ? { trustees: f.trustees } : {}),
          ...(f.mortgagee ? { mortgagee: f.mortgagee } : {}), ...(f.servicer ? { servicer: f.servicer } : {}), ...(f.originalLoan ? { original_loan_amount: f.originalLoan } : {}),
          ...(f.dotDate ? { deed_of_trust_date: f.dotDate } : {}), ...(f.estBalance ? { est_loan_balance: f.estBalance } : {}), ...(f.instrument ? { instrument_number: f.instrument } : {}), ...(f.attorney ? { attorney_firm: f.attorney } : {}) }
        if (fix && sb && isUuid(ex.foreclosure.id)) await sb.from('foreclosures').update(cols).eq('id', ex.foreclosure.id)
        ex.foreclosure = isNew ? { ...row.foreclosure } : { ...ex.foreclosure, ...row.foreclosure }
        if (isNew && sb && isUuid(ex.id)) await sb.from('foreclosures').insert({ parcel_id: ex.id, ...cols })
      }
      if (row.contacts?.length) { const have = new Set((ex.contacts || []).map(c => c.value)); ex.contacts = [...(ex.contacts || []), ...row.contacts.filter(c => !have.has(c.value))] }
      if (tag) ex.tags = [...new Set([...(ex.tags || []), tag])]
      enrich(ex); updated++; ids.push(ex.id)
      if (sb) await sbUpsertParcel(ex)
      continue
    }
    const p = enrich({
      id: uid('p'), source, status: 'new', city: 'El Paso', state: 'TX', owners: [], contacts: [], liens: [], taxes: [], activities: [], tasks: [], tags: tag ? [tag] : [],
      ...row,
    })
    p.activities = [{ id: uid('a'), kind: 'import', body: `Imported from ${source}`, at: new Date().toISOString(), by: userEmail() }]
    db.parcels.unshift(p); byAddr.set(k, p); added++
    if (sb) await sbUpsertParcel(p)
    ids.push(p.id)
  }
  persist(); emit()
  return { added, updated, ids }
}
// Enrich existing parcels from an EPCAD export (match by property id or address). No new parcels created.
export function enrichFromEpcad(rows) {
  let updated = 0
  const byId = new Map(db.parcels.filter(p => p.epcadId).map(p => [String(p.epcadId), p]))
  const byAddr = new Map(db.parcels.map(p => [normAddr(p.address), p]))
  for (const r of rows) {
    const p = (r.epcadId && byId.get(String(r.epcadId))) || byAddr.get(normAddr(r.address))
    if (!p) continue
    for (const f of ['marketValue', 'yearBuilt', 'sqft', 'lastDeedDate', 'legal', 'epcadId', 'lot']) if (r[f] != null && r[f] !== '' && !Number.isNaN(r[f])) p[f] = r[f]
    if (r.ownerName && !(p.owners || []).length) p.owners = [{ name: r.ownerName, mailing: r.mailing || '', mailingCity: r.mailingCity || '', mailingState: r.mailingState || '', mailingZip: r.mailingZip || '', absentee: !!(r.mailingZip && r.mailingZip !== p.zip) }]
    enrich(p); updated++
    if (sb) sbUpsertParcel(p)
  }
  persist(); emit()
  return { updated }
}

// ---------- phase 2 helpers ----------
export async function addLien(id, lien) {
  const p = parcel(id); if (!p) return
  p.liens = [...(p.liens || []), lien]; enrich(p)
  if (sb && isUuid(id)) { const { data } = await sb.from('liens').insert({ parcel_id: id, lien_type: lien.type, holder: lien.holder, amount: lien.amount, recorded_date: lien.recorded || null }).select('id').single(); if (data) lien.id = data.id }
  persist(); emit()
}
export async function addTaxes(id, rows) {
  const p = parcel(id); if (!p) return
  const key = x => `${x.entity}|${x.year}|${x.amount}`
  const have = new Set((p.taxes || []).map(key))
  const fresh = rows.filter(x => !have.has(key(x)))
  p.taxes = [...(p.taxes || []), ...fresh]; enrich(p)
  if (sb && isUuid(id) && fresh.length) await sb.from('tax_bills').insert(fresh.map(x => ({ parcel_id: id, entity: x.entity, tax_year: x.year || null, amount_due: x.amount, delinquent: !!x.delinquent })))
  persist(); emit()
}
// Taxes read from the El Paso Tax Office page (taxcheck.js): replaces the previous Tax Office rows of this home.
export async function setCountyTaxes(id, { entity, year, cur, prior, note, account }) {
  const p = parcel(id); if (!p) return
  const rows = [cur > 0 && { entity: `${entity}, ${year} bill`, year, amount: cur, delinquent: false }, prior > 0 && { entity: `${entity}, prior years`, year: year - 1, amount: prior, delinquent: true }].filter(Boolean)
  p.taxes = [...(p.taxes || []).filter(x => !String(x.entity || '').startsWith('El Paso Tax Office')), ...rows]
  const notes = [String(p.notes || '').replace(/\n?Taxes \(El Paso Tax Office[^\n]*/g, '').trim(), note].filter(Boolean).join('\n')
  if (account) p.taxAccount = account
  if (sb && isUuid(id)) {
    await sb.from('tax_bills').delete().eq('parcel_id', id).like('entity', 'El Paso Tax Office%')
    if (rows.length) await sb.from('tax_bills').insert(rows.map(x => ({ parcel_id: id, entity: x.entity, tax_year: x.year, amount_due: x.amount, delinquent: x.delinquent })))
  }
  await updateParcel(id, { notes })
}
// Liens read from the County Clerk records (liencheck.js): replaces the previous owner-name-search rows of this home.
export async function setClerkLiens(id, { note, liens }) {
  const p = parcel(id); if (!p) return
  p.liens = [...(p.liens || []).filter(x => x.source !== 'clerk-name-search'), ...liens.map(x => ({ ...x, amount: null, source: 'clerk-name-search' }))]
  const notes = [String(p.notes || '').replace(/\n?Clerk records \(owner name search[^\n]*/g, '').trim(), note].filter(Boolean).join('\n')
  if (sb && isUuid(id)) {
    await sb.from('liens').delete().eq('parcel_id', id).eq('instrument_number', 'clerk-name-search')
    if (liens.length) await sb.from('liens').insert(liens.map(x => ({ parcel_id: id, lien_type: x.type, holder: x.holder, recorded_date: x.recorded || null, instrument_number: 'clerk-name-search' })))
  }
  await updateParcel(id, { notes })
}
export const liensChecked = p => /Clerk records \(owner name search/.test(p?.notes || '')
export const taxChecked = p => /Taxes \(El Paso Tax Office, checked/.test(p?.notes || '')
export async function setContactFlag(id, value, patch) {
  const p = parcel(id); const c = p?.contacts?.find(x => x.value === value); if (!c) return
  Object.assign(c, patch)
  if (sb && isUuid(id)) await sb.from('contacts').update({ dnc: c.dnc }).eq('parcel_id', id).eq('value', value)
  persist(); emit()
}
// Apply an EPCAD (or other public record) patch without overwriting what the team typed by hand.
export function applyEnrichment(id, patch, { silent = false } = {}) {
  const p = parcel(id); if (!p || !patch) return false
  for (const f of ['epcadId', 'yearBuilt', 'sqft', 'lot', 'lastDeedDate', 'legal']) if (patch[f] != null && patch[f] !== '' && (p[f] == null || p[f] === '' || p[f] === 0 || f === 'lastDeedDate')) p[f] = patch[f]
  // Value: a real EPCAD value always wins; an estimate (sqft x $/sqft) only fills an empty or earlier estimated value.
  if (patch.marketValue != null) {
    if (!patch.valueEstimated) { p.marketValue = patch.marketValue; p.valueEstimated = false }
    else if (!p.marketValue || p.valueEstimated) { p.marketValue = patch.marketValue; p.valueEstimated = true }
  }
  if (patch.lastDeed) p.lastDeed = patch.lastDeed
  if (patch.homestead) p.homestead = true
  if (patch.over65) p.over65 = true
  if (patch.owner) {
    const o = patch.owner
    if (!(p.owners || []).length) p.owners = [{ ...o, fromEpcad: true }]
    else {
      const first = p.owners[0]
      if (o.mailing && (!first.mailing || first.fromEpcad)) { Object.assign(first, { mailing: o.mailing, mailingCity: o.mailingCity, mailingState: o.mailingState, mailingZip: o.mailingZip, absentee: o.absentee }); first._dirty = true }
      const same = n => String(n || '').toUpperCase().replace(/[^A-Z]/g, '')
      const words = n => new Set(String(n || '').toUpperCase().split(/[^A-Z]+/).filter(w => w.length > 1))
      const isSame = (a, b) => { if (same(a) === same(b)) return true; const A = words(a), B = words(b); let h = 0; for (const w of A) if (B.has(w)) h++; return h >= 2 }
      if (o.name && !p.owners.some(x => isSame(x.name, o.name))) p.owners.push({ ...o, fromEpcad: true })
    }
    for (const n of patch.extraOwners || []) if (!p.owners.some(x => String(x.name).toUpperCase() === n.toUpperCase())) p.owners.push({ name: n, mailing: o.mailing, mailingCity: o.mailingCity, mailingState: o.mailingState, mailingZip: o.mailingZip, absentee: o.absentee, fromEpcad: true })
  }
  enrich(p)
  if (sb && isUuid(id)) { sbUpsertParcel(p); sbSyncOwners(p) }
  if (!silent) { persist(); emit() }
  return true
}
async function sbSyncOwners(p) {
  for (const o of p.owners || []) {
    const row = { parcel_id: p.id, name: o.name, mailing_address: o.mailing, mailing_city: o.mailingCity, mailing_state: o.mailingState, mailing_zip: o.mailingZip, is_absentee: !!o.absentee }
    if (o.id && isUuid(o.id)) { if (o._dirty) { await sb.from('owners').update(row).eq('id', o.id); o._dirty = false } }
    else { const { data } = await sb.from('owners').insert(row).select('id').single(); if (data) o.id = data.id }
  }
}

export function logImport(rec) { db.imports.unshift({ id: uid('imp'), at: new Date().toISOString(), ...rec }); if (sb) sb.from('imports').insert({ kind: rec.kind, file_name: rec.fileName, rows_in: rec.rowsIn, rows_ok: rec.rowsOk }); persist(); emit() }
export function done() { persist(); emit() }
export async function saveSettings(patch) {
  db.settings = { ...db.settings, ...patch }
  if (sb) for (const [key, value] of Object.entries(patch)) await sb.from('settings').upsert({ key, value })
  if (patch.weights) db.parcels.forEach(enrich)
  persist(); emit()
}

// Reload some homes from the database (after the server researched them).
// The team fills the foreclosure notice by hand (from the county notice) when the records do not have it yet.
export async function saveForeclosureNotice(pid, patch) {
  const p = db.parcels.find(x => x.id === pid); if (!p?.foreclosure) return
  Object.assign(p.foreclosure, patch)
  if (sb && isUuid(p.foreclosure.id)) {
    const { error } = await sb.from('foreclosures').update({ mortgagee: patch.mortgagee || null, servicer: patch.servicer || null, trustees: patch.trustees || [], attorney_firm: patch.attorney || null, original_loan_amount: patch.originalLoan || null, est_loan_balance: patch.estBalance || null, deed_of_trust_date: patch.dotDate || null, filing_date: patch.filingDate || null, instrument_number: patch.instrument || null }).eq('id', p.foreclosure.id)
    if (error) throw error
  }
  Object.assign(p, enrich(p)); persist(); emit()
}

export async function refreshParcels(ids) {
  if (!sb || !ids?.length) return
  const sel = '*, owners(*), contacts(*), foreclosures(*), liens(*), tax_bills(*), activities(*), tasks(*)'
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await sb.from('parcels').select(sel).in('id', ids.slice(i, i + 100))
    for (const r of data || []) { const p = enrich(fromRow(r)), k = db.parcels.findIndex(x => x.id === p.id); if (k >= 0) db.parcels[k] = p; else db.parcels.push(p) }
  }
  persist(); emit()
}
export const researched = p => /Property database \(/.test(p?.notes || '')

// ---------- Supabase mapping ----------
const isUuid = s => /^[0-9a-f-]{36}$/i.test(String(s || ''))
async function loadRemote() {
  const sel = '*, owners(*), contacts(*), foreclosures(*), liens(*), tax_bills(*), activities(*), tasks(*)'
  const [{ data: ps }, { data: ls }, { data: li }, { data: inv }, { data: ms }, { data: sts }, { data: imps }, { data: sets }] = await Promise.all([
    sb.from('parcels').select(sel).limit(5000),
    sb.from('lists').select('*'), sb.from('list_items').select('*'),
    sb.from('inventory').select('*'), sb.from('mortgages').select('*'), sb.from('statements').select('*'),
    sb.from('imports').select('*').order('created_at', { ascending: false }).limit(50), sb.from('settings').select('*'),
  ])
  db = {
    parcels: (ps || []).map(fromRow).map(enrich),
    lists: (ls || []).map(l => ({ id: l.id, name: l.name, desc: l.description || '', createdAt: l.created_at, ids: (li || []).filter(x => x.list_id === l.id).map(x => x.parcel_id) })),
    inventory: (inv || []).map(v => {
      const m = (ms || []).find(x => x.inventory_id === v.id)
      return {
        id: v.id, address: v.address, zip: v.zip, status: v.status, acquiredOn: v.acquired_on, purchasePrice: +v.purchase_price || 0, rehabBudget: +v.rehab_budget || 0, rehabActual: +v.rehab_actual || 0, arv: +v.arv || 0, listPrice: v.list_price, soldPrice: v.sold_price, soldOn: v.sold_on, tenant: v.tenant_name || '', rent: +v.monthly_rent || 0, holdingMonth: +v.holding_cost_month || 0, docs: v.docs || [], notes: v.notes || '', published: !!v.published, listing: v.listing || {}, parcelId: v.parcel_id || null,
        mortgage: m ? { lender: m.lender, last4: m.loan_last4, original: +m.original_amount, rate: +m.interest_rate, payment: +m.monthly_payment, escrow: +m.escrow, dueDay: m.due_day } : null,
        statements: (sts || []).filter(s => s.inventory_id === v.id).map(s => ({ id: s.id, lender: s.extracted?.lender || '', statementDate: s.statement_date, dueDate: s.payment_due_date, amountDue: +s.amount_due, balance: +s.principal_balance, rate: +s.interest_rate, escrow: +s.escrow, lateFee: +s.late_fee, pastDue: +s.past_due_amount, paid: s.paid, fileName: s.file_path })).sort((a, b) => (a.statementDate || '').localeCompare(b.statementDate || '')),
      }
    }),
    imports: (imps || []).map(i => ({ id: i.id, kind: i.kind, fileName: i.file_name, rowsIn: i.rows_in, rowsOk: i.rows_ok, at: i.created_at })),
    settings: Object.fromEntries((sets || []).map(s => [s.key, s.value])),
  }
  db.settings.team = db.settings.team || []
}
function fromRow(r) {
  const f = (r.foreclosures || []).sort((a, b) => (b.sale_date || '').localeCompare(a.sale_date || ''))[0]
  return {
    id: r.id, address: r.address, city: r.city, state: r.state, zip: r.zip, lat: r.lat, lng: r.lng, epcadId: r.epcad_property_id, legal: r.legal_description, type: r.property_type,
    yearBuilt: r.year_built, sqft: r.sqft, beds: r.beds, baths: r.baths, lot: r.lot_sqft, marketValue: +r.market_value || 0, lastDeedDate: r.last_deed_date, lastSalePrice: r.last_sale_price,
    vacant: r.vacant, photos: r.photos || [], tags: r.tags || [], homestead: (r.tags || []).includes('homestead'), over65: (r.tags || []).includes('over65'), valueEstimated: (r.tags || []).includes('value_est'), status: r.status, notes: r.notes || '', source: r.source, demo: r.demo,
    owners: (r.owners || []).map(o => ({ id: o.id, name: o.name, mailing: o.mailing_address, mailingCity: o.mailing_city, mailingState: o.mailing_state, mailingZip: o.mailing_zip, absentee: o.is_absentee, deceased: o.deceased })),
    // The team's own numbers (their lists, typed by hand) first; numbers found by research after them.
    contacts: (r.contacts || []).map(c => ({ id: c.id, kind: c.kind, value: c.value, phoneType: c.phone_type, dnc: c.dnc, litigator: c.litigator, confidence: c.confidence, provider: c.provider })).sort((a, b) => FOUND(a.provider) - FOUND(b.provider)),
    foreclosure: f ? { id: f.id, saleDate: f.sale_date, saleWindow: f.sale_time_window, saleLocation: f.sale_location, filingDate: f.filing_date, trustees: f.trustees || [], mortgagee: f.mortgagee, servicer: f.servicer, originalLoan: +f.original_loan_amount || null, dotDate: f.deed_of_trust_date, estBalance: +f.est_loan_balance || null, instrument: f.instrument_number, attorney: f.attorney_firm, outcome: f.outcome, sourceUrl: f.source_url || null } : null,
    liens: (r.liens || []).map(l => ({ id: l.id, type: l.lien_type, holder: l.holder, amount: +l.amount, recorded: l.recorded_date, source: l.instrument_number || null })),
    taxes: (r.tax_bills || []).map(x => ({ entity: x.entity, year: x.tax_year, amount: +x.amount_due, delinquent: x.delinquent })),
    activities: (r.activities || []).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(a => ({ id: a.id, kind: a.kind, body: a.body, at: a.created_at })),
    tasks: (r.tasks || []).map(t => ({ id: t.id, title: t.title, due: t.due_on, done: t.done })),
  }
}
const parcelRow = p => ({ address: p.address, city: p.city, state: p.state, zip: p.zip, lat: p.lat, lng: p.lng, epcad_property_id: p.epcadId || null, legal_description: p.legal, property_type: p.type, year_built: p.yearBuilt, sqft: p.sqft, beds: p.beds, baths: p.baths, lot_sqft: p.lot, market_value: p.marketValue, last_deed_date: p.lastDeedDate || null, last_sale_price: p.lastSalePrice || null, vacant: !!p.vacant, tags: p.tags, status: p.status, score: p._score, score_breakdown: p._parts, notes: p.notes, source: p.source, ...(p.photos?.length ? { photos: p.photos } : {}) })
async function sbUpdateParcel(p, patch) {
  const row = parcelRow(p)
  const keep = Object.fromEntries(Object.entries(row).filter(([k]) => ['status', 'notes', 'tags', 'score', 'score_breakdown', ...Object.keys(patch).map(snake)].includes(k)))
  const { error } = await sb.from('parcels').update(keep).eq('id', p.id); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
}
const snake = s => s.replace(/[A-Z]/g, m => '_' + m.toLowerCase())
async function sbUpsertParcel(p) {
  const row = parcelRow(p)
  if (isUuid(p.id)) await sb.from('parcels').update(row).eq('id', p.id)
  else {
    const { data, error } = await sb.from('parcels').insert(row).select('id').single()
    if (error || !data) return
    p.id = data.id
    if (p.owners?.length) {
      const { data: os } = await sb.from('owners').insert(p.owners.map(o => ({ parcel_id: p.id, name: o.name, mailing_address: o.mailing, mailing_city: o.mailingCity, mailing_state: o.mailingState, mailing_zip: o.mailingZip, is_absentee: !!o.absentee }))).select('id')
      ;(os || []).forEach((r, i) => { if (p.owners[i]) p.owners[i].id = r.id })
    }
    if (p.foreclosure) {
      const f = p.foreclosure
      await sb.from('foreclosures').insert({ parcel_id: p.id, source_url: f.sourceUrl || null, sale_date: f.saleDate, sale_time_window: f.saleWindow, sale_location: f.saleLocation, filing_date: f.filingDate || null, trustees: f.trustees || [], mortgagee: f.mortgagee, servicer: f.servicer, original_loan_amount: f.originalLoan, deed_of_trust_date: f.dotDate || null, est_loan_balance: f.estBalance, instrument_number: f.instrument, attorney_firm: f.attorney })
    }
  }
}
export { derive }

// ---------- conversations (texts + emails) ----------
let msgs = []
const msgRow = r => ({ id: r.id, parcelId: r.parcel_id || null, channel: r.channel, dir: r.direction, peer: r.peer, subject: r.subject || '', body: r.body, status: r.status, error: r.error || null, read: r.read !== false, at: r.created_at || new Date().toISOString() })
const demoMsgs = () => db.messages || (db.messages = demoSeedMsgs())
function demoSeedMsgs() {
  const withPhone = db.parcels.filter(p => (p.contacts || []).some(c => c.kind === 'phone' && !c.dnc)).slice(0, 4)
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString()
  const scripts = [
    [['out', 'Hi {f}, this is Angeline with I AM Real Estate. I saw your property at {a} and wanted to ask if you have ever thought about selling. Any interest in a cash offer?', 30], ['in', 'Maybe. What kind of number are we talking?', 29], ['out', 'Depends on condition. Could I take a quick look this week? Takes 15 minutes.', 28.5], ['in', 'Thursday after 4 works', 2, false]],
    [['out', 'Hola {f}, soy Angeline de I AM Real Estate. Vi su propiedad en {a}. ¿Ha pensado en venderla? Compramos en efectivo y como está.', 50], ['in', 'Sí, la casa era de mi mamá y ya no vivimos ahí. ¿Cuánto ofrecen?', 6, false]],
    [['out', 'Hi {f}, following up about {a}. We buy as is and can close before the sale date. Want me to send you a number?', 72], ['in', 'Not interested, thanks.', 70]],
    [['out', 'Hi {f}, this is Angeline with I AM Real Estate about {a}. Any interest in an offer?', 96]],
  ]
  const out = []
  withPhone.forEach((p, i) => {
    const ph = p.contacts.find(c => c.kind === 'phone' && !c.dnc).value
    const f = String(p.owners?.[0]?.name || '').split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase())
    const a = String(p.address).toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
    for (const [dir, body, h, read] of scripts[i]) out.push({ id: uid('m'), parcelId: p.id, channel: 'sms', dir, peer: ph, body: body.replace('{f}', f).replace('{a}', a), status: dir === 'out' ? 'delivered' : 'received', read: read !== false, at: ago(h) })
  })
  return out
}
export const messages = () => (MODE === 'demo' ? demoMsgs() : msgs)
export const unreadCount = () => messages().filter(m => m.dir === 'in' && !m.read).length
export async function loadMessages() {
  if (!sb) return
  const { data, error } = await sb.from('messages').select('*').order('created_at', { ascending: false }).limit(1500)
  if (error) return
  const fresh = (data || []).map(msgRow)
  const changed = fresh.length !== msgs.length || fresh[0]?.id !== msgs[0]?.id || fresh.some((m, i) => m.read !== msgs[i]?.read || m.status !== msgs[i]?.status)
  msgs = fresh
  if (changed) emit()
}
// Phone calls (incoming calls the AI or the team took, and AI calls to customers) sit in the same thread as the texts.
const callPeer = v => { const d = String(v || '').replace(/\D/g, ''); return d.length === 10 ? '+1' + d : d ? '+' + d : '' }
const callItems = () => voiceCalls().filter(c => (c.source === 'phone' || c.source === 'outbound') && c.phone && c.at)
  .map(c => ({ id: 'call:' + c.id, callId: c.id, kind: 'call', channel: 'call', parcelId: c.parcelId || null, peer: callPeer(c.phone), dir: c.source === 'phone' ? 'in' : 'out', at: c.at, body: c.summary || '', read: true, call: c }))
export function threads() {
  const map = new Map()
  for (const m of [...messages(), ...callItems()].sort((a, b) => a.at.localeCompare(b.at))) {
    const key = m.parcelId || m.peer
    const th = map.get(key) || { key, parcelId: m.parcelId, peers: new Set(), items: [], unread: 0 }
    th.items.push(m); th.peers.add(m.peer); if (m.dir === 'in' && !m.read) th.unread++
    th.last = m; map.set(key, th)
  }
  return [...map.values()].sort((a, b) => b.last.at.localeCompare(a.last.at))
}
const FAKE_REPLIES = { en: ['Who is this?', 'How much would you offer?', 'Not interested, thanks.', 'Call me after 5.'], es: ['¿Quién habla?', '¿Cuánto ofrecen?', 'Llámeme después de las 5.'] }
export async function sendMessage({ parcelId, channel, to, subject, body, dnc, from }) {
  if (MODE === 'demo') {
    const peer = channel === 'sms' ? to : String(to).toLowerCase()
    demoMsgs().push({ id: uid('m'), parcelId, channel, dir: 'out', peer, subject, body, status: 'delivered', read: true, at: new Date().toISOString() })
    persist(); emit()
    if (channel === 'sms') setTimeout(() => {
      const list = FAKE_REPLIES[/[áéíóúñ¿]|hola|casa/i.test(body) ? 'es' : 'en']
      demoMsgs().push({ id: uid('m'), parcelId, channel, dir: 'in', peer, body: list[Math.floor(Math.random() * list.length)], status: 'received', read: false, at: new Date().toISOString() })
      persist(); emit()
    }, 2500)
    return
  }
  const r = await fetch('/api/outreach/send', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ parcelId: isUuid(parcelId) ? parcelId : null, channel, to, subject, body, dnc: !!dnc, from: from || undefined }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { const k = 'msg.e_' + (j.code || 'send_failed'); throw new Error((t(k) !== k ? t(k) : t('msg.e_send_failed')) + (j.code === 'send_failed' && j.error ? ' (' + String(j.error).slice(0, 120) + ')' : '')) }
  msgs.unshift(msgRow(j.message)); emit()
  if (parcelId) addActivity(parcelId, channel === 'sms' ? 'text' : 'email', body.slice(0, 280)).catch(() => {})
}
export async function markThreadRead(key) {
  const ids = messages().filter(m => (m.parcelId || m.peer) === key && m.dir === 'in' && !m.read)
  if (!ids.length) return
  ids.forEach(m => { m.read = true })
  if (sb) await sb.from('messages').update({ read: true }).in('id', ids.map(m => m.id))
  persist(); emit()
}
export const DEFAULT_SMS = {
  en: [
    { name: 'First touch', body: 'Hi {{first}}, this is {{agent}} with {{company}}. I saw your property at {{address}} and wanted to ask if you have ever thought about selling. Any interest in a cash offer?' },
    { name: 'Follow up', body: 'Hi {{first}}, following up about {{address}}. We buy as is, close on your timeline and cover closing costs. Want me to send you a number?' },
    { name: 'Appointment', body: 'Thanks {{first}}! Does tomorrow work for a quick walkthrough of {{address}}? Morning or afternoon?' },
  ],
  es: [
    { name: 'Primer contacto', body: 'Hola {{first}}, soy {{agent}} de {{company}}. Vi su propiedad en {{address}} y quería preguntarle si ha pensado en venderla. ¿Le interesaría una oferta en efectivo?' },
    { name: 'Seguimiento', body: 'Hola {{first}}, le doy seguimiento sobre {{address}}. Compramos como está, cerramos cuando usted quiera y cubrimos los gastos de cierre. ¿Le mando una cifra?' },
    { name: 'Cita', body: '¡Gracias {{first}}! ¿Le queda bien mañana para ver {{address}} rápido? ¿En la mañana o en la tarde?' },
  ],
}

// ---------- automatic follow ups (sequences) ----------
let seqs = [], enrs = []
const seqRow = r => ({ id: r.id, name: r.name, steps: r.steps || [], active: r.active !== false, stopOnReply: r.stop_on_reply !== false, at: r.created_at })
const enrRow = r => ({ id: r.id, sequenceId: r.sequence_id, parcelId: r.parcel_id, phone: r.phone, email: r.email, step: r.step, nextAt: r.next_at, status: r.status, error: r.last_error, at: r.created_at })
export const DEFAULT_SEQUENCES = [
  { name: 'Foreclosure · 3 touches', steps: [
    { day: 0, channel: 'sms', body: 'Hi {{first}}, this is {{agent}} with {{company}}. I saw your property at {{address}} and wanted to ask if you have ever thought about selling. Any interest in a cash offer?' },
    { day: 3, channel: 'sms', body: 'Hi {{first}}, following up about {{address}}. We buy as is, close on your timeline and cover closing costs. Want me to send you a number?' },
    { day: 7, channel: 'email', subject: 'Your property at {{address}}', body: 'Hi {{first}},\n\nI reached out by text about {{address}}. If selling could help, we can make a cash offer, buy as is and close before the sale date.\n\nReply to this email or call me at {{phone}}.\n\n{{agent}}\n{{company}}' },
  ] },
  { name: 'Ejecución · 3 toques (ES)', steps: [
    { day: 0, channel: 'sms', body: 'Hola {{first}}, soy {{agent}} de {{company}}. Vi su propiedad en {{address}}. ¿Ha pensado en venderla? Compramos en efectivo y como está.' },
    { day: 3, channel: 'sms', body: 'Hola {{first}}, le doy seguimiento sobre {{address}}. Cerramos cuando usted quiera y cubrimos los gastos de cierre. ¿Le mando una cifra?' },
    { day: 7, channel: 'email', subject: 'Su propiedad en {{address}}', body: 'Hola {{first}},\n\nLe escribí por mensaje sobre {{address}}. Si vender le ayuda, podemos hacer una oferta en efectivo, comprar como está y cerrar antes de la fecha de subasta.\n\nResponda este correo o llámeme al {{phone}}.\n\n{{agent}}\n{{company}}' },
  ] },
]
function demoSeq() {
  if (!db.sequences) {
    db.sequences = DEFAULT_SEQUENCES.map((s, i) => ({ id: 'q-' + (i + 1), ...s, active: true, stopOnReply: true, at: new Date().toISOString() }))
    const ps = db.parcels.filter(p => (p.contacts || []).some(c => c.kind === 'phone' && !c.dnc)).slice(4, 9)
    const day = 86400e3
    db.enrollments = ps.map((p, i) => ({ id: 'n-' + i, sequenceId: 'q-1', parcelId: p.id, phone: p.contacts.find(c => c.kind === 'phone' && !c.dnc).value, email: p.contacts.find(c => c.kind === 'email')?.value || null, step: i % 3, nextAt: new Date(Date.now() + ((i % 3) + 1) * day).toISOString(), status: i === 4 ? 'replied' : 'active', at: new Date(Date.now() - (i + 1) * day).toISOString() }))
  }
  return db
}
export const sequences = () => (MODE === 'demo' ? demoSeq().sequences : seqs)
export const enrollments = () => (MODE === 'demo' ? demoSeq().enrollments : enrs)
export async function loadSequences() {
  if (!sb) return
  const [a, b] = await Promise.all([sb.from('sequences').select('*').order('created_at'), sb.from('enrollments').select('*').order('created_at', { ascending: false }).limit(3000)])
  if (a.error) return
  seqs = (a.data || []).map(seqRow); enrs = (b.data || []).map(enrRow)
  if (!seqs.length) { for (const s of DEFAULT_SEQUENCES) await saveSequence({ ...s, active: true, stopOnReply: true }, { silent: true }); return loadSequences() }
  emit()
}
export async function saveSequence(s, { silent = false } = {}) {
  const row = { name: s.name, steps: s.steps, active: s.active !== false, stop_on_reply: s.stopOnReply !== false }
  if (MODE === 'demo') { const l = demoSeq().sequences; const ex = l.find(x => x.id === s.id); if (ex) Object.assign(ex, s); else l.push({ ...s, id: uid('q'), at: new Date().toISOString() }); persist(); emit(); return }
  if (s.id) { const { error } = await sb.from('sequences').update(row).eq('id', s.id); if (error) throw new Error(t('team.e_error')) }
  else { const { error } = await sb.from('sequences').insert(row); if (error) throw new Error(t('team.e_error')) }
  if (!silent) await loadSequences()
}
export async function deleteSequence(id) {
  if (MODE === 'demo') { db.sequences = db.sequences.filter(x => x.id !== id); db.enrollments = db.enrollments.filter(x => x.sequenceId !== id); persist(); emit(); return }
  await sb.from('sequences').delete().eq('id', id); await loadSequences()
}
// Enroll properties: first phone not on Do Not Call and first email. Returns { added, skipped }.
export async function enroll(seqId, ids, isBlocked = () => false) {
  const seq = sequences().find(s => s.id === seqId); if (!seq) return { added: 0, skipped: ids.length }
  const already = new Set(enrollments().filter(e => e.sequenceId === seqId).map(e => e.parcelId))
  const rows = []
  let skipped = 0
  for (const id of ids) {
    const p = parcel(id); if (!p || already.has(id)) { skipped++; continue }
    const phone = (p.contacts || []).find(c => c.kind === 'phone' && !c.dnc && !isBlocked(c.value))?.value || null
    const email = (p.contacts || []).find(c => c.kind === 'email')?.value || null
    const needs = new Set(seq.steps.map(s => s.channel))
    if (!(needs.has('sms') && phone) && !(needs.has('email') && email)) { skipped++; continue }
    rows.push({ parcelId: id, phone, email })
  }
  const first = +(seq.steps[0]?.day || 0)
  const nextAt = new Date(Date.now() + first * 86400e3).toISOString()
  if (MODE === 'demo') {
    for (const r of rows) {
      demoSeq().enrollments.unshift({ id: uid('n'), sequenceId: seqId, ...r, step: first === 0 ? 1 : 0, nextAt: seq.steps[1] ? new Date(Date.now() + (+seq.steps[1].day - first) * 86400e3).toISOString() : nextAt, status: first === 0 && !seq.steps[1] ? 'done' : 'active', at: new Date().toISOString() })
      const st = seq.steps[0], to = st.channel === 'sms' ? r.phone : r.email
      if (first === 0 && to) demoMsgs().push({ id: uid('m'), parcelId: r.parcelId, channel: st.channel, dir: 'out', peer: to, subject: st.subject || '', body: fillDemo(st.body, parcel(r.parcelId)), status: 'delivered', read: true, at: new Date().toISOString() })
    }
    persist(); emit(); return { added: rows.length, skipped }
  }
  if (rows.length) {
    const { error } = await sb.from('enrollments').insert(rows.map(r => ({ sequence_id: seqId, parcel_id: r.parcelId, phone: r.phone, email: r.email, next_at: nextAt })))
    if (error) throw new Error(t('team.e_error'))
    if (first === 0) await fetch('/api/outreach/run', { method: 'POST', headers: authHeader() }).catch(() => {})
    await Promise.all([loadSequences(), loadMessages()])
  }
  return { added: rows.length, skipped }
}
export async function stopEnrollment(id) {
  if (MODE === 'demo') { const e = demoSeq().enrollments.find(x => x.id === id); if (e) e.status = 'stopped'; persist(); emit(); return }
  await sb.from('enrollments').update({ status: 'stopped' }).eq('id', id); await loadSequences()
}
function fillDemo(tpl, p) {
  const s = { ...{ company: 'I AM Real Estate', agent: 'Angeline Gomez', phone: '(915) 348-3560' }, ...(db.settings.mailSender || {}) }
  const first = String(p?.owners?.[0]?.name || '').split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase()) || 'there'
  const vals = { first, owner: p?.owners?.[0]?.name || '', address: String(p?.address || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()), agent: s.agent, company: s.company, phone: s.phone }
  return String(tpl).replace(/\{\{(\w+)\}\}/g, (_, k) => vals[k] ?? '')
}

// ---------- AI voice agent ----------
export const VOICE_DEFAULT = {
  name: 'Ava', lang: 'auto',
  greeting_en: 'Hi, thanks for calling {{company}}. This is {{name}}, the virtual assistant. Are you calling about a property you might want to sell?',
  greeting_es: 'Hola, gracias por llamar a {{company}}. Habla {{name}}, la asistente virtual. ¿Llama por una propiedad que le gustaría vender?',
  greeting_in_en: 'Thanks for calling {{company}}. This is {{name}}, the virtual assistant. How can I help you today?',
  greeting_in_es: 'Gracias por llamar a {{company}}. Habla {{name}}, la asistente virtual. ¿En qué le puedo ayudar?',
  ask: ['address', 'motivation', 'timeline', 'condition', 'price', 'callback'], hours: 'Mon to Sat 9 am to 5 pm', transfer: '', notes: '', voice_en: '', voice_es: '',
}
export const voiceConfig = () => ({ ...VOICE_DEFAULT, ...(db.settings.voiceAgent || {}), company: orgName() || (db.settings.mailSender?.company) || 'I AM Real Estate' })
let calls = []
const callRow = r => ({ id: r.id, parcelId: r.parcel_id, source: r.source, phone: r.phone, lang: r.lang, at: r.started_at, duration: r.duration_sec, transcript: r.transcript || [], summary: r.summary, data: r.data || {}, interest: r.interest, reviewed: r.reviewed })
function demoCalls() {
  if (!db.voiceCalls) {
    const p = db.parcels.find(x => x.foreclosure) || db.parcels[0]
    db.voiceCalls = [{ id: 'vc-1', parcelId: p?.id, source: 'phone', phone: '(915) 555-0142', lang: 'en', at: new Date(Date.now() - 5 * 3600e3).toISOString(), duration: 184, interest: 'hot', reviewed: false,
      summary: `Owner of ${p?.address || 'the property'} got the foreclosure notice and wants to sell before the sale date. House needs a roof and carpet. Hoping for around $180,000. Wants a call after 5 pm.`,
      data: { name: p?.owners?.[0]?.name, property_address: p?.address, motivation: 'Behind on payments, sale date next month', timeline: 'Before the sale date', condition: 'Needs roof and carpet', asking_price: 180000, best_time: 'After 5 pm', interest: 'hot', next_step: 'Call back today after 5 pm and set a walkthrough.' },
      transcript: [{ role: 'agent', text: 'Hi, thanks for calling I AM Real Estate. This is Ava, the virtual assistant. Are you calling about a property you might want to sell?' }, { role: 'caller', text: 'Yeah, I got a letter about my house going to auction.' }, { role: 'agent', text: 'I am sorry you are dealing with that. What is the address of the property?' }, { role: 'caller', text: String(p?.address || '').toLowerCase() }, { role: 'agent', text: 'Thank you. How soon would you like to sell?' }, { role: 'caller', text: 'Before the sale date for sure.' }] }]
  }
  return db.voiceCalls
}
export const voiceCalls = () => (MODE === 'demo' ? demoCalls() : calls)
export async function loadVoiceCalls() {
  if (!sb) return
  const { data, error } = await sb.from('voice_calls').select('*').order('started_at', { ascending: false }).limit(300)
  if (!error) { calls = (data || []).map(callRow); emit() }
}
async function voiceApi(payload) {
  const r = await fetch('/api/voice/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(payload) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.code === 'no_llm' ? t('va.e_llm') : t('va.e_brain'))
  return j
}
// One turn of the conversation. In the demo the agent follows a simple script so it works without keys.
export async function voiceTurn(messages, lang, cfg) {
  if (MODE !== 'demo') return voiceApi({ mode: 'turn', messages, lang, config: cfg })
  const Q = { en: { address: 'Got it. What is the address of the property?', motivation: 'Thank you. What has you thinking about selling?', timeline: 'I understand. How soon would you like to sell?', condition: 'And how is the condition of the house? Any repairs needed?', price: 'Do you have a price in mind?', occupancy: 'Is anyone living there right now?', mortgage: 'Roughly how much is still owed on it, if you are comfortable sharing?', callback: 'Perfect. What is your name, and the best number and time for someone from our team to call you back?' },
    es: { address: 'Muy bien. ¿Cuál es la dirección de la propiedad?', motivation: 'Gracias. ¿Qué lo tiene pensando en vender?', timeline: 'Entiendo. ¿Qué tan pronto le gustaría vender?', condition: '¿Y cómo está la casa? ¿Necesita reparaciones?', price: '¿Tiene algún precio en mente?', occupancy: '¿Vive alguien ahí ahorita?', mortgage: '¿Más o menos cuánto se debe todavía, si gusta compartirlo?', callback: 'Perfecto. ¿Cuál es su nombre, y a qué número y hora le podemos llamar de nuestro equipo?' } }[lang]
  const asked = messages.filter(m => m.role === 'assistant').length - 1
  const next = cfg.ask[asked]
  await new Promise(r => setTimeout(r, 500))
  if (next) return { reply: Q[next], end: false }
  return { reply: lang === 'es' ? 'Muchas gracias. Alguien de nuestro equipo le va a llamar pronto. ¡Que tenga buen día!' : 'Thank you so much. Someone from our team will call you back shortly. Have a great day!', end: true }
}
export async function saveVoiceCall({ transcript, lang, startedAt, source = 'test' }) {
  let data = null
  if (MODE !== 'demo') { try { data = (await voiceApi({ mode: 'summary', lang, transcript })).data } catch {} }
  else {
    const said = transcript.filter(x => x.role === 'caller').map(x => x.text)
    data = { summary: (lang === 'es' ? 'Llamada de prueba. El cliente dijo: ' : 'Test call. The caller said: ') + said.join(' / ').slice(0, 300), interest: 'warm', next_step: lang === 'es' ? 'Revisar y devolver la llamada.' : 'Review and call back.', property_address: said[1] || null }
  }
  const addrKey = s => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(/\s+/).slice(0, 2).join(' ')
  const p = data?.property_address ? db.parcels.find(x => addrKey(x.address) && addrKey(x.address) === addrKey(data.property_address)) : null
  const call = { id: uid('vc'), parcelId: p?.id || null, source, lang, at: startedAt, duration: Math.round((Date.now() - new Date(startedAt)) / 1000), transcript, summary: data?.summary || '', data: data || {}, interest: data?.interest || null, reviewed: false }
  if (MODE === 'demo') { demoCalls().unshift(call); persist() }
  else {
    const { data: row } = await sb.from('voice_calls').insert({ parcel_id: isUuid(call.parcelId) ? call.parcelId : null, source, lang, started_at: startedAt, duration_sec: call.duration, transcript, summary: call.summary, data: call.data, interest: call.interest }).select('id').single()
    if (row) call.id = row.id
    calls.unshift(call)
  }
  if (p) {
    await addActivity(p.id, 'call', `${t('va.activity')}: ${call.summary}`.slice(0, 500)).catch(() => {})
    if (['hot', 'warm'].includes(call.interest)) await addTask(p.id, call.data?.next_step || t('va.callback_task')).catch(() => {})
  }
  emit()
  return call
}
export async function markCallReviewed(id) {
  const c = voiceCalls().find(x => x.id === id); if (!c) return
  c.reviewed = true
  if (sb && isUuid(id)) await sb.from('voice_calls').update({ reviewed: true }).eq('id', id)
  persist(); emit()
}

export async function unreviewCalls(ids) {
  for (const c of voiceCalls()) if (ids.includes(c.id)) c.reviewed = false
  const real = ids.filter(isUuid); if (sb && real.length) await sb.from('voice_calls').update({ reviewed: false }).in('id', real)
  persist(); emit()
}

// ---------- website listings (publish inventory homes) ----------
export async function setPublished(id, on) {
  const v = db.inventory.find(x => x.id === id); if (!v) return
  v.published = !!on
  if (sb && isUuid(id)) {
    const { error } = await sb.from('inventory').update({ published: !!on, published_at: on ? new Date().toISOString() : null }).eq('id', id)
    if (error) { v.published = !on; throw new Error(/column/i.test(error.message) ? t('pub.e_sql') : t('team.e_error')) }
  }
  persist(); emit()
}
export async function saveListing(id, listing) {
  const v = db.inventory.find(x => x.id === id); if (!v) return
  v.listing = listing
  if (sb && isUuid(id)) { const { error } = await sb.from('inventory').update({ listing }).eq('id', id); if (error) throw new Error(/column/i.test(error.message) ? t('pub.e_sql') : t('team.e_error')) }
  persist(); emit()
}
// Shrinks a photo in the browser (max 1600 px, JPEG) and uploads it. Demo keeps it in memory.
export async function uploadListingPhoto(invId, file) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file) })
  const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  URL.revokeObjectURL(img.src)
  if (MODE === 'demo' || !sb) return c.toDataURL('image/jpeg', 0.82)
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82))
  const path = `${myOrgId || 'org'}/${invId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.jpg`
  const { error } = await sb.storage.from('listing-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false })
  if (error) throw new Error(t('pub.e_upload'))
  return sb.storage.from('listing-photos').getPublicUrl(path).data.publicUrl
}

// A lead the team bought: create its inventory record from the property data (price fields are optional).
export async function moveToInventory(parcelId, { acquiredOn, purchasePrice, rehabBudget, status }) {
  const p = parcel(parcelId); if (!p) return null
  const exists = db.inventory.find(v => v.parcelId === parcelId); if (exists) return exists
  const item = await saveInventory({ parcelId, address: p.address, zip: p.zip || '', status: status || 'acquisition', acquiredOn: acquiredOn || new Date().toISOString().slice(0, 10), purchasePrice: purchasePrice ?? null, rehabBudget: rehabBudget ?? null, rehabActual: null, arv: p.marketValue || null, docs: [], statements: [], notes: '', published: false, listing: {} })
  await addActivity(parcelId, 'status', t('own.activity')).catch(() => {})
  return item
}
export const inventoryFor = parcelId => db.inventory.find(v => v.parcelId === parcelId) || null
export const touch = () => { persist(); emit() }

// Driving for Dollars: upload a phone photo of a property (resized in the browser).
export async function uploadDrivePhoto(file) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file) })
  const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src)
  if (MODE === 'demo' || !sb) return c.toDataURL('image/jpeg', 0.8)
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.8))
  const path = `${myOrgId || 'org'}/drive/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.jpg`
  const { error } = await sb.storage.from('listing-photos').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw new Error(t('dr.e_upload'))
  return sb.storage.from('listing-photos').getPublicUrl(path).data.publicUrl
}
export async function reverseGeocode(lat, lng) {
  if (MODE === 'demo') return null
  const r = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`, { headers: authHeader() })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { const e = new Error(j.code || 'not_found'); e.code = j.code; throw e }
  return j
}

// ---------- portfolio & finance: recurring payments and what was paid ----------
let obls = [], pays = [], adjs = []
const oblRow = r => ({ id: r.id, invId: r.inventory_id, kind: r.kind, dir: r.direction, party: r.party || '', amount: +r.amount || 0, freq: r.frequency, dueDay: r.due_day, dueDate: r.due_date, endDate: r.end_date || '', grace: r.grace_days ?? 5, autopay: !!r.autopay, account: r.account || '', payUrl: r.pay_url || '', active: r.active !== false, notes: r.notes || '', lien: r.lien || 1, unit: r.unit || '', situation: r.situation || 'normal', extRef: r.ext_ref || '', label: r.label || '', payToken: r.pay_token || '', stripeAutopay: !!r.stripe_autopay, stripePmLabel: r.stripe_pm_label || '', stripeLastError: r.stripe_last_error || '', partyPhone: r.party_phone || '', partyEmail: r.party_email || '', remind: r.remind !== false })
export const IN_KINDS = ['rent', 'wrap', 'loan']
export const dirOf = kind => (IN_KINDS.includes(kind) ? 'in' : 'out')
const FOUND = pv => (/^(tracerfy|property-db|batch|skip|reiskip|datazapp|propstream|batchleads)/i.test(pv || '') ? 1 : 0)
const payRow = r => ({ id: r.id, oblId: r.obligation_id, period: r.period, dueDate: r.due_date, amountDue: +r.amount_due || 0, paid: +r.amount_paid || 0, lateFee: +r.late_fee || 0, paidOn: r.paid_on, method: r.method || '', reference: r.reference || '', status: r.status, notes: r.notes || '' })
const ym = d => d.slice(0, 7)
export const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
function demoFin() {
  if (!db.obligations) {
    const o = [], p = [], now = new Date(), m0 = monthStart(now)
    const shift = (k) => { const d = new Date(now.getFullYear(), now.getMonth() + k, 1); return monthStart(d) }
    db.inventory.forEach((v, i) => {
      if (v.status === 'sold') return
      if (v.status === 'rented' || i % 2 === 0) o.push({ id: 'ob-r' + i, invId: v.id, kind: 'rent', dir: 'in', party: v.tenant || ['Maria Lopez', 'J. Hernandez', 'The Carters'][i % 3], amount: v.rent || 1450 + i * 75, freq: 'monthly', dueDay: 1, dueDate: shift(-3), grace: 5, autopay: false, active: true, account: '', payUrl: '', notes: '' })
      o.push({ id: 'ob-m' + i, invId: v.id, kind: 'mortgage', dir: 'out', party: v.mortgage?.lender || ['Rocket Mortgage', 'Mr. Cooper', 'GECU'][i % 3], amount: v.mortgage?.payment || 980 + i * 60, freq: 'monthly', dueDay: v.mortgage?.dueDay || 1, dueDate: shift(-3), grace: 15, autopay: i % 3 === 0, account: '••' + (4100 + i * 7), payUrl: '', active: true, notes: '' })
      if (i % 2 === 1) o.push({ id: 'ob-i' + i, invId: v.id, kind: 'insurance', dir: 'out', party: 'State Farm', amount: 640, freq: 'yearly', dueDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-20`, grace: 0, autopay: false, active: true, account: '', payUrl: '', notes: '' })
    })
    o.push({ id: 'ob-u1', invId: db.inventory[0]?.id || null, kind: 'utility', dir: 'out', party: 'El Paso Water', amount: 86, freq: 'monthly', dueDay: 18, dueDate: shift(-3), grace: 3, autopay: false, active: true, account: '', payUrl: 'https://www.epwater.org', notes: '' })
    o.push({ id: 'ob-b1', invId: null, kind: 'repair', dir: 'out', party: 'Sun City Roofing', amount: 2400, freq: 'once', dueDate: `${m0.slice(0, 8)}25`, grace: 0, autopay: false, active: true, account: '', payUrl: '', notes: 'Invoice #1182 roof repair' })
    if (db.inventory[0]) for (const [k, n, a] of [['1', 'Ana Torres', 700], ['2', 'Luis Prado', 725], ['3', '', 700]]) o.push({ id: 'ob-x' + k, invId: db.inventory[0].id, kind: 'rent', dir: 'in', party: n, unit: '#' + k, amount: a, freq: 'monthly', dueDay: 1, dueDate: shift(-3), grace: 5, autopay: false, active: true, account: '', payUrl: '', notes: '', situation: n ? 'normal' : 'vacant' })
    // Paid history: last 3 months mostly paid; this month a mix.
    for (const ob of o) for (const k of [-3, -2, -1, 0]) {
      const per = shift(k); if (!applies(ob, per)) continue
      const skip = ob.situation === 'vacant' ? true : k === 0 ? ob.id.endsWith('2') || ob.id.endsWith('5') || ob.kind === 'utility' || ob.kind === 'repair' || ob.kind === 'insurance' : k === -1 && ob.id === 'ob-r4'
      if (skip) continue
      const due = dueOn(ob, per)
      p.push({ id: uid('pay'), oblId: ob.id, period: per, dueDate: due, amountDue: ob.amount, paid: ob.amount, lateFee: 0, paidOn: due, method: ob.dir === 'in' ? 'RentRedi' : ob.autopay ? 'Autopay' : 'ACH', reference: '', status: 'paid', notes: '' })
    }
    db.obligations = o; db.payments = p
  }
  return db
}
export const obligations = () => (MODE === 'demo' ? demoFin().obligations : obls)
// Is this tenant (or rent) past, current or still to come?
export function tenancy(o) {
  const td = new Date().toISOString().slice(0, 10)
  if (o.active === false || (o.endDate && o.endDate < td)) return 'past'
  return o.dueDate && o.dueDate.slice(0, 7) > td.slice(0, 7) ? 'next' : 'current'
}
// The home's only current rent; null when it has several units or none.
const soleRent = invId => { const l = obligations().filter(o => o.invId === invId && o.kind === 'rent' && o.freq !== 'once' && tenancy(o) === 'current'); return l.length === 1 ? l[0] : null }
// "#3", "3", "Unit 3" and "apt 3" are the same unit.
export const unitKey = u => String(u || '').trim().replace(/^(unit|unidad|apt\.?|apto\.?|#)\s*/i, '').replace(/^#\s*/, '').toUpperCase()
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true })
// Units of a home with who lives there now, who comes next, and who was there before. '' = the main house.
export function homeUnits(invId) {
  const m = new Map()
  for (const o of obligations()) {
    if (o.invId !== invId || (o.dir || dirOf(o.kind)) !== 'in' || o.freq === 'once') continue
    const k = unitKey(o.unit), u = m.get(k) || { key: k, current: [], next: [], past: [] }
    u[tenancy(o)].push(o); m.set(k, u)
  }
  for (const u of m.values()) { u.next.sort((a, b) => a.dueDate.localeCompare(b.dueDate)); u.past.sort((a, b) => (b.endDate || '').localeCompare(a.endDate || '')) }
  return [...m.values()].sort((a, b) => natural(a.key, b.key))
}
// New tenant in a unit. The one before keeps their history and stops on their last day; the new one starts on "start".
// An empty unit with no history is filled in place.
export async function changeTenant({ invId, unit, from, lastDay, start, party, phone, email, amount, dueDay, remind, firstMonth, deposit }) {
  const n = { invId, unit, kind: from?.kind || 'rent', dir: 'in', freq: 'monthly', party, partyPhone: phone, partyEmail: email, amount: +amount || 0, dueDay: +dueDay || 1, dueDate: start, grace: from?.grace ?? 5, active: true, remind, situation: party ? 'normal' : 'vacant' }
  const blank = from && !from.party && !payments().some(x => x.oblId === from.id)
  const prev = new Date(start + 'T12:00:00'); prev.setDate(prev.getDate() - 1)
  const last = lastDay || prev.toISOString().slice(0, 10)
  if (from && !blank) await saveObligation({ ...from, labelWas: from.label, endDate: last, endDateWas: last })
  const id = await saveObligation(blank ? { ...from, ...n } : n)
  const period = start.slice(0, 7) + '-01'
  if (id && firstMonth !== '' && firstMonth != null && +firstMonth !== +amount) await addAdjustment({ obId: id, period, kind: 'set', amount: firstMonth, reason: t('un.prorated') })
  if (+deposit > 0) await saveCharge({ invId, party, unit, label: t('un.deposit'), amount: deposit, dueDate: start })
  return id
}
// One source of truth for a home, used by Home, Portfolio and Finance alike: Cartera (the active rent and mortgage)
// wins, then the latest mortgage statement, then what was typed on the home.
export function homeFacts(v) {
  const obs = obligations().filter(o => o.invId === v.id && o.active !== false)
const cur = obs.filter(o => (o.dir || dirOf(o.kind)) === 'in' && tenancy(o) === 'current')
  const rents = cur.some(o => o.kind === 'rent') ? cur.filter(o => o.kind === 'rent') : cur.slice(0, 1), rentOb = rents[0]
  const mortOb = obs.find(o => o.kind === 'mortgage')
  const st = (v.statements || []).at(-1) || null
  const perMonth = o => o.freq === 'quarterly' ? o.amount / 3 : o.freq === 'yearly' ? o.amount / 12 : o.freq === 'once' ? 0 : +o.amount || 0
  const rent = rentOb ? rents.reduce((a, o) => a + (+o.amount || 0), 0) : +v.rent || 0
  const mortgagePay = mortOb ? +mortOb.amount || 0 : v.mortgage?.payment ? (+v.mortgage.payment || 0) + (+v.mortgage.escrow || 0) : st?.amountDue || 0
  const bills = obs.filter(o => (o.dir || dirOf(o.kind)) === 'out').reduce((a, o) => a + perMonth(o), 0)
  return {
    rent, tenant: rentOb ? (rentOb.party || '') + (rents.length > 1 ? ` +${rents.length - 1}` : '') : v.tenant || '',
    mortgagePay, balance: st?.balance ?? v.mortgage?.balance ?? null, lender: v.mortgage?.lender || mortOb?.party || st?.lender || '',
    costs: bills || +v.holdingMonth || 0, cashflow: rent - (bills || +v.holdingMonth || 0), status: v.status,
  }
}
export const payments = () => (MODE === 'demo' ? demoFin().payments : pays)
// One month's adjustments: 'set' replaces the amount due that month; charges add, credits subtract.
// The recurring amount and the other months never change.
const adjRow = r => ({ id: r.id, oblId: r.obligation_id, period: r.period, kind: r.kind, amount: +r.amount || 0, reason: r.reason || '', at: r.created_at })
export const ADJ_KINDS = ['late_fee', 'eviction_fee', 'charge', 'credit', 'discount', 'waive', 'set']
export const adjCredit = k => ['credit', 'discount', 'waive'].includes(k)
export const adjustments = () => (MODE === 'demo' ? (demoFin().adjustments ||= []) : adjs)
export const adjFor = (obId, period) => adjustments().filter(a => a.oblId === obId && a.period === period).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
export function amountFor(ob, period) {
  const list = adjFor(ob.id, period)
  const set = list.filter(a => a.kind === 'set').pop()
  let amt = set ? set.amount : +ob.amount || 0
  for (const a of list) if (a.kind !== 'set') amt += adjCredit(a.kind) ? -Math.abs(a.amount) : Math.abs(a.amount)
  return Math.max(0, Math.round(amt * 100) / 100)
}
export async function addAdjustment({ obId, period, kind, amount, reason }) {
  if (!ADJ_KINDS.includes(kind)) throw new Error('kind')
  const v = { obId, period, kind, amount: Math.abs(+amount || 0), reason: String(reason || '').trim().slice(0, 300) }
  if (MODE === 'demo' || !sb) { adjustments().push({ oblId: v.obId, period: v.period, kind: v.kind, amount: v.amount, reason: v.reason, id: uid('adj'), at: new Date().toISOString() }); persist(); emit(); return resyncPay(obId, period) }
  const { error } = await sb.from('pay_adjustments').insert({ obligation_id: obId, period, kind, amount: v.amount, reason: v.reason || null })
  if (error) throw new Error((/relation|schema cache/i.test(error.message) ? t('pf.e_sql') : t('team.e_error')) + ' (' + error.message + ')')
  await loadFinance()
  await resyncPay(obId, period)
}
// A charge added to a month that was already paid leaves a balance; removing it settles the month again.
async function resyncPay(obId, period) {
  const ob = obligations().find(o => o.id === obId), pay = payments().find(x => x.oblId === obId && x.period === period)
  if (!ob || !pay || pay.status === 'waived') return
  const due = amountFor(ob, period), status = pay.paid + 0.01 >= due ? 'paid' : 'partial'
  if (status === pay.status) return
  if (MODE === 'demo' || !sb) { pay.status = status; pay.amountDue = due; persist(); emit(); return }
  const { error } = await sb.from('payments').update({ status, amount_due: due }).eq('id', pay.id)
  if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
  await loadFinance()
}
export async function removeAdjustment(id) {
  const was = adjustments().find(a => a.id === id)
  if (MODE === 'demo' || !sb) { const l = adjustments(); const i = l.findIndex(a => a.id === id); if (i >= 0) l.splice(i, 1); persist(); emit(); return was && resyncPay(was.oblId, was.period) }
  const { error } = await sb.from('pay_adjustments').delete().eq('id', id)
  if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
  await loadFinance()
  if (was) await resyncPay(was.oblId, was.period)
}
let finLoads = 0
export const financeLoads = () => finLoads
export async function loadFinance() {
  if (!sb) return
  // Two years of history. The database answers 1000 rows at a time, so it is read in pages.
  const since = monthStart(new Date(Date.now() - 760 * 86400e3))
  const paged = async table => { const out = []; for (let i = 0; i < 20; i++) { const r = await sb.from(table).select('*').gte('period', since).order('period', { ascending: false }).order('id').range(i * 1000, i * 1000 + 999); if (r.error) return i ? { data: out } : r; out.push(...(r.data || [])); if ((r.data || []).length < 1000) break } return { data: out } }
  const [a, b] = await Promise.all([sb.from('obligations').select('*'), paged('payments')])
  if (a.error || b.error) return
  obls = (a.data || []).map(oblRow); pays = (b.data || []).map(payRow)
  // Charges and credits on single months (works before pay_adjustments.sql: just none).
  const c = await paged('pay_adjustments')
  adjs = c.error ? [] : (c.data || []).map(adjRow)
  // Documents per home (works before home_docs_20261223.sql: just none).
  const d = await sb.from('home_docs').select('*').order('created_at', { ascending: false })
  const nb = await sb.from('home_numbers').select('*')
  numsReady = !nb.error; nums = nb.error ? [] : (nb.data || []).map(numRow)
  loadInboxDocs().catch(() => {})
  docsReady = !d.error; homeDocs = d.error ? [] : (d.data || []).map(docRow)
  finLoads++; emit()
}
// Does an obligation fall in this period (YYYY-MM-01)?
export function applies(ob, period) {
  if (!ob.active && !payments().some(x => x.oblId === ob.id && x.period === period)) return false
  const start = ob.dueDate ? ob.dueDate.slice(0, 7) + '-01' : null
  if (ob.freq === 'once') return !!start && ym(start) === ym(period)
  // A month with a payment always shows, even if the start or move out date was changed later.
  if ((start && period < start) || (ob.endDate && dueOn(ob, period) > ob.endDate)) return (MODE === 'demo' ? db.payments || [] : pays).some(x => x.oblId === ob.id && x.period === period)
  if (ob.freq === 'monthly') return true
  const mm = s => +s.slice(0, 4) * 12 + +s.slice(5, 7)
  const base = start || period
  if (ob.freq === 'quarterly') return (mm(period) - mm(base)) % 3 === 0
  if (ob.freq === 'yearly') return (mm(period) - mm(base)) % 12 === 0
  return false
}
export function dueOn(ob, period) {
  const y = +period.slice(0, 4), m = +period.slice(5, 7), last = new Date(y, m, 0).getDate()
  const day = Math.min(ob.freq === 'monthly' && ob.dueDay ? ob.dueDay : ob.dueDate ? +ob.dueDate.slice(8, 10) : (ob.dueDay || 1), last)
  const d = `${period.slice(0, 8)}${String(day).padStart(2, '0')}`
  // First month of a tenant who starts after the due day: due the day they start.
  return ob.freq === 'monthly' && ob.dueDate && ym(ob.dueDate) === ym(period) && d < ob.dueDate ? ob.dueDate : d
}
const today = () => new Date().toISOString().slice(0, 10)
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10) }
// Everything due in a month, with its status: paid, partial, waived, late, due (due today or in grace), upcoming.
export function periodItems(period) {
  const out = []
  for (const ob of obligations()) {
    if (!applies(ob, period)) continue
    const due = dueOn(ob, period), pay = payments().find(x => x.oblId === ob.id && x.period === period) || null
    let status = pay ? pay.status : today() > addDays(due, ob.grace || 0) ? 'late' : today() >= due ? 'due' : 'upcoming'
    if (!pay && ob.autopay && today() >= due && ob.dir === 'out') status = 'autopay'
    // Stripe autopay (tenant saved their card or bank): shown as automatic until the charge clears, unless it failed.
    if (!pay && ob.stripeAutopay && ob.dir === 'in' && status !== 'late' && !String(ob.stripeLastError || '').startsWith(period)) status = 'autopay'
    const amount = amountFor(ob, period), adj = adjFor(ob.id, period)
    // A month whose adjustments brought it to zero (waived) counts as settled.
    if (!pay && adj.length && amount === 0) status = 'waived'
    out.push({ ob, inv: ob.invId ? db.inventory.find(v => v.id === ob.invId) || null : null, period, due, amount, adj, pay, status })
  }
  return out.sort((a, b) => a.due.localeCompare(b.due))
}
export async function saveObligation(ob) {
  if (!ob.dueDate) { const d = (+ob.dueDay || 1); const m0 = monthStart(); ob = { ...ob, dueDate: `${m0.slice(0, 8)}${String(Math.min(d, 28)).padStart(2, '0')}` } }
  const row = { inventory_id: isUuid(ob.invId) ? ob.invId : null, kind: ob.kind, direction: ob.dir || dirOf(ob.kind), party: ob.party || null, amount: +ob.amount || 0, frequency: ob.freq || 'monthly', due_day: ob.freq === 'monthly' ? (+ob.dueDay || 1) : null, due_date: ob.dueDate || null, grace_days: ob.grace === '' || ob.grace == null ? 5 : +ob.grace, autopay: !!ob.autopay, account: ob.account || null, pay_url: ob.payUrl || null, active: ob.active !== false, notes: ob.notes || null, lien: +ob.lien || 1, unit: ob.unit || null, situation: ob.situation || 'normal' }
  if (ob.extRef) row.ext_ref = ob.extRef
  // Tenant or buyer phone for payment reminders (sent only when used, so saves work before cartera_20261202.sql).
  if (ob.partyPhone || ob.partyPhoneWas) row.party_phone = (ob.partyPhone || '').trim() || null
  if (ob.partyEmail || ob.partyEmailWas) row.party_email = (ob.partyEmail || '').trim() || null
  if (ob.remind === false || ob.remindWas === false) row.remind = ob.remind !== false
  if (ob.endDate || ob.endDateWas) row.end_date = ob.endDate || null
  // Custom title ("Rent #14"). Only sent when used, so saves keep working before obligation_labels.sql is run.
  if (ob.label || ob.labelWas) row.label = (ob.label || '').trim() || null
  const clean = { ...ob, label: (ob.label || '').trim(), dir: row.direction, amount: row.amount, dueDay: row.due_day, grace: row.grace_days }
  if (MODE === 'demo' || !sb) { const l = demoFin().obligations; const ex = l.find(x => x.id === ob.id); if (ex) Object.assign(ex, clean); else l.push({ ...clean, id: uid('ob') }); persist(); emit(); return ex ? ex.id : l.at(-1).id }
  const q = ob.id && isUuid(ob.id) ? sb.from('obligations').update(row).eq('id', ob.id).select('id') : sb.from('obligations').insert(row).select('id')
  const { data: saved, error } = await q
  if (error) throw new Error((/relation|schema cache|column/i.test(error.message) ? t('pf.e_sql') : t('team.e_error')) + ' (' + error.message + ')')
  await loadFinance()
  // Keep the home card in step with Cartera (rent and tenant).
  if (ob.kind === 'rent' && ob.active !== false && isUuid(ob.invId) && soleRent(ob.invId) && tenancy(ob) === 'current') {
    const v = db.inventory.find(x => x.id === ob.invId)
    if (v && (+v.rent !== +row.amount || (row.party && v.tenant !== row.party))) await saveInventory({ ...v, rent: row.amount, tenant: row.party || v.tenant, _fromOb: true }).catch(() => {})
  }
  return saved?.[0]?.id || ob.id
}
// Bulk import (HighLevel): creates missing homes, then upserts obligations by their HighLevel reference
// and records this month's payment for the ones HighLevel shows as Paid.
export async function importObligations(list, onStep = () => {}) {
  const norm = a => String(a || '').toUpperCase().replace(/[.,#&-]/g, ' ').replace(/\s+/g, ' ').trim()
  const homes = new Map(inventory().map(v => [norm(v.address).split(' ').slice(0, 2).join(' '), v]))
  let made = 0, saved = 0, paid = 0
  for (const it of list) {
    let v = it.home ? homes.get(norm(it.home).split(' ').slice(0, 2).join(' ')) : null
    if (!v && it.home) {
      v = await saveInventory({ address: it.home, zip: '', status: it.homeStatus || 'owned', acquiredOn: null, purchasePrice: null, rehabBudget: null, rehabActual: null, arv: null, docs: [], statements: [], notes: 'Imported from HighLevel', published: false, listing: {} })
      homes.set(norm(it.home).split(' ').slice(0, 2).join(' '), v); made++
    }
    const ex = obligations().find(o => it.ob.extRef && o.extRef === it.ob.extRef)
    await saveObligation({ ...(ex || {}), ...it.ob, id: ex?.id, invId: v?.id || null, dir: dirOf(it.ob.kind) })
    saved++
    if (it.paidThisMonth) {
      const ob = obligations().find(o => o.extRef === it.ob.extRef)
      const p = monthStart(), cur = ob && periodItems(p).find(i => i.ob.id === ob.id)
      if (cur && !cur.pay) { await recordPayment(cur, { paid: cur.amount, method: 'HighLevel', notes: 'Marked Paid in HighLevel' }); paid++ }
    }
    onStep(saved, list.length)
  }
  return { made, saved, paid }
}
export async function deleteObligation(id) {
  if (MODE === 'demo' || !sb) { db.obligations = demoFin().obligations.filter(x => x.id !== id); db.payments = db.payments.filter(x => x.oblId !== id); persist(); emit(); return }
  await sb.from('obligations').delete().eq('id', id); await loadFinance()
}
export async function recordPayment(it, f) {
  const row = { obligation_id: it.ob.id, period: it.period, due_date: it.due, amount_due: it.amount, amount_paid: +f.paid || 0, late_fee: +f.lateFee || 0, paid_on: f.paidOn || today(), method: f.method || null, reference: f.reference || null, status: f.status || ((+f.paid || 0) + 0.01 >= it.amount ? 'paid' : 'partial'), notes: f.notes || null }
  if (MODE === 'demo' || !sb) {
    const l = demoFin().payments, ex = l.find(x => x.oblId === it.ob.id && x.period === it.period), v = { id: ex?.id || uid('pay'), oblId: it.ob.id, period: it.period, dueDate: it.due, amountDue: it.amount, paid: row.amount_paid, lateFee: row.late_fee, paidOn: row.paid_on, method: row.method || '', reference: row.reference || '', status: row.status, notes: row.notes || '' }
    if (ex) Object.assign(ex, v); else l.push(v); persist(); emit(); return
  }
  const { error } = await sb.from('payments').upsert(row, { onConflict: 'obligation_id,period' })
  if (error) throw new Error(/relation|schema cache/i.test(error.message) ? t('pf.e_sql') : t('team.e_error'))
  await loadFinance()
}
// Several payments at once (Jarvis: "mark the December mortgages as paid"). rows: [{ it, now }]; what was there before comes back for Undo.
export async function recordPayments(rows, { on, method = '' } = {}) {
  const day = on || today(), back = []
  const list = rows.map(({ it, now }) => {
    const p = it.pay, before = p ? +p.paid || 0 : 0, paid = cents(before + now), line = (a, d, m) => `+$${(+a).toFixed(2)} ${d}${m ? ' ' + String(m).replace(/·/g, '-') : ''}`
    back.push({ ob: it.ob.id, period: it.period, prev: p ? { ...p } : null })
    const notes = p ? [p.notes, !/\+\$[\d,.]+ \d{4}-/.test(p.notes || '') && p.paidOn && before ? line(before, p.paidOn, p.method) : '', line(now, day, method)].filter(Boolean).join(' · ') : ''
    return { oblId: it.ob.id, period: it.period, dueDate: it.due, amountDue: it.amount, paid, lateFee: p?.lateFee || 0, paidOn: day, method, reference: p?.reference || '', status: paid + 0.01 >= it.amount ? 'paid' : 'partial', notes }
  })
  await putPayments(list); return back
}
async function putPayments(list) {
  if (!list.length) return
  if (MODE === 'demo' || !sb) { const l = demoFin().payments; for (const v of list) { const ex = l.find(x => x.oblId === v.oblId && x.period === v.period); ex ? Object.assign(ex, v) : l.push({ ...v, id: uid('pay') }) } persist(); emit(); return }
  const { error } = await sb.from('payments').upsert(list.map(v => ({ obligation_id: v.oblId, period: v.period, due_date: v.dueDate, amount_due: v.amountDue, amount_paid: v.paid, late_fee: v.lateFee || 0, paid_on: v.paidOn || null, method: v.method || null, reference: v.reference || null, status: v.status, notes: v.notes || null })), { onConflict: 'obligation_id,period' })
  if (error) throw new Error(t('team.e_error'))
  await loadFinance()
}
export async function undoPayments(back) {
  const gone = back.filter(b => !b.prev)
  if (MODE === 'demo' || !sb) { const f = demoFin(); f.payments = f.payments.filter(x => !gone.some(g => g.ob === x.oblId && g.period === x.period)); persist(); emit() }
  else for (const per of new Set(gone.map(g => g.period))) { const { error } = await sb.from('payments').delete().eq('period', per).in('obligation_id', gone.filter(g => g.period === per).map(g => g.ob)); if (error) throw new Error(t('team.e_error')) }
  await putPayments(back.filter(b => b.prev).map(b => b.prev))
  if (sb && MODE !== 'demo') await loadFinance()
}
// Private pay link for something a tenant or buyer pays (rent, wrap, loan): /pay/?t=<token>, paid on Stripe.
export async function payLink(ob) {
  let tok = ob.payToken
  if (!tok) {
    const b = crypto.getRandomValues(new Uint8Array(18))
    tok = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (sb && isUuid(ob.id)) {
      const { error } = await sb.from('obligations').update({ pay_token: tok }).eq('id', ob.id)
      if (error) throw new Error(/column|schema cache/i.test(error.message) ? t('pay.e_sql') : t('team.e_error'))
    }
    ob.payToken = tok
    const live = obligations().find(x => x.id === ob.id); if (live) live.payToken = tok
    persist()
  }
  return `${location.origin}/pay/?t=${tok}`
}
// Quick charge: a one-time amount the team types (deposit, late fee, repair, anything) with its own pay link.
export async function quickCharge({ concept, party, amount, invId }) {
  const b = crypto.getRandomValues(new Uint8Array(18))
  const tok = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const today = new Date().toISOString().slice(0, 10)
  const ob = { kind: 'other', dir: 'in', freq: 'once', dueDate: today, amount: +amount, party: party || '', label: concept, invId: invId || null, payToken: tok, active: true, grace: 0 }
  if (MODE === 'demo' || !sb) { await saveObligation(ob); return `${location.origin}/pay/?t=${tok}` }
  const { error } = await sb.from('obligations').insert({ inventory_id: isUuid(invId) ? invId : null, kind: 'other', direction: 'in', party: party || null, amount: +amount, frequency: 'once', due_date: today, grace_days: 0, active: true, label: concept, pay_token: tok, notes: 'Quick charge (pay link)' })
  if (error) throw new Error(/column|schema cache/i.test(error.message) ? t('pay.e_sql') : t('team.e_error') + ' (' + error.message + ')')
  await loadFinance()
  return `${location.origin}/pay/?t=${tok}`
}
// Turn off a tenant's automatic Stripe payment (the saved card or bank stays in Stripe but is no longer charged).
export async function stopAutopay(ob) {
  if (sb && isUuid(ob.id)) {
    const { error } = await sb.from('obligations').update({ stripe_autopay: false }).eq('id', ob.id)
    if (error) throw new Error(/column|schema cache/i.test(error.message) ? t('pay.e_sql2') : t('team.e_error'))
    await loadFinance()
  } else { const o = obligations().find(x => x.id === ob.id); if (o) o.stripeAutopay = false; persist(); emit() }
}
// Website payment (amount + reference) applied by Finance to a pending item: the money moves to that item's month
// (adds to what was paid) and the website entry is closed, so it is not counted twice.
export const isWebPayment = ob => /^Web payment:/.test(ob?.label || '')
export async function applyWebPayment(src, target) {
  const amt = +src.pay?.paid || 0
  if (!(amt > 0)) return
  const prevPaid = +target.pay?.paid || 0, total = Math.round((prevPaid + amt) * 100) / 100
  const note = [target.pay?.notes, `Website payment $${amt.toFixed(2)} (${src.ob.label.replace(/^Web payment:\s*/, '')}${src.ob.party ? ', ' + src.ob.party : ''}) applied ${today()}`].filter(Boolean).join(' · ')
  await recordPayment(target, { paid: total, paidOn: src.pay.paidOn || today(), method: src.pay.method || 'Stripe', reference: [target.pay?.reference, src.pay.reference].filter(Boolean).join(', ').slice(0, 200), notes: note.slice(0, 500), status: total + 0.01 >= target.amount ? 'paid' : 'partial' })
  if (sb && isUuid(src.ob.id)) {
    await sb.from('payments').delete().eq('obligation_id', src.ob.id)
    await sb.from('obligations').update({ active: false, notes: [src.ob.notes, `Applied to ${target.inv?.address || ''} ${target.period.slice(0, 7)}`].filter(Boolean).join(' · ').slice(0, 500) }).eq('id', src.ob.id)
    await loadFinance()
  } else {
    const f = demoFin(); f.payments = f.payments.filter(x => x.oblId !== src.ob.id); const o = f.obligations.find(x => x.id === src.ob.id); if (o) o.active = false; persist(); emit()
  }
}
export async function undoPayment(it) {
  if (!it.pay) return
  if (MODE === 'demo' || !sb) { db.payments = demoFin().payments.filter(x => x.id !== it.pay.id); persist(); emit(); return }
  await sb.from('payments').delete().eq('id', it.pay.id); await loadFinance()
}
// ---------- a home's charges (one time and monthly) and its documents ----------
// One time charge on a home (down payment, attorney fee, repair...): description, amount and its own due date.
export async function saveCharge({ id, invId, party, unit, label, amount, dueDate, notes }) {
  const ex = id ? obligations().find(o => o.id === id) : null
  const oldP = ex?.dueDate ? ex.dueDate.slice(0, 7) + '-01' : null, newP = dueDate.slice(0, 7) + '-01'
  // No phone on it, so a charge never sends a text by itself.
  await saveObligation({ ...(ex || { kind: 'other', dir: 'in', freq: 'once', grace: 0, active: true, remind: true }), ...(id ? { id } : {}), invId, party: party || '', unit: unit || '', label, labelWas: ex?.label || '', amount: +amount || 0, dueDate, notes: notes ?? ex?.notes ?? '' })
  if (!ex) return
  const due = +amount || 0
  if (oldP !== newP) {
    // Its payments and adjustments follow the charge to the new month.
    if (MODE === 'demo' || !sb) { payments().filter(x => x.oblId === id).forEach(x => { x.period = newP; x.dueDate = dueDate }); adjustments().filter(x => x.oblId === id).forEach(x => { x.period = newP }); persist(); emit() }
    else {
      const a = await sb.from('payments').update({ period: newP, due_date: dueDate }).eq('obligation_id', id)
      const b = await sb.from('pay_adjustments').update({ period: newP }).eq('obligation_id', id)
      const err = a.error || b.error; if (err) throw new Error(t('team.e_error') + ' (' + err.message + ')')
      await loadFinance()
    }
  }
  if (due !== +ex.amount || oldP !== newP) await resyncPay(id, newP)
}
// Every charge of a home: the last 2 years (older months only when something was recorded), this month, the next
// `ahead` months, later months that already have a charge or payment, and one time charges on any date.
export function homeCharges(invId, ahead = 1, unit = null) {
  const obs = obligations().filter(o => o.invId === invId && (unit == null || unitKey(o.unit) === unit) && (o.dir || dirOf(o.kind)) === 'in'), ids = new Set(obs.map(o => o.id))
  const now = new Date(), shift = k => monthStart(new Date(now.getFullYear(), now.getMonth() + k, 1))
  const months = new Set(Array.from({ length: 24 + ahead + 1 }, (_, i) => shift(i - 24)))
  for (const x of [...payments(), ...adjustments()]) if (ids.has(x.oblId)) months.add(x.period)
  for (const o of obs) if (o.freq === 'once' && o.dueDate) months.add(o.dueDate.slice(0, 7) + '-01')
  const out = [], old = shift(-11), far = shift(ahead)
  for (const p of months) for (const i of periodItems(p)) {
    if (i.ob.invId !== invId || !ids.has(i.ob.id)) continue
    if (i.ob.freq !== 'once' && !i.pay && !i.adj.length && (p < old || p > far || i.ob.situation === 'vacant')) continue
    out.push(chargeMath(i))
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.ob.id.localeCompare(b.ob.id))
}
const cents = n => Math.round((+n || 0) * 100) / 100
// Total, paid, balance and state of one charge. A paid month keeps the amount it had when it was paid.
export function chargeMath(i) {
  const fee = i.pay?.lateFee || 0
  let total = i.pay?.status === 'paid' && !i.adj.length ? i.pay.amountDue || i.pay.paid : i.amount
  let paid = i.pay?.paid || 0
  // A late fee typed with the payment: counted on both sides unless the amount received already includes it.
  if (fee) { if (paid + 0.01 < total + fee) paid += fee; total += fee }
  const waived = i.pay?.status === 'waived' || i.status === 'waived'
  const balance = waived || i.pay?.status === 'paid' ? 0 : Math.max(0, cents(total - paid))
  const state = waived ? 'waived' : balance < 0.01 && i.pay ? 'paid' : today() > addDays(i.due, i.ob.grace || 0) ? 'overdue' : 'unpaid'
  return { ...i, total: cents(total), paid: cents(paid), balance, state, hasFee: !!fee || i.adj.some(a => a.kind === 'late_fee') }
}
// Each payment on a charge. Partial payments are written one after the other in the payment's notes
// ("+$300.00 2026-12-03 Cash"); whatever is not listed there is the first payment.
export function payEntries(pay) {
  if (!pay || pay.status === 'waived') return []
  const out = [...String(pay.notes || '').matchAll(/\+\$([\d,]+(?:\.\d+)?) (\d{4}-\d{2}-\d{2})([^·]*)/g)].map(m => ({ amount: +m[1].replace(/,/g, ''), on: m[2], method: m[3].trim() }))
  const rest = cents(pay.paid - out.reduce((a, x) => a + x.amount, 0))
  if (rest < -0.01) return [{ amount: pay.paid, on: pay.paidOn, method: pay.method }] // edited later: one line with the total
  if (rest > 0.01) out.unshift({ amount: rest, on: out.length ? '' : pay.paidOn, method: out.length ? '' : pay.method })
  return out
}
// ---------- numbers of a home (our loan, the wrap, cash invested, liens): table home_numbers
const NUM = { owed: 'owed', monthly: 'monthly', rate: 'rate', lender: 'lender', balloonDate: 'balloon_date', balloonAmount: 'balloon_amount', wrapBalance: 'wrap_balance', wrapPayment: 'wrap_payment', wrapRate: 'wrap_rate', buyer: 'buyer', wrapBalloonDate: 'wrap_balloon_date', wrapBalloonAmount: 'wrap_balloon_amount', payStatus: 'pay_status', cashInvested: 'cash_invested', liens: 'liens', notes: 'notes' }
const NUM_TEXT = ['lender', 'balloonDate', 'buyer', 'wrapBalloonDate', 'payStatus', 'liens', 'notes']
let nums = [], numsReady = false
const numRow = r => ({ invId: r.inventory_id, ...Object.fromEntries(Object.entries(NUM).map(([k, c]) => [k, r[c] == null ? null : NUM_TEXT.includes(k) ? r[c] : +r[c]])) })
export const homeNumbers = invId => (MODE === 'demo' ? (db.homeNumbers ||= []) : nums).find(n => n.invId === invId) || null
export async function saveHomeNumbers(invId, v) {
  const n = { invId }
  for (const k in NUM) { const x = typeof v[k] === 'string' ? v[k].trim() : v[k]; n[k] = x === '' || x == null ? null : NUM_TEXT.includes(k) ? x : +x }
  if (MODE !== 'demo' && sb) {
    if (!numsReady) throw new Error(t('pf.e_sql'))
    const { error } = await sb.from('home_numbers').upsert({ inventory_id: invId, updated_at: new Date().toISOString(), ...Object.fromEntries(Object.entries(NUM).map(([k, c]) => [c, n[k]])) }, { onConflict: 'inventory_id' })
    if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
  }
  const l = MODE === 'demo' ? (db.homeNumbers ||= []) : nums, i = l.findIndex(x => x.invId === invId)
  if (i >= 0) l[i] = n; else l.push(n)
  persist(); emit()
}
let homeDocs = [], docsReady = false
const docRow = r => ({ id: r.id, invId: r.inventory_id, name: r.name, folder: r.folder || '', unit: r.unit || '', path: r.path, mime: r.mime || '', size: +r.size || 0, at: r.created_at })
export const DOC_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
export const docs = invId => { const l = MODE === 'demo' ? (db.homeDocs ||= []) : homeDocs; return invId ? l.filter(d => d.invId === invId) : l }
export async function addDoc(invId, file, folder = '', unit = '') {
  const ext = (file.name.split('.').pop() || '').toLowerCase(), mime = DOC_TYPES[ext]
  if (!mime) throw new Error(t('hm.e_type'))
  if (file.size > 25 * 1024 * 1024) throw new Error(t('hm.e_size'))
  const meta = { name: file.name.slice(0, 200), folder: folder.trim().slice(0, 80), ...(unit ? { unit } : {}) }
  if (MODE === 'demo' || !sb) { docs().unshift({ id: uid('doc'), invId, ...meta, path: '', mime, size: file.size, at: new Date().toISOString(), url: URL.createObjectURL(file) }); emit(); return }
  if (!docsReady) throw new Error(t('hm.e_sql'))
  const path = `${myOrgId || 'org'}/${invId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`
  const up = await sb.storage.from('home-docs').upload(path, file, { contentType: mime, upsert: false })
  if (up.error) throw new Error(t('hm.e_upload') + ' (' + up.error.message + ')')
  const { data, error } = await sb.from('home_docs').insert({ inventory_id: invId, ...meta, path, mime, size: file.size }).select('*').single()
  if (error) { await sb.storage.from('home-docs').remove([path]).catch(() => {}); throw new Error(t('hm.e_upload') + ' (' + error.message + ')') }
  homeDocs.unshift(docRow(data)); emit()
}
export async function docUrl(d, download) {
  if (d.url) return d.url
  const { data, error } = await sb.storage.from('home-docs').createSignedUrl(d.path, 600, download ? { download: d.name } : undefined)
  if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
  return data.signedUrl
}
export async function updateDoc(id, { name, folder }) {
  const d = docs().find(x => x.id === id); if (!d) return
  const v = { name: name.trim().slice(0, 200) || d.name, folder: folder.trim().slice(0, 80) }
  if (MODE !== 'demo' && sb) { const { error } = await sb.from('home_docs').update(v).eq('id', id); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')') }
  Object.assign(d, v); emit()
}
// ---------- documents waiting for someone to check what Jarvis read (uploaded here or sent by email)
let inboxRows = [], inboxReady = false
const inboxRow = r => ({ id: r.id, source: r.source, from: r.from_email || '', subject: r.subject || '', name: r.name, path: r.path, mime: r.mime || '', size: +r.size || 0, status: r.status, data: r.data, result: r.result, error: r.error || '', at: r.created_at })
export const inboxDocs = () => (MODE === 'demo' ? (db.docInbox ||= []) : inboxRows)
export const inboxDoc = id => inboxDocs().find(d => d.id === id) || null
export async function loadInboxDocs() {
  if (MODE === 'demo' || !sb) return
  const { data, error } = await sb.from('doc_inbox').select('*').order('created_at', { ascending: false }).limit(200)
  const was = JSON.stringify(inboxRows.map(d => [d.id, d.status])); inboxReady = !error; if (!error) inboxRows = (data || []).map(inboxRow)
  if (JSON.stringify(inboxRows.map(d => [d.id, d.status])) !== was) emit()
}
const setInbox = row => { const v = inboxRow(row), i = inboxRows.findIndex(d => d.id === v.id); if (i >= 0) inboxRows[i] = v; else inboxRows.unshift(v); emit(); return v }
export async function patchInboxDoc(id, v) {
  if (MODE === 'demo' || !sb) { Object.assign(inboxDoc(id) || {}, v); persist(); emit(); return }
  const { data, error } = await sb.from('doc_inbox').update(v).eq('id', id).select('*').single(); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')'); setInbox(data)
}
export async function uploadInboxDoc(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase(), mime = DOC_TYPES[ext]
  if (!mime || ext === 'doc') throw new Error(t('dx.e_type'))
  if (file.size > 25 * 1024 * 1024) throw new Error(t('hm.e_size'))
  if (MODE === 'demo' || !sb) { const d = { id: uid('dx'), source: 'upload', from: '', subject: '', name: file.name, path: '', mime, size: file.size, status: 'new', data: null, result: null, error: '', at: new Date().toISOString() }; inboxDocs().unshift(d); persist(); emit(); return d }
  if (!inboxReady) await loadInboxDocs(); if (!inboxReady) throw new Error(t('hm.e_sql'))
  const path = `${myOrgId || 'org'}/inbox/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`
  const up = await sb.storage.from('home-docs').upload(path, file, { contentType: mime, upsert: false }); if (up.error) throw new Error(t('hm.e_upload') + ' (' + up.error.message + ')')
  const { data, error } = await sb.from('doc_inbox').insert({ source: 'upload', name: file.name.slice(0, 200), path, mime, size: file.size }).select('*').single()
  if (error) { await sb.storage.from('home-docs').remove([path]).catch(() => {}); throw new Error(t('hm.e_upload') + ' (' + error.message + ')') }
  return setInbox(data)
}
export async function readInboxDoc(id) {
  const d = inboxDoc(id); if (!d) return null
  if (MODE === 'demo') { d.status = 'reading'; emit(); await new Promise(r => setTimeout(r, 1200)); Object.assign(d, { status: 'ready', data: (await import('./docdemo.js')).sample(d.name, inventory()) }); persist(); emit(); return d }
  d.status = 'reading'; emit()
  const r = await fetch('/api/read-doc', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ id }) }).catch(() => null), j = r ? await r.json().catch(() => ({})) : {}
  if (j.row) return setInbox(j.row)
  const e = inboxDoc(id); if (e) { e.status = 'failed'; e.error = j.code || 'llm_failed'; emit() } return e
}
// The file goes to the documents of its home. The same file is used, nothing is copied.
export async function fileInboxDoc(id, invId, { name, folder = '', unit = '' }) {
  const d = inboxDoc(id); if (!d || (!d.path && MODE !== 'demo')) return null
  if (MODE === 'demo' || !sb) { const x = { id: uid('doc'), invId, name, folder, unit, path: d.path, mime: d.mime, size: d.size, at: new Date().toISOString(), url: d.url }; docs().unshift(x); persist(); emit(); return x.id }
  const { data, error } = await sb.from('home_docs').insert({ inventory_id: invId, name, folder, ...(unit ? { unit } : {}), path: d.path, mime: d.mime, size: d.size }).select('*').single(); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
  homeDocs.unshift(docRow(data)); emit(); return data.id
}
export async function unfileDoc(id) {
  if (MODE !== 'demo' && sb) { const { error } = await sb.from('home_docs').delete().eq('id', id); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')'); homeDocs = homeDocs.filter(x => x.id !== id) } else db.homeDocs = docs().filter(x => x.id !== id)
  persist(); emit()
}
export async function removeDoc(id) {
  const d = docs().find(x => x.id === id); if (!d) return
  if (MODE !== 'demo' && sb) {
    const { error } = await sb.from('home_docs').delete().eq('id', id); if (error) throw new Error(t('team.e_error') + ' (' + error.message + ')')
    await sb.storage.from('home-docs').remove([d.path]).catch(() => {})
    homeDocs = homeDocs.filter(x => x.id !== id)
  } else db.homeDocs = docs().filter(x => x.id !== id)
  emit()
}
// First time setup for a home: suggest rent and mortgage from what Inventory already knows.
export function suggestedObligations(v) {
  const s = []
  if (v.rent) s.push({ invId: v.id, kind: 'rent', dir: 'in', party: v.tenant || '', amount: v.rent, freq: 'monthly', dueDay: 1, grace: 5 })
  if (v.mortgage?.payment) s.push({ invId: v.id, kind: 'mortgage', dir: 'out', party: v.mortgage.lender || '', amount: v.mortgage.payment, freq: 'monthly', dueDay: v.mortgage.dueDay || 1, grace: 15, account: v.mortgage.last4 ? '••' + v.mortgage.last4 : '' })
  return s
}

// ---------- contacts (people who are not owners: buyers, sellers, renters...) ----------
let ppl = [], pplLoaded = false
const personRow = r => ({ id: r.id, first: r.first_name || '', last: r.last_name || '', name: r.name || [r.first_name, r.last_name].filter(Boolean).join(' '), phone: r.phone || '', email: r.email || '', business: r.business || '', kind: r.kind || 'other', stage: r.stage || '', value: r.value == null ? null : +r.value, tags: r.tags || [], source: r.source || '', notes: r.notes || '', dnd: !!r.dnd, extRef: r.ext_ref || '', lastActivity: r.last_activity || null, createdAt: r.created_at || null })
const personDb = p => ({ first_name: p.first || null, last_name: p.last || null, name: p.name || [p.first, p.last].filter(Boolean).join(' ') || null, phone: p.phone || null, email: p.email ? String(p.email).toLowerCase() : null, business: p.business || null, kind: p.kind || 'other', stage: p.stage || null, value: p.value === '' || p.value == null ? null : +p.value, tags: p.tags || [], source: p.source || null, notes: p.notes || null, dnd: !!p.dnd, ext_ref: p.extRef || null, last_activity: p.lastActivity || null, updated_at: new Date().toISOString() })
function demoPeople() {
  if (!db.people) {
    const mk = (first, last, phone, kind, stage, value, tags = []) => ({ id: uid('per'), first, last, name: `${first} ${last}`, phone, email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`, business: '', kind, stage, value, tags, source: 'Demo', notes: '', dnd: false, extRef: '', lastActivity: new Date(Date.now() - Math.random() * 20 * 864e5).toISOString(), createdAt: new Date().toISOString() })
    db.people = [
      mk('Demo', 'Buyer One', '+19155550111', 'buyer', 'New Buyer Lead', 0, ['facebook']), mk('Demo', 'Buyer Two', '+19155550112', 'buyer', 'Actively Looking', 25000, ['owner financing']),
      mk('Demo', 'Buyer Three', '+19155550113', 'buyer', 'Under Contract', 30000), mk('Demo', 'Seller One', '+19155550121', 'seller', 'New Seller Lead', 0),
      mk('Demo', 'Seller Two', '+19155550122', 'seller', 'Offer Sent', 0), mk('Demo', 'Renter One', '+19155550131', 'renter', 'New Renter Lead', 0),
      mk('Demo', 'Renter Two', '+19155550132', 'renter', 'Showing Scheduled', 0), mk('Demo', 'Agent One', '+19155550141', 'agent', '', 0, ['realtor']),
    ]
  }
  return db.people
}
export const people = () => (MODE === 'demo' ? demoPeople() : ppl)
export async function loadPeople(force = false) {
  if (MODE === 'demo' || !sb || (pplLoaded && !force)) return
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('people').select('*').order('last_activity', { ascending: false, nullsFirst: false }).range(from, from + 999)
    if (error) { const e = new Error(/relation|schema cache/i.test(error.message) ? t('ppl.e_sql') : error.message); e.code = 'sql'; throw e }
    out.push(...(data || []).map(personRow))
    if (!data || data.length < 1000) break
  }
  ppl = out; pplLoaded = true; emit()
}
const last10 = s => String(s || '').replace(/\D/g, '').slice(-10)
// Dashboard: how many contacts of each kind and the latest ones, without downloading the whole list (26k).
let pplSum = null, pplSumAt = 0
export function peopleSummary() {
  const count = l => ({ all: l.length, ...Object.fromEntries(['buyer', 'seller', 'renter', 'investor'].map(k => [k, l.filter(p => p.kind === k).length])) })
  const byDate = l => [...l].sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || '')))
  if (MODE === 'demo' || pplLoaded) { const l = byDate(people()); return { n: count(l), latest: Object.fromEntries(['all', 'buyer', 'seller', 'renter', 'investor'].map(k => [k, (k === 'all' ? l : l.filter(p => p.kind === k)).slice(0, 15)])) } }
  return pplSum
}
export async function loadPeopleSummary() {
  if (MODE === 'demo' || !sb || pplLoaded || Date.now() - pplSumAt < 120e3) return
  pplSumAt = Date.now()
  const ks = ['all', 'buyer', 'seller', 'renter', 'investor'], by = (q, k) => (k === 'all' ? q : q.eq('kind', k))
  const [c, l] = await Promise.all([
    Promise.all(ks.map(k => by(sb.from('people').select('id', { count: 'exact', head: true }), k))),
    Promise.all(ks.map(k => by(sb.from('people').select('*'), k).order('last_activity', { ascending: false, nullsFirst: false }).limit(15))),
  ])
  if (c.some(x => x.error) || l.some(x => x.error)) return
  pplSum = { n: Object.fromEntries(ks.map((k, i) => [k, c[i].count || 0])), latest: Object.fromEntries(ks.map((k, i) => [k, (l[i].data || []).map(personRow)])) }
  emit()
}
export function personByPeer(peer) {
  if (!peer) return null
  const k = String(peer).includes('@') ? String(peer).toLowerCase() : last10(peer)
  return people().find(p => (k.includes('@') ? p.email === k : k.length === 10 && last10(p.phone) === k)) || null
}
// Find contacts by name, phone or email without downloading the whole list.
export async function searchPeople(q, max = 12) {
  const s = String(q || '').trim(), d = s.replace(/\D/g, '')
  if (MODE === 'demo' || !sb || pplLoaded) { const w = s.toLowerCase().split(/\s+/).filter(Boolean); return people().filter(p => (d.length >= 7 && String(p.phone).replace(/\D/g, '').includes(d.slice(-10))) || (w.length && w.every(x => `${p.name} ${p.email} ${p.business}`.toLowerCase().includes(x)))).slice(0, max) }
  const safe = s.replace(/[^\p{L}\p{N}@._ -]/gu, ' ').trim(); if (safe.length < 2) return []
  let r = sb.from('people').select('*').limit(max)
  r = d.length >= 7 && !/[a-z]/i.test(s) ? r.ilike('phone', `%${d.slice(-10)}%`) : s.includes('@') ? r.ilike('email', `%${safe}%`) : safe.split(/\s+/).reduce((x, w) => x.ilike('name', `%${w}%`), r)
  const { data } = await r; return (data || []).map(personRow)
}
export async function savePerson(p) {
  if (MODE === 'demo' || !sb) { const l = demoPeople(); const ex = l.find(x => x.id === p.id); if (ex) Object.assign(ex, p); else l.unshift({ ...p, id: uid('per'), createdAt: new Date().toISOString() }); persist(); emit(); return ex ? ex.id : l[0].id }
  const row = personDb(p)
  const q = isUuid(p.id) ? sb.from('people').update(row).eq('id', p.id).select('*').single() : sb.from('people').insert(row).select('*').single()
  const { data, error } = await q
  if (error) throw new Error(/relation|schema cache|column/i.test(error.message) ? t('ppl.e_sql') + ' (' + error.message + ')' : error.message)
  const v = personRow(data), i = ppl.findIndex(x => x.id === v.id); if (i >= 0) ppl[i] = v; else ppl.unshift(v); emit(); return v.id
}
export async function deletePerson(id) {
  if (MODE === 'demo' || !sb) { db.people = demoPeople().filter(x => x.id !== id); persist(); emit(); return }
  await sb.from('people').delete().eq('id', id); ppl = ppl.filter(x => x.id !== id); emit()
}
// Bulk import in batches (HighLevel has ~26k contacts). Upserts by HighLevel id.
export async function importPeople(list, onStep = () => {}) {
  if (MODE === 'demo' || !sb) {
    const l = demoPeople(), max = 3000
    for (const p of list.slice(0, max)) { const ex = p.extRef && l.find(x => x.extRef === p.extRef); if (ex) Object.assign(ex, p); else l.push({ ...p, id: uid('per') }) }
    persist(); emit(); onStep(Math.min(list.length, max), list.length); return { saved: Math.min(list.length, max), capped: list.length > max }
  }
  let saved = 0
  for (let i = 0; i < list.length; i += 500) {
    const rows = list.slice(i, i + 500).map(personDb)
    const { error } = await sb.from('people').upsert(rows, { onConflict: 'org_id,ext_ref' })
    if (error) throw new Error(/relation|schema cache|column/i.test(error.message) ? t('ppl.e_sql') + ' (' + error.message + ')' : error.message)
    saved += rows.length; onStep(saved, list.length)
  }
  await loadPeople(true)
  return { saved, capped: false }
}

// ---------- calendar (showings, calls, closings) ----------
let appts = [], apptsLoaded = false
const apptRow = r => ({ id: r.id, title: r.title, kind: r.kind, start: r.starts_at, end: r.ends_at, location: r.location || '', personId: r.person_id, invId: r.inventory_id, parcelId: r.parcel_id, withName: r.with_name || '', withPhone: r.with_phone || '', assigned: r.assigned_name || '', status: r.status, remind: r.remind !== false, remindMin: r.remind_minutes ?? 60, remindedAt: r.reminded_at, notes: r.notes || '' })
const apptDb = a => ({ title: a.title, kind: a.kind || 'showing', starts_at: a.start, ends_at: a.end || null, location: a.location || null, person_id: isUuid(a.personId) ? a.personId : null, inventory_id: isUuid(a.invId) ? a.invId : null, parcel_id: isUuid(a.parcelId) ? a.parcelId : null, with_name: a.withName || null, with_phone: a.withPhone || null, assigned_name: a.assigned || null, status: a.status || 'scheduled', remind: !!a.remind, remind_minutes: +a.remindMin || 60, notes: a.notes || null })
function demoAppts() {
  if (!db.appts) {
    const at = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.toISOString() }
    const end = (s, min) => new Date(new Date(s).getTime() + min * 60e3).toISOString()
    const p = demoPeople()
    const mk = (d, h, m, kind, title, per, loc, status = 'scheduled', who = 'Robert') => { const s = at(d, h, m); return { id: uid('ap'), title, kind, start: s, end: end(s, kind === 'call' ? 15 : 45), location: loc, personId: per?.id || null, invId: null, parcelId: null, withName: per?.name || '', withPhone: per?.phone || '', assigned: who, status, remind: true, remindMin: 60, remindedAt: null, notes: '' } }
    db.appts = [
      mk(0, 16, 0, 'showing', 'Showing 760 Villa Seca', p[1], '760 Villa Seca Dr, Horizon City'), mk(1, 10, 30, 'call', 'Qualify buyer', p[0], 'Phone', 'scheduled', 'Dante'),
      mk(1, 15, 0, 'showing', 'Showing 3515 Dyer', p[2], '3515 Dyer St', 'confirmed'), mk(2, 11, 0, 'inspection', 'Inspection 9848 Bomarc', null, '9848 Bomarc St', 'scheduled', 'Hugo'),
      mk(3, 17, 0, 'showing', 'Rental showing 7211 Alameda #10', p[6], '7211 Alameda Ave #10'), mk(-1, 13, 0, 'closing', 'Closing 3572 Greenveil', null, 'Title company', 'done', 'Angeline'),
    ]
  }
  return db.appts
}
export const appointments = () => (MODE === 'demo' ? demoAppts() : appts)
export async function loadAppointments(force = false) {
  if (MODE === 'demo' || !sb || (apptsLoaded && !force)) return
  const { data, error } = await sb.from('appointments').select('*').gte('starts_at', new Date(Date.now() - 90 * 864e5).toISOString()).order('starts_at').limit(2000)
  if (error) { const e = new Error(/relation|schema cache/i.test(error.message) ? t('cal.e_sql') : error.message); throw e }
  appts = (data || []).map(apptRow); apptsLoaded = true; emit()
}
export async function saveAppointment(a) {
  if (MODE === 'demo' || !sb) { const l = demoAppts(); const ex = l.find(x => x.id === a.id); if (ex) Object.assign(ex, a, { remindedAt: ex.start !== a.start ? null : ex.remindedAt }); else l.push({ ...a, id: uid('ap'), remindedAt: null }); persist(); emit(); return }
  const row = apptDb(a)
  const old = appts.find(x => x.id === a.id)
  if (old && old.start !== a.start) row.reminded_at = null // moved: remind again
  const q = isUuid(a.id) ? sb.from('appointments').update(row).eq('id', a.id).select('*').single() : sb.from('appointments').insert(row).select('*').single()
  const { data, error } = await q
  if (error) throw new Error(/relation|schema cache|column/i.test(error.message) ? t('cal.e_sql') + ' (' + error.message + ')' : error.message)
  const v = apptRow(data), i = appts.findIndex(x => x.id === v.id); if (i >= 0) appts[i] = v; else appts.push(v); emit()
  // Jarvis texts the team about a new or moved appointment (does not block saving).
  const ev = !old ? 'new' : old.start !== v.start ? 'moved' : null
  if (ev && !['cancelled', 'done', 'no_show'].includes(v.status)) fetch('/api/appt-notify', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ id: v.id, event: ev }) }).catch(() => {})
}
export async function deleteAppointment(id) {
  if (MODE === 'demo' || !sb) { db.appts = demoAppts().filter(x => x.id !== id); persist(); emit(); return }
  await sb.from('appointments').delete().eq('id', id); appts = appts.filter(x => x.id !== id); emit()
}
