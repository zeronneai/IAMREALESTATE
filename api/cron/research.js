// Daily job: every upcoming foreclosure is researched by itself (mortgages, liens, taxes, notice, phones),
// again every 14 days until the sale so changes show up (postponed sales, new liens, paid taxes).
import { sb } from '../_lib/outreach.js'
import { researchReady, researchParcels, fcScanOn, scanNewForeclosures } from '../_lib/research.js'
import { siteOrg } from '../_lib/pay.js'
import { autoMail } from '../_lib/letters.js'

export const config = { maxDuration: 300 }

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'unauthorized' })
  const db = sb(); if (!db.ok) return res.status(500).json({ error: 'db' })
  // 1) New notices of sale in the county, imported and researched by themselves (when turned on).
  let scan = null
  if (fcScanOn()) {
    try {
      const org = await siteOrg(db)
      const prev = (await (await db.rest(`settings?org_id=eq.${org.id}&key=eq.fc_scan&select=value`)).json().catch(() => []))?.[0]?.value || {}
      const since = prev.last ? new Date(new Date(prev.last).getTime() - 3 * 86400e3).toISOString().slice(0, 10) : new Date(Date.now() - 45 * 86400e3).toISOString().slice(0, 10)
      scan = await scanNewForeclosures(db, org, { since })
      await db.rest('settings?on_conflict=org_id,key', { method: 'POST', headers: { 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ org_id: org.id, key: 'fc_scan', value: { last: new Date().toISOString(), ...scan } }) })
    } catch (e) { console.error('fc scan', e.message); scan = { error: String(e.message).slice(0, 200) } }
  }
  // 2) Research every upcoming foreclosure that is new or older than 14 days.
  if (!researchReady()) { let mail = null; try { mail = await autoMail(db, await siteOrg(db)) } catch (e) { mail = { error: String(e.message).slice(0, 200) } } return res.status(200).json({ ok: true, research: 'not_configured', mail }) }
  // Spending cap: at most BATCHDATA_DAILY_MAX homes a day (default 25, about 8 USD), soonest auctions first.
  const cap = Math.max(0, Math.min(150, +(process.env.BATCHDATA_DAILY_MAX ?? 25)))
  const today = new Date().toISOString().slice(0, 10), stale = new Date(Date.now() - 14 * 86400e3).toISOString()
  // Notices are recorded in public records days after they are filed: homes still without the lender are looked up again every 3 days.
  // On by default (the team wants the notices as soon as they are recorded). BATCHDATA_LENDER_RETRY=off turns it off.
  const LENDER_RETRY = process.env.BATCHDATA_LENDER_RETRY !== 'off'
  const stale3 = new Date(Date.now() - (LENDER_RETRY ? 3 : 14) * 86400e3).toISOString()
  const fcs = await (await db.rest(`foreclosures?sale_date=gte.${today}&select=parcel_id,sale_date,mortgagee&order=sale_date.asc&limit=1000`)).json().catch(() => [])
  const noLender = new Set((Array.isArray(fcs) ? fcs : []).filter(f => !f.mortgagee).map(f => f.parcel_id))
  const ids = [...new Set((Array.isArray(fcs) ? fcs : []).map(f => f.parcel_id))]
  const todo = []
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await (await db.rest(`parcels?id=in.(${ids.slice(i, i + 100).join(',')})&or=(research_at.is.null,research_at.lt.${encodeURIComponent(stale3)})&select=id,research_at,epcad_property_id,org_id,address,city,state,zip,notes,tags,year_built,sqft,beds,baths,lot_sqft,last_deed_date,last_sale_price,market_value,status,contacts(kind,value,provider)`)).json().catch(() => [])
    if (Array.isArray(rows)) todo.push(...rows.filter(r => !r.research_at || r.research_at < stale || (LENDER_RETRY && noLender.has(r.id))))
  }
  // Soonest auctions first.
  // Homes the team is working first (status moved past New, or phones they added themselves), then soonest auctions.
  const FOUND = /^(tracerfy|property-db|batch|skip|reiskip|datazapp|propstream|batchleads)/i
  const mine = p => (p.status && p.status !== 'new') || (p.contacts || []).some(c => c.kind === 'phone' && !FOUND.test(c.provider || '')) ? 0 : 1
  const order = new Map(ids.map((id, k) => [id, k])); todo.sort((a, b) => mine(a) - mine(b) || order.get(a.id) - order.get(b.id))
  try {
    const r = await researchParcels(db, todo.slice(0, cap))
    // Save what happened today so Jarvis can tell the team in the morning summary.
    try {
      const org = await siteOrg(db)
      const owe = todo.slice(0, cap).length ? (await (await db.rest(`parcels?id=in.(${todo.slice(0, cap).map(x => x.id).join(',')})&tags=cs.{tax_delinquent}&select=id`)).json().catch(() => [])).length : 0
      await db.rest('settings?on_conflict=org_id,key', { method: 'POST', headers: { 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ org_id: org.id, key: 'research_day', value: { day: today, added: scan?.added || 0, researched: r.saved || 0, phones: r.phones || 0, owe, left: Math.max(0, todo.length - cap) } }) })
    } catch { /* the summary is best effort */ }
    // 3) Postcard to every upcoming foreclosure not mailed yet (when turned on in Settings).
    let mail = null
    try { mail = await autoMail(db, await siteOrg(db)) } catch (e) { mail = { error: String(e.message).slice(0, 200) } }
    res.status(200).json({ ok: true, scan, mail, upcoming: ids.length, cap, ...r })
  }
  catch (e) { console.error('cron research', e.message); res.status(502).json({ error: 'provider_error', detail: String(e.message).slice(0, 200) }) }
}
