// Push notifications on this phone or computer (works best with the portal installed on the home screen).
import * as S from './store.js'
import { api } from './ui.js'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export async function swReg() {
  if (!('serviceWorker' in navigator)) return null
  try { return await navigator.serviceWorker.register('/sw.js', { scope: '/portal/' }) } catch { return null }
}
const b64 = s => { const p = '='.repeat((4 - s.length % 4) % 4), raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map(c => c.charCodeAt(0))) }
export async function pushState() {
  if (!pushSupported()) return { supported: false }
  const cfg = await fetch('/api/push/subscribe').then(r => r.json()).catch(() => ({}))
  const reg = await swReg(), sub = reg ? await reg.pushManager.getSubscription() : null
  return { supported: true, ready: !!cfg.ready, key: cfg.key, on: !!sub && Notification.permission === 'granted', perm: Notification.permission }
}
export async function pushOn(kinds, testText) {
  const st = await pushState()
  if (!st.supported) throw new Error('unsupported'); if (!st.ready) throw new Error('not_ready')
  const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error('denied')
  const reg = await swReg(); await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(st.key) })
  const r = await api('/api/push/subscribe', { subscription: sub.toJSON(), kinds, test: true, testText })
  if (!r.ok) throw new Error(r.data?.error || 'save_failed')
  return true
}
export async function pushOff() {
  const reg = await swReg(), sub = reg ? await reg.pushManager.getSubscription() : null
  if (sub) { await fetch('/api/push/subscribe', { method: 'DELETE', headers: { 'content-type': 'application/json', ...S.authHeader() }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {}); await sub.unsubscribe().catch(() => {}) }
}
