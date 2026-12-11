import { walkFor, openWalkViewer } from './walk.js'
// Sample listings for the proposal. Fictional streets and prices. Replace with IAM inventory / IDX feed.
import { t, getLang, onLang } from './i18n.js'
import { submitLead, toast } from './leads.js'

export const LISTINGS = [
  { id: 'L1', type: 'sale', area: 'West Side', street: '0000 Calle Ocotillo (Demo)', price: 489000, beds: 4, baths: 3, sqft: 2680, year: 2019, img: ['ext1', 'int-living', 'int-kitchen', 'int-bed'], tour: true, house: { style: 'modernWhite', pool: true, pergola: true, garage: true, palms: true }, es: 'Moderna de una planta con alberca, patio cubierto y vista a la montaña.', en: 'Modern single-story with pool, covered patio and mountain views.' },
  { id: 'L2', type: 'sale', area: 'Eastside', street: '0000 Desert Sage Ct (Demo)', price: 312500, beds: 3, baths: 2, sqft: 1840, year: 2012, img: ['ext4', 'int-living2', 'int-kitchen', 'int-bath'], tour: true, house: { style: 'modernWood', pergola: true, aspect: 1.9 }, es: 'Remodelada por el equipo IAM: pisos nuevos, cocina de cuarzo y xeriscape.', en: 'Renovated by the IAM team: new floors, quartz kitchen and xeriscape.' },
  { id: 'L3', type: 'sale', area: 'Horizon City', street: '0000 Mesa Lumbre Loop (Demo)', price: 268000, beds: 3, baths: 2, sqft: 1620, year: 2016, img: ['ext7', 'int-stair', 'int-kitchen', 'int-bed'], tour: true, house: { style: 'brick', garage: true, lawn: true, pitch: 0.5 }, es: 'Ideal para primer comprador o familia militar, cerca de escuelas. Cochera doble.', en: 'Great for first-time buyers and military families, near schools. Two-car garage.' },
  { id: 'L4', type: 'multi', area: 'Central', street: '0000 Aztec Fourplex St (Demo)', price: 645000, beds: 8, baths: 4, sqft: 3900, year: 1984, img: ['ext9', 'int-apt2', 'int-apt', 'int-bath'], tour: true, house: { style: 'darkPanel', stories: 2, multi: true, aspect: 1.5, front: 8 }, es: 'Fourplex rentado al 100% con potencial de aumento de rentas.', en: 'Fully leased fourplex with upside on rents.' },
  { id: 'L5', type: 'sale', area: 'West Side', street: '0000 Cerro Alto Dr (Demo)', price: 735000, beds: 5, baths: 4, sqft: 3650, year: 2021, img: ['ext6', 'int-living2', 'int-stair', 'int-bed'], tour: true, house: { style: 'luxWhite', stories: 2, pool: true, pergola: true, garage: true, palms: true, yard: 11.5, front: 8 }, es: 'Alberca, terraza en azotea y acabados de lujo en el Westside.', en: 'Pool, rooftop terrace and luxury finishes on the Westside.' },
  { id: 'L6', type: 'rent', area: 'Northeast', street: '0000 Agave Bend (Demo)', price: 1450, beds: 3, baths: 2, sqft: 1500, year: 2008, img: ['ext3', 'int-apt', 'int-kitchen', 'int-bath'], tour: true, house: { style: 'townhouse', stories: 2, garage: true, lawn: true, aspect: 1.25 }, es: 'Renta de dos plantas con jardín trasero, cochera y mascotas permitidas.', en: 'Two-story rental with backyard, garage, pets welcome.' },
  { id: 'L7', type: 'rent', area: 'Socorro', street: '0000 Mission Trail Way (Demo)', price: 1180, beds: 2, baths: 2, sqft: 1120, year: 2015, img: ['ext8', 'int-apt2', 'int-kitchen', 'int-bed'], tour: true, house: { style: 'cabin', lawn: true, pergola: true, aspect: 1.45 }, es: 'Casa estilo cabaña, acogedora, cerca de Mission Trail.', en: 'Cozy cabin-style rental close to the Mission Trail.' },
  { id: 'L8', type: 'sale', area: 'Socorro', street: '0000 Valle Dorado Rd (Demo)', price: 389000, beds: 4, baths: 3, sqft: 2400, year: 2018, img: ['ext5', 'int-living', 'int-kitchen', 'int-bath'], tour: true, house: { style: 'pueblo', courtyard: true, pergola: true, casita: true, rv: true, yard: 14 }, es: 'Estilo pueblo en lote grande con casita y espacio para RV.', en: 'Pueblo-style home on a large lot with casita and RV pad.' },
]

