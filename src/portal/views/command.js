// Dashboard: the whole CRM on one screen, with Jarvis in the middle (design sent by the client).
// Every panel shows the latest and opens its full section. Clicking a person or a property opens a small window with what to do.
import { getLang, t } from '../i18n.js'
import * as S from '../store.js'
import { esc, icon, date, money, modal, toast, photoUrl } from '../ui.js'
import { daysUntil } from '../score.js'
import { computeAlerts, dailySummary, cachedSummary, opportunities } from '../alerts.js'
import { dealBrief } from '../drawer.js'
import { analyzeDeal, askJarvis, giveFiles } from './jarvis.js'
import { apptModal } from './calendar.js'
import { inventorySwitch } from './leads.js'
import { ACCEPT, drop, waiting } from '../docread.js'
import { tr, go, hm, LISTS, DEALS, searchList, picker, everyone, propRow, personRow, propSheet, bindRows, msgRows, callRows, numbers, paintTodo, addOwn, missed, forget } from '../../portal2/core.js'
import '../../portal2/preview.css'
import './command.css'

const I = {
  gavel: '<path d="M13.5 4.5l6 6M11 7l6 6M8.5 9.5L14.5 15.5M11.5 12.5L4 20M16 3l5 5-2.5 2.5-5-5zM10.5 8.5l5 5L13 16l-5-5z"/>', layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 17l9 5 9-5"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', bolt: '<path d="M13 2L5 13.5h6L10 22l8.5-12H12z"/>', hand: '<path d="M3 8l4-2 5 2 5-2 4 2v7l-3 1-5 4-3-1-4-3-3-1z"/><path d="M12 8l-3 4 2 1.5 3-2 4 4"/>', chart: '<path d="M4 20V11M10 20V5M16 20v-7M21 20H3M4 7l6-4 6 5 5-5"/>', task: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M8.5 14l2.5 2.5 4.5-5"/>', report: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h3"/>', flame: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 2 3 4 1-2 1-5 1-8z"/>', coin: '<circle cx="12" cy="12" r="9"/><path d="M15 9c-.5-1.200-1.600-1.700-3-1.700-1.700 0-3 .8-3 2.200 0 3.300 6 1.500 6 4.700 0 1.500-1.300 2.500-3 2.500s-2.800-.8-3.200-2.200M12 5.500v13"/>', loop: '<path d="M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5"/>',
}
const ic = k => (I[k] ? `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>` : icon(k))
const loc = () => (getLang() === 'es' ? 'es-MX' : 'en-US')
const pill = (txt, c = '') => `<span class="cc-pill ${c}">${esc(txt)}</span>`
const ago = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 43200 ? `${Math.round(m / 1440)}d` : date(iso) }
const initials = n => (/[a-z]/i.test(n || '') ? String(n) : '#').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase()
const face = '<svg class="cc-face" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="44"/><path d="M14 52v18M106 52v18"/><circle class="eye" cx="45" cy="56" r="6.5"/><circle class="eye" cx="75" cy="56" r="6.5"/><path d="M46 75q14 11 28 0"/></svg>'

let dTab = 'deals', askText = ''
let fcTab = 'fc', kind = 'all', mode = 'week', shift = 0, weather = null
const dead = p => p.status === 'dead'
const day0 = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }

// ---------- the pieces
function fcRows() {
  const l = S.parcels().filter(p => !dead(p) && (fcTab === 'all' || (fcTab === 'fc') === !!p.foreclosure)), up = p => (p._d?.daysToSale >= 0 ? p._d.daysToSale : 9999)
  return l.sort((a, b) => up(a) - up(b) || b._score - a._score).slice(0, 14)
}
const thumb = (p, k) => (p?.demo || !p ? `<i class="cc-th">${ic('properties')}</i>` : `<i class="cc-th">${ic('properties')}<img loading="lazy" alt="" src="${esc(typeof p === 'string' ? p : photoUrl(p, k || 'street', 160, 110, true))}" onerror="this.remove()"></i>`)
const fcRow = (p, i) => { const d = p._d || {}, up = p.foreclosure && d.daysToSale >= 0
  return `<button class="cc-row" data-fc="${i}">${thumb(p.photos?.[0] || p)}<span class="g"><b>${esc(p.address)}</b><small>${esc([p.city || 'El Paso', p.state || 'TX', p.zip].filter(Boolean).join(' '))}</small></span><span class="r">${up ? pill(tr('Foreclosure', 'Remate'), 'bad') : d.equityPct >= 40 ? pill(tr('High equity', 'Mucho equity'), 'ok') : pill(tr('Other lead', 'Otro'))}<small>${p.foreclosure ? esc(date(p.foreclosure.saleDate)) + (up ? ` · ${d.daysToSale}d` : '') : ''}</small></span></button>` }
