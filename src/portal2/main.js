// Preview portals: no side menu. One home screen, and every section opens as a window on top of it.
// /portal2 = board (the map the team drew). /portal3 = actions (what do you need to do?).
import '../portal/portal.css'
import './preview.css'
import { S, t, getLang, esc, icon, modal, tr, go, isFinance, searchList, picker, bindRows, rowHtml, LISTS, DEALS, everyone, tenants, collect, paintTodo, addOwn, missed, upcoming, whenOf, forget, todo, msgRows, callRows, numbers, apptModal, personModal } from './core.js'
import { setLang, onLang } from '../portal/i18n.js'
import { renderBatch } from '../portal/ui.js'
import { applyBrand } from '../portal/brand.js'
import { openDrawer } from '../portal/drawer.js'
import { askJarvis, jarvisView } from '../portal/views/jarvis.js'
import { leads } from '../portal/views/leads.js'
import { lists } from '../portal/views/lists.js'
import { inbox } from '../portal/views/inbox.js'
import { contactsView } from '../portal/views/contacts.js'
import { calendarView } from '../portal/views/calendar.js'
import { countyView } from '../portal/views/county.js'
import { marketView } from '../portal/views/market.js'
import { driveView } from '../portal/views/drive.js'
import { sequencesView } from '../portal/views/sequences.js'
import { voiceView } from '../portal/views/voice.js'
import { portfolioView, financeView } from '../portal/views/portfolio.js'
import { inventoryView } from '../portal/views/inventory.js'
import { homeView } from '../portal/views/home.js'
import { mortgages } from '../portal/views/mortgages.js'
import { carteraView } from '../portal/views/cartera.js'
import { importer } from '../portal/views/importer.js'
import { settingsView } from '../portal/views/settings.js'
import { routeView } from '../portal/views/route.js'
import { callsView } from '../portal/views/calls.js'
import { dashboard } from '../portal/views/dashboard.js'

const V = document.body.dataset.v, MAP = V > 3, app = document.getElementById('app'), demo = S.MODE === 'demo'
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)]
// live: repaints when the data changes. The rest take care of themselves.
const WIN = {
  dashboard: { r: dashboard, live: 1, name: () => tr('Numbers and map', 'Números y mapa') }, properties: { r: (el, q) => leads(el, 'properties', q), live: 1 }, foreclosures: { r: (el, q) => { const u = new URLSearchParams(q); u.set('sec', 'fc'); location.replace('#/properties?' + u) } },
  market: { r: marketView }, drive: { r: driveView }, county: { r: countyView }, contacts: { r: contactsView }, jarvis: { r: jarvisView }, calendar: { r: calendarView }, inbox: { r: inbox }, sequences: { r: sequencesView, live: 1 },
  calls: { r: callsView }, voice: { r: voiceView }, lists: { r: lists, live: 1 }, cartera: { r: carteraView }, inventory: { r: inventoryView, live: 1 }, home: { r: homeView }, portfolio: { r: portfolioView }, finance: { r: financeView }, mortgages: { r: mortgages, live: 1 },
  route: { r: routeView }, import: { r: importer }, settings: { r: settingsView },
  todo: { r: todoView, live: 1, sm: 1, name: () => tr('To do today', 'Pendientes de hoy') }, comms: { r: commsView, live: 1, sm: 1, name: () => tr('Messages and calls', 'Mensajes y llamadas') }, agenda: { r: agendaView, live: 1, sm: 1, name: () => tr('Calendar', 'Calendario') },
  pay: { r: payView, live: 1, sm: 1, name: () => tr('Payments', 'Pagos') }, numbers: { r: numbersView, live: 1, sm: 1, name: () => 'Dashboard' },
  deals: { r: dealsView, sm: MAP, name: () => tr('Deals', 'Negocios') }, fclist: { r: fcView, sm: MAP, name: () => LISTS.fc.name() }, tools: { r: toolsView, sm: MAP, name: () => tr('More tools', 'Más herramientas') },
}
const FIN = ['cartera', 'home', 'portfolio', 'finance', 'inventory', 'mortgages', 'settings', 'tools', 'todo', 'pay', 'numbers'], can = k => WIN[k] && (!isFinance() || FIN.includes(k))

