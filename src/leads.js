// Lead capture: every form posts JSON to /api/lead (the portal).
import { LEAD_ENDPOINT } from './config.js'
import { t, getLang } from './i18n.js'

export async function submitLead(type, data) {
  const payload = {
    type,
    lang: getLang(),
    page: location.href,
    submittedAt: new Date().toISOString(),
    ...data,
  }
  try {
    // Website leads go straight into the portal (Contacts + Conversations) and Jarvis alerts the team.
    const r = await fetch(LEAD_ENDPOINT || '/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    return { ok: r.ok }
  } catch (err) {
    console.warn('Lead send failed', err)
    return { ok: false }
  }
}

let toastTimer
export function toast(msg) {
  const el = document.getElementById('toast')
  el.textContent = msg; el.hidden = false
  requestAnimationFrame(() => el.classList.add('show'))
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.hidden = true }, 300) }, 4200)
}

export function wireLeadForms() {
  document.querySelectorAll('form[data-lead]').forEach(form => {
    form.addEventListener('submit', async e => {
      e.preventDefault()
      const data = Object.fromEntries(new FormData(form).entries())
      if (!data.name || !data.phone) { toast(t('form.err')); return }
      const btn = form.querySelector('[type=submit]'); btn.disabled = true
      const res = await submitLead(form.dataset.lead, data)
      btn.disabled = false
      toast(res.ok ? t('form.sent') : t('form.fail'))
      if (res.ok) form.reset()
    })
  })
}
