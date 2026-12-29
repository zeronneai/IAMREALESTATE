// What Jarvis read in a document, turned into a short list of changes to check: the home, each value (old and new)
// and where the file goes. Nothing is saved until the person clicks. Everything saved can be undone together.
import { getLang, t } from './i18n.js'
import * as S from './store.js'
import * as DO from './jarvisdo.js'
import { esc, toast, icon, date } from './ui.js'

const T = (en, es) => (getLang() === 'es' ? es : en)
const usd = DO.money
const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const SKIP = new Set('st street dr drive ave avenue rd road ln lane pl place ct court blvd boulevard way cir circle el paso tx texas usa unit apt n s e w north south east west'.split(' '))
const words = a => norm(a).split(' ').filter(x => x && !SKIP.has(x) && !/^79\d{3}$/.test(x))
export const KINDS = () => ({ mortgage_statement: T('Mortgage statement', 'Estado de cuenta'), loan_document: T('Loan document', 'Documento del préstamo'), wrap_contract: T('Contract with the buyer', 'Contrato con el comprador'), lease: T('Lease', 'Contrato de renta'), insurance: T('Insurance', 'Seguro'), tax_bill: T('Property tax', 'Impuesto predial'), utility_bill: T('Utility bill', 'Recibo de servicio'), invoice: T('Invoice', 'Factura'), receipt: T('Receipt', 'Recibo de pago'), lien: T('Lien', 'Gravamen'), purchase: T('Purchase', 'Compra'), contact_form: T('Form', 'Formulario'), foreclosure_notice: T('Foreclosure notice', 'Aviso de remate'), other: T('Document', 'Documento') })
const FOLDER = { mortgage_statement: ['Mortgage', 'Hipoteca'], loan_document: ['Mortgage', 'Hipoteca'], wrap_contract: ['Contracts', 'Contratos'], lease: ['Leases', 'Contratos de renta'], insurance: ['Insurance', 'Seguros'], tax_bill: ['Taxes', 'Impuestos'], utility_bill: ['Bills', 'Recibos'], invoice: ['Bills', 'Recibos'], receipt: ['Bills', 'Recibos'], lien: ['Liens', 'Gravámenes'], purchase: ['Purchase', 'Compra'] }
export const why = e => ({ type: T('This type of file can not be read. Send it as PDF, JPG, PNG or Word (.docx).', 'Este tipo de archivo no se puede leer. Mándalo en PDF, JPG, PNG o Word (.docx).'), too_big: T('The file is too long. Split it in parts.', 'El archivo es muy largo. Divídelo en partes.'), photo_too_big: T('The photo is too large. Upload it here in the portal, or send it as PDF.', 'La foto pesa mucho. Súbela aquí en el portal o mándala en PDF.'), unreadable: T('It could not be read. Try a clearer scan.', 'No se pudo leer. Intenta con un escaneo más claro.') }[e] || T('It could not be read right now. Try again.', 'No se pudo leer en este momento. Intenta otra vez.'))

// The home a document talks about: same street number and street. Without a number, only when a single home matches.
export function matchHome(d) {
  const w = words(d.property_address); if (!w.length) return null
  const num = w.find(x => /^\d+$/.test(x)), street = w.filter(x => !/^\d+$/.test(x)), homes = S.inventory().filter(v => v.status !== 'sold')
  const l = homes.filter(v => { const h = words(v.address), n = h.find(x => /^\d+$/.test(x)); return street.some(x => h.includes(x)) && (!num || !n || n === num) }), exact = l.filter(v => num && words(v.address).includes(num))
  return exact.length === 1 ? exact[0] : !exact.length && l.length === 1 ? l[0] : null
}
const same = (a, b) => { const x = norm(a).split(' '), y = norm(b).split(' '); return !!a && !!b && x.filter(k => k.length > 2 && y.includes(k)).length >= Math.min(2, x.length, y.length) }
const party = (d, ...r) => (d.parties || []).find(p => r.includes(p.role) && p.name) || {}