// ---------- windows
let win = null, stack = [], cur = null
const parse = () => { const [path, qs] = location.hash.replace(/^#\/?/, '').split('?'); return { k: path, q: Object.fromEntries(new URLSearchParams(qs || '')) } }
function route() {
  const { k, q } = parse(), h = location.hash
  if (!k || !can(k)) { closeWin(); if (q.p && S.parcel(q.p)) openDrawer(q.p); return }
  if (stack.at(-2) === h) stack.pop(); else if (stack.at(-1) !== h) stack.push(h)
  if (!win) {
    win = document.createElement('div'); win.className = 'w2'; win.innerHTML = `<div class="w2-box" role="dialog" aria-modal="true"><header><button class="w2-b" data-wb>${esc(tr('Back', 'Atrás'))}</button><h2></h2><button class="w2-x" data-wx aria-label="${esc(tr('Close', 'Cerrar'))}">×</button></header><main class="view" id="view"></main></div>`
    document.body.append(win); document.body.classList.add('w2-on')
    let down = false; win.addEventListener('pointerdown', e => { down = e.target === win }); win.addEventListener('click', e => { if (e.target === win && down) go('#/') })
    $('[data-wx]', win).onclick = () => go('#/'); $('[data-wb]', win).onclick = () => history.back()
    $('[data-wx]', win).focus({ preventScroll: true })
  }
  $('.w2-box', win).classList.toggle('sm', !!WIN[k].sm)
  $('[data-wb]', win).hidden = stack.length < 2
  const name = WIN[k].name ? WIN[k].name() : t('nav.' + k)
  $('h2', win).textContent = name; $('.w2-box', win).setAttribute('aria-label', name)
  const old = $('.view', win), view = document.createElement('main'); view.className = 'view'; view.id = 'view'; view.dataset.route = k
  delete old.dataset.route; old.replaceWith(view); cur = k
  WIN[k].r(view, q)
  if (q.p && S.parcel(q.p) && !$('.drawer.show')) openDrawer(q.p)
}
function closeWin() { stack = []; cur = null; if (!win) return; delete $('.view', win).dataset.route; win.remove(); win = null; document.body.classList.remove('w2-on'); paint() }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && win && !$('.modal') && !$('.drawer.show')) go('#/') })

