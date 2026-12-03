// GET /api/cron/collect  (Vercel Cron, every day at 10 am El Paso time).
// Text reminders for rent, wraps and loans that tenants or buyers pay: 3 days before, on the due date, and once when
// it is late (after the grace days). Only items with a phone and reminders on, never to people who replied STOP,
// never for homes in eviction or vacant, at most once per step and month. Autopay items skip the "before" and "due" steps.
import { sb, sendSms } from '../_lib/outreach.js'
import { applies, dueOn, monthOf } from '../_lib/pay.js'
import { TZ, jarvisText } from '../_lib/calls.js'
import { pushOrg } from '../_lib/push.js'
export const config = { maxDuration: 120 }

const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10) }
const KIND = { rent: ['rent', 'renta'], wrap: ['home payment', 'pago de casa'], loan: ['loan payment', 'pago de préstamo'] }
const usd = n => '$' + (+n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const nice = (d, es) => new Date(d + 'T12:00:00').toLocaleDateString(es ? 'es-MX' : 'en-US', { month: 'short', day: 'numeric' })

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'unauthorized' })
  const db = sb(); if (!db.ok) return res.status(500).json({ error: 'db' })
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
  const period = monthOf(new Date(today + 'T12:00:00'))
  const obs = await (await db.rest('obligations?direction=eq.in&active=is.true&remind=is.true&party_phone=not.is.null&select=*')).json().catch(() => null)
  if (!Array.isArray(obs)) return res.status(200).json({ ok: true, skipped: 'run cartera_20261202.sql first' })
  const orgs = new Map(), out = { checked: 0, sent: 0, skipped: 0, failed: 0 }
  const host = req.headers['x-forwarded-host'] || req.headers.host
  for (const ob of obs) {
    out.checked++
    if (['eviction', 'vacant'].includes(ob.situation) || !applies(ob, period)) { out.skipped++; continue }
    const due = dueOn(ob, period), lateDay = addDays(due, ob.grace_days ?? 5)
    const step = today === addDays(due, -3) ? 'before' : today === due ? 'due' : today > lateDay ? 'late' : null
    if (!step || (ob.stripe_autopay && step !== 'late')) { out.skipped++; continue }
    const pay = (await (await db.rest(`payments?obligation_id=eq.${ob.id}&period=eq.${period}&select=amount_paid,status`)).json().catch(() => []))?.[0]
    if (pay && pay.status !== 'partial') { out.skipped++; continue }
    const owed = Math.round(((+ob.amount || 0) - (+pay?.amount_paid || 0)) * 100) / 100
    if (owed < 1) { out.skipped++; continue }
    const phone = String(ob.party_phone).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    if (phone.length !== 10) { out.skipped++; continue }
    const to = '+1' + phone
    const opt = await (await db.rest(`opt_outs?org_id=eq.${ob.org_id}&channel=eq.sms&peer=eq.${encodeURIComponent(to)}&select=peer`)).json().catch(() => [])
    if (opt?.length) { out.skipped++; continue }
    // Claim the step first (unique per item, month and step) so two runs never text twice.
    const claim = await db.rest('pay_reminders', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ org_id: ob.org_id, obligation_id: ob.id, period, step }) })
    if (!claim.ok) { out.skipped++; continue }
    if (!orgs.has(ob.org_id)) orgs.set(ob.org_id, (await (await db.rest(`orgs?id=eq.${ob.org_id}&select=name,sms_number`)).json().catch(() => []))?.[0] || {})
    const org = orgs.get(ob.org_id); if (!org.sms_number) { out.skipped++; continue }
    const es = /^(sp|es)/i.test(ob.notes || '') || /\b(español|spanish)\b/i.test(ob.notes || '')
    const first = String(ob.party || '').split(/\s+/)[0], what = ob.label || KIND[ob.kind]?.[es ? 1 : 0] || (es ? 'pago' : 'payment')
    const link = ob.pay_token ? ` https://${host}/pay/?t=${ob.pay_token}` : ''
    const co = org.name || 'I AM Real Estate'
    const body = step === 'late'
      ? (es ? `Hola${first ? ' ' + first : ''}, te escribe ${co}. Tu ${what} de ${usd(owed)} venció el ${nice(due, true)}. Por favor paga lo antes posible o llámanos al (915) 206-2916.${link} Responde STOP para no recibir mensajes.`
            : `Hi${first ? ' ' + first : ''}, this is ${co}. Your ${what} of ${usd(owed)} was due ${nice(due)}. Please pay as soon as possible or call us at (915) 206-2916.${link} Reply STOP to opt out.`)
      : (es ? `Hola${first ? ' ' + first : ''}, un recordatorio de ${co}: tu ${what} de ${usd(owed)} vence ${step === 'due' ? 'hoy' : 'el ' + nice(due, true)}.${link} Responde STOP para no recibir mensajes.`
            : `Hi${first ? ' ' + first : ''}, a friendly reminder from ${co}: your ${what} of ${usd(owed)} is due ${step === 'due' ? 'today' : nice(due)}.${link} Reply STOP to opt out.`)
    const s = await sendSms({ from: org.sms_number, to, body, statusCallback: `https://${host}/api/outreach/inbound?status=1` })
    await db.rest('messages', { method: 'POST', body: JSON.stringify({ org_id: ob.org_id, channel: 'sms', direction: 'out', peer: to, body, status: s.ok ? s.status : 'failed', provider_id: s.id || null, error: s.ok ? null : String(s.error || '').slice(0, 200) }) })
    if (s.ok) out.sent++; else out.failed++
    if (step === 'late') await jarvisText({ db, orgId: ob.org_id, kind: 'payments', text: `Late payment: ${ob.party || what}, ${usd(owed)} was due ${nice(due)}. We texted them a reminder.` }).catch(() => 0)
    if (step === 'late') await pushOrg(db, ob.org_id, 'payments', { title: `Late payment: ${ob.party || what}`, body: `${usd(owed)} was due ${nice(due)}. We texted them a reminder.`, url: '/portal/#/cartera' }).catch(() => 0)
  }
  res.status(200).json({ ok: true, today, period, ...out })
}
