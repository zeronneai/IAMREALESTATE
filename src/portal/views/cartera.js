// Cartera: Inventory and Finance in one place.
// Tabs: payments board (drag and drop like the HighLevel pipelines), homes, this month, to pay / to collect, mortgages.
import { t, getLang } from '../i18n.js'
import * as S from '../store.js'
import { numbersTable } from './numbers.js'
import { esc, money, date, toast, modal, confirmBox, icon, liveSearch } from '../ui.js'
import { portfolioView, financeView, payModal, oblModal, obTitle, pill, finDir, setFinDir, linkFor } from './portfolio.js'
import { inventoryView } from './inventory.js'
import { mortgages } from './mortgages.js'

let tab = 'board'
// Paid date, with the time when it came in by Stripe (exact moment from the payment record).
const when = pay => {
  const es = getLang() === 'es'
  if (/stripe/i.test(pay.method) && pay.at) return new Date(pay.at).toLocaleString(es ? 'es-MX' : 'en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' })
  return pay.paidOn ? date(pay.paidOn) : ''
}
const TABS = ['board', 'homes', 'numbers', 'month', 'money', 'mortgages']
const COLS = ['due', 'late', 'paid', 'payment_plan', 'eviction', 'vacant', 'closed']
let finMode = 'board' // To pay / To collect: board (Due, Paid, Late, Closed) or the list
const SIT_COLS = ['payment_plan', 'eviction', 'vacant']
const today = () => new Date().toISOString().slice(0, 10)
const monthsAhead = n => { const out = []; const d = new Date(); for (let i = 1; i <= n; i++) out.push(S.monthStart(new Date(d.getFullYear(), d.getMonth() + i, 1))); return out }
const monthsBack = n => { const out = []; const d = new Date(); for (let i = 0; i < n; i++) out.push(S.monthStart(new Date(d.getFullYear(), d.getMonth() - i, 1))); return out }

// Everything about one incoming item (rent, wrap, loan): this month, balance, history, next payment.
export function account(ob) {
  const hist = monthsBack(12).map(p => S.periodItems(p).find(i => i.ob.id === ob.id)).filter(Boolean)
  const cur = hist.find(i => i.period === S.monthStart()) || null
  const owed = hist.filter(i => i.due <= today() && (!i.pay || i.pay.status === 'partial')).reduce((a, i) => a + Math.max(0, i.amount - (i.pay?.paid || 0)), 0)
  const late = hist.filter(i => i.status === 'late' || (i.pay?.status === 'partial' && i.due < today())).length
  const lastPaid = hist.filter(i => i.pay && i.pay.status !== 'waived').sort((a, b) => (b.pay.paidOn || '').localeCompare(a.pay.paidOn || ''))[0]?.pay || null
  let next = null
  for (const p of [S.monthStart(), ...[1, 2, 3].map(k => { const d = new Date(); return S.monthStart(new Date(d.getFullYear(), d.getMonth() + k, 1)) })]) {
    const it = S.periodItems(p).find(i => i.ob.id === ob.id); if (it && !it.pay) { next = it; break }
  }
  // The next 6 months, so a charge or credit added ahead (say for January) can be seen and changed now.
  const ahead = monthsAhead(6).map(p => S.periodItems(p).find(i => i.ob.id === ob.id)).filter(Boolean)
  return { hist, ahead, cur, owed, late, lastPaid, next }
}

function colOf(it, acc) {
  if (SIT_COLS.includes(it.ob.situation)) return it.ob.situation
  if (it.pay && it.pay.status !== 'partial') return 'paid'
  if (acc.owed > 0 && (it.status === 'late' || acc.late > 0)) return 'late'
  return 'due'
}

// While Cartera is open, check for new payments every 45 s (Stripe pays land by themselves) and repaint if any.
let poll = null
function watchPayments(el) {
  if (poll) return
  const sig = () => S.payments().map(p => p.id + p.status + p.paid).join()
  poll = setInterval(async () => {
    if (el.dataset.route !== 'cartera') { clearInterval(poll); poll = null; return }
    if (document.hidden || document.querySelector('.modal') || document.querySelector('.kb-card.dragging')) return
    const before = sig(); await S.loadFinance().catch(() => {})
    if (sig() !== before && el.dataset.route === 'cartera') carteraView(el)
  }, 45000)
}

