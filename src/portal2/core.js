// Shared pieces of the preview portals: rows (properties, people, tenants), quick windows with the actions, to do list.
// Same data and same screens as the portal; nothing is copied.
import { inventorySwitch } from '../portal/views/leads.js'
import * as S from '../portal/store.js'
import { t, getLang } from '../portal/i18n.js'
import { esc, date, modal, toast, icon, photoUrl } from '../portal/ui.js'
import * as DNC from '../portal/dnc.js'
import { bridgeCall } from '../portal/calls.js'
import { openDrawer } from '../portal/drawer.js'
import { startConversation, startPeerConversation } from '../portal/views/inbox.js'
import { personModal } from '../portal/views/contacts.js'
import { apptModal } from '../portal/views/calendar.js'
import { payModal, obTitle } from '../portal/views/portfolio.js'
import { showCall } from '../portal/views/voice.js'

export const tr = (en, es) => (getLang() === 'es' ? es : en)
export const usd = n => (n == null || n === '' ? '' : (n < 0 ? '-$' : '$') + Math.abs(Math.round(+n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: +n % 1 ? 2 : 0, maximumFractionDigits: 2 }))
export const go = h => { location.hash = h }
export const isFinance = () => S.role() === 'finance'
const day = (d = new Date()) => S.monthStart(d).slice(0, 8) + String(d.getDate()).padStart(2, '0')
const fmt = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(v || '') }
const loc = () => (getLang() === 'es' ? 'es-MX' : 'en-US')
export const hm = iso => new Date(iso).toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' })
const find = (...x) => x.filter(Boolean).join(' ').toLowerCase()
const digits = p => String(p || '').replace(/\D/g, '')
export const matches = (row, q) => q.trim().toLowerCase().split(/\s+/).filter(Boolean).every(w => row.find.includes(w))

// ---------- rows: { id, title, sub, right, tone, find, phone, open() }
const phonesOf = p => (p.contacts || []).filter(c => c.kind === 'phone').map(c => ({ v: c.value, blocked: c.dnc || c.litigator || DNC.isDnc(c.value) }))
export function propRow(p) {
  const d = p._d || {}, ph = phonesOf(p).find(x => !x.blocked)
  return { id: p.id, title: p.address, sub: [p.owners?.[0]?.name, p.zip].filter(Boolean).join(' · '), right: d.daysToSale >= 0 && d.daysToSale != null ? `${d.daysToSale} ${tr('days', 'días')}` : t('st.' + (p.status || 'new')), tone: d.daysToSale >= 0 && d.daysToSale <= 14 ? 'bad' : '',
    find: find(p.address, p.zip, ...(p.owners || []).map(o => o.name), p.foreclosure?.mortgagee, ...(p.contacts || []).map(c => digits(c.value))), phone: ph?.v || '', call: () => callProp(p, ph.v), text: () => startConversation(p.id, ph.v), open: () => propSheet(p.id) }
}
export const personRow = p => ({ id: p.id, title: p.name || fmt(p.phone) || p.email, sub: [p.stage, fmt(p.phone)].filter(Boolean).join(' · '), right: p.value ? usd(p.value) : '', find: find(p.name, p.email, p.stage, p.business, digits(p.phone), fmt(p.phone)), phone: p.dnd ? '' : p.phone, call: () => bridgeCall({ to: p.phone, name: p.name }), text: () => startPeerConversation(p.phone), open: () => personSheet(p) })
export function tenantRow(o) {
  const v = S.inventory().find(x => x.id === o.invId), owe = owed(o)
  return { id: o.id, title: o.party, sub: [v?.address, o.unit && `${t('pf.unit')} ${S.unitKey(o.unit)}`].filter(Boolean).join(' · '), right: owe > 0 ? `${tr('owes', 'debe')} ${usd(owe)}` : usd(o.amount), tone: owe > 0 ? 'bad' : '', owe, find: find(o.party, v?.address, o.unit, S.unitKey(o.unit), digits(o.partyPhone)), phone: o.partyPhone || '', call: () => bridgeCall({ to: o.partyPhone, name: o.party, address: v?.address || '' }), text: () => startPeerConversation(o.partyPhone), open: () => tenantSheet(o.id) }
}
const homeRow = v => ({ id: v.id, title: v.address, sub: tr('Our home', 'Nuestra casa') + (S.homeFacts(v).tenant ? ' · ' + S.homeFacts(v).tenant : ''), right: t('is.' + v.status), find: find(v.address, v.zip, v.tenant), open: () => go('#/home?id=' + v.id) })
// What a tenant owes from last month and this month (what the board shows as late).
let owedMap = null
export const forget = () => { owedMap = null }
function owed(o) {
  if (!owedMap) { owedMap = new Map(); for (const i of recent()) if (i.ob.dir === 'in' && isLate(i)) owedMap.set(i.ob.id, (owedMap.get(i.ob.id) || 0) + left(i)) }
  return owedMap.get(o.id) || 0
}
const recent = () => { const n = new Date(); return [...S.periodItems(S.monthStart(new Date(n.getFullYear(), n.getMonth() - 1, 1))), ...S.periodItems(S.monthStart())].filter(i => i.ob.situation !== 'vacant' && !S.isWebPayment(i.ob)) }
const left = i => Math.max(0, i.amount - (i.pay?.paid || 0))
const isLate = i => (i.status === 'late' || (i.pay?.status === 'partial' && i.due < day())) && left(i) > 0

