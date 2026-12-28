// Resend webhook for email replies (event: email.received). Point each company's reply-to address at Resend receiving.
// The reply lands in Conversations on the right property and stops that owner's follow ups.
import crypto from 'node:crypto'
import { waitUntil } from '@vercel/functions'
import { sb, stopOnReply } from '../_lib/outreach.js'
import { processDoc } from '../_lib/docs.js'
export const config = { api: { bodyParser: false }, maxDuration: 300 }

const raw = req => new Promise((res, rej) => { let d = ''; req.setEncoding('utf8'); req.on('data', c => { d += c; if (d.length > 2e6) req.destroy() }); req.on('end', () => res(d)); req.on('error', rej) })

// Svix signature (what Resend uses): HMAC-SHA256(base64-decoded secret, "id.timestamp.body"), header "v1,<base64> ..."
export function svixValid(secret, id, ts, sigHeader, body, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !id || !ts || !sigHeader) return false
  if (Math.abs(nowSec - +ts) > 600) return false
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')
  const expected = crypto.createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')
  return String(sigHeader).split(' ').some(p => { const v = p.split(',')[1]; return v && v.length === expected.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(expected)) })
}
// Keep only the new part of a reply: drop quoted history and signatures from common mail apps.
export function stripReply(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n'), out = []
  for (const l of lines) {
    if (/^\s*>/.test(l)) break
    if (/^\s*(On .+wrote:|El .+escribió:|-----\s*Original Message|From:\s|De:\s|Sent from my|Enviado desde mi)/i.test(l)) break
    out.push(l)
  }
  return out.join('\n').trim() || String(text || '').trim()
}

