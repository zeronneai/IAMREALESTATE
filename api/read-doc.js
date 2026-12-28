// POST /api/read-doc { id }  Reads a document that is waiting in the portal (doc_inbox).
// Everything is done with the session of the person who asks, so the database rules decide what they can open.
import { body, only, guard } from './_lib/util.js'
import { processDoc } from './_lib/docs.js'
export const config = { maxDuration: 180 }

export default async function handler(req, res) {
  if (!only(req, res)) return
  if (!(await guard(req, res))) return
  const id = String(body(req).id || ''); if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ code: 'id' })
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, ''), key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key || !process.env.ANTHROPIC_API_KEY) return res.status(503).json({ code: 'no_llm' })
  const h = { apikey: key, Authorization: req.headers.authorization, 'Content-Type': 'application/json' }
  const db = { rest: (p, i = {}) => fetch(`${url}/rest/v1/${p}`, { ...i, headers: { ...h, ...(i.headers || {}) } }), file: p => fetch(`${url}/storage/v1/object/authenticated/home-docs/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: key, Authorization: req.headers.authorization } }) }
  const row = (await (await db.rest(`doc_inbox?id=eq.${id}&select=*`)).json().catch(() => []))?.[0]
  if (!row) return res.status(404).json({ code: 'not_found' })
  if (['done', 'dismissed'].includes(row.status)) return res.status(409).json({ code: 'closed' })
  const out = await processDoc(db, row)
  return out ? res.status(200).json({ row: out }) : res.status(403).json({ code: 'not_allowed' })
}
