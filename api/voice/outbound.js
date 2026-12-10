// POST /api/voice/outbound  Calls made by the AI, started from the portal. Signed in team only.
//   { action: 'me' }                                  -> { phone, jarvis_call, ready }
//   { action: 'my_phone', phone, jarvis_call }        -> saves where Jarvis calls me
//   { action: 'call_me', brief, lang, reason }        -> Jarvis calls my phone now
//   { action: 'call_lead', to, name, address, parcelId, consent, goal, lang } -> the AI agent calls a customer
// Customer calls are only allowed with permission on file, not on the do-not-call or opt-out list, 9 am to 8 pm El Paso time.
import { body as readBody, only, guard } from '../_lib/util.js'
import { sb, e164, orgByNumber } from '../_lib/outreach.js'
import { placeCall, localHour, twilioReady, orgSettings } from '../_lib/calls.js'

export default async function handler(req, res) {
  if (!only(req, res)) return
  const a = await guard(req, res); if (!a) return
  const db = sb(); if (!db.ok) return res.status(503).json({ code: 'not_configured' })
  const me = (await (await db.rest(`team_members?user_id=eq.${a.user.id}&select=user_id,org_id,role,email,full_name,phone,jarvis_call,call_lang`)).json().catch(() => []))?.[0]
  if (!me) return res.status(403).json({ code: 'forbidden' })
  const b = readBody(req)
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const lang = b.lang === 'es' ? 'es' : 'en'

  if (b.action === 'me') return res.status(200).json({ phone: me.phone || '', jarvis_call: me.jarvis_call !== false, lang: me.call_lang || 'en', ready: twilioReady() })

  if (b.action === 'my_phone') {
    const phone = b.phone ? e164(b.phone) : null
    if (b.phone && !phone) return res.status(400).json({ code: 'bad_number' })
    await db.rest(`team_members?user_id=eq.${a.user.id}`, { method: 'PATCH', body: JSON.stringify({ phone, jarvis_call: b.jarvis_call !== false, call_lang: lang }) })
    return res.status(200).json({ ok: true, phone })
  }

  if (b.action === 'call_me') {
    if (!me.phone) return res.status(400).json({ code: 'no_phone' })
    const out = await placeCall({ db, host, orgId: me.org_id, to: me.phone, source: 'jarvis', lang, createdBy: a.user.id,
      data: { name: me.full_name || me.email, reason: String(b.reason || 'They asked you to call them from the portal.').slice(0, 300), brief: String(b.brief || '').slice(0, 6000) } })
    return res.status(out.ok ? 200 : 400).json(out)
  }

  if (b.action === 'call_lead') {
    if (!['admin', 'agent'].includes(me.role)) return res.status(403).json({ code: 'forbidden' })
    const to = e164(b.to)
    if (!to) return res.status(400).json({ code: 'bad_number' })
    if (!b.consent) return res.status(400).json({ code: 'no_consent' })
    const h = localHour()
    if (h < 9 || h >= 20) return res.status(400).json({ code: 'quiet_hours' })
    const opted = await (await db.rest(`opt_outs?org_id=eq.${me.org_id}&channel=eq.call&peer=eq.${encodeURIComponent(to)}&select=peer`)).json().catch(() => [])
    if (opted?.length) return res.status(400).json({ code: 'opted_out' })
    if (b.dnc) return res.status(400).json({ code: 'dnc' })
    const out = await placeCall({ db, host, orgId: me.org_id, to, source: 'outbound', lang, createdBy: a.user.id, parcelId: /^[0-9a-f-]{36}$/i.test(b.parcelId || '') ? b.parcelId : null,
      data: { name: String(b.name || '').slice(0, 120), address: String(b.address || '').slice(0, 200), consent: String(b.consent).slice(0, 120), goal: String(b.goal || '').slice(0, 400), by: me.email } })
    return res.status(out.ok ? 200 : 400).json(out)
  }
  // Click-to-call: a person on the team calls a customer from the portal. Twilio rings the team member's cell first;
  // when they answer, it dials the customer from the company number (the line they pick), so the customer sees the
  // company and the call is logged, transcribed and summarized like any call the team answers.
  if (b.action === 'bridge') {
    if (!['admin', 'agent', 'finance'].includes(me.role)) return res.status(403).json({ code: 'forbidden' })
    if (!twilioReady()) return res.status(400).json({ code: 'no_twilio' })
    if (!me.phone) return res.status(400).json({ code: 'no_phone' })
    const to = e164(b.to); if (!to) return res.status(400).json({ code: 'bad_number' })
    if (to === e164(me.phone)) return res.status(400).json({ code: 'bad_number' })
    const h = localHour(); if (h < 9 || h >= 20) return res.status(400).json({ code: 'quiet_hours' })
    const opted = await (await db.rest(`opt_outs?org_id=eq.${me.org_id}&channel=in.(call,sms)&peer=eq.${encodeURIComponent(to)}&select=peer`)).json().catch(() => [])
    if (opted?.length) return res.status(400).json({ code: 'opted_out' })
    if (b.dnc) return res.status(400).json({ code: 'dnc' })
    const { org } = await orgSettings(db, me.org_id)
    let from = e164(org?.sms_number)
    const pick = e164(b.from)
    if (pick && pick !== from) { const hit = await orgByNumber(db, pick, 'id'); if (hit.org?.id === me.org_id) from = pick }
    if (!from) return res.status(400).json({ code: 'no_number' })
    const row = { org_id: me.org_id, parcel_id: /^[0-9a-f-]{36}$/i.test(b.parcelId || '') ? b.parcelId : null, source: 'outbound', direction: 'out', phone: to, lang, transcript: [], status: 'dialing', created_by: a.user.id,
      data: { answered: true, manual: true, by: me.full_name || me.email, name: String(b.name || '').slice(0, 120), address: String(b.address || '').slice(0, 200), line: from } }
    const ins = await db.rest('voice_calls', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) })
    const id = (await ins.json().catch(() => []))?.[0]?.id
    if (!id) return res.status(500).json({ code: 'db_failed' })
    const x = v => String(v).replace(/[<>&"]/g, '')
    // No recorded message is played to the customer (that would count as a prerecorded call); the team member is told
    // the call is transcribed and should mention it if the customer is outside Texas.
    const twiml = `<Response><Say voice="Google.en-US-Chirp3-HD-Aoede" language="en-US">Connecting your call. It will be transcribed.</Say>`
      + `<Start><Transcription name="team" statusCallbackUrl="https://${x(host)}/api/voice/transcript?id=${id}" transcriptionEngine="deepgram" speechModel="nova-3" languageCode="${x(process.env.TRANSCRIBE_LANG || 'multi')}" track="both_tracks" inboundTrackLabel="team" outboundTrackLabel="caller"/></Start>`
      + `<Dial callerId="${x(from)}" timeout="30" answerOnBridge="true"><Number>${x(to)}</Number></Dial></Response>`
    const form = new URLSearchParams({ To: e164(me.phone), From: from, Twiml: twiml, Timeout: '25' })
    const auth = 'Basic ' + Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Calls.json`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { await db.rest(`voice_calls?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'failed', summary: j.message || 'Twilio rejected the call' }) }); return res.status(400).json({ code: 'twilio_failed', detail: j.message }) }
    await db.rest(`voice_calls?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ call_sid: j.sid, status: 'in-progress' }) })
    return res.status(200).json({ ok: true, id, me: me.phone })
  }
  return res.status(400).json({ code: 'bad_action' })
}
