// POST /api/lead: every form on the public website lands here.
// Saves (or updates) the person in Contacts, puts the request in Conversations as an unread message,
// texts a thank-you if they checked the SMS box, and has Jarvis alert the team.
import { e164, isEmail, sb, sendSms } from './_lib/outreach.js'
import { siteOrg } from './_lib/pay.js'
import { alertTeam } from './_lib/calls.js'
import { pushOrg } from './_lib/push.js'

const KIND = { foreclosure_help: 'seller', cash_offer: 'seller', management: 'seller', rental: 'renter', investor: 'investor', contact: 'other', tour: 'buyer', buyer: 'buyer', home: 'buyer' }
const LABEL = { foreclosure_help: 'Foreclosure help request', cash_offer: 'Cash offer request', management: 'Property management request', rental: 'Rental application', investor: 'Investor sign up', contact: 'Contact form', tour: 'Home tour request', buyer: 'Buyer inquiry', home: 'Home inquiry' }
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

  await pushOrg(db, org.id, 'leads', { title: `New lead: ${name}`, body: `${LABEL[type]}${details[0] ? ' · ' + details[0] : ''}`, url: '/portal/#/contacts' }).catch(() => 0)

  // 4. Jarvis lets the team know (call to the team members who turned on Jarvis calls, 8 am to 9 pm).
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host
    const brief = [`- ${name} just filled the ${LABEL[type].toLowerCase()} form on the website.`, phone && `- Phone: ${phone.replace(/^\+1/, '').split('').join(' ')}.`, ...details.slice(0, 6).map(d => `- ${d}.`), texted ? '- We already texted them a thank-you.' : '- They did not get a text yet.', '- It is in the portal, under Contacts and Conversations.'].filter(Boolean).join('\n')
    const sms = `New website lead: ${name}${phone ? ' ' + phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : ''}, ${LABEL[type].toLowerCase()}${details[0] ? ' (' + details.slice(0, 2).join(', ') + ')' : ''}. It is in Contacts.`
    const urgent = type === 'foreclosure_help' ? ' URGENT, homeowner asking for foreclosure help' + (b.auction_date ? ` (auction ${clean(b.auction_date)})` : '') + '.' : ''
    await alertTeam({ db, host, orgId: org.id, peer, reason: `New website lead: ${LABEL[type].toLowerCase()}.${urgent}`, brief, kind: 'leads', sms: sms + urgent })
  } catch { /* alerts are best effort */ }

  return res.status(200).json({ ok: true, id: person?.id || null, texted })
}
