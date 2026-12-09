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
