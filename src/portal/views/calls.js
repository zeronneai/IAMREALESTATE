// Call board: every phone call in one place, by what needs doing.
// Missed (nobody talked to them) · Ava answered (the AI took it, read the summary and call back) · Answered (the team
// talked to them, or we called) · Done. Drag a card to Done, or press Done. Call back rings your cell first.
import { t } from '../i18n.js'
import * as S from '../store.js'
import { esc, date, icon, toast } from '../ui.js'
import { showCall } from './voice.js'
import { startPeerConversation } from './inbox.js'

let lineSel = '', q = ''
const mmss = s => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ''
const fmt = v => { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(v || '') }
const lineOf = c => c.data?.line || ''

function col(c) {
  const d = c.data || {}
  const talked = (c.transcript || []).some(l => l.role === 'caller' && String(l.text || '').trim().length > 2)
  const recent = Date.now() - new Date(c.at).getTime() < 7 * 864e5
  if (c.source === 'outbound' || d.answered) return c.reviewed && !recent ? 'done' : 'answered'
  if (c.reviewed) return 'done'
  return talked || c.summary ? 'ava' : 'missed'
}

export function callsView(el) {
  const all = S.voiceCalls().filter(c => ['phone', 'outbound', 'web'].includes(c.source) && c.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const lines = [...new Set(all.map(lineOf).filter(Boolean))]
  const shown = all.filter(c => (!lineSel || lineOf(c) === lineSel) && (!q || [c.phone, c.data?.name, c.summary, S.personByPeer(c.phone)?.name].join(' ').toLowerCase().includes(q.toLowerCase())))
  const cols = [['missed', t('cb.missed'), 'bad'], ['ava', t('cb.ava'), 'gold'], ['answered', t('cb.answered'), 'ok'], ['done', t('cb.done'), '']]
  const by = Object.fromEntries(cols.map(([k]) => [k, []]))
  for (const c of shown) by[col(c)].push(c)
  by.done = by.done.slice(0, 40)

  const card = c => {
    const d = c.data || {}, who = S.personByPeer(c.phone)?.name || d.name || fmt(c.phone) || t('va.unknown')
    const p = c.parcelId && S.parcel(c.parcelId)
    const k = col(c)
    return `<article class="cb-card ${k}" draggable="true" data-id="${esc(c.id)}">
      <header><b>${esc(who)}</b>${c.interest ? `<span class="pill ${{ hot: 'bad', warm: 'gold' }[c.interest] || ''}">${esc(t('va.int_' + c.interest))}</span>` : ''}</header>
      <small class="dim">${c.source === 'outbound' ? '↗ ' + esc(t('cb.out')) : '↙ ' + esc(t('cb.in'))}${lineOf(c) ? ' · ' + esc(lineOf(c)) : ''} · ${esc(date(c.at))}${c.duration ? ' · ' + mmss(c.duration) : ''}</small>
      ${who !== fmt(c.phone) && c.phone ? `<small class="dim">${esc(fmt(c.phone))}</small>` : ''}
      ${p ? `<small>${esc(p.address)}</small>` : d.property_address ? `<small>${esc(d.property_address)}</small>` : ''}
      ${c.summary ? `<p>${esc(String(c.summary).slice(0, 180))}</p>` : k === 'missed' ? `<p class="muted">${esc(t('cb.no_talk'))}</p>` : ''}
      <footer>
        ${c.phone ? `<button type="button" class="btn sm gold" data-back="${esc(c.phone)}">${icon('phone')}${esc(t('cb.callback'))}</button><button type="button" class="btn sm ghost" data-text="${esc(c.phone)}">${icon('inbox')}${esc(t('cb.text'))}</button>` : ''}
        ${(c.transcript || []).length || c.summary ? `<button type="button" class="btn sm ghost" data-open="${esc(c.id)}">${esc(t('cb.details'))}</button>` : ''}
        ${k !== 'done' ? `<button type="button" class="btn sm ghost" data-done="${esc(c.id)}">✓ ${esc(t('cb.done_btn'))}</button>` : ''}
      </footer></article>`
  }

  el.innerHTML = `<div class="fade-in" style="display:grid;gap:14px">
    <div class="cb-bar"><h2 style="margin:0">${esc(t('cb.title'))}</h2>
      <span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input class="inp" data-q placeholder="${esc(t('cb.search'))}" value="${esc(q)}" style="height:38px;min-width:180px">
        ${lines.length > 1 ? `<select data-line style="height:38px"><option value="">${esc(t('cb.all_lines'))}</option>${lines.map(l => `<option ${l === lineSel ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}
        <a class="btn ghost sm" href="#/voice">${esc(t('cb.ava_settings'))}</a>
      </span></div>
    ${all.length ? '' : `<div class="card"><p class="muted" style="margin:0">${esc(t('cb.empty'))}</p></div>`}
    <div class="cb-board">${cols.map(([k, label, tone]) => `<section class="cb-col" data-col="${k}">
      <h3><span class="pill ${tone}">${by[k].length}</span> ${esc(label)}</h3>
      <div class="cb-list">${by[k].map(card).join('') || `<p class="muted cb-none">${esc(t('cb.none'))}</p>`}</div></section>`).join('')}</div></div>`

  const again = () => callsView(el)
  el.querySelector('[data-q]').oninput = e => { q = e.target.value; clearTimeout(el._qt); el._qt = setTimeout(() => { again(); const i = el.querySelector('[data-q]'); i.focus(); i.setSelectionRange(q.length, q.length) }, 250) }
  el.querySelector('[data-line]')?.addEventListener('change', e => { lineSel = e.target.value; again() })
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => showCall(b.dataset.open))
  el.querySelectorAll('[data-done]').forEach(b => b.onclick = async () => { await S.markCallReviewed(b.dataset.done); toast(t('cb.marked')); again() })
  el.querySelectorAll('[data-text]').forEach(b => b.onclick = () => startPeerConversation(b.dataset.text, 'sms'))
  el.querySelectorAll('[data-back]').forEach(b => b.onclick = () => {
    const c = all.find(x => x.phone === b.dataset.back)
    import('../calls.js').then(m => m.bridgeCall({ to: b.dataset.back, name: S.personByPeer(b.dataset.back)?.name || c?.data?.name || '', address: c?.data?.property_address || '', parcelId: c?.parcelId || null, from: c?.data?.line_number || '' }))
  })
  // Drag a card to Done
  el.querySelectorAll('.cb-card').forEach(cd => cd.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', cd.dataset.id)))
  const done = el.querySelector('[data-col="done"]')
  done.addEventListener('dragover', e => { e.preventDefault(); done.classList.add('over') })
  done.addEventListener('dragleave', () => done.classList.remove('over'))
  done.addEventListener('drop', async e => { e.preventDefault(); done.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (id) { await S.markCallReviewed(id); again() } })
}