// ---------- windows made for the preview
// Small windows: the short list first, and a button to the full screen of the portal.
const foot = l => `<div class="p2-foot">${l.filter(([h]) => can(h.split('?')[0])).map(([h, n]) => `<a class="btn" href="#/${h}">${esc(n)}</a>`).join('')}</div>`
const typing = el => el.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox'
function todoView(el) {
  if (!$('[data-todo]', el)) {
    el.innerHTML = `<div class="p2-list"><form class="p2-add" data-add><input name="x" maxlength="200" autocomplete="off" placeholder="${esc(tr('Write something to do', 'Escribe un pendiente'))}" aria-label="${esc(tr('Write something to do', 'Escribe un pendiente'))}"><button class="btn sm">${esc(tr('Add', 'Agregar'))}</button></form><div class="p2-todo" data-todo></div></div>`
    $('[data-add]', el).onsubmit = e => { e.preventDefault(); const v = e.target.x.value.trim(); if (v) { addOwn(v); e.target.reset(); todoView(el) } }
  }
  forget(); paintTodo($('[data-todo]', el), () => todoView(el))
}
const tabs = (cur, l) => `<div class="p2-tabs" role="tablist">${l.map(([h, n, c, k]) => `<a role="tab" aria-selected="${k === cur}" class="${k === cur ? 'on' : ''}" href="#/${h}">${esc(n)} <span>${c || ''}</span></a>`).join('')}</div>`
const bindTabs = el => $$('.p2-tabs a', el).forEach(a => a.onclick = e => { e.preventDefault(); stack.pop(); location.replace(a.getAttribute('href')) })
let ctab = 'm'
function commsView(el, q = {}) {
  if (typing(el)) return
  if (q.t) ctab = q.t === 'c' ? 'c' : 'm'
  el.innerHTML = tabs(ctab, [['comms?t=m', tr('Messages', 'Mensajes'), S.unreadCount(), 'm'], ['comms?t=c', tr('Calls', 'Llamadas'), missed(), 'c']]) + '<div class="p2-list" data-l></div>' + foot([ctab === 'm' ? ['inbox', tr('All conversations', 'Todas las conversaciones')] : ['calls', tr('Call board', 'Tablero de llamadas')]])
  bindTabs(el); searchList($('[data-l]', el), ctab === 'm' ? msgRows() : callRows(), { ph: tr('Name, phone or word', 'Nombre, teléfono o palabra'), max: 30 })
}
function agendaView(el) {
  const l = upcoming(12)
  el.innerHTML = `<div class="p2-list">${l.map((a, i) => `<button class="p2-ev" data-ap="${i}"><small>${esc(whenOf(a))}</small><b>${esc(a.title)}</b>${a.withName ? `<span>${esc(a.withName)}</span>` : ''}</button>`).join('') || `<p class="p2-note">${esc(tr('Nothing scheduled.', 'Nada agendado.'))}</p>`}</div><div class="p2-foot"><button class="btn gold" data-apn>${esc(tr('New appointment', 'Nueva cita'))}</button><a class="btn" href="#/calendar">${esc(tr('Full calendar', 'Calendario completo'))}</a></div>`
  $$('[data-ap]', el).forEach(b => b.onclick = () => apptModal(l[+b.dataset.ap], () => {})); $('[data-apn]', el).onclick = () => apptModal(null, () => {})
}
function payView(el) {
  if (typing(el)) return
  forget(); el.innerHTML = '<div class="p2-list" data-l></div>' + foot([['cartera', tr('Payments board', 'Tablero de pagos')], ['cartera?tab=numbers', tr('Loan and wrap numbers', 'Números de préstamos y wraps')], ['inventory', tr('Our homes', 'Nuestras casas')]])
  searchList($('[data-l]', el), tenants(), { ph: tr('Tenant, address or unit', 'Inquilino, dirección o unidad'), max: 60 })
}
function numbersView(el) {
  forget(); el.innerHTML = `<div class="p2-nums">${numbers().map(([n, v, h, bad]) => `<a href="${h}"><span>${esc(n)}</span><b class="${bad ? 'neg' : ''}">${esc(v)}</b></a>`).join('')}</div>` + foot([['dashboard', tr('Map and charts', 'Mapa y gráficas')]])
}

function dealsView(el, q = {}) {
  const k = DEALS.includes(q.k) ? q.k : 'work'
  el.innerHTML = `<div class="p2-tabs" role="tablist">${DEALS.map(x => `<a role="tab" aria-selected="${x === k}" class="${x === k ? 'on' : ''}" href="#/deals?k=${x}">${esc(LISTS[x].name())} <span>${LISTS[x].rows().length}</span></a>`).join('')}</div><div class="p2-list" data-l></div>`
  $$('a', el).forEach(a => a.onclick = e => { e.preventDefault(); stack.pop(); location.replace(a.getAttribute('href')) }) // tabs do not pile up in "Back"
  searchList($('[data-l]', el), LISTS[k].rows(), { ph: tr('Search by name, address, stage or phone', 'Busca por nombre, dirección, etapa o teléfono') })
}
function fcView(el, q = {}) {
  el.innerHTML = `<div class="p2-list" data-l></div><div class="p2-foot"><a class="btn" href="#/properties?sec=fc">${esc(tr('Filters and full table', 'Filtros y tabla completa'))}</a><a class="btn ghost" href="#/dashboard">${esc(tr('See on the map', 'Ver en el mapa'))}</a></div>`
  searchList($('[data-l]', el), LISTS.fc.rows(), { ph: tr('Address, owner, lender or ZIP', 'Dirección, dueño, banco o ZIP'), q: q.q || '' })
}
function toolsView(el) {
  const G = [[tr('Find deals', 'Encontrar negocios'), ['properties', 'market', 'drive', 'county', 'import', 'lists', 'route']], [tr('Money and homes', 'Dinero y casas'), ['cartera', 'inventory', 'mortgages', 'dashboard']], [tr('People and Ava', 'Personas y Ava'), ['contacts', 'sequences', 'voice', 'settings']]]
  el.innerHTML = G.map(([n, ks]) => { const l = ks.filter(can); return l.length ? `<section class="p2-tools"><h3>${esc(n)}</h3><div>${l.map(k => `<a href="#/${k}">${icon({ properties: 'properties', market: 'map', drive: 'route', county: 'search', import: 'import', lists: 'lists', route: 'route', cartera: 'mortgages', inventory: 'inventory', mortgages: 'mortgages', dashboard: 'dashboard', contacts: 'users', sequences: 'route', voice: 'phone', settings: 'settings' }[k])}<span>${esc(WIN[k].name ? WIN[k].name() : t('nav.' + k))}</span></a>`).join('')}</div></section>` : '' }).join('')
}