export function carteraView(el, q = {}) {
  if (TABS.includes(q.tab)) tab = q.tab
  watchPayments(el)
  el.innerHTML = `<div class="cart-tabs fade-in">${TABS.map(k => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${esc(t('cart.t_' + k))}</button>`).join('')}</div><div data-body></div>`
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; carteraView(el) })
  const body = el.querySelector('[data-body]')
  if (tab === 'homes') return inventoryView(body)
  if (tab === 'numbers') return numbersTable(body)
  if (tab === 'month') return portfolioView(body)
  if (tab === 'money') {
    body.addEventListener('finmode', e => { finMode = e.detail; carteraView(el) }, { once: true })
    return finMode === 'board' ? moneyBoard(body) : financeView(body)
  }
  if (tab === 'mortgages') return mortgages(body)
  board(body)
}

function board(el) {
  // This month, plus one time charges from earlier months that still owe money.
  const cur = S.monthStart(), oldOnce = [...new Set(S.obligations().filter(o => o.dir === 'in' && o.freq === 'once' && o.active !== false && o.dueDate && o.dueDate.slice(0, 7) + '-01' < cur).map(o => o.dueDate.slice(0, 7) + '-01'))]
    .flatMap(p => S.periodItems(p)).filter(i => i.ob.dir === 'in' && i.ob.freq === 'once' && i.ob.active !== false && !S.isWebPayment(i.ob) && (!i.pay ? i.status !== 'waived' : i.pay.status === 'partial'))
  const items = [...S.periodItems(cur), ...oldOnce].filter(i => i.ob.dir === 'in' && i.ob.active !== false)
  const rows = items.map(it => { const acc = account(it.ob); return { it, acc, col: colOf(it, acc) } })
  // Closed: rents and payments that ended (contract over, home sold, paid off). Drag back to reopen.
  const closed = S.obligations().filter(o => o.dir === 'in' && o.active === false).map(ob => ({ it: { ob, inv: ob.invId ? S.inventory().find(v => v.id === ob.invId) || null : null, amount: ob.amount, status: 'closed' }, acc: { owed: 0, next: null }, col: 'closed' }))
  rows.push(...closed)
  const tot = c => rows.filter(r => r.col === c)
  const owedAll = rows.reduce((a, r) => a + r.acc.owed, 0)
  const live = rows.filter(r => r.col !== 'closed'), got = live.reduce((a, r) => a + (r.it.pay?.paid || 0), 0), exp = live.reduce((a, r) => a + r.it.amount, 0)
  const card = r => {
    const { it, acc } = r
    return `<article class="kb-card" draggable="true" data-ob="${esc(it.ob.id)}" data-find="${esc([it.ob.party, it.inv?.address, it.ob.unit, obTitle(it.ob)].join(' ').toLowerCase())}">
      <b>${esc(it.ob.party || t('cart.no_tenant'))}</b>
      <small>${esc(it.inv?.address || t('pf.company_bill'))}${it.ob.unit ? ' · ' + esc(t('pf.unit')) + ' ' + esc(it.ob.unit) : ''}</small>
      <div class="kb-row"><span>${esc(obTitle(it.ob))}</span><b>${money(it.amount)}</b></div>
      ${acc.owed > 0 ? `<div class="kb-row neg"><span>${esc(t('cart.balance'))}</span><b>${money(acc.owed)}</b></div>` : ''}
      ${it.pay && it.pay.status !== 'partial' ? `<div class="kb-row ok"><span>${/stripe/i.test(it.pay.method) ? '💳 ' + esc(t('cart.paid_online')) : esc(it.pay.method || t('pf.st_paid'))}</span><span>${esc(when(it.pay))}</span></div>` : ''}
      <div class="kb-row dim"><span>${esc(t('cart.next'))}</span><span>${acc.next ? esc(date(acc.next.due)) : '–'}</span></div>
      <div class="kb-foot">${r.col === 'closed' ? `<span class="pill">${esc(t('cart.c_closed'))}</span>` : pill(it)}${it.ob.stripeAutopay ? '<span title="Autopay">🔁</span>' : ''}${it.ob.partyPhone ? '<span title="Text reminders">📱</span>' : ''}${it.pay ? `<button class="btn sm ghost kb-undo" data-undo title="${esc(t('cart.undo_tip'))}">↩ ${esc(t('cart.undo'))}</button>` : ''}</div>
    </article>`
  }
  el.innerHTML = `
  <div class="pf-kpis fade-in">
    <div class="pf-kpi"><small>${esc(t('cart.k_collected'))}</small><b>${money(got)}</b><span class="muted">${esc(t('pf.of'))} ${money(exp)}</span><div class="pf-bar"><i style="width:${exp ? Math.min(100, got / exp * 100) : 0}%"></i></div></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_owed'))}</small><b class="${owedAll ? 'neg' : ''}">${money(owedAll)}</b><span class="muted">${tot('late').length} ${esc(t('cart.k_people_late'))}</span></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_plan'))}</small><b>${tot('payment_plan').length}</b><span class="muted">${tot('eviction').length} ${esc(t('pf.s_eviction').toLowerCase())}</span></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_vacant'))}</small><b>${tot('vacant').length}</b><span class="muted">${esc(t('cart.k_vacant_s'))}</span></div>
  </div>
  <label class="hm-search" style="margin-bottom:12px">${icon('search')}<input type="search" data-bq placeholder="${esc(t('hm.search_board'))}" aria-label="${esc(t('hm.search_board'))}"></label>
  <p class="muted fade-in" style="margin:0 0 10px;font-size:13px">${esc(t('cart.hint'))}</p>
  <div class="kb fade-in">${COLS.map(c => `<section class="kb-col" data-col="${c}"><header><b>${esc(t('cart.c_' + c))}</b><span class="count">${tot(c).length}</span></header><div class="kb-list">${tot(c).map(card).join('') || `<p class="kb-empty">${esc(t('cart.empty'))}</p>`}</div></section>`).join('')}</div>`

  liveSearch(el.querySelector('[data-bq]'), el, '[data-find]')
  const find = id => rows.find(r => r.it.ob.id === id)
  el.querySelectorAll('.kb-card').forEach(c => {
    c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.dataset.ob); c.classList.add('dragging') })
    c.addEventListener('dragend', () => c.classList.remove('dragging'))
    c.addEventListener('click', e => { if (e.target.closest('[data-undo]')) return; const r = find(c.dataset.ob); if (r.col === 'closed') return oblModal(r.it.ob, r.it.ob.invId, () => board(el)); tenantModal(r.it.ob, () => board(el)) })
    c.querySelector('[data-undo]')?.addEventListener('click', e => { e.stopPropagation(); undoModal(find(c.dataset.ob), () => board(el)) })
  })
  el.querySelectorAll('.kb-col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over') })
    col.addEventListener('dragleave', () => col.classList.remove('over'))
    col.addEventListener('drop', async e => {
      e.preventDefault(); col.classList.remove('over')
      const r = find(e.dataTransfer.getData('text/plain')); if (!r || r.col === col.dataset.col) return
      await moveTo(r, col.dataset.col, () => board(el))
    })
  })
  // Phones and tablets: no drag and drop, so a long press opens "Move to".
  el.querySelectorAll('.kb-card').forEach(c => { let tm; c.addEventListener('touchstart', () => { tm = setTimeout(() => moveMenu(find(c.dataset.ob), () => board(el)), 550) }, { passive: true }); c.addEventListener('touchend', () => clearTimeout(tm)); c.addEventListener('touchmove', () => clearTimeout(tm)) })
}

async function moveTo(r, col, done) {
  const ob = r.it.ob
  try {
    if (col === 'closed') {
      if (!(await confirmBox(t('cart.close_q').replace('{x}', ob.party || obTitle(ob)), t('cart.close_yes')))) return
      await S.saveObligation({ ...ob, active: false }); toast(t('cart.closed_ok')); return done()
    }
    if (r.col === 'closed') { await S.saveObligation({ ...ob, active: true, situation: SIT_COLS.includes(col) ? col : 'normal' }); toast(t('cart.reopened')); return done() }
    if (col === 'paid') return payModal(r.it, async () => { if (SIT_COLS.includes(ob.situation)) await S.saveObligation({ ...ob, situation: 'normal' }); done() })
    if (SIT_COLS.includes(col)) { await S.saveObligation({ ...ob, situation: col }); toast(t('cart.moved')); return done() }
    // Back to "to collect" or "late": clears the situation. A payment already recorded is undone from the payment itself.
    if (SIT_COLS.includes(ob.situation)) await S.saveObligation({ ...ob, situation: 'normal' })
    if (r.it.pay) return undoModal(r, done) // moved out of Paid by mistake: offer to undo that payment
    toast(t('cart.moved'))
    done()
  } catch (err) { toast(err.message) }
}

// Undo a payment marked by mistake: removes only that payment record (the rent, tenant and history stay).
// A Stripe payment is not refunded by this; it only stops showing as paid in the portal.
function undoModal(r, done) {
  if (!r?.it.pay) return done()
  const p = r.it.pay, online = /stripe/i.test(p.method || '')
  modal(`<h3>↩ ${esc(t('cart.undo_title'))}</h3>
    <p style="margin:0">${esc(r.it.ob.party || obTitle(r.it.ob))} · ${esc(r.it.inv?.address || '')}</p>
    <p class="muted" style="margin:0">${money(p.paid || r.it.amount)} · ${esc(p.method || t('pf.st_paid'))} · ${esc(when(p))}</p>
    <p class="muted" style="margin:0;font-size:13px">${esc(t('cart.undo_lead'))}${online ? ' ' + esc(t('cart.undo_stripe')) : ''}</p>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold" data-yes>${esc(t('cart.undo'))}</button></div>`, (box, close) => {
    box.querySelector('[data-yes]').onclick = async () => {
      try { await S.undoPayment(r.it); close(); toast(t('cart.undone')); done() } catch (err) { toast(err.message) }
    }
  })
}

