// GET /api/cron/jarvis  (Vercel Cron, mornings Mon to Sat). Jarvis calls each team member who turned it on,
// only when something urgent needs them: auctions in 3 days or less for homes they are working, appointments today,
// texts waiting for an answer, and hot calls from the AI agent not reviewed yet. Nothing urgent, no call.
import { sb } from '../_lib/outreach.js'
import { placeCall, TZ, jarvisText } from '../_lib/calls.js'
import { applies, dueOn, monthOf } from '../_lib/pay.js'
import { pushOrg } from '../_lib/push.js'
export const config = { maxDuration: 60 }

const WORKING = ['contacted', 'appointment', 'offer', 'under_contract']
const dayOf = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)

export async function urgentItems(db, orgId, now = new Date()) {
  const today = dayOf(now), in3 = dayOf(new Date(now.getTime() + 3 * 86400e3))
  const items = []
  const fcs = await (await db.rest(`foreclosures?org_id=eq.${orgId}&sale_date=gte.${today}&sale_date=lte.${in3}&select=sale_date,parcels(address,status)`)).json().catch(() => [])
  for (const f of Array.isArray(fcs) ? fcs : []) if (f.parcels && WORKING.includes(f.parcels.status)) items.push(`Auction on ${f.sale_date} for ${f.parcels.address}, which the team is working (status ${f.parcels.status}).`)
  const end = new Date(now.getTime() + 24 * 3600e3).toISOString()
  const ap = await (await db.rest(`appointments?org_id=eq.${orgId}&status=in.(scheduled,confirmed)&starts_at=gte.${encodeURIComponent(now.toISOString())}&starts_at=lte.${encodeURIComponent(end)}&select=title,starts_at,with_name,location&order=starts_at.asc&limit=10`)).json().catch(() => [])
  for (const a of Array.isArray(ap) ? ap : []) {
    const t = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(a.starts_at))
    items.push(`Appointment ${t}: ${a.title}${a.with_name ? ' with ' + a.with_name : ''}${a.location ? ' at ' + a.location : ''}.`)
  }
  const since = new Date(now.getTime() - 24 * 3600e3).toISOString()
  const fresh = await (await db.rest(`parcels?org_id=eq.${orgId}&source=eq.county_foreclosure_map&created_at=gte.${encodeURIComponent(since)}&select=id&limit=500`)).json().catch(() => [])
  const fresh2 = await (await db.rest(`parcels?org_id=eq.${orgId}&source=eq.county_map&created_at=gte.${encodeURIComponent(since)}&select=id&limit=500`)).json().catch(() => [])
  const nNew = (Array.isArray(fresh) ? fresh.length : 0) + (Array.isArray(fresh2) ? fresh2.length : 0)
  if (nNew) items.push(`${nNew} new foreclosure ${nNew === 1 ? 'home was' : 'homes were'} added in the last 24 hours. The best ones are in the list "Oportunidades de Jarvis".`)
  const msgs = await (await db.rest(`messages?org_id=eq.${orgId}&direction=eq.in&read=eq.false&select=peer&limit=200`)).json().catch(() => [])
  const peers = new Set((Array.isArray(msgs) ? msgs : []).map(m => m.peer))
  if (peers.size) items.push(`${peers.size} ${peers.size === 1 ? 'person is' : 'people are'} waiting for an answer to a text or email.`)
  // Money: rent, wraps and loans not paid after the grace days this month, and rehab over budget.
  const period = monthOf(new Date(today + 'T12:00:00'))
  const obs = await (await db.rest(`obligations?org_id=eq.${orgId}&direction=eq.in&active=is.true&select=id,amount,frequency,due_day,due_date,grace_days,party,label,kind,situation`)).json().catch(() => [])
  const pays = await (await db.rest(`payments?org_id=eq.${orgId}&period=eq.${period}&select=obligation_id,amount_paid,status`)).json().catch(() => [])
  const paid = new Map((Array.isArray(pays) ? pays : []).map(p => [p.obligation_id, p]))
  const lateList = (Array.isArray(obs) ? obs : []).filter(o => applies(o, period) && o.situation !== 'vacant').filter(o => { const due = dueOn(o, period), g = new Date(due + 'T12:00:00'); g.setDate(g.getDate() + (o.grace_days ?? 5)); const p = paid.get(o.id); return today > g.toISOString().slice(0, 10) && (!p || p.status === 'partial') })
  if (lateList.length) items.push(`${lateList.length} ${lateList.length === 1 ? 'payment is' : 'payments are'} late this month: ${lateList.slice(0, 4).map(o => o.party || o.label || o.kind).join(', ')}. They are in Portfolio and Finance, payments board.`)
  const over = await (await db.rest(`inventory?org_id=eq.${orgId}&status=neq.sold&rehab_budget=gt.0&select=address,rehab_budget,rehab_actual`)).json().catch(() => [])
  for (const v of (Array.isArray(over) ? over : []).filter(v => (+v.rehab_actual || 0) > +v.rehab_budget).slice(0, 3)) items.push(`The rehab at ${v.address} is over budget: spent ${Math.round(v.rehab_actual)} of ${Math.round(v.rehab_budget)} dollars.`)
  const hot = await (await db.rest(`voice_calls?org_id=eq.${orgId}&interest=eq.hot&reviewed=eq.false&select=data,phone&limit=20`)).json().catch(() => [])
  for (const c of Array.isArray(hot) ? hot : []) items.push(`Hot lead from the AI phone agent not reviewed yet: ${c.data?.name || c.phone || 'unknown'}${c.data?.property_address ? ' about ' + c.data.property_address : ''}.`)
  return items
}

