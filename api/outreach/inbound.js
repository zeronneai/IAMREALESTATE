// Twilio webhook. Set it on each company number: "A message comes in" -> POST https://<portal>/api/outreach/inbound
// Also receives delivery status updates (?status=1). Replies land in Conversations; STOP opts the number out.
import { alertText, jarvisTeamNumbers, jarvisText } from '../_lib/calls.js'
import { pushOrg } from '../_lib/push.js'
import { e164, STOP_WORDS, START_WORDS, sb, twilioValid, stopOnReply, orgByNumber } from '../_lib/outreach.js'
import { smsAgentReply, xmlEscape } from '../_lib/smsagent.js'

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/xml')
  const empty = () => res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
  if (req.method !== 'POST') return res.status(405).send('<Response/>')
  let p = req.body || {}
  if (typeof p === 'string') p = Object.fromEntries(new URLSearchParams(p))
  const host = req.headers['x-forwarded-host'] || req.headers.host
  if (!twilioValid(req.headers['x-twilio-signature'], `https://${host}${req.url}`, p)) return res.status(403).send('<Response/>')
  const db = sb(); if (!db.ok) return empty()

  if (String(req.query?.status || '') === '1') {
    if (p.MessageSid && p.MessageStatus) await db.rest(`messages?provider_id=eq.${encodeURIComponent(p.MessageSid)}`, { method: 'PATCH', body: JSON.stringify({ status: p.MessageStatus, ...(p.ErrorCode ? { error: String(p.ErrorCode) } : {}) }) })
    return empty()
  }

  // Senders outside the US (e.g. a team member testing from Mexico) are saved too, but the AI reply is only
  // stored in the portal, never texted back: our approved A2P campaign covers US numbers only.
  const intl = !e164(p.From) && /^\+\d{8,15}$/.test(String(p.From || '').replace(/[^\d+]/g, ''))
  const to = e164(p.To), from = e164(p.From) || (intl ? String(p.From).replace(/[^\d+]/g, '') : null), text = String(p.Body || '').slice(0, 1600)
  if (!to || !from) return empty()
  const { org: orgRow } = await orgByNumber(db, to, 'id,name,active')
  const org = orgRow?.id
  if (!org) return empty()
  const last = (await (await db.rest(`messages?org_id=eq.${org}&peer=eq.${encodeURIComponent(from)}&parcel_id=not.is.null&select=parcel_id&order=created_at.desc&limit=1`)).json())?.[0]
  await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: org, parcel_id: last?.parcel_id || null, channel: 'sms', direction: 'in', peer: from, body: text || '(media)', status: 'received', provider_id: p.MessageSid || null, read: false }) })
  await pushOrg(db, org, 'texts', { title: `Text from ${from.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')}`, body: text || '(photo)', url: '/portal/#/inbox' }).catch(() => 0)
  await stopOnReply(org, from, 'sms')
  if (STOP_WORDS.test(text)) await db.rest('opt_outs', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ org_id: org, channel: 'sms', peer: from }) })
  else if (START_WORDS.test(text)) await db.rest(`opt_outs?org_id=eq.${org}&channel=eq.sms&peer=eq.${encodeURIComponent(from)}`, { method: 'DELETE' })
  // "C" (or yes / confirm / sí) after a reminder confirms their next appointment.
  else if (/^\s*(c|confirm|confirmed|yes|y|si|sí|ok)\s*[.!]?\s*$/i.test(text)) {
    const ap = (await (await db.rest(`appointments?org_id=eq.${org}&with_phone=eq.${encodeURIComponent(from)}&status=eq.scheduled&starts_at=gt.${encodeURIComponent(new Date().toISOString())}&order=starts_at.asc&limit=1&select=id,title,starts_at,with_name`)).json().catch(() => []))?.[0]
    if (ap) {
      await db.rest(`appointments?id=eq.${ap.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
      const when = new Date(ap.starts_at).toLocaleString('en-US', { timeZone: 'America/Denver', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      await jarvisText({ db, orgId: org, kind: 'leads', text: `${ap.with_name || 'The customer'} confirmed the appointment ${when} (${ap.title}).` }).catch(() => 0)
    }
  }
  // Anything else: the AI text agent answers if the company turned it on (and no person is handling this chat).
  // Never to the team's own cells (someone replying to a Jarvis text).
  else if (text && orgRow.active !== false && !(await jarvisTeamNumbers(db, org).catch(() => ({ to: [] }))).to.includes(from)) {
    const opted = await (await db.rest(`opt_outs?org_id=eq.${org}&channel=eq.sms&peer=eq.${encodeURIComponent(from)}&select=peer`)).json().catch(() => [])
    if (!opted?.length) {
      const r = await smsAgentReply({ org: orgRow, peer: from, text }).catch(e => { console.error('sms agent', e.message); return null })
      // Something that matters: Jarvis calls the team right away (8 am to 9 pm, once every 3 hours per person).
      if (r && (r.hot || r.handoff)) {
        const host = req.headers['x-forwarded-host'] || req.headers.host
        const addr = last?.parcel_id ? (await (await db.rest(`parcels?id=eq.${last.parcel_id}&select=address`)).json().catch(() => []))?.[0]?.address : null
        await alertText({ db, host, orgId: org, peer: from, text, reply: r.reply, who: r.person?.name, address: addr, asked: r.handoff && !r.hot }).catch(e => console.error('jarvis text alert', e.message))
      }
      // A new conversation (nothing from this number in 12 hours): Jarvis texts the team so nobody misses it.
      else if (r) {
        const since = new Date(Date.now() - 12 * 3600e3).toISOString()
        const prev = await (await db.rest(`messages?org_id=eq.${org}&peer=eq.${encodeURIComponent(from)}&direction=eq.in&created_at=lt.${encodeURIComponent(new Date(Date.now() - 5000).toISOString())}&created_at=gt.${encodeURIComponent(since)}&select=id&limit=1`)).json().catch(() => [])
        if (!prev?.length) await jarvisText({ db, orgId: org, kind: 'texts', text: `New text from ${r.person?.name || from.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')}: "${text.slice(0, 140)}". Ava answered${r.reply ? ': "' + String(r.reply).slice(0, 120) + '"' : ''}.` }).catch(() => 0)
      }
      if (r?.reply) {
        await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: org, parcel_id: last?.parcel_id || null, channel: 'sms', direction: 'out', peer: from, body: r.reply, status: intl ? 'agent_test' : 'agent', read: true }) })
        if (intl) return empty()
        return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${xmlEscape(r.reply)}</Message></Response>`)
      }
    }
  }
  return empty()
}
