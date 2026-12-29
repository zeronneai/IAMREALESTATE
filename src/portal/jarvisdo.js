// Jarvis at work: runs what the AI asks for (jarvistools.js) with the same functions the screens use.
// - What can be undone is done right away and shown with an Undo button.
// - What leaves the portal (texts, emails, calls, the website, texts to the team), payments and big changes are
//   prepared as a card: the person confirms with one click.
import { getLang, t } from './i18n.js'
import * as S from './store.js'
import * as DNC from './dnc.js'
import { computeAlerts, alertsText } from './alerts.js'
import { facts } from './views/numbers.js'
import { READ } from './jarvistools.js'

const tr = (en, es) => (getLang() === 'es' ? es : en)
const usd = v => '$' + (+v || 0).toLocaleString('en-US', { minimumFractionDigits: +v % 1 ? 2 : 0, maximumFractionDigits: 2 })
export const money = usd
const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const SKIP = new Set('st street dr drive ave avenue rd road ln lane pl place ct court blvd boulevard way cir circle el paso tx texas la las los de del casa house home property propiedad the on in at en unit unidad'.split(' '))
const wordsOf = q => { const w = norm(q).split(' ').filter(Boolean), k = w.filter(x => !SKIP.has(x) && !/^79\d{3}$/.test(x)); return k.length ? k : w }
const hit = (w, ...f) => { const h = norm(f.join(' ')).split(' '); return w.length > 0 && w.every(x => h.some(y => (/^\d{1,5}$/.test(x) ? y === x : y.startsWith(x)))) }
const phoneKey = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : '' }
const e164 = v => { const k = phoneKey(v); return k ? '+1' + k : String(v || '').trim() }
const ymd = v => (/^\d{4}-\d\d-\d\d$/.test(v || '') ? v : null)
const monthOf = v => (/^\d{4}-\d\d/.test(v || '') ? v.slice(0, 7) + '-01' : S.monthStart())
const monthName = m => new Date(m + 'T12:00:00').toLocaleDateString(getLang() === 'es' ? 'es-MX' : 'en-US', { month: 'long', year: 'numeric' })
const cut = (o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && v !== false && !(Array.isArray(v) && !v.length))))
const leftOf = i => Math.max(0, Math.round((i.amount - (i.pay?.paid || 0)) * 100) / 100)
class Miss extends Error {}
const need = (v, what) => { if (!v) throw new Miss(what); return v }

// ---------- short refs: p12, h3... (real ids never go to the AI, so it can not make one up)
const ids = new Map(), refs = new Map(); let seq = 0
const ref = (k, id) => { const key = `${k}:${id}`; if (!ids.has(key)) { const r = k + ++seq; ids.set(key, r); refs.set(r, key) } return ids.get(key) }
const raw = (r, k) => { const key = String(r || '').includes(':') ? String(r) : refs.get(String(r || '').trim().toLowerCase()); return key && key.startsWith(k + ':') ? key.slice(k.length + 1) : null }
const solid = x => (Array.isArray(x) ? x.map(solid) : typeof x === 'string' && refs.has(x) ? refs.get(x) : x)
const P = r => need(S.parcel(raw(r, 'p')), 'property ref not found, use find first'), H = r => need(S.inventory().find(v => v.id === raw(r, 'h')), 'home ref not found, use find first'), O = r => need(S.obligations().find(o => o.id === raw(r, 'o')), 'payment ref (o#) not found, use find or list first')
const homeName = id => S.inventory().find(v => v.id === id)?.address || ''

// ---------- how each record reads
const propLine = p => cut({ ref: ref('p', p.id), address: p.address, zip: p.zip, stage: p.status, owner: p.owners?.map(o => o.name).join(', '), auction: p.foreclosure?.saleDate, value: p._d?.value, ours: !!S.inventoryFor(p.id) })
const homeLine = v => cut({ ref: ref('h', v.id), address: v.address, status: v.status, tenant: S.homeFacts(v).tenant, rent: S.homeFacts(v).rent })
const obLine = o => cut({ ref: ref('o', o.id), kind: o.kind, dir: o.dir, who: o.party, unit: o.unit, label: o.label, home: homeName(o.invId), amount: o.amount, freq: o.freq, due_day: o.dueDay, ends: o.endDate, when: S.tenancy(o), vacant: o.situation === 'vacant' })
const itemLine = i => cut({ ref: ref('o', i.ob.id), home: i.inv?.address, unit: i.ob.unit, who: i.ob.party, kind: i.ob.kind, label: i.ob.label, dir: i.ob.dir, due: i.due, amount: i.amount, paid: i.pay?.paid, status: i.status })
const personLine = p => cut({ ref: ref('c', p.id), name: p.name, phone: p.phone, email: p.email, kind: p.kind, stage: p.stage, do_not_contact: p.dnd })
const apptLine = a => cut({ ref: ref('a', a.id), title: a.title, kind: a.kind, start: new Date(a.start).toLocaleString('sv-SE').slice(0, 16), location: a.location, who: a.withName, phone: a.withPhone, assigned: a.assigned, status: a.status })
const convo = key => { const k = phoneKey(key); return S.threads().find(x => x.key === key || (k && [...x.peers].some(p => phoneKey(p) === k))) }
const knownPeople = new Map(), person = r => { const id = raw(r, 'c'); return need(S.people().find(p => p.id === id) || knownPeople.get(id), 'contact ref not found, use find first') }

