// Automatic research with the property database (server: /api/research and a daily job for upcoming foreclosures).
// When it is connected, new county imports are researched by themselves; lists and homes also have a button.
import { t } from './i18n.js'
import * as S from './store.js'
import { api, toast } from './ui.js'

let ready = null
export async function researchReady() {
  if (ready !== null) return ready
  try { ready = !!(await (await fetch('/api/research')).json()).ready } catch { ready = false }
  return ready
}

// Research these homes now. Returns how many were saved (0 if not connected).
export async function researchIds(ids, { quiet = false } = {}) {
  const list = [...new Set(ids)].filter(id => /^[0-9a-f-]{36}$/i.test(id))
  if (!list.length) return 0
  if (!(await researchReady())) { if (!quiet) toast(t('rs.off')); return 0 }
  if (!quiet) toast(t('rs.start').replace('{n}', list.length), 6000)
  let saved = 0, phones = 0
  for (let i = 0; i < list.length; i += 50) {
    const r = await api('/api/research', { ids: list.slice(i, i + 50) })
    if (!r.ok) { if (!quiet) toast(t('rs.err') + (r.data?.detail ? ': ' + r.data.detail : '')); break }
    saved += r.data.saved || 0; phones += r.data.phones || 0
  }
  await S.refreshParcels(list)
  if (!quiet) toast(t('rs.done').replace('{n}', saved).replace('{p}', phones), 6000)
  return saved
}
