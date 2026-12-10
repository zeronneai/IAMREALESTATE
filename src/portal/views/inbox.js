// Conversations: every text and email with owners, grouped by property, with replies.
import { t, getLang } from '../i18n.js'
import * as S from '../store.js'
import { esc, icon, toast, date, modal } from '../ui.js'
import { openDrawer } from '../drawer.js'
import * as DNC from '../dnc.js'
import { DEFAULT_SENDER, recipient } from '../mail.js'
import { showCall } from './voice.js'

let cur = null, unsub = null, mobChat = false, draft = { channel: 'sms', to: '', subject: '', body: '' }

const time = iso => { const d = new Date(iso), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(getLang() === 'es' ? 'es-MX' : 'en-US', { hour: 'numeric', minute: '2-digit' }) : date(iso) }
const fmtPhone = v => { const all = String(v).replace(/\D/g, ''); if (all.length > 11 || (all.length === 11 && all[0] !== '1')) return '+' + all.slice(0, all.length - 10) + ' ' + all.slice(-10, -7) + ' ' + all.slice(-7, -4) + ' ' + all.slice(-4); const d = all.slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v }
const sameNum = (a, b) => String(a).replace(/\D/g, '').slice(-10) === String(b).replace(/\D/g, '').slice(-10)

export function fill(tpl, p) {
  const snd = { ...DEFAULT_SENDER, ...(S.settings().mailSender || {}) }
  const r = p ? recipient(p) : { name: '' }
  const first = (r.name.split(/[\s&]+/)[0] || '').replace(/^Current$/, '')
  const nice = s => String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
  const vals = { first: first || (getLang() === 'es' ? 'buen día' : 'there'), owner: r.name, address: nice(p?.address), agent: snd.agent, company: S.orgName() || snd.company, phone: snd.phone }
  return String(tpl).replace(/\{\{(\w+)\}\}/g, (_, k) => vals[k] ?? '')
}

// Open Conversations on a property, optionally prefilled with a number or email.
export function startConversation(parcelId, to, channel = 'sms') {
  cur = parcelId; mobChat = true; draft = { channel, to: to || '', subject: '', body: '' }
  location.hash = '#/inbox'
}

// Open Conversations with a contact (buyer, renter...) by phone or email, with or without earlier messages.
export function startPeerConversation(peer, channel = 'sms') {
  const d = String(peer || '').replace(/\D/g, '')
  const key = channel === 'email' ? String(peer).toLowerCase() : d.length === 10 ? '+1' + d : '+' + d
  cur = key; mobChat = true; draft = { channel, to: key, subject: '', body: '' }
  if (location.hash === '#/inbox') { const el = document.querySelector('.inbox')?.parentElement; if (el) return paint(el) }
  location.hash = '#/inbox'
}

export function inbox(el) {
  unsub?.(); unsub = S.onChange(() => { if (document.body.contains(el)) paint(el, true); else { unsub?.(); unsub = null } })
  S.loadMessages().catch(() => {})
  S.loadPeople().catch(() => {})
  S.loadVoiceCalls().catch(() => {})
  paint(el)
}

function contactsFor(p) {
  const all = (p?.contacts || []).map(c => ({ ...c, blocked: c.kind === 'phone' && (c.dnc || DNC.isDnc(c.value)) }))
  return { phones: all.filter(c => c.kind === 'phone'), emails: all.filter(c => c.kind === 'email') }
}

