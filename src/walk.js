// Scroll-controlled walkthrough: scrolling moves the camera through the house.
// Frames live in /walk/<slug>/f001.jpg ... and are drawn on a canvas.
import { t, onLang } from './i18n.js'

export function initWalk() {
  const sec = document.getElementById('walk')
  if (!sec) return
  const canvas = sec.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const total = +sec.dataset.frames || 0
  const base = sec.dataset.base
  const bar = sec.querySelector('.walk-bar i')
  const caps = [...sec.querySelectorAll('.walk-cap')]
  const hint = sec.querySelector('.walk-hint')
  if (!total || !base) return

  const frames = new Array(total)
  const src = i => `${base}/f${String(i + 1).padStart(3, '0')}.jpg`
  let shown = -1, want = 0, raf = 0

  function load(i) {
    if (frames[i]) return frames[i]
    const im = new Image()
    im.decoding = 'async'
    im.src = src(i)
    im.onload = () => { if (i === want) draw() }
    frames[i] = im
    return im
  }
  function nearestLoaded(i) {
    for (let d = 0; d < total; d++) {
      const a = frames[i - d], b = frames[i + d]
      if (a && a.complete && a.naturalWidth) return a
      if (b && b.complete && b.naturalWidth) return b
    }
    return null
  }
  function size() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr)
    shown = -1; draw()
  }
  function draw() {
    const im = load(want).complete && frames[want].naturalWidth ? frames[want] : nearestLoaded(want)
    if (!im) return
    const cw = canvas.width, ch = canvas.height, s = Math.max(cw / im.naturalWidth, ch / im.naturalHeight)
    const w = im.naturalWidth * s, h = im.naturalHeight * s
    ctx.drawImage(im, (cw - w) / 2, (ch - h) / 2, w, h)
    shown = want
  }
  function progress() {
    const r = sec.getBoundingClientRect(), run = sec.offsetHeight - window.innerHeight
    return Math.min(1, Math.max(0, -r.top / (run || 1)))
  }
  function tick() {
    raf = 0
    const p = progress()
    want = Math.min(total - 1, Math.round(p * (total - 1)))
    if (want !== shown) draw()
    if (bar) bar.style.transform = `scaleX(${p})`
    caps.forEach(c => c.classList.toggle('on', p >= +c.dataset.from && p < +c.dataset.to))
    if (hint) hint.classList.toggle('gone', p > 0.03)
  }
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick) }

  // First frame right away, the rest as the section comes near.
  load(0).onload = () => { size(); tick() }
  let started = false
  const io = new IntersectionObserver(es => {
    if (started || !es.some(e => e.isIntersecting)) return
    started = true
    let i = 1
    const step = () => { for (let k = 0; k < 6 && i < total; k++, i++) load(i); if (i < total) setTimeout(step, 60) }
    step()
  }, { rootMargin: '600px 0px' })
  io.observe(sec)

  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', size)
  sec.querySelector('[data-walk-open]')?.addEventListener('click', e => {
    e.preventDefault()
    if (window.__openListingBy?.(sec.dataset.match)) return
    document.getElementById('homes')?.scrollIntoView({ behavior: 'smooth' })
  })
  onLang?.(() => tick())
}

// Homes that have a scroll walkthrough. The listing modal offers it as a button.
export const WALKS = [] // Terrington walkthrough paused: it was built from photos of a different house
export const walkFor = street => WALKS.find(w => String(street || '').toLowerCase().includes(w.match))

// Full-screen viewer: mouse wheel, finger drag, arrow keys or the slider move through the house.
export function openWalkViewer(w, host = document.body) {
  const ov = document.createElement('div'); ov.className = 'tour-ov walk-ov'
  ov.innerHTML = `<button type="button" class="tour-x" aria-label="Close">×</button>
    <canvas></canvas>
    <p class="walk-ov-hint">${t('walk.drag')}</p>
    <div class="walk-ov-bar"><button type="button" class="walk-ov-play" aria-label="Play">▶</button><input type="range" min="0" max="${w.frames - 1}" value="0" aria-label="${t('walk.eyebrow')}"></div>`
  host.append(ov)
  const canvas = ov.querySelector('canvas'), ctx = canvas.getContext('2d')
  const range = ov.querySelector('input'), play = ov.querySelector('.walk-ov-play'), hint = ov.querySelector('.walk-ov-hint')
  const frames = []
  const src = i => `${w.base}/f${String(i + 1).padStart(3, '0')}.jpg`
  let pos = 0, timer = 0
  const load = i => frames[i] || (frames[i] = Object.assign(new Image(), { src: src(i), onload() { if (i === Math.round(pos)) draw() } }))
  for (let i = 0; i < w.frames; i += 1) setTimeout(() => load(i), i * 15)
  function size() { const r = canvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); canvas.width = r.width * d; canvas.height = r.height * d; draw() }
  function draw() {
    const i = Math.round(pos); let im = load(i)
    if (!(im.complete && im.naturalWidth)) { for (let d = 1; d < w.frames; d++) { const a = frames[i - d], b = frames[i + d]; if (a?.naturalWidth) { im = a; break } if (b?.naturalWidth) { im = b; break } } }
    if (!im?.naturalWidth) return
    const s = Math.min(canvas.width / im.naturalWidth, canvas.height / im.naturalHeight)
    const cw = im.naturalWidth * s, ch = im.naturalHeight * s
    ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(im, (canvas.width - cw) / 2, (canvas.height - ch) / 2, cw, ch)
  }
  function go(p) { pos = Math.max(0, Math.min(w.frames - 1, p)); range.value = Math.round(pos); hint.classList.add('gone'); draw() }
  function stop() { clearInterval(timer); timer = 0; play.textContent = '▶' }
  ov.addEventListener('wheel', e => { e.preventDefault(); stop(); go(pos + e.deltaY * 0.12) }, { passive: false })
  let drag = null
  canvas.addEventListener('pointerdown', e => { stop(); drag = { y: e.clientY, x: e.clientX, p: pos }; canvas.setPointerCapture(e.pointerId) })
  canvas.addEventListener('pointermove', e => { if (drag) go(drag.p + ((drag.y - e.clientY) + (drag.x - e.clientX)) * 0.5) })
  canvas.addEventListener('pointerup', () => { drag = null })
  range.addEventListener('input', () => { stop(); go(+range.value) })
  play.onclick = () => { if (timer) return stop(); if (pos >= w.frames - 1) pos = 0; play.textContent = '❚❚'; timer = setInterval(() => { go(pos + 1); if (pos >= w.frames - 1) stop() }, 100) }
  const key = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { stop(); go(pos + 4) } if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { stop(); go(pos - 4) } if (e.key === 'Escape') close() }
  function close() { stop(); removeEventListener('keydown', key); removeEventListener('resize', size); ov.remove() }
  ov.querySelector('.tour-x').onclick = close
  addEventListener('keydown', key); addEventListener('resize', size)
  requestAnimationFrame(size)
}