const STAGE = ['under_contract', 'offer', 'appointment', 'contacted']
function dealRows() {
  const a = S.parcels().filter(p => STAGE.includes(p.status)).map(p => ({ pid: p.id, own: !!S.inventoryFor(p.id), o: STAGE.indexOf(p.status), title: p.address, price: p._d?.value, est: 1, img: p.photos?.[0] || p, tag: t('st.' + p.status), c: { under_contract: 'ok', offer: 'gold' }[p.status] || '', open: () => propSheet(p.id) }))
  const b = S.inventory().filter(v => v.status === 'listed').map(v => ({ o: 1.5, title: v.address, price: v.listing?.price || v.listPrice, img: v.listing?.photos?.[0] || (v.demo ? null : { address: v.address, zip: v.zip, city: 'El Paso', state: 'TX' }), tag: tr('For sale', 'En venta'), c: 'ok', open: () => go('#/home?id=' + v.id) }))
  return [...a, ...b].sort((x, y) => x.o - y.o)
}
// Our homes: click one to see its units, charges, tenant, numbers and documents.
const homeRows = () => S.inventory().filter(v => v.status !== 'sold').map(v => ({ title: v.address, sub: S.homeFacts(v).tenant || '', price: null, img: v.listing?.photos?.[0] || (v.demo ? null : { address: v.address, zip: v.zip, city: 'El Paso', state: 'TX' }), tag: t('is.' + v.status), c: v.status === 'listed' ? 'ok' : '', open: () => go('#/home?id=' + v.id) }))
// "840 Barandal Dr, El Paso, TX 79907" reads better in two lines.
const split = a => { const [x, ...r] = String(a || '').split(','); return [x.trim(), r.join(',').trim()] }
function range() {
  const s = day0(), e = day0()
  if (mode === 'day') { s.setDate(s.getDate() + shift); e.setTime(s.getTime()); e.setDate(e.getDate() + 1) }
  else if (mode === 'week') { s.setDate(s.getDate() - ((s.getDay() + 6) % 7) + shift * 7); e.setTime(s.getTime()); e.setDate(e.getDate() + 7) }
  else { s.setDate(1); s.setMonth(s.getMonth() + shift); e.setTime(s.getTime()); e.setMonth(e.getMonth() + 1) }
  const f = (d, o) => d.toLocaleDateString(loc(), o), last = new Date(e.getTime() - 36e5)
  return { s, e, label: mode === 'day' ? f(s, { weekday: 'long', month: 'short', day: 'numeric' }) : mode === 'month' ? f(s, { month: 'long', year: 'numeric' }) : `${f(s, { month: 'short', day: 'numeric' })} - ${f(last, { month: 'short', day: 'numeric', year: 'numeric' })}` }
}
const events = () => { const { s, e } = range(); return S.appointments().filter(a => a.status !== 'cancelled' && new Date(a.start) >= s && new Date(a.start) < e).sort((a, b) => a.start.localeCompare(b.start)) }
const KC = { showing: '#4aa3ff', call: '#f5c542', meeting: '#b06bff', inspection: '#ff8f4a', closing: '#4ad07a' }
// Totals say how many homes they come from: a sum of 1 home out of 51 is not "the inventory".
function kpis() {
  const ps = S.parcels(), inv = S.inventory().filter(v => v.status !== 'sold'), fc = ps.filter(p => p.foreclosure), next = fc.filter(p => !dead(p) && p._d?.daysToSale >= 0).length
  const of = n => (n < inv.length ? tr(`${n} of ${inv.length} homes on file`, `${n} de ${inv.length} casas con dato`) : ''), sum = (l, f) => l.reduce((a, x) => a + (f(x) || 0), 0)
  const arv = inv.filter(v => v.arv > 0), bal = v => S.homeNumbers(v.id)?.owed ?? S.homeFacts(v).balance ?? 0, owe = inv.filter(v => bal(v) > 0)
  // What goes out in the next 30 days: unpaid mortgages and bills by due date, plus statements of homes with no mortgage set up.
  const n = new Date(), soon = d => { const x = daysUntil(d); return x >= 0 && x <= 30 }
  const items = [0, 1].flatMap(k => S.periodItems(S.monthStart(new Date(n.getFullYear(), n.getMonth() + k, 1)))).filter(i => i.ob.dir === 'out' && !i.pay && i.status !== 'waived' && soon(i.due))
  const set = new Set(S.obligations().filter(o => o.kind === 'mortgage' && o.active !== false).map(o => o.invId))
  const due = sum(items, i => i.amount) + sum(inv.filter(v => !set.has(v.id)).flatMap(v => (v.statements || []).filter(s => !s.paid && s.dueDate && soon(s.dueDate))), s => s.amountDue)
  return [['properties', ps.length, tr('Total properties', 'Propiedades'), '#/properties', ''], ['gavel', fc.length, tr('Foreclosures', 'Remates'), '#/properties?sec=fc', tr(`${next} still going to auction`, `${next} todavía van a subasta`)], ['flame', ps.filter(p => p._score >= 70 && !dead(p)).length, tr('Hot leads (70+)', 'Prospectos calientes (70+)'), '#/lists', ''],
    ['coin', arv.length ? money(sum(arv, v => v.arv), true) : 'n/a', tr('Inventory value (ARV)', 'Valor de inventario (ARV)'), '#/cartera?tab=homes', of(arv.length)], ['mortgages', owe.length ? money(sum(owe, bal), true) : 'n/a', tr('Mortgage debt', 'Deuda hipotecaria'), '#/cartera?tab=numbers', of(owe.length)], ['calendar', money(due, true), tr('To pay, next 30 days', 'Por pagar, próximos 30 días'), '#/cartera?tab=month', '']]
}
function flow() {
  const ps = S.parcels().filter(p => !dead(p)), n = s => ps.filter(p => p.status === s).length
  return [['users', tr('New lead', 'Prospecto'), ps.filter(p => !p.status || p.status === 'new').length, () => go('#/properties')], ['inbox', tr('Auto text / call', 'Texto / llamada'), S.enrollments().filter(e => e.status === 'active').length, () => go('#/sequences')], ['check', tr('Assign task', 'Asignar tarea'), ps.reduce((a, p) => a + (p.tasks || []).filter(k => !k.done).length, 0), newTask], ['phone', tr('Follow up', 'Seguimiento'), n('contacted'), () => go('#/deals')], ['calendar', tr('Appointment', 'Cita'), S.appointments().filter(a => a.status !== 'cancelled' && new Date(a.start) > new Date()).length, () => go('#/calendar')], ['hand', tr('Deal / Close', 'Cierre'), n('under_contract'), () => go('#/deals')]]
}

