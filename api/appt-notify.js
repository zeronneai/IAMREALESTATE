// POST /api/appt-notify { id, event: 'new'|'moved' }  The portal calls this after saving an appointment.
// Jarvis texts the team right away: who, what, when and where. Reminders before it come from /api/cron/reminders.
import { body as readBody, only, guard } from './_lib/util.js'
import { sb } from './_lib/outreach.js'
import { jarvisText } from './_lib/calls.js'
import { pushOrg } from './_lib/push.js'
import { apptLine } from './cron/reminders.js'

export default async function handler(req, res) {
  if (!only(req, res)) return
  const a = await guard(req, res); if (!a) return
  const db = sb(); if (!db.ok || !a.user) return res.status(503).json({ code: 'not_configured' })
  const b = readBody(req)
  const id = String(b.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ code: 'bad_id' })
  const me = (await (await db.rest(`team_members?user_id=eq.${a.user.id}&select=org_id,full_name,email`)).json().catch(() => []))?.[0]
  if (!me) return res.status(403).json({ code: 'forbidden' })
  const ap = (await (await db.rest(`appointments?id=eq.${id}&org_id=eq.${me.org_id}&select=*`)).json().catch(() => []))?.[0]
  if (!ap) return res.status(404).json({ code: 'not_found' })
  const who = me.full_name || String(me.email || '').split('@')[0]
  const head = b.event === 'moved' ? 'Appointment moved' : 'New appointment'
  const n = await jarvisText({ db, orgId: me.org_id, kind: 'appointments', text: `${head}: ${apptLine(ap)}${who ? ` Booked by ${who}.` : ''} I'll remind you before it.` }).catch(() => 0)
  await pushOrg(db, me.org_id, 'leads', { title: head, body: apptLine(ap), url: '/portal/#/calendar' }).catch(() => 0)
  res.status(200).json({ ok: true, texted: n })
}
