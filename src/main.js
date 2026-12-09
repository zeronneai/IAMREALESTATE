import './style.css'
import { applyLang, initialLang, t, onLang, getLang } from './i18n.js'
import { initListings, PORTFOLIO } from './listings.js'
import { initCashOffer } from './cashoffer.js'
import { initInvest } from './invest.js'
import { initChat } from './chat.js'
import { initVoiceCall } from './voicecall.js'
import { wireLeadForms } from './leads.js'
import { initWalk } from './walk.js'

const TEAM = [
  { n: 'Gerardo "Jerry" Gonzalez', r: ['Founder', 'Fundador'], i: 'JG' },
  { n: 'Hugo Gomez', r: ['Co-Founder · Investor Relations', 'Cofundador · Inversionistas'], i: 'HG' },
  { n: 'Angeline Gomez', r: ['CEO · Licensed Real Estate Agent', 'CEO · Agente inmobiliaria con licencia'], i: 'AG' },
  { n: 'Miguel Franco', r: ['CMO · Brand & Growth', 'CMO · Marca y crecimiento'], i: 'MF' },
  { n: 'Robert "Bobby" Wiest', r: ['Property Specialist', 'Especialista en propiedades'], i: 'BW' },
  { n: 'Veronica "Vero" Delgado', r: ['Client Support', 'Atención a clientes'], i: 'VD' },
]
const FAQ = [
  [['What types of properties do you buy?', '¿Qué tipo de propiedades compran?'], ['Single-family homes, multi-family, land, commercial and industrial property in El Paso County, in any condition.', 'Casas unifamiliares, multifamiliares, terrenos, propiedades comerciales e industriales en el condado de El Paso, en cualquier condición.']],
  [['Is the online cash offer a real offer?', '¿La oferta en línea es una oferta real?'], ['It is an instant estimate based on El Paso averages. A specialist reviews the property and gives you a firm written offer, usually within 24 to 48 hours.', 'Es un estimado inmediato con promedios de El Paso. Un especialista revisa la propiedad y te da una oferta firme por escrito, normalmente en 24 a 48 horas.']],
  [['Can I invest with limited capital?', '¿Puedo invertir con poco capital?'], ['Yes. Through joint ventures and partnerships you can participate in deals while our team handles sourcing, renovation and management.', 'Sí. Con joint ventures y sociedades participas en los negocios mientras nuestro equipo se encarga de encontrar, remodelar y administrar.']],
  [['Do you offer property management?', '¿Ofrecen administración de propiedades?'], ['Yes, full service: tenant screening, leases, rent collection, maintenance and monthly owner statements.', 'Sí, servicio completo: evaluación de inquilinos, contratos, cobro de renta, mantenimiento y estados de cuenta mensuales.']],
  [['Can I tour homes from Juárez or out of state?', '¿Puedo ver casas desde Juárez o desde otro estado?'], ['Yes. Our listings include 3D tours and we run live video showings in English or Spanish.', 'Sí. Nuestras propiedades incluyen tours 3D y hacemos visitas en video en vivo en inglés o español.']],
  [['How do I get started?', '¿Cómo empiezo?'], ['Call 915 206 2916, use the assistant at the bottom right, or pick your path at the top of this page.', 'Llama al 915 206 2916, usa el asistente abajo a la derecha o elige tu camino arriba en esta página.']],
]
const L = v => v[getLang() === 'es' ? 1 : 0]

function renderTeam() {
  document.getElementById('team').innerHTML = TEAM.map((m, i) => `
    <li class="member" style="--i:${i}"><span class="avatar" aria-hidden="true">${m.i}</span><div><strong>${m.n}</strong><span>${L(m.r)}</span></div></li>`).join('')
}
function renderFaq() {
  document.getElementById('faqList').innerHTML = FAQ.map(([q, a]) => `<details><summary>${L(q)}<span class="plus" aria-hidden="true"></span></summary><p>${L(a)}</p></details>`).join('')
}

// language
document.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => applyLang(b.dataset.lang)))
onLang(() => { renderTeam(); renderFaq(); setPath(currentPath) })

// mobile nav
const burger = document.querySelector('.burger')
burger.addEventListener('click', () => {
  const open = document.body.classList.toggle('nav-open'); burger.setAttribute('aria-expanded', String(open))
})
document.querySelectorAll('.nav-links a').forEach(a => a.addEventListener('click', () => { document.body.classList.remove('nav-open'); burger.setAttribute('aria-expanded', 'false') }))
window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 30), { passive: true })

