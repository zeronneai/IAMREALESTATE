// Numbers of each home: our loan, the wrap with the buyer, cash invested and liens. Same columns as the client's sheet.
// What is typed here wins. Empty fields show what the portal already knows (payments, statements).
import { t } from '../i18n.js'
import * as S from '../store.js'
import { esc, date, modal, toast, icon, liveSearch, toCSV, download } from '../ui.js'
import { addrKey } from '../cats.js'

const usd = n => (n == null || n === '' ? '' : (n < 0 ? '-$' : '$') + Math.abs(+n).toLocaleString('en-US', { minimumFractionDigits: Math.round(+n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 }))
const canEdit = () => S.role?.() !== 'viewer'
const F = [ // key, label, type, group
  ['owed', 'money', 'our'], ['monthly', 'money', 'our'], ['rate', 'pct', 'our'], ['lender', 'text', 'our'], ['balloonDate', 'date', 'our'], ['balloonAmount', 'money', 'our'],
  ['buyer', 'text', 'wrap'], ['wrapBalance', 'money', 'wrap'], ['wrapPayment', 'money', 'wrap'], ['wrapRate', 'pct', 'wrap'], ['wrapBalloonDate', 'date', 'wrap'], ['wrapBalloonAmount', 'money', 'wrap'], ['payStatus', 'text', 'wrap'],
  ['cashInvested', 'money', 'more'], ['liens', 'text', 'more'], ['notes', 'text', 'more'],
]
const has = x => x != null && x !== ''
const show = (type, x) => (!has(x) ? '' : type === 'money' ? usd(x) : type === 'pct' ? +x + '%' : type === 'date' ? date(x) : String(x))

// What the portal already knows about a home.
function known(v) {
  const obs = S.obligations().filter(o => o.invId === v.id && o.active !== false && o.freq !== 'once')
  const morts = obs.filter(o => o.kind === 'mortgage'), wraps = obs.filter(o => ['wrap', 'loan'].includes(o.kind) && o.dir === 'in' && S.tenancy(o) === 'current')
  const st = (v.statements || []).at(-1), m = v.mortgage, sum = l => (l.length ? Math.round(l.reduce((a, o) => a + (+o.amount || 0), 0) * 100) / 100 : null)
  const ids = new Set(wraps.map(o => o.id)), late = wraps.length ? S.homeCharges(v.id, 0).filter(c => ids.has(c.ob.id) && c.state === 'overdue').reduce((a, c) => a + c.balance, 0) : 0
  return {
    owed: st?.balance || null, monthly: sum(morts) ?? (m?.payment ? (+m.payment || 0) + (+m.escrow || 0) : null), rate: m?.rate || st?.rate || null, lender: [...new Set(morts.map(o => o.party).filter(Boolean))].join(', ') || m?.lender || '',
    buyer: wraps.map(o => o.party).filter(Boolean).join(', '), wrapPayment: sum(wraps), payStatus: wraps.length ? (late > 0 ? `${t('nb.late')} ${usd(late)}` : t('nb.ok')) : '', late: late > 0,
  }
}
export function facts(v) {
  const own = S.homeNumbers(v.id) || {}, k = known(v), out = { own, k }
  for (const [f] of F) out[f] = has(own[f]) ? own[f] : k[f] ?? null
  out.cash = has(out.wrapPayment) && has(out.monthly) ? Math.round((out.wrapPayment - out.monthly) * 100) / 100 : null
  return out
}

// ---------- tab inside a home
export function numbersTab(el, v, redo) {
  const n = facts(v)
  const row = ([f, type]) => { const mism = has(n.own[f]) && has(n.k[f]) && ['money', 'pct'].includes(type) && Math.abs(n.own[f] - n.k[f]) > 0.01
    return `<div class="nb-r"><dt>${esc(t('nb.' + f))}</dt><dd class="${f === 'payStatus' && !has(n.own[f]) && n.k.late ? 'neg' : ''}">${esc(show(type, n[f])) || `<span class="dim">${esc(t('nb.empty'))}</span>`}${mism ? `<small>${esc(t('nb.differs').replace('{x}', show(type, n.k[f])))}</small>` : ''}</dd></div>` }
  const g = k => F.filter(x => x[2] === k).map(row).join('')
  el.innerHTML = `<div class="hm-top"><h2>${esc(t('hm.t_numbers'))}</h2>${canEdit() ? `<button class="btn gold" data-ed>${esc(t('seq.edit'))}</button>` : ''}</div>
  <div class="nb-g"><section class="card"><h3>${esc(t('nb.g_our'))}</h3><dl>${g('our')}</dl></section>
    <section class="card"><h3>${esc(t('nb.g_wrap'))}</h3><dl>${g('wrap')}</dl></section>
    <section class="card"><h3>${esc(t('nb.g_more'))}</h3><dl><div class="nb-r"><dt>${esc(t('nb.cash'))}</dt><dd class="${n.cash < 0 ? 'neg' : n.cash > 0 ? 'pos' : ''}">${has(n.cash) ? usd(n.cash) : `<span class="dim">${esc(t('nb.empty'))}</span>`}<small>${esc(t('nb.cash_how'))}</small></dd></div>${g('more')}</dl></section></div>`
  el.querySelector('[data-ed]')?.addEventListener('click', () => edit(v, redo))
}
function edit(v, redo) {
  const n = facts(v)
  const f = ([k, type]) => `<div class="f ${['liens', 'notes'].includes(k) ? 'full' : ''}"><label>${esc(t('nb.' + k))}</label><input name="${k}" ${type === 'date' ? 'type="date"' : type === 'text' ? 'maxlength="500"' : 'type="number" step="0.001" min="0"'} value="${esc(n.own[k] ?? '')}" placeholder="${esc(has(n.k[k]) ? show(type, n.k[k]) : type === 'pct' ? '%' : type === 'money' ? '$' : '')}"></div>`
  modal(`<h3>${esc(t('hm.t_numbers'))}</h3><p class="muted" style="margin:0">${esc(v.address)} · ${esc(t('nb.hint'))}</p>
    <form class="form-grid" data-nf>${['our', 'wrap', 'more'].map(g => `<h4 class="full" style="margin:8px 0 0">${esc(t('nb.g_' + g))}</h4>${F.filter(x => x[2] === g).map(f).join('')}`).join('')}
    <div class="full hm-foot"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('org.save'))}</button></div></form>`, (box, close) => {
    box.querySelector('[data-nf]').onsubmit = async e => { e.preventDefault(); const b = e.target.querySelector('.gold'); b.disabled = true; try { await S.saveHomeNumbers(v.id, Object.fromEntries(new FormData(e.target))); close(); toast(t('org.saved')); redo() } catch (err) { b.disabled = false; toast(err.message) } }
  }, { wide: true })
}

// ---------- all homes together, in the order of the sheet
const COLS = [['owed', 'money'], ['monthly', 'money'], ['rate', 'pct'], ['wrapBalance', 'money'], ['wrapPayment', 'money'], ['wrapRate', 'pct'], ['cash', 'money'], ['payStatus', 'text'], ['balloonDate', 'date'], ['wrapBalloonDate', 'date'], ['cashInvested', 'money'], ['lender', 'text'], ['buyer', 'text'], ['liens', 'text']]
const SUM = ['owed', 'monthly', 'wrapBalance', 'wrapPayment', 'cash', 'cashInvested']
export function numbersTable(el) {
  const rows = S.inventory().filter(v => v.status !== 'sold').map(v => ({ v, n: facts(v) })).sort((a, b) => a.v.address.localeCompare(b.v.address, 'en', { numeric: true }))
  const total = k => rows.reduce((a, r) => a + (+r.n[k] || 0), 0)
  const bal = (n, k) => { const a = k === 'balloonDate' ? n.balloonAmount : k === 'wrapBalloonDate' ? n.wrapBalloonAmount : null; return has(a) ? `<small class="dim">${usd(a)}</small>` : '' }
  el.innerHTML = `<div class="hm-top" style="margin-bottom:12px"><label class="hm-search">${icon('search')}<input type="search" data-nq placeholder="${esc(t('nb.search'))}" aria-label="${esc(t('nb.search'))}"></label>
    <div class="hm-acts">${canEdit() ? `<button class="btn" data-imp>${icon('upload')}${esc(t('nb.import'))}</button>` : ''}<button class="btn ghost" data-csv>${esc(t('hm.export'))}</button></div></div>
  <div class="card" style="padding:0"><div class="tbl-wrap nb-wrap"><table class="seq-tbl nb-t"><thead><tr><th>${esc(t('nb.home'))}</th>${COLS.map(([k, ty]) => `<th class="${['money', 'pct'].includes(ty) ? 'num' : ''}">${esc(t('nb.' + k))}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(({ v, n }) => `<tr data-h="${esc(v.id)}" data-find="${esc([v.address, v.zip, n.lender, n.buyer, n.liens, n.payStatus].join(' ').toLowerCase())}"><td><a href="#/home?id=${esc(v.id)}&tab=numbers"><b>${esc(v.address)}</b></a></td>${COLS.map(([k, ty]) => `<td class="${['money', 'pct'].includes(ty) ? 'num' : ''} ${(k === 'cash' && n.cash < 0) || (k === 'payStatus' && !has(n.own.payStatus) && n.k.late) ? 'neg' : ''}">${esc(show(ty, n[k]))}${bal(n, k)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="15" class="muted">${esc(t('nb.none'))}</td></tr>`}</tbody>
    <tfoot><tr><th>${esc(t('hm.total'))}</th>${COLS.map(([k]) => `<th class="num">${SUM.includes(k) ? usd(total(k)) : ''}</th>`).join('')}</tr></tfoot></table></div></div>`
  liveSearch(el.querySelector('[data-nq]'), el, '[data-find]')
  el.querySelector('[data-nq]').addEventListener('input', e => { el.querySelector('tfoot').hidden = !!e.target.value.trim() }) // the total is for all homes
  el.querySelectorAll('[data-h]').forEach(r => r.onclick = e => { if (!e.target.closest('a')) location.hash = `#/home?id=${r.dataset.h}&tab=numbers` })
  el.querySelector('[data-csv]').onclick = () => download('property-numbers.csv', toCSV([['Property Address', "What's Owed", 'Monthly', 'Interest Rate', 'Wrap Balance', 'Wrap Payment', 'Wrap Interest', 'Wrap Cash Flow', 'Payment Status', 'Our Balloon', 'Wrap Balloon', 'Cash Invested', 'Lender', 'Buyer', 'Liens', 'Our Balloon Amount', 'Wrap Balloon Amount'], ...rows.map(({ v, n }) => [v.address, ...COLS.map(([k]) => n[k] ?? ''), n.balloonAmount ?? '', n.wrapBalloonAmount ?? ''])]))
  el.querySelector('[data-imp]')?.addEventListener('click', () => importer(() => numbersTable(el)))
}

// ---------- copy and paste from the sheet: matched by address and reviewed before saving
const HEAD = [['address', /address|property/], ['wrapBalloonAmount', /wrap ball?oo?n amount/], ['balloonAmount', /(our )?ball?oo?n amount/], ['wrapBalloonDate', /wrap ball?oo?n/], ['balloonDate', /ball?oo?n/], ['wrapBalance', /wrap bal/], ['wrapPayment', /wrap pay/], ['wrapRate', /wrap (int|rate)/], ['skip', /cash ?flow/], ['owed', /owed/], ['monthly', /monthly/], ['rate', /interest|rate/], ['payStatus', /status/], ['cashInvested', /cash invest/], ['lender', /lender/], ['buyer', /buyer/], ['liens', /lien/], ['notes', /note/]]
const TYPE = Object.fromEntries(F.map(([k, ty]) => [k, ty]))
function clean(k, raw) {
  const s = String(raw ?? '').trim(); if (!s || /^(n\/?a|none|-)$/i.test(s) && k !== 'liens') return null
  if (TYPE[k] === 'text') return s.slice(0, 500)
  if (TYPE[k] === 'date') { const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/), iso = s.match(/^\d{4}-\d{2}-\d{2}$/) ? s : m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : ''; return iso && !isNaN(new Date(iso + 'T12:00:00')) && new Date(iso + 'T12:00:00').toISOString().slice(0, 10) === iso ? iso : undefined }
  const x = Number(s.replace(/[$,%\s]/g, '')); return Number.isFinite(x) && x >= 0 ? x : undefined
}
export function readSheet(text) {
  const rows = text.replace(/\r/g, '').split('\n').map(l => l.split('\t').map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"')))
  const hi = rows.findIndex(r => r.some(c => /address/i.test(c || ''))); if (hi < 0 || rows[hi].length < 2) return null
  const used = new Set(), cols = rows[hi].map(h => { const x = String(h || '').toLowerCase().trim(), k = x && HEAD.find(([key, re]) => re.test(x) && !used.has(key))?.[0]; if (k) used.add(k); return k })
  const homes = S.inventory().filter(v => v.status !== 'sold')
  return rows.slice(hi + 1).map(r => {
    const o = { bad: [], vals: {} }; r.forEach((c, i) => { const k = cols[i]; if (k === 'address') o.address = String(c || '').trim(); else if (k && k !== 'skip') { const x = clean(k, c); if (x === undefined) o.bad.push(`${t('nb.' + k)}: ${c}`); else if (x !== null) o.vals[k] = x } })
    if (!o.address) return null
    const l = homes.filter(v => addrKey(v.address) === addrKey(o.address)); o.home = l.length === 1 ? l[0] : null; return o
  }).filter(Boolean)
}
function importer(done) {
  modal(`<h3>${esc(t('nb.import'))}</h3><p class="muted" style="margin:0">${esc(t('nb.imp_lead'))}</p>
    <textarea data-tx rows="7" style="width:100%;resize:vertical" placeholder="${esc(t('nb.imp_ph'))}" aria-label="${esc(t('nb.import'))}"></textarea><div data-pv></div>
    <div class="hm-foot"><button class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold" data-sv disabled>${esc(t('org.save'))}</button></div>`, (box, close) => {
    const tx = box.querySelector('[data-tx]'), pv = box.querySelector('[data-pv]'), sv = box.querySelector('[data-sv]'); let ok = []
    tx.oninput = () => {
      const l = tx.value.trim() ? readSheet(tx.value) : []; ok = (l || []).filter(r => r.home && Object.keys(r.vals).length); sv.disabled = !ok.length
      pv.innerHTML = l === null ? `<p class="neg">${esc(t('nb.imp_head'))}</p>` : l.map(r => { const old = r.home && S.homeNumbers(r.home.id); return `<div class="nb-pv"><b>${esc(r.address)}</b> <span class="${r.home ? 'pos' : 'neg'}">${esc(r.home ? '✓ ' + r.home.address : t('nb.imp_no'))}</span>
        <small>${Object.entries(r.vals).map(([k, x]) => `${esc(t('nb.' + k))}: ${esc(show(TYPE[k], x))}${old && has(old[k]) && String(old[k]) !== String(x) ? ` <span class="neg">(${esc(t('nb.was'))} ${esc(show(TYPE[k], old[k]))})</span>` : ''}`).join(' · ') || esc(t('nb.empty'))}</small>${r.bad.length ? `<small class="neg">${esc(t('nb.imp_bad'))}: ${esc(r.bad.join(', '))}</small>` : ''}</div>` }).join('')
    }
    sv.onclick = async () => { sv.disabled = true; try { for (const r of ok) await S.saveHomeNumbers(r.home.id, { ...(S.homeNumbers(r.home.id) || {}), ...r.vals }); close(); toast(t('nb.imp_ok').replace('{n}', ok.length)); done() } catch (err) { sv.disabled = false; toast(err.message) } }
  }, { wide: true })
}
