// What Jarvis can do when the team asks: the server proposes an action, this file finds the property and does it.
// Only things that can be undone run right away. Appointments text the team, so those open the form to confirm.
// Jarvis never sends messages, charges, pays or deletes.
import { getLang, t } from './i18n.js'
import * as S from './store.js'

const tr = (en, es) => (getLang() === 'es' ? es : en)
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const SKIP = new Set('st street dr drive ave avenue rd road ln lane pl place ct court blvd boulevard way cir circle el paso tx texas la las los de del casa house home property propiedad the on in at en socorro horizon city'.split(' '))
export function findProps(q) {
  const w = norm(q).split(' ').filter(x => x && !SKIP.has(x) && !/^79\d{3}$/.test(x)); if (!w.length) return []
  const all = S.parcels().filter(p => p.status !== 'dead'), by = f => all.filter(p => { const h = norm(f(p)).split(' '); return w.every(x => h.some(y => (/^\d+$/.test(x) ? y === x : y.startsWith(x)))) })
  const a = by(p => p.address)
  return a.length ? a : by(p => (p.owners || []).map(o => o.name).join(' '))
}
const homeOf = q => { const w = norm(q).split(' ').filter(x => x && !SKIP.has(x) && !/^79\d{3}$/.test(x)); return w.length ? S.inventory().find(v => { const h = norm(v.address).split(' '); return w.every(x => h.includes(x)) }) : null }
const STATUS = ['new', 'contacted', 'appointment', 'offer', 'under_contract', 'dead']
export const SCREENS = ['properties', 'deals', 'contacts', 'inbox', 'calls', 'calendar', 'cartera', 'inventory', 'sequences', 'settings', 'market', 'county', 'mortgages']

// Payments: finds what is still open that month. The team checks the list and confirms; nothing is saved before that.
const money = n => '$' + (+n || 0).toLocaleString('en-US', { minimumFractionDigits: +n % 1 ? 2 : 0, maximumFractionDigits: 2 })
const leftOf = i => Math.max(0, Math.round((i.amount - (i.pay?.paid || 0)) * 100) / 100)
function pays(a) {
  const month = (/^\d{4}-\d\d/.test(a.month || '') ? a.month.slice(0, 7) : S.monthStart().slice(0, 7)) + '-01', amount = +a.amount > 0 ? +a.amount : null
  const w = norm(a.address).split(' ').filter(x => x && !SKIP.has(x)), kind = i => a.what === 'rent' ? i.ob.dir === 'in' : a.what === 'mortgage' ? i.ob.kind === 'mortgage' : a.what === 'bill' ? i.ob.dir === 'out' && i.ob.kind !== 'mortgage' : true
  const open = S.periodItems(month).filter(i => kind(i) && !['paid', 'waived'].includes(i.status) && leftOf(i) > 0 && i.ob.situation !== 'vacant' && !S.isWebPayment(i.ob))
  // Without a name: only what is already due. With a name: also what is coming later this month.
  const l = open.filter(i => { if (!w.length) return i.status !== 'upcoming'; const h = norm([i.inv?.address, i.ob.party, i.ob.unit, i.ob.label].join(' ')).split(' '); return w.every(x => h.some(y => (/^\d+$/.test(x) ? y === x : y.startsWith(x)))) })
  const name = new Date(month + 'T12:00:00').toLocaleDateString(getLang() === 'es' ? 'es-MX' : 'en-US', { month: 'long', year: 'numeric' })
  if (!l.length) return { text: tr(`I found nothing open for ${a.address || 'that'} in ${name}.`, `No encontré nada pendiente de ${a.address || 'eso'} en ${name}.`) }
  return { text: name, month, amount, on: /^\d{4}-\d\d-\d\d$/.test(a.on || '') ? a.on : '', pays: l.map(i => ({ ob: i.ob.id, name: i.inv?.address || i.ob.party || i.ob.label || '', sub: [t('pf.k_' + i.ob.kind) !== 'pf.k_' + i.ob.kind ? t('pf.k_' + i.ob.kind) : i.ob.kind, i.ob.unit, i.inv ? i.ob.party : ''].filter(Boolean).join(' · '), left: leftOf(i), dir: i.ob.dir })), many: !!amount && l.length > 1 }
}
export async function savePays(d, ids, on) {
  const now = S.periodItems(d.month), rows = ids.map(id => now.find(i => i.ob.id === id)).filter(i => i && !['paid', 'waived'].includes(i.status) && leftOf(i) > 0).map(it => ({ it, now: d.amount && ids.length === 1 ? d.amount : leftOf(it) }))
  if (!rows.length) return { text: tr('Those were already marked.', 'Esos ya estaban marcados.') }
  const back = await S.recordPayments(rows, { on }), total = rows.reduce((a, r) => a + r.now, 0)
  return { ok: 1, text: `${rows.length === 1 ? (rows[0].it.inv?.address || rows[0].it.ob.party || '') + ': ' : tr(`${rows.length} payments marked: `, `${rows.length} pagos marcados: `)}${money(total)} (${d.text})`, undo: { do: 'pays', back } }
}
export { money }