// Only real homes published from the portal (Portfolio > Website listing). No sample homes on the live site.
let ACTIVE = []
export let PORTFOLIO = []
// An open <dialog> sits in the browser's top layer, so full-screen layers go inside it to show above it.
const overlayHost = () => document.querySelector('dialog[open]') || document.body
const imgSrc = s => (/^(https?:|data:)/.test(s) ? s : `/img/${s}.webp`)
const money = n => '$' + Math.round(n).toLocaleString('en-US')
const typeLabel = ty => t(ty === 'rent' ? 'type.rent' : ty === 'multi' ? 'type.multi' : 'type.sale')

export function initListings({ onTour }) {
  const grid = document.getElementById('listingGrid')
  const form = document.getElementById('filters')
  const count = document.getElementById('listCount')
  const modal = document.getElementById('listingModal')
  const body = document.getElementById('lmBody')
  let current = null, loaded = false

  function filtered() {
    const f = new FormData(form)
    const type = f.get('type'), area = f.get('area'), beds = +f.get('beds'), max = +f.get('max')
    return ACTIVE.filter(l => (type === 'all' || l.type === type) && (area === 'all' || l.area === area) && l.beds >= beds && (!max || l.type === 'rent' || !l.price || l.price <= max))
  }
  function priceLabel(l) { if (!l.price) return `<span class="lprice-ask">${t('homes.ask')}</span>`; return l.type === 'rent' ? `${money(l.price)}<small>${t('homes.mo')}</small>` : money(l.price) }
  function render() {
    const list = filtered()
    count.textContent = t('homes.count', { n: list.length })
    const empty = document.getElementById('homesEmpty'); if (empty) empty.hidden = !!ACTIVE.length || !loaded
    if (!ACTIVE.length) { grid.innerHTML = loaded ? '' : `<p class="empty">${t('homes.loading')}</p>`; return }
    grid.innerHTML = list.length ? list.map((l, i) => `
      <article class="lcard" style="--i:${i}">
        <button type="button" class="lcard-btn" data-id="${l.id}" aria-label="${t('homes.view')}: ${l.street}">
          <div class="lcard-img"><img src="${imgSrc(l.img[0])}" alt="" loading="lazy" width="800" height="533" />
            ${l.real ? '' : `<span class="tag-demo mono">${t('homes.sample')}</span>`}
            ${l.tourUrl ? `<span class="tag-3d"><span class="pulse"></span>${t('homes.tour3d')}</span>` : ''}
          </div>
          <div class="lcard-body">
            <div class="lcard-top"><span class="lprice">${priceLabel(l)}</span><span class="ltype">${typeLabel(l.type)}</span></div>
            <p class="lmeta mono">${[l.beds ? `${l.beds} ${t('homes.bd')}` : '', l.baths ? `${l.baths} ${t('homes.ba')}` : '', l.sqft ? `${l.sqft.toLocaleString()} ${t('tour.sqft')}` : ''].filter(Boolean).join(' · ')}</p>
            <p class="laddr">${l.street}<br/><span>${l.area}, TX</span></p>
            ${termLine(l) ? `<p class="lterms">${termLine(l)}</p>` : ''}
          </div>
        </button>
      </article>`).join('') : `<p class="empty">${t('homes.none')}</p>`
  }
  // Seller terms typed in the portal (owner finance, down, monthly, rate, years).
  function hasTerms(l) { const x = l.terms || {}; return x.ownerFinance || x.down || x.monthly || x.rate || x.years || x.note }
  function termLine(l) {
    const x = l.terms || {}; if (l.type === 'rent' || !hasTerms(l)) return ''
    return [x.ownerFinance ? t('lm.of') : '', x.down ? `${money(x.down)} ${t('lm.down')}` : '', x.monthly ? `${money(x.monthly)}${t('homes.mo')}` : ''].filter(Boolean).join(' · ')
  }
  function termsBox(l) {
    const x = l.terms || {}, row = (k, v) => v ? `<div><dt>${t(k)}</dt><dd>${v}</dd></div>` : ''
    return `<div class="lm-terms"><b>${t(x.ownerFinance ? 'lm.of' : 'lm.terms')}</b><dl>${row('lm.down_l', x.down ? money(x.down) : '')}${row('lm.monthly', x.monthly ? money(x.monthly) : '')}${row('lm.rate', x.rate ? x.rate + '%' : '')}${row('lm.years', x.years ? x.years + (getLang() === 'es' ? ' años' : ' yrs') : '')}</dl>${x.note ? `<small>${x.note.replace(/[<>&]/g, '')}</small>` : ''}</div>`
  }
  function payment(price) {
    const loan = price * 0.965, r = 0.065 / 12, n = 360
    const pi = loan * r / (1 - Math.pow(1 + r, -n))
    const tax = price * 0.0225 / 12, ins = 140
    return pi + tax + ins
  }
  window.__openListingBy = q => { const l = ACTIVE.find(x => String(x.street || '').toLowerCase().includes(String(q || '').toLowerCase())); if (!l) return false; open(l.id); return true }
  function open(id) {
    const l = ACTIVE.find(x => x.id === id); if (!l) return
    current = l
    body.innerHTML = `
      <div class="lm-gallery">
        <img class="lm-main" id="lmMain" src="${imgSrc(l.img[0])}" alt="" />
        <div class="lm-thumbs">${l.img.map((im, i) => `<button type="button" data-img="${i}" class="${i === 0 ? 'on' : ''}" aria-label="Photo ${i + 1}"><img src="${imgSrc(im)}" alt="" loading="lazy" /></button>`).join('')}</div>
      </div>
      <div class="lm-info">
        ${l.real ? '' : `<span class="tag-demo mono">${t('homes.sample')}</span>`}
        <h3 id="lmTitle" class="lm-price">${priceLabel(l)}</h3>
        <p class="laddr">${l.street}<br/><span>${l.area}, TX</span></p>
        <dl class="lm-specs">
          <div><dt>${t('offer.beds')}</dt><dd>${l.beds || '–'}</dd></div>
          <div><dt>${t('offer.baths')}</dt><dd>${l.baths || '–'}</dd></div>
          <div><dt>${t('offer.sqft')}</dt><dd>${l.sqft ? l.sqft.toLocaleString() : 'n/a'}</dd></div>
          ${l.year ? `<div><dt>${getLang() === 'es' ? 'Año' : 'Built'}</dt><dd>${l.year}</dd></div>` : ''}
        </dl>
        <p>${getLang() === 'es' ? l.es : l.en}</p>
        ${l.type === 'rent' && l.deposit ? `<div class="lm-pay"><span>${t('lm.deposit')}</span><strong>${money(l.deposit)}</strong></div>` : ''}
        ${l.type !== 'rent' && hasTerms(l) ? termsBox(l) : ''}
        ${l.type !== 'rent' && l.price && !hasTerms(l) ? `<div class="lm-pay"><span>${t('lm.est')}</span><strong>${money(payment(l.price))}${t('homes.mo')}</strong><small>${t('lm.estD')}</small></div>` : ''}
        <div class="lm-actions">
          ${l.img.length >= 3 ? `<button type="button" class="btn btn-gold" id="lmPhotoTour">▶ ${t('lm.ptour')}</button>` : ''}
          <button type="button" class="btn btn-gold" id="lmModel">🏠 ${t('lm.model3d')}</button>
          ${walkFor(l.street) ? `<button type="button" class="btn btn-gold" id="lmWalk">🚶 ${t('lm.walk')}</button>` : ''}
          ${l.videoUrl && !walkFor(l.street) ? `<button type="button" class="btn btn-gold" id="lmVideo">▶ ${t('lm.video_tour')}</button>` : ''}
          ${l.tourUrl ? `<button type="button" class="btn btn-gold" id="lmTour">${t('lm.tour')} <span aria-hidden="true">→</span></button>` : ''}
          <a class="btn btn-ghost-dark" href="tel:${l.type === 'rent' ? '+19153483560' : '+19152680716'}">${t('lm.call')} ${l.type === 'rent' ? '915 348 3560' : '915 268 0716'}</a>
        </div>
        <form class="lm-lead" id="lmLead" autocomplete="on">
          <b>${t('lm.showing')}</b>
          <input type="text" name="company_fax" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" />
          <div class="lm-lead-row"><input name="name" required placeholder="${getLang() === 'es' ? 'Nombre' : 'Name'}" autocomplete="name" /><input name="phone" required type="tel" placeholder="${getLang() === 'es' ? 'Teléfono' : 'Phone'}" autocomplete="tel" /></div>
          <div class="lm-lead-row"><input name="appt_date" type="date" data-apptdate aria-label="${t('ap.date')}" /><select name="appt_time" data-appttime aria-label="${t('ap.time')}"><option value="">${t('ap.any')}</option></select></div>
          <div class="lm-lead-row"><select name="showing_type" aria-label="${t('lm.how')}"><option value="in_person">${t('lm.in_person')}</option><option value="video">${t('lm.video')}</option></select></div>
          <label class="check sms-ok"><input type="checkbox" name="sms_consent" /> <span>${t('form.sms')}</span></label>
          <button type="submit" class="btn btn-gold">${t('lm.book')}</button>
        </form>
        ${l.real ? '' : `<p class="fineprint">${t('lm.note')}</p>`}
      </div>`
    body.querySelectorAll('[data-img]').forEach(b => b.addEventListener('click', () => {
      body.querySelector('#lmMain').src = imgSrc(l.img[+b.dataset.img])
      body.querySelectorAll('[data-img]').forEach(x => x.classList.toggle('on', x === b))
    }))
    body.querySelector('#lmLead')?.addEventListener('submit', async e => {
      e.preventDefault(); const f = e.currentTarget; const d = Object.fromEntries(new FormData(f).entries())
      if (!d.name?.trim() || !d.phone?.trim()) return toast(t('form.err'))
      const btn = f.querySelector('[type=submit]'); btn.disabled = true
      const r = await submitLead('showing', { ...d, listing: l.street, listing_id: l.real ? l.id : '', price: l.price || '', listing_type: l.type })
      btn.disabled = false; toast(r.ok ? t('form.sent') : t('form.fail')); if (r.ok) f.reset()
    })
    window.__fillAppt?.(body)
    body.querySelector('#lmPhotoTour')?.addEventListener('click', () => photoTour(l, priceLabel(l)))
    body.querySelector('#lmModel')?.addEventListener('click', async () => { const m = await import('./model3d.js'); m.open3DModel(l, overlayHost()) })
    body.querySelector('#lmWalk')?.addEventListener('click', () => openWalkViewer(walkFor(l.street), overlayHost()))
    body.querySelector('#lmVideo')?.addEventListener('click', () => {
      const ov = document.createElement('div'); ov.className = 'tour-ov'
      ov.innerHTML = `<button type="button" class="tour-x" aria-label="Close">×</button><video src="${l.videoUrl.replace(/"/g, '')}" controls autoplay playsinline style="max-width:94vw;max-height:86vh;border-radius:12px"></video>`
      ov.querySelector('.tour-x').onclick = () => ov.remove(); overlayHost().append(ov)
    })
    body.querySelector('#lmTour')?.addEventListener('click', () => {
      // The listing's own 3D tour (Matterport or similar), full screen inside the page.
      const ov = document.createElement('div'); ov.className = 'tour-ov'
      ov.innerHTML = `<button type="button" class="tour-x" aria-label="Close">×</button><iframe src="${l.tourUrl.replace(/"/g, '')}" allow="fullscreen; xr-spatial-tracking; gyroscope; accelerometer" allowfullscreen></iframe>`
      ov.querySelector('.tour-x').onclick = () => ov.remove(); overlayHost().append(ov)
    })
    if (!modal.open) modal.showModal()
  }
  grid.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) open(b.dataset.id) })
  form.addEventListener('change', render)
  modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-close]')) modal.close() })
  onLang(() => { render(); if (modal.open && current) open(current.id) })
  render()
  fetch('/api/listings').then(r => (r.ok ? r.json() : null)).then(j => {
    loaded = true
    PORTFOLIO = j?.portfolio || []; window.dispatchEvent(new Event('portfolio'))
    const real = (j?.listings || []).filter(x => x.photos?.length)
    if (!real.length) return render()
    ACTIVE = real.map(x => ({ ...x, real: true, tour: !!x.tourUrl, img: x.photos, street: x.street, area: x.area || 'El Paso' }))
    const sel = form.area, have = new Set([...sel.options].map(o => o.value))
    ACTIVE.forEach(l => { if (!have.has(l.area)) { sel.add(new Option(l.area, l.area)); have.add(l.area) } })
    render()
  }).catch(() => { loaded = true; render() })

  return {
    setFilters({ type, area, max }) {
      if (type) form.type.value = type
      if (area) form.area.value = area
      if (max !== undefined) form.max.value = String(max)
      render()
    },
  }
}