// ---------- reading
async function find({ query }) {
  const w = wordsOf(query), k = phoneKey(query); await S.loadAppointments().catch(() => {})
  const ppl = await S.searchPeople(query); ppl.forEach(p => knownPeople.set(p.id, p))
  const top = (l, f, m = 12) => (l.length ? { found: l.length, rows: l.slice(0, m).map(f) } : undefined)
  return cut({
    properties: top(S.parcels().filter(p => hit(w, p.address, ...(p.owners || []).map(o => o.name)) || (k && (p.contacts || []).some(c => phoneKey(c.value) === k))), propLine),
    homes: top(S.inventory().filter(v => hit(w, v.address, v.tenant)), homeLine),
    payments: top(S.obligations().filter(o => o.active !== false && !S.isWebPayment(o) && (hit(w, o.party, o.unit, o.label, homeName(o.invId)) || (k && phoneKey(o.partyPhone) === k))), obLine, 30),
    contacts: top(ppl, personLine), appointments: top(S.appointments().filter(a => hit(w, a.title, a.withName, a.location)), apptLine, 6),
    documents: top(S.docs().filter(d => hit(w, d.name, d.folder, homeName(d.invId))), d => ({ ref: ref('d', d.id), name: d.name, folder: d.folder, home: homeName(d.invId) }), 10),
  })
}
function get({ ref: r }) {
  const p = S.parcel(raw(r, 'p'))
  if (p) return cut({ ...propLine(p), city: p.city, loan_balance_est: p._d?.mortgageBal, equity_pct: p._d?.equityPct, taxes_owed: p._d?.taxDue, score: p._score, lender: p.foreclosure?.mortgagee, liens: (p.liens || []).map(l => `${l.type} ${l.holder || ''} ${l.amount || ''} ${l.recorded || ''}`), phones: (p.contacts || []).map(c => c.value + (c.dnc || c.litigator || DNC.isDnc(c.value) ? ' (do not call)' : '')), tags: p.tags, tasks: (p.tasks || []).map(x => cut({ ref: ref('t', p.id + '/' + x.id), title: x.title, due: x.due, done: x.done })), history: (p.activities || []).slice(0, 8).map(a => `${String(a.at).slice(0, 10)} ${a.kind}: ${String(a.body).slice(0, 160)}`), notes: String(p.notes || '').slice(0, 700), home: S.inventoryFor(p.id) ? ref('h', S.inventoryFor(p.id).id) : '' })
  const v = S.inventory().find(x => x.id === raw(r, 'h'))
  if (v) { const f = facts(v), n = {}; for (const k in f) if (!['own', 'k'].includes(k)) n[k] = f[k]
    return cut({ ...homeLine(v), purchase_price: v.purchasePrice, arv: v.arv, list_price: v.listPrice, rehab: v.rehabActual, rehab_budget: v.rehabBudget, acquired: v.acquiredOn, on_website: v.published, notes: v.notes, numbers: cut(n), payments: S.obligations().filter(o => o.invId === v.id && o.active !== false).map(obLine), open_charges: S.homeCharges(v.id, 1).filter(c => c.balance > 0).slice(0, 25).map(c => cut({ ref: ref('o', c.ob.id), month: c.period?.slice(0, 7), who: c.ob.party, balance: c.balance, state: c.state })), statements: (v.statements || []).map(x => cut({ ref: ref('s', x.id), date: x.statementDate, due: x.dueDate, amount_due: x.amountDue, balance: x.balance, rate: x.rate, escrow: x.escrow, late_fee: x.lateFee, past_due: x.pastDue, paid: x.paid })), documents: S.docs(v.id).map(d => `${d.folder ? d.folder + '/' : ''}${d.name}`) }) }
  const o = S.obligations().find(x => x.id === raw(r, 'o'))
  if (o) { const n = new Date(); return cut({ ...obLine(o), phone: o.partyPhone, email: o.partyEmail, start: o.dueDate, grace_days: o.grace, autopay: o.autopay, text_reminders: o.remind, months: [-5, -4, -3, -2, -1, 0, 1].map(k => S.periodItems(S.monthStart(new Date(n.getFullYear(), n.getMonth() + k, 1))).find(i => i.ob.id === o.id)).filter(Boolean).map(i => cut({ month: i.period.slice(0, 7), amount: i.amount, paid: i.pay?.paid, on: i.pay?.paidOn, status: i.status, adjustments: i.adj.map(a => cut({ ref: ref('j', a.id), kind: a.kind, amount: a.amount, reason: a.reason })) })) }) }
  if (raw(r, 'c')) { const c = person(r); return cut({ ...personLine(c), notes: c.notes, tags: c.tags, value: c.value, source: c.source }) }
  const th = convo(r); if (th) return { with: [...th.peers].join(', '), property: th.parcelId ? ref('p', th.parcelId) : '', messages: th.items.slice(-25).map(m => `${m.at.slice(0, 16)} ${m.kind === 'call' ? 'call ' : ''}${m.dir === 'in' ? 'THEM' : 'US'}: ${String(m.body || '').slice(0, 400)}`) }
  throw new Miss('not found, use find first')
}
async function list({ what, month, status = 'open', dir, query, limit }) {
  const w = query ? wordsOf(query) : null, max = Math.min(120, +limit || 40), out = (l, f, extra = {}) => ({ total: l.length, ...extra, rows: l.slice(0, max).map(f) }), ok = (...f) => !w || hit(w, ...f), up = p => (p._d?.daysToSale >= 0 ? p._d.daysToSale : 9999)
  if (what === 'payments') {
    const m = monthOf(month), l = S.periodItems(m).filter(i => i.ob.situation !== 'vacant' && !S.isWebPayment(i.ob) && (!dir || i.ob.dir === dir) && ok(i.inv?.address, i.ob.party, i.ob.unit, i.ob.label, i.ob.kind) && (status === 'all' || (status === 'paid' ? ['paid', 'waived'].includes(i.status) : status === 'late' ? i.status === 'late' : !['paid', 'waived'].includes(i.status)))), sum = d => Math.round(l.filter(i => i.ob.dir === d).reduce((a, i) => a + (status === 'paid' ? i.pay?.paid || 0 : leftOf(i)), 0) * 100) / 100
    return out(l, itemLine, { month: m.slice(0, 7), money_in: sum('in'), money_out: sum('out'), note: 'late means nobody marked it as paid yet; it may have been paid' })
  }
  const ps = S.parcels().filter(p => p.status !== 'dead' && ok(p.address, ...(p.owners || []).map(o => o.name)))
  if (what === 'deals') return out(ps.filter(p => ['contacted', 'appointment', 'offer', 'under_contract'].includes(p.status)), propLine)
  if (what === 'foreclosures') return out(ps.filter(p => p.foreclosure && p._d?.daysToSale >= 0).sort((a, b) => up(a) - up(b)), p => ({ ...propLine(p), days_left: p._d.daysToSale, equity_pct: p._d.equityPct, score: p._score }))
  if (what === 'homes') return out(S.inventory().filter(v => ok(v.address, v.tenant, v.status)), homeLine)
  if (what === 'appointments') { await S.loadAppointments().catch(() => {}); return out(S.appointments().filter(a => ok(a.title, a.withName) && new Date(a.start) > Date.now() - 864e5).sort((a, b) => a.start.localeCompare(b.start)), apptLine) }
  if (what === 'tasks') return out(ps.flatMap(p => (p.tasks || []).filter(x => !x.done).map(x => ({ p, x }))), ({ p, x }) => cut({ ref: ref('t', p.id + '/' + x.id), title: x.title, due: x.due, property: p.address }))
  if (what === 'messages') return out(S.threads().filter(x => x.last.kind !== 'call'), x => cut({ phone: x.last.peer, property: x.parcelId ? S.parcel(x.parcelId)?.address : '', unread: x.unread, last: `${x.last.dir === 'in' ? 'THEM' : 'US'}: ${String(x.last.body || '').slice(0, 160)}`, at: x.last.at.slice(0, 16) }))
  if (what === 'calls') return out(S.voiceCalls().filter(c => ['phone', 'web', 'outbound'].includes(c.source)), c => cut({ ref: ref('k', c.id), phone: c.phone, name: c.name, at: String(c.at).slice(0, 16), reviewed: c.reviewed, interest: c.interest, summary: String(c.summary || '').slice(0, 220) }), { to_review: S.voiceCalls().filter(c => !c.reviewed && ['phone', 'web'].includes(c.source)).length })
  if (what === 'followups') return { sequences: S.sequences().map(q => cut({ ref: ref('q', q.id), name: q.name, steps: q.steps?.length, active: S.enrollments().filter(e => e.sequenceId === q.id && e.status === 'active').length })), running: S.enrollments().filter(e => e.status === 'active').slice(0, max).map(e => ({ property: ref('p', e.parcelId), address: S.parcel(e.parcelId)?.address, sequence: S.sequences().find(q => q.id === e.sequenceId)?.name })) }
  if (what === 'new_documents') return out(S.inboxDocs().filter(d => ['new', 'reading', 'ready', 'failed'].includes(d.status)), d => cut({ name: d.name, from: d.from, at: d.at.slice(0, 16), status: d.status === 'ready' ? 'read, waiting to be checked in Documents' : d.status, read: d.data?.documents?.map(x => cut({ kind: x.kind, summary: x.summary, address: x.property_address, unit: x.unit, loan: x.loan && cut(x.loan), lease: x.lease && cut(x.lease), bill: x.bill && cut(x.bill), unclear: x.unclear })) }))
  if (what === 'lists') return out(S.lists(), l => ({ ref: ref('l', l.id), name: l.name, properties: l.ids.length }))
  return { alerts: alertsText(computeAlerts()) || 'none' }
}