// Runs one action on one property. Returns the line the chat shows: { ok, text, undo?, go? }
async function onProp(a, p) {
  if (a.do === 'inventory' && a.on !== false) {
    if (S.inventoryFor(p.id)) return { ok: 1, text: tr(`${p.address} was already in your Inventory.`, `${p.address} ya estaba en su Inventario.`) }
    const v = await S.moveToInventory(p.id, {}); if (!v) throw new Error(t('team.e_error'))
    return { ok: 1, text: tr(`${p.address} is now in your Inventory.`, `${p.address} ya está en su Inventario.`), undo: { do: 'inventory', id: v.id } }
  }
  if (a.do === 'inventory') { const v = S.inventoryFor(p.id); return v ? { text: tr(`Taking ${p.address} out of Inventory also removes its charges. Do it from its window with the slide.`, `Sacar ${p.address} del Inventario también quita sus cargos. Hazlo en su ventana con el slide.`), sheet: p.id } : { ok: 1, text: tr(`${p.address} is not in your Inventory.`, `${p.address} no está en su Inventario.`) } }
  if (a.do === 'status') {
    if (!STATUS.includes(a.status)) return { text: tr('I did not understand the stage.', 'No entendí la etapa.') }
    const prev = p.status || 'new'; if (prev === a.status) return { ok: 1, text: tr(`${p.address} was already: `, `${p.address} ya estaba en: `) + t('st.' + a.status) }
    await S.updateParcel(p.id, { status: a.status })
    return { ok: 1, text: `${p.address}: ${t('st.' + prev)} → ${t('st.' + a.status)}`, undo: { do: 'status', id: p.id, prev } }
  }
  if (a.do === 'task') {
    const due = /^\d{4}-\d\d-\d\d$/.test(a.due || '') ? a.due : null, title = String(a.title || '').trim().slice(0, 200); if (!title) return { text: tr('The task has no text.', 'La tarea no tiene texto.') }
    await S.addTask(p.id, title, due); const k = S.parcel(p.id).tasks.at(-1)
    return { ok: 1, text: tr('Task saved for ', 'Tarea guardada para ') + `${p.address}: ${title}${due ? ` (${due})` : ''}`, undo: { do: 'task', id: p.id, task: k.id } }
  }
  return { ok: 1, text: p.address, sheet: p.id }
}
export async function run(a, id) {
  try {
    if (a.do === 'pay') return pays(a)
    if (a.do === 'appointment') return { text: tr('Check the appointment and save it: ', 'Revisa la cita y guárdala: ') + (a.title || ''), appt: { title: a.title || '', kind: ['showing', 'call', 'meeting', 'inspection', 'closing', 'other'].includes(a.kind) ? a.kind : 'meeting', start: a.start || '', location: a.address || '', withName: a.who || '', withPhone: a.phone || '' } }
    if (a.do === 'open' && SCREENS.includes(a.screen)) return { ok: 1, text: tr('Here it is:', 'Aquí está:'), go: a.screen }
    const l = id ? [S.parcel(id)].filter(Boolean) : findProps(a.address)
    if (l.length === 1) return await onProp(a, l[0])
    if (l.length > 1) return { text: tr('Which one?', '¿Cuál de estas?'), pick: l.slice(0, 6).map(p => ({ id: p.id, name: p.address })), act: a }
    const v = homeOf(a.address)
    if (v) return a.do === 'inventory' ? { ok: 1, text: tr(`${v.address} is already in your Inventory.`, `${v.address} ya está en su Inventario.`), home: v.id } : { ok: 1, text: v.address, home: v.id }
    return { text: tr('I could not find that property: ', 'No encontré esa propiedad: ') + (a.address || '') }
  } catch (e) { return { text: tr('It was not saved: ', 'No se guardó: ') + e.message } }
}
export async function undo(u) {
  if (u.do === 'inventory') await S.deleteInventory(u.id)
  else if (u.do === 'pays') await S.undoPayments(u.back)
  else if (u.do === 'status') await S.updateParcel(u.id, { status: u.prev })
  else if (u.do === 'task') await S.removeTask(u.id, u.task)
}
// Demo only: a couple of phrases, so the preview can show how it works.
export function demoActions(q) {
  const m = norm(q); if (/marca|mark/.test(m) && /pag|paid|rent|hipotec|mortg/.test(m)) return [{ do: 'pay', what: /hipotec|mortg/.test(m) ? 'mortgage' : /rent/.test(m) ? 'rent' : 'any' }]
  if (!/inventari|inventory/.test(m)) return []
  const p = S.parcels().find(x => { const w = norm(x.address).split(' '); return m.includes(w[0]) && m.includes(w[1] || '') }); return p ? [{ do: 'inventory', address: p.address, on: true }] : []
}