const WORK = ['contacted', 'appointment', 'offer', 'under_contract'], OUT = /^(closed|dead lead|cold lead|not ready yet)$/i
export const LISTS = {
  fc: { name: () => tr('Foreclosure list', 'Lista de remates'), rows: () => S.parcels().filter(p => p.foreclosure && p._d?.daysToSale >= 0 && p.status !== 'dead').sort((a, b) => a._d.daysToSale - b._d.daysToSale || b._score - a._score).map(propRow) },
  work: { name: () => tr('Foreclosure', 'Remates'), rows: () => S.parcels().filter(p => WORK.includes(p.status)).sort((a, b) => WORK.indexOf(b.status) - WORK.indexOf(a.status)).map(p => ({ ...propRow(p), right: t('st.' + p.status), tone: '' })) },
  buyer: { name: () => tr('Buyers', 'Compradores'), rows: () => kind('buyer') },
  renter: { name: () => tr('Renters', 'Inquilinos'), rows: () => [...tenants(), ...kind('renter')] },
  seller: { name: () => tr('Sellers', 'Vendedores'), rows: () => kind('seller') },
}
const kind = k => S.people().filter(p => p.kind === k && !OUT.test(p.stage || '')).sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || ''))).map(personRow)
export const tenants = () => S.obligations().filter(o => o.dir === 'in' && o.freq !== 'once' && o.party && o.situation !== 'vacant' && S.tenancy(o) === 'current').map(tenantRow).sort((a, b) => b.owe - a.owe || a.title.localeCompare(b.title))
export const DEALS = ['work', 'buyer', 'renter', 'seller']
export const everyone = () => [...tenants(), ...S.inventory().filter(v => v.status !== 'sold').map(homeRow), ...(isFinance() ? [] : [...S.people().map(personRow), ...S.parcels().filter(p => p.status !== 'dead').map(propRow)])]

