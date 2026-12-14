// Calls placed by the AI through Twilio (Jarvis calling the team, the agent calling a customer who gave permission).
// The call is turn based: Twilio listens (speech to text), Claude answers, Cartesia speaks (Twilio's own voice as backup).
import crypto from 'node:crypto'
import { pushOrg } from './push.js'
import { sb, e164 } from './outreach.js'
import { systemPrompt, DEFAULT_AGENT, claude, SUMMARY_PROMPT } from './voice.js'

export const TZ = process.env.OUTREACH_TZ || 'America/Denver'
const auth = () => 'Basic ' + Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')
export const twilioReady = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)

// Signed links so only Twilio (with the link we gave it) can fetch a call's audio.
export const sign = (id, n) => crypto.createHmac('sha256', process.env.TWILIO_AUTH_TOKEN || 'x').update(`${id}:${n}`).digest('hex').slice(0, 24)

// Hour in El Paso. Customer calls only 9 am to 8 pm (the law allows 8 to 9; we keep a margin).
export function localHour(now = new Date()) { return +new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(now) }

// Office hours for incoming calls. Default: Monday to Saturday, 9 am to 5 pm in El Paso (Sunday closed).
export const OFFICE = { days: [1, 2, 3, 4, 5, 6], open: 9, close: 17 }
export function officeOf(cfg = {}) {
  const days = Array.isArray(cfg.office_days) && cfg.office_days.length ? cfg.office_days.map(Number) : OFFICE.days
  const open = Number.isFinite(+cfg.office_open) && cfg.office_open !== '' ? +cfg.office_open : OFFICE.open
  const close = Number.isFinite(+cfg.office_close) && cfg.office_close !== '' ? +cfg.office_close : OFFICE.close
  return { days, open, close }
}
export function officeOpen(cfg, now = new Date()) {
  const o = officeOf(cfg)
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(now)]
  const h = localHour(now)
  return o.days.includes(wd) && h >= o.open && h < o.close
}
export function officeText(cfg) {
  const o = officeOf(cfg), N = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const ampm = h => h === 0 ? '12 am' : h < 12 ? h + ' am' : h === 12 ? '12 pm' : (h - 12) + ' pm'
  const d = [...o.days].sort()
  const days = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1) ? `${N[d[0]]} to ${N[d[d.length - 1]]}` : d.map(x => N[x]).join(', ')
  return `${days}, ${ampm(o.open)} to ${ampm(o.close)} El Paso time`
}

export async function orgSettings(db, orgId) {
  const [o, s] = await Promise.all([db.rest(`orgs?id=eq.${orgId}&select=id,name,sms_number,active`), db.rest(`settings?org_id=eq.${orgId}&key=eq.voiceAgent&select=value`)])
  const org = (await o.json().catch(() => []))?.[0] || null
  const va = (await s.json().catch(() => []))?.[0]?.value || {}
  return { org, cfg: { ...DEFAULT_AGENT, ...va, company: org?.name || DEFAULT_AGENT.company } }
}

