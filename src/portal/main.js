import { listenLiens, mountLienBar } from './liencheck.js'
import { listenTaxes, mountTaxBar } from './taxcheck.js'
import { bellHtml, mountBell } from './alerts.js'
import './portal.css'
import { applyBrand } from './brand.js'
import { t, getLang, setLang, onLang } from './i18n.js'
import * as S from './store.js'
import { esc, icon, $, $$, renderBatch, onSel, toast, modal } from './ui.js'
import { openDrawer } from './drawer.js'
import { dashboard } from './views/dashboard.js'
import { leads } from './views/leads.js'
import { lists } from './views/lists.js'
import { inbox } from './views/inbox.js'
import { contactsView } from './views/contacts.js'
import { calendarView } from './views/calendar.js'
import { jarvisView } from './views/jarvis.js'
import { countyView } from './views/county.js'
import { marketView } from './views/market.js'
import { driveView } from './views/drive.js'
import { sequencesView } from './views/sequences.js'
import { voiceView } from './views/voice.js'
import { portfolioView, financeView } from './views/portfolio.js'
import { inventoryView } from './views/inventory.js'
import { homeView } from './views/home.js'
import { mortgages } from './views/mortgages.js'
import { carteraView } from './views/cartera.js'
import { importer } from './views/importer.js'
import { settingsView } from './views/settings.js'
import { listenCounty, autoTraceForeclosures } from './countyfc.js'
import { routeView } from './views/route.js'
import { callsView } from './views/calls.js'
import { docsView, waiting } from './docread.js'
import { command, dealsPage } from './views/command.js'

const ROUTES = {
  dashboard: { icon: 'dashboard', render: el => command(el) },
  deals: { icon: 'lists', render: (el, q) => dealsPage(el, q), still: true },
  docs: { icon: 'upload', render: el => docsView(el), still: true, count: () => waiting().length || '' },
  overview: { icon: 'map', render: el => dashboard(el) },
  // Foreclosures now live inside Properties (first section); old links land there.
  foreclosures: { icon: 'foreclosures', hide: true, render: (el, q) => { const u = new URLSearchParams(q); u.set('sec', 'fc'); location.replace('#/properties?' + u) } },
  properties: { icon: 'properties', render: (el, q) => leads(el, 'properties', q), count: () => S.parcels().length },
  market: { icon: 'map', render: el => marketView(el), still: true },
  drive: { icon: 'route', render: el => driveView(el), still: true },
  county: { icon: 'search', render: el => countyView(el), still: true },
  contacts: { icon: 'users', render: el => contactsView(el), still: true, count: () => S.people().length || '' },
  jarvis: { icon: 'spark', render: el => jarvisView(el), still: true },
  calendar: { icon: 'calendar', render: el => calendarView(el), still: true, count: () => S.appointments().filter(a => a.status !== 'cancelled' && new Date(a.start).toDateString() === new Date().toDateString()).length || '' },
  inbox: { icon: 'inbox', render: el => inbox(el), still: true, count: () => S.unreadCount() || '' },
  sequences: { icon: 'route', render: el => sequencesView(el), count: () => S.enrollments().filter(e => e.status === 'active').length || '' },
  calls: { icon: 'phone', render: el => callsView(el), still: true, count: () => S.voiceCalls().filter(c => !c.reviewed && ['phone', 'web'].includes(c.source)).length || '' },
  voice: { icon: 'spark', render: el => voiceView(el), still: true },
  lists: { icon: 'lists', render: el => lists(el), count: () => S.lists().length },
  cartera: { icon: 'inventory', render: (el, q) => carteraView(el, q), still: true, count: () => S.periodItems(S.monthStart()).filter(i => i.status === 'late').length || '' },
  inventory: { icon: 'inventory', hide: true, render: el => inventoryView(el), count: () => S.inventory().filter(v => v.status !== 'sold').length },
  home: { icon: 'inventory', hide: true, render: (el, q) => homeView(el, q), still: true },
  portfolio: { icon: 'inventory', hide: true, render: el => portfolioView(el), still: true, count: () => S.periodItems(S.monthStart()).filter(i => i.status === 'late').length || '' },
  finance: { icon: 'mortgages', hide: true, render: el => financeView(el), still: true, count: () => S.periodItems(S.monthStart()).filter(i => i.ob.dir === 'out' && (i.status === 'late' || i.status === 'due')).length || '' },
  mortgages: { icon: 'mortgages', hide: true, render: el => mortgages(el) },
  route: { icon: 'route', render: el => routeView(el), still: true },
  import: { icon: 'import', render: (el, q) => importer(el, q), still: true },
  settings: { icon: 'settings', render: el => settingsView(el), still: true },
}
const app = document.getElementById('app')

