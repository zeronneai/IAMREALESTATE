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
  // History loans are closed unless the record says open; only the open-lien list counts as still owed.
  const morts = [...arr(get(p, 'openLien.mortgages')), ...arr(get(p, 'mortgageHistory')).map(m => ({ ...m, open: get(m, 'open', 'isOpen') === true }))]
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
  // Home facts from the assessor section (filled into the portal only where the county left them empty).
  const facts = {
    year_built: +get(p, 'building.yearBuilt', 'building.effectiveYearBuilt', 'assessment.yearBuilt') || null,
    sqft: num(get(p, 'building.livingAreaSquareFeet', 'building.totalBuildingAreaSquareFeet', 'building.areaSquareFeet')),
    beds: num(get(p, 'building.bedroomCount', 'building.bedrooms')),
    baths: num(get(p, 'building.bathroomCount', 'building.calculatedBathroomCount', 'building.bathrooms')),
    lot_sqft: num(get(p, 'lot.lotSizeSquareFeet', 'lot.sizeSquareFeet')),
    last_deed_date: day(get(p, 'sale.lastSale.saleDate', 'sale.lastSaleDate', 'deedHistory.0.recordingDate', 'intel.lastSoldDate')),
    last_sale_price: num(get(p, 'sale.lastSale.salePrice', 'sale.lastSalePrice', 'intel.lastSoldPrice')),
    market_value: num(get(p, 'assessment.totalMarketValue', 'assessment.marketValue', 'valuation.estimatedValue')),
  }
  return { mortgages, liens, foreclosure, tax, phones: ownerPhones, facts }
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
      // The auction date must match the notice: the recorded auction date wins, and in Texas a sale can only
      // happen on a first Tuesday at least 21 days after the notice was posted.
      const sd = correctSaleDate(fc.sale_date, f.auction, f.recorded || fc.filing_date)
      if (sd && sd !== fc.sale_date) patch.sale_date = sd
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
  const fill = {}
  for (const [k, v] of Object.entries(data.facts || {})) if (v != null && v !== '' && (parcel[k] == null || parcel[k] === '' || +parcel[k] === 0)) fill[k] = v
  // Whatever the property database left empty comes from the county appraisal roll (EPCAD) when the home is matched.
  if (parcel.epcad_property_id) {
    const e = (await (await db.rest(`epcad_parcels?prop_id=eq.${encodeURIComponent(parcel.epcad_property_id)}&select=year_built,living_sqft,land_sqft,last_deed_date,market_value&limit=1`)).json().catch(() => []))?.[0]
    const empty = k => fill[k] == null && (parcel[k] == null || parcel[k] === '' || +parcel[k] === 0)
    if (e) for (const [k, v] of [['year_built', e.year_built], ['sqft', e.living_sqft], ['lot_sqft', e.land_sqft], ['last_deed_date', e.last_deed_date], ['market_value', e.market_value]]) if (v != null && v !== '' && +v !== 0 && empty(k)) fill[k] = v
  }
  if (fill.market_value) tags.add('value_est')
  await db.rest(`parcels?id=eq.${pid}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ...fill, notes, tags: [...tags], research: raw ? JSON.parse(JSON.stringify(raw).slice(0, 200000)) : null, research_at: new Date().toISOString() }) })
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
  // Not one home found in a batch of several: the account is out of credit or failing, not "no record".
  // Nothing is stamped, so these homes stay in line for the next run.
  if (found.length >= 3 && !found.some(x => x.ok)) throw new Error('property database returned no homes (check the account balance)')
  let saved = 0, phones = 0, missing = 0
  for (const x of found) {
    const p = parcels.find(q => q.id === x.id)
    if (!x.ok) {
      missing++
      const stamp = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      const notes = [String(p?.notes || '').replace(/\n?Property database \([^\n]*/g, '').trim(), `Property database (${stamp}): no record found for this address in public records yet. Check the address or try Match EPCAD.`].filter(Boolean).join('\n')
      await db.rest(`parcels?id=eq.${x.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ notes, research_at: new Date().toISOString() }) }); continue
    }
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

// ---------- New foreclosures by themselves (pre-foreclosure search in the county) ----------
// Finds notices of sale filed recently in El Paso County that are not in the portal yet. Discovery asks only for
// the cheap sections (basic + foreclosure); the new homes then get the full research and phones.
// Turned on with BATCHDATA_FC_SCAN=on (so nothing is billed until the team decides). Tunables:
//   BATCHDATA_FC_QUERY (default "El Paso County, TX"), BATCHDATA_FC_QUICKLIST (default "preforeclosure"),
//   BATCHDATA_FC_MAX (max new homes per scan, default 25).
const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const fcScanOn = () => researchReady() && /^(on|1|true|yes)$/i.test(process.env.BATCHDATA_FC_SCAN || '')
const addrKey = (a, z) => `${String(a || '').toUpperCase().replace(/[.,#]/g, ' ').replace(/\b(APT|UNIT|STE)\b.*$/, '').replace(/\s+/g, ' ').trim()}|${String(z || '').slice(0, 5)}`