export const rowHtml = (r, i, quick = true) => `<div class="p2-row"><button class="p2-main" data-o="${i}"><span><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span>${r.right ? `<em class="${r.tone || ''}">${esc(r.right)}</em>` : ''}</button>${quick && r.phone ? `<button class="p2-ic" data-cl="${i}" title="${esc(tr('Call', 'Llamar'))}" aria-label="${esc(tr('Call', 'Llamar') + ' ' + r.title)}">${icon('phone')}</button><button class="p2-ic" data-tx="${i}" title="${esc(tr('Message', 'Mensaje'))}" aria-label="${esc(tr('Message', 'Mensaje') + ' ' + r.title)}">${icon('inbox')}</button>` : ''}</div>`
export function bindRows(el, rows, pick) {
  el.querySelectorAll('[data-o]').forEach(b => b.onclick = () => { const r = rows[+b.dataset.o]; pick ? pick(r) : r.open() })
  el.querySelectorAll('[data-cl]').forEach(b => b.onclick = () => rows[+b.dataset.cl].call())
  el.querySelectorAll('[data-tx]').forEach(b => b.onclick = () => rows[+b.dataset.tx].text())
}
// List with a search box on top.
export function searchList(el, all, { ph, max = 60, pick, quick = true, q = '' } = {}) {
  el.innerHTML = `<label class="p2-find">${icon('search')}<input type="search" value="${esc(q)}" placeholder="${esc(ph)}" aria-label="${esc(ph)}"></label><div class="p2-rows"></div>`
  const box = el.querySelector('.p2-rows'), inp = el.querySelector('input')
  const paint = () => { const l = all.filter(r => matches(r, inp.value)), s = l.slice(0, max); box.innerHTML = s.map((r, i) => rowHtml(r, i, quick)).join('') + (l.length > max ? `<p class="p2-note">${esc(tr(`${l.length - max} more. Keep typing to find them.`, `${l.length - max} más. Sigue escribiendo para encontrarlos.`))}</p>` : '') || `<p class="p2-note">${esc(tr('Nothing here.', 'Nada por aquí.'))}</p>`; bindRows(box, s, pick) }
  inp.oninput = paint; paint(); return inp
}
export function picker(title, rows, pick, ph = tr('Name, address or phone', 'Nombre, dirección o teléfono')) {
  modal(`<h3>${esc(title)}</h3><div data-pl></div>`, (box, close) => { searchList(box.querySelector('[data-pl]'), rows, { ph, max: 40, quick: false, pick: r => { close(); pick(r) } }).focus() })
}