// The finance role (pays bills, records rent) only sees money screens.
const FINANCE_ONLY = ['docs', 'cartera', 'home', 'portfolio', 'finance', 'inventory', 'mortgages', 'settings']
const allowed = k => S.role() !== 'finance' || FINANCE_ONLY.includes(k)
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '')
  const [path, qs] = h.split('?')
  const q = Object.fromEntries(new URLSearchParams(qs || ''))
  const ok = ROUTES[path] && allowed(path)
  return { route: ok ? path : (S.role() === 'finance' ? 'cartera' : 'dashboard'), q }
}

const initials = e => String(e || '?').split(/[@.\s]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?'
const credit = () => `<span class="credit">${esc(t('credit.by'))} <b>PURPLE ROOTS</b></span>`

// Install the portal on a phone or computer (home screen shortcut that opens full screen).
let installEvt = null
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e })
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone
function installApp() {
  if (installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null }); return }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  modal(`<h3>${esc(t('app.title'))}</h3><p class="muted" style="margin:0">${esc(t('app.lead'))}</p>
    <div class="app-steps"><b>${esc(t(ios ? 'app.ios' : 'app.android'))}</b><ol>${t(ios ? 'app.ios_steps' : 'app.android_steps').split('|').map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    <b>${esc(t(ios ? 'app.android' : 'app.ios'))}</b><ol>${t(ios ? 'app.android_steps' : 'app.ios_steps').split('|').map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>
    <div style="display:flex;justify-content:flex-end"><button class="btn gold" data-close>${esc(t('va.done'))}</button></div>`)
}