// ---------- the home screen
const count = n => (n ? `<i>${n > 99 ? '99+' : n}</i>` : '')
const late = () => S.periodItems(S.monthStart()).filter(i => i.status === 'late' && i.ob.dir === 'in').length
const ask = () => `<form class="p2-ask" data-ask><input name="q" autocomplete="off" placeholder="${esc(tr('Ask Jarvis anything', 'Pregúntale lo que sea a Jarvis'))}" aria-label="${esc(tr('Ask Jarvis', 'Pregúntale a Jarvis'))}"><button class="btn gold">${esc(tr('Ask', 'Preguntar'))}</button></form>`
const todoCard = () => `<section class="p2-card a-todo"><header><h2>${esc(tr('To do today', 'Pendientes de hoy'))} <i class="p2-n" data-tn></i></h2></header><form class="p2-add" data-add><input name="x" maxlength="200" autocomplete="off" placeholder="${esc(tr('Write something to do', 'Escribe un pendiente'))}" aria-label="${esc(tr('Write something to do', 'Escribe un pendiente'))}"><button class="btn sm">${esc(tr('Add', 'Agregar'))}</button></form><div class="p2-todo" data-todo></div></section>`
const VERS = () => ['2', '3', '4', '5'].map((v, i) => `<a href="/portal${v}/" class="${V === v ? 'on' : ''}">${esc(tr('Version', 'Versión'))} ${i + 1}</a>`).join('')
const head = () => `<header class="p2-top"><a class="p2-logo" href="#/"><img src="/img/iam-logo.png" srcset="/img/iam-logo.png 1x, /img/iam-logo@2x.png 2x" alt="I AM Real Estate"></a>
  <div class="p2-search"><label class="p2-find">${icon('search')}<input type="search" data-q autocomplete="off" placeholder="${esc(tr('Find a person, home or property', 'Busca una persona, casa o propiedad'))}" aria-label="${esc(tr('Search', 'Buscar'))}"></label><div class="p2-res" data-res hidden></div></div>
  <nav class="p2-nav">${[['cartera', 'mortgages', tr('Payments', 'Pagos')], ['inventory', 'inventory', tr('Our homes', 'Nuestras casas')], ['tools', 'menu', tr('More', 'Más')]].filter(([k]) => can(k)).map(([k, i, n]) => `<a href="#/${k}">${icon(i)}<span>${esc(n)}</span>${k === 'cartera' ? `<b data-late>${count(late())}</b>` : ''}</a>`).join('')}</nav></header>
  <div class="p2-bar"><span>${demo ? esc(tr('Sample data. Sign in to the portal in this browser to see yours.', 'Datos de ejemplo. Entra al portal en este navegador para ver los tuyos.')) : esc(tr('Preview with your real information. What you save here is saved for real.', 'Vista previa con tu información real. Lo que guardes aquí se guarda de verdad.'))}</span>
  <span class="p2-sw">${VERS()}<a href="/portal/">${esc(tr('Current portal', 'Portal actual'))}</a><button data-lg>${getLang() === 'es' ? 'EN' : 'ES'}</button><button data-th>${esc(document.documentElement.classList.contains('dark') ? tr('Light', 'Claro') : tr('Dark', 'Oscuro'))}</button></span></div>`