// ---------- quick windows: the facts, and one button for each thing to do
function sheet({ title, sub, img, facts = [], extra = '', actions }) {
  modal(`${img ? `<img class="p2-img" src="${esc(img)}" alt="" onerror="this.remove()">` : ''}<h3>${esc(title)}</h3>${sub ? `<p class="muted" style="margin:0">${esc(sub)}</p>` : ''}
    <div class="p2-acts">${actions.map((a, i) => `<button class="${a.main ? 'main' : ''}" data-a="${i}" ${a.off ? 'disabled' : ''}>${icon(a.icon)}<span>${esc(a.name)}</span></button>`).join('')}</div>
    ${facts.length ? `<dl class="p2-facts">${facts.map(([k, v, c]) => `<div><dt>${esc(k)}</dt><dd class="${c || ''}">${esc(v || tr('Not on file', 'Sin dato'))}</dd></div>`).join('')}</dl>` : ''}${extra}`, (box, close) => {
    box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { close(); actions[+b.dataset.a].run() })
    box.querySelector('[data-inv]')?.addEventListener('change', e => { const cb = e.target, id = cb.dataset.inv, off = !cb.checked; if (off) close(); inventorySwitch(S.parcel(id), cb, () => { if (!off) close(); propSheet(id) }) })
    box.querySelectorAll('[data-pc]').forEach(b => b.onclick = () => { close(); extraCall(b.dataset.pc) })
    box.querySelectorAll('[data-pt]').forEach(b => b.onclick = () => { close(); extraText(b.dataset.pt) })
  })
}
let extraCall = () => {}, extraText = () => {}
const callProp = (p, v) => bridgeCall({ to: v, name: p.owners?.[0]?.name || '', address: p.address, parcelId: p.id })
export function propSheet(id) {
  const p = S.parcel(id); if (!p) return
  const d = p._d || {}, f = p.foreclosure, own = S.inventoryFor(p.id), m = own?.mortgage, phones = phonesOf(p), ok = phones.find(x => !x.blocked)
  const loan = (p.liens || []).filter(l => l.type === 'mortgage').sort((a, b) => String(b.recorded || '').localeCompare(String(a.recorded || '')))[0]
  const liens = (p.liens || []).filter(l => l.type !== 'mortgage')
  extraCall = v => callProp(p, v); extraText = v => startConversation(p.id, v)
  sheet({ title: p.address, sub: [p.city, p.zip].filter(Boolean).join(' '), img: p.photos?.[0] || (p.demo ? '' : photoUrl(p, 'street', 640, 260, true)),
    facts: [
      [tr('Owner', 'Dueño'), (p.owners || []).map(o => o.name).join(', ')],
      ...(f ? [[tr('Auction', 'Subasta'), `${date(f.saleDate)}${d.daysToSale >= 0 ? ` (${d.daysToSale} ${tr('days', 'días')})` : ` (${tr('passed', 'ya pasó')})`}`, d.daysToSale >= 0 && d.daysToSale <= 14 ? 'neg' : '']] : []),
      [tr('Lender', 'Banco'), f?.mortgagee || loan?.holder || m?.lender],
      [tr('Loan balance (est.)', 'Saldo del préstamo (est.)'), d.mortgageBal ? usd(d.mortgageBal) : ''],
      [tr('Monthly payment', 'Pago mensual'), m?.payment ? usd(m.payment) : ''],
      [tr('Interest rate', 'Tasa de interés'), m?.rate ? m.rate + '%' : ''],
      [tr('Value (est.)', 'Valor (est.)'), d.value ? usd(d.value) : ''],
      [tr('Equity (est.)', 'Equity (est.)'), d.value ? `${usd(Math.round(d.equity))} (${d.equityPct}%)` : ''],
      [tr('Taxes owed', 'Impuestos atrasados'), d.taxDue ? usd(d.taxDue) : usd(0)],
      [tr('Liens', 'Gravámenes'), liens.length ? liens.map(l => [l.holder || l.type, l.amount ? usd(l.amount) : ''].filter(Boolean).join(' ')).join(', ') : tr('None found', 'No se encontraron')],
    ],
    extra: (isFinance() ? '' : `<label class="invsw p2-inv ${own ? 'on' : ''}"><input type="checkbox" data-inv="${esc(p.id)}" ${own ? 'checked' : ''}><span class="knob"></span><span class="lbl">${esc(own ? tr('In our Inventory', 'En nuestro Inventario') : tr('Move to our Inventory', 'Pasar a nuestro Inventario'))}</span></label>`) + (phones.length ? `<div class="p2-ph">${phones.map(x => `<div><span>${esc(fmt(x.v))}</span>${x.blocked ? `<em class="bad">${esc(tr('Do not call', 'No llamar'))}</em>` : `<button class="btn sm ghost" data-pc="${esc(x.v)}">${esc(tr('Call', 'Llamar'))}</button><button class="btn sm ghost" data-pt="${esc(x.v)}">${esc(tr('Message', 'Mensaje'))}</button>`}</div>`).join('')}</div>` : ''),
    actions: [
      { icon: 'phone', name: tr('Call', 'Llamar'), main: 1, off: !ok, run: () => callProp(p, ok.v) },
      { icon: 'inbox', name: tr('Message', 'Mensaje'), off: !ok, run: () => startConversation(p.id, ok.v) },
      { icon: 'calendar', name: tr('Schedule', 'Agendar'), run: () => apptModal(null, () => {}, { withName: p.owners?.[0]?.name || '', withPhone: ok?.v || '', location: p.address }) },
      own ? { icon: 'inventory', name: tr('Our home', 'Nuestra casa'), run: () => go('#/home?id=' + own.id) } : null,
      { icon: 'properties', name: tr('Everything', 'Ver todo'), run: () => openDrawer(p.id) },
    ].filter(Boolean) })
}
export function personSheet(x) {
  const p = typeof x === 'object' ? x : S.people().find(y => y.id === x); if (!p) return
  sheet({ title: p.name || fmt(p.phone) || p.email, sub: t('ppl.k1_' + p.kind) + (p.dnd ? ' · ' + tr('Do not contact', 'No contactar') : ''),
    facts: [[tr('Stage', 'Etapa'), p.stage], [tr('Phone', 'Teléfono'), fmt(p.phone)], [tr('Email', 'Correo'), p.email], ...(p.value ? [[tr('Value', 'Valor'), usd(p.value)]] : []), ...(p.notes ? [[tr('Notes', 'Notas'), p.notes]] : [])],
    actions: [
      { icon: 'phone', name: tr('Call', 'Llamar'), main: 1, off: !p.phone || p.dnd, run: () => bridgeCall({ to: p.phone, name: p.name }) },
      { icon: 'inbox', name: tr('Message', 'Mensaje'), off: !p.phone || p.dnd, run: () => startPeerConversation(p.phone) },
      { icon: 'calendar', name: tr('Schedule', 'Agendar'), run: () => apptModal(null, () => {}, { personId: p.id, withName: p.name, withPhone: p.phone }) },
      { icon: 'users', name: tr('Edit', 'Editar'), run: () => personModal(p, () => {}) },
    ] })
}
export function tenantSheet(id) {
  const o = S.obligations().find(x => x.id === id); if (!o) return
  const v = S.inventory().find(x => x.id === o.invId), next = nextCharge(o), owe = owed(o), tel = !!o.partyPhone
  sheet({ title: o.party, sub: [v?.address, o.unit && `${t('pf.unit')} ${S.unitKey(o.unit)}`].filter(Boolean).join(' · '),
    facts: [[tr('Owes now', 'Debe ahora'), usd(owe), owe > 0 ? 'neg' : ''], [obTitle(o), usd(o.amount) + tr(' a month', ' al mes')], [tr('Next charge', 'Próximo cargo'), next ? `${date(next.due)} · ${usd(left(next))}` : ''], [tr('Phone', 'Teléfono'), fmt(o.partyPhone)]],
    actions: [
      { icon: 'mortgages', name: tr('Collect', 'Cobrar'), main: 1, off: !next, run: () => collect(o) },
      { icon: 'phone', name: tr('Call', 'Llamar'), off: !tel, run: () => bridgeCall({ to: o.partyPhone, name: o.party, address: v?.address || '' }) },
      { icon: 'inbox', name: tr('Message', 'Mensaje'), off: !tel, run: () => startPeerConversation(o.partyPhone) },
      v ? { icon: 'inventory', name: tr('Charges', 'Cargos'), run: () => go(`#/home?id=${v.id}${o.unit ? '&u=' + encodeURIComponent(S.unitKey(o.unit)) : ''}`) } : null,
    ].filter(Boolean) })
}
// The oldest month that still owes; if everything is paid, the next one.
function nextCharge(o) {
  const n = new Date()
  for (let k = -11; k <= 2; k++) { const i = S.periodItems(S.monthStart(new Date(n.getFullYear(), n.getMonth() + k, 1))).find(x => x.ob.id === o.id); if (i && left(i) > 0 && (!i.pay || i.pay.status === 'partial') && i.status !== 'waived') return i }
  return null
}
export function collect(o) { const i = nextCharge(o); i ? payModal(i, () => {}) : toast(tr('Nothing to collect.', 'No hay nada que cobrar.')) }