const TOP = [['dashboard', 'dashboard'], ['properties', 'foreclosures'], ['deals', 'lists'], ['contacts', 'users'], ['inbox', 'inbox'], ['calls', 'phone'], ['calendar', 'calendar'], ['cartera', 'mortgages'], ['jarvis', 'spark']]
// Computer: the Dashboard stays put and every section opens as a window on top of it. Phone and finance role: normal pages.
const popMode = () => innerWidth > 860 && allowed('dashboard')
const winEl = () => $('.w2.cw')
let stack = [], finSeen = false // payments arrive a moment after the page: open sections are painted again once
function closeWin() { const w = winEl(); stack = []; if (!w) return; delete $('.view', w).dataset.route; w.remove(); document.body.classList.remove('w2-on') }
function openWin(r) {
  let w = winEl()
  if (!w) {
    w = document.createElement('div'); w.className = 'w2 cw'
    w.innerHTML = `<div class="w2-box" role="dialog"><header><button class="w2-b" data-wb>${esc(getLang() === 'es' ? 'Atrás' : 'Back')}</button><h2></h2><button class="w2-x" data-wx aria-label="${esc(getLang() === 'es' ? 'Cerrar' : 'Close')}">×</button></header><main class="view"></main></div>`
    document.body.append(w); document.body.classList.add('w2-on')
    let down = false; w.addEventListener('pointerdown', e => { down = e.target === w }); w.addEventListener('click', e => { if (e.target === w && down) location.hash = '#/dashboard' })
    $('[data-wx]', w).onclick = () => { location.hash = '#/dashboard' }; $('[data-wb]', w).onclick = () => history.back()
    $('[data-wx]', w).focus({ preventScroll: true })
  }
  const h = location.hash; if (stack.at(-2) === h) stack.pop(); else if (stack.at(-1) !== h) stack.push(h)
  $('[data-wb]', w).hidden = stack.length < 2
  $('.w2-box', w).className = 'w2-box ' + (r === 'jarvis' ? 'chat' : '')
  $('h2', w).textContent = t('nav.' + r); $('.w2-box', w).setAttribute('aria-label', t('nav.' + r))
  const old = $('.view', w), v = document.createElement('main'); v.className = 'view'; delete old.dataset.route; old.replaceWith(v)
  return v
}
function shell() {
  closeWin()
  app.className = ''
  const demo = S.MODE === 'demo'
  applyBrand(S.brand())
  document.body.classList.toggle('has-ribbon', demo)
  app.innerHTML = `
  ${demo ? `<div class="ribbon"><span class="demo-tag">${esc(t('demo.banner').split('·')[0].trim())}</span><span class="hide-sm">${esc(t('demo.banner').split('·')[1] || '')}</span></div>` : ''}
  <div class="shell">
    <aside class="side" id="side">
      ${brandMark()}
      <nav class="nav" aria-label="Portal">${Object.entries(ROUTES).filter(([k, r]) => allowed(k) && !r.hide).map(([k, r]) => `<a href="#/${k}" data-r="${k}">${icon(r.icon)}<span>${esc(t('nav.' + k))}</span>${r.count ? `<span class="count">${r.count()}</span>` : ''}</a>`).join('')}</nav>
      <div class="side-foot">
        <a class="btn sm ghost app-btn" href="/" target="_blank" rel="noopener">🌐 ${esc(t('web.btn'))}</a>
        ${standalone() ? '' : `<button class="btn sm ghost app-btn" data-install>${icon('download')}${esc(t('app.btn'))}</button>`}
        <button class="acct" data-acct aria-haspopup="menu"><span class="av">${esc(initials(S.userEmail()))}</span><span class="who"><b>${esc(S.userEmail())}</b><small>${esc([S.orgName(), t('role.' + (S.role() || 'viewer'))].filter(Boolean).join(' · '))}</small></span></button>
        <button class="btn sm ghost app-btn only-sm" data-theme2>${document.documentElement.classList.contains('dark') ? '☀️' : '🌙'} ${esc(t('theme.toggle'))}</button>
        ${credit()}
      </div>
    </aside>
    <div class="main">
      <header class="top">
        <nav class="tabs-top" aria-label="Main"><a class="lg" href="#/dashboard" aria-label="Dashboard"><img src="${esc(S.brand().logo || '/img/iam-logo.png')}" alt="${esc(S.orgName() || 'I AM')}"></a>${TOP.filter(([k]) => allowed(k)).map(([k, ic]) => `<a href="#/${k}" data-t="${k}" class="${['jarvis', 'calendar'].includes(k) ? 'x' : ''}">${icon(ic)}<span>${esc(t('top.' + k))}</span><i data-tc="${k}"></i></a>`).join('')}</nav>
        <button class="burger" aria-label="${esc(t('tab.more'))}" data-burger>${icon('menu')}<span>${esc(t('tab.more'))}</span></button>
        <h1 id="title"></h1>
        <div class="search">${icon('search')}<input id="q" type="search" autocomplete="off" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}" /><div class="search-res" id="qres" hidden></div></div>
        ${bellHtml()}
        <button class="theme-tg" data-theme title="${esc(t('theme.toggle'))}" aria-label="${esc(t('theme.toggle'))}">${document.documentElement.classList.contains('dark') ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>'}</button>
        <button class="me" data-me title="${esc(S.userEmail())}" aria-label="${esc(S.userEmail())}">${esc(initials(S.userName() || S.userEmail()))}</button>
        <div class="lang"><button data-lang="en" class="${getLang() === 'en' ? 'on' : ''}">EN</button><button data-lang="es" class="${getLang() === 'es' ? 'on' : ''}">ES</button></div>
      </header>
      <h2 class="pg-t" data-pgt hidden></h2>
      <main class="view" id="view"></main>
    </div>
  </div>
  <nav class="tabbar" aria-label="Quick">${[['dashboard', 'dashboard'], ['properties', 'properties'], ['inbox', 'inbox'], ['calls', 'phone']].filter(([k]) => allowed(k) && ROUTES[k]).map(([k, ic]) => `<a href="#/${k}" data-tab="${k}">${icon(ic)}<span>${esc(t('tab.' + k))}</span>${k !== 'properties' && ROUTES[k].count && ROUTES[k].count() ? `<i>${ROUTES[k].count()}</i>` : ''}</a>`).join('')}<button type="button" data-tabmore>${icon('menu')}<span>${esc(t('tab.more'))}</span></button></nav>`
  $('[data-acct]').onclick = e => acctMenu(e.currentTarget)
  $('[data-me]').onclick = e => acctMenu(e.currentTarget)
  $('[data-install]')?.addEventListener('click', installApp)
  mountBell(); listenCounty(); listenTaxes(); mountTaxBar(); listenLiens(); mountLienBar(); setTimeout(() => autoTraceForeclosures().finally(() => import('./countyfc.js').then(m => m.syncOpportunities()).then(n => n && import('./ui.js').then(u => u.toast(t('fc.opp').replace('{n}', n))))), 4000)
  $$('[data-lang]').forEach(b => b.onclick = () => setLang(b.dataset.lang))
  $('[data-theme]')?.addEventListener('click', () => { const dark = !document.documentElement.classList.contains('dark'); document.documentElement.classList.toggle('dark', dark); try { localStorage.setItem('iam_theme', dark ? 'dark' : 'light') } catch {} ; shell(); route() })
  // Side menu (phone): opens with the burger, closes on a tap outside it, on Escape or on a link.
  let menuScrim = document.querySelector('.menu-scrim')
  if (!menuScrim) { menuScrim = document.createElement('div'); menuScrim.className = 'menu-scrim'; document.body.append(menuScrim) }
  const setMenu = on => { $('#side').classList.toggle('open', on); menuScrim.classList.toggle('show', on) }
  menuScrim.onclick = () => setMenu(false)
  $('[data-burger]').onclick = e => { e.stopPropagation(); setMenu(!$('#side').classList.contains('open')) }
  $('[data-tabmore]')?.addEventListener('click', e => { e.stopPropagation(); setMenu(!$('#side').classList.contains('open')) })
  $('[data-theme2]')?.addEventListener('click', () => $('[data-theme]')?.click())
  // Phone: the search is a button in the bar that opens the search field across the bar.
  const sr = $('.search')
  sr?.addEventListener('click', () => { if (!sr.classList.contains('open')) { sr.classList.add('open'); $('#q').focus() } })
  $('#q')?.addEventListener('blur', () => setTimeout(() => { if (!$('#q').value) sr.classList.remove('open') }, 150))
  if (!window.__menuWired) { window.__menuWired = true
    document.addEventListener('pointerdown', e => { const sd = document.getElementById('side'); if (sd?.classList.contains('open') && !sd.contains(e.target) && !e.target.closest('[data-burger]')) { sd.classList.remove('open'); document.querySelector('.menu-scrim')?.classList.remove('show') } })
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { document.getElementById('side')?.classList.remove('open'); document.querySelector('.menu-scrim')?.classList.remove('show') } })
  }
  $$('.nav a').forEach(a => a.addEventListener('click', () => setMenu(false)))
  const q = $('#q'), res = $('#qres')
  q.addEventListener('input', () => {
    const s = q.value.trim().toLowerCase()
    if (s.length < 2) { res.hidden = true; return }
    const words = s.split(/\s+/), hit = x => { const h = x.toLowerCase(); return words.every(w => h.includes(w)) }
    // Their homes first (address, tenant, unit), then documents, then leads.
    const obs = S.obligations(), homes = S.inventory().map(v => [v, obs.filter(o => o.invId === v.id && o.dir === 'in' && o.active !== false)]).filter(([v, o]) => hit([v.address, v.zip, v.tenant, ...o.map(x => `${x.party} ${x.unit}`)].join(' '))).slice(0, 6)
    const docs = S.docs().filter(d => hit(`${d.name} ${d.folder}`)).slice(0, 5)
    const leads = S.role() === 'finance' ? [] : S.parcels().filter(p => hit([p.address, p.zip, p.owners?.map(o => o.name).join(' '), p.foreclosure?.mortgagee, p.epcadId].join(' '))).slice(0, 8)
    const sec = (k, l) => l.length ? `<div class="qh">${esc(t(k))}</div>${l.join('')}` : ''
    res.innerHTML = sec('q.homes', homes.map(([v, o]) => { const m = o.filter(x => x.unit && words.some(w => x.party.toLowerCase().includes(w))), u = m.length === 1 ? m[0].unit : ''; return `<button data-go="#/home?id=${esc(v.id)}${u ? '&u=' + encodeURIComponent(S.unitKey(u)) : ''}"><b>${esc(v.address)}${u ? ' ' + esc(u) : ''}</b> <span class="muted">${esc(m.length === 1 ? m[0].party : o.map(x => x.party).filter(Boolean).slice(0, 2).join(', ') || v.tenant || '')}</span></button>` }))
      + sec('q.docs', docs.map(d => `<button data-go="#/home?id=${esc(d.invId)}${d.unit ? '&u=' + encodeURIComponent(S.unitKey(d.unit)) : ''}&tab=documents"><b>${esc(d.name)}</b> <span class="muted">${esc(S.inventory().find(v => v.id === d.invId)?.address || '')}</span></button>`))
      + sec('q.leads', leads.map(p => `<button data-id="${esc(p.id)}"><b>${esc(p.address)}</b> <span class="muted">${esc(p.zip)} · ${esc(p.owners?.[0]?.name || '')}</span></button>`))
      || `<button disabled class="muted">0 ${esc(t('rows'))}</button>`
    res.hidden = false
  })
  res.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) { res.hidden = true; q.value = ''; location.hash = g.dataset.go; return } const b = e.target.closest('[data-id]'); if (b) { openDrawer(b.dataset.id); res.hidden = true; q.value = '' } })
  document.addEventListener('click', e => { if (!e.target.closest('.search')) res.hidden = true })
}