// ---------- what the Jarvis buttons do
// The full contact list is big: it downloads only when someone needs to pick from it.
async function withPeople(b, f) { b.disabled = true; try { await S.loadPeople() } catch { /* the rest still works */ } b.disabled = false; f() }
function newTask() {
  picker(tr('Task for which property?', '¿Tarea para qué propiedad?'), S.parcels().filter(p => !dead(p)).map(propRow), r => modal(`<h3>${esc(tr('New task', 'Nueva tarea'))}</h3><p class="muted" style="margin:0">${esc(r.title)}</p><form class="form-grid"><div class="f full"><label>${esc(tr('What needs to be done?', '¿Qué hay que hacer?'))}</label><input name="x" required maxlength="200"></div><div class="f"><label>${esc(tr('When', 'Cuándo'))}</label><input name="d" type="date" required value="${S.monthStart().slice(0, 8)}${String(new Date().getDate()).padStart(2, '0')}"></div><div class="full" style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('org.save'))}</button></div></form>`, (box, close) => {
    box.querySelector('form').onsubmit = async e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); try { await S.addTask(r.id, v.x.trim(), v.d); close(); toast(tr('Task saved.', 'Tarea guardada.')) } catch (err) { toast(err.message) } }
  }))
}
function report() {
  modal(`<h3>${esc(tr('Daily report', 'Reporte del día'))}</h3><div data-sm></div><div class="p2-nums cc-rn">${numbers().map(([n, v, h, bad]) => `<a href="${h === '#/pay' ? '#/cartera' : h === '#/fclist' ? '#/properties?sec=fc' : h === '#/agenda' ? '#/calendar' : h}" data-close><span>${esc(n)}</span><b class="${bad ? 'neg' : ''}">${esc(v)}</b></a>`).join('')}</div>
    <h3 style="margin-top:6px">${esc(tr('To do today', 'Pendientes de hoy'))}</h3><form class="p2-add" data-add><input name="x" maxlength="200" autocomplete="off" placeholder="${esc(tr('Your own note (only on this device)', 'Nota tuya (solo en este aparato)'))}" aria-label="${esc(tr('Your own note', 'Nota tuya'))}"><button class="btn sm">${esc(tr('Add', 'Agregar'))}</button></form><div class="p2-todo" data-td></div>`, box => {
    const td = box.querySelector('[data-td]'), sm = box.querySelector('[data-sm]'), list = computeAlerts()
    const paint = () => { forget(); paintTodo(td, paint) }; paint()
    box.querySelector('[data-add]').onsubmit = e => { e.preventDefault(); const v = e.target.x.value.trim(); if (v) { addOwn(v); e.target.reset(); paint() } }
    const say = s => { sm.innerHTML = `<div class="cc-sum">${esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#+\s*/gm, '').replace(/\n+/g, '<br>')}</div>` }
    cachedSummary() ? say(cachedSummary()) : (sm.innerHTML = `<button class="btn gold">${esc(tr('Have Jarvis sum up the day', 'Que Jarvis resuma el día'))}</button>`, sm.firstChild.onclick = async e => { const b = e.target; b.disabled = true; b.textContent = tr('Reading everything...', 'Leyendo todo...'); try { say(await dailySummary(list)) } catch (err) { b.disabled = false; b.textContent = tr('Try again', 'Intentar otra vez'); toast(err.message) } })
  }, { wide: true })
}
const ACTS = [
  ['search', () => tr('Find deals', 'Buscar negocios'), () => picker(tr('Best deals nobody has worked yet', 'Los mejores que nadie ha trabajado'), opportunities().slice(0, 40).map(p => ({ ...propRow(p), right: `${Math.round(p._d.equityPct || 0)}% equity` })), r => r.open())],
  ['inbox', () => tr('Message leads', 'Mandar mensaje'), b => withPeople(b, () => picker(tr('Who do you want to message?', '¿A quién le quieres escribir?'), everyone().filter(r => r.phone), r => r.text()))],
  ['loop', () => tr('Follow ups', 'Seguimientos'), () => go('#/sequences')],
  ['chart', () => tr('Analyze deal', 'Analizar negocio'), () => picker(tr('Which property?', '¿Qué propiedad?'), S.parcels().filter(p => !dead(p)).map(propRow), r => analyzeDeal(dealBrief(S.parcel(r.id))))],
  ['task', () => tr('Create task', 'Crear tarea'), newTask],
  ['report', () => tr('Daily report', 'Reporte del día'), report],
]

