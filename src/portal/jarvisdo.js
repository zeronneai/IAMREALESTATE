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
  else if (u.do === 'status') await S.updateParcel(u.id, { status: u.prev })
  else if (u.do === 'task') await S.removeTask(u.id, u.task)
}
// Demo only: a couple of phrases, so the preview can show how it works.
export function demoActions(q) {
  const m = norm(q); if (!/inventari|inventory/.test(m)) return []
  const p = S.parcels().find(x => { const w = norm(x.address).split(' '); return m.includes(w[0]) && m.includes(w[1] || '') }); return p ? [{ do: 'inventory', address: p.address, on: true }] : []
}