export async function scanNewForeclosures(db, org, { since, dry = false } = {}) {
  const query = process.env.BATCHDATA_FC_QUERY || 'El Paso County, TX'
  const ql = process.env.BATCHDATA_FC_QUICKLIST || 'preforeclosure'
  const max = Math.max(1, Math.min(200, +process.env.BATCHDATA_FC_MAX || 25))
  const today = new Date().toISOString().slice(0, 10)
  const crit = { query, quickLists: [ql] }
  if (since) crit.foreclosure = { recordingDate: { minDate: since } }
  let j
  try { j = await call('/property/search', { searchCriteria: crit, options: { skip: 0, take: Math.min(100, max * 2), datasets: ['basic', 'foreclosure'] } }) }
  catch (e) { if (!since) throw e; delete crit.foreclosure; j = await call('/property/search', { searchCriteria: crit, options: { skip: 0, take: Math.min(50, max), datasets: ['basic', 'foreclosure'] } }) }
  const props = get(j, 'results.properties') || []
  // Upcoming sales only.
  const cand = props.map(p => ({ p, f: mapProperty(p).foreclosure, a: get(p, 'address') || {} }))
    .filter(x => x.a.street && (!x.f?.auction || x.f.auction >= today))
  // Already in the portal?
  const zips = [...new Set(cand.map(x => String(x.a.zip || '').slice(0, 5)).filter(Boolean))]
  const have = new Set()
  for (let i = 0; i < zips.length; i += 20) {
    const rows = await (await db.rest(`parcels?org_id=eq.${org.id}&zip=in.(${zips.slice(i, i + 20).join(',')})&select=address,zip`)).json().catch(() => [])
    for (const r of Array.isArray(rows) ? rows : []) have.add(addrKey(r.address, r.zip))
  }
  const fresh = cand.filter(x => !have.has(addrKey(x.a.street, x.a.zip))).slice(0, max)
  if (dry || !fresh.length) return { found: props.length, upcoming: cand.length, added: 0, preview: fresh.slice(0, 10).map(x => ({ address: x.a.street, zip: x.a.zip, auction: x.f?.auction || null, lender: x.f?.lender || null })) }
  const H = { 'content-type': 'application/json', Prefer: 'return=representation' }
  const added = [], bySale = new Map()
  for (const { p, f, a } of fresh) {
    const ownerName = get(p, 'owner.fullName', 'owner.names.0.full', 'owner.name') || null
    const mail = get(p, 'owner.mailingAddress') || {}
    const ins = await db.rest('parcels', { method: 'POST', headers: H, body: JSON.stringify({ org_id: org.id, address: String(a.street).toUpperCase(), city: a.city || 'El Paso', state: a.state || 'TX', zip: String(a.zip || '').slice(0, 5) || null, lat: num(get(a, 'latitude', 'lat')), lng: num(get(a, 'longitude', 'lng')), tags: ['foreclosure'], status: 'new', source: 'property_db' }) })
    const row = (await ins.json().catch(() => []))?.[0]
    if (!row?.id) continue
    if (ownerName) await db.rest('owners', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ org_id: org.id, parcel_id: row.id, name: String(ownerName).toUpperCase(), mailing_address: mail.street || null, mailing_city: mail.city || null, mailing_state: mail.state || null, mailing_zip: mail.zip || null, is_absentee: !!(mail.street && String(mail.street).toUpperCase() !== String(a.street).toUpperCase()) }) })
    await db.rest('foreclosures', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ org_id: org.id, parcel_id: row.id, sale_date: f?.auction || null, filing_date: f?.recorded || null, mortgagee: f?.lender || null, trustees: f?.trustee ? [f.trustee] : [], est_loan_balance: f?.unpaid || null, original_loan_amount: f?.loan || null, sale_location: f?.auctionPlace || null, source_url: 'property-db' }) })
    added.push({ ...row, org_id: org.id, notes: '', tags: ['foreclosure'], contacts: [] })
    const key = f?.auction || 'sin-fecha'; if (!bySale.has(key)) bySale.set(key, []); bySale.get(key).push(row.id)
  }
  // One list per sale date, same names as the county import ("Remates 5 ene 2027").
  for (const [sale, ids] of bySale) {
    const name = sale === 'sin-fecha' ? 'Remates nuevos (sin fecha)' : (() => { const [y, m, d] = sale.split('-').map(Number); return `Remates ${d} ${MONTHS_ES[m - 1]} ${y}` })()
    let list = (await (await db.rest(`lists?org_id=eq.${org.id}&name=eq.${encodeURIComponent(name)}&select=id`)).json().catch(() => []))?.[0]
    if (!list) list = (await (await db.rest('lists', { method: 'POST', headers: H, body: JSON.stringify({ org_id: org.id, name, description: 'Found by the property database' }) })).json().catch(() => []))?.[0]
    if (list?.id) await db.rest('list_items', { method: 'POST', headers: { 'content-type': 'application/json', Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify(ids.map(id => ({ list_id: list.id, parcel_id: id }))) })
  }
  const r = added.length ? await researchParcels(db, added) : { saved: 0, phones: 0 }
  return { found: props.length, upcoming: cand.length, added: added.length, researched: r.saved, phones: r.phones }
}

// First Tuesday of the month of d (YYYY-MM-DD), or of the next month if that day is before d.
export function firstTuesdayOnOrAfter(d) {
  let x = new Date(d + 'T12:00:00Z')
  for (let k = 0; k < 3; k++) {
    const ft = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1, 12)); while (ft.getUTCDay() !== 2) ft.setUTCDate(ft.getUTCDate() + 1)
    if (ft >= new Date(d + 'T00:00:00Z')) return ft.toISOString().slice(0, 10)
    x = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1, 12))
  }
  return null
}
export function correctSaleDate(current, auction, recorded) {
  const today = new Date().toISOString().slice(0, 10)
  if (auction && /^\d{4}-\d{2}-\d{2}$/.test(auction) && auction >= today) return auction
  if (current && recorded && /^\d{4}-\d{2}-\d{2}$/.test(String(recorded).slice(0, 10))) {
    const min = new Date(String(recorded).slice(0, 10) + 'T12:00:00Z'); min.setUTCDate(min.getUTCDate() + 21)
    const m = min.toISOString().slice(0, 10)
    if (current < m) return firstTuesdayOnOrAfter(m)
  }
  return current
}
