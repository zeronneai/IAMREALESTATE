// Service worker for the I AM portal: shows push notifications (texts, new leads, payments, Jarvis) and opens the portal.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('push', e => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { title: 'I AM Portal', body: e.data ? e.data.text() : '' } }
  e.waitUntil(self.registration.showNotification(d.title || 'I AM Portal', { body: d.body || '', icon: '/icon-192.png', badge: '/favicon-48.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/portal/' } }))
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/portal/', self.location.origin).href
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.includes('/portal')) { c.focus(); if ('navigate' in c) c.navigate(url); return }
    return self.clients.openWindow(url)
  }))
})