// Versions 3 and 4: Jarvis in the middle, everything else around it, no page scroll. Only names and one number.
const NODES = () => ({
  numbers: ['numbers', 'Dashboard'], comms: ['comms', tr('Messages and calls', 'Mensajes y llamadas')], agenda: ['agenda', tr('Calendar', 'Calendario')], pay: ['pay', tr('Payments', 'Pagos')],
  fc: ['fclist', tr('Foreclosure list', 'Lista de remates')], deals: ['deals', tr('Deals', 'Negocios')], todo: ['todo', tr('To do today', 'Pendientes de hoy')], homes: ['inventory', tr('Our homes', 'Nuestras casas')],
})
const node = (k, cls = '') => { const [h, n] = NODES()[k]; return can(h) ? `<a class="nd n-${k} ${cls}" href="#/${h}" data-nd="${k}"><span>${esc(n)}</span><em data-c-${k}></em></a>` : '' }
const jarvisBox = () => `<section class="nd-j" data-nd="jarvis"><a href="#/jarvis"><h1>Jarvis</h1></a><form data-ask><input name="q" autocomplete="off" placeholder="${esc(tr('Ask me anything', 'Pregúntame lo que sea'))}" aria-label="${esc(tr('Ask Jarvis', 'Pregúntale a Jarvis'))}"><button aria-label="${esc(tr('Ask', 'Preguntar'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form></section>`
const slim = () => `<header class="mp-top"><a class="p2-logo" href="#/"><img src="/img/iam-logo.png" srcset="/img/iam-logo.png 1x, /img/iam-logo@2x.png 2x" alt="I AM Real Estate"></a><nav><button data-find>${icon('search')}<span>${esc(tr('Search', 'Buscar'))}</span></button><a href="#/tools">${icon('menu')}<span>${esc(tr('More', 'Más'))}</span></a></nav></header>`
const slimFoot = () => `<footer class="mp-foot"><span>${esc(demo ? tr('Sample data', 'Datos de ejemplo') : tr('Your real information', 'Tu información real'))}</span><span class="p2-sw">${VERS()}<a href="/portal/">${esc(tr('Current portal', 'Portal actual'))}</a><button data-lg>${getLang() === 'es' ? 'EN' : 'ES'}</button><button data-th>${esc(document.documentElement.classList.contains('dark') ? tr('Light', 'Claro') : tr('Dark', 'Oscuro'))}</button></span></footer>`
const mapScreen = () => `${slim()}<main class="mp"><svg class="mp-l" aria-hidden="true"></svg>${node('numbers', 'k')}${node('pay', 'k')}${node('comms', 'g')}${node('agenda', 'g')}${node('fc', 'k')}${jarvisBox()}${node('deals', 'k')}
  ${isFinance() ? '' : `<div class="mp-y" data-nd="kinds">${DEALS.map(k => `<a class="nd y" href="#/deals?k=${k}"><span>${esc({ work: tr('Foreclosure', 'Remate'), buyer: tr('Buyer', 'Comprador'), renter: tr('Renter', 'Inquilino'), seller: tr('Seller', 'Vendedor') }[k])}</span></a>`).join('')}</div>`}${node('todo', 'k')}</main>${slimFoot()}`
const wallScreen = () => `${slim()}<main class="wl">${node('comms')}${node('numbers')}${node('agenda')}${node('fc')}${jarvisBox()}${node('deals')}${node('pay')}${node('todo')}${node('homes')}</main>${slimFoot()}`
// Straight lines from Jarvis to each note, like the drawing of the team.
function lines() {
  const svg = $('.mp-l', app); if (!svg) return
  const o = svg.parentElement.getBoundingClientRect(), box = k => { const e = $(`[data-nd=${k}]`, app); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top } }
  svg.setAttribute('viewBox', `0 0 ${o.width} ${o.height}`)
  const j = box('jarvis'), d = []
  const link = (k, f) => { const b = box(k); if (b) d.push(f(b)) }
  if (innerWidth > 860) {
    link('numbers', b => `M${j.x} ${j.t}V${b.b}`); link('todo', b => `M${j.x} ${j.b}V${b.t}`); link('fc', b => `M${j.l} ${j.y}H${b.r}`); link('deals', b => `M${j.r} ${j.y}H${b.l}`)
    const de = box('deals'); link('kinds', b => `M${de.x} ${de.b}V${b.t}`)
    const mid = (j.t + (box('comms') || box('pay') || j).b) / 2
    link('comms', b => `M${j.x} ${mid}H${b.x}V${b.b}`); link('pay', b => `M${j.x} ${mid}H${b.x}V${b.b}`)
    const c = box('comms'); link('agenda', b => `M${c.r} ${c.y}H${b.l}`)
  }
  svg.innerHTML = d.map(p => `<path d="${p}"/>`).join('')
}
addEventListener('resize', () => lines())