function paint(el, soft = false) {
  const ths = S.threads()
  if (!cur && ths.length) cur = ths[0].key
  const th = ths.find(x => x.key === cur)
  const p = th?.parcelId ? S.parcel(th.parcelId) : (cur ? S.parcel(cur) : null)
  const keepScroll = el.querySelector('.ib-list')?.scrollTop || 0
  const person = !p ? S.personByPeer(th ? th.last.peer : cur) : null
  const loose = !p && !th && cur && (/^\+\d{8,}$/.test(cur) || cur.includes('@')) ? cur : ''

  const list = ths.map(x => { const xp = x.parcelId && S.parcel(x.parcelId); const xper = !xp && S.personByPeer(x.last.peer); const who = xp ? (xp.owners?.[0]?.name || xp.address) : (xper?.name || fmtPhone(x.last.peer))
    return `<button class="ib-th ${x.key === cur ? 'on' : ''}" data-k="${esc(x.key)}">
      <div class="ib-top"><b>${esc(who)}</b><small>${esc(time(x.last.at))}</small></div>
      <div class="ib-sub">${esc(xp ? xp.address : xper ? t('ppl.k1_' + xper.kind) + (xper.stage ? ' · ' + xper.stage : '') : '')}</div>
      <div class="ib-last">${x.last.dir === 'out' ? `<span class="dim">${esc(t('msg.you'))}: </span>` : ''}${x.last.kind === 'call' ? '📞 ' : ''}${esc(x.last.body.slice(0, 90))}${x.unread ? `<span class="ib-dot">${x.unread}</span>` : ''}</div>
    </button>` }).join('') || `<p class="muted" style="padding:16px">${esc(t('msg.empty'))}</p>`

  const { phones, emails } = contactsFor(p)
  const optedOut = new Set(S.messages().filter(m => m.dir === 'in' && /^\s*(stop|stopall|unsubscribe|cancel|end|quit|remove|alto|parar|baja)\b/i.test(m.body)).map(m => m.peer.replace(/\D/g, '').slice(-10)))
  const peers = draft.channel === 'sms' ? phones.map(c => ({ v: c.value, label: fmtPhone(c.value) + (c.phoneType ? ' · ' + c.phoneType : ''), blocked: c.blocked || optedOut.has(c.value.replace(/\D/g, '').slice(-10)) })) : emails.map(c => ({ v: c.value, label: c.value, blocked: false }))
  if (th) for (const pe of th.peers) if (!peers.some(x => draft.channel === 'sms' ? sameNum(x.v, pe) : x.v.toLowerCase() === pe)) if ((draft.channel === 'sms') === pe.startsWith('+')) peers.push({ v: pe, label: draft.channel === 'sms' ? fmtPhone(pe) : pe, blocked: optedOut.has(pe.replace(/\D/g, '').slice(-10)) })
  if (!p && person) { if (draft.channel === 'sms' && person.phone && !peers.some(x => sameNum(x.v, person.phone))) peers.push({ v: person.phone, label: fmtPhone(person.phone), blocked: person.dnd || optedOut.has(person.phone.replace(/\D/g, '').slice(-10)) }); if (draft.channel === 'email' && person.email && !peers.some(x => x.v === person.email)) peers.push({ v: person.email, label: person.email, blocked: false }) }
  if (loose && !peers.some(x => x.v === loose) && (draft.channel === 'sms') === loose.startsWith('+')) peers.push({ v: loose, label: draft.channel === 'sms' ? fmtPhone(loose) : loose, blocked: optedOut.has(loose.replace(/\D/g, '').slice(-10)) })
  if (!draft.to || !peers.some(x => x.v === draft.to)) draft.to = (peers.find(x => !x.blocked) || peers[0])?.v || ''
  const sel = peers.find(x => x.v === draft.to)
  const tpls = (S.settings().smsTemplates?.[getLang()] || S.DEFAULT_SMS[getLang()])

  const mmss = s => `${Math.floor((s || 0) / 60)}:${String((s || 0) % 60).padStart(2, '0')}`
  const callBub = m => { const c = m.call, d = c.data || {}
    return `<div class="bub ${m.dir} bub-call"><b class="bub-subj">📞 ${esc(t(m.dir === 'in' ? 'msg.call_in' : 'msg.call_out'))}${c.interest ? ` <span class="pill ${{ hot: 'bad', warm: 'gold', cold: '' }[c.interest] || ''}">${esc(t('va.int_' + c.interest))}</span>` : ''}</b>
      <div>${esc(c.summary || '')}</div>${d.next_step ? `<div class="dim" style="margin-top:4px">→ ${esc(d.next_step)}</div>` : ''}
      <small>${esc(time(m.at))} · ${mmss(c.duration)}${m.dir === 'in' ? ' · ' + esc(t(d.answered ? 'msg.call_team' : 'msg.call_ai')) : ''} · <a href="javascript:void 0" data-call="${esc(c.id)}">${esc(t('msg.call_view'))}</a></small></div>` }
  const bubbles = (th?.items || []).map(m => m.kind === 'call' ? callBub(m) : `<div class="bub ${m.dir}">
      ${m.channel === 'email' && m.subject ? `<b class="bub-subj">${esc(m.subject)}</b>` : ''}<div>${esc(m.body).replace(/\n/g, '<br>')}</div>
      <small>${m.channel === 'email' ? '✉ ' : ''}${esc(time(m.at))}${m.dir === 'out' ? ' · ' + esc(t('msg.st_' + (m.status || 'sent')) !== 'msg.st_' + m.status ? t('msg.st_' + m.status) : m.status) : ''}${m.error ? ' · ' + esc(m.error) : ''}</small>
    </div>`).join('')

  // Company lines the text can go out from (Settings, Phone lines); the first one is the default.
  const fmtL = n => String(n || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')
  const froms = ((S.settings().phoneLines || {}).lines || []).filter(l => l.number).map(l => ({ v: l.number, label: (l.label || '') + ' ' + fmtL(l.number) }))
  el.innerHTML = `<div class="inbox card fade-in ${mobChat && (p || th || loose) ? 'mob-chat' : ''}" style="padding:0">
    <aside class="ib-side"><div class="ib-head"><b>${esc(t('msg.threads'))}</b><span style="display:flex;gap:6px;align-items:center">${S.unreadCount() ? `<span class="pill gold">${S.unreadCount()}</span>` : ''}<button type="button" class="btn sm gold" data-new>+ ${esc(t('msg.new'))}</button></span></div><div class="ib-list">${list}</div></aside>
    <section class="ib-main">
      ${p || th || loose ? `<header class="ib-mhead"><button type="button" class="ib-back" data-back aria-label="${esc(t('msg.back'))}">‹</button><div style="flex:1;min-width:0"><b>${esc(p ? (p.owners?.[0]?.name || p.address) : person?.name || fmtPhone(th ? th.last.peer : loose))}</b><small>${esc(p ? `${p.address}, ${p.city || 'El Paso'} ${p.zip || ''}` : person ? t('ppl.k1_' + person.kind) + (person.stage ? ' · ' + person.stage : '') : '')}</small></div><span style="display:flex;gap:6px">${(th?.last?.peer || loose) && /^\+?\d{10,}$/.test(String(th ? th.last.peer : loose).replace(/[^\d+]/g, '')) ? `<button class="btn sm gold" data-bcall="${esc(th ? th.last.peer : loose)}">📞 ${esc(t('br.call'))}</button>` : ''}${p ? `<button class="btn sm ghost" data-open>${esc(t('msg.open_prop'))}</button>` : ''}</span></header>
      <div class="ib-msgs" data-msgs>${bubbles || `<p class="muted" style="margin:auto;text-align:center">${esc(t('msg.start'))}</p>`}</div>
      <form class="ib-comp" data-send>
        <div class="ib-row ib-opts">
          <div class="seg"><button type="button" data-ch="sms" class="${draft.channel === 'sms' ? 'on' : ''}">SMS</button><button type="button" data-ch="email" class="${draft.channel === 'email' ? 'on' : ''}">Email</button></div>
          <select data-to aria-label="${esc(t('msg.to'))}" ${peers.length ? '' : 'disabled'}>${peers.map(x => `<option value="${esc(x.v)}" ${x.v === draft.to ? 'selected' : ''}>${esc(x.label)}${x.blocked ? ' · ' + esc(t('msg.blocked')) : ''}</option>`).join('') || `<option>${esc(draft.channel === 'sms' ? t('msg.no_phone') : t('msg.no_email'))}</option>`}</select>
          ${draft.channel === 'sms' && froms.length > 1 ? `<select data-from aria-label="${esc(t('msg.from'))}" title="${esc(t('msg.from'))}">${froms.map(x => `<option value="${esc(x.v)}" ${x.v === (draft.from || froms[0].v) ? 'selected' : ''}>${esc(t('msg.from'))}: ${esc(x.label)}</option>`).join('')}</select>` : ''}
          <select data-tpl aria-label="${esc(t('msg.template'))}"><option value="">${esc(t('msg.template'))}</option>${tpls.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select>
        </div>
        ${draft.channel === 'email' ? `<input data-subj placeholder="${esc(t('msg.subject'))}" value="${esc(draft.subject)}">` : ''}
        ${sel?.blocked ? `<div class="dnc-note">${esc(t('msg.blocked_note'))}</div>` : ''}
        <div class="ib-row ib-write"><textarea data-body rows="3" placeholder="${esc(t('msg.write'))}">${esc(draft.body)}</textarea><button class="btn gold" ${!peers.length || sel?.blocked ? 'disabled' : ''}>${icon('mail')}${esc(t('msg.send'))}</button></div>
        ${draft.channel === 'sms' ? `<small class="muted" data-count></small>` : ''}
      </form>` : `<div class="ib-none"><p class="muted">${esc(t('msg.pick'))}</p></div>`}
    </section></div>`

  const ml = el.querySelector('[data-msgs]'); if (ml) ml.scrollTop = ml.scrollHeight
  el.querySelectorAll('[data-call]').forEach(a => a.onclick = e => { e.preventDefault(); showCall(a.dataset.call) })
  el.querySelector('.ib-list').scrollTop = keepScroll
  el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { cur = b.dataset.k; mobChat = true; draft = { channel: 'sms', to: '', subject: '', body: '' }; paint(el); S.markThreadRead(cur) })
  el.querySelector('[data-back]')?.addEventListener('click', () => { mobChat = false; paint(el) })
  el.querySelector('[data-new]')?.addEventListener('click', () => newMessage(el))
  if (th?.unread && !document.hidden) S.markThreadRead(th.key)
  el.querySelector('[data-open]')?.addEventListener('click', () => openDrawer(p.id))
  el.querySelector('[data-bcall]')?.addEventListener('click', e => import('../calls.js').then(m => m.bridgeCall({ to: e.currentTarget?.dataset?.bcall || el.querySelector('[data-bcall]').dataset.bcall, name: p ? (p.owners?.[0]?.name || '') : (person?.name || ''), address: p?.address || '', parcelId: p?.id || null })))
  const f = el.querySelector('[data-send]'); if (!f) return
  const body = f.querySelector('[data-body]'), cnt = f.querySelector('[data-count]')
  const count = () => { if (cnt) { const n = body.value.length; cnt.textContent = `${n} · ${Math.max(1, Math.ceil(n / 153))} SMS` } }
  body.oninput = () => { draft.body = body.value; count() }; count()
  f.querySelector('[data-subj]')?.addEventListener('input', e => { draft.subject = e.target.value })
  f.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { draft.channel = b.dataset.ch; draft.to = ''; draft.body = body.value; paint(el) })
  f.querySelector('[data-from]')?.addEventListener('change', e => { draft.from = e.target.value })
  f.querySelector('[data-to]').onchange = e => { draft.to = e.target.value; draft.body = body.value; paint(el) }
  f.querySelector('[data-tpl]').onchange = e => { if (e.target.value === '') return; body.value = fill(tpls[+e.target.value].body, p); draft.body = body.value; count(); e.target.value = '' }
  f.onsubmit = async e => {
    e.preventDefault(); const btn = f.querySelector('button.gold'); if (!body.value.trim() || !draft.to) return
    btn.disabled = true
    try {
      await S.sendMessage({ parcelId: p?.id || null, channel: draft.channel, to: draft.to, subject: draft.subject, body: body.value.trim(), dnc: !!sel?.blocked, from: draft.from || froms[0]?.v || '' })
      draft.body = ''; body.value = ''; toast(t('msg.sent')); paint(el)
    } catch (err) { toast(err.message) } finally { btn.disabled = false }
  }
}

