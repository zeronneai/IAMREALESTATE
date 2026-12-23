// One page per home: every charge as a card (month, total, paid, balance), the ledger, and its documents.
import { t, getLang } from '../i18n.js'
import * as S from '../store.js'
import { esc, date, modal, toast, icon, photoUrl, confirmBox, toCSV, download } from '../ui.js'
import { obTitle, payModal } from './portfolio.js'
import { adjustModal } from './cartera.js'
import { editInventory } from './inventory.js'

const usd = n => (n < 0 ? '-$' : '$') + Math.abs(+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const today = () => new Date().toISOString().slice(0, 10)
const canEdit = () => S.role?.() !== 'viewer'
const who = o => [o.party, o.unit ? (/^#/.test(o.unit) ? o.unit : '#' + o.unit) : ''].filter(Boolean).join(' · ')
const keyOf = o => `${o.party || ''}|${o.unit || ''}`
const isRent = c => ['rent', 'wrap', 'loan'].includes(c.ob.kind)
const titleOf = c => obTitle(c.ob) + (c.hasFee ? ' + ' + t('adj.k_late_fee') : '')
const CLS = { paid: 'ok', overdue: 'bad', unpaid: '', waived: '' }
const badge = c => `<span class="hm-badge ${CLS[c.state]}">${esc(t('hm.s_' + c.state))}</span>`
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const has = (text, q) => norm(q).split(/\s+/).filter(Boolean).every(w => norm(text).includes(w))

let st = null
const fresh = id => ({ id, tab: 'charges', mode: 'cards', from: '', to: '', q: '', kind: 'all', who: '', ahead: false, dq: '', folder: null })

export function homeView(el, q = {}) {
  if (q.id && (!st || st.id !== q.id)) st = fresh(q.id)
  if (q.tab && st) st.tab = q.tab === 'documents' ? 'documents' : 'charges'
  const v = st && S.inventory().find(x => x.id === st.id)
  if (!v) { el.innerHTML = `<div class="card"><p class="muted">${esc(t('hm.none'))}</p><a class="btn" href="#/cartera?tab=homes">← ${esc(t('hm.back'))}</a></div>`; return }
  const redo = () => homeView(el)
  const p = v.parcelId && S.parcel(v.parcelId)
  const cover = v.listing?.photos?.[0] || (p && !p.demo ? photoUrl(p, 'street', 240, 240, true) : !v.demo && v.address ? photoUrl({ address: v.address, zip: v.zip, city: 'El Paso', state: 'TX' }, 'street', 240, 240, true) : '')
  const facts = S.homeFacts(v), nd = S.docs(v.id).length
  el.innerHTML = `
  <div class="hm-crumb"><a href="#/cartera?tab=homes">${esc(t('cart.t_homes'))}</a> <span>›</span> <b>${esc(v.address)}</b></div>
  <div class="card hm-head">
    ${cover ? `<img src="${esc(cover)}" alt="" onerror="this.remove()">` : ''}
    <div class="hm-id"><h2>${esc(v.address)}${v.zip ? ', ' + esc(v.zip) : ''}</h2>
      <p><span class="pill">${esc(t('is.' + v.status))}</span>${facts.tenant ? `<span>${esc(facts.tenant)}</span>` : ''}${facts.rent ? `<span>${usd(facts.rent)} / ${esc(t('hm.month'))}</span>` : ''}</p></div>
    ${canEdit() ? `<button class="btn sm ghost" data-edit>${esc(t('hm.edit_home'))}</button>` : ''}
  </div>
  <div class="hm-tabs" role="tablist">${['charges', 'documents'].map(k => `<button role="tab" aria-selected="${st.tab === k}" class="${st.tab === k ? 'on' : ''}" data-ht="${k}">${esc(t('hm.t_' + k))}${k === 'documents' && nd ? ` <i>${nd}</i>` : ''}</button>`).join('')}</div>
  <div data-hb></div>`
  el.querySelectorAll('[data-ht]').forEach(b => b.onclick = () => { st.tab = b.dataset.ht; redo() })
  el.querySelector('[data-edit]')?.addEventListener('click', () => editInventory(v, redo))
  const body = el.querySelector('[data-hb]')
  st.tab === 'documents' ? documents(body, v, redo) : charges(body, v, redo)
}

// ---------- charges ----------
function charges(el, v, redo) {
  const all = S.homeCharges(v.id, st.ahead ? 6 : 1)
  const soon = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10)
  const people = new Map(); S.obligations().filter(o => o.invId === v.id && o.dir === 'in').forEach(o => { if (who(o)) people.set(keyOf(o), who(o)) })
  if (st.who && !people.has(st.who)) st.who = ''
  const mine = all.filter(c => !st.who || keyOf(c.ob) === st.who)
  const due = mine.filter(c => c.due <= soon).reduce((a, c) => a + c.balance, 0)
  el.innerHTML = `
  <div class="hm-top"><div><h2>${esc(t('hm.t_charges'))}</h2><p class="muted">${esc(t('hm.due30'))}: <b>${usd(due)}</b></p></div>
    <div class="hm-acts">${canEdit() ? `<button class="btn" data-addp>${esc(t('hm.add_payment'))}</button><button class="btn gold" data-addc>${icon('plus')}${esc(t('hm.add_charge'))}</button>` : ''}<button class="btn ghost" data-csv>${esc(t('hm.export'))}</button></div></div>
  <div class="card hm-box">
    <div class="hm-filters">
      <label class="hm-search">${icon('search')}<input type="search" data-q value="${esc(st.q)}" placeholder="${esc(t('hm.search_charges'))}" aria-label="${esc(t('hm.search_charges'))}"></label>
      <label class="hm-d"><span>${esc(t('hm.from'))}</span><input type="date" data-from value="${esc(st.from)}"></label>
      <label class="hm-d"><span>${esc(t('hm.to'))}</span><input type="date" data-to value="${esc(st.to)}"></label>
      <span class="sp"></span>
      <div class="seg-mini"><button data-mode="cards" class="${st.mode === 'cards' ? 'on' : ''}">${esc(t('hm.t_charges'))}</button><button data-mode="ledger" class="${st.mode === 'ledger' ? 'on' : ''}">${esc(t('hm.ledger'))}</button></div>
    </div>
    <div class="hm-opts">
      ${people.size > 1 ? `<select data-who aria-label="${esc(t('pf.tenant'))}"><option value="">${esc(t('hm.all_tenants'))}</option>${[...people].map(([k, n]) => `<option value="${esc(k)}" ${st.who === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
      <label class="chk"><input type="radio" name="hmk" value="all" ${st.kind === 'all' ? 'checked' : ''}> ${esc(t('hm.show_all'))}</label>
      <label class="chk"><input type="radio" name="hmk" value="rent" ${st.kind === 'rent' ? 'checked' : ''}> ${esc(t('hm.show_rent'))}</label>
      <label class="chk"><input type="checkbox" data-ahead ${st.ahead ? 'checked' : ''}> ${esc(t('hm.ahead'))}</label>
    </div>
    <div data-list></div>
  </div>`
  const list = el.querySelector('[data-list]')
  const hit = c => (st.kind === 'all' || isRent(c)) && (!st.from || c.due >= st.from) && (!st.to || c.due <= st.to)
    && (!st.q || has([titleOf(c), c.ob.party, c.ob.unit, c.due, date(c.due), new Date(c.due + 'T12:00:00').toLocaleDateString(getLang() === 'es' ? 'es-MX' : 'en-US', { month: 'long', year: 'numeric' }), c.total.toFixed(2), usd(c.total), c.paid.toFixed(2), t('hm.s_' + c.state), c.pay?.method, c.pay?.reference, c.pay?.notes, c.ob.notes, ...c.adj.map(a => a.reason)].join(' '), st.q))
  const paint = () => {
    const rows = mine.filter(hit)
    list.innerHTML = !rows.length ? `<p class="hm-empty">${esc(t(mine.length ? 'hm.no_match' : 'hm.no_charges'))}</p>` : st.mode === 'ledger' ? ledger(rows) : `<div class="hm-cards">${rows.map(c => `<button class="hm-card" data-c="${esc(c.ob.id)}|${c.period}">
      <span class="hm-ct"><b>${esc(titleOf(c))}</b>${badge(c)}</span>
      <small>${esc(date(c.due))}</small>${!st.who && people.size > 1 && who(c.ob) ? `<small class="hm-who">${esc(who(c.ob))}</small>` : ''}
      <span class="hm-r"><span>${esc(t('hm.total'))}</span><span>${usd(c.total)}</span></span>
      <span class="hm-r"><span>${esc(t('cart.paid'))}</span><span>${usd(c.paid)}</span></span>
      <span class="hm-r t ${c.balance > 0 && c.state === 'overdue' ? 'neg' : ''}"><span>${esc(t('cart.balance'))}</span><span>${usd(c.balance)}</span></span></button>`).join('')}</div>`
    list.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { const c = mine.find(x => `${x.ob.id}|${x.period}` === b.dataset.c); if (c) detail(c, v, redo) })
  }
  paint()
  el.querySelector('[data-q]').oninput = e => { st.q = e.target.value; paint() }
  el.querySelector('[data-from]').onchange = e => { st.from = e.target.value; paint() }
  el.querySelector('[data-to]').onchange = e => { st.to = e.target.value; paint() }
  el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { st.mode = b.dataset.mode; redo() })
  el.querySelectorAll('[name=hmk]').forEach(r => r.onchange = () => { st.kind = r.value; paint() })
  el.querySelector('[data-ahead]').onchange = e => { st.ahead = e.target.checked; redo() }
  el.querySelector('[data-who]')?.addEventListener('change', e => { st.who = e.target.value; redo() })
  el.querySelector('[data-addc]')?.addEventListener('click', () => chargeForm(v, people, redo))
  el.querySelector('[data-addp]')?.addEventListener('click', () => pickCharge(all.filter(c => c.balance > 0 && (!st.who || keyOf(c.ob) === st.who)), redo))
  el.querySelector('[data-csv]').onclick = () => download(`${v.address.replace(/[^\w]+/g, '-')}-charges.csv`, toCSV([['Due date', 'Charge', 'Tenant', 'Total', 'Paid', 'Balance', 'Status', 'Paid on', 'Method'], ...mine.filter(hit).map(c => [c.due, titleOf(c), who(c.ob), c.total.toFixed(2), c.paid.toFixed(2), c.balance.toFixed(2), c.state, c.pay?.paidOn || '', c.pay?.method || ''])]))
}

// Charges and payments in date order with the running balance (newest on top).
function ledger(rows) {
  const ev = []
  for (const c of rows) {
    ev.push({ d: c.due, k: 0, what: titleOf(c), who: who(c.ob), amt: c.total })
    let got = 0
    for (const e of S.payEntries(c.pay)) { got += e.amount; ev.push({ d: e.on || c.pay.paidOn || c.due, k: 1, what: `${t('hm.payment')} · ${obTitle(c.ob)}`, who: e.method, amt: -e.amount }) }
    const rest = Math.round((c.total - c.balance - got) * 100) / 100 // late fee paid with it, or waived
    if (Math.abs(rest) > 0.01) ev.push({ d: c.pay?.paidOn || c.due, k: 1, what: c.state === 'waived' ? t('hm.s_waived') : rest > 0 ? t('pf.late_fee') : t('hm.over'), who: '', amt: -rest })
  }
  ev.sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k)
  let bal = 0; ev.forEach(e => { bal = Math.round((bal + e.amt) * 100) / 100; e.bal = bal })
  return `<div class="tbl-wrap"><table class="seq-tbl hm-led"><thead><tr><th>${esc(t('hm.date'))}</th><th>${esc(t('hm.desc'))}</th><th class="num">${esc(t('hm.charge'))}</th><th class="num">${esc(t('hm.payment'))}</th><th class="num">${esc(t('cart.balance'))}</th></tr></thead><tbody>${ev.reverse().map(e => `<tr><td>${esc(date(e.d))}</td><td>${esc(e.what)}${e.who ? `<small class="dim">${esc(e.who)}</small>` : ''}</td><td class="num">${e.k ? '' : usd(e.amt)}</td><td class="num ok">${e.k ? usd(-e.amt) : ''}</td><td class="num">${usd(e.bal)}</td></tr>`).join('')}</tbody></table></div>`
}

function pickCharge(list, redo) {
  if (!list.length) return toast(t('hm.all_paid'))
  if (list.length === 1) return payModal(list[0], redo)
  modal(`<h3>${esc(t('hm.add_payment'))}</h3><p class="muted" style="margin:0">${esc(t('hm.pick'))}</p>
    <div class="hm-pick">${list.map((c, i) => `<button data-i="${i}"><span><b>${esc(titleOf(c))}</b><small>${esc(date(c.due))}${who(c.ob) ? ' · ' + esc(who(c.ob)) : ''}</small></span>${badge(c)}<b>${usd(c.balance)}</b></button>`).join('')}</div>`, (box, close) => {
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { close(); payModal(list[+b.dataset.i], redo) })
  })
}