// hero path selector
let currentPath = 'buy'
const goKeys = { buy: 'path.goBuy', sell: 'path.goSell', invest: 'path.goInvest' }
function setPath(p) {
  currentPath = p
  document.querySelectorAll('[data-path]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.path === p)))
  document.querySelectorAll('.pf').forEach(el => { el.hidden = !el.classList.contains('pf-' + p) })
  document.getElementById('pathGoLabel').textContent = t(goKeys[p])
}
document.querySelectorAll('[data-path]').forEach(b => b.addEventListener('click', () => setPath(b.dataset.path)))

const listings = initListings({})
const offer = initCashOffer()
initInvest()
initChat()
initVoiceCall()
wireLeadForms()

document.getElementById('pathForm').addEventListener('submit', e => {
  e.preventDefault()
  if (currentPath === 'buy') {
    listings.setFilters({ type: document.getElementById('heroType').value, area: document.getElementById('heroArea').value, max: document.getElementById('heroMax').value })
    document.getElementById('homes').scrollIntoView({ behavior: 'smooth' })
  } else if (currentPath === 'sell') {
    offer.prefill(document.getElementById('heroAddress').value.trim())
    document.getElementById('sell').scrollIntoView({ behavior: 'smooth' })
  } else {
    document.getElementById('invCapital').value = document.getElementById('heroCapital').value
    document.getElementById('invest').scrollIntoView({ behavior: 'smooth' })
  }
})

// reveal on scroll
const rio = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target) } }), { threshold: 0.12 })
document.querySelectorAll('.reveal, .pcard, .section-head, .lcard, .note, .man-card, .member, .ns-col').forEach(el => rio.observe(el))
new MutationObserver(() => document.querySelectorAll('.lcard:not(.in), .member:not(.in)').forEach(el => rio.observe(el))).observe(document.body, { childList: true, subtree: true })

// The sample 3D model is no longer on the live site: each listing opens its own 3D tour link instead.
if (document.getElementById('tourStage')) import('./tourdemo.js').catch(() => {})

// Appointment pickers on every form: from tomorrow on, 9 am to 6 pm every 30 minutes (El Paso time).
function fillAppt(root = document) {
  const d = new Date(); d.setDate(d.getDate() + 1); const min = d.toISOString().slice(0, 10)
  root.querySelectorAll('[data-apptdate]').forEach(i => { i.min = min })
  root.querySelectorAll('[data-appttime]').forEach(sel => {
    if (sel.options.length > 1) return
    for (let h = 9; h <= 18; h++) for (const m of [0, 30]) {
      if (h === 18 && m) continue
      const v = `${String(h).padStart(2, '0')}:${m ? '30' : '00'}`
      sel.add(new Option(`${((h + 11) % 12) + 1}:${m ? '30' : '00'} ${h < 12 ? 'am' : 'pm'}`, v))
    }
  })
}
window.__fillAppt = fillAppt
fillAppt()
// "See available rentals" jumps to the homes grid filtered to rentals.
document.querySelectorAll('[data-rentals]').forEach(a => a.addEventListener('click', () => listings.setFilters({ type: 'rent', area: 'all', max: 0 })))

// Our Portfolio: homes the team marked to showcase in the portal.
const STAGE = { sold: ['Sold', 'Vendida'], renovated: ['Renovated', 'Remodelada'], acquired: ['Acquired', 'Adquirida'], owned: ['Owned', 'Propia'] }
function renderPortfolio() {
  const grid = document.getElementById('portfolioGrid'); if (!grid) return
  const es = getLang() === 'es', list = PORTFOLIO
  document.getElementById('portfolioEmpty').hidden = list.length > 0
  grid.innerHTML = list.map(p => `<article class="pfw-card"><div class="pfw-img"><img src="${p.photos[0]}" alt="" loading="lazy" /><span class="pfw-tag">${STAGE[p.stage]?.[es ? 1 : 0] || ''}</span>${p.photos.length > 1 ? `<span class="pfw-n mono">${p.photos.length} ${es ? 'fotos' : 'photos'}</span>` : ''}</div><div class="pfw-body"><b>${String(p.street).replace(/[<>&]/g, '')}</b><small>${String(p.area).replace(/[<>&]/g, '')}, TX</small>${(es ? p.es : p.en) ? `<p>${String(es ? p.es : p.en).replace(/[<>&]/g, '')}</p>` : ''}</div></article>`).join('')
  grid.querySelectorAll('.pfw-card').forEach((c, i) => c.addEventListener('click', () => {
    const p = list[i]; let k = 0
    const ov = document.createElement('div'); ov.className = 'tour-ov pfw-ov'
    const draw = () => { ov.innerHTML = `<button type="button" class="tour-x" aria-label="Close">×</button><img src="${p.photos[k]}" alt="" />${p.photos.length > 1 ? '<button type="button" class="pfw-prev" aria-label="Previous">‹</button><button type="button" class="pfw-next" aria-label="Next">›</button>' : ''}`; ov.querySelector('.tour-x').onclick = () => ov.remove(); ov.querySelector('.pfw-prev')?.addEventListener('click', () => { k = (k + p.photos.length - 1) % p.photos.length; draw() }); ov.querySelector('.pfw-next')?.addEventListener('click', () => { k = (k + 1) % p.photos.length; draw() }) }
    draw(); document.body.append(ov)
  }))
}
window.addEventListener('portfolio', renderPortfolio)
onLang(renderPortfolio)

document.getElementById('year').textContent = new Date().getFullYear()
applyLang(initialLang())

initWalk()