// Full-screen photo tour: one photo after another with a slow camera move, the address and price on screen.
// Arrows, swipe or keys to move; space pauses; Esc closes.
export function photoTour(l, price = '') {
  const pics = l.img.map(imgSrc), N = pics.length, SEC = 5
  let k = 0, paused = false, timer = null
  const ov = document.createElement('div'); ov.className = 'ptour'
  ov.innerHTML = `<div class="pt-stage"></div>
    <div class="pt-top"><div><b>${l.street}</b><span>${price}${l.beds ? ' · ' + l.beds + ' ' + t('offer.beds') : ''}${l.baths ? ' · ' + l.baths + ' ' + t('offer.baths') : ''}</span></div><button type="button" class="pt-x" aria-label="Close">×</button></div>
    <button type="button" class="pt-nav pt-prev" aria-label="Previous">‹</button><button type="button" class="pt-nav pt-next" aria-label="Next">›</button>
    <div class="pt-bot"><button type="button" class="pt-play" aria-label="Pause">❚❚</button><div class="pt-bars">${pics.map(() => '<i><b></b></i>').join('')}</div><span class="pt-n mono"></span></div>`
  const stage = ov.querySelector('.pt-stage'), bars = [...ov.querySelectorAll('.pt-bars i')]
  const moves = ['ptA', 'ptB', 'ptC', 'ptD']
  const show = () => {
    const im = new Image(); im.src = pics[k]; im.alt = ''
    im.className = 'pt-img'; im.style.animation = `${moves[k % 4]} ${SEC + 1.5}s ease-out forwards`
    stage.append(im); requestAnimationFrame(() => im.classList.add('on'))
    ;[...stage.children].slice(0, -2).forEach(x => x.remove())
    bars.forEach((b, i) => { b.className = i < k ? 'done' : i === k ? 'now' : ''; b.firstChild.style.animationDuration = SEC + 's'; b.firstChild.style.animationPlayState = paused ? 'paused' : 'running' })
    ov.querySelector('.pt-n').textContent = `${k + 1} / ${N}`
    if (pics[k + 1]) new Image().src = pics[k + 1]
    clearTimeout(timer); if (!paused) timer = setTimeout(() => go(1), SEC * 1000)
  }
  const go = d => { k = (k + d + N) % N; show() }
  const close = () => { clearTimeout(timer); document.removeEventListener('keydown', key); ov.remove() }
  const key = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); if (e.key === ' ') { e.preventDefault(); toggle() } }
  const toggle = () => { paused = !paused; ov.querySelector('.pt-play').textContent = paused ? '▶' : '❚❚'; show() }
  ov.querySelector('.pt-x').onclick = close
  ov.querySelector('.pt-prev').onclick = () => go(-1); ov.querySelector('.pt-next').onclick = () => go(1)
  ov.querySelector('.pt-play').onclick = toggle
  let sx = null; ov.addEventListener('touchstart', e => { sx = e.touches[0].clientX }, { passive: true })
  ov.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); sx = null })
  document.addEventListener('keydown', key); overlayHost().append(ov); show()
}
