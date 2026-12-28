// Jarvis: brainstorm with Claude. Chats are kept in this browser; the portal snapshot is optional.
import { computeAlerts, alertsText } from '../alerts.js'
import { t, getLang } from '../i18n.js'
import * as DO from '../jarvisdo.js'
import * as DX from '../docread.js'
import * as S from '../store.js'
import { esc, toast, icon } from '../ui.js'

const KEY = 'iam_jarvis_v1'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { chats: [], cur: null, ctx: true } } catch { return { chats: [], cur: null, ctx: true } } }
const save = st => { try { localStorage.setItem(KEY, JSON.stringify({ ...st, chats: st.chats.slice(0, 40) })) } catch { /* storage full: keep in memory */ } }
let sideOn = false
let st = load(), busy = false, draft = ''

// ---------- Voice: talk with the mic (browser speech recognition) and hear answers (browser speech). Free, no keys.
const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window
let rec = null, listening = false, spokeLast = false
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'
const vLang = () => (getLang() === 'es' ? 'es-MX' : 'en-US')
const plain = s => String(s).replace(/[*#`_>]/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\n{2,}/g, '. ').replace(/\n/g, ' ')
// Cartesia voices, the same service as the AI phone agent. Falls back to the browser voice.
let cart = { state: 'idle', voices: [] }, audio = null, talkId = 0
async function loadVoices(el) {
  if (cart.state !== 'idle' || S.MODE === 'demo') return
  cart.state = 'loading'
  try { const r = await fetch('/api/voice/voices', { headers: S.authHeader() }); if (!r.ok) throw 0; cart = { state: 'ready', voices: (await r.json()).voices || [] } } catch { cart.state = 'off' }
  if (document.body.contains(el)) paintVoices(el)
}
const lang2 = () => (getLang() === 'es' ? 'es' : 'en')
// Which Cartesia voice: the one picked here, else the agent's voice for this language, else the first one.
function cartVoice() {
  if (cart.state !== 'ready' || st.voiceId === 'browser') return ''
  const l = lang2(), cfg = S.voiceConfig?.() || {}
  const ok = id => id && cart.voices.some(v => v.id === id)
  return (ok(st.voiceId) && st.voiceId) || (ok(cfg['voice_' + l]) && cfg['voice_' + l]) || cart.voices.find(v => v.language.startsWith(l))?.id || ''
}
function paintVoices(el) {
  const sel = el.querySelector('[data-vsel]'); if (!sel) return
  const l = lang2(), list = cart.state === 'ready' ? cart.voices.filter(v => v.language.startsWith(l)) : []
  sel.innerHTML = `<option value="">${esc(t('jv.v_agent'))}</option>${list.map(v => `<option value="${esc(v.id)}">${esc(v.name)}${v.gender ? ' · ' + esc(v.gender) : ''}</option>`).join('')}<option value="browser">${esc(t('jv.v_browser'))}</option>`
  sel.value = st.voiceId && [...sel.options].some(o => o.value === st.voiceId) ? st.voiceId : ''
}
export function stopTalk() { talkId++; try { audio?.pause() } catch {} audio = null; if (canSpeak) speechSynthesis.cancel() }
function browserSpeak(text) {
  if (!canSpeak) return
  const lang = vLang(), voices = speechSynthesis.getVoices()
  const voice = voices.find(v => v.lang === lang) || voices.find(v => v.lang?.startsWith(lang.slice(0, 2)))
  // Chrome stops long utterances, so read it sentence by sentence.
  for (const part of plain(text).match(/[^.!?]+[.!?]*/g) || []) {
    if (!part.trim()) continue
    const u = new SpeechSynthesisUtterance(part.trim()); u.lang = lang; if (voice) u.voice = voice; u.rate = 1.03
    speechSynthesis.speak(u)
  }
}
export async function speak(text) {
  stopTalk(); const me = talkId, v = cartVoice()
  if (!v) return browserSpeak(text)
  // Cartesia takes up to 900 characters per call: send it in chunks that end on a sentence.
  const chunks = [], parts = plain(text).match(/[^.!?]+[.!?]*/g) || []
  let cur = ''
  for (const p of parts) { if ((cur + p).length > 850 && cur) { chunks.push(cur); cur = '' } cur += p }
  if (cur.trim()) chunks.push(cur)
  let next = null
  const get = c => fetch('/api/voice/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', ...S.authHeader() }, body: JSON.stringify({ text: c.trim().slice(0, 900), lang: lang2(), voice: v }) }).then(r => { if (!r.ok) throw 0; return r.blob() })
  try {
    for (let i = 0; i < chunks.length; i++) {
      const blob = await (next || get(chunks[i]))
      next = i + 1 < chunks.length ? get(chunks[i + 1]) : null   // fetch the next part while this one plays
      if (me !== talkId) return
      const url = URL.createObjectURL(blob)
      await new Promise(res => { audio = new Audio(url); audio.onended = audio.onerror = res; audio.play().catch(res) })
      URL.revokeObjectURL(url)
      if (me !== talkId) return
    }
  } catch { if (me === talkId) browserSpeak(chunks.join(' ')) }
}
function toggleMic(el) {
  if (!SR) return toast(t('jv.no_mic'))
  if (listening) { rec?.stop(); return }
  stopTalk()
  rec = new SR(); rec.lang = vLang(); rec.interimResults = true; rec.continuous = false
  let text = ''
  rec.onresult = e => { text = Array.from(e.results).map(r => r[0].transcript).join(' '); const ta = el.querySelector('[data-in]'); if (ta) ta.value = text }
  rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast(t('jv.mic_denied')) }
  rec.onend = () => { listening = false; rec = null; paintMic(el); const q = text.trim(); if (q) { spokeLast = true; ask(el, q) } }
  listening = true; paintMic(el); rec.start()
}
function paintMic(el) { const b = el.querySelector('[data-mic]'); if (b) { b.classList.toggle('on', listening); b.title = t(listening ? 'jv.listening' : 'jv.mic') } }