// ---------- to do, every day: built from what is waiting in the portal, plus what the person writes
const KEY = 'iam_preview_todo'
const mem = () => { let m; try { m = JSON.parse(localStorage.getItem(KEY)) } catch { /* empty */ } m = m || {}; if (m.day !== day()) m = { day: day(), done: [], own: (m.own || []).filter(x => !x.done) }; return m }
const keep = m => { try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* private mode */ } }
export function todo() {
  const m = mem(), out = [], add = (id, group, text, sub, btn, run, tone = '') => out.push({ id, group, text, sub, btn, run, tone, done: m.done.includes(id) })
  for (const x of m.own) out.push({ id: x.id, group: 'own', text: x.text, sub: '', own: true, done: !!x.done })
  if (!isFinance()) {
    for (const a of S.appointments().filter(a => a.status !== 'cancelled' && a.status !== 'done' && new Date(a.start).toDateString() === new Date().toDateString()).sort((a, b) => a.start.localeCompare(b.start))) add('ap' + a.id, 'today', `${hm(a.start)} ${a.title}`, [a.withName, a.location].filter(Boolean).join(' · '), tr('Open', 'Abrir'), () => apptModal(a, () => {}))
    for (const th of S.threads().filter(x => x.unread)) {
      const p = th.parcelId && S.parcel(th.parcelId), who = p ? p.owners?.[0]?.name || p.address : S.personByPeer(th.last.peer)?.name || fmt(th.last.peer)
      add('ms' + th.key + th.last.at, 'reply', who, String(th.last.body || '').slice(0, 90), tr('Reply', 'Responder'), () => (p ? startConversation(p.id, th.last.peer, th.last.channel === 'email' ? 'email' : 'sms') : startPeerConversation(th.last.peer, th.last.channel === 'email' ? 'email' : 'sms')))
    }
    for (const c of S.voiceCalls().filter(c => !c.reviewed && c.source === 'phone' && !c.data?.answered && Date.now() - new Date(c.at) < 7 * 864e5).sort((a, b) => b.at.localeCompare(a.at))) add('cl' + c.id, 'call', S.personByPeer(c.phone)?.name || c.data?.name || fmt(c.phone) || tr('Unknown', 'Desconocido'), c.summary ? String(c.summary).slice(0, 90) : tr('Missed call', 'Llamada perdida'), c.phone ? tr('Call back', 'Regresar') : tr('Open', 'Abrir'), () => (c.phone ? bridgeCall({ to: c.phone, name: S.personByPeer(c.phone)?.name || c.data?.name || '' }) : showCall(c.id)))
    for (const p of S.parcels().filter(p => WORK.includes(p.status) && p._d?.daysToSale >= 0 && p._d.daysToSale <= 14)) add('au' + p.id, 'auction', p.address, `${tr('Auction in', 'Subasta en')} ${p._d.daysToSale} ${tr('days', 'días')}`, tr('Prepare', 'Preparar'), () => propSheet(p.id), 'bad')
    for (const p of S.parcels()) for (const k of (p.tasks || []).filter(k => !k.done && k.due && k.due <= day())) out.push({ id: 'tk' + k.id, group: 'task', text: k.title, sub: p.address, btn: tr('Open', 'Abrir'), run: () => propSheet(p.id), task: [p.id, k.id] })
  }
  const late = new Map(); for (const i of recent().filter(isLate)) { const x = late.get(i.ob.id) || { i, sum: 0 }; x.sum += left(i); late.set(i.ob.id, x) }
  for (const { i, sum } of [...late.values()].sort((a, b) => b.sum - a.sum)) { const inb = i.ob.dir === 'in'; add((inb ? 'co' : 'py') + i.ob.id + i.period, inb ? 'collect' : 'pay', i.ob.party || obTitle(i.ob), [usd(sum), i.inv?.address].filter(Boolean).join(' · '), inb ? tr('Collect', 'Cobrar') : tr('Mark paid', 'Marcar pagado'), () => (inb ? collect(i.ob) : payModal(i, () => {})), 'bad') }
  return out
}
export const GROUPS = { own: () => tr('Your notes', 'Tus pendientes'), today: () => tr('Appointments today', 'Citas de hoy'), reply: () => tr('Reply', 'Responder'), call: () => tr('Call back', 'Regresar llamada'), auction: () => tr('Auctions coming up', 'Subastas que vienen'), task: () => tr('Tasks', 'Tareas'), collect: () => tr('Collect', 'Cobrar'), pay: () => tr('Pay', 'Pagar') }
export async function tick(x) {
  if (x.task) return S.toggleTask(...x.task)
  const m = mem()
  if (x.own) { const o = m.own.find(k => k.id === x.id); if (o) o.done = !o.done } else m.done = m.done.includes(x.id) ? m.done.filter(k => k !== x.id) : [...m.done, x.id]
  keep(m)
}
export function addOwn(text) { const m = mem(); m.own.unshift({ id: 'o' + Date.now(), text: text.slice(0, 200) }); keep(m) }
const openG = new Set()
export function paintTodo(el, redo, n = 3) {
  const all = todo(), left = all.filter(x => !x.done), flat = []
  const li = x => { const i = flat.push(x) - 1; return `<li class="${x.done ? 'done' : ''}"><input type="checkbox" data-tk="${i}" ${x.done ? 'checked' : ''} aria-label="${esc(tr('Done', 'Listo') + ': ' + x.text)}"><div><b>${esc(x.text)}</b>${x.sub ? `<small class="${x.tone}">${esc(x.sub)}</small>` : ''}</div>${x.btn && !x.done ? `<button class="btn sm ghost" data-rn="${i}">${esc(x.btn)}</button>` : ''}</li>` }
  el.innerHTML = Object.keys(GROUPS).map(g => { const l = left.filter(x => x.group === g), o = openG.has(g); if (!l.length) return ''; return `<section><h4>${esc(GROUPS[g]())} <span>${l.length}</span></h4><ul>${(o ? l : l.slice(0, n)).map(li).join('')}</ul>${l.length > n ? `<button class="p2-more" data-g="${g}">${esc(o ? tr('Show less', 'Ver menos') : tr(`Show all ${l.length}`, `Ver los ${l.length}`))}</button>` : ''}</section>` }).join('') || `<p class="p2-note">${esc(tr('All done for today.', 'Todo listo por hoy.'))}</p>`
  el.querySelectorAll('[data-tk]').forEach(c => c.onchange = async () => { await tick(flat[+c.dataset.tk]); redo() })
  el.querySelectorAll('[data-rn]').forEach(b => b.onclick = () => flat[+b.dataset.rn].run())
  el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const g = b.dataset.g; openG.has(g) ? openG.delete(g) : openG.add(g); redo() })
  return left.length
}
export const missed = () => S.voiceCalls().filter(c => !c.reviewed && ['phone', 'web'].includes(c.source)).length
export const upcoming = n => S.appointments().filter(a => a.status !== 'cancelled' && new Date(a.start) > Date.now() - 36e5).sort((a, b) => a.start.localeCompare(b.start)).slice(0, n)
export const whenOf = a => { const d = new Date(a.start); return (d.toDateString() === new Date().toDateString() ? tr('Today', 'Hoy') : d.toLocaleDateString(loc(), { weekday: 'short', month: 'short', day: 'numeric' })) + ' ' + hm(a.start) }
// Messages and calls as simple rows (newest first, what needs an answer on top).
const ago = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? hm(iso) : d.toLocaleDateString(loc(), { month: 'short', day: 'numeric' }) }
export const msgRows = () => S.threads().filter(x => x.last.kind !== 'call').sort((a, b) => (b.unread > 0) - (a.unread > 0)).map(th => {
  const p = th.parcelId && S.parcel(th.parcelId), who = p ? p.owners?.[0]?.name || p.address : S.personByPeer(th.last.peer)?.name || fmt(th.last.peer), ch = th.last.channel === 'email' ? 'email' : 'sms'
  return { title: who, sub: String(th.last.body || '').slice(0, 80), right: th.unread ? tr('New', 'Nuevo') : ago(th.last.at), tone: th.unread ? 'bad' : '', find: find(who, p?.address, th.last.body, digits(th.last.peer)), phone: '', open: () => (p ? startConversation(p.id, th.last.peer, ch) : startPeerConversation(th.last.peer, ch)) }
})
export const callRows = () => S.voiceCalls().filter(c => ['phone', 'web', 'outbound'].includes(c.source) && c.at).sort((a, b) => (!b.reviewed && b.source !== 'outbound') - (!a.reviewed && a.source !== 'outbound') || b.at.localeCompare(a.at)).map(c => {
  const who = S.personByPeer(c.phone)?.name || c.data?.name || fmt(c.phone) || tr('Unknown', 'Desconocido'), open = !c.reviewed && c.source !== 'outbound'
  return { title: who, sub: String(c.summary || (c.data?.answered ? tr('Answered', 'Contestada') : c.source === 'outbound' ? tr('We called', 'Llamamos') : tr('Missed call', 'Llamada perdida'))).slice(0, 80), right: open ? tr('To review', 'Por revisar') : ago(c.at), tone: open ? 'bad' : '', find: find(who, c.summary, digits(c.phone)), phone: c.phone || '', call: () => bridgeCall({ to: c.phone, name: who }), text: () => startPeerConversation(c.phone), open: () => showCall(c.id) }
})
// This month in six numbers.
export function numbers() {
  const it = S.periodItems(S.monthStart()).filter(i => i.ob.dir === 'in' && i.ob.situation !== 'vacant'), sum = (l, f) => l.reduce((a, x) => a + (f(x) || 0), 0)
  const ten = tenants(), homes = S.inventory().filter(v => v.status !== 'sold')
  return [[tr('Collected this month', 'Cobrado este mes'), usd(sum(it, i => i.pay?.paid)), '#/pay'], [tr('Owed to us', 'Nos deben'), usd(sum(ten, r => r.owe)), '#/pay', sum(ten, r => r.owe) > 0], [tr('Our homes', 'Nuestras casas'), homes.length, '#/inventory'],
    ...(isFinance() ? [] : [[tr('Going to auction', 'Van a subasta'), LISTS.fc.rows().length, '#/fclist'], [tr('Deals in progress', 'Negocios en proceso'), sum(DEALS, k => (k === 'renter' ? kind('renter') : LISTS[k].rows()).length), '#/deals'], [tr('Appointments today', 'Citas de hoy'), S.appointments().filter(a => a.status !== 'cancelled' && new Date(a.start).toDateString() === new Date().toDateString()).length, '#/agenda']])]
}
export { S, t, getLang, esc, icon, modal, toast, apptModal, personModal, bridgeCall }
