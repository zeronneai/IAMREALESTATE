// Cartera: Inventory and Finance in one place.
// Tabs: payments board (drag and drop like the HighLevel pipelines), homes, this month, to pay / to collect, mortgages.
import { t, getLang } from '../i18n.js'
import * as S from '../store.js'
import { esc, money, date, toast, modal } from '../ui.js'
import { portfolioView, financeView, payModal, oblModal, obTitle, pill } from './portfolio.js'
import { inventoryView } from './inventory.js'
import { mortgages } from './mortgages.js'

let tab = 'board'
// Paid date, with the time when it came in by Stripe (exact moment from the payment record).
const when = pay => {
  const es = getLang() === 'es'
  if (/stripe/i.test(pay.method) && pay.at) return new Date(pay.at).toLocaleString(es ? 'es-MX' : 'en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' })
  return pay.paidOn ? date(pay.paidOn) : ''
}
const TABS = ['board', 'homes', 'month', 'money', 'mortgages']
const COLS = ['due', 'late', 'paid', 'payment_plan', 'eviction', 'vacant']
const SIT_COLS = ['payment_plan', 'eviction', 'vacant']
const today = () => new Date().toISOString().slice(0, 10)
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
  return { hist, cur, owed, late, lastPaid, next }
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

export function carteraView(el) {
  watchPayments(el)
  el.innerHTML = `<div class="cart-tabs fade-in">${TABS.map(k => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${esc(t('cart.t_' + k))}</button>`).join('')}</div><div data-body></div>`
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; carteraView(el) })
  const body = el.querySelector('[data-body]')
  if (tab === 'homes') return inventoryView(body)
  if (tab === 'month') return portfolioView(body)
  if (tab === 'money') return financeView(body)
  if (tab === 'mortgages') return mortgages(body)
  board(body)
}

function board(el) {
  const items = S.periodItems(S.monthStart()).filter(i => i.ob.dir === 'in' && i.ob.active !== false)
  const rows = items.map(it => { const acc = account(it.ob); return { it, acc, col: colOf(it, acc) } })
  const tot = c => rows.filter(r => r.col === c)
  const owedAll = rows.reduce((a, r) => a + r.acc.owed, 0)
  const got = rows.reduce((a, r) => a + (r.it.pay?.paid || 0), 0), exp = rows.reduce((a, r) => a + r.it.amount, 0)
  const card = r => {
    const { it, acc } = r
    return `<article class="kb-card" draggable="true" data-ob="${esc(it.ob.id)}">
      <b>${esc(it.ob.party || t('cart.no_tenant'))}</b>
      <small>${esc(it.inv?.address || t('pf.company_bill'))}${it.ob.unit ? ' · ' + esc(t('pf.unit')) + ' ' + esc(it.ob.unit) : ''}</small>
      <div class="kb-row"><span>${esc(obTitle(it.ob))}</span><b>${money(it.amount)}</b></div>
      ${acc.owed > 0 ? `<div class="kb-row neg"><span>${esc(t('cart.balance'))}</span><b>${money(acc.owed)}</b></div>` : ''}
      ${it.pay && it.pay.status !== 'partial' ? `<div class="kb-row ok"><span>${/stripe/i.test(it.pay.method) ? '💳 ' + esc(t('cart.paid_online')) : esc(it.pay.method || t('pf.st_paid'))}</span><span>${esc(when(it.pay))}</span></div>` : ''}
      <div class="kb-row dim"><span>${esc(t('cart.next'))}</span><span>${acc.next ? esc(date(acc.next.due)) : '–'}</span></div>
      <div class="kb-foot">${pill(it)}${it.ob.stripeAutopay ? '<span title="Autopay">🔁</span>' : ''}${it.ob.partyPhone ? '<span title="Text reminders">📱</span>' : ''}${it.pay ? `<button class="btn sm ghost kb-undo" data-undo title="${esc(t('cart.undo_tip'))}">↩ ${esc(t('cart.undo'))}</button>` : ''}</div>
    </article>`
  }
  el.innerHTML = `
  <div class="pf-kpis fade-in">
    <div class="pf-kpi"><small>${esc(t('cart.k_collected'))}</small><b>${money(got)}</b><span class="muted">${esc(t('pf.of'))} ${money(exp)}</span><div class="pf-bar"><i style="width:${exp ? Math.min(100, got / exp * 100) : 0}%"></i></div></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_owed'))}</small><b class="${owedAll ? 'neg' : ''}">${money(owedAll)}</b><span class="muted">${tot('late').length} ${esc(t('cart.k_people_late'))}</span></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_plan'))}</small><b>${tot('payment_plan').length}</b><span class="muted">${tot('eviction').length} ${esc(t('pf.s_eviction').toLowerCase())}</span></div>
    <div class="pf-kpi"><small>${esc(t('cart.k_vacant'))}</small><b>${tot('vacant').length}</b><span class="muted">${esc(t('cart.k_vacant_s'))}</span></div>
  </div>
  <p class="muted fade-in" style="margin:0 0 10px;font-size:13px">${esc(t('cart.hint'))}</p>
  <div class="kb fade-in">${COLS.map(c => `<section class="kb-col" data-col="${c}"><header><b>${esc(t('cart.c_' + c))}</b><span class="count">${tot(c).length}</span></header><div class="kb-list">${tot(c).map(card).join('') || `<p class="kb-empty">${esc(t('cart.empty'))}</p>`}</div></section>`).join('')}</div>`

  const find = id => rows.find(r => r.it.ob.id === id)
  el.querySelectorAll('.kb-card').forEach(c => {
    c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.dataset.ob); c.classList.add('dragging') })
    c.addEventListener('dragend', () => c.classList.remove('dragging'))
    c.addEventListener('click', e => { if (e.target.closest('[data-undo]')) return; tenantModal(find(c.dataset.ob).it.ob, () => board(el)) })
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
  const es = getLang() === 'es'
  modal(`<h3>${esc(ob.party || t('cart.no_tenant'))}</h3>
    <p class="muted" style="margin:0">${esc(inv?.address || t('pf.company_bill'))}${ob.unit ? ' · ' + esc(t('pf.unit')) + ' ' + esc(ob.unit) : ''} · ${esc(obTitle(ob))}${ob.partyPhone ? ' · ' + esc(ob.partyPhone) : ''}</p>
    <div class="pf-kpis" style="margin:4px 0">
      <div class="pf-kpi"><small>${esc(t('cart.monthly'))}</small><b>${money(ob.amount)}</b><span class="muted">${esc(t('pf.due_day'))} ${esc(ob.dueDay || '')}</span></div>
      <div class="pf-kpi"><small>${esc(t('cart.balance'))}</small><b class="${acc.owed ? 'neg' : ''}">${money(acc.owed)}</b><span class="muted">${acc.late} ${esc(t('cart.months_late'))}</span></div>
      <div class="pf-kpi"><small>${esc(t('cart.next'))}</small><b style="font-size:18px">${acc.next ? esc(date(acc.next.due)) : '–'}</b><span class="muted">${acc.lastPaid ? esc(t('cart.last_paid')) + ' ' + esc(date(acc.lastPaid.paidOn)) : ''}</span></div>
    </div>
    <div class="tbl-wrap" style="max-height:260px"><table class="seq-tbl"><thead><tr><th>${esc(t('cart.period'))}</th><th>${esc(t('pf.due'))}</th><th class="num">${esc(t('pf.amount'))}</th><th class="num">${esc(t('cart.paid'))}</th><th>${esc(t('pf.method'))}</th><th></th></tr></thead><tbody>
      ${acc.hist.map(i => `<tr><td>${esc(new Date(i.period + 'T12:00:00').toLocaleDateString(es ? 'es-MX' : 'en-US', { month: 'short', year: 'numeric' }))}</td><td>${esc(date(i.due))}</td><td class="num">${money(i.amount)}</td><td class="num">${i.pay ? money(i.pay.paid) : ''}</td><td>${esc(i.pay?.method || '')}</td><td>${pill(i)}</td></tr>`).join('') || `<tr><td colspan="6" class="muted">${esc(t('cart.no_hist'))}</td></tr>`}
    </tbody></table></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <button class="btn ghost" data-edit>${esc(t('seq.edit'))}</button>
      ${ob.partyPhone ? `<button class="btn ghost" data-rem>📱 ${esc(t('cart.send_rem'))}</button>` : ''}
      ${acc.cur ? `<button class="btn gold" data-pay>${esc(acc.cur.pay ? t('seq.edit') + ' · ' + t('pf.mark_received') : t('pf.mark_received'))}</button>` : ''}
    </div>`, (box, close) => {
    box.querySelector('[data-edit]').onclick = () => { close(); oblModal(ob, ob.invId, done) }
    box.querySelector('[data-pay]')?.addEventListener('click', () => { close(); payModal(acc.cur, done) })
    box.querySelector('[data-rem]')?.addEventListener('click', async () => {
      const it = acc.next || acc.cur, first = String(ob.party || '').split(/\s+/)[0]
      let url = ''; try { url = await S.payLink(ob) } catch { /* link is optional */ }
      const body = (acc.owed > 0 ? t('cart.rem_late') : t('cart.rem_due')).replace('{name}', first ? ' ' + first : '').replace('{what}', obTitle(ob)).replace('{amount}', money(acc.owed > 0 ? acc.owed : it?.amount || ob.amount)).replace('{date}', it ? date(it.due) : '').replace('{url}', url ? ' ' + url : '')
      try { await S.sendMessage({ parcelId: inv?.parcelId || null, channel: 'sms', to: ob.partyPhone, body }); toast(t('pay.sent')) } catch (err) { toast(err.message) }
    })
  })
}