function moveMenu(r, done) {
  if (!r) return
  modal(`<h3>${esc(r.it.ob.party || obTitle(r.it.ob))}</h3><p class="muted" style="margin:0">${esc(t('cart.move_to'))}</p>
    <div style="display:grid;gap:8px">${COLS.filter(c => c !== r.col).map(c => `<button class="btn" data-mv="${c}">${esc(t('cart.c_' + c))}</button>`).join('')}</div>`, (box, close) => {
    box.querySelectorAll('[data-mv]').forEach(b => b.onclick = async () => { close(); await moveTo(r, b.dataset.mv, done) })
  })
}

// One tenant or buyer: who, unit, monthly payment, balance, next payment, 12 months of history, reminders.
export function tenantModal(ob, done) {
  const acc = account(ob), inv = ob.invId ? S.inventory().find(v => v.id === ob.invId) : null
  const es = getLang() === 'es', canAdj = S.role?.() !== 'viewer'
  const again = () => tenantModal(S.obligations().find(o => o.id === ob.id) || ob, done)
  // "Mark received" opens the oldest month that still owes money (a late payment goes to the month it is for), else this month.
  const mon = i => new Date(i.period + 'T12:00:00').toLocaleDateString(es ? 'es-MX' : 'en-US', { month: 'short', year: 'numeric' })
  // Each adjustment shows on its month with an ✕ to remove it, so a wrong charge is fixed right here.
  const adjList = i => (i.adj?.length ? i.adj : S.adjFor(ob.id, i.period)).map(a => `<small class="adj-line ${S.adjCredit(a.kind) ? 'cr' : ''}">${esc(adjLine(a))}${canAdj && a.id ? ` <button type="button" class="x-del" data-rmadj="${esc(a.id)}" title="${esc(t('adj.remove'))}">✕</button>` : ''}</small>`).join('')
  const row = (i, ahead) => `<tr class="${ahead ? 'is-ahead' : ''}"><td>${esc(mon(i))}</td><td>${esc(date(i.due))}</td><td class="num">${money(i.amount)}${adjList(i)}</td><td class="num">${i.pay ? money(i.pay.paid) : ''}</td><td>${esc(i.pay?.method || '')}</td><td>${ahead && !i.pay ? `<span class="pill">${esc(t('adj.upcoming'))}</span>` : pill(i)}</td><td style="white-space:nowrap">${!ahead && canAdj && (!i.pay || i.pay.status === 'partial') && i.amount > 0 ? `<button class="btn sm gold" data-payp="${esc(i.period)}">${esc(t('adj.record'))}</button> ` : ''}${canAdj ? `<button class="btn sm ghost" data-adj="${esc(i.period)}">${esc(ahead ? t('adj.add_short') : t('adj.adjust'))}</button>` : ''}</td></tr>`
  const aheadAdj = acc.ahead.reduce((n, i) => n + S.adjFor(ob.id, i.period).length, 0), aheadOpen = aheadAdj > 0
  const payIt = [...acc.hist].reverse().find(i => i.due <= today() && i.amount > 0 && (!i.pay || i.pay.status === 'partial')) || acc.cur
  modal(`<h3>${esc(ob.party || t('cart.no_tenant'))}</h3>
    <p class="muted" style="margin:0">${esc(inv?.address || t('pf.company_bill'))}${ob.unit ? ' · ' + esc(t('pf.unit')) + ' ' + esc(ob.unit) : ''} · ${esc(obTitle(ob))}${ob.partyPhone ? ' · ' + esc(ob.partyPhone) : ''}</p>
    <div class="pf-kpis" style="margin:4px 0">
      <div class="pf-kpi"><small>${esc(t('cart.monthly'))}</small><b>${money(ob.amount)}</b><span class="muted">${esc(t('pf.due_day'))} ${esc(ob.dueDay || '')}</span></div>
      <div class="pf-kpi"><small>${esc(t('cart.balance'))}</small><b class="${acc.owed ? 'neg' : ''}">${money(acc.owed)}</b><span class="muted">${acc.late} ${esc(t('cart.months_late'))}</span></div>
      <div class="pf-kpi"><small>${esc(t('cart.next'))}</small><b style="font-size:18px">${acc.next ? esc(date(acc.next.due)) : '–'}</b><span class="muted">${acc.next ? money(acc.next.amount) + ' · ' : ''}${acc.lastPaid ? esc(t('cart.last_paid')) + ' ' + esc(date(acc.lastPaid.paidOn)) : ''}</span></div>
    </div>
    <div style="display:flex;align-items:center;gap:8px"><b style="font-size:14px">${esc(t('adj.history'))}</b><span class="sp" style="flex:1"></span>${canAdj ? `<button class="btn sm gold" data-addc>+ ${esc(t('adj.add_charge'))}</button>` : ''}</div>
    ${acc.ahead.length ? `<details class="ahead" ${aheadOpen ? 'open' : ''}><summary>${esc(t('adj.ahead').replace('{n}', acc.ahead.length))}${aheadAdj ? ` <span class="pill warn">${esc(t('adj.n').replace('{n}', aheadAdj))}</span>` : ''}</summary>
      <div class="tbl-wrap"><table class="seq-tbl"><tbody>${acc.ahead.map(i => row(i, true)).join('')}</tbody></table></div></details>` : ''}
    <div class="tbl-wrap" style="max-height:300px"><table class="seq-tbl"><thead><tr><th>${esc(t('cart.period'))}</th><th>${esc(t('pf.due'))}</th><th class="num">${esc(t('pf.amount'))}</th><th class="num">${esc(t('cart.paid'))}</th><th>${esc(t('pf.method'))}</th><th></th><th></th></tr></thead><tbody>
      ${acc.hist.map(i => row(i)).join('') || `<tr><td colspan="7" class="muted">${esc(t('cart.no_hist'))}</td></tr>`}
    </tbody></table></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      ${inv ? `<a class="btn ghost" href="#/home?id=${esc(inv.id)}${ob.unit ? '&u=' + encodeURIComponent(S.unitKey(ob.unit)) : ''}" data-close>${esc(t('hm.open'))}</a>` : ''}
      <button class="btn ghost" data-edit>${esc(t('seq.edit'))}</button>
      ${ob.partyPhone ? `<button class="btn ghost" data-rem>📱 ${esc(t('cart.send_rem'))}</button>` : ''}
      ${payIt ? `<button class="btn gold" data-pay>${esc(payIt.pay && payIt.pay.status !== 'partial' ? t('seq.edit') + ' · ' + t('pf.mark_received') : t('pf.mark_received'))}</button>` : ''}
    </div>`, (box, close) => {
    box.querySelector('[data-edit]').onclick = () => { close(); oblModal(ob, ob.invId, done) }
    box.querySelectorAll('[data-adj]').forEach(b => b.onclick = () => { close(); adjustModal(ob, b.dataset.adj, done, again) })
    box.querySelectorAll('[data-rmadj]').forEach(b => b.onclick = async e => {
      e.stopPropagation()
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('adj.sure'); return }
      try { await S.removeAdjustment(b.dataset.rmadj); toast(t('adj.removed')); close(); done?.(); again() } catch (err) { toast(err.message) }
    })
    box.querySelector('[data-addc]')?.addEventListener('click', () => { close(); adjustModal(ob, null, done, again) })
    box.querySelector('[data-pay]')?.addEventListener('click', () => { close(); payModal(payIt, done) })
    box.querySelectorAll('[data-payp]').forEach(b => b.onclick = () => { const i = acc.hist.find(h => h.period === b.dataset.payp); if (i) { close(); payModal(i, done) } })
    box.querySelector('[data-rem]')?.addEventListener('click', async () => {
      const it = acc.next || acc.cur, first = String(ob.party || '').split(/\s+/)[0]
      let url = ''; try { url = await S.payLink(ob) } catch { /* link is optional */ }
      const body = (acc.owed > 0 ? t('cart.rem_late') : t('cart.rem_due')).replace('{name}', first ? ' ' + first : '').replace('{what}', obTitle(ob)).replace('{amount}', money(acc.owed > 0 ? acc.owed : it?.amount || ob.amount)).replace('{date}', it ? date(it.due) : '').replace('{url}', url ? ' ' + url : '')
      try { await S.sendMessage({ parcelId: inv?.parcelId || null, channel: 'sms', to: ob.partyPhone, body }); toast(t('pay.sent')) } catch (err) { toast(err.message) }
    })
  }, { wide: true })
}

