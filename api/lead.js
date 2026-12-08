// POST /api/lead: every form on the public website lands here.
// Saves (or updates) the person in Contacts, puts the request in Conversations as an unread message,
// texts a thank-you if they checked the SMS box, and has Jarvis alert the team.
import { e164, isEmail, sb, sendSms } from './_lib/outreach.js'
import { siteOrg } from './_lib/pay.js'
import { alertTeam } from './_lib/calls.js'
import { pushOrg } from './_lib/push.js'

const KIND = { showing: 'buyer', payment: 'other', foreclosure_help: 'seller', cash_offer: 'seller', management: 'seller', rental: 'renter', investor: 'investor', contact: 'other', tour: 'buyer', buyer: 'buyer', home: 'buyer' }
const LABEL = { showing: 'Showing request', payment: 'Payment question', foreclosure_help: 'Foreclosure help request', cash_offer: 'Cash offer request', management: 'Property management request', rental: 'Rental application', investor: 'Investor sign up', contact: 'Contact form', tour: 'Home tour request', buyer: 'Buyer inquiry', home: 'Home inquiry' }
const SKIP = new Set(['type', 'lang', 'page', 'submittedAt', 'name', 'phone', 'email', 'sms_consent', 'website', 'company_fax'])
const clean = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 500)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' })
  let b = req.body || {}
  if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = {} } }
  // Honeypot: bots fill hidden fields people never see.
  if (b.website || b.company_fax) return res.status(200).json({ ok: true })
  const type = KIND[b.type] ? b.type : 'contact'
  const name = clean(b.name).slice(0, 120), phone = e164(b.phone), email = isEmail(b.email) ? clean(b.email).toLowerCase() : null
  if (!name || (!phone && !email)) return res.status(400).json({ error: 'missing_contact' })
  const lang = b.lang === 'es' ? 'es' : 'en'
  const consent = !!b.sms_consent && b.sms_consent !== 'false'

  const db = sb(); if (!db.ok) return res.status(503).json({ error: 'not_configured' })
  const org = await siteOrg(db); if (!org) return res.status(503).json({ error: 'no_org' })

  const details = Object.entries(b).filter(([k, v]) => !SKIP.has(k) && clean(v)).slice(0, 30).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${clean(v)}`)
  const day = new Date().toISOString().slice(0, 10)
  const summary = `${LABEL[type]} (website, ${day})${details.length ? '\n' + details.join('\n') : ''}`
  const [first, ...rest] = name.split(/\s+/)

  // 1. Contacts: match by phone, then email; update or create.
  let person = null
  if (phone) person = (await (await db.rest(`people?org_id=eq.${org.id}&phone=eq.${encodeURIComponent(phone)}&select=id,notes,tags&limit=1`)).json().catch(() => []))?.[0]
  if (!person && email) person = (await (await db.rest(`people?org_id=eq.${org.id}&email=ilike.${encodeURIComponent(email)}&select=id,notes,tags&limit=1`)).json().catch(() => []))?.[0]
  const now = new Date().toISOString()
  if (person) {
    await db.rest(`people?id=eq.${person.id}`, { method: 'PATCH', body: JSON.stringify({ notes: [person.notes, summary].filter(Boolean).join('\n\n').slice(-8000), tags: [...new Set([...(person.tags || []), 'website', type])], last_activity: now, updated_at: now, ...(email ? { email } : {}) }) })
  } else {
    const r = await db.rest('people', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ org_id: org.id, first_name: first, last_name: rest.join(' ') || null, name, phone, email, kind: KIND[type], stage: 'New Lead', source: 'Website', tags: ['website', type, ...(type === 'foreclosure_help' ? ['foreclosure'] : [])], notes: summary, last_activity: now }) })
    person = (await r.json().catch(() => []))?.[0] || null
  }

  // 2. Conversations: the request shows as an unread message from this person.
  const peer = phone || email
  await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: org.id, channel: phone ? 'sms' : 'email', direction: 'in', peer, subject: LABEL[type], body: `🌐 ${summary}`, status: 'website', read: false }) })

  // 3. Thank-you text, only with SMS consent, from the company number, never to someone who opted out.
  let texted = false
  if (phone && consent && org.sms_number) {
    const opt = await (await db.rest(`opt_outs?org_id=eq.${org.id}&channel=eq.sms&peer=eq.${encodeURIComponent(phone)}&select=peer`)).json().catch(() => [])
    if (!opt?.length) {
      const msg = lang === 'es'
        ? `Hola ${first}, gracias por contactar a ${org.name || 'I AM Real Estate'}. Recibimos tu solicitud y alguien del equipo te contacta muy pronto. Responde STOP para no recibir mensajes.`
        : `Hi ${first}, thanks for reaching out to ${org.name || 'I AM Real Estate'}! We got your request and someone from our team will contact you shortly. Reply STOP to opt out.`
      const host = req.headers['x-forwarded-host'] || req.headers.host
      const s = await sendSms({ from: org.sms_number, to: phone, body: msg, statusCallback: `https://${host}/api/outreach/inbound?status=1` })
      await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: org.id, channel: 'sms', direction: 'out', peer: phone, body: msg, status: s.ok ? s.status : 'failed', provider_id: s.id || null, error: s.ok ? null : String(s.error || '').slice(0, 200) }) })
      texted = s.ok
    }
  }

  // 3b. They picked a day and time on the website: it goes on the Calendar (scheduled, reminder by text the hour before).
  let appt = null
  const ad = String(b.appt_date || ''), at = String(b.appt_time || '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(ad) && /^\d{2}:\d{2}$/.test(at)) {
    const startsAt = elPasoTime(ad, at)
    if (startsAt && new Date(startsAt) > new Date()) {
      const kindA = type === 'showing' || type === 'tour' || type === 'rental' ? 'showing' : type === 'foreclosure_help' || type === 'investor' ? 'meeting' : 'call'
      const where = clean(b.listing || b.address || b.property || '').slice(0, 200) || null
      const invId = /^[0-9a-f-]{36}$/i.test(String(b.listing_id || '')) ? b.listing_id : null
      const row = { org_id: org.id, title: `${LABEL[type]}: ${name}`, kind: kindA, starts_at: startsAt, ends_at: new Date(new Date(startsAt).getTime() + 30 * 60e3).toISOString(), location: where, person_id: person?.id || null, inventory_id: invId, with_name: name, with_phone: phone, status: 'scheduled', remind: !!(phone && consent), notes: `Booked on the website.${details.length ? '\n' + details.join('\n') : ''}`.slice(0, 2000) }
      const r = await db.rest('appointments', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) })
      if (r.ok) appt = { when: new Date(startsAt).toLocaleString('en-US', { timeZone: 'America/Denver', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
      else console.error('appointment', r.status, (await r.text().catch(() => '')).slice(0, 200))
    }
  }

  await pushOrg(db, org.id, 'leads', { title: `New lead: ${name}`, body: `${LABEL[type]}${details[0] ? ' · ' + details[0] : ''}`, url: '/portal/#/contacts' }).catch(() => 0)

  // 4. Jarvis lets the team know (call to the team members who turned on Jarvis calls, 8 am to 9 pm).
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host
    let brief = [`- ${name} just filled the ${LABEL[type].toLowerCase()} form on the website.`, phone && `- Phone: ${phone.replace(/^\+1/, '').split('').join(' ')}.`, ...details.slice(0, 6).map(d => `- ${d}.`), texted ? '- We already texted them a thank-you.' : '- They did not get a text yet.', '- It is in the portal, under Contacts and Conversations.'].filter(Boolean).join('\n')
    if (appt) brief += `\n- They booked ${appt.when} on the website. It is on the Calendar.`
    const sms = (appt ? `New appointment ${appt.when}. ` : '') + `New website lead: ${name}${phone ? ' ' + phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : ''}, ${LABEL[type].toLowerCase()}${details[0] ? ' (' + details.slice(0, 2).join(', ') + ')' : ''}. It is in Contacts.`
    const urgent = type === 'foreclosure_help' ? ' URGENT, homeowner asking for foreclosure help' + (b.auction_date ? ` (auction ${clean(b.auction_date)})` : '') + '.' : ''
    await alertTeam({ db, host, orgId: org.id, peer, reason: `New website lead: ${LABEL[type].toLowerCase()}.${urgent}`, brief, kind: 'leads', sms: sms + urgent })
  } catch { /* alerts are best effort */ }

  return res.status(200).json({ ok: true, id: person?.id || null, texted, appointment: !!appt })
}

// A day and clock time in El Paso (Mountain time, with daylight saving) as an ISO instant.
function elPasoTime(day, hm) {
  const guess = new Date(`${day}T${hm}:00Z`)
  if (isNaN(guess)) return null
  const local = new Date(guess.toLocaleString('en-US', { timeZone: 'America/Denver' }))
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }))
  return new Date(guess.getTime() + (utc - local)).toISOString()
}
