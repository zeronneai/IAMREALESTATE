// GET  /api/push/subscribe  -> { key } public VAPID key (or ready:false)
// POST /api/push/subscribe  { subscription, kinds }  saves this phone or computer for the signed in team member
// DELETE /api/push/subscribe { endpoint }  turns it off
import { authorize } from '../_lib/util.js'
import { sb } from '../_lib/outreach.js'
import { vapid, pushOne } from '../_lib/push.js'

const KINDS = ['texts', 'leads', 'payments', 'jarvis']
export default async function handler(req, res) {
  if (req.method === 'GET') { let why = null; const k = await vapid(sb()).catch(e => { why = String(e?.message || e).slice(0, 160); return null }); return res.status(200).json({ ready: !!k, key: k?.publicKey || null, ...(k ? {} : { why: why || 'no_keys' }) }) }
  const a = await authorize(req); if (!a.ok || !a.user?.id) return res.status(401).json({ error: 'unauthorized' })
  const db = sb(); if (!db.ok) return res.status(503).json({ error: 'db' })
  let b = req.body || {}; if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = {} } }
  const me = (await (await db.rest(`team_members?user_id=eq.${a.user.id}&select=org_id&limit=1`)).json().catch(() => []))?.[0]
  if (!me?.org_id) return res.status(403).json({ error: 'no_team' })
  if (req.method === 'DELETE') { await db.rest(`push_subs?endpoint=eq.${encodeURIComponent(String(b.endpoint || ''))}&user_id=eq.${a.user.id}`, { method: 'DELETE' }); return res.status(200).json({ ok: true }) }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' })
  const s = b.subscription || {}
  if (!/^https:\/\//.test(s.endpoint || '') || !s.keys?.p256dh || !s.keys?.auth) return res.status(400).json({ error: 'bad_subscription' })
  const kinds = (Array.isArray(b.kinds) ? b.kinds : KINDS).filter(k => KINDS.includes(k))
  const r = await db.rest('push_subs?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ org_id: me.org_id, user_id: a.user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, kinds: `{${kinds.join(',')}}` }) })
  if (!r.ok) return res.status(500).json({ error: 'save_failed', detail: (await r.text()).slice(0, 200) })
  if (b.test) await pushOne(db, { endpoint: s.endpoint, keys: s.keys }, { title: 'I AM Portal', body: String(b.testText || 'Notifications are on for this device.').slice(0, 120), tag: 'test' })
  return res.status(200).json({ ok: true })
}