// Safe mini markdown: escape first, then bold, headings, bullets, numbered lists, paragraphs.
function md(s) {
  const lines = esc(s).split('\n'), out = []
  let list = null
  const close = () => { if (list) { out.push(`</${list}>`); list = null } }
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    let m
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul' } out.push(`<li>${m[1]}</li>`) }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol' } out.push(`<li>${m[1]}</li>`) }
    else if ((m = l.match(/^#{1,4}\s+(.*)/))) { close(); out.push(`<h4>${m[1]}</h4>`) }
    else if (!l.trim()) close()
    else { close(); out.push(`<p>${l}</p>`) }
  }
  close(); return out.join('')
}

// A short, numbers-only picture of the business for Jarvis (no phone numbers or emails).
function snapshot() {
  const m = S.monthStart(), items = S.periodItems(m)
  const late = items.filter(i => i.status === 'late'), inn = items.filter(i => i.ob.dir === 'in'), out = items.filter(i => i.ob.dir === 'out')
  const sum = l => Math.round(l.reduce((a, i) => a + (i.amount || 0), 0))
  const inv = S.inventory().filter(v => v.status === 'listed').slice(0, 15).map(v => `${v.address}${v.listPrice ? ' $' + Math.round(v.listPrice / 1000) + 'k' : ''}`)
  const ppl = S.people(), kinds = {}; for (const p of ppl) kinds[p.kind] = (kinds[p.kind] || 0) + 1
  const fc = S.parcels().filter(p => p.foreclosure && p._d?.daysToSale >= 0)
  const appts = S.appointments().filter(a => new Date(a.start) > new Date() && a.status !== 'cancelled')
  return [
    `This month: money in expected $${sum(inn).toLocaleString()} (${inn.length} items), bills and mortgages $${sum(out).toLocaleString()} (${out.length} items), ${late.length} late items.`,
    late.length ? `Late: ${late.slice(0, 12).map(i => `${i.inv?.address || i.ob.party} ${i.ob.kind} $${Math.round(i.amount)}`).join('; ')}` : '',
    `Homes for sale (${inv.length}): ${inv.join('; ') || 'none loaded'}`,
    `Active deals: ${S.parcels().filter(p => ['under_contract', 'offer', 'appointment', 'contacted'].includes(p.status)).slice(0, 40).map(p => `${p.address} (${p.status}${S.inventoryFor(p.id) ? ', in inventory' : ''})`).join('; ') || 'none'}`,
    `Contacts: ${ppl.length} total, ${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')}.`,
    `Foreclosure leads with an upcoming sale: ${fc.length}. Upcoming appointments: ${appts.length}.`,
    `Alerts the portal found today:\n${alertsText(computeAlerts()) || 'none'}`,
  ].filter(Boolean).join('\n')
}

const SUGGEST = {
  en: ['Give me 5 Facebook ad ideas to find motivated sellers in El Paso', 'How should we price an owner financed home at $230k?', 'Write a text script to follow up with late tenants', 'What should we focus on this week based on our numbers?'],
  es: ['Dame 5 ideas de anuncios de Facebook para encontrar vendedores motivados en El Paso', '¿Cómo estructuramos el financiamiento del dueño de una casa de $230k?', 'Escribe un texto para darle seguimiento a inquilinos atrasados', '¿En qué nos enfocamos esta semana según nuestros números?'],
}

// "Analyze deal" from a property: open Jarvis in a new chat and ask for the sub-to analysis.
let pending = null
export function analyzeDeal(brief) { pending = brief; st.cur = null; save(st); location.hash = '#jarvis' }

// Ask something from another screen: opens Jarvis in a new chat with the question.
let queued = null
export function askJarvis(q) { queued = q; st.cur = null; save(st); location.hash = '#/jarvis' }

export function jarvisView(el) {
  if (queued) { const q = queued; queued = null; st.cur = null; setTimeout(() => ask(el, q), 0) }
  if (pending) { const b = pending; pending = null; st.cur = null; setTimeout(() => ask(el, t('jv.deal_q') + '\n\n' + b), 0) }
  const chat = st.chats.find(c => c.id === st.cur) || null
  const lang = getLang()
  el.innerHTML = `<div class="jv fade-in ${sideOn ? 'side-on' : ''}">
    <aside class="jv-side card">
      <button class="btn gold" data-new style="width:100%">${icon('plus')}${esc(t('jv.new'))}</button>
      <div class="jv-list">${st.chats.map(c => `<button class="jv-item ${c.id === st.cur ? 'on' : ''}" data-c="${esc(c.id)}"><b>${esc(c.title || t('jv.untitled'))}</b><small>${esc(new Date(c.at).toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', { month: 'short', day: 'numeric' }))}</small></button>`).join('') || `<p class="muted" style="font-size:13px">${esc(t('jv.none'))}</p>`}</div>
      <label class="chk" style="font-size:13px"><input type="checkbox" data-ctx ${st.ctx ? 'checked' : ''}> ${esc(t('jv.ctx'))}</label>
      ${canSpeak ? `<label class="chk jv-voice"><input type="checkbox" data-voice ${st.voice ? 'checked' : ''}> ${esc(t('jv.voice'))}</label>
      <div class="f jv-vpick"><label>${esc(t('jv.v_pick'))}</label><select data-vsel><option value="">${esc(t('jv.v_agent'))}</option><option value="browser">${esc(t('jv.v_browser'))}</option></select></div>` : ''}
      <button class="btn ghost" data-callme style="width:100%">${esc(t('call.me'))}</button>
      <small class="dim">${esc(t('jv.private'))}</small>
    </aside>
    <section class="jv-main card">
      <div class="jv-bar"><button class="btn sm ghost" data-new2>${icon('plus')}${esc(t('jv.new'))}</button><button class="btn sm ghost" data-side aria-expanded="${sideOn}">${esc(lang === 'es' ? 'Chats anteriores y opciones' : 'Past chats and options')}</button></div>
      <div class="jv-msgs" data-msgs>${chat?.msgs.length ? chat.msgs.map((m, i) => `<div class="jv-bub ${m.role}">${m.role === 'assistant' ? md(m.content) + doneHtml(m, i) + (canSpeak ? `<button class="jv-say" data-say="${i}">▶ ${esc(t('jv.speak'))}</button>` : '') : esc(m.content).replace(/\n/g, '<br>')}</div>`).join('') : `
        <div class="jv-hello"><div class="jv-orb">J</div><h3>${esc(t('jv.hello'))}</h3><p class="muted">${esc(t('jv.hello_sub'))}</p>
        <div class="jv-sugg">${SUGGEST[lang === 'es' ? 'es' : 'en'].map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>`}
        ${busy ? `<div class="jv-bub assistant jv-typing"><i></i><i></i><i></i><span data-step>${esc(step)}</span></div>` : ''}</div>
      <form class="jv-comp" data-f><label class="btn ghost jv-mic jv-clip" title="${esc(T('Add a document or photo', 'Agregar documento o foto'))}"><input type="file" multiple accept="${DX.ACCEPT}" data-files aria-label="${esc(T('Add a document or photo', 'Agregar documento o foto'))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.500l-8.500 8.500a5 5 0 0 1-7-7l8.500-8.500a3.400 3.400 0 0 1 4.800 4.800l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400l7.700-7.700"/></svg></label><textarea data-in rows="2" placeholder="${esc(t('jv.ph'))}" ${busy ? 'disabled' : ''}>${esc(draft)}</textarea><button type="button" class="btn ghost jv-mic ${listening ? 'on' : ''}" data-mic title="${esc(t(listening ? 'jv.listening' : 'jv.mic'))}" ${busy ? 'disabled' : ''}>${MIC}</button><button class="btn gold" ${busy ? 'disabled' : ''}>${esc(t('jv.send'))}</button></form>
    </section></div>`
  const box = el.querySelector('[data-msgs]'); box.scrollTop = box.scrollHeight
  el.querySelector('[data-new]').onclick = () => { st.cur = null; save(st); jarvisView(el); el.querySelector('[data-in]')?.focus() }
  el.querySelector('[data-new2]').onclick = () => el.querySelector('[data-new]').click()
  el.querySelector('[data-side]').onclick = () => { sideOn = !sideOn; draft = el.querySelector('[data-in]').value; jarvisView(el) }
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { st.cur = b.dataset.c; save(st); jarvisView(el) })
  el.querySelector('[data-ctx]').onchange = e => { st.ctx = e.target.checked; save(st) }
  el.querySelector('[data-voice]')?.addEventListener('change', e => { st.voice = e.target.checked; save(st); if (!st.voice) stopTalk() })
  const vsel = el.querySelector('[data-vsel]')
  if (vsel) { paintVoices(el); loadVoices(el); vsel.onchange = () => { st.voiceId = vsel.value; save(st); speak(t('jv.v_sample')) } }
  el.querySelector('[data-files]').onchange = e => files(el, [...e.target.files]); DX.drop(el, f => files(el, [...f]))
  if (queuedFiles) { const q = queuedFiles; queuedFiles = null; setTimeout(() => files(el, q), 0) }
  el.querySelector('[data-mic]').onclick = () => toggleMic(el)
  el.querySelector('[data-callme]').onclick = e => { e.currentTarget.disabled = true; import('../calls.js').then(m => m.callMe('They pressed "Call me" in Jarvis to talk about what is pending.')) }
  bindDone(el, chat)
  el.querySelectorAll('[data-say]').forEach(b => b.onclick = () => { if (audio || (canSpeak && speechSynthesis.speaking)) { stopTalk(); return } speak(chat.msgs[+b.dataset.say].content) })
  el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => ask(el, b.dataset.q))
  const ta = el.querySelector('[data-in]'), f = el.querySelector('[data-f]')
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit() } }
  f.onsubmit = e => { e.preventDefault(); const q = ta.value.trim(); if (q) ask(el, q) }
}

// What Jarvis did, with Undo, or the buttons to finish it.
const T = (en, es) => (getLang() === 'es' ? es : en)
const doneHtml = (m, i) => (m.done || []).map((d, k) => { const b = (n, x, c = '') => `<button class="btn sm ${c}" data-dx="${i}|${k}|${n}">${esc(x)}</button>`
  if (d.pays) return payList(d, i, k)
  if (d.doc) return `<article class="dxc" data-dx="${esc(d.doc)}" data-at="${i}|${k}"></article>`
  if (d.act) return `<div class="jv-card ${d.danger ? 'bad' : ''}"><b>${esc(d.text)}</b>${(d.lines || []).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')}<div>${b('no', T('Cancel', 'Cancelar'), 'ghost')}${b('yes', d.btn, d.danger ? 'danger' : 'gold')}</div></div>`
  return `<div class="jv-do ${d.ok ? 'ok' : ''} ${d.undone ? 'off' : ''}"><span>${d.ok && !d.undone ? '✓ ' : ''}${esc(d.text)}${d.undone ? ` (${esc(T('undone', 'deshecho'))})` : ''}</span>${d.undo && !d.undone ? b('undo', T('Undo', 'Deshacer')) : ''}${d.go || d.home || d.sheet ? b('go', T('Open', 'Abrir')) : ''}</div>` }).join('')
// "Undo the last one" said in the chat: newest first.
async function undoLast(chat, steps) {
  const out = []
  for (const m of [...chat.msgs].reverse()) for (const d of [...(m.done || [])].reverse()) { if (out.length >= steps) break; if (d.doc && S.inboxDoc(d.doc)?.status === 'done') { out.push(S.inboxDoc(d.doc).result?.text || d.text); await DX.undoDoc(d.doc) } else if (d.undo && !d.undone) { await DO.undo(d.undo); d.undone = true; out.push(d.text) } }
  return out.length ? 'undone: ' + out.join(' | ') : ''
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const payList = (d, i, k) => `<form class="jv-pays" data-pays="${i}|${k}"><div class="hd"><b>${esc(d.text)}</b>${d.pays.length > 1 ? `<button type="button" class="linkish" data-allp>${esc(T('All / none', 'Todos / ninguno'))}</button>` : ''}</div>
  <div class="ls">${d.pays.map(p => `<label><input type="checkbox" value="${esc(p.ob)}" data-am="${d.amount && !d.many ? d.amount : p.left}" ${d.many ? '' : 'checked'}><span><b>${esc(p.name)}</b><small>${esc((p.dir === 'in' ? T('Received', 'Recibido') : T('Paid', 'Pagado')) + ' · ' + p.sub)}</small></span><em>${DO.money(d.amount && !d.many ? d.amount : p.left)}</em></label>`).join('')}</div>
  <div class="ft"><label>${esc(T('Date', 'Fecha'))} <input type="date" name="on" value="${esc(d.on || today())}" required></label><button class="btn gold"></button></div></form>`
function bindDone(el, chat) {
  el.querySelectorAll('article[data-dx]').forEach(a => { DX.mount(a, a.dataset.dx) })
  el.querySelectorAll('[data-pays]').forEach(f => {
    const [i, k] = f.dataset.pays.split('|'), d = chat.msgs[+i].done[+k], bs = [...f.querySelectorAll('.ls input')], go = f.querySelector('.ft .btn')
    const sum = () => { const on = bs.filter(b => b.checked), one = d.many && on.length === 1; go.disabled = !on.length || (d.many && on.length !== 1); go.textContent = d.many && on.length !== 1 ? T('Choose one', 'Escoge uno') : `${T('Mark', 'Marcar')} ${on.length} · ${DO.money(one ? d.amount : on.reduce((a, b) => a + +b.dataset.am, 0))}` }
    bs.forEach(b => { b.onchange = sum }); sum()
    f.querySelector('[data-allp]')?.addEventListener('click', () => { const v = !bs.every(b => b.checked); bs.forEach(b => { b.checked = v }); sum() })
    f.onsubmit = async e => { e.preventDefault(); go.disabled = true; try { chat.msgs[+i].done[+k] = await DO.savePays(d, bs.filter(b => b.checked).map(b => b.value), f.on.value); save(st); jarvisView(el) } catch (err) { toast(err.message); sum() } }
  })
  el.querySelectorAll('button[data-dx]').forEach(b => b.onclick = async () => {
    const [i, k, n] = b.dataset.dx.split('|'), m = chat.msgs[+i], d = m.done[+k]
    if (n === 'go') { if (d.sheet) return (await import('../../portal2/core.js')).propSheet(d.sheet); location.hash = d.home ? '#/home?id=' + d.home : '#/' + d.go; return }
    b.disabled = true
    try {
      if (n === 'undo') { await DO.undo(d.undo); d.undone = true }
      else if (n === 'no') m.done[+k] = { text: d.text + ' ' + T('(canceled)', '(cancelado)') }
      else m.done[+k] = await DO.confirm(d.act)
    } catch (e) { toast(e.message) }
    save(st); jarvisView(el)
  })
}
let step = ''

// Files dropped, chosen or photographed: each one gets a card in the chat with what Jarvis read.
let queuedFiles = null
export function giveFiles(files) { queuedFiles = [...files]; st.cur = null; save(st); if (location.hash === '#/jarvis') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/jarvis' }
async function files(el, list) {
  if (S.role() === 'viewer' || !list.length) return
  toast(T('Uploading...', 'Subiendo...')); const ds = await DX.take(list); if (!ds.length) return
  let chat = st.chats.find(c => c.id === st.cur); if (!chat) { chat = { id: 'c' + Date.now(), title: ds[0].name.slice(0, 60), at: new Date().toISOString(), msgs: [] }; st.chats.unshift(chat); st.cur = chat.id }
  chat.msgs.push({ role: 'user', content: '📎 ' + ds.map(d => d.name).join(', ') }, { role: 'assistant', content: T('Check what I found and save it.', 'Revisa lo que encontré y guárdalo.'), done: ds.map(d => ({ doc: d.id, text: T('document ', 'documento ') + d.name })) }); chat.at = new Date().toISOString(); save(st)
  if (document.body.contains(el)) jarvisView(el)
}

async function ask(el, q) {
  if (busy) return
  let chat = st.chats.find(c => c.id === st.cur)
  if (!chat) { chat = { id: 'c' + Date.now(), title: q.slice(0, 60), at: new Date().toISOString(), msgs: [] }; st.chats.unshift(chat); st.cur = chat.id }
  draft = ''
  chat.msgs.push({ role: 'user', content: q }); chat.at = new Date().toISOString(); save(st)
  busy = true; jarvisView(el)
  try {
    let reply = '', done = []
    if (S.MODE === 'demo') { await new Promise(r => setTimeout(r, 900)); done = await DO.demo(q); reply = done.length ? T('On it.', 'Va.') : t('jv.demo') }
    else {
      // Jarvis asks for data or changes, the portal does it with this person's session and answers back, until it is done.
      const msgs = chat.msgs.slice(-24).map(m => ({ role: m.role, content: m.content + (m.done ? '\n[Portal: ' + m.done.map(d => d.text + (d.undone ? ' (undone)' : d.doc ? ` (${S.inboxDoc(d.doc)?.status === 'done' ? 'saved: ' + S.inboxDoc(d.doc).result?.text : 'read, waiting for the user to check it; use list new_documents to see what it says'})` : d.act || d.pays ? ' (waiting for confirmation)' : d.ok ? ' (done)' : '')).join(' | ') + ']' : '') })), context = st.ctx ? snapshot() : ''
      for (let k = 0; k < 14; k++) {
        const r = await fetch('/api/jarvis', { method: 'POST', headers: { 'Content-Type': 'application/json', ...S.authHeader() }, body: JSON.stringify({ messages: msgs, can: true, context, lang: getLang() }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) { if (done.length) { reply = T('I could not finish. This is what was done:', 'No pude terminar. Esto sí quedó:'); break } throw new Error(t('jv.e_' + (j.code || 'llm_failed')) !== 'jv.e_' + (j.code || 'llm_failed') ? t('jv.e_' + j.code) : t('jv.e_llm_failed')) }
        reply = (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n').trim()
        const uses = (j.content || []).filter(x => x.type === 'tool_use'); if (j.stop !== 'tool_use' || !uses.length) break
        msgs.push({ role: 'assistant', content: j.content }); const back = []
        for (const u of uses) { step = DO.stepName(u.name); const s = el.querySelector('[data-step]'); if (s) s.textContent = step; const x = await DO.tool(u.name, u.input, { undoLast: n => undoLast(chat, n) }); if (x.card) done.push(x.card); if (x.fail) toast(x.fail); back.push({ type: 'tool_result', tool_use_id: u.id, content: x.result }) }
        msgs.push({ role: 'user', content: back })
      }
      step = ''
    }
    chat.msgs.push({ role: 'assistant', content: reply || T('Done.', 'Listo.'), ...(done.length ? { done } : {}) })
    if (st.voice || spokeLast) speak(reply)
  } catch (e) { step = ''; toast(e.message); chat.msgs.pop(); draft = q; if (!chat.msgs.length) { st.chats = st.chats.filter(c => c.id !== chat.id); st.cur = null } }
  busy = false; spokeLast = false; save(st)
  if (document.body.contains(el)) { jarvisView(el); if (el.closest('.cw')) el.querySelector('[data-in]')?.focus() }
}