// Not urgent, just news: what the property database did overnight.
async function researchNews(db, orgId) {
  const today = dayOf(new Date())
  const rd = (await (await db.rest(`settings?org_id=eq.${orgId}&key=eq.research_day&select=value`)).json().catch(() => []))?.[0]?.value
  if (rd?.day !== today || !(rd.added || rd.researched)) return null
  return `Overnight I ${rd.added ? `found ${rd.added} new foreclosure${rd.added === 1 ? '' : 's'} and ` : ''}researched ${rd.researched} home${rd.researched === 1 ? '' : 's'}: ${rd.phones} new owner phone${rd.phones === 1 ? '' : 's'}${rd.owe ? `, ${rd.owe} owe back taxes` : ''}. They are in Batch leads.`
}

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'unauthorized' })
  const db = sb(); if (!db.ok) return res.status(503).json({ error: 'not_configured' })
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const orgs = await (await db.rest('orgs?active=is.true&select=id')).json().catch(() => [])
  const out = { orgs: 0, calls: 0, errors: [] }
  for (const o of Array.isArray(orgs) ? orgs : []) {
    const items = await urgentItems(db, o.id)
    const news = await researchNews(db, o.id).catch(() => null)
    if (news) {
      await jarvisText({ db, orgId: o.id, kind: 'leads', text: news }).catch(() => 0)
      await pushOrg(db, o.id, 'leads', { title: 'Jarvis: new foreclosures researched', body: news, url: '/portal/#/lists' }).catch(() => 0)
    }
    if (!items.length) continue
    out.orgs++
    await jarvisText({ db, orgId: o.id, kind: 'summary', text: `Good morning! Today: ${items.slice(0, 4).join(' ')}` }).catch(() => 0)
    await pushOrg(db, o.id, 'jarvis', { title: `Jarvis: ${items.length} ${items.length === 1 ? 'thing needs' : 'things need'} you today`, body: items.slice(0, 3).join(' '), url: '/portal/#/dashboard' }).catch(() => 0)
    const team = await (await db.rest(`team_members?org_id=eq.${o.id}&jarvis_call=is.true&phone=not.is.null&role=in.(admin,agent)&select=user_id,full_name,email,phone,call_lang`)).json().catch(() => [])
    for (const m of Array.isArray(team) ? team : []) {
      const r = await placeCall({ db, host, orgId: o.id, to: m.phone, source: 'jarvis', lang: m.call_lang === 'es' ? 'es' : 'en', data: { name: m.full_name || m.email, reason: 'Morning call: there are urgent items today.', brief: items.map(x => '- ' + x).join('\n') } })
      if (r.ok) out.calls++; else out.errors.push(r.code)
    }
  }
  res.status(200).json(out)
}