const board = () => `<div class="p2-board">
  ${isFinance() ? '' : `<section class="p2-card a-fc"><header><h2>${esc(LISTS.fc.name())}</h2><a href="#/fclist">${esc(tr('See all', 'Ver todos'))} <span data-fcn></span></a></header><div data-fc></div></section>`}
  <section class="p2-card a-jv"><header><h2>Jarvis</h2><a href="#/jarvis">${esc(tr('Open chat', 'Abrir chat'))}</a></header>${ask()}<div class="p2-chips">${[tr('What should I do first today?', '¿Qué hago primero hoy?'), tr('Who owes us money?', '¿Quién nos debe?')].map(x => `<button data-jq="${esc(x)}">${esc(x)}</button>`).join('')}</div></section>
  ${todoCard()}
  ${isFinance() ? '' : `<a class="p2-card p2-link a-ms" href="#/inbox"><h2>${esc(tr('Messages', 'Mensajes'))} <span data-un></span></h2><p data-msl></p></a>
  <a class="p2-card p2-link a-cl" href="#/calls"><h2>${esc(tr('Calls', 'Llamadas'))} <span data-cn></span></h2><p data-cll></p></a>
  <section class="p2-card a-ca"><header><h2>${esc(tr('Calendar', 'Calendario'))}</h2><a href="#/calendar">${esc(tr('Open', 'Abrir'))}</a></header><div data-cal></div></section>
  <section class="p2-card a-de"><header><h2>${esc(tr('Deals', 'Negocios'))}</h2></header><div class="p2-deals" data-deals></div></section>`}</div>`

const ACT = () => [
  { k: 'call', i: 'phone', n: tr('Call', 'Llamar'), s: tr('Pick who', 'Escoge a quién'), run: () => picker(tr('Who do you want to call?', '¿A quién quieres llamar?'), everyone().filter(r => r.phone), r => r.call()) },
  { k: 'msg', i: 'inbox', n: tr('Message', 'Mensaje'), s: '', run: () => picker(tr('Who do you want to message?', '¿A quién le quieres escribir?'), everyone().filter(r => r.phone), r => r.text()) },
  { k: 'pay', i: 'mortgages', n: tr('Collect', 'Cobrar'), s: '', run: () => picker(tr('Who is paying?', '¿Quién está pagando?'), tenants(), r => collect(S.obligations().find(o => o.id === r.id)), tr('Tenant, address or unit', 'Inquilino, dirección o unidad')) },
  { k: 'cal', i: 'calendar', n: tr('Schedule', 'Agendar'), s: '', run: () => apptModal(null, () => {}) },
  { k: 'fc', i: 'properties', n: tr('Look up a property', 'Ver una propiedad'), s: '', run: () => go('#/fclist') },
  { k: 'new', i: 'users', n: tr('New contact', 'Nuevo contacto'), s: tr('Buyer, seller or renter', 'Comprador, vendedor o inquilino'), run: () => personModal(null, () => {}) },
].filter(a => !isFinance() || a.k === 'pay')
const actions = () => `<div class="p3">
  <section class="p3-hero"><h1>${esc(tr('What do you need to do?', '¿Qué necesitas hacer?'))}</h1>${ask()}</section>
  <div class="p3-acts">${ACT().map((a, i) => `<button data-act="${i}">${icon(a.i)}<b>${esc(a.n)}</b><small data-as="${a.k}">${esc(a.s)}</small></button>`).join('')}</div>
  <div class="p3-two">${todoCard()}<aside>${isFinance() ? '' : `<nav class="p2-card p3-go"><h2>${esc(tr('Go to', 'Ir a'))}</h2>${[['inbox', tr('Messages', 'Mensajes'), 'un'], ['calls', tr('Calls', 'Llamadas'), 'cn'], ['calendar', tr('Calendar', 'Calendario'), ''], ...DEALS.map(k => ['deals?k=' + k, k === 'work' ? tr('Foreclosure deals', 'Negocios de remate') : LISTS[k].name(), 'd-' + k])].map(([h, n, d]) => `<a href="#/${h}"><span>${esc(n)}</span><em ${d ? `data-${d}` : ''}></em></a>`).join('')}</nav><section class="p2-card a-ca"><header><h2>${esc(tr('Coming up', 'Lo que sigue'))}</h2></header><div data-cal></div></section>`}</aside></div></div>`

