// Automatic property research with the property database (one lookup per home, no clicks):
// open mortgages, involuntary liens and judgments, back taxes, the foreclosure notice (lender, trustee, auction,
// unpaid balance) and the owner's phones. Used by POST /api/research (portal buttons and new imports) and by the
// daily job (api/cron/research.js) for every upcoming foreclosure.
// Vercel env var: BATCHDATA_API_KEY. The raw answer is saved in parcels.research so field names can be checked.
const BASE = process.env.BATCHDATA_URL || 'https://api.batchdata.com/api/v1'
export const researchReady = () => !!process.env.BATCHDATA_API_KEY

async function call(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${process.env.BATCHDATA_API_KEY}` }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`property db ${r.status} ${j?.status?.message || j?.message || ''}`.trim())
  return j
}

// First value found at any of these paths ("a.b.c").
const get = (o, ...paths) => { for (const p of paths) { const v = p.split('.').reduce((x, k) => x?.[k], o); if (v !== undefined && v !== null && v !== '') return v } return null }
const num = v => { const n = parseFloat(String(v ?? '').replace(/[$,]/g, '')); return Number.isFinite(n) ? n : null }
const day = v => { if (!v) return null; const s = String(v); const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/) || s.match(/^(\d{4})(\d{2})(\d{2})$/); if (m) return `${m[1]}-${m[2]}-${m[3]}`; const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0, 10) }
const arr = v => Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []

// Turn one property record into what the portal stores. Tolerant of field names.
export function mapProperty(p) {
  const morts = [...arr(get(p, 'openLien.mortgages')), ...arr(get(p, 'mortgageHistory'))]
  const seen = new Set()
  const mortgages = morts.map(m => ({ holder: get(m, 'lenderName', 'lender.name', 'lender', 'beneficiaryName'), amount: num(get(m, 'loanAmount', 'amount', 'originalLoanAmount')), recorded: day(get(m, 'recordingDate', 'documentDate', 'loanDate', 'saleDate')), doc: get(m, 'documentNumber', 'instrumentNumber'), open: get(m, 'open', 'isOpen') !== false }))
    .filter(m => (m.holder || m.amount) && !seen.has(`${m.holder}|${m.amount}|${m.recorded}`) && seen.add(`${m.holder}|${m.amount}|${m.recorded}`))
  const invol = [...arr(get(p, 'involuntaryLien.liens', 'involuntaryLiens', 'involuntaryLien')), ...arr(get(p, 'liens'))]
  const liens = invol.map(l => ({ type: String(get(l, 'lienType', 'type', 'documentType') || 'lien'), holder: get(l, 'creditorName', 'lienHolder', 'holder', 'plaintiff'), amount: num(get(l, 'amount', 'lienAmount', 'judgmentAmount')), recorded: day(get(l, 'recordingDate', 'filingDate', 'documentDate')) }))
    .filter(l => l.amount || l.holder || l.recorded)
  const f = get(p, 'foreclosure', 'preForeclosure') || {}
  const foreclosure = Object.keys(f).length ? {
    status: get(f, 'status', 'statusDescription', 'documentType'), recorded: day(get(f, 'recordingDate', 'filingDate')), auction: day(get(f, 'auctionDate', 'saleDate')), auctionTime: get(f, 'auctionTime'), auctionPlace: get(f, 'auctionLocation', 'auctionAddress'),
    lender: get(f, 'lenderName', 'beneficiaryName', 'currentLenderName'), trustee: get(f, 'trusteeName', 'trustee.name'), trusteePhone: get(f, 'trusteePhone', 'trustee.phone'), unpaid: num(get(f, 'unpaidBalance', 'defaultAmount', 'openingBid')), loan: num(get(f, 'originalLoanAmount', 'loanAmount')), loanDate: day(get(f, 'loanRecordingDate', 'originalLoanDate')), caseNumber: get(f, 'caseNumber', 'documentNumber'),
  } : null
  const t = get(p, 'tax', 'taxes', 'assessment') || {}
  const delinqYear = get(t, 'taxDelinquentYear', 'delinquentYear', 'delinquentTaxYear')
  const tax = { amount: num(get(t, 'taxAmount', 'totalTaxAmount', 'annualTaxAmount')), year: +get(t, 'taxYear', 'year') || null, delinquentYear: delinqYear ? +delinqYear || null : null, delinquentAmount: num(get(t, 'delinquentAmount', 'taxDelinquentAmount')), delinquent: !!(delinqYear || get(t, 'taxDelinquent', 'delinquent') === true) }
  const ownerPhones = arr(get(p, 'owner.phoneNumbers', 'contact.phoneNumbers')).map(n => ({ number: get(n, 'number', 'phone'), type: get(n, 'type'), dnc: !!get(n, 'dnc') })).filter(n => n.number)
  return { mortgages, liens, foreclosure, tax, phones: ownerPhones }
}

// Look up a batch of homes (address, city, state, zip). Returns [{ id, ok, data, raw }].
export async function lookupMany(recs) {
  const out = []
  for (let i = 0; i < recs.length; i += 50) {
    const chunk = recs.slice(i, i + 50)
    // Only the paid sections we use (each section is billed per home): core = tax assessor, mortgage-liens = open
    // mortgages and involuntary liens, foreclosure = the notice (lender, trustee, auction). Override: BATCHDATA_DATASETS.
    const datasets = String(process.env.BATCHDATA_DATASETS || 'core,mortgage-liens,foreclosure').split(',').map(x => x.trim()).filter(Boolean)
    const j = await call('/property/lookup/all-attributes', { requests: chunk.map(r => ({ requestId: r.id, address: { street: r.address, city: r.city || 'El Paso', state: r.state || 'TX', zip: r.zip || undefined } })), options: { datasets } })
    const props = get(j, 'results.properties') || []
    chunk.forEach((r, k) => {
      const p = props.find(x => get(x, 'meta.requestId', '_requestId', 'requestId') === r.id) || props[k] || null
      out.push({ id: r.id, ok: !!p, data: p ? mapProperty(p) : null, raw: p })
    })
  }
  return out
}

// Owner phones (skip trace) for homes that still have none.
export async function skipTraceMany(recs) {
  if (!recs.length) return []
  const j = await call('/property/skip-trace', { requests: recs.map(r => ({ requestId: r.id, propertyAddress: { street: r.address, city: r.city || 'El Paso', state: r.state || 'TX', zip: r.zip } })) })
  const persons = get(j, 'results.persons') || []
  return recs.map((r, i) => { const p = persons.find(x => x?.meta?.requestId === r.id) || persons[i] || {}; return { id: r.id, phones: (p.phoneNumbers || []).map(n => ({ number: n.number, type: n.type, dnc: !!n.dnc, litigator: !!(p.litigator || n.tcpa), score: n.score ?? null })), emails: (p.emails || []).map(e => e.email || e).filter(Boolean) } })
}

const money = n => n == null ? '' : '$' + Math.round(n).toLocaleString('en-US')
const mmY = d => d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : ''

// Save one home's research in the database (service role). Replaces the previous property-database rows.
export async function saveResearch(db, parcel, data, raw) {
  const pid = parcel.id, org = parcel.org_id
  const H = { 'content-type': 'application/json' }
  await db.rest(`liens?parcel_id=eq.${pid}&instrument_number=eq.property-db`, { method: 'DELETE' })
  const lienRows = [
    ...data.mortgages.filter(m => m.open).slice(0, 4).map(m => ({ org_id: org, parcel_id: pid, lien_type: 'mortgage', holder: m.holder || 'Deed of trust', amount: m.amount, recorded_date: m.recorded, instrument_number: 'property-db' })),
    ...data.liens.slice(0, 10).map(l => ({ org_id: org, parcel_id: pid, lien_type: /tax|irs|federal|state/i.test(l.type) ? (/federal|irs/i.test(l.type) ? 'irs' : 'tax') : /mechanic|labor/i.test(l.type) ? 'mechanic' : /judg/i.test(l.type) ? 'judgment' : /hoa|assoc/i.test(l.type) ? 'hoa' : 'other', holder: l.holder || l.type, amount: l.amount, recorded_date: l.recorded, instrument_number: 'property-db' })),
  ]
  if (lienRows.length) await db.rest('liens', { method: 'POST', headers: H, body: JSON.stringify(lienRows) })
  await db.rest(`tax_bills?parcel_id=eq.${pid}&entity=like.Property%20database*`, { method: 'DELETE' })
  const t = data.tax, taxRows = [
    t.amount ? { org_id: org, parcel_id: pid, entity: 'Property database, annual tax', tax_year: t.year, amount_due: t.amount, delinquent: false } : null,
    t.delinquent ? { org_id: org, parcel_id: pid, entity: 'Property database, delinquent', tax_year: t.delinquentYear, amount_due: t.delinquentAmount || 0, delinquent: true } : null,
  ].filter(Boolean)
  if (taxRows.length) await db.rest('tax_bills', { method: 'POST', headers: H, body: JSON.stringify(taxRows) })
  // Foreclosure notice details on the upcoming sale (only fills what is empty, never overwrites county data).
  const f = data.foreclosure
  if (f) {
    const fc = (await (await db.rest(`foreclosures?parcel_id=eq.${pid}&order=sale_date.desc&limit=1&select=*`)).json().catch(() => []))?.[0]
    if (fc) {
      const patch = {}
      if (!fc.mortgagee && f.lender) patch.mortgagee = String(f.lender).slice(0, 200)
      if ((!fc.trustees || !fc.trustees.length) && f.trustee) patch.trustees = [String(f.trustee).slice(0, 200)]
      if (!fc.original_loan_amount && f.loan) patch.original_loan_amount = f.loan
      if (!fc.est_loan_balance && f.unpaid) patch.est_loan_balance = f.unpaid
      if (!fc.deed_of_trust_date && f.loanDate) patch.deed_of_trust_date = f.loanDate
      if (!fc.filing_date && f.recorded) patch.filing_date = f.recorded
      if (!fc.sale_location && f.auctionPlace) patch.sale_location = String(f.auctionPlace).slice(0, 200)
      if (Object.keys(patch).length) await db.rest(`foreclosures?id=eq.${fc.id}`, { method: 'PATCH', headers: H, body: JSON.stringify(patch) })
    }
  }
  const stamp = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  const open = data.mortgages.filter(m => m.open)
  const parts = [
    open.length ? `${open.length} open mortgage(s)${open[0].holder ? ', latest ' + open[0].holder : ''}${open[0].amount ? ' ' + money(open[0].amount) : ''}${open[0].recorded ? ' (' + mmY(open[0].recorded) + ')' : ''}` : 'no open mortgage found',
    data.liens.length ? `${data.liens.length} lien(s)/judgment(s): ${data.liens.slice(0, 4).map(l => `${l.type}${l.amount ? ' ' + money(l.amount) : ''}${l.recorded ? ' ' + mmY(l.recorded) : ''}`).join(', ')}` : 'no involuntary liens',
    t.delinquent ? `back taxes${t.delinquentYear ? ' since ' + t.delinquentYear : ''}${t.delinquentAmount ? ' ' + money(t.delinquentAmount) : ''} [DELINQUENT]` : 'taxes current',
    f ? `foreclosure: ${[f.status, f.lender && 'lender ' + f.lender, f.trustee && 'trustee ' + f.trustee + (f.trusteePhone ? ' ' + f.trusteePhone : ''), f.unpaid && 'unpaid ' + money(f.unpaid), f.auction && 'auction ' + f.auction].filter(Boolean).join(', ')}` : null,
  ].filter(Boolean)
  const note = `Property database (${stamp}): ${parts.join('; ')}.`
  const notes = [String(parcel.notes || '').replace(/\n?Property database \([^\n]*/g, '').trim(), note].filter(Boolean).join('\n')
  const tags = new Set(parcel.tags || []); if (t.delinquent) tags.add('tax_delinquent')
  await db.rest(`parcels?id=eq.${pid}`, { method: 'PATCH', headers: H, body: JSON.stringify({ notes, tags: [...tags], research: raw ? JSON.parse(JSON.stringify(raw).slice(0, 200000)) : null, research_at: new Date().toISOString() }) })
  return note
}

// Save phones from the skip trace (skips numbers already stored).
export async function savePhones(db, parcel, r) {
  const have = new Set((parcel.contacts || []).map(c => String(c.value).replace(/\D/g, '').slice(-10)))
  const rows = [...r.phones.filter(p => p.number && !have.has(String(p.number).replace(/\D/g, '').slice(-10))).slice(0, 6).map(p => ({ org_id: parcel.org_id, parcel_id: parcel.id, kind: 'phone', value: String(p.number), phone_type: p.type || null, dnc: !!p.dnc, litigator: !!p.litigator, confidence: p.score ?? null, provider: 'property-db' })),
    ...r.emails.slice(0, 3).filter(e => !have.has(e)).map(e => ({ org_id: parcel.org_id, parcel_id: parcel.id, kind: 'email', value: String(e), provider: 'property-db' }))]
  if (rows.length) await db.rest('contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) })
  return rows.length
}

// Research these parcels end to end (lookup, save, skip trace the ones without phones).
export async function researchParcels(db, parcels, { trace = true } = {}) {
  const recs = parcels.filter(p => p.address).map(p => ({ id: p.id, address: p.address, city: p.city, state: p.state, zip: p.zip }))
  const found = await lookupMany(recs)
  let saved = 0, phones = 0, missing = 0
  for (const x of found) {
    const p = parcels.find(q => q.id === x.id)
    if (!x.ok) { missing++; await db.rest(`parcels?id=eq.${x.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ research_at: new Date().toISOString() }) }); continue }
    await saveResearch(db, p, x.data, x.raw); saved++
  }
  if (trace) {
    const need = parcels.filter(p => !(p.contacts || []).some(c => c.kind === 'phone'))
    for (let i = 0; i < need.length; i += 50) {
      const res = await skipTraceMany(need.slice(i, i + 50).map(p => ({ id: p.id, address: p.address, city: p.city, state: p.state, zip: p.zip })))
      for (const r of res) phones += await savePhones(db, need.find(p => p.id === r.id), r)
    }
  }
  return { looked: recs.length, saved, missing, phones }
}
