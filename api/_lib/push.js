// Web push to the team's phones and computers (the installed portal).
// Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY if set in Vercel; otherwise the server creates a pair once and keeps it in
// the app_secrets table (server only, no browser can read it). kind: texts | leads | payments | jarvis.
// web-push is loaded only when needed, so a problem with it can never break calls or texts.
let wpMod = null
const wp = async () => { if (!wpMod) { const m = await import('web-push'); wpMod = m.default?.generateVAPIDKeys ? m.default : m } return wpMod }

let keys = null
export async function vapid(db) {
  if (keys) return keys
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return (keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY })
  if (!db?.ok) return null
  const r = await db.rest('app_secrets?key=eq.vapid&select=value')
  if (!r.ok) throw new Error('secrets_' + r.status)
  const row = (await r.json().catch(() => []))?.[0]
  if (row?.value?.publicKey) return (keys = row.value)
  const k = (await wp()).generateVAPIDKeys()
  const ins = await db.rest('app_secrets?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ key: 'vapid', value: k }) })
  if (!ins.ok) throw new Error('secrets_insert_' + ins.status)
  const again = (await (await db.rest('app_secrets?key=eq.vapid&select=value')).json().catch(() => []))?.[0]
  return (keys = again?.value?.publicKey ? again.value : k)
}
async function init(db) {
  let k = null; try { k = await vapid(db) } catch { return false } if (!k) return false
  const webpush = await wp().catch(() => null); if (!webpush) return false
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://iamrealestate.vercel.app', k.publicKey, k.privateKey)
  return true
}
export async function pushOne(db, sub, msg) {
  if (!(await init(db))) return false
  try { await (await wp()).sendNotification(sub, JSON.stringify({ url: '/portal/', ...msg }), { TTL: 600 }); return true } catch { return false }
}
export async function pushOrg(db, orgId, kind, { title, body, url = '/portal/' }) {
  if (!orgId || !(await init(db))) return 0
  const webpush = await wp()
  const subs = await (await db.rest(`push_subs?org_id=eq.${orgId}&kinds=cs.{${kind}}&select=id,endpoint,p256dh,auth`)).json().catch(() => [])
  let n = 0
  for (const s of Array.isArray(subs) ? subs : []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: String(title).slice(0, 80), body: String(body || '').slice(0, 240), url, tag: kind }), { TTL: 3600 })
      n++
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await db.rest(`push_subs?id=eq.${s.id}`, { method: 'DELETE' })
    }
  }
  return n
}
