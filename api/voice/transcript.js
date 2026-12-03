// POST /api/voice/transcript?id=<call id>  Live transcript of a call the team answered (Twilio Real-Time Transcription).
// Each finished sentence is saved in call_lines; when the transcription stops, the lines become the call transcript,
// Claude writes the summary and Jarvis texts it to the team.
import { sb, twilioValid } from '../_lib/outreach.js'
import { finishTeamCall } from '../_lib/calls.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  let p = req.body || {}
  if (typeof p === 'string') p = Object.fromEntries(new URLSearchParams(p))
  const host = req.headers['x-forwarded-host'] || req.headers.host
  if (!twilioValid(req.headers['x-twilio-signature'], `https://${host}${req.url}`, p)) return res.status(403).end()
  const id = /^[0-9a-f-]{36}$/i.test(String(req.query?.id || '')) ? req.query.id : null
  const db = sb(); if (!id || !db.ok) return res.status(200).end()
  const ev = String(p.TranscriptionEvent || '')
  if (ev === 'transcription-content' && String(p.Final) !== 'false') {
    let d = {}; try { d = JSON.parse(p.TranscriptionData || '{}') } catch { d = {} }
    const text = String(d.transcript || '').trim()
    if (text) await db.rest('call_lines', { method: 'POST', body: JSON.stringify({ call_id: id, seq: +p.SequenceId || null, track: String(p.Track || ''), text: text.slice(0, 1000) }) })
  }
  if (ev === 'transcription-stopped') {
    // Give the last sentences a moment to land, then build the transcript.
    await new Promise(r => setTimeout(r, 2500))
    await finishTeamCall({ db, id }).catch(e => console.error('team transcript', e.message))
  }
  return res.status(200).end()
}