// One month of a rent or payment: change what is due that month, add charges (late fee, eviction, other) or
// credits (credit, discount, waive), each with a reason. The recurring amount and other months stay the same.
const adjLine = a => `${S.adjCredit(a.kind) ? '−' : a.kind === 'set' ? '=' : '+'}${money(a.amount)} ${t('adj.k_' + a.kind)}${a.reason ? ': ' + a.reason : ''}`
export function adjustModal(ob, period0, done, back) {
  const es = getLang() === 'es'
  const months = [...new Set([...monthsBack(12), ...monthsAhead(6), ...(period0 ? [period0] : [])])].sort().filter(p => S.applies(ob, p))
  let period = period0 && months.includes(period0) ? period0 : (months.filter(p => p <= S.monthStart()).find(p => { const it = S.periodItems(p).find(i => i.ob.id === ob.id); return it && (!it.pay || it.pay.status === 'partial') && it.amount > 0 }) || S.monthStart())
  const mon = p => new Date(p + 'T12:00:00').toLocaleDateString(es ? 'es-MX' : 'en-US', { month: 'long', year: 'numeric' })
  const paint = (box, close) => {
    const it = S.periodItems(period).find(i => i.ob.id === ob.id)
    const list = S.adjFor(ob.id, period), paid = it?.pay?.paid || 0
    box.innerHTML = `<h3>${esc(t('adj.title'))}</h3>
      <p class="muted" style="margin:0">${esc(ob.party || t('cart.no_tenant'))} · ${esc(obTitle(ob))} · ${esc(t('cart.monthly'))} ${money(ob.amount)}</p>
      <div class="f"><label>${esc(t('cart.period'))}</label><select data-per>${months.map(p => `<option value="${p}" ${p === period ? 'selected' : ''}>${esc(mon(p))}</option>`).join('')}</select></div>
      <div class="pf-kpis" style="margin:0">
        <div class="pf-kpi"><small>${esc(t('adj.base'))}</small><b>${money(ob.amount)}</b></div>
        <div class="pf-kpi"><small>${esc(t('adj.now_due'))}</small><b>${money(it?.amount ?? ob.amount)}</b><span class="muted">${paid ? esc(t('cart.paid')) + ' ' + money(paid) : ''}</span></div>
        <div class="pf-kpi"><small>${esc(t('adj.left'))}</small><b class="${(it?.amount ?? 0) - paid > 0 ? 'neg' : ''}">${money(Math.max(0, (it?.amount ?? ob.amount) - paid))}</b></div>
      </div>
      <div style="display:grid;gap:6px">${list.map(a => `<div class="kb-row" style="gap:8px"><span>${esc(adjLine(a))}</span><button class="x-del" data-rm="${esc(a.id)}" title="${esc(t('adj.remove'))}">✕</button></div>`).join('') || `<p class="muted" style="margin:0;font-size:13px">${esc(t('adj.none'))}</p>`}</div>
      <form class="form-grid" data-af>
        <div class="f"><label>${esc(t('adj.type'))}</label><select name="kind">${S.ADJ_KINDS.map(k => `<option value="${k}">${esc(t('adj.k_' + k))}</option>`).join('')}</select></div>
        <div class="f"><label data-amtl>${esc(t('pf.amount'))}</label><input name="amount" type="number" step="0.01" min="0" required></div>
        <p class="full adj-prev" data-prev></p>
        <div class="f full"><label>${esc(t('adj.reason'))}</label><input name="reason" maxlength="300" required placeholder="${esc(t('adj.reason_ph'))}"></div>
        <div class="full" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap"><button type="button" class="btn ghost" data-back>${esc(back ? t('adj.back') : t('adj.close'))}</button>${it && it.amount > 0 && (!it.pay || it.pay.status === 'partial') ? `<button type="button" class="btn" data-recp>💵 ${esc(t('adj.record_month'))}</button>` : ''}<button class="btn gold">${esc(t('adj.save'))}</button></div>
      </form>`
    box.querySelector('[data-per]').onchange = e => { period = e.target.value; paint(box, close) }
    box.querySelector('[data-back]').onclick = () => { close(); back?.() }
    box.querySelector('[data-recp]')?.addEventListener('click', () => { close(); payModal(it, () => { done?.(); back?.() }) })
    const f = box.querySelector('[data-af]')
    const hint = () => {
      const k = f.kind.value
      box.querySelector('[data-amtl]').textContent = k === 'set' ? t('adj.new_amount') : t('pf.amount')
      if (k === 'waive' && !f.amount.value) { const fees = list.filter(a => ['late_fee', 'eviction_fee', 'charge'].includes(a.kind)).reduce((x, a) => x + a.amount, 0); if (fees) f.amount.value = fees }
    }
    // Live preview: what this month will owe after the adjustment, before saving it.
    const prev = box.querySelector('[data-prev]')
    const preview = () => {
      const k = f.kind.value, a = Math.abs(+f.amount.value || 0), base = it?.amount ?? ob.amount
      if (!f.amount.value) { prev.textContent = ''; return }
      const nv = k === 'set' ? a : Math.max(0, base + (S.adjCredit(k) ? -a : a))
      prev.innerHTML = `${esc(t('adj.preview').replace('{m}', mon(period)))} <b>${money(nv)}</b>${k === 'set' ? ` <span class="neg">${esc(t('adj.set_warn'))}</span>` : ''}`
    }
    f.kind.onchange = () => { hint(); preview() }
    f.amount.oninput = preview
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('adj.sure'); return }
      try { await S.removeAdjustment(b.dataset.rm); toast(t('adj.removed')); paint(box, close); done?.() } catch (err) { toast(err.message) }
    })
    f.onsubmit = async e => {
      e.preventDefault(); const btn = f.querySelector('button.gold'); btn.disabled = true
      try { await S.addAdjustment({ obId: ob.id, period, kind: f.kind.value, amount: f.amount.value, reason: f.reason.value }); toast(t('adj.saved')); paint(box, close); done?.() }
      catch (err) { toast(err.message); btn.disabled = false }
    }
  }
  modal('', (box, close) => paint(box, close))
}