function shell() {
  app.className = 'p2 v' + V; applyBrand(S.brand())
  app.innerHTML = V === '4' ? mapScreen() : V === '5' ? wallScreen() : head() + (V === '3' ? actions() : board())
  document.body.classList.toggle('mp-on', MAP)
  $('[data-lg]').onclick = () => setLang(getLang() === 'es' ? 'en' : 'es')
  $('[data-th]').onclick = () => { const d = document.documentElement.classList.toggle('dark'); try { localStorage.setItem('iam_theme', d ? 'dark' : 'light') } catch { /* private mode */ } shell() }
  $('[data-ask]').onsubmit = e => { e.preventDefault(); const q = e.target.q.value.trim(); q ? askJarvis(q) : go('#/jarvis') }
  if (MAP) { $('[data-find]').onclick = () => picker(tr('Find', 'Buscar'), everyone(), r => r.open()); requestAnimationFrame(lines); document.fonts?.ready.then(lines); return paint() }
  $$('[data-jq]').forEach(b => b.onclick = () => askJarvis(b.dataset.jq))
  $$('[data-act]').forEach(b => b.onclick = () => ACT()[+b.dataset.act].run())
  $('[data-add]').onsubmit = e => { e.preventDefault(); const v = e.target.x.value.trim(); if (v) { addOwn(v); e.target.reset(); paint() } }
  const q = $('[data-q]'), res = $('[data-res]'), wrap = $('.p2-search')
  let pool = null
  const find = () => { pool ||= everyone(); if (q.value.trim().length < 2) { res.hidden = true; return } const w = q.value.toLowerCase().split(/\s+/).filter(Boolean), l = pool.filter(r => w.every(x => r.find.includes(x))).slice(0, 12); res.hidden = false; res.innerHTML = l.map((r, i) => rowHtml(r, i)).join('') || `<p class="p2-note">${esc(tr('Nothing found.', 'No se encontró nada.'))}</p>`; bindRows(res, l); res.onclick = e => { if (e.target.closest('button')) { res.hidden = true; q.value = '' } } }
  q.oninput = find; q.onfocus = () => { pool = null; find() }; q.onkeydown = e => { if (e.key === 'Escape') { res.hidden = true; q.blur() } if (e.key === 'Enter') $('button', res)?.click() }
  wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) setTimeout(() => { if (!wrap.contains(document.activeElement)) res.hidden = true }, 150) })
  paint()
}
// Only the numbers and lists change, so nobody loses what they are typing.
function paint() {
  forget()
  const set = (s, v) => $$(s, app).forEach(x => { x.innerHTML = v }), un = S.unreadCount(), cn = missed()
  if (MAP) {
    const n = { todo: todo().filter(x => !x.done).length, pay: tenants().filter(r => r.owe > 0).length }
    if (!isFinance()) Object.assign(n, { comms: un + cn, agenda: S.appointments().filter(a => a.status !== 'cancelled' && a.status !== 'done' && new Date(a.start).toDateString() === new Date().toDateString()).length })
    for (const k in n) { set(`[data-c-${k}]`, n[k] ? String(n[k] > 99 ? '99+' : n[k]) : '') }
    const w = { comms: tr('waiting for a reply', 'por contestar'), agenda: tr('today', 'hoy'), pay: tr('owe', 'deben'), todo: tr('pending', 'pendientes') }
    for (const k in n) $$(`[data-nd=${k}]`, app).forEach(x => x.setAttribute('aria-label', `${NODES()[k][1]}${n[k] ? `, ${n[k]} ${w[k]}` : ''}`))
    return
  }
  const td = $('[data-todo]', app); if (!td) return
  set('[data-tn]', String(paintTodo(td, paint) || '')); set('[data-late]', count(late()))
  if (isFinance()) return
  set('[data-un]', V === '3' ? String(un || '') : count(un)); set('[data-cn]', V === '3' ? String(cn || '') : count(cn))
  const ap = upcoming(V === '3' ? 5 : 3)
  set('[data-cal]', ap.map((a, i) => `<button class="p2-ev" data-ap="${i}"><small>${esc(whenOf(a))}</small><b>${esc(a.title)}</b>${a.withName ? `<span>${esc(a.withName)}</span>` : ''}</button>`).join('') + `<button class="p2-more" data-apn>+ ${esc(tr('New appointment', 'Nueva cita'))}</button>`)
  $$('[data-ap]', app).forEach(b => b.onclick = () => apptModal(ap[+b.dataset.ap], () => {}))
  $$('[data-apn]', app).forEach(b => b.onclick = () => apptModal(null, () => {}))
  if (V === '3') {
    set('[data-as=msg]', esc(un ? tr(`${un} waiting for a reply`, `${un} esperan respuesta`) : tr('Pick who', 'Escoge a quién')))
    const n = tenants().filter(r => r.owe > 0).length; set('[data-as=pay]', esc(n ? tr(`${n} tenants owe`, `${n} inquilinos deben`) : tr('Everyone is up to date', 'Todos al corriente')))
    set('[data-as=cal]', esc(ap[0] ? `${tr('Next', 'Sigue')}: ${whenOf(ap[0])}` : tr('Nothing scheduled', 'Nada agendado'))); set('[data-as=fc]', esc(tr(`${LISTS.fc.rows().length} going to auction`, `${LISTS.fc.rows().length} van a subasta`)))
    DEALS.forEach(k => set(`[data-d-${k}]`, String(LISTS[k].rows().length || ''))); return
  }
  const th = S.threads().find(x => x.unread) || S.threads()[0], who = th && ((th.parcelId && S.parcel(th.parcelId)?.owners?.[0]?.name) || S.personByPeer(th.last.peer)?.name || th.last.peer)
  set('[data-msl]', th ? `<b>${esc(who)}</b> ${esc(String(th.last.body || '').slice(0, 60))}` : esc(tr('No messages yet', 'Todavía no hay mensajes')))
  set('[data-cll]', esc(cn ? tr(`${cn} to review`, `${cn} por revisar`) : tr('All reviewed', 'Todas revisadas')))
  const fc = LISTS.fc.rows(); set('[data-fcn]', String(fc.length)); const box = $('[data-fc]', app)
  if (box && !box.contains(document.activeElement)) searchList(box, fc, { ph: tr('Address or owner', 'Dirección o dueño'), max: 9, quick: false, q: $('input', box)?.value || '' })
  set('[data-deals]', DEALS.map(k => { const l = LISTS[k].rows(); return `<a href="#/deals?k=${k}"><b>${l.length}</b><span>${esc(LISTS[k].name())}</span></a>` }).join(''))
}