function acctMenu(anchor) {
  document.querySelector('.menu-pop')?.remove()
  const m = document.createElement('div'); m.className = 'menu-pop'; m.setAttribute('role', 'menu')
  m.innerHTML = `<div class="hd">${esc(t('acct.signed_in'))}<br/><b style="color:var(--text)">${esc(S.userEmail())}</b></div>
    <button role="menuitem" data-pw>${esc(t('acct.change_pw'))}</button>
    <button role="menuitem" data-ml>${getLang() === 'es' ? 'English' : 'Español'}</button>
    <button role="menuitem" data-mt>${esc(t('theme.toggle'))}</button>
    <button role="menuitem" data-go="settings">${esc(t('nav.settings'))}</button>
    <a role="menuitem" href="/" style="padding:10px 12px;border-radius:10px;color:var(--text);font-size:14px">iamrealestate.co</a>
    ${S.MODE === 'supabase' ? `<button role="menuitem" data-out style="color:var(--bad)">${esc(t('logout'))}</button>` : ''}`
  document.body.append(m)
  const r = anchor.getBoundingClientRect()
  m.style.left = Math.max(8, r.left) + 'px'; m.style.top = (r.top < 120 ? r.bottom + 8 : Math.max(8, r.top - m.offsetHeight - 8)) + 'px'
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 12)) + 'px'
  const close = () => { m.remove(); document.removeEventListener('mousedown', away) }
  const away = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) close() }
  setTimeout(() => { document.addEventListener('mousedown', away); document.addEventListener('touchstart', away, { passive: true }) }, 0)
  m.querySelector('[data-ml]').onclick = () => { close(); setLang(getLang() === 'es' ? 'en' : 'es') }
  m.querySelector('[data-mt]').onclick = () => { close(); $('[data-theme]')?.click() }
  m.querySelector('[data-pw]').onclick = () => { close(); pwModal() }
  m.querySelector('[data-go]').onclick = () => { close(); $('#side').classList.remove('open'); location.hash = '#/settings' }
  m.querySelector('[data-out]')?.addEventListener('click', () => S.signOut())
}
function pwModal() {
  modal(`<h3>${esc(t('acct.change_pw'))}</h3><p class="muted" style="margin:0">${esc(t('acct.pw_rule'))}</p>
    <form style="display:grid;gap:12px"><div class="f"><label for="np1">${esc(t('acct.new_pw'))}</label><input id="np1" class="inp" type="password" name="p1" minlength="8" required autocomplete="new-password" style="height:44px" /></div>
    <div class="f"><label for="np2">${esc(t('acct.confirm_pw'))}</label><input id="np2" class="inp" type="password" name="p2" minlength="8" required autocomplete="new-password" style="height:44px" /></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('s.save'))}</button></div></form>`, (box, close) => {
    box.querySelector('form').onsubmit = async e => {
      e.preventDefault(); const { p1, p2 } = Object.fromEntries(new FormData(e.target))
      if (p1 !== p2) return toast(t('acct.pw_mismatch'))
      try { await S.changePassword(p1); close(); toast(t('acct.pw_done')) } catch (err) { toast(err.message) }
    }
  })
}

