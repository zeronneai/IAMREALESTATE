// POST /api/research { ids: [parcel ids] }  Research these homes now with the property database (team only).
// GET  /api/research                        Is the property database connected?
import { only, guard } from './_lib/util.js'
import { sb } from './_lib/outreach.js'
import { researchReady, researchParcels } from './_lib/research.js'

export const config = { maxDuration: 120 }

export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json({ ready: researchReady() })
  if (!only(req, res)) return
  if (!(await guard(req, res))) return
  if (!researchReady()) return res.status(501).json({ error: 'not_configured' })
  let b = req.body || {}; if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = {} } }
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter(x => /^[0-9a-f-]{36}$/i.test(String(x))).slice(0, 100)
  if (!ids.length) return res.status(400).json({ error: 'no_ids' })
  const db = sb(); if (!db.ok) return res.status(503).json({ error: 'db' })
  const parcels = await (await db.rest(`parcels?id=in.(${ids.join(',')})&select=id,org_id,address,city,state,zip,notes,tags,contacts(kind,value)`)).json().catch(() => [])
  try { res.status(200).json({ ok: true, ...(await researchParcels(db, Array.isArray(parcels) ? parcels : [], { trace: b.trace !== false })) }) }
  catch (e) { console.error('research', e.message); res.status(502).json({ error: 'provider_error', detail: String(e.message).slice(0, 200) }) }
}