let pend
async function boot() {
  document.documentElement.lang = getLang()
  const r = await S.init().catch(e => ({ ready: false, error: e }))
  // Signed out or session expired: sample data, never a password screen here.
  if (r.needsLogin || (!demo && !S.role())) { const u = new URL(location.href); u.searchParams.set('demo', '1'); return location.replace(u) }
  if (!r.ready) { app.className = ''; app.innerHTML = `<div class="login"><div class="box"><h2>Portal</h2><p class="muted">${esc(r.error?.message || 'Error')}</p></div></div>`; return }
  if (!location.hash) history.replaceState(null, '', '#/')
  shell(); route(); renderBatch()
  S.loadPeople().catch(() => {}); S.loadAppointments?.().catch(() => {})
  window.addEventListener('hashchange', route)
  S.onChange(() => { clearTimeout(pend); pend = setTimeout(() => { if (win) { if (!$('.modal') && WIN[cur]?.live) WIN[cur].r($('.view', win), {}) } else paint() }, 80) })
  onLang(() => { shell(); if (win) { const h = location.hash; win.remove(); win = null; stack = stack.slice(0, -1); if (h !== '#/') route() } })
  if (!demo) setInterval(() => { if (!document.hidden) { S.loadMessages().catch(() => {}); S.loadVoiceCalls().catch(() => {}) } }, 60000)
}
boot()