// ---------- changing. Each returns { text, undo } when done, or { ask, lines, btn } to confirm first (ok = already confirmed).
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k] ?? null]))
const chg = l => l.filter(Boolean).join(' · ')
const label = o => [homeName(o.invId), o.unit, o.party].filter(Boolean).join(' · ') || o.label || o.kind
const HOME = { address: 'address', zip: 'zip', status: 'status', purchase_price: 'purchasePrice', acquired_on: 'acquiredOn', rehab_budget: 'rehabBudget', rehab_spent: 'rehabActual', arv: 'arv', list_price: 'listPrice', sold_price: 'soldPrice', sold_on: 'soldOn', notes: 'notes' }
const NUMS = { owed: 'owed', rate: 'rate', lender: 'lender', balloon_date: 'balloonDate', balloon_amount: 'balloonAmount', buyer: 'buyer', wrap_balance: 'wrapBalance', wrap_payment: 'wrapPayment', wrap_rate: 'wrapRate', wrap_balloon_date: 'wrapBalloonDate', wrap_balloon_amount: 'wrapBalloonAmount', cash_invested: 'cashInvested', liens: 'liens' }
const DO = {
  async property(a, ok) {
    const p = P(a.ref), un = [], said = []
    if (a.inventory === false && S.inventoryFor(p.id)) {
      const v = S.inventoryFor(p.id), has = S.obligations().some(o => o.invId === v.id) || (v.statements || []).length || S.docs(v.id).length
      if (has && !ok) return { ask: tr(`Take ${p.address} out of Inventory?`, `¿Sacar ${p.address} del Inventario?`), lines: [tr('Its charges, statements and documents are deleted with it. This can not be undone.', 'Se borran también sus cargos, estados de cuenta y documentos. No se puede deshacer.')], btn: tr('Take it out', 'Sacarla'), danger: 1 }
      await S.deleteInventory(v.id); said.push(tr('out of Inventory', 'fuera del Inventario')); if (!has) un.push({ do: 'moveInv', id: p.id })
    }
    if (a.inventory === true) { if (S.inventoryFor(p.id)) said.push(tr('was already in Inventory', 'ya estaba en Inventario')); else { const v = need(await S.moveToInventory(p.id, {}), 'could not save'); said.push(tr('now in your Inventory', 'ya está en su Inventario')); un.push({ do: 'delInv', id: v.id }) } }
    const patch = {}; if (a.status && a.status !== p.status) patch.status = a.status; if (a.value > 0) patch.marketValue = a.value
    if (a.add_tags?.length || a.remove_tags?.length) patch.tags = [...new Set([...(p.tags || []), ...(a.add_tags || [])])].filter(x => !(a.remove_tags || []).includes(x))
    if (Object.keys(patch).length) { un.push({ do: 'parcel', id: p.id, patch: pick(p, Object.keys(patch)) }); if (patch.status) said.push(`${t('st.' + (p.status || 'new'))} → ${t('st.' + a.status)}`); if (patch.marketValue) said.push(tr('value ', 'valor ') + usd(a.value)); if (patch.tags) said.push(tr('tags updated', 'etiquetas actualizadas')); await S.updateParcel(p.id, patch) }
    if (a.add_note) { await S.addActivity(p.id, 'note', a.add_note.slice(0, 2000)); un.push({ do: 'activity', id: p.id, act: S.parcel(p.id).activities[0].id }); said.push(tr('note added', 'nota agregada')) }
    for (const [v, kind] of [[a.add_phone && e164(a.add_phone), 'phone'], [a.add_email, 'email']]) if (v) { if ((p.contacts || []).some(c => c.value === v)) { said.push(tr('contact was already there', 'el contacto ya estaba')); continue } await S.addContacts(p.id, [{ kind, value: v, phoneType: kind === 'phone' ? 'mobile' : null, dnc: false, litigator: false, confidence: null, provider: 'team' }]); un.push({ do: 'contactOff', id: p.id, value: v }); said.push(tr('contact added', 'contacto agregado')) }
    for (const [v, dnc] of [[a.do_not_call_phone, true], [a.allow_phone, false]]) if (v) { const c = need((p.contacts || []).find(c => phoneKey(c.value) === phoneKey(v)), 'that phone is not on this property'); un.push({ do: 'flag', id: p.id, value: c.value, dnc: !!c.dnc }); await S.setContactFlag(p.id, c.value, { dnc }); said.push(dnc ? tr('marked do not call', 'marcado no llamar') : tr('can be called', 'se puede llamar')) }
    need(said.length, 'nothing to change'); return { text: `${p.address}: ${chg(said)}`, undo: un.reverse() }
  },
  async task(a) {
    if (a.action === 'add') { const p = P(a.property), title = need((a.title || '').trim(), 'title missing').slice(0, 200); await S.addTask(p.id, title, ymd(a.due)); return { text: tr('Task saved: ', 'Tarea guardada: ') + `${title}${ymd(a.due) ? ` (${a.due})` : ''} · ${p.address}`, undo: [{ do: 'task', id: p.id, task: S.parcel(p.id).tasks.at(-1).id }] } }
    const [pid, tid] = need(raw(a.task, 't'), 'task ref not found, use list tasks').split('/'), p = need(S.parcel(pid), 'property gone'), k = need(p.tasks?.find(x => x.id === tid), 'task gone')
    if (a.action === 'remove') { await S.removeTask(pid, tid); return { text: tr('Task removed: ', 'Tarea quitada: ') + k.title, undo: [{ do: 'taskBack', id: pid, title: k.title, due: k.due }] } }
    if (k.done !== (a.action === 'done')) await S.toggleTask(pid, tid)
    return { text: (a.action === 'done' ? tr('Task done: ', 'Tarea hecha: ') : tr('Task open again: ', 'Tarea abierta otra vez: ')) + k.title, undo: [{ do: 'taskToggle', id: pid, task: tid }] }
  },
  async home(a, ok) {
    const v = a.ref ? H(a.ref) : null, un = [], patch = {}, nums = {}
    for (const k in HOME) if (a[k] != null) patch[HOME[k]] = a[k]
    for (const k in NUMS) if (a[k] != null) nums[NUMS[k]] = a[k]
    let id = v?.id
    if (!v) { need(patch.address, 'address missing'); const n = await S.saveInventory({ zip: '', status: 'acquisition', acquiredOn: null, purchasePrice: null, rehabBudget: null, rehabActual: null, arv: null, docs: [], statements: [], notes: '', published: false, listing: {}, ...patch }); id = n.id; un.push({ do: 'delInv', id }) }
    else if (Object.keys(patch).length) { un.push({ do: 'inv', id, patch: pick(v, Object.keys(patch)) }); await S.saveInventory({ ...v, ...patch }) }
    if (Object.keys(nums).length) { const old = S.homeNumbers(id); un.push({ do: 'nums', id, patch: pick(old || {}, Object.keys(nums)) }); await S.saveHomeNumbers(id, { ...(old || {}), ...nums }) }
    need(un.length, 'nothing to change')
    const say = Object.entries(a).filter(([k]) => k !== 'ref' && (k in HOME || k in NUMS) && (v || k !== 'address')).map(([k, x]) => `${k.replace(/_/g, ' ')}: ${typeof x === 'number' && !/rate/.test(k) ? usd(x) : x}${/rate/.test(k) ? '%' : ''}`)
    return { text: `${v?.address || patch.address}${v ? '' : tr(' added to your homes', ' agregada a sus casas')}${say.length ? ': ' + chg(say) : ''}`, undo: un.reverse(), home: id }
  },
  async publish(a, ok) {
    const v = H(a.ref); if (!!v.published === !!a.on) return { text: v.address + tr(a.on ? ' was already on the website.' : ' was not on the website.', a.on ? ' ya estaba en la página.' : ' no estaba en la página.') }
    if (a.on && !ok) return { ask: tr(`Show ${v.address} on the public website?`, `¿Publicar ${v.address} en la página?`), lines: [], btn: tr('Publish', 'Publicar') }
    await S.setPublished(v.id, a.on); return { text: v.address + (a.on ? tr(' is on the website now.', ' ya está en la página.') : tr(' is off the website now.', ' ya no está en la página.')), undo: [{ do: 'pub', id: v.id, on: !a.on }] }
  },
  mark_payments(a) {
    const m = monthOf(a.month), amount = +a.amount > 0 ? +a.amount : null, set = a.refs?.length ? new Set(a.refs.map(r => O(r).id)) : null, w = a.query ? wordsOf(a.query) : null
    const kind = i => (a.what === 'rent' ? i.ob.dir === 'in' : a.what === 'mortgage' ? i.ob.kind === 'mortgage' : a.what === 'bill' ? i.ob.dir === 'out' && i.ob.kind !== 'mortgage' : true)
    const l = S.periodItems(m).filter(i => !['paid', 'waived'].includes(i.status) && leftOf(i) > 0 && i.ob.situation !== 'vacant' && !S.isWebPayment(i.ob) && (set ? set.has(i.ob.id) : kind(i) && (w ? hit(w, i.inv?.address, i.ob.party, i.ob.unit, i.ob.label) : i.status !== 'upcoming')))
    need(l.length, `nothing open found in ${m.slice(0, 7)} for that; check the month, or it is already marked`)
    return { card: { text: monthName(m), month: m, amount, on: ymd(a.on) || '', many: !!amount && l.length > 1, pays: l.map(i => ({ ob: i.ob.id, name: i.inv?.address || i.ob.party || i.ob.label || '', sub: [t('pf.k_' + i.ob.kind), i.ob.unit, i.inv ? i.ob.party : ''].filter(Boolean).join(' · '), left: leftOf(i), dir: i.ob.dir })) } }
  },
  async unmark_payments(a, ok) {
    const m = monthOf(a.month), its = a.refs.map(r => O(r).id).map(id => S.periodItems(m).find(i => i.ob.id === id)).filter(i => i?.pay); need(its.length, 'none of those is marked in that month')
    if (its.length > 3 && !ok) return { ask: tr(`Take the payment off ${its.length} lines of ${monthName(m)}?`, `¿Quitar el pago de ${its.length} líneas de ${monthName(m)}?`), lines: its.slice(0, 12).map(i => `${label(i.ob)} · ${usd(i.pay.paid)}`), btn: tr('Take them off', 'Quitarlos') }
    const prev = its.map(i => ({ ob: i.ob.id, period: i.period, prev: { ...i.pay } })); await S.undoPayments(prev.map(x => ({ ...x, prev: null })))
    return { text: tr('Not paid again: ', 'Otra vez sin pagar: ') + its.map(i => label(i.ob)).join(', ') + ` (${monthName(m)})`, undo: [{ do: 'pays', back: prev }] }
  },
  async adjust_month(a) {
    if (a.remove) { const j = need(S.adjustments().find(x => x.id === raw(a.remove, 'j')), 'adjustment ref not found'); await S.removeAdjustment(j.id); return { text: tr('Adjustment removed: ', 'Ajuste quitado: ') + `${j.kind.replace(/_/g, ' ')} ${usd(j.amount)}`, undo: [{ do: 'adj', row: { obId: j.oblId, period: j.period, kind: j.kind, amount: j.amount, reason: j.reason } }] } }
    const o = O(a.ref), m = monthOf(a.month), had = new Set(S.adjFor(o.id, m).map(x => x.id)); need(a.kind, 'kind missing')
    const amount = a.kind === 'waive' && !a.amount ? S.amountFor(o, m) : a.amount; need(amount >= 0, 'amount missing')
    await S.addAdjustment({ obId: o.id, period: m, kind: a.kind, amount, reason: a.reason }); const j = S.adjFor(o.id, m).find(x => !had.has(x.id))
    return { text: `${label(o)}: ${a.kind.replace(/_/g, ' ')} ${usd(amount)} (${monthName(m)})`, undo: j ? [{ do: 'adjOff', id: j.id }] : null }
  },
  async one_time_charge(a) {
    const v = H(a.home), had = new Set(S.obligations().map(o => o.id)); need(ymd(a.due), 'due must be YYYY-MM-DD')
    const who = a.who || S.homeUnits(v.id).find(u => u.key === S.unitKey(a.unit))?.current[0]?.party || ''
    await S.saveCharge({ invId: v.id, party: who, unit: a.unit || '', label: a.label.slice(0, 120), amount: a.amount, dueDate: a.due }); const o = S.obligations().find(x => !had.has(x.id))
    return { text: `${v.address}: ${a.label} ${usd(a.amount)} · ${a.due}`, undo: o ? [{ do: 'delOb', id: o.id }] : null, home: v.id }
  },
  async recurring(a, ok) {
    const o = a.ref ? O(a.ref) : null, patch = cut({ kind: a.kind, party: a.who, unit: a.unit, amount: a.amount, dueDay: a.due_day, dueDate: ymd(a.start), endDate: ymd(a.end), partyPhone: a.phone, partyEmail: a.email }); if (a.grace_days != null) patch.grace = a.grace_days; if (a.autopay != null) patch.autopay = a.autopay; if (a.text_reminders != null) patch.remind = a.text_reminders; if (a.vacant != null) patch.situation = a.vacant ? 'vacant' : 'normal'; if (a.freq) patch.freq = a.freq
    if (a.home) patch.invId = H(a.home).id
    if (o) { if (a.kind) patch.dir = S.dirOf(a.kind); need(Object.keys(patch).length, 'nothing to change'); const was = pick(o, Object.keys(patch)); await S.saveObligation({ ...o, ...patch, labelWas: o.label, endDateWas: o.endDate, partyPhoneWas: o.partyPhone, partyEmailWas: o.partyEmail, remindWas: o.remind }); return { text: `${label(o)}: ${chg([a.home ? tr('linked to ', 'ligado a ') + homeName(patch.invId) : '', ...Object.entries(a).filter(([k]) => !['ref', 'home'].includes(k)).map(([k, x]) => `${k.replace(/_/g, ' ')}: ${k === 'amount' ? usd(x) : x}`)])}`, undo: [{ do: 'ob', id: o.id, patch: was }], home: o.invId } }
    need(a.kind && a.amount > 0, 'kind and amount are needed'); const id = await S.saveObligation({ freq: 'monthly', dueDay: 1, grace: 5, active: true, remind: true, situation: 'normal', dir: S.dirOf(a.kind), ...patch })
    return { text: tr('Added: ', 'Agregado: ') + `${t('pf.k_' + a.kind)} ${usd(a.amount)} · ${[a.who, patch.invId && homeName(patch.invId)].filter(Boolean).join(' · ')}`, undo: [{ do: 'delOb', id }], home: patch.invId }
  },
  async new_tenant(a, ok) {
    const v = H(a.home), k = S.unitKey(a.unit), from = S.homeUnits(v.id).find(u => u.key === k)?.current[0] || null; need(ymd(a.start), 'start must be YYYY-MM-DD')
    if (!ok) return { ask: tr(`New tenant in ${v.address}${k ? ' #' + k : ''}`, `Inquilino nuevo en ${v.address}${k ? ' #' + k : ''}`), lines: [`${a.name} · ${usd(a.rent)}/${tr('month', 'mes')}`, tr('Starts ', 'Empieza ') + a.start, from?.party ? tr('Leaves: ', 'Sale: ') + from.party + (a.previous_last_day ? ` (${a.previous_last_day})` : '') : '', a.deposit ? tr('Deposit ', 'Depósito ') + usd(a.deposit) : ''].filter(Boolean), btn: tr('Save tenant', 'Guardar inquilino') }
    const had = new Set(S.obligations().map(o => o.id)), was = from ? { ...from } : null
    await S.changeTenant({ invId: v.id, unit: k ? '#' + k : '', from, lastDay: ymd(a.previous_last_day), start: a.start, party: a.name, phone: a.phone || '', email: a.email || '', amount: a.rent, dueDay: a.due_day || 1, remind: true, firstMonth: a.first_month ?? '', deposit: a.deposit || 0 })
    return { text: `${a.name} · ${v.address}${k ? ' #' + k : ''} · ${usd(a.rent)} ${tr('from', 'desde')} ${a.start}`, undo: [...S.obligations().filter(o => !had.has(o.id)).map(o => ({ do: 'delOb', id: o.id })), ...(was ? [{ do: 'ob', id: was.id, patch: pick(was, ['party', 'endDate', 'amount', 'dueDay', 'dueDate', 'partyPhone', 'partyEmail', 'situation', 'unit', 'remind', 'grace']) }] : [])], home: v.id }
  },
  async contact(a, ok) {
    const c = a.ref ? person(a.ref) : null
    if (a.remove) { need(c, 'ref missing'); if (!ok) return { ask: tr('Delete this contact?', '¿Borrar este contacto?'), lines: [c.name || c.phone || c.email], btn: tr('Delete', 'Borrar'), danger: 1 }; await S.deletePerson(c.id); return { text: tr('Contact deleted: ', 'Contacto borrado: ') + (c.name || c.phone), undo: [{ do: 'personBack', row: { ...c, id: undefined } }] } }
    const patch = cut({ first: a.first, last: a.last, phone: a.phone && e164(a.phone), email: a.email, kind: a.kind, stage: a.stage, notes: a.notes }); if (a.value != null) patch.value = a.value; if (a.do_not_contact != null) patch.dnd = a.do_not_contact; if (a.add_tags?.length) patch.tags = [...new Set([...(c?.tags || []), ...a.add_tags])]
    need(Object.keys(patch).length, 'nothing to change'); const n = { ...(c || { first: '', last: '', kind: 'other', tags: [], source: 'Jarvis' }), ...patch }; if (patch.first || patch.last) n.name = [n.first, n.last].filter(Boolean).join(' ')
    const was = c ? { ...c } : null, id = await S.savePerson(n); if (c) knownPeople.set(c.id, n)
    return { text: (c ? tr('Contact updated: ', 'Contacto actualizado: ') : tr('Contact added: ', 'Contacto agregado: ')) + (n.name || n.phone || n.email), undo: c ? [{ do: 'person', row: was }] : id ? [{ do: 'delPerson', id }] : null }
  },
  async appointment(a, ok) {
    await S.loadAppointments(); const o = a.ref ? need(S.appointments().find(x => x.id === raw(a.ref, 'a')), 'appointment ref not found') : null
    const patch = cut({ title: a.title, kind: a.kind, location: a.location, withName: a.who, withPhone: a.phone, assigned: a.assigned, notes: a.notes, status: a.status }), d = a.start ? new Date(a.start) : null; if (d && !isNaN(d)) { patch.start = d.toISOString(); patch.end = new Date(+d + (o?.end ? new Date(o.end) - new Date(o.start) : 45 * 6e4)).toISOString() }
    if (!o) need(patch.start && patch.title, 'title and start are needed')
    if (patch.start && !ok) return { ask: o ? tr('Move this appointment?', '¿Mover esta cita?') : tr('Save this appointment?', '¿Guardar esta cita?'), lines: [patch.title || o?.title, d.toLocaleString(getLang() === 'es' ? 'es-MX' : 'en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), [patch.withName, patch.withPhone, patch.location].filter(Boolean).join(' · '), tr('The team gets a text about it.', 'Le llega un mensaje al equipo.')].filter(Boolean), btn: tr('Save', 'Guardar') }
    const had = new Set(S.appointments().map(x => x.id)), was = o ? { id: o.id, patch: pick(o, Object.keys(patch)) } : null; await S.saveAppointment({ ...(o || { kind: 'meeting', end: null, location: '', personId: null, withName: '', withPhone: '', assigned: '', status: 'scheduled', remind: true, remindMin: 60, notes: '' }), ...patch })
    const n = S.appointments().find(x => !had.has(x.id)); return { text: tr('Appointment saved: ', 'Cita guardada: ') + (patch.title || o?.title) + (a.status ? ` (${a.status})` : ''), undo: o ? [{ do: 'appt', ...was }] : n ? [{ do: 'delAppt', id: n.id }] : null }
  },
  async send_message(a, ok) {
    const sms = a.channel === 'sms', to = sms ? e164(a.to) : String(a.to).trim(), p = a.property ? P(a.property) : null; need(sms ? /^\+1\d{10}$/.test(to) : /.+@.+\..+/.test(to), 'a valid phone or email is needed'); await DNC.ready().catch(() => {})
    const c = S.personByPeer(to) || (await S.searchPeople(to)).find(x => phoneKey(x.phone) === phoneKey(to) || x.email === to.toLowerCase())
    if (c?.dnd || (sms && (DNC.isDnc(to) || S.parcels().some(x => (x.contacts || []).some(k => phoneKey(k.value) === phoneKey(to) && (k.dnc || k.litigator)))))) throw new Miss('this person is marked do not contact, so it can not be sent')
    if (!ok) return { ask: (sms ? tr('Text to ', 'Mensaje para ') : tr('Email to ', 'Correo para ')) + [a.name || c?.name, to].filter(Boolean).join(' · '), lines: [a.subject, a.body].filter(Boolean), btn: tr('Send', 'Enviar') }
    await S.sendMessage({ parcelId: p?.id || null, channel: a.channel, to, subject: a.subject || '', body: a.body }); return { text: tr('Sent to ', 'Enviado a ') + (a.name || c?.name || to) }
  },
  async call(a, ok) {
    const to = e164(a.to), p = a.property ? P(a.property) : null; need(/^\+1\d{10}$/.test(to), 'a valid phone is needed'); await DNC.ready().catch(() => {}); if (DNC.isDnc(to) || S.parcels().some(x => (x.contacts || []).some(k => phoneKey(k.value) === phoneKey(to) && (k.dnc || k.litigator)))) throw new Miss('this number is on the do not call list')
    if (!ok) return { ask: tr('Call ', 'Llamar a ') + [a.name, to].filter(Boolean).join(' · '), lines: [tr('Your phone rings first and then it connects you.', 'Primero suena tu teléfono y luego te conecta.')], btn: tr('Call', 'Llamar') }
    const { bridgeCall } = await import('../portal2/core.js'); bridgeCall({ to, name: a.name || '', address: p?.address, parcelId: p?.id }); return { text: tr('Calling ', 'Llamando a ') + (a.name || to) }
  },
  async follow_up(a, ok) {
    const ps = a.properties.map(P)
    if (a.action === 'stop') { const l = S.enrollments().filter(e => e.status === 'active' && ps.some(p => p.id === e.parcelId)); need(l.length, 'no follow up running there'); for (const e of l) await S.stopEnrollment(e.id); return { text: tr('Follow up stopped: ', 'Seguimiento detenido: ') + ps.map(p => p.address).join(', ') } }
    const q = need(S.sequences().find(x => x.id === raw(a.sequence, 'q')), 'sequence ref missing, use list followups'); await DNC.ready().catch(() => {})
    if (!ok) return { ask: tr(`Start "${q.name}"?`, `¿Empezar "${q.name}"?`), lines: [...ps.slice(0, 10).map(p => p.address), tr('It sends messages by itself on its days.', 'Manda mensajes solo en sus días.')], btn: tr('Start', 'Empezar') }
    const r = await S.enroll(q.id, ps.map(p => p.id), DNC.isDnc); return { text: `${q.name}: ${r.added} ${tr('started', 'empezados')}${r.skipped ? `, ${r.skipped} ${tr('skipped (no phone, do not call, or already in it)', 'sin empezar (sin teléfono, no llamar, o ya estaban)')}` : ''}` }
  },
  async reviewed(a) {
    const cs = a.all_calls ? S.voiceCalls().filter(c => !c.reviewed && ['phone', 'web'].includes(c.source)).map(c => c.id) : (a.calls || []).map(r => raw(r, 'k')).filter(Boolean), th = a.all_messages ? S.threads().filter(x => x.unread) : (a.conversations || []).map(r => convo(raw(r, 'p') || r)).filter(Boolean)
    need(cs.length || th.length, 'nothing to mark'); for (const c of cs) await S.markCallReviewed(c); for (const x of th) await S.markThreadRead(x.key)
    return { text: chg([cs.length && `${cs.length} ${tr('calls reviewed', 'llamadas revisadas')}`, th.length && `${th.length} ${tr('conversations read', 'conversaciones leídas')}`]) , undo: cs.length ? [{ do: 'callsBack', ids: cs }] : null }
  },
  async statement(a) {
    const v = H(a.home), x = need((v.statements || []).find(y => y.id === raw(a.statement, 's')), 'statement ref not found, use get on the home'), patch = {}
    for (const [k, f] of [['amount_due', 'amountDue'], ['balance', 'balance'], ['rate', 'rate'], ['escrow', 'escrow'], ['late_fee', 'lateFee'], ['past_due', 'pastDue'], ['due', 'dueDate'], ['paid', 'paid']]) if (a[k] != null) patch[f] = a[k]
    need(Object.keys(patch).length, 'nothing to change'); const was = pick(x, Object.keys(patch)); await S.updateStatement(v.id, x.id, patch)
    return { text: tr('Statement corrected: ', 'Estado de cuenta corregido: ') + `${v.address} · ${chg(Object.entries(a).filter(([k]) => !['home', 'statement'].includes(k)).map(([k, y]) => `${k.replace(/_/g, ' ')}: ${typeof y === 'number' && k !== 'rate' ? usd(y) : y}`))}`, undo: [{ do: 'stmt', inv: v.id, id: x.id, patch: was }] }
  },
  async group(a) {
    const l = a.properties?.map(r => P(r).id) || []
    if (a.action === 'create') { const g = await S.createList(need(a.name, 'name missing').slice(0, 80), l); return { text: tr('List created: ', 'Lista creada: ') + `${g.name} (${l.length})`, undo: [{ do: 'delList', id: g.id }] } }
    const g = need(S.lists().find(x => x.id === raw(a.list, 'l')), 'list ref not found'), mine = l.filter(id => (a.action === 'add') !== g.ids.includes(id)); need(mine.length, 'nothing to change')
    if (a.action === 'add') await S.addToList(g.id, mine); else for (const id of mine) await S.removeFromList(g.id, id)
    return { text: `${g.name}: ${a.action === 'add' ? '+' : '-'}${mine.length}`, undo: [{ do: a.action === 'add' ? 'listOff' : 'listOn', id: g.id, ids: mine }] }
  },
  async document(a) { const d = need(S.docs().find(x => x.id === raw(a.ref, 'd')), 'document ref not found'), was = { name: d.name, folder: d.folder }; await S.updateDoc(d.id, { name: a.name || d.name, folder: a.folder ?? d.folder }); return { text: `${was.name} → ${d.folder ? d.folder + '/' : ''}${d.name}`, undo: [{ do: 'doc', id: d.id, ...was }] } },
}

// ---------- undo
const merge = (o, u) => ({ ...need(o, 'it is not there anymore'), ...u.patch })
const BACK = {
  moveInv: u => S.moveToInventory(u.id, {}), delInv: u => S.deleteInventory(u.id), parcel: u => S.updateParcel(u.id, u.patch), activity: u => S.removeActivity(u.id, u.act), contactOff: u => S.removeContact(u.id, u.value), flag: u => S.setContactFlag(u.id, u.value, { dnc: u.dnc }),
  task: u => S.removeTask(u.id, u.task), taskBack: u => S.addTask(u.id, u.title, u.due), taskToggle: u => S.toggleTask(u.id, u.task),
  inv: u => S.saveInventory(merge(S.inventory().find(v => v.id === u.id), u)), nums: u => S.saveHomeNumbers(u.id, { ...(S.homeNumbers(u.id) || {}), ...u.patch }), pub: u => S.setPublished(u.id, u.on), pays: u => S.undoPayments(u.back),
  adj: u => S.addAdjustment(u.row), adjOff: u => S.removeAdjustment(u.id), delOb: u => S.deleteObligation(u.id), ob: u => { const o = S.obligations().find(x => x.id === u.id); return S.saveObligation({ ...merge(o, u), labelWas: o.label, endDateWas: o.endDate, partyPhoneWas: o.partyPhone, partyEmailWas: o.partyEmail, remindWas: o.remind }) },
  personBack: u => S.savePerson(u.row), person: u => S.savePerson(u.row), delPerson: u => S.deletePerson(u.id), appt: u => S.saveAppointment(merge(S.appointments().find(x => x.id === u.id), u)), delAppt: u => S.deleteAppointment(u.id), callsBack: u => S.unreviewCalls(u.ids),
  stmtOff: u => S.deleteStatement(u.inv, u.id), docOff: u => S.unfileDoc(u.id), docRead: async u => (await import('./docread.js')).undoDoc(u.id),
  stmt: u => S.updateStatement(u.inv, u.id, u.patch), delList: u => S.deleteList(u.id), listOff: async u => { for (const x of u.ids) await S.removeFromList(u.id, x) }, listOn: u => S.addToList(u.id, u.ids), doc: u => S.updateDoc(u.id, u),
}
export async function undo(l) { for (const u of [].concat(l)) if (BACK[u.do]) await BACK[u.do](u) }

// ---------- entry points. tool(): what the AI called. Returns { result (for the AI), card (for the chat) }.
const clip = o => { const x = JSON.stringify(o); return x.length > 14000 ? x.slice(0, 14000) + '... (cut, ask with query or a smaller limit)' : x }
export async function tool(name, input = {}, { undoLast } = {}) {
  try {
    if (name === 'find') return { result: clip(await find(input)) }
    if (name === 'get') return { result: clip(get(input)) }
    if (name === 'list') return { result: clip(await list(input)) }
    if (name === 'open') { const p = S.parcel(raw(input.ref, 'p')), h = raw(input.ref, 'h'), v = h && homeName(h); return { result: 'an Open button is shown', card: { ok: 1, text: p?.address || v || tr('Here it is', 'Aquí está'), go: input.screen, sheet: p?.id, home: v ? h : null } } }
    if (S.role() === 'viewer' && !READ.includes(name)) return { result: 'this user can only look, not change' }
    if (name === 'undo') return { result: (await undoLast(Math.max(1, Math.min(10, +input.steps || 1)))) || 'nothing to undo in this chat' }
    const r = await need(DO[name], 'unknown tool')(input)
    if (r.card) return { result: 'a list with the amounts is on screen, waiting for the user to check it and confirm with one click. Not saved yet.', card: r.card }
    if (r.ask) return { result: 'on screen, waiting for the user to confirm with one click. Not done yet.', card: { text: r.ask, lines: r.lines, btn: r.btn, danger: r.danger, act: { name, input: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, solid(v)])) } } }
    return { result: 'done: ' + r.text, card: { ok: 1, text: r.text, undo: r.undo?.length ? r.undo : null, home: r.home } }
  } catch (e) { return { result: 'error: ' + e.message, fail: e instanceof Miss ? null : e.message } }
}
export async function confirm(act) { const r = await DO[act.name](act.input, true); return { ok: 1, text: r.text, undo: r.undo?.length ? r.undo : null, home: r.home } }
export async function savePays(d, list, on) {
  const now = S.periodItems(d.month), rows = list.map(id => now.find(i => i.ob.id === id)).filter(i => i && !['paid', 'waived'].includes(i.status) && leftOf(i) > 0).map(it => ({ it, now: d.amount && list.length === 1 ? d.amount : leftOf(it) }))
  if (!rows.length) return { text: tr('Those were already marked.', 'Esos ya estaban marcados.') }
  const back = await S.recordPayments(rows, { on }), total = rows.reduce((a, r) => a + r.now, 0)
  return { ok: 1, text: `${rows.length === 1 ? label(rows[0].it.ob) + ': ' : tr(`${rows.length} payments marked: `, `${rows.length} pagos marcados: `)}${usd(total)} (${d.text})`, undo: [{ do: 'pays', back }] }
}
export const stepName = n => ({ find: tr('Searching...', 'Buscando...'), get: tr('Reading...', 'Leyendo...'), list: tr('Checking the list...', 'Revisando la lista...') }[n] || tr('Working on it...', 'Haciéndolo...'))
// Demo only: a couple of phrases without the AI, so the sample portal shows how it works.
export async function demo(q) {
  const m = norm(q)
  if (/marca|mark/.test(m) && /pag|paid|rent|hipotec|mortg/.test(m)) return [(await tool('mark_payments', { what: /hipotec|mortg/.test(m) ? 'mortgage' : /rent/.test(m) ? 'rent' : 'any' })).card].filter(Boolean)
  const p = /inventari|inventory/.test(m) && S.parcels().find(x => { const w = norm(x.address).split(' '); return m.includes(w[0]) && m.includes(w[1] || '') })
  return p ? [(await tool('property', { ref: ref('p', p.id), inventory: true })).card].filter(Boolean) : []
}
