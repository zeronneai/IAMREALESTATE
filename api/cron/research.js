// Daily job: every upcoming foreclosure is researched by itself (mortgages, liens, taxes, notice, phones),
// again every 14 days until the sale so changes show up (postponed sales, new liens, paid taxes).
import { sb } from '../_lib/outreach.js'
import { researchReady, researchParcels } from '../_lib/research.js'

export const config = { maxDuration: 300 }

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'unauthorized' })
  if (!researchReady()) return res.status(200).json({ ok: true, skipped: 'not_configured' })
  const db = sb(); if (!db.ok) return res.status(500).json({ error: 'db' })
  const today = new Date().toISOString().slice(0, 10), stale = new Date(Date.now() - 14 * 86400e3).toISOString()
  const fcs = await (await db.rest(`foreclosures?sale_date=gte.${today}&select=parcel_id,sale_date&order=sale_date.asc&limit=1000`)).json().catch(() => [])
  const ids = [...new Set((Array.isArray(fcs) ? fcs : []).map(f => f.parcel_id))]
  const todo = []
  for (let i = 0; i < ids.length && todo.length < 150; i += 100) {
    const rows = await (await db.rest(`parcels?id=in.(${ids.slice(i, i + 100).join(',')})&or=(research_at.is.null,research_at.lt.${encodeURIComponent(stale)})&select=id,org_id,address,city,state,zip,notes,tags,contacts(kind,value)`)).json().catch(() => [])
    if (Array.isArray(rows)) todo.push(...rows)
  }
  // Soonest auctions first.
  const order = new Map(ids.map((id, k) => [id, k])); todo.sort((a, b) => order.get(a.id) - order.get(b.id))
  try { res.status(200).json({ ok: true, upcoming: ids.length, ...(await researchParcels(db, todo.slice(0, 150))) }) }
  catch (e) { console.error('cron research', e.message); res.status(502).json({ error: 'provider_error', detail: String(e.message).slice(0, 200) }) }
}