const chargeFields = c => `
  <div class="f full"><label>${esc(t('hm.desc'))}</label><input name="label" list="hmKinds" maxlength="120" required value="${esc(c.label || '')}" placeholder="${esc(t('hm.desc_ph'))}"><datalist id="hmKinds">${t('hm.kinds').split('|').map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
  <div class="f"><label>${esc(t('pf.amount'))}</label><input name="amount" type="number" step="0.01" min="0.01" required value="${esc(c.amount || '')}" placeholder="$"></div>
  <div class="f"><label>${esc(t('pf.due_date'))}</label><input name="dueDate" type="date" required value="${esc(c.dueDate || today())}"></div>`

function chargeForm(v, people, redo) {
  modal(`<h3>${esc(t('hm.add_charge'))}</h3><p class="muted" style="margin:0">${esc(v.address)} · ${esc(t('hm.charge_lead'))}</p>
    <form class="form-grid" data-cf>${chargeFields({})}
      ${people.size ? `<div class="f full"><label>${esc(t('pf.tenant'))}</label><select name="who">${[...people].map(([k, n]) => `<option value="${esc(k)}" ${st.who === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>` : `<div class="f full"><label>${esc(t('pf.tenant'))}</label><input name="party" value="${esc(v.tenant || '')}"></div>`}
      <div class="f full"><label>${esc(t('d.notes'))}</label><input name="notes" maxlength="300"></div>
      <div class="full hm-foot"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('hm.save_charge'))}</button></div></form>`, (box, close) => {
    const f = box.querySelector('[data-cf]')
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector('.gold'); b.disabled = true
      const x = Object.fromEntries(new FormData(f)), [party, unit] = x.who != null ? x.who.split('|') : [x.party, '']
      try { await S.saveCharge({ invId: v.id, party, unit, label: x.label.trim(), amount: x.amount, dueDate: x.dueDate, notes: x.notes }); close(); toast(t('hm.charge_saved')); redo() } catch (err) { b.disabled = false; toast(err.message) }
    }
  })
}

// One charge: what it is, its late fees or credits, every payment and what is left.
function detail(c, v, redo) {
  const once = c.ob.freq === 'once', ed = canEdit(), pays = S.payEntries(c.pay)
  const again = () => { redo(); const n = S.homeCharges(v.id, 6).find(x => x.ob.id === c.ob.id && (once || x.period === c.period)); if (n) detail(n, v, redo) }
  const fee = c.pay?.lateFee || 0
  let left = c.total - (fee && c.paid > pays.reduce((a, x) => a + x.amount, 0) + 0.01 ? fee : 0)
  modal(`<h3>${esc(titleOf(c))} ${badge(c)}</h3>
    <p class="muted" style="margin:0">${esc(v.address)}${who(c.ob) ? ' · ' + esc(who(c.ob)) : ''} · ${esc(t('pf.due'))} ${esc(date(c.due))}</p>
    ${once && ed ? `<form class="form-grid" data-ef>${chargeFields({ label: obTitle(c.ob), amount: c.ob.amount, dueDate: c.due })}
      <div class="full hm-foot"><button type="button" class="btn ghost danger" data-del>${esc(t('hm.del_charge'))}</button><span class="sp"></span><button class="btn">${esc(t('org.save'))}</button></div></form>` : `<div class="hm-r big"><span>${esc(t('adj.base'))}</span><b>${usd(c.ob.amount)}</b></div>`}
    ${c.adj.length ? `<div>${c.adj.map(a => `<div class="hm-r"><span>${esc(t('adj.k_' + a.kind))}${a.reason ? ' · ' + esc(a.reason) : ''}</span><span>${a.kind === 'set' ? '=' : S.adjCredit(a.kind) ? '-' : '+'}${usd(a.amount)}${ed ? ` <button class="x-del" data-rm="${esc(a.id)}" title="${esc(t('adj.remove'))}">✕</button>` : ''}</span></div>`).join('')}</div>` : ''}
    ${ed ? `<div><button class="btn sm ghost" data-adj>+ ${esc(t('hm.adjust'))}</button></div>` : ''}
    <div class="hm-bal ${c.balance > 0 ? (c.state === 'overdue' ? 'bad' : 'open') : 'ok'}"><span>${esc(t('hm.balance_left'))}</span><b>${usd(c.balance)}</b></div>
    <div class="hm-top" style="margin:0"><h4>${esc(t('hm.payments'))}</h4>${ed && c.balance > 0 ? `<button class="btn sm gold" data-pay>+ ${esc(t('hm.add_payment'))}</button>` : ed && c.pay ? `<button class="btn sm ghost" data-pay>${esc(t('hm.edit_payment'))}</button>` : ''}</div>
    ${pays.length ? `<div class="tbl-wrap"><table class="seq-tbl"><thead><tr><th class="num">${esc(t('hm.amount_paid'))}</th><th>${esc(t('pf.paid_on'))}</th><th>${esc(t('pf.method'))}</th><th class="num">${esc(t('hm.balance_left'))}</th></tr></thead><tbody>${pays.map(x => { left -= x.amount; return `<tr><td class="num"><b>${usd(x.amount)}</b></td><td>${x.on ? esc(date(x.on)) : ''}</td><td>${esc(x.method || '')}</td><td class="num">${usd(Math.max(0, left))}</td></tr>` }).join('')}</tbody></table></div>` : `<p class="muted" style="margin:0">${esc(t('hm.no_pays'))}</p>`}
    ${c.pay?.reference ? `<p class="muted" style="margin:0;font-size:13px">${esc(t('pf.reference'))}: ${esc(c.pay.reference)}</p>` : ''}`, (box, close) => {
    box.querySelector('[data-pay]')?.addEventListener('click', () => { close(); payModal(c, again) })
    box.querySelector('[data-adj]')?.addEventListener('click', () => { close(); adjustModal(c.ob, c.period, null, again) })
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('adj.sure'); return }
      try { await S.removeAdjustment(b.dataset.rm); toast(t('adj.removed')); close(); again() } catch (err) { toast(err.message) }
    })
    box.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!(await confirmBox(t(c.pay ? 'hm.del_q_paid' : 'hm.del_q').replace('{x}', obTitle(c.ob)), t('hm.del_charge')))) return
      try { await S.deleteObligation(c.ob.id); close(); toast(t('hm.charge_gone')); redo() } catch (err) { toast(err.message) }
    })
    const f = box.querySelector('[data-ef]')
    if (f) f.onsubmit = async e => {
      e.preventDefault(); const x = Object.fromEntries(new FormData(f))
      try { await S.saveCharge({ ...x, id: c.ob.id, invId: v.id, party: c.ob.party, unit: c.ob.unit, label: x.label.trim() }); close(); toast(t('hm.charge_saved')); again() } catch (err) { toast(err.message) }
    }
  }, { wide: true })
}

// ---------- documents ----------
const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
const FOLDERS = () => t('hm.folders').split('|')
function documents(el, v, redo) {
  const all = S.docs(v.id), folders = [...new Set(all.map(d => d.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  if (st.folder && !folders.includes(st.folder)) st.folder = null
  const ed = canEdit()
  el.innerHTML = `
  <div class="hm-top"><h2>${esc(t('hm.t_documents'))}</h2></div>
  <div class="card hm-box">
    <div class="hm-filters"><label class="hm-search">${icon('search')}<input type="search" data-dq value="${esc(st.dq)}" placeholder="${esc(t('hm.search_docs'))}" aria-label="${esc(t('hm.search_docs'))}"></label></div>
    ${folders.length ? `<div class="chips"><button class="chip ${!st.folder ? 'on' : ''}" data-fo="">${esc(t('f.all'))} · ${all.length}</button>${folders.map(f => `<button class="chip ${st.folder === f ? 'on' : ''}" data-fo="${esc(f)}">📁 ${esc(f)} · ${all.filter(d => d.folder === f).length}</button>`).join('')}</div>` : ''}
    ${ed ? `<div class="hm-up"><label class="f"><span>${esc(t('hm.folder'))}</span><input data-nf list="hmFo" maxlength="80" value="${esc(st.folder || '')}" placeholder="${esc(t('hm.folder_ph'))}"><datalist id="hmFo">${[...new Set([...folders, ...FOLDERS()])].map(f => `<option value="${esc(f)}">`).join('')}</datalist></label>
      <label class="drop" data-drop tabindex="0">${icon('upload')}<div><b>${esc(t('hm.drop'))}</b></div><p>${esc(t('hm.drop_s'))}</p><input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" multiple hidden data-file></label></div>` : ''}
    <div data-dl></div>
  </div>`
  const dl = el.querySelector('[data-dl]')
  const paint = () => {
    const rows = all.filter(d => (!st.folder || d.folder === st.folder) && (!st.dq || has(`${d.name} ${d.folder} ${date(d.at.slice(0, 10))}`, st.dq)))
    dl.innerHTML = rows.length ? rows.map(d => `<div class="hm-doc"><button class="hm-dn" data-open="${esc(d.id)}"><span class="hm-ext">${esc((d.name.split('.').pop() || '').slice(0, 4).toUpperCase())}</span><span><b>${esc(d.name)}</b><small>${d.folder ? '📁 ' + esc(d.folder) + ' · ' : ''}${esc(date(d.at.slice(0, 10)))} · ${size(d.size)}</small></span></button>
      <button class="btn sm ghost" data-dw="${esc(d.id)}">${esc(t('hm.download'))}</button>${ed ? `<button class="btn sm ghost" data-ren="${esc(d.id)}">${esc(t('hm.rename'))}</button><button class="btn sm ghost danger" data-rmd="${esc(d.id)}">${esc(t('org.delete'))}</button>` : ''}</div>`).join('') : `<p class="hm-empty">${esc(t(all.length ? 'hm.no_match' : 'hm.no_docs'))}</p>`
    const doc = id => all.find(d => d.id === id)
    // The tab opens on the click itself (a tab opened later is blocked by the browser), then gets the private link.
    dl.querySelectorAll('[data-open]').forEach(b => b.onclick = async () => { const w = window.open('', '_blank'); try { const u = await S.docUrl(doc(b.dataset.open)); if (w) { w.opener = null; w.location = u } else location.href = u } catch (err) { w?.close(); toast(err.message) } })
    dl.querySelectorAll('[data-dw]').forEach(b => b.onclick = async () => { const d = doc(b.dataset.dw); try { const a = document.createElement('a'); a.href = await S.docUrl(d, true); a.download = d.name; a.click() } catch (err) { toast(err.message) } })
    dl.querySelectorAll('[data-rmd]').forEach(b => b.onclick = async () => { const d = doc(b.dataset.rmd); if (!(await confirmBox(t('hm.del_doc_q').replace('{x}', d.name), t('org.delete')))) return; try { await S.removeDoc(d.id); toast(t('org.deleted')); redo() } catch (err) { toast(err.message) } })
    dl.querySelectorAll('[data-ren]').forEach(b => b.onclick = () => { const d = doc(b.dataset.ren); modal(`<h3>${esc(t('hm.rename'))}</h3><form class="form-grid" data-rf><div class="f full"><label>${esc(t('hm.name'))}</label><input name="name" required maxlength="200" value="${esc(d.name)}"></div><div class="f full"><label>${esc(t('hm.folder'))}</label><input name="folder" maxlength="80" list="hmFo" value="${esc(d.folder)}"></div><div class="full hm-foot"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('org.save'))}</button></div></form>`, (box, close) => { box.querySelector('form').onsubmit = async e => { e.preventDefault(); try { await S.updateDoc(d.id, Object.fromEntries(new FormData(e.target))); close(); redo() } catch (err) { toast(err.message) } } }) })
  }
  paint()
  el.querySelector('[data-dq]').oninput = e => { st.dq = e.target.value; paint() }
  el.querySelectorAll('[data-fo]').forEach(b => b.onclick = () => { st.folder = b.dataset.fo || null; redo() })
  const drop = el.querySelector('[data-drop]'), file = el.querySelector('[data-file]')
  if (!drop) return
  const send = async files => {
    const l = [...files]; if (!l.length) return
    const folder = el.querySelector('[data-nf]').value, title = drop.querySelector('b'); let ok = 0; const bad = []
    drop.classList.add('busy')
    for (const [i, f] of l.entries()) { title.textContent = `${t('hm.uploading')} ${i + 1} / ${l.length}`; try { await S.addDoc(v.id, f, folder); ok++ } catch (err) { bad.push(`${f.name}: ${err.message}`) } }
    toast([ok ? t('hm.uploaded').replace('{n}', ok) : '', ...bad].filter(Boolean).join(' · ')); redo()
  }
  file.onchange = () => send(file.files)
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click() } }
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); send(e.dataTransfer.files) }
}