// Creates the call log row and asks Twilio to dial. Returns { ok, id } or { ok:false, code }.
export async function placeCall({ db, host, orgId, to, source, lang, data, parcelId = null, createdBy = null }) {
  if (!twilioReady()) return { ok: false, code: 'no_twilio' }
  const { org } = await orgSettings(db, orgId)
  const from = e164(process.env.TWILIO_VOICE_FROM) || e164(org?.sms_number)
  if (!from) return { ok: false, code: 'no_number' }
  const num = e164(to); if (!num) return { ok: false, code: 'bad_number' }
  const row = { org_id: orgId, parcel_id: parcelId, source, direction: 'out', phone: num, lang, transcript: [], data, status: 'dialing', created_by: createdBy }
  const ins = await db.rest('voice_calls', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) })
  const id = (await ins.json().catch(() => []))?.[0]?.id
  if (!id) return { ok: false, code: 'db_failed' }
  const base = `https://${host}/api/voice/agent?id=${id}`
  const form = new URLSearchParams({ To: num, From: from, Url: base, Method: 'POST', StatusCallback: base + '&status=1', StatusCallbackMethod: 'POST', Timeout: '25' })
  if (source === 'outbound') form.set('MachineDetection', 'Enable')
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Calls.json`, { method: 'POST', headers: { Authorization: auth(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { await db.rest(`voice_calls?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'failed', summary: j.message || 'Twilio rejected the call' }) }); return { ok: false, code: 'twilio_failed', detail: j.message } }
  await db.rest(`voice_calls?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ call_sid: j.sid }) })
  return { ok: true, id }
}

// What the AI is told on each kind of call.
export function callPrompt(call, cfg) {
  const lang = call.lang === 'es' ? 'es' : 'en', d = call.data || {}
  const speak = lang === 'es' ? 'Spanish (Mexican, warm, natural)' : 'English'
  if (call.source === 'jarvis') {
    return `You are Jarvis, the AI assistant of the ${cfg.company} team (a real estate company in El Paso, Texas). You are calling ${d.name || 'a team member'} on the phone.
Everything you write is spoken aloud. Speak ${speak}. One to three short sentences per turn, plain words, no lists or symbols. Say money and dates the way people say them.
Why you are calling: ${d.reason || 'a quick update of what needs attention in the portal'}.
What you know (from the portal, right now):
${String(d.brief || 'Nothing urgent.').slice(0, 6000)}
How the call goes: greet them by first name, say you are Jarvis, and give the most important item first in one or two sentences. Then ask if they want more detail or the next item. Answer questions only with what you know above; if it is not there, say it is in the portal. Never invent numbers.
When they are done or say goodbye, say a short goodbye and put [END] at the very end.`
  }
  if (call.source === 'phone') {
    return systemPrompt({ ...cfg, hours: officeText(cfg) }, lang) + `
This is an INCOMING call to the company line${call.data?.after_hours ? ', outside office hours, so nobody from the team is available right now' : ', and nobody from the team could pick up'}. You already greeted the caller.
First find out why they are calling. Many callers are buyers, renters or current tenants, not sellers: do NOT assume they want to sell. Take a complete message: who they are, why they are calling, the property they are asking about, and the best number and time to call back. Only if they want to sell a house, ask the seller questions above. Keep each reply to one or two short sentences, speak clearly and simply, and if you did not understand, ask them to repeat in a few words.
If they ask for a person, say someone from the team will call them back${call.data?.after_hours ? ' as soon as the office opens' : ' shortly'}. Never promise an exact time.
If the caller speaks Spanish, answer in Spanish and put the token [ES] at the very end of your reply. If they speak English, reply in English.`
  }
  // Customer call: the same agent as the phone line, calling someone who gave permission.
  return systemPrompt(cfg, lang) + `
This is an OUTBOUND call you are making. The person is ${d.name || 'the customer'}${d.address ? `, about the property at ${d.address}` : ''}. They gave permission to be contacted (${d.consent || 'consent on file'}).
Opening, required: say your name, that you are an AI assistant calling from ${cfg.company}, why you are calling in a few words, and ask if now is a good time. Mention the call may be recorded.
${d.goal ? `Goal of this call: ${d.goal}\n` : ''}If they say it is not a good time, offer to call back later and ask when. If they ask not to be called again, apologize, confirm they will not be called again, say goodbye and put [OPTOUT] [END] at the end.`
}

// Spoken text for a turn: Cartesia link (signed) or Twilio's own voice if Cartesia is not set.
export function speakXml(host, id, n, text, lang) {
  if (process.env.CARTESIA_API_KEY) return `<Play>https://${host}/api/voice/say?id=${id}&amp;n=${n}&amp;s=${sign(id, n)}</Play>`
  return sayXml(text, lang)
}
// Twilio's own voice: always works, used when the custom voice can't be made.
export function sayXml(text, lang) {
  const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<Say voice="${lang === 'es' ? (process.env.TWILIO_VOICE_ES || 'Google.es-US-Chirp3-HD-Aoede') : (process.env.TWILIO_VOICE_EN || 'Google.en-US-Chirp3-HD-Aoede')}" language="${lang === 'es' ? 'es-US' : 'en-US'}">${x(text)}</Say>`
}
// Makes the custom voice audio before answering Twilio and saves it, so a voice failure never drops the call:
// if the audio can't be made in time, the line is spoken with Twilio's own voice instead.
// While the custom voice is failing (e.g. out of credits) skip it for a while so each turn answers fast.
let voiceDownUntil = 0
const voiceIds = {}
export async function speakSafe(db, cfg, text, lang) {
  const clean = String(text || '').replace(/[—–]/g, ', ').slice(0, 900)
  if (!clean) return ''
  if (!process.env.CARTESIA_API_KEY || !db?.ok || Date.now() < voiceDownUntil) return sayXml(clean, lang)
  try {
    const vk = lang + '|' + (cfg['voice_' + lang] || cfg.voice || '')
    const voice = voiceIds[vk] || (voiceIds[vk] = await pickVoice(cfg, lang).catch(() => null))
    if (!voice) return sayXml(clean, lang)
    const key = audioKey(clean, voice, lang)
    const x = s => String(s).replace(/&/g, '&amp;')
    if (await audioCached(db, key)) return `<Play>${x(audioUrl(db, key))}</Play>`
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 4000)
    const r = await fetch('https://api.cartesia.ai/tts/bytes', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${process.env.CARTESIA_API_KEY}`, 'Cartesia-Version': process.env.CARTESIA_VERSION || '2026-08-14', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: process.env.CARTESIA_MODEL || 'sonic-3.6', transcript: clean, voice: { id: voice }, language: lang, output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 16000 } }),
    }).catch(() => null).finally(() => clearTimeout(tm))
    if (!r?.ok) { console.error('voice: custom voice failed', r?.status); voiceDownUntil = Date.now() + 15 * 60 * 1000; return sayXml(clean, lang) }
    const buf = Buffer.from(await r.arrayBuffer())
    if (await audioStore(db, key, buf)) return `<Play>${x(audioUrl(db, key))}</Play>`
    return sayXml(clean, lang)
  } catch (e) { console.error('voice:', e.message); return sayXml(clean, lang) }
}