// ---------- documents by email: the team sends or forwards a scan and Jarvis reads it.
// Settings (docInbox): { address, senders: [] }. Only listed senders are accepted, everything else is ignored.
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' }
const BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
const bare = x => String(x || '').toLowerCase().replace(/.*<|>.*/g, '').trim()
export function docOrg(rows, tos) { const l = (rows || []).filter(r => r.value?.address && tos.includes(bare(r.value.address))); return l.length === 1 ? l[0] : null }
// A forged sender: the receiving server says the domain did not vouch for it.
export function forged(headers) { const h = Object.entries(headers || {}).filter(([k]) => /^(arc-)?authentication-results$/i.test(k)).map(([, v]) => String(v)).join(' ').toLowerCase(); return /dmarc=fail/.test(h) || (/spf=(fail|softfail)/.test(h) && /dkim=(fail|none)/.test(h)) }
async function takeDocs(db, box, d, from, res) {
  const senders = (box.value.senders || []).map(bare)
  if (!senders.includes(from)) return res.status(200).json({ ignored: 'sender not on the list' })
  const api = p => fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}${p}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } })
  const mail = await api('').then(r => (r.ok ? r.json() : null)).catch(() => null)
  if (!mail) return res.status(500).json({ error: 'could not read the email, will retry' })
  if (forged(mail.headers)) return res.status(200).json({ ignored: 'sender could not be verified' })
  const text = (mail.text || String(mail.html || '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')).replace(/[ \t]+/g, ' ').trim().slice(0, 20000)
  const list = await api('/attachments?limit=100').then(r => (r.ok ? r.json() : null)).catch(() => null)
  if (!list) return res.status(500).json({ error: 'could not read the attachments, will retry' })
  // Logos and signatures inside the email are not documents.
  const files = (list.data || []).filter(a => !(a.content_disposition === 'inline' && /^image\//.test(a.content_type || '') && (+a.size || 0) < 60000)).slice(0, 20)
  const base = { org_id: box.org_id, source: 'email', from_email: from, subject: String(mail.subject || d.subject || '').slice(0, 300) || null, body: text || null }, rows = []
  const add = async v => { const r = await db.rest('doc_inbox?on_conflict=ext_id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ ...base, ...v }) }); if (r.ok) rows.push((await r.json())[0]); else if (r.status !== 409) throw new Error('db ' + r.status) }
  try {
    for (const a of files) {
      const name = String(a.filename || 'document').slice(0, 200), mime = TYPES[a.content_type] ? (a.content_type === 'image/jpg' ? 'image/jpeg' : a.content_type) : BY_EXT[name.split('.').pop().toLowerCase()], ext_id = `${d.email_id}:${a.id}`
      if (!mime) { if (!/\.(ics|vcf|p7s|asc)$/i.test(name)) await add({ ext_id, name, mime: a.content_type || null, size: a.size || null, status: 'failed', error: 'type' }); continue }
      if (+a.size > 25e6) { await add({ ext_id, name, mime, size: a.size, status: 'failed', error: 'too_big' }); continue }
      const f = await fetch(a.download_url); if (!f.ok) throw new Error('download')
      const buf = await f.arrayBuffer(), path = `${box.org_id}/inbox/${crypto.createHash('sha256').update(ext_id).digest('hex').slice(0, 32)}.${TYPES[mime]}`
      if (!(await db.put(path, buf, mime)).ok) throw new Error('store')
      await add({ ext_id, name, mime, size: buf.byteLength, path })
    }
    if (!files.length && text.length > 60) await add({ ext_id: `${d.email_id}:text`, name: base.subject || 'Email', mime: 'text/plain', size: text.length })
  } catch (e) { console.error('email docs', e.message); return res.status(500).json({ error: 'will retry' }) }
  // Answer now, read after: a long PDF takes longer than the mail service waits.
  waitUntil((async () => { for (const r of rows.filter(r => r.status === 'new')) await processDoc(db, r).catch(e => console.error(e.message)) })())
  return res.status(200).json({ ok: true, documents: rows.length })
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  const body = await raw(req)  // read the raw stream (never touch req.body: the signature needs the exact bytes)
  if (!svixValid(process.env.RESEND_WEBHOOK_SECRET, req.headers['svix-id'], req.headers['svix-timestamp'], req.headers['svix-signature'], body)) return res.status(401).end()
  let ev; try { ev = JSON.parse(body) } catch { return res.status(400).end() }
  if (ev.type !== 'email.received') return res.status(200).json({ ignored: true })
  const db = sb(); if (!db.ok) return res.status(200).end()
  const d = ev.data || {}
  const from = String(d.from || '').toLowerCase().replace(/.*<|>.*/g, '').trim()
  const tos = [...(d.to || []), ...(d.received_for || [])].map(x => String(x).toLowerCase().replace(/.*<|>.*/g, '').trim())
  const boxes = await db.rest('settings?key=eq.docInbox&select=org_id,value').then(r => (r.ok ? r.json() : [])).catch(() => []), box = docOrg(boxes, tos)
  if (box) return takeDocs(db, box, d, from, res)
  const orgs = (await (await db.rest('orgs?select=id,reply_to&reply_to=not.is.null')).json()) || []
  const org = orgs.find(o => tos.includes(String(o.reply_to).toLowerCase()))?.id
  if (!org || !from) return res.status(200).json({ ignored: true })
  let text = ''
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } })
    const j = await r.json(); text = j.text || String(j.html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  } catch {}
  const last = (await (await db.rest(`messages?org_id=eq.${org}&peer=eq.${encodeURIComponent(from)}&parcel_id=not.is.null&select=parcel_id&order=created_at.desc&limit=1`)).json())?.[0]
  await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: org, parcel_id: last?.parcel_id || null, channel: 'email', direction: 'in', peer: from, subject: d.subject || null, body: stripReply(text).slice(0, 5000) || '(no text)', status: 'received', provider_id: d.email_id || null, read: false }) })
  await stopOnReply(org, from, 'email')
  if (/^\s*(unsubscribe|remove|stop|baja)\b/i.test(stripReply(text)) || /unsubscribe/i.test(d.subject || '')) await db.rest('opt_outs', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ org_id: org, channel: 'email', peer: from }) })
  res.status(200).json({ ok: true })
}