// ---------- the screen
export function command(el) {
  const ai = el.querySelector('[data-ask] input[name=q]'), typing = ai && document.activeElement === ai; if (ai) askText = ai.value
  const keep = {}; el.querySelectorAll('[data-sc]').forEach(x => { keep[x.dataset.sc] = x.scrollTop })
  forget()
  const ps = S.parcels(), fcN = ps.filter(p => p.foreclosure).length, sum = S.peopleSummary(), n = k => (sum ? sum.n[k].toLocaleString('en-US') : '')
  const fc = fcRows(), ppl = (sum?.latest[kind] || []).map(p => ({ ...personRow(p), p })), ms = msgRows().slice(0, 12), un = S.unreadCount(), cl = callRows().slice(0, 12), mi = missed(), ev = events(), deals = dealRows(), homes = homeRows(), dl = dTab === 'deals' ? deals : homes, fl = flow()
  const h = new Date().getHours(), hi = h < 12 ? tr('Good morning', 'Buenos días') : h < 19 ? tr('Good afternoon', 'Buenas tardes') : tr('Good evening', 'Buenas noches'), who = S.userName().split(' ')[0]
  const KP = { buyer: tr('Buyer', 'Comprador'), seller: tr('Seller', 'Vendedor'), renter: tr('Renter', 'Inquilino'), investor: tr('Investor', 'Inversionista'), agent: tr('Agent', 'Agente') }
  const empty = x => `<p class="cc-e">${esc(x)}</p>`
  el.innerHTML = `<div class="cc"><svg class="cc-l" aria-hidden="true"></svg>
  <div class="cc-hi"><h1>${esc(hi)}${who ? ', ' + esc(who) : ''}</h1><p>${esc(tr("Here's your real estate command center.", 'Tu centro de control de bienes raíces.'))}</p></div>
  <div class="cc-now"><b>${esc(new Date().toLocaleDateString(loc(), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</b><span data-wx>${weather || 'El Paso, TX'}</span></div>
  <section class="cc-p a-f" data-k="f"><header>${ic('gavel')}<h2>${esc(tr('Foreclosures & Properties', 'Remates y propiedades'))}</h2>${pill(ps.length, 'gold')}</header>
    <div class="cc-tabs">${[['all', tr('All', 'Todas'), ps.length], ['fc', tr('Foreclosures', 'Remates'), fcN], ['other', tr('Other', 'Otras'), ps.length - fcN]].map(([k, x, c]) => `<button data-ft="${k}" class="${fcTab === k ? 'on' : ''}">${esc(x)} <i>${c}</i></button>`).join('')}</div>
    <div class="cc-b" data-sc="f">${fc.map(fcRow).join('') || empty(tr('No properties here yet.', 'Todavía no hay propiedades aquí.'))}</div><a class="cc-all" href="#/properties${fcTab === 'fc' ? '?sec=fc' : ''}">${esc(tr('View full list', 'Ver lista completa'))}</a></section>
  <section class="cc-p a-c" data-k="c"><header>${ic('users')}<h2>${esc(tr('Contacts', 'Contactos'))}</h2>${n('all') ? pill(n('all'), 'gold') : ''}</header>
    <div class="cc-tabs">${[['all', tr('All', 'Todos')], ['buyer', tr('Buyers', 'Compradores')], ['seller', tr('Sellers', 'Vendedores')], ['renter', tr('Renters', 'Inquilinos')], ['investor', tr('Investors', 'Inversionistas')]].map(([k, x]) => `<button data-pk="${k}" class="${kind === k ? 'on' : ''}">${esc(x)}${k !== 'all' ? ` <i>${n(k)}</i>` : ''}</button>`).join('')}</div>
    <div class="cc-b" data-sc="c">${ppl.map((r, i) => `<div class="cc-row"><button class="cc-m" data-o="${i}"><i class="cc-av">${esc(initials(r.title))}</i><span class="g"><b>${esc(r.title)}</b><small>${esc(r.sub === r.title ? tr('No name on file', 'Sin nombre registrado') : r.sub)}</small></span>${KP[r.p.kind] ? pill(KP[r.p.kind], { buyer: 'ok', seller: 'gold' }[r.p.kind] || '') : ''}</button>${r.phone ? `<button class="p2-ic" data-cl="${i}" aria-label="${esc(tr('Call', 'Llamar') + ' ' + r.title)}">${icon('phone')}</button><button class="p2-ic" data-tx="${i}" aria-label="${esc(tr('Message', 'Mensaje') + ' ' + r.title)}">${icon('inbox')}</button>` : ''}</div>`).join('') || empty(sum ? tr('No contacts here yet.', 'Todavía no hay contactos aquí.') : tr('Loading contacts...', 'Cargando contactos...'))}</div><a class="cc-all" href="#/contacts">${esc(tr('View all contacts', 'Ver todos los contactos'))}</a></section>
  <section class="cc-p a-m" data-k="m"><header>${ic('inbox')}<h2><a href="#/inbox">${esc(tr('Messages', 'Mensajes'))}</a></h2>${un ? pill(`${un} ${tr('unread', 'sin leer')}`, 'gold') : ''}</header><div class="cc-b" data-sc="m">${ms.map((r, i) => `<button class="cc-row" data-ms="${i}"><i class="cc-av s">${icon('users')}</i><span class="g one"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span><small class="${r.tone ? 'new' : ''}">${esc(r.right)}</small></button>`).join('') || empty(tr('No messages yet.', 'Todavía no hay mensajes.'))}</div></section>
  <section class="cc-p a-l" data-k="l"><header>${ic('phone')}<h2><a href="#/calls">${esc(tr('Calls', 'Llamadas'))}</a></h2>${mi ? pill(`${mi} ${tr('to review', 'por revisar')}`, 'bad') : ''}</header><div class="cc-b" data-sc="l">${cl.map((r, i) => `<button class="cc-row" data-ca="${i}"><i class="cc-av s ${r.tone ? 'bad' : 'ok'}">${icon('phone')}</i><span class="g one"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span><small class="${r.tone ? 'new' : ''}">${esc(r.right)}</small></button>`).join('') || empty(tr('No calls yet.', 'Todavía no hay llamadas.'))}</div></section>
  <div class="cc-j"><a class="cc-orb" href="#/jarvis" data-k="j">${face}<strong>Jarvis</strong><small>${esc(tr('AI Real Estate Assistant', 'Asistente de bienes raíces'))}</small></a><form class="cc-ask" data-ask><input name="q" maxlength="2000" autocomplete="off" placeholder="${esc(tr('Ask Jarvis anything...', 'Pregúntale lo que sea a Jarvis...'))}" aria-label="${esc(tr('Ask Jarvis', 'Pregúntale a Jarvis'))}" value="${esc(askText)}"><label class="cc-clip" title="${esc(tr('Add a document or photo', 'Agregar documento o foto'))}"><input type="file" multiple accept="${ACCEPT}" aria-label="${esc(tr('Add a document or photo', 'Agregar documento o foto'))}"><svg viewBox="0 0 24 24"><path d="M20 11.500l-8.500 8.500a5 5 0 0 1-7-7l8.500-8.500a3.400 3.400 0 0 1 4.800 4.800l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400l7.700-7.700"/></svg></label><button aria-label="${esc(tr('Send', 'Enviar'))}"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>${waiting().length ? `<a class="cc-docs" href="#/docs">${waiting().length} ${esc(waiting().length === 1 ? tr('document to review', 'documento por revisar') : tr('documents to review', 'documentos por revisar'))}</a>` : ''}<div class="cc-acts">${ACTS.map(([i, x], k) => `<button data-ac="${k}">${ic(i)}<span>${esc(x())}</span></button>`).join('')}</div></div>
  <section class="cc-p a-w" data-k="w"><header>${ic('bolt')}<h2>${esc(tr('Workflow', 'Flujo de trabajo'))}</h2></header><ol class="cc-flow">${fl.map(([i, x, c], k) => `<li><button data-fl="${k}"><i>${ic(i)}${c ? `<em>${c > 999 ? '999+' : c}</em>` : ''}</i><span>${esc(x)}</span></button></li>`).join('')}</ol></section>
  <section class="cc-p a-k" data-k="k"><header>${ic('calendar')}<h2><a href="#/calendar">${esc(tr('Calendar', 'Calendario'))}</a></h2><div class="cc-seg">${[['day', tr('Day', 'Día')], ['week', tr('Week', 'Semana')], ['month', tr('Month', 'Mes')]].map(([k, x]) => `<button data-cm="${k}" class="${mode === k ? 'on' : ''}">${esc(x)}</button>`).join('')}</div></header>
    <div class="cc-nav"><button data-cs="-1" aria-label="${esc(tr('Before', 'Antes'))}">‹</button><b>${esc(range().label)}</b><button data-cs="1" aria-label="${esc(tr('After', 'Después'))}">›</button></div>
    <div class="cc-b" data-sc="k">${ev.map((a, i) => `<button class="cc-ev" data-ev="${i}"><time>${mode === 'day' ? '' : `<small>${esc(new Date(a.start).toLocaleDateString(loc(), mode === 'week' ? { weekday: 'short' } : { month: 'short', day: 'numeric' }))}</small>`}${esc(hm(a.start))}</time><i style="background:${KC[a.kind] || '#9a9a9a'}"></i><span>${esc(a.title)}</span></button>`).join('') || empty(tr('Nothing scheduled.', 'Nada agendado.'))}</div><button class="cc-all" data-nev>${esc(tr('New appointment', 'Nueva cita'))}</button></section>
  <section class="cc-p a-d" data-k="d"><header>${ic('layers')}<h2>${esc(tr('Deals', 'Negocios'))}</h2></header><div class="cc-tabs">${[['deals', tr('Active deals', 'Negocios activos'), deals.length], ['homes', tr('Our properties', 'Nuestras propiedades'), homes.length]].map(([k, x, n]) => `<button data-dt="${k}" class="${dTab === k ? 'on' : ''}">${esc(x)} <i>${n}</i></button>`).join('')}</div><div class="cc-b" data-sc="d">${dl.slice(0, 40).map((r, i) => `<div class="cc-row dl"><button class="cc-m" data-dl="${i}">${thumb(r.img)}<span class="g"><b>${esc(split(r.title)[0])}</b><small>${esc(r.sub || split(r.title)[1] || (r.price ? `${money(r.price)}${r.est ? ' ' + tr('est.', 'est.') : ''}` : ''))}</small></span>${r.price && split(r.title)[1] ? `<span class="n">${money(r.price)}</span>` : ''}</button><span class="r">${pill(r.tag, r.c)}${r.pid ? `<label class="invsw ${r.own ? 'on' : ''}" title="${esc(r.own ? t('own.sw_on') : t('own.sw_off'))}"><input type="checkbox" data-iv="${esc(r.pid)}" ${r.own ? 'checked' : ''}><span class="lbl">${esc(tr('Inventory', 'Inventario'))}</span><span class="knob"></span></label>` : ''}</span></div>`).join('') || empty(tr('No active deals yet.', 'Todavía no hay negocios activos.'))}</div><div class="cc-two"><a class="cc-all" href="#/deals">${esc(tr('All deals', 'Todos los negocios'))}</a><a class="cc-all" href="#/inventory">${esc(tr('Our properties', 'Nuestras propiedades'))}</a></div></section>
  <nav class="cc-kp">${kpis().map(([i, v, x, u, note]) => `<a href="${u}">${ic(i)}<span><b>${esc(v)}</b><small>${esc(x)}</small>${note ? `<small class="nt">${esc(note)}</small>` : ''}</span></a>`).join('')}</nav></div>`
  const on = (s, f) => el.querySelectorAll(s).forEach(b => { b.onclick = () => f(b) })
  const af = el.querySelector('[data-ask]'); af.onsubmit = e => { e.preventDefault(); const v = af.q.value.trim(); if (!v) return af.q.focus(); askText = ''; af.reset(); askJarvis(v) }
  if (typing) { const x = af.q; x.focus({ preventScroll: true }); x.setSelectionRange(x.value.length, x.value.length) }
  af.querySelector('input[type=file]').onchange = e => { if (e.target.files.length) giveFiles(e.target.files) }; drop(el, giveFiles)
  on('[data-dt]', b => { dTab = b.dataset.dt; command(el) })
  on('[data-ft]', b => { fcTab = b.dataset.ft; command(el) }); on('[data-pk]', b => { kind = b.dataset.pk; command(el) }); on('[data-cm]', b => { mode = b.dataset.cm; shift = 0; command(el) }); on('[data-cs]', b => { shift += +b.dataset.cs; command(el) })
  on('[data-fc]', b => propSheet(fc[+b.dataset.fc].id)); bindRows(el.querySelector('.a-c'), ppl); on('[data-ms]', b => ms[+b.dataset.ms].open()); on('[data-ca]', b => cl[+b.dataset.ca].open())
  el.querySelectorAll('[data-iv]').forEach(cb => { cb.onchange = () => inventorySwitch(S.parcel(cb.dataset.iv), cb, () => command(el)) })
  on('[data-ev]', b => apptModal(ev[+b.dataset.ev], () => {})); on('[data-nev]', () => apptModal(null, () => {})); on('[data-dl]', b => dl[+b.dataset.dl].open()); on('[data-ac]', b => ACTS[+b.dataset.ac][2](b)); on('[data-fl]', b => fl[+b.dataset.fl][3]())
  el.querySelectorAll('[data-sc]').forEach(x => { x.scrollTop = keep[x.dataset.sc] || 0 })
  requestAnimationFrame(lines)
  S.loadPeopleSummary().catch(() => {}); S.loadAppointments().catch(() => {}); loadWeather()
}
// Gold lines from Jarvis to each panel. Measured on screen, so they follow any window size.
function lines() {
  const root = document.querySelector('.cc'), svg = root?.querySelector('.cc-l'), orb = root?.querySelector('.cc-orb'); if (!svg) return
  const o = root.getBoundingClientRect(), box = e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top } }
  svg.setAttribute('viewBox', `0 0 ${o.width} ${o.height}`)
  if (getComputedStyle(svg).display === 'none') return
  const j = box(orb), R = (j.r - j.l) / 2, at = deg => [j.x + R * Math.cos(deg * Math.PI / 180), j.y + R * Math.sin(deg * Math.PI / 180)]
  const side = (k, deg, left) => { const e = root.querySelector(`[data-k=${k}]`), b = box(e), [x, y] = at(deg), ex = left ? b.r : b.l, ey = Math.min(b.b - 34, Math.max(b.t + 34, k === 'c' || k === 'd' ? b.t + 60 : y)), m = (x + ex) / 2; return `M${x} ${y}C${m} ${y} ${m} ${ey} ${ex} ${ey}` }
  const top = (k, deg) => { const b = box(root.querySelector(`[data-k=${k}]`)), [x, y] = at(deg), m = (y + b.b) / 2; return `M${x} ${y}C${x} ${m} ${b.x} ${m} ${b.x} ${b.b}` }
  svg.innerHTML = [side('f', 184, true), side('c', 158, true), side('k', -4, false), side('d', 22, false), top('m', -122), top('l', -58)].map(d => `<path d="${d}"/>`).join('')
}
addEventListener('resize', () => lines())
// Temperature at El Paso airport from the National Weather Service (public, no key). If it does not answer, nothing is shown.
let wAt = 0
async function loadWeather() {
  if (Date.now() - wAt < 20 * 6e4) return
  wAt = Date.now()
  try {
    const c = (await (await fetch('https://api.weather.gov/stations/KELP/observations/latest')).json()).properties?.temperature?.value
    if (c == null) return
    weather = `El Paso, TX <i></i> ${Math.round(c * 9 / 5 + 32)}°F`; const x = document.querySelector('[data-wx]'); if (x) x.innerHTML = weather
  } catch { /* no weather */ }
}

// ---------- all deals: foreclosures being worked, buyers, renters and sellers
export function dealsPage(el, q = {}) {
  const k = DEALS.includes(q.k) ? q.k : 'work'
  el.innerHTML = `<div class="p2-tabs" role="tablist">${DEALS.map(x => `<a role="tab" aria-selected="${x === k}" class="${x === k ? 'on' : ''}" href="#/deals?k=${x}">${esc(LISTS[x].name())} <span>${LISTS[x].rows().length || ''}</span></a>`).join('')}</div><div class="p2-list" data-l></div>`
  const paint = () => searchList(el.querySelector('[data-l]'), LISTS[k].rows(), { ph: tr('Search by name, address, stage or phone', 'Busca por nombre, dirección, etapa o teléfono') })
  paint()
  if (!el.dataset.ppl) { el.dataset.ppl = '1'; S.loadPeople().then(() => { if (el.dataset.route === 'deals' && S.MODE !== 'demo') dealsPage(el, q) }).catch(() => {}) }
}