export async function pickVoice(cfg, lang) {
  if (cfg['voice_' + lang]) return cfg['voice_' + lang]
  if (cfg.voice) return cfg.voice
  const r = await fetch('https://api.cartesia.ai/voices?limit=100', { headers: { Authorization: `Bearer ${process.env.CARTESIA_API_KEY}`, 'Cartesia-Version': process.env.CARTESIA_VERSION || '2026-08-14' } }).catch(() => null)
  const j = r?.ok ? await r.json() : null
  const list = Array.isArray(j) ? j : (j?.data || [])
  return list.find(v => String(v.language || '').startsWith(lang))?.id || null
}

// End of a call (Twilio status callback): duration, summary and the caller's details; for incoming calls,
// Jarvis calls the team when it is important (hot lead or they asked for a person).
export async function finishCall({ db, host, call, p }) {
  const lang = call.lang === 'es' ? 'es' : 'en'
  const done = { status: p.CallStatus || 'completed', duration_sec: +p.CallDuration || call.duration_sec || 0 }
  const tr = call.transcript || []
  const talked = tr.some(x => x.role === 'caller')
  let data = null
  if ((call.source === 'outbound' || call.source === 'phone') && talked && process.env.ANTHROPIC_API_KEY) {
    const lines = tr.map(x => `${x.role === 'agent' ? 'Assistant' : 'Person'}: ${x.text}`).join('\n')
    const out = await claude({ system: SUMMARY_PROMPT, messages: [{ role: 'user', content: `Language for summary and next_step: ${lang === 'es' ? 'Spanish' : 'English'}\n${call.source === 'phone' ? 'This was an incoming call to the company line. The caller phone number is ' + (call.phone || 'unknown') + '.\n' : ''}\n${lines}` }], max: 700 }).catch(() => '')
    const m = out.match(/\{[\s\S]*\}/); try { data = m ? JSON.parse(m[0]) : null } catch { data = null }
    if (data) Object.assign(done, { summary: data.summary || null, interest: data.interest || null, data: { ...(call.data || {}), ...data } })
  }
  if (!done.summary && !call.summary) {
    if (call.source === 'phone') done.summary = call.data?.answered ? (lang === 'es' ? 'Contestó alguien del equipo.' : 'Answered by the team.') : talked ? (lang === 'es' ? 'Llamada atendida por la IA.' : 'Call handled by the AI.') : (lang === 'es' ? 'Colgó antes de hablar.' : 'Hung up before talking.')
    else done.summary = talked ? (lang === 'es' ? 'Llamada completada.' : 'Call completed.') : (lang === 'es' ? `No contestó (${p.CallStatus || 'sin respuesta'}).` : `No answer (${p.CallStatus || 'no answer'}).`)
  }
  if (call.source === 'phone' && call.data?.answered) done.reviewed = true
  await db.rest(`voice_calls?id=eq.${call.id}`, { method: 'PATCH', body: JSON.stringify(done) })
  const who = (call.phone || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')
  if (call.source === 'phone' && talked) await pushOrg(db, call.org_id, 'leads', { title: `${data?.interest === 'hot' ? '🔥 ' : ''}Call from ${data?.name || who || 'a caller'}`, body: done.summary || data?.summary || '', url: '/portal/#/calls' }).catch(() => 0)
  else if (call.source === 'phone' && !call.data?.answered) await pushOrg(db, call.org_id, 'leads', { title: `Missed call${who ? ' from ' + who : ''}`, body: `${call.data?.line ? call.data.line + '. ' : ''}Tap to call back.`, url: '/portal/#/calls' }).catch(() => 0)
  const hotCall = call.source === 'phone' && data && (data.interest === 'hot' || data.wants_human) && !data.do_not_contact
  if (call.source === 'phone' && talked && !call.data?.answered && !hotCall) await jarvisText({ db, orgId: call.org_id, kind: 'calls', text: `Ava took a ${call.data?.line ? call.data.line + ' ' : ''}call from ${data?.name || fmt(call.phone) || 'a caller'}${data?.name && call.phone ? ' ' + fmt(call.phone) : ''}: ${done.summary || data?.summary || 'no summary'} Details in the portal.` }).catch(() => 0)
  if (hotCall) await alertCall({ db, host, call, data }).catch(e => console.error('jarvis alert', e.message))
}

// A call the team answered: the live transcript lines become the call transcript, Claude writes the summary and
// Jarvis texts it. Caller = inbound track, team member = outbound track (what the caller hears).
export async function finishTeamCall({ db, id }) {
  const call = (await (await db.rest(`voice_calls?id=eq.${id}&select=*`)).json().catch(() => []))?.[0]
  if (!call || !call.data?.answered) return 0
  const rows = await (await db.rest(`call_lines?call_id=eq.${id}&order=seq.asc,id.asc&select=track,text`)).json().catch(() => [])
  if (!Array.isArray(rows) || !rows.length) return 0
  // Incoming call: the caller is the inbound track. Click-to-call: the team member's leg is the inbound track.
  const teamIsInbound = !!call.data?.manual
  const tr = rows.map(r => ({ role: (/outbound/.test(r.track) !== teamIsInbound) ? 'agent' : 'caller', text: r.text }))
  const lang = call.lang === 'es' ? 'es' : 'en'
  const done = { transcript: tr, ...(call.data?.manual ? { status: 'completed' } : {}) }
  if (process.env.ANTHROPIC_API_KEY && tr.some(x => x.role === 'caller')) {
    const lines = tr.map(x => `${x.role === 'agent' ? 'Team member' : 'Caller'}: ${x.text}`).join('\n')
    const out = await claude({ system: SUMMARY_PROMPT, messages: [{ role: 'user', content: `Language for summary and next_step: ${lang === 'es' ? 'Spanish' : 'English'}\n${call.data?.manual ? `This was a call a person on the team (${call.data?.by || 'the team'}) made to a customer from the portal (not the AI). The customer phone number is ${call.phone || 'unknown'}.` : `This was an incoming call to the company line answered by a person on the team (not the AI). The caller phone number is ${call.phone || 'unknown'}.`} The transcript is automatic and may have small errors.\n\n${lines}` }], max: 700 }).catch(() => '')
    const m = out.match(/\{[\s\S]*\}/); let data = null; try { data = m ? JSON.parse(m[0]) : null } catch { data = null }
    if (data) Object.assign(done, { summary: data.summary || call.summary, interest: data.interest || null, data: { ...(call.data || {}), ...data, answered: true } })
  }
  await db.rest(`voice_calls?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(done) })
  if (done.summary && done.summary !== call.summary) await jarvisText({ db, orgId: call.org_id, kind: 'calls', text: `${call.data?.line ? call.data.line + ' c' : 'C'}all with ${done.data?.name || fmt(call.phone) || 'a caller'}${done.data?.name && call.phone ? ' ' + fmt(call.phone) : ''}: ${done.summary}${done.data?.next_step ? ' Next: ' + done.data.next_step : ''} Transcript in the portal.` }).catch(() => 0)
  return tr.length
}

// Jarvis calls the team members who turned on Jarvis calls (8 am to 9 pm El Paso time).
// Once per person who reached out every 3 hours, so a long chat does not ring the team again and again.
export async function alertTeam({ db, host, orgId, peer, reason, brief, kind = 'hot', sms = null }) {
  // Once every 3 hours per person (texts and calls alike), so a long hot chat does not flood the team.
  if (peer) {
    const since = new Date(Date.now() - 3 * 3600e3).toISOString()
    const recent = await (await db.rest(`voice_calls?org_id=eq.${orgId}&source=eq.jarvis&data->>peer=eq.${encodeURIComponent(peer)}&started_at=gt.${encodeURIComponent(since)}&select=id&limit=1`)).json().catch(() => [])
    if (Array.isArray(recent) && recent.length) return 0
  }
  if (sms) await jarvisText({ db, orgId, kind, text: sms }).catch(() => 0)
  const h = localHour(); if (h < 8 || h >= 21) return 0
  const team0 = await (await db.rest(`team_members?org_id=eq.${orgId}&jarvis_call=is.true&phone=not.is.null&role=in.(admin,agent)&select=full_name,email,phone,call_lang`)).json().catch(() => [])
  // Plus the people in "Jarvis by text" who asked for calls about urgent leads (Ava passed a call, a hot text...).
  const { cfg: jc, people } = await jarvisPeople(db, orgId)
  const team = [...(Array.isArray(team0) ? team0 : []).map(m => ({ ...m, phone: e164(m.phone) }))]
  if (jc.on !== false) for (const p of people) if (p.calls.includes('leads') && !team.some(m => m.phone === p.phone)) team.push({ full_name: p.name, phone: p.phone, call_lang: p.lang })
  let n = 0
  for (const m of team.filter(m => m.phone).slice(0, 4)) {
    const r = await placeCall({ db, host, orgId, to: m.phone, source: 'jarvis', lang: m.call_lang === 'es' ? 'es' : 'en', data: { name: m.full_name || m.email, reason, brief, peer: peer || null } })
    if (r.ok) n++
  }
  return n
}
// Jarvis by text: short alerts to the team's cells from the company number (new leads, hot texts, calls, late payments,
// the morning summary). Who gets them: Settings > Jarvis by text; if nobody is set, the "transfer to" cell (Robert).
// 7 am to 10 pm only; outside those hours the push notification and the bell still have it.
// Who Jarvis texts, and about what. Settings "jarvisTexts":
//   people: [{ name, phone, kinds: ['leads','calls','texts','payments','summary'], calls: ['leads','payments'] }]
//            kinds = what Jarvis texts them about; calls = what Jarvis also CALLS them about
//            (leads: Ava passed a call or a hot lead; payments: late or due today). Old "call: true" = payments.
//   Older format { to: [...], kinds: [...] } still works. With nothing set: the "Transfer to" cell, every topic.
export async function jarvisPeople(db, orgId) {
  const cfg = (await (await db.rest(`settings?org_id=eq.${orgId}&key=eq.jarvisTexts&select=value`)).json().catch(() => []))?.[0]?.value || {}
  const ALL = ['leads', 'appointments', 'calls', 'texts', 'payments', 'summary']
  let people = (Array.isArray(cfg.people) ? cfg.people : []).map(p => ({ name: String(p.name || '').slice(0, 60), phone: e164(p.phone), kinds: Array.isArray(p.kinds) ? p.kinds : ALL, calls: Array.isArray(p.calls) ? p.calls : p.call ? ['payments'] : [], lang: p.lang === 'es' ? 'es' : 'en' })).filter(p => p.phone)
  if (!people.length) {
    let to = (Array.isArray(cfg.to) ? cfg.to : String(cfg.to || '').split(/[,;\n]/)).map(e164).filter(Boolean)
    if (!to.length) {
      const va = (await (await db.rest(`settings?org_id=eq.${orgId}&key=eq.voiceAgent&select=value`)).json().catch(() => []))?.[0]?.value || {}
      const tr = e164(va.transfer); if (tr) to = [tr]
    }
    people = [...new Set(to)].map(phone => ({ name: '', phone, kinds: Array.isArray(cfg.kinds) ? cfg.kinds : ALL, calls: [], lang: 'en' }))
  }
  return { cfg, people }
}
// Old name kept for callers that only need the numbers (team numbers never get AI replies).
export async function jarvisTeamNumbers(db, orgId) {
  const { cfg, people } = await jarvisPeople(db, orgId)
  return { cfg, to: [...new Set(people.map(p => p.phone))] }
}
export async function jarvisText({ db, orgId, kind, text }) {
  const h = localHour(); if (h < 7 || h >= 22) return 0
  const { cfg, people } = await jarvisPeople(db, orgId)
  if (cfg.on === false) return 0
  // Appointment notices go to everyone who gets lead alerts too, so saved settings from before keep working.
  const to = [...new Set(people.filter(p => !kind || p.kinds.includes(kind) || (kind === 'appointments' && p.kinds.includes('leads'))).map(p => p.phone))]
  if (!to.length) return 0
  const org = (await (await db.rest(`orgs?id=eq.${orgId}&select=sms_number`)).json().catch(() => []))?.[0]
  if (!org?.sms_number) return 0
  const body = `Jarvis: ${String(text).replace(/\s+/g, ' ').trim()}`.slice(0, 600)
  const { sendSms } = await import('./outreach.js')
  let n = 0
  for (const num of to.slice(0, 6)) { const r = await sendSms({ from: org.sms_number, to: num, body }).catch(() => null); if (r?.ok) n++ }
  return n
}
// Jarvis calls the people marked "call" for this topic (8 am to 9 pm El Paso) and tells them the brief.
export async function jarvisCallPeople({ db, host, orgId, kind, reason, brief }) {
  const h = localHour(); if (h < 8 || h >= 21) return 0
  const { cfg, people } = await jarvisPeople(db, orgId)
  if (cfg.on === false) return 0
  let n = 0
  for (const p of people.filter(x => x.calls.includes(kind)).slice(0, 3)) {
    const r = await placeCall({ db, host, orgId, to: p.phone, source: 'jarvis', lang: p.lang, data: { name: p.name || 'there', reason, brief } }).catch(() => null)
    if (r?.ok) n++
  }
  return n
}

const spell = v => String(v || '').replace(/^\+1/, '').split('').join(' ')
const fmt = p => String(p || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')

async function alertCall({ db, host, call, data }) {
  const who = data.name || 'A caller'
  const brief = [`- ${who} just called the company line${call.phone ? ' from ' + spell(call.phone) : ''}.`, data.property_address && `- Property: ${data.property_address}.`, data.motivation && `- Why: ${data.motivation}.`, data.timeline && `- Timeline: ${data.timeline}.`, data.best_time && `- Best time to call back: ${data.best_time}.`, data.wants_human && '- They asked to talk to a person.', data.next_step && `- Next step: ${data.next_step}`, '- The full call is in the portal, under Conversations and AI calls.'].filter(Boolean).join('\n')
  const sms = `${data.interest === 'hot' ? '🔥 Hot call' : 'Call'} from ${who}${call.phone ? ' ' + fmt(call.phone) : ''}${data.property_address ? ', ' + data.property_address : ''}. ${data.wants_human ? 'Wants to talk to a person. ' : ''}${data.summary || data.next_step || ''} Details in the portal.`
  return alertTeam({ db, host, orgId: call.org_id, peer: call.phone, reason: data.wants_human ? 'A caller asked to talk to a person.' : 'A hot lead just called the company line.', brief, kind: 'calls', sms })
}

// A text that matters (the AI marked it hot, or the person asked for someone from the team): Jarvis calls the team.
export async function alertText({ db, host, orgId, peer, text, reply, who, address, asked }) {
  const brief = [`- ${who || 'Someone'} just texted the company number${peer ? ' from ' + spell(peer) : ''}${address ? ', about ' + address : ''}.`, `- They wrote: ${String(text).slice(0, 300)}`, reply && `- The AI answered: ${String(reply).slice(0, 300)}`, asked && '- They want someone from the team to reach out.', '- The whole chat is in the portal, under Conversations.'].filter(Boolean).join('\n')
  const sms = `${asked ? 'Wants to talk to the team' : '🔥 Hot text'}: ${who || 'someone'} ${peer ? fmt(peer) : ''}${address ? ' about ' + address : ''} wrote "${String(text).slice(0, 140)}". Reply to them from the portal, Conversations.`
  return alertTeam({ db, host, orgId, peer, reason: asked ? 'Someone who texted wants to talk to the team.' : 'A hot lead just texted the company number.', brief, kind: 'texts', sms })
}

// The opening line of an incoming call (from the greeting in the settings).
export function openingText(cfg, data = {}, lang = 'en') {
  const fill = g => String(g || '').replace(/\{\{(\w+)\}\}/g, (_, k) => cfg[k] ?? '')
  // Spanish option first (short), then the open-ended greeting, so Spanish speakers don't wait through English.
  const g = fill(lang === 'es' ? (cfg.greeting_in_es || cfg.greeting_es) : (cfg.greeting_in_en || cfg.greeting_en))
  let t = data.auto_lang && lang === 'en' ? `Para español, oprima dos. ${g}` : g
  if (data.after_hours) t += lang === 'es' ? ' La oficina está cerrada ahorita, pero con gusto le tomo el mensaje.' : ' Our office is closed right now, but I can take a message for the team.'
  return t
}

// Listen for the caller's answer (speech, and on the first turn of an incoming call also the 2 key for Spanish).
export function gatherXml(id, lang, speech, dtmf = false) {
  return `<Gather input="${dtmf ? 'speech dtmf" numDigits="1' : 'speech'}" language="${lang === 'es' ? 'es-MX' : 'en-US'}" speechTimeout="auto"${lang === 'en' ? ' speechModel="phone_call" enhanced="true"' : ''} actionOnEmptyResult="true" action="/api/voice/agent?id=${id}" method="POST">${speech}</Gather>`
}

// Audio cache in Supabase Storage (public bucket "voice-cache"): lines that repeat, like the greeting, are made
// once by Cartesia and then Twilio plays the saved file directly, so the call is answered with no wait.
export const audioKey = (text, voice, lang) => crypto.createHash('sha1').update(`${voice}|${lang}|${process.env.CARTESIA_MODEL || 'sonic-3.6'}|16k|${text}`).digest('hex')
export const audioUrl = (db, key) => `${db.url}/storage/v1/object/public/voice-cache/${key}.wav`
export async function audioCached(db, key) {
  const r = await fetch(audioUrl(db, key), { method: 'HEAD' }).catch(() => null)
  return !!r?.ok
}
export async function audioStore(db, key, buf) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY, h = { apikey: k, Authorization: `Bearer ${k}` }
  const put = () => fetch(`${db.url}/storage/v1/object/voice-cache/${key}.wav`, { method: 'POST', headers: { ...h, 'Content-Type': 'audio/wav', 'x-upsert': 'true' }, body: buf }).catch(() => null)
  let r = await put()
  if (!r?.ok) {
    await fetch(`${db.url}/storage/v1/bucket`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'voice-cache', name: 'voice-cache', public: true }) }).catch(() => null)
    r = await put()
  }
  return !!r?.ok
}

export { sb }