// To pay / To collect as a board, same layout as the Payments board: Due, Paid, Late, Closed.
// Last month to next month; drag to Paid to record it, out of Paid to undo, to Closed to end it.
const MCOLS = ['due', 'paid', 'late', 'closed']
function moneyBoard(el) {
  const dir = finDir(), td = today(), mo = new Date(Date.now() + 31 * 86400e3).toISOString().slice(0, 10), back = new Date(Date.now() - 31 * 86400e3).toISOString().slice(0, 10)
  const cur = S.monthStart(), d0 = new Date(), prev = S.monthStart(new Date(d0.getFullYear(), d0.getMonth() - 1, 1)), next = S.monthStart(new Date(d0.getFullYear(), d0.getMonth() + 1, 1))
  const all = [...S.periodItems(prev), ...S.periodItems(cur), ...S.periodItems(next)].filter(i => i.ob.dir === dir && i.ob.active !== false)
  const colOfM = i => {
    if (i.pay && i.pay.status !== 'partial') return i.pay.paidOn && i.pay.paidOn >= back ? 'paid' : null
    if (i.status === 'waived') return null
    if (i.status === 'late' || (i.pay?.status === 'partial' && i.due < td)) return 'late'
    return i.due <= mo ? 'due' : null
  }
  const rows = all.map(it => ({ it, col: colOfM(it) })).filter(r => r.col)
  S.obligations().filter(o => o.dir === dir && o.active === false).forEach(ob => rows.push({ it: { ob, inv: ob.invId ? S.inventory().find(v => v.id === ob.invId) || null : null, period: '', due: '', amount: ob.amount, status: 'closed' }, col: 'closed' }))
  const key = r => r.it.ob.id + '|' + (r.it.period || '')
  const tot = c => rows.filter(r => r.col === c).sort((a, b) => String(a.it.due).localeCompare(String(b.it.due)))
  const sumC = c => tot(c).reduce((a, r) => a + (c === 'paid' ? (r.it.pay?.paid || 0) : Math.max(0, r.it.amount - (r.it.pay?.paid || 0))), 0)
  const card = r => {
    const { it } = r, link = dir === 'out' && r.col !== 'paid' && r.col !== 'closed' ? linkFor(it.ob) : ''
    return `<article class="kb-card" draggable="true" data-k="${esc(key(r))}">
      <b>${esc(it.ob.party || obTitle(it.ob))}</b>
      <small>${esc(obTitle(it.ob))} · ${esc(it.inv?.address || t('pf.company_bill'))}${it.ob.unit ? ' · ' + esc(t('pf.unit')) + ' ' + esc(it.ob.unit) : ''}</small>
      <div class="kb-row"><span>${it.due ? esc(date(it.due)) : esc(t('cart.monthly'))}</span><b>${money(r.col === 'paid' ? it.pay.paid : it.amount)}</b></div>
      ${it.pay?.status === 'partial' ? `<div class="kb-row neg"><span>${esc(t('adj.left'))}</span><b>${money(it.amount - it.pay.paid)}</b></div>` : ''}
      ${r.col === 'paid' ? `<div class="kb-row ok"><span>${esc(it.pay.method || t('pf.st_paid'))}</span><span>${esc(when(it.pay))}</span></div>` : ''}
      ${it.adj?.length ? `<div class="kb-row dim"><span>${esc(t('adj.n').replace('{n}', it.adj.length))}</span></div>` : ''}
      <div class="kb-foot">${r.col === 'closed' ? `<span class="pill">${esc(t('cart.c_closed'))}</span>` : pill(it)}${it.ob.autopay || it.ob.stripeAutopay ? '<span title="Autopay">🔁</span>' : ''}${link ? `<a class="btn sm gold" href="${esc(link)}" target="_blank" rel="noopener noreferrer" data-plink>${esc(t('fin.pay'))} ↗</a>` : ''}${it.pay ? `<button class="btn sm ghost kb-undo" data-undo>↩ ${esc(t('cart.undo'))}</button>` : ''}</div>
    </article>`
  }
  el.innerHTML = `
  <div class="pf-month fade-in"><div class="seg-mini"><button data-dir="out" class="${dir === 'out' ? 'on' : ''}">${esc(t('fin.to_pay'))}</button><button data-dir="in" class="${dir === 'in' ? 'on' : ''}">${esc(t('fin.to_collect'))}</button></div>
    <div class="seg-mini"><button data-fm="board" class="on">${esc(t('fb.board'))}</button><button data-fm="list">${esc(t('fb.list'))}</button></div>
    <span class="sp"></span><button class="btn sm gold" data-bill>+ ${esc(dir === 'in' ? t('pf.add_item') : t('fin.add_bill'))}</button></div>
  <div class="pf-kpis fade-in">${MCOLS.slice(0, 3).map(c => `<div class="pf-kpi"><small>${esc(t('cart.c_' + c + (c === 'due' ? '2' : '')))}</small><b class="${c === 'late' && sumC(c) ? 'neg' : ''}">${money(sumC(c))}</b><span class="muted">${tot(c).length} ${esc(t('fin.items'))}</span></div>`).join('')}</div>
  <p class="muted fade-in" style="margin:0 0 10px;font-size:13px">${esc(t('fb.hint'))}</p>
  <div class="kb fade-in">${MCOLS.map(c => `<section class="kb-col" data-col="${c}"><header><b>${esc(t('cart.c_' + c + (c === 'due' ? '2' : '')))}</b><span class="count">${tot(c).length}</span></header><div class="kb-list">${tot(c).map(card).join('') || `<p class="kb-empty">${esc(t('cart.empty'))}</p>`}</div></section>`).join('')}</div>`
  const redo = () => moneyBoard(el)
  el.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => { setFinDir(b.dataset.dir); redo() })
  el.querySelector('[data-fm="list"]').onclick = () => { finMode = 'list'; financeView(el); el.addEventListener('finmode', e => { finMode = e.detail; moneyBoard(el) }, { once: true }) }
  el.querySelector('[data-bill]').onclick = () => oblModal(null, dir === 'in' ? S.inventory()[0]?.id || null : null, redo, dir === 'in' ? { kind: 'rent', freq: 'monthly' } : null)
  const find = k => rows.find(r => key(r) === k)
  const move = async (r, col) => {
    if (!r || r.col === col) return
    const ob = r.it.ob
    try {
      if (col === 'closed') {
        if (!(await confirmBox(t('cart.close_q').replace('{x}', ob.party || obTitle(ob)), t('cart.close_yes')))) return
        await S.saveObligation({ ...ob, active: false }); toast(t('cart.closed_ok')); return redo()
      }
      if (r.col === 'closed') { await S.saveObligation({ ...ob, active: true }); toast(t('cart.reopened')); return redo() }
      if (col === 'paid') return payModal(r.it, redo)
      if (r.it.pay) return undoModal(r, redo)
      toast(t('fb.auto_col')); redo()
    } catch (err) { toast(err.message) }
  }
  el.querySelectorAll('.kb-card').forEach(c => {
    c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.dataset.k); c.classList.add('dragging') })
    c.addEventListener('dragend', () => c.classList.remove('dragging'))
    c.addEventListener('click', e => {
      if (e.target.closest('[data-plink]')) return
      const r = find(c.dataset.k); if (!r) return
      if (e.target.closest('[data-undo]')) { e.stopPropagation(); return undoModal(r, redo) }
      if (r.col === 'closed') return oblModal(r.it.ob, r.it.ob.invId, redo)
      if (dir === 'in') return tenantModal(r.it.ob, redo)
      payModal(r.it, redo)
    })
    let tm; c.addEventListener('touchstart', () => { tm = setTimeout(() => {
      const r = find(c.dataset.k); if (!r) return
      modal(`<h3>${esc(r.it.ob.party || obTitle(r.it.ob))}</h3><p class="muted" style="margin:0">${esc(t('cart.move_to'))}</p><div style="display:grid;gap:8px">${MCOLS.filter(x => x !== r.col).map(x => `<button class="btn" data-mv="${x}">${esc(t('cart.c_' + x + (x === 'due' ? '2' : '')))}</button>`).join('')}</div>`, (box, close) => box.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { close(); move(r, b.dataset.mv) }))
    }, 550) }, { passive: true }); c.addEventListener('touchend', () => clearTimeout(tm)); c.addEventListener('touchmove', () => clearTimeout(tm))
  })
  el.querySelectorAll('.kb-col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over') })
    col.addEventListener('dragleave', () => col.classList.remove('over'))
    col.addEventListener('drop', e => { e.preventDefault(); col.classList.remove('over'); move(find(e.dataTransfer.getData('text/plain')), col.dataset.col) })
  })
}