// New message: pick a contact or type any number. A typed number can be saved as a contact.
function newMessage(el) {
  modal(`<h3>${esc(t('msg.new'))}</h3>
    <form class="form-grid" data-nf>
      <div class="f full"><label>${esc(t('msg.nm_search'))}</label><input name="q" autocomplete="off" placeholder="${esc(t('msg.nm_ph'))}" autofocus></div>
      <div class="full nm-list" data-res></div>
      <div class="f"><label>${esc(t('msg.nm_name'))}</label><input name="name" autocomplete="off" placeholder="${esc(t('msg.nm_opt'))}"></div>
      <label class="chk full"><input type="checkbox" name="save" checked> ${esc(t('msg.nm_save'))}</label>
      <div class="full" style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(t('msg.nm_go'))}</button></div>
    </form>`, (box, close) => {
    const f = box.querySelector('[data-nf]'), res = box.querySelector('[data-res]')
    const digits = v => String(v || '').replace(/\D/g, '')
    const show = () => {
      const q = f.q.value.trim().toLowerCase(), d = digits(q)
      const hits = !q ? [] : S.people().filter(x => x.phone && ((x.name || '').toLowerCase().includes(q) || (d.length >= 3 && digits(x.phone).includes(d)))).slice(0, 8)
      res.innerHTML = hits.map(x => `<button type="button" class="nm-hit" data-ph="${esc(x.phone)}"><b>${esc(x.name || fmtPhone(x.phone))}</b><small>${esc(fmtPhone(x.phone))}${x.kind ? ' · ' + esc(t('ppl.k1_' + x.kind)) : ''}</small></button>`).join('')
      res.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => { close(); startPeerConversation(b.dataset.ph, 'sms') })
    }
    f.q.oninput = show
    f.onsubmit = async e => {
      e.preventDefault()
      const d = digits(f.q.value), phone = d.length === 10 ? '+1' + d : d.length === 11 && d[0] === '1' ? '+' + d : ''
      if (!phone) return toast(t('msg.nm_bad'))
      if (f.save.checked && !S.personByPeer(phone)) {
        const name = f.name.value.trim(), [first, ...rest] = name.split(/\s+/)
        try { await S.savePerson({ first: first || '', last: rest.join(' '), name, phone, email: '', business: '', kind: 'buyer', stage: '', value: '', tags: [], source: 'Portal', notes: '', dnd: false }) } catch (err) { toast(err.message) }
      }
      close(); startPeerConversation(phone, 'sms')
    }
  })
}
