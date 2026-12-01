// Automatic postcards to every new foreclosure (mail is legal without prior consent, unlike texts or AI calls).
// Lob prints and mails a 6x9 postcard with the same editable templates as Settings > Letters.
// Vercel env var: LOB_API_KEY (test_... prints nothing, live_... mails for real). Turned on in Settings
// (key "mailAuto": { on, lang }). Each home is mailed once (tag "mailed_auto" + activity record).
import { DEFAULT_TEMPLATES, DEFAULT_SENDER, merge, recipient } from '../../src/portal/mail.js'

export const mailReady = () => !!process.env.LOB_API_KEY
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function parseOffice(s) {
  const m = String(s || '').match(/^(.+?),\s*([^,]+),\s*([A-Z]{2})\s*(\d{5})/)
  return m ? { line1: m[1].trim(), city: m[2].trim(), state: m[3], zip: m[4] } : null
}

async function lob(path, body) {
  const r = await fetch(`https://api.lob.com/v1/${path}`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(process.env.LOB_API_KEY + ':').toString('base64'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j?.error?.message || `lob ${r.status}`)
  return j
}

const front = (title, company, color) => `<html><body style="margin:0;width:9.25in;height:6.25in;background:#0b0b0b;font-family:Arial,Helvetica,sans-serif">
<div style="position:absolute;top:0.6in;left:0.6in;right:0.6in;color:#fff">
<div style="font-size:16pt;letter-spacing:2px;color:${color};font-weight:bold">${esc(company).toUpperCase()}</div>
<div style="font-size:34pt;line-height:1.15;margin-top:0.5in;font-weight:bold">${esc(title)}</div>
<div style="width:1.4in;height:6px;background:${color};margin-top:0.35in"></div></div></body></html>`
const back = (text, disclaimer) => `<html><body style="margin:0;width:9.25in;height:6.25in;font-family:Arial,Helvetica,sans-serif">
<div style="position:absolute;top:0.5in;left:0.5in;width:4.4in;font-size:12.5pt;line-height:1.45;color:#111">${esc(text).replace(/\n/g, '<br>')}
<div style="margin-top:0.25in;font-size:8.5pt;color:#555">${esc(disclaimer || '')}</div></div></body></html>`

// Send to upcoming foreclosures not mailed yet (sale at least 5 days away so it arrives in time). Max 60 a day.
export async function autoMail(db, org) {
  if (!mailReady()) return { skipped: 'not_configured' }
  const sets = await (await db.rest(`settings?org_id=eq.${org.id}&key=in.(mailAuto,mailSender,mailTemplates)&select=key,value`)).json().catch(() => [])
  const S = Object.fromEntries((Array.isArray(sets) ? sets : []).map(x => [x.key, x.value]))
  const cfg = S.mailAuto || {}
  if (!cfg.on) return { skipped: 'off' }
  const lang = cfg.lang === 'es' ? 'es' : 'en'
  const sender = { ...DEFAULT_SENDER, ...(S.mailSender || {}) }
  const T = { ...DEFAULT_TEMPLATES[lang], ...(S.mailTemplates?.[lang] || {}) }
  const from = parseOffice(sender.office)
  if (!from) return { skipped: 'no_return_address' }
  const soon = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10)
  const fcs = await (await db.rest(`foreclosures?org_id=eq.${org.id}&sale_date=gte.${soon}&select=parcel_id,sale_date&limit=1000`)).json().catch(() => [])
  const sale = new Map((Array.isArray(fcs) ? fcs : []).map(f => [f.parcel_id, f.sale_date]))
  const ids = [...sale.keys()]
  let sent = 0, failed = 0
  for (let i = 0; i < ids.length && sent < 60; i += 100) {
    const ps = await (await db.rest(`parcels?id=in.(${ids.slice(i, i + 100).join(',')})&not.tags=cs.{mailed_auto}&select=id,address,city,state,zip,tags,owners(name,mailing_address,mailing_city,mailing_state,mailing_zip)`)).json().catch(() => [])
    for (const row of Array.isArray(ps) ? ps : []) {
      if (sent >= 60) break
      if (!row.owners?.length || /^(COUNTY|CITY|STATE) OF/i.test(row.owners[0].name || '')) continue
      const p = { ...row, owners: row.owners.map(o => ({ name: o.name, mailing: o.mailing_address, mailingCity: o.mailing_city, mailingState: o.mailing_state, mailingZip: o.mailing_zip })), foreclosure: { saleDate: sale.get(row.id) } }
      const to = recipient(p)
      if (!to.line1 || !to.zip) continue
      try {
        const pc = await lob('postcards', {
          description: `Auto foreclosure postcard ${row.address}`.slice(0, 255), size: '6x9', use_type: 'marketing',
          to: { name: to.name.slice(0, 40), address_line1: to.line1.slice(0, 64), address_city: to.city, address_state: to.state, address_zip: to.zip },
          from: { name: String(sender.company).slice(0, 40), address_line1: from.line1, address_city: from.city, address_state: from.state, address_zip: from.zip },
          front: front(merge(T.postcardFront, p, sender, lang), sender.company, '#d4a843'), back: back(merge(T.postcard, p, sender, lang), merge(T.disclaimer, p, sender, lang)),
          metadata: { parcel_id: row.id },
        })
        await db.rest(`parcels?id=eq.${row.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tags: [...new Set([...(row.tags || []), 'mailed_auto'])] }) })
        await db.rest('activities', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ org_id: org.id, parcel_id: row.id, kind: 'mail', body: `Postcard mailed automatically (${lang === 'es' ? 'Spanish' : 'English'}) to ${to.name}, ${to.line1}, ${to.city} ${to.zip}. Lob ${pc.id}${pc.expected_delivery_date ? ', expected ' + pc.expected_delivery_date : ''}.` }) })
        sent++
      } catch (e) { failed++; console.error('lob', row.id, e.message) }
    }
  }
  return { sent, failed }
}