let lastRoute = null
function route() {
  const { route: r, q } = parseHash()
  $$('.nav a').forEach(a => a.classList.toggle('on', a.dataset.r === r || (r === 'home' && a.dataset.r === 'cartera')))
  $$('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === r || (a.dataset.tab === 'properties' && r === 'foreclosures')))
  $('#title').textContent = t('nav.' + r)
  const tab = { foreclosures: 'properties', home: 'cartera', inventory: 'cartera', portfolio: 'cartera', finance: 'cartera', mortgages: 'cartera' }[r] || r
  $$('.tabs-top [data-t]').forEach(a => { a.classList.toggle('on', a.dataset.t === tab); a.dataset.t === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current') })
  const pop = popMode(), pt = $('[data-pgt]'); pt.hidden = pop || r === 'dashboard'; pt.textContent = t('nav.' + r); topCounts()
  if (r !== 'settings') applyBrand(S.brand())
  document.title = `${t('nav.' + r)} · ${S.orgName() && !/^i am real estate$/i.test(S.orgName()) ? S.orgName() : 'IAM Portal'}`
  const base = $('#view')
  let view = base
  if (pop) {
    if (r === 'dashboard') closeWin()
    if (r === 'dashboard' || base.dataset.route !== 'dashboard') { base.dataset.route = 'dashboard'; ROUTES.dashboard.render(base, q) }
    if (r !== 'dashboard') view = openWin(r)
  } else closeWin()
  if (lastRoute !== r) view.scrollTop = 0
  lastRoute = r
  view.dataset.route = r // async views check this before painting, so a slow load never covers another page
  if (!(pop && r === 'dashboard')) ROUTES[r].render(view, q)
  if (pop && r === 'jarvis') $('[data-in]', view)?.focus()
  const pid = new URLSearchParams(location.hash.split('?')[1] || '').get('p')
  if (pid && S.parcel(pid) && !$('.drawer.show')) openDrawer(pid)
}
function topCounts() { const n = { inbox: S.unreadCount(), calls: ROUTES.calls.count(), cartera: ROUTES.cartera.count() }; $$('[data-tc]').forEach(x => { const v = +n[x.dataset.tc] || 0; x.textContent = v ? (v > 99 ? '99+' : v) : '' }) }
function refreshCounts() { topCounts(); $$('.nav a').forEach(a => { const r = ROUTES[a.dataset.r]; const c = a.querySelector('.count'); if (c && r.count) c.textContent = r.count() }) }

let pend
function rerender() { clearTimeout(pend); pend = setTimeout(() => { refreshCounts(); const { route: r } = parseHash(); if ($('.modal')) return; if (S.financeLoads() && !finSeen) { finSeen = true; const v = $('.w2.cw .view') || $('#view'); if (['cartera', 'home', 'inventory', 'portfolio', 'finance', 'mortgages'].includes(r) && !v?.contains(document.activeElement?.closest?.('input, textarea, select') || null)) return route() } if (popMode()) { ROUTES.dashboard.render($('#view'), {}); if (r === 'dashboard') return } if (!ROUTES[r].still) ROUTES[r].render($('.w2.cw .view') || $('#view'), {}) }, 60) }

function login(opts = {}) {
  app.className = ''
  document.body.classList.remove('has-ribbon')
  app.innerHTML = `<div class="login"><form class="box fade-in" novalidate>
    <img class="mk-img" src="/img/iam-logo.png" srcset="/img/iam-logo.png 1x, /img/iam-logo@2x.png 2x" alt="I AM" style="height:44px;justify-self:start">
    <div style="display:grid;gap:6px;margin:8px 0 6px"><h2>${esc(t('login.title'))}</h2><p class="muted" style="margin:0">${esc(t('login.hint'))}</p></div>
    <div class="f"><label for="le">${esc(t('login.email'))}</label><input id="le" type="email" name="email" required autocomplete="username" inputmode="email" /></div>
    <div class="f"><label for="lp">${esc(t('login.password'))}</label><input id="lp" type="password" name="password" required autocomplete="current-password" /></div>
    <div class="alert bad" id="lmsg" role="alert" hidden></div>
    <button class="btn gold" style="margin-top:4px">${esc(t('login.send'))}</button>
    <button type="button" class="lnk" data-forgot>${esc(t('login.forgot'))}</button>
    <div class="foot">${esc(t('credit.by'))} <b>PURPLE ROOTS</b></div>
    <div class="lang" style="justify-self:center"><button type="button" data-lang="en" class="${getLang() === 'en' ? 'on' : ''}">EN</button><button type="button" data-lang="es" class="${getLang() === 'es' ? 'on' : ''}">ES</button></div>
  </form></div>`
  const msg = $('#lmsg'), show = (text, ok) => { msg.hidden = false; msg.className = 'alert ' + (ok ? '' : 'bad'); msg.textContent = text }
  if (opts.error) show(opts.error)
  $$('[data-lang]').forEach(b => b.onclick = () => { setLang(b.dataset.lang); login() })
  $('[data-forgot]').onclick = () => show(t('login.forgot_msg'), true)
  app.querySelector('form').onsubmit = async e => {
    e.preventDefault()
    const fd = new FormData(e.target), btn = e.target.querySelector('.btn.gold')
    if (!fd.get('email') || !fd.get('password')) return show(t('login.bad'))
    btn.disabled = true; btn.textContent = t('login.wait')
    try { await S.signIn(fd.get('email'), fd.get('password')); location.reload() } catch (err) { console.warn(err); show(t('login.bad')); btn.disabled = false; btn.textContent = t('login.send') }
  }
}

async function boot() {
  document.documentElement.lang = getLang()
  const r = await S.init().catch(e => { console.error(e); return { ready: false, error: e } })
  // ?login previews the sign in screen (used for screenshots in demo).
  if (r.needsLogin || (S.MODE === 'demo' && /[?&]login\b/.test(location.search))) return login()
  if (S.MODE === 'supabase' && !S.role()) { await S.signOut(true); return login({ error: t('login.no_access') }) }
  if (!r.ready) { app.innerHTML = `<div class="login"><div class="box"><h2>Portal</h2><p class="muted">${esc(r.error?.message || 'Error')}</p></div></div>`; return }
  shell(); route(); renderBatch()
  window.addEventListener('hashchange', () => { if (!/[?&]p=/.test(location.hash) || parseHash().route !== lastRoute) route() })
  S.onChange(rerender)
  let was = popMode(); addEventListener('resize', () => { if (popMode() !== was) { was = popMode(); route() } })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && winEl() && !$('.modal') && !$('.drawer.show') && !$('.side.open')) location.hash = '#/dashboard' })
  onSel(() => {})
  onLang(() => { shell(); route(); renderBatch() })
}
boot()
// Service worker: installable app and push notifications (Settings > Notifications).
import('./push.js').then(m => m.swReg()).catch(() => {})
export { toast }

function brandMark() {
  const b = S.brand(), name = S.orgName()
  const iam = !name || /^i am real estate$/i.test(name)
  if (iam) return `<a class="brand" href="/" title="iamrealestate"><img class="mk-img" src="/img/iam-logo.png" srcset="/img/iam-logo.png 1x, /img/iam-logo@2x.png 2x" alt="I AM"><small>${esc(t('brand.sub'))}</small></a>`
  if (b.logo) return `<a class="brand has-logo" href="#/dashboard" title="${esc(name || '')}"><img src="${esc(b.logo)}" alt="${esc(name || '')}"><small>${esc(iam ? t('brand.sub') : name)}</small></a>`
  return `<a class="brand" href="#/dashboard"><span class="mk org-name">${esc(name)}</span><small>${esc(t('brand.sub'))}</small></a>`
}