// ---------- the list of changes. Row: { k, label, type, val, old, on, warn }. `todo` knows how to save what is left checked.
export function plan(d, v) {
  const rows = [], todo = [], home = v ? 'h:' + v.id : null, l = d.loan || {}, nums = v ? S.homeNumbers(v.id) || {} : {}, obs = v ? S.obligations().filter(o => o.invId === v.id && o.active !== false && S.tenancy(o) !== 'past') : []
  const add = (k, label, val, { type = 'money', old = null, on = true, warn = '', part = 0, info = '' } = {}) => {
    if (val == null || val === '') return
    const eq = old != null && old !== '' && (typeof val === 'number' ? Math.abs(old - val) < 0.01 : norm(old) === norm(val)); if (eq) return
    // A value very different from the one saved starts unchecked: it may be a bad scan or another loan.
    if (typeof val === 'number' && old > 0 && type === 'money' && (val > old * 1.4 || val < old * 0.6)) { on = false; warn = warn || T('Very different from what is saved. Check it.', 'Muy distinto a lo guardado. Revísalo.') }
    rows.push({ k, label, type, val, old, on, warn, part, info })
  }
  const patchHome = keys => todo.push(async x => { const i = { ref: home }; for (const [k, f] of keys) if (x[k] != null) i[f] = x[k]; return Object.keys(i).length > 1 ? DO.confirm({ name: 'home', input: i }) : null })
  const recur = (kind, k, who, extra = {}) => { // monthly payment: change the one that is there, or add it
    const list = obs.filter(o => o.kind === kind && (!extra.unit || S.unitKey(o.unit) === S.unitKey(extra.unit))), cur = list.length === 1 ? list[0] : list.find(o => same(o.party, who)) || null, many = list.length > 1 && !cur
    todo.push(async x => { if (x[k] == null) return null; const { freq, ...e } = extra; return DO.confirm({ name: 'recurring', input: cur ? { ref: 'o:' + cur.id, amount: x[k], ...(e.due_day ? { due_day: e.due_day } : {}) } : { home, kind, who: who || '', amount: x[k], freq, ...e } }) })
    return { cur, many }
  }
  if (v && d.kind === 'mortgage_statement' && d.loan) {
    const dup = (v.statements || []).find(s => (l.statement_date && s.statementDate === l.statement_date) || (l.due_date && s.dueDate === l.due_date && Math.abs((s.balance || 0) - (l.balance || 0)) < 1))
    if (dup) rows.push({ k: 'dup', info: T('This statement is already in the portal. Only the file will be saved.', 'Este estado de cuenta ya está en el portal. Solo se guarda el archivo.') })
    else {
      add('balance', T('Loan balance', 'Saldo del préstamo'), l.balance, { old: S.homeFacts(v).balance }); add('amount_due', T('Amount due', 'Cantidad a pagar'), l.amount_due ?? l.payment); add('due_date', T('Due date', 'Fecha de pago'), l.due_date, { type: 'date' }); add('late_fee', T('Late fee', 'Recargo'), l.late_fee || null); add('past_due', T('Past due', 'Atrasado'), l.past_due || null)
      todo.push(async x => { if (x.balance == null && x.amount_due == null) return null; const had = new Set((v.statements || []).map(s => s.id)); await S.addStatement(v.id, { lender: l.lender || party(d, 'lender', 'servicer').name || '', statementDate: l.statement_date || d.document_date, dueDate: x.due_date ?? null, amountDue: x.amount_due ?? null, balance: x.balance ?? null, rate: l.rate, escrow: l.escrow, lateFee: x.late_fee ?? null, pastDue: x.past_due ?? null, paid: false, extracted: { lender: l.lender || '' } }); const s = S.inventory().find(h => h.id === v.id).statements.find(s => !had.has(s.id)); return { text: T('statement', 'estado de cuenta'), undo: s ? [{ do: 'stmtOff', inv: v.id, id: s.id }] : [] } })
      add('rate', T('Interest rate', 'Tasa de interés'), l.rate, { type: 'pct', old: nums.rate }); add('lender', T('Lender', 'Banco'), l.lender || party(d, 'lender', 'servicer').name, { type: 'text', old: nums.lender }); patchHome([['rate', 'rate'], ['lender', 'lender']])
      if (l.payment) { const { cur, many } = recur('mortgage', 'monthly', l.lender || party(d, 'lender', 'servicer').name, { due_day: l.due_day || +(l.due_date || '').slice(8) || 1 }); add('monthly', T('Monthly mortgage payment', 'Pago mensual de la hipoteca'), l.payment, { old: cur?.amount, on: !many, warn: many ? T('This home has several mortgages. Checked, it adds another one.', 'Esta casa tiene varias hipotecas. Si la marcas, agrega otra.') : '' }) }
    }
  } else if (v && d.kind === 'loan_document' && d.loan) {
    add('owed', T('Loan balance', 'Saldo del préstamo'), l.balance ?? l.original_amount, { old: nums.owed ?? S.homeFacts(v).balance, info: l.balance == null ? T('original amount', 'cantidad original') : '' }); add('rate', T('Interest rate', 'Tasa de interés'), l.rate, { type: 'pct', old: nums.rate }); add('lender', T('Lender', 'Banco'), l.lender || party(d, 'lender').name, { type: 'text', old: nums.lender }); add('balloon_date', T('Our balloon', 'Nuestro balloon'), l.balloon_date, { type: 'date', old: nums.balloonDate }); add('balloon_amount', T('Our balloon amount', 'Cantidad del balloon'), l.balloon_amount, { old: nums.balloonAmount })
    patchHome([['owed', 'owed'], ['rate', 'rate'], ['lender', 'lender'], ['balloon_date', 'balloon_date'], ['balloon_amount', 'balloon_amount']])
    if (l.payment) { const { cur, many } = recur('mortgage', 'monthly', l.lender || party(d, 'lender').name, { due_day: l.due_day || +(l.first_payment || '').slice(8) || 1 }); add('monthly', T('Monthly payment', 'Pago mensual'), l.payment, { old: cur?.amount, on: !many, warn: many ? T('This home has several loans. Checked, it adds another one.', 'Esta casa tiene varios préstamos. Si lo marcas, agrega otro.') : '' }) }
  } else if (v && d.kind === 'wrap_contract' && d.loan) {
    const b = party(d, 'buyer')
    add('buyer', T('Buyer', 'Comprador'), b.name, { type: 'text', old: nums.buyer }); add('wrap_balance', T('What the buyer owes', 'Lo que debe el comprador'), l.balance ?? l.original_amount, { old: nums.wrapBalance }); add('wrap_rate', T('Buyer interest rate', 'Tasa del comprador'), l.rate, { type: 'pct', old: nums.wrapRate }); add('wrap_balloon_date', T('Buyer balloon', 'Balloon del comprador'), l.balloon_date, { type: 'date', old: nums.wrapBalloonDate }); add('wrap_balloon_amount', T('Buyer balloon amount', 'Cantidad del balloon'), l.balloon_amount, { old: nums.wrapBalloonAmount })
    patchHome([['buyer', 'buyer'], ['wrap_balance', 'wrap_balance'], ['wrap_rate', 'wrap_rate'], ['wrap_balloon_date', 'wrap_balloon_date'], ['wrap_balloon_amount', 'wrap_balloon_amount']])
    if (l.payment) { const { cur } = recur('wrap', 'wrap_payment', b.name, { due_day: l.due_day || +(l.first_payment || '').slice(8) || 1, ...(l.first_payment ? { start: l.first_payment } : {}), phone: b.phone || undefined, email: b.email || undefined }); add('wrap_payment', T('Buyer pays every month', 'El comprador paga al mes'), l.payment, { old: cur?.amount }) }
    if (l.down_payment) { add('down', T('Down payment', 'Enganche'), l.down_payment, { on: false, info: T('adds a charge to collect', 'agrega un cargo por cobrar') }); todo.push(async x => (x.down == null ? null : DO.confirm({ name: 'one_time_charge', input: { home, who: b.name || '', label: T('Down payment', 'Enganche'), amount: x.down, due: d.document_date || l.first_payment || today() } }))) }
  } else if (v && d.kind === 'lease' && d.lease) {
    const r = d.lease, p = party(d, 'tenant'), u = S.homeUnits(v.id).find(x => x.key === S.unitKey(d.unit)), now = u?.current[0], isNew = !(now && same(now.party, p.name)) && !(u?.next || []).some(o => same(o.party, p.name))
    if (isNew) {
      add('tenant', T('New tenant', 'Inquilino nuevo'), p.name, { type: 'text', info: [d.unit ? '#' + S.unitKey(d.unit) : '', now?.party ? T('replaces ', 'en lugar de ') + now.party : ''].filter(Boolean).join(' · ') }); add('rent', T('Rent', 'Renta'), r.rent); add('start', T('Starts', 'Empieza'), r.start, { type: 'date' }); add('deposit', T('Deposit', 'Depósito'), r.deposit, { on: false, info: T('adds a charge to collect', 'agrega un cargo por cobrar') })
      todo.push(async x => (x.tenant == null || x.rent == null ? null : DO.confirm({ name: 'new_tenant', input: { home, unit: d.unit || '', name: x.tenant, phone: p.phone || '', email: p.email || '', rent: x.rent, due_day: r.due_day || 1, start: x.start || r.start || today(), deposit: x.deposit || 0, ...(r.first_month ? { first_month: r.first_month } : {}) } })))
    } else if (now) { const { cur } = recur('rent', 'rent', p.name, { unit: d.unit || '', due_day: r.due_day || undefined }); add('rent', T('Rent', 'Renta'), r.rent, { old: cur?.amount }) }
  } else if (v && d.bill && ['insurance', 'tax_bill', 'utility_bill', 'invoice', 'receipt'].includes(d.kind)) {
    const b = d.bill, kind = { insurance: 'insurance', tax_bill: 'tax', utility_bill: 'utility', invoice: 'repair', receipt: 'repair' }[d.kind], due = b.due_date || d.document_date || today(), freq = ['insurance'].includes(d.kind) && ['monthly', 'quarterly', 'yearly'].includes(b.frequency) ? b.frequency : 'once', dup = S.obligations().some(o => o.invId === v.id && o.kind === kind && Math.abs(o.amount - (b.amount || 0)) < 0.01 && (o.dueDate === due || o.freq !== 'once'))
    add('bill', `${b.what || KINDS()[d.kind]}${b.vendor ? ' · ' + b.vendor : ''}`, b.amount, { on: !dup && d.kind !== 'receipt', warn: dup ? T('A payment like this is already in the portal.', 'Ya hay un pago igual en el portal.') : '', info: { once: T('one time bill', 'pago único'), monthly: T('every month', 'cada mes'), quarterly: T('every 3 months', 'cada 3 meses'), yearly: T('every year', 'cada año') }[freq] }); if (b.amount) add('due', T('Due date', 'Fecha de pago'), due, { type: 'date', on: !dup && d.kind !== 'receipt' })
    todo.push(async x => (x.bill == null ? null : DO.confirm({ name: 'recurring', input: { home, kind, who: b.vendor || '', amount: x.bill, freq, start: x.due || due, due_day: +(x.due || due).slice(8) } })))
  } else if (v && d.kind === 'lien' && d.lien) {
    const s = [d.lien.holder, d.lien.amount ? usd(d.lien.amount) : '', d.lien.date].filter(Boolean).join(' '); add('lien', T('Lien', 'Gravamen'), nums.liens && !norm(nums.liens).includes(norm(d.lien.holder)) ? `${nums.liens}; ${s}` : s, { type: 'text', old: nums.liens }); patchHome([['lien', 'liens']])
  } else if (v && d.kind === 'purchase' && d.purchase) {
    add('price', T('Purchase price', 'Precio de compra'), d.purchase.price, { old: v.purchasePrice || null }); add('bought', T('Bought on', 'Fecha de compra'), d.purchase.date, { type: 'date', old: v.acquiredOn }); add('cash', T('Cash invested', 'Efectivo invertido'), d.purchase.cash_paid || null, { old: nums.cashInvested }); patchHome([['price', 'purchase_price'], ['bought', 'acquired_on'], ['cash', 'cash_invested']])
    if (d.loan) { // bought keeping the seller's loan
      add('owed', T('Loan balance', 'Saldo del préstamo'), l.balance, { old: nums.owed ?? S.homeFacts(v).balance }); add('rate', T('Interest rate', 'Tasa de interés'), l.rate, { type: 'pct', old: nums.rate }); add('lender', T('Lender', 'Banco'), l.lender || party(d, 'lender').name, { type: 'text', old: nums.lender }); patchHome([['owed', 'owed'], ['rate', 'rate'], ['lender', 'lender']])
      if (l.payment) { const { cur, many } = recur('mortgage', 'monthly', l.lender || party(d, 'lender').name, { due_day: l.due_day || 1 }); add('monthly', T('Monthly mortgage payment', 'Pago mensual de la hipoteca'), l.payment, { old: cur?.amount, on: !many, warn: many ? T('This home has several mortgages. Checked, it adds another one.', 'Esta casa tiene varias hipotecas. Si la marcas, agrega otra.') : '' }) }
    }
  }
  const c = d.kind === 'contact_form' && d.contact ? d.contact : ['lease', 'wrap_contract'].includes(d.kind) ? (p => (p.name && (p.phone || p.email) ? { first: p.name.split(' ')[0], last: p.name.split(' ').slice(1).join(' '), phone: p.phone, email: p.email, kind: d.kind === 'lease' ? 'renter' : 'buyer' } : null))(party(d, d.kind === 'lease' ? 'tenant' : 'buyer')) : null
  if (c && (c.phone || c.email) && S.role() !== 'finance') { add('contact', T('Add to contacts', 'Agregar a contactos'), [c.first, c.last].filter(Boolean).join(' ') || c.phone || c.email, { type: 'text', info: [c.phone, c.email].filter(Boolean).join(' · '), on: d.kind === 'contact_form' }); todo.push(async x => { if (x.contact == null) return null; const [f, ...r] = String(x.contact).split(' '), ex = (await S.searchPeople(c.phone || c.email))[0]; if (ex) return { text: T('contact was already there', 'el contacto ya estaba') }; return DO.confirm({ name: 'contact', input: { first: f, last: r.join(' '), phone: c.phone || undefined, email: c.email || undefined, kind: ['buyer', 'seller', 'renter', 'investor'].includes(c.kind) ? c.kind : 'other', notes: c.notes || undefined } }) }) }
  return { rows, todo }
}
// Papers of one file talk about the same loan: the newest facts win, and the same value is not asked twice.
export function tidy(parts) {
  const off = (r, warn) => { r.on = false; r.warn = r.warn || warn }, ago = x => (Date.now() - new Date(x + 'T12:00')) / 864e5
  for (const p of parts) {
    const l = p.d.loan || {}, mates = parts.filter(q => q !== p && p.v && q.v?.id === p.v.id), get = k => p.rows.find(r => r.k === k)
    if (p.d.kind === 'loan_document') {
      const owed = get('owed'), pay = get('monthly')
      if (owed && l.balance == null && (owed.old > 0 || mates.some(q => q.d.loan?.balance))) off(owed, T('This is the original loan, not what is owed today.', 'Es el préstamo original, no lo que se debe hoy.'))
      if (pay && (pay.old > pay.val || mates.some(q => q.d.loan?.payment > pay.val || q.d.loan?.amount_due > pay.val))) off(pay, T('Looks like principal and interest only. The full payment is higher.', 'Parece solo capital e intereses. El pago completo es mayor.'))
    }
    if (p.d.kind === 'mortgage_statement' && (l.due_date || l.statement_date) && ago(l.due_date || l.statement_date) > 45) for (const r of p.rows) if (['amount_due', 'due_date', 'late_fee', 'past_due', 'balance'].includes(r.k)) off(r, T('Old statement.', 'Estado de cuenta viejo.'))
  }
  const seen = new Set()
  for (const p of [...parts].sort((a, b) => (b.d.kind === 'purchase' && b.d.loan ? 1 : 0) - (a.d.kind === 'purchase' && a.d.loan ? 1 : 0))) if (p.v) p.rows = p.rows.filter(r => { if (!['bought', 'price', 'rate', 'lender', 'owed', 'monthly'].includes(r.k) || !r.on) return true; const k = `${p.v.id}|${r.k}` + (r.k === 'lender' ? '' : '|' + norm(r.val)); if (seen.has(k)) return false; seen.add(k); return true })
  return parts
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

// ---------- the card. What the person changes stays while the page repaints.
const edits = new Map()
const stateOf = id => { if (!edits.has(id)) edits.set(id, { home: {}, off: {}, val: {}, busy: false }); return edits.get(id) }
export function mount(box, id, { onDone } = {}) {
  const x = S.inboxDoc(id), redo = () => mount(box, id, { onDone }); box.className = 'dxc'
  if (!x) { box.innerHTML = `<p class="muted">${esc(T('This document is not here anymore.', 'Este documento ya no está aquí.'))}</p>`; return }
  const e = stateOf(id), K = KINDS(), homes = S.inventory().filter(v => v.status !== 'sold').sort((a, b) => a.address.localeCompare(b.address, 'en', { numeric: true })), from = x.source === 'email' ? `${T('By email from', 'Por correo de')} ${x.from}` : T('Uploaded here', 'Subido aquí')
  const head = `<header><span class="hm-ext">${esc((x.name.split('.').pop() || '').slice(0, 4).toUpperCase())}</span><div><b>${esc(x.name)}</b><small>${esc(`${from} · ${date(x.at.slice(0, 10))}`)}</small></div>${x.path ? `<button class="btn sm ghost" data-open>${esc(T('Open', 'Abrir'))}</button>` : ''}</header>`
  const openIt = () => box.querySelector('[data-open]')?.addEventListener('click', async () => { const w = window.open('', '_blank'); try { const u = await S.docUrl(x); if (w) w.location = u } catch (err) { w?.close(); toast(err.message) } })
  if (['new', 'reading', 'failed'].includes(x.status)) {
    const stale = x.status !== 'failed' && Date.now() - new Date(x.at) > 5 * 6e4
    box.innerHTML = head + (x.status === 'failed' ? `<p class="dx-bad">${esc(why(x.error))}</p>` : `<p class="dx-read"><i></i>${esc(T('Jarvis is reading it...', 'Jarvis lo está leyendo...'))}</p>`) + (x.status === 'failed' || stale ? `<footer><button class="btn sm ghost" data-no>${esc(T('Remove', 'Quitar'))}</button>${x.error === 'type' ? '' : `<button class="btn sm gold" data-again>${esc(T('Read again', 'Leer otra vez'))}</button>`}</footer>` : '')
    openIt(); box.querySelector('[data-again]')?.addEventListener('click', () => { S.readInboxDoc(id).finally(redo); redo() }); box.querySelector('[data-no]')?.addEventListener('click', () => S.patchInboxDoc(id, { status: 'dismissed' }).then(redo).catch(err => toast(err.message))); return
  }
  if (x.status === 'done' || x.status === 'dismissed') {
    box.innerHTML = head + `<p class="${x.status === 'done' ? 'dx-ok' : 'muted'}">${x.status === 'done' ? '✓ ' + esc(x.result?.text || T('Saved', 'Guardado')) : esc(T('Removed from the list', 'Quitado de la lista'))}</p><footer>${x.result?.home ? `<a class="btn sm ghost" href="#/home?id=${esc(x.result.home)}">${esc(T('Open the home', 'Abrir la casa'))}</a>` : ''}<button class="btn sm ghost" data-back>${esc(T('Undo', 'Deshacer'))}</button></footer>`
    openIt(); box.querySelector('[data-back]').onclick = async b => { b.target.disabled = true; try { await undoDoc(id) } catch (err) { toast(err.message) } redo() }; return
  }
  const docs = x.data?.documents || [], mate = d => { const w = words(d.property_address).filter(k => !/^\d+$/.test(k)); return w.length ? docs.map(matchHome).find(h => h && w.every(k => words(h.address).includes(k))) || null : null }, parts = docs.map((d, i) => { const g = matchHome(d) || mate(d), hid = e.home[i] ?? g?.id ?? '', v = homes.find(h => h.id === hid) || null; return { d, i, v, auto: !(i in e.home) && !!g, ...plan(d, v) } }); tidy(parts)
  const field = (r, i) => { const key = `${i}.${r.k}`, val = e.val[key] ?? r.val, on = e.off[key] == null ? r.on : !e.off[key]; if (r.info && r.val == null) return `<p class="dx-note">${esc(r.info)}</p>`
    return `<div class="dx-row ${on ? '' : 'off'}"><label><input type="checkbox" data-ck="${key}" ${on ? 'checked' : ''}><span>${esc(r.label)}${r.info ? `<small>${esc(r.info)}</small>` : ''}${r.old != null && r.old !== '' && r.old !== 0 ? `<small>${esc(T('now', 'ahora'))}: ${esc(r.type === 'money' ? usd(r.old) : r.type === 'pct' ? r.old + '%' : r.type === 'date' ? date(r.old) : r.old)}</small>` : ''}${r.warn ? `<small class="dx-bad">${esc(r.warn)}</small>` : ''}</span></label><span class="dx-v">${r.type === 'money' ? '$' : ''}<input data-v="${key}" ${r.type === 'date' ? 'type="date"' : r.type === 'text' ? 'type="text" maxlength="300"' : 'type="number" step="any" min="0"'} value="${esc(val)}" aria-label="${esc(r.label)}">${r.type === 'pct' ? '%' : ''}</span></div>` }
  box.innerHTML = head + parts.map(({ d, i, v, rows, auto }) => `<section><h4>${esc(K[d.kind])}</h4><p>${esc(d.summary || d.title || '')}</p>
    ${d.unclear.length ? `<ul class="dx-warn">${d.unclear.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
    <label class="dx-home"><span>${esc(T('Home', 'Casa'))}</span><select data-h="${i}"><option value="">${esc(T('Choose the home...', 'Escoge la casa...'))}</option>${homes.map(h => `<option value="${esc(h.id)}" ${v?.id === h.id ? 'selected' : ''}>${esc(h.address)}</option>`).join('')}${d.kind === 'contact_form' ? `<option value="none" ${e.home[i] === 'none' ? 'selected' : ''}>${esc(T('No home', 'Ninguna'))}</option>` : ''}</select></label>
    ${!auto && !v && d.property_address ? `<small class="dx-note">${esc(T('The document says: ', 'El documento dice: ') + d.property_address)}</small>` : ''}${rows.map(r => field(r, i)).join('')}</section>`).join('') + `<footer><button class="btn sm ghost" data-no>${esc(T('Remove', 'Quitar'))}</button><button class="btn gold" data-save></button></footer>`
  const sv = box.querySelector('[data-save]'), ready = parts.some(p => p.v || p.d.kind === 'contact_form'), cks = () => [...box.querySelectorAll('[data-ck]:checked')].length
  const label = () => { sv.disabled = e.busy || !ready; sv.textContent = e.busy ? T('Saving...', 'Guardando...') : !ready ? T('Choose the home first', 'Primero escoge la casa') : cks() ? `${T('Save', 'Guardar')} ${cks()}` : T('Save only the file', 'Guardar solo el archivo') }; label(); openIt()
  box.querySelectorAll('[data-h]').forEach(s => s.onchange = () => { e.home[s.dataset.h] = s.value; for (const k in e.off) if (k.startsWith(s.dataset.h + '.')) delete e.off[k]; redo() })
  box.querySelectorAll('[data-ck]').forEach(c => c.onchange = () => { e.off[c.dataset.ck] = !c.checked; c.closest('.dx-row').classList.toggle('off', !c.checked); label() })
  box.querySelectorAll('[data-v]').forEach(f => f.oninput = () => { e.val[f.dataset.v] = f.value; const c = box.querySelector(`[data-ck="${f.dataset.v}"]`); if (!c.checked) { c.checked = true; c.onchange() } })
  box.querySelector('[data-no]').onclick = () => S.patchInboxDoc(id, { status: 'dismissed' }).then(redo).catch(err => toast(err.message))
  sv.onclick = async () => {
    // Read the form first: every save repaints the page.
    const pick = parts.map(p => { const o = {}; for (const r of p.rows) { const key = `${p.i}.${r.k}`, c = box.querySelector(`[data-ck="${key}"]`); if (!c?.checked) continue; const raw = box.querySelector(`[data-v="${key}"]`).value.trim(); if (raw === '') continue; o[r.k] = ['money', 'pct'].includes(r.type) ? +raw : raw } return o })
    e.busy = true; label()
    try { const r = await save(x, parts, pick); edits.delete(id); if (r.errors.length) toast(T('Some lines were not saved: ', 'Algunas líneas no se guardaron: ') + r.errors.join(', ')); onDone?.(r) } catch (err) { e.busy = false; toast(err.message) }
    redo()
  }
}
async function save(x, parts, pick) {
  const undo = [], text = [], errors = []; let filed = null, first = null
  for (const p of parts) {
    if (p.v) first ||= p.v
    for (const f of p.todo) try { const r = await f(pick[p.i]); if (r) { if (r.undo) undo.unshift(...[].concat(r.undo)); if (r.text) text.push(r.text) } } catch (e) { errors.push(e.message) }
    if (p.v && !filed && x.name) try { const f = FOLDER[p.d.kind]; filed = await S.fileInboxDoc(x.id, p.v.id, { name: x.name, folder: f ? T(...f) : '', unit: p.d.unit ? '#' + S.unitKey(p.d.unit) : '' }); if (filed) undo.push({ do: 'docOff', id: filed }) } catch (e) { errors.push(e.message) }
  }
  if (!text.length && !filed && errors.length) throw new Error(errors.join(', '))
  const addr = first?.address, out = { text: [addr, ...text.map(s => (addr && s.startsWith(addr) ? s.slice(addr.length).replace(/^[:\s·]+/, '') : s)), filed ? T('file saved', 'archivo guardado') : ''].filter(Boolean).join(' · '), home: first?.id || null, undo, errors }
  await S.patchInboxDoc(x.id, { status: 'done', result: { text: out.text, home: out.home, undo } }); return out
}
export async function undoDoc(id) { const x = S.inboxDoc(id); if (!x || !['done', 'dismissed'].includes(x.status)) return; if (x.result?.undo?.length) await DO.undo(x.result.undo); await S.patchInboxDoc(id, { status: x.data ? 'ready' : 'failed', result: null }) }

// ---------- bringing files in
export const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.docx,image/*'
// Phone photos are made smaller (and iPhone photos turned into JPG) before they go up.
async function shrink(f) {
  if (!/^image\//.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) return f
  if (f.size < 2.5e6 && /\.(jpe?g|png|webp)$/i.test(f.name)) return f
  try { const b = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 2400 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); const o = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88)); return new File([o], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) } catch { return f }
}
export async function take(files) { // uploads and starts reading; returns the documents
  const out = []
  for (const f of [...files].slice(0, 15)) try { const d = await S.uploadInboxDoc(await shrink(f)); out.push(d); S.readInboxDoc(d.id) } catch (e) { toast(`${f.name}: ${e.message}`) }
  return out
}
export function drop(el, go) { // drag and drop on any area
  if (el.__drop) { el.__drop = go; return } el.__drop = go; let n = 0
  const has = e => [...(e.dataTransfer?.types || [])].includes('Files'), off = () => { n = 0; el.classList.remove('dropping') }
  el.addEventListener('dragenter', e => { if (has(e)) { e.preventDefault(); n++; el.classList.add('dropping') } }); el.addEventListener('dragover', e => { if (has(e)) e.preventDefault() }); el.addEventListener('dragleave', e => { if (has(e) && --n <= 0) off() }); el.addEventListener('drop', e => { if (!has(e)) return; e.preventDefault(); off(); if (e.dataTransfer.files.length) el.__drop(e.dataTransfer.files) })
}
export const waiting = () => S.inboxDocs().filter(d => ['new', 'reading', 'ready', 'failed'].includes(d.status))

// ---------- page: documents to review, and the email address
let showDone = false
export function docsView(el) {
  S.loadInboxDocs().catch(() => {})
  const cfg = S.settings().docInbox || {}, all = S.inboxDocs(), l = showDone ? all.filter(d => ['done', 'dismissed'].includes(d.status)) : waiting(), can = S.role() !== 'viewer'
  el.innerHTML = `<div class="dx-top"><label class="dx-up"><input type="file" multiple accept="${ACCEPT}" hidden>${icon('upload')}<b>${esc(T('Upload or take a photo', 'Sube o toma una foto'))}</b><span>${esc(T('PDF, photo or Word. You can also drop them here.', 'PDF, foto o Word. También puedes arrastrarlos aquí.'))}</span></label>
    <section class="card dx-mail"><h3>${esc(T('Send them by email', 'Mándalos por correo'))}</h3>${cfg.address ? `<p>${esc(T('Scan and send to:', 'Escanea y manda a:'))}</p><button class="dx-addr" data-cp title="${esc(T('Copy', 'Copiar'))}">${esc(cfg.address)}</button><small class="muted">${esc((cfg.senders || []).length ? T('Accepted from: ', 'Se aceptan de: ') + cfg.senders.join(', ') : T('Add who can send documents, no one is accepted yet.', 'Agrega quién puede mandar, todavía no se acepta a nadie.'))}</small>` : `<p class="muted">${esc(T('The email address is not set up yet.', 'La dirección de correo todavía no está lista.'))}</p>`}${S.isAdmin() || S.MODE === 'demo' ? `<button class="btn sm ghost" data-cfg>${esc(T('Set up', 'Configurar'))}</button>` : ''}</section></div>
    <div class="cc-tabs"><button data-sd="0" class="${showDone ? '' : 'on'}">${esc(T('To review', 'Por revisar'))} <i>${waiting().length}</i></button><button data-sd="1" class="${showDone ? 'on' : ''}">${esc(T('Done', 'Listos'))}</button></div>
    <div class="dx-list">${l.slice(0, 60).map(d => `<article data-dx="${esc(d.id)}"></article>`).join('') || `<p class="muted">${esc(showDone ? T('Nothing here yet.', 'Todavía no hay nada.') : T('Nothing to review. New documents show up here.', 'Nada por revisar. Aquí aparecen los documentos nuevos.'))}</p>`}</div>`
  el.querySelectorAll('[data-dx]').forEach(a => mount(a, a.dataset.dx)); el.querySelectorAll('[data-sd]').forEach(b => b.onclick = () => { showDone = b.dataset.sd === '1'; docsView(el) })
  const up = async f => { if (!can) return; showDone = false; await take(f); docsView(el) }; el.querySelector('.dx-up input').onchange = e => up([...e.target.files]); drop(el.querySelector('.dx-top'), up)
  el.querySelector('[data-cp]')?.addEventListener('click', () => navigator.clipboard?.writeText(cfg.address).then(() => toast(t('pay.copied'))).catch(() => {}))
  el.querySelector('[data-cfg]')?.addEventListener('click', async () => { const { modal } = await import('./ui.js'); modal(`<h3>${esc(T('Documents by email', 'Documentos por correo'))}</h3><form class="form-grid"><div class="f full"><label>${esc(T('Address that receives documents', 'Dirección que recibe los documentos'))}</label><input name="a" type="email" value="${esc(cfg.address || '')}" placeholder="docs@..."></div><div class="f full"><label>${esc(T('Who can send (one email per line)', 'Quién puede mandar (un correo por línea)'))}</label><textarea name="s" rows="5">${esc((cfg.senders || []).join('\n'))}</textarea></div><div class="full" style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('org.save'))}</button></div></form>`, (box, close) => { box.querySelector('form').onsubmit = async e => { e.preventDefault(); const f = e.target; await S.saveSettings({ docInbox: { address: f.a.value.trim().toLowerCase(), senders: [...new Set(f.s.value.toLowerCase().split(/[\s,;]+/).filter(x => /.+@.+\..+/.test(x)))] } }); close(); toast(t('org.saved')); docsView(el) } }) })
}
// New emails show up without reloading, and an open page repaints only the cards that changed.
setInterval(() => { if (!document.hidden && document.querySelector('.shell')) S.loadInboxDocs().catch(() => {}) }, 45e3)
let sig = ''
S.onChange(() => { const n = S.inboxDocs().map(d => d.id + d.status).join(); if (n === sig) return; sig = n
  document.querySelectorAll('.dxc[data-dx]').forEach(a => { const d = S.inboxDoc(a.dataset.dx); if (d && a.dataset.st !== d.status) { a.dataset.st = d.status; mount(a, d.id, a.__opt || {}) } })
  const v = document.querySelector('.view[data-route=docs]'); if (v && !document.querySelector('.modal') && !stillSaving() && v.querySelectorAll('[data-dx]').length !== (showDone ? S.inboxDocs().filter(d => ['done', 'dismissed'].includes(d.status)) : waiting()).length) docsView(v) })
const stillSaving = () => [...edits.values()].some(e => e.busy)
