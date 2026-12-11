// Interactive 3D model of a listing: the real building outline (aerial map data) on its lot, roof on/off,
// rooms laid out inside from beds and baths, and each room opens its own photos.
// Loaded only when someone opens it (three.js is big).
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { t } from './i18n.js'

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const area = p => Math.abs(p.reduce((s, [x1, y1], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x1 * y2 - x2 * y1 }, 0)) / 2
const inside = (p, [x, y]) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c } return c }

// Footprint clipped by an axis-aligned rectangle (Sutherland-Hodgman: works for any outline against a convex box).
function clip(poly, x0, y0, x1, y1) {
  const edges = [[p => p[0] >= x0, (a, b) => [x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0])]],
    [p => p[0] <= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
    [p => p[1] >= y0, (a, b) => [a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0]],
    [p => p[1] <= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]]]
  let out = poly
  for (const [inn, cut] of edges) {
    const src = out; out = []
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length]
      if (inn(b)) { if (!inn(a)) out.push(cut(a, b)); out.push(b) } else if (inn(a)) out.push(cut(a, b))
    }
    if (!out.length) return []
  }
  return out
}

// 2D plan (x east, y north, meters) turned so the street is at the front (+y here, the viewer's side).
function orient(data) {
  let fp = data.footprint.map(([x, y]) => [x, y]), a
  if (data.street?.angle != null) a = Math.PI / 2 - data.street.angle
  else { // no street known: put the longest wall at the front
    let best = 0, ang = 0
    for (let i = 0; i < fp.length; i++) { const [x1, y1] = fp[i], [x2, y2] = fp[(i + 1) % fp.length], L = Math.hypot(x2 - x1, y2 - y1); if (L > best) { best = L; ang = Math.atan2(y2 - y1, x2 - x1) } }
    a = -ang
  }
  // Snap to the house's own walls, so the rooms line up with them.
  let wall = 0, wl = 0
  for (let i = 0; i < fp.length; i++) { const [x1, y1] = fp[i], [x2, y2] = fp[(i + 1) % fp.length], L = Math.hypot(x2 - x1, y2 - y1); if (L > wl) { wl = L; wall = Math.atan2(y2 - y1, x2 - x1) } }
  const snap = Math.round((a + wall) / (Math.PI / 2)) * (Math.PI / 2) - wall
  const rot = (pts, r) => pts.map(([x, y]) => [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)])
  return { fp: rot(fp, snap), extras: (data.extras || []).map(e => rot(e, snap)), rot: snap }
}

// Rooms inside the outline from beds, baths and the garage (if the outline is clearly bigger than the living area).
function rooms(fp, d) {
  const xs = fp.map(p => p[0]), ys = fp.map(p => p[1])
  const X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys)
  const W = X1 - X0, D = Y1 - Y0, list = []
  const add = (type, name, x0, y0, x1, y1) => { const poly = clip(fp, x0, y0, x1, y1); if (poly.length > 2 && area(poly) > 3) list.push({ type, name, poly }) }
  if (d.commercial) {
    add('office', t('m3.office'), X0, Y1 - Math.min(5, D * 0.25), X0 + Math.min(7, W * 0.35), Y1)
    add('warehouse', t('m3.warehouse'), X0, Y0, X1, Y1 - Math.min(5, D * 0.25)); add('warehouse', t('m3.warehouse'), X0 + Math.min(7, W * 0.35), Y1 - Math.min(5, D * 0.25), X1, Y1)
    return list
  }
  const living = (d.sqft || area(fp) * 10.76 * 0.85) * 0.0929
  let xa = X0, xb = X1
  if (area(fp) > living * 1.12 && W > 11) { // a garage fits on one side of the front
    const gw = Math.min(6.6, W * 0.33), gd = Math.min(7, D * 0.55)
    add('garage', t('m3.garage'), X1 - gw, Y1 - gd, X1, Y1)
    var gx = X1 - gw, gyd = gd
  }
  const front = D * 0.46, hall = Math.min(1.2, D * 0.08)
  const fx1 = gx != null ? gx : xb
  const beds = Math.max(1, Math.min(6, d.beds || 3)), baths = Math.max(1, Math.min(4, Math.round(d.baths || 2)))
  // With many bedrooms and no garage, one bedroom goes at the front next to the living area.
  const frontBed = gx == null && beds >= 4
  const liveW = (fx1 - xa) * (frontBed ? 0.7 : 1)
  add('living', t('m3.living'), xa, Y1 - front, xa + liveW * 0.55, Y1)
  add('kitchen', t('m3.kitchen'), xa + liveW * 0.55, Y1 - front, xa + liveW, Y1)
  if (frontBed) add('bedroom', t('m3.bedroom') + ' ' + beds, xa + liveW, Y1 - front, fx1, Y1)
  add('hallway', t('m3.hall'), xa, Y1 - front - hall, xb, Y1 - front)
  const nb = frontBed ? beds - 1 : beds
  const units = [{ type: 'bedroom', w: 1.35, name: t('m3.primary') }, ...Array.from({ length: nb - 1 }, (_, i) => ({ type: 'bedroom', w: 1, name: t('m3.bedroom') + ' ' + (i + 2) }))]
  const bt = Array.from({ length: baths }, (_, i) => ({ type: 'bathroom', w: 0.5, name: t('m3.bath') + (baths > 1 ? ' ' + (i + 1) : '') }))
  const order = []; units.forEach((u, i) => { order.push(u); if (bt.length && i % 2 === 0) order.push(bt.shift()) }); order.push(...bt)
  const by1 = Y1 - front - hall, tot = order.reduce((q, u) => q + u.w, 0)
  let x = X0
  for (const u of order) { const w = W * u.w / tot; add(u.type, u.name, x, Y0, x + w, by1); x += w }
  return list
}

const COL = { living: 0xe9dcc3, kitchen: 0xf1e6cf, dining: 0xf1e6cf, hallway: 0xddd6c8, bedroom: 0xd9e3dc, bathroom: 0xd6e4ec, garage: 0xcfcfcf, office: 0xe4dccb, warehouse: 0xd5d0c6 }
const PHOTO_OF = { living: ['living', 'dining'], kitchen: ['kitchen', 'dining'], hallway: ['hallway'], bedroom: ['bedroom'], bathroom: ['bathroom'], garage: ['garage'], backyard: ['backyard'], front: ['exterior', 'aerial'], office: ['other', 'living', 'exterior'], warehouse: ['other', 'exterior', 'aerial'] }

export async function open3DModel(l, host = document.body) {
  const ov = document.createElement('div'); ov.className = 'tour-ov m3-ov'
  ov.innerHTML = `<button type="button" class="tour-x" aria-label="Close">×</button>
    <div class="m3-stage"></div>
    <div class="m3-top"><b>${esc(String(l.street || '').split(',')[0])}</b><span class="m3-note">${esc(t('m3.loading'))}</span></div>
    <div class="m3-bar"><button type="button" class="btn btn-gold" data-in>${esc(t('m3.inside'))}</button><button type="button" class="btn" data-photos>${esc(t('m3.photos'))}</button></div>
    <div class="m3-pv" hidden><button type="button" class="m3-pv-x" aria-label="Close">×</button><button type="button" class="m3-pv-a" data-d="-1" aria-label="Previous">‹</button><img alt=""><button type="button" class="m3-pv-a" data-d="1" aria-label="Next">›</button><p></p></div>`
  host.append(ov)
  const stage = ov.querySelector('.m3-stage'), note = ov.querySelector('.m3-note')
  let alive = true, raf = 0, renderer = null
  const pv = ov.querySelector('.m3-pv')
  const close = () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', size); removeEventListener('keydown', key); renderer?.dispose(); ov.remove() }
  ov.querySelector('.tour-x').onclick = close
  const key = e => { if (e.key === 'Escape') { if (!pv.hidden) pv.hidden = true; else close() } }
  addEventListener('keydown', key)

  let data
  try { const r = await fetch('/api/model?id=' + encodeURIComponent(l.id)); data = await r.json(); if (!r.ok || !data.footprint) throw new Error(data.error || 'x') } catch { note.textContent = t('m3.err'); return }
  if (!alive) return
  const photos = data.photos?.length ? data.photos : (l.photos || []), labels = data.labels || []

  // Photo viewer for a room
  const pimg = pv.querySelector('img'), pcap = pv.querySelector('p')
  let set = [], k = 0
  const showP = () => { pimg.src = photos[set[k]]; pcap.textContent = `${k + 1} / ${set.length}` }
  function openPhotos(types, fallback) {
    set = photos.map((_, i) => i).filter(i => types.includes(labels[i]))
    if (!set.length) set = fallback ? photos.map((_, i) => i) : []
    if (!set.length) return
    k = 0; showP(); pv.hidden = false
  }
  pv.querySelector('.m3-pv-x').onclick = () => { pv.hidden = true }
  pv.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { k = (k + +b.dataset.d + set.length) % set.length; showP() })
  ov.querySelector('[data-photos]').onclick = () => openPhotos([], true)
  if (!photos.length) ov.querySelector('[data-photos]').hidden = true

  // Plan
  const { fp, extras } = orient(data)
  const xs = fp.map(p => p[0]), ys = fp.map(p => p[1])
  const X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys)
  const W = X1 - X0, D = Y1 - Y0
  const lotM2 = data.lotSqft ? data.lotSqft * 0.0929 : area(fp) * 3.4
  const lotW = Math.max(W + 6, Math.min(W + 22, Math.sqrt(lotM2 * 0.75))), lotD = Math.max(D + 11, lotM2 / lotW)
  const front = Math.min(7, Math.max(4.5, (lotD - D) * 0.42))
  const LX0 = (X0 + X1) / 2 - lotW / 2, LX1 = LX0 + lotW, LY1 = Y1 + front, LY0 = LY1 - lotD
  const rs = rooms(fp, data)

  // Scene (three.js: x = plan x, z = -plan y)
  renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.shadowMap.enabled = true
  renderer.outputColorSpace = THREE.SRGBColorSpace
  stage.append(renderer.domElement)
  const labelsR = new CSS2DRenderer(); labelsR.domElement.className = 'm3-labels'; stage.append(labelsR.domElement)
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xdfe9f2); scene.fog = new THREE.Fog(0xdfe9f2, 70, 160)
  const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 500)
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8a98c, 1.6))
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2); sun.position.set(-20, 35, 18); sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40 }); sun.shadow.mapSize.set(2048, 2048); scene.add(sun)
  const P = (x, y, h = 0) => new THREE.Vector3(x, h, -y)
  const flat = (poly, color, h, mat = {}) => {
    const s = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)))
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshStandardMaterial({ color, roughness: 0.95, ...mat }))
    m.rotation.x = -Math.PI / 2; m.position.y = h; m.receiveShadow = true; scene.add(m); return m
  }
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  flat(rect(-120, -120, 120, 120), 0xd8c7a4, -0.02)                       // desert ground
  flat(rect(LX0, LY0, LX1, LY1), 0xc9b48c, 0)                             // the lot
  flat(rect(LX0 - 2, LY1 + 1.6, LX1 + 2, LY1 + 9), 0x5b5b5b, 0.005)      // street
  flat(rect(LX0 - 2, LY1, LX1 + 2, LY1 + 1.6), 0xbdbab3, 0.01)            // sidewalk
  flat(rect(X1 - Math.min(6, W * 0.32), Y1, X1, LY1), 0xb9b5ad, 0.012)    // driveway
  // lot line
  const line = pts => { const g = new THREE.BufferGeometry().setFromPoints(pts.map(([x, y]) => P(x, y, 0.06))); scene.add(new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }))) }
  line(rect(LX0, LY0, LX1, LY1))

  // floors and rooms
  flat(fp, 0xece4d4, 0.05)
  const roomGroup = new THREE.Group(); scene.add(roomGroup)
  for (const r of rs) {
    const s = new THREE.Shape(r.poly.map(([x, y]) => new THREE.Vector2(x, y)))
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshStandardMaterial({ color: COL[r.type] || 0xe8e0d0, roughness: 0.9 }))
    m.rotation.x = -Math.PI / 2; m.position.y = 0.07; m.receiveShadow = true; roomGroup.add(m)
    const g = new THREE.BufferGeometry().setFromPoints(r.poly.map(([x, y]) => P(x, y, 0.09)))
    roomGroup.add(new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0x8a7f6a })))
  }
  // walls along the outline
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf3ede2, roughness: 0.85 })
  const walls = new THREE.Group(); scene.add(walls)
  const wallsOf = (poly, h, mat) => { for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], L = Math.hypot(x2 - x1, y2 - y1); if (L < 0.2) continue
    const m = new THREE.Mesh(new THREE.BoxGeometry(L + 0.2, h, 0.22), mat); m.position.copy(P((x1 + x2) / 2, (y1 + y2) / 2, h / 2)); m.rotation.y = Math.atan2(y2 - y1, x2 - x1)
    m.castShadow = true; m.receiveShadow = true; walls.add(m) } }
  const H = data.commercial ? 4.2 : 2.8
  wallsOf(fp, H, wallMat)
  // roof: a hipped look made by bevelling an inset outline
  const roof = new THREE.Group(); scene.add(roof)
  const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2, ins = data.commercial ? 0 : Math.min(W, D) * 0.28
  const sc = p => { const k = Math.max(0.05, 1 - ins / (Math.min(W, D) / 2)); return [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k] }
  const rshape = new THREE.Shape((data.commercial ? fp : fp.map(sc)).map(([x, y]) => new THREE.Vector2(x, y)))
  const rg = new THREE.ExtrudeGeometry(rshape, data.commercial ? { depth: 0.35, bevelEnabled: false } : { depth: 0.12, bevelEnabled: true, bevelThickness: Math.min(W, D) * 0.22, bevelSize: ins + 0.45, bevelSegments: 1 })
  const rm = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: data.commercial ? 0xb9b4aa : 0x4a4d52, roughness: 0.8, flatShading: true }))
  rm.rotation.x = -Math.PI / 2; rm.position.y = H + (data.commercial ? 0 : 0.05); rm.castShadow = true; roof.add(rm)
  // detached garage or shed
  for (const e of extras) { flat(e, 0xddd6c8, 0.05); wallsOf(e, 2.5, wallMat); const s = new THREE.Shape(e.map(([x, y]) => new THREE.Vector2(x, y))); const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x8e8a82 })); m.rotation.x = -Math.PI / 2; m.position.y = 2.5; m.castShadow = true; roof.add(m) }
  // a few trees for scale
  const tree = (x, y, s = 1) => { const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * s, 0.16 * s, 1.6 * s), new THREE.MeshStandardMaterial({ color: 0x6b4f2f })); tr.position.copy(P(x, y, 0.8 * s)); const c = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3 * s, 0), new THREE.MeshStandardMaterial({ color: 0x6f8f4e, flatShading: true })); c.position.copy(P(x, y, 2.2 * s)); c.castShadow = tr.castShadow = true; scene.add(tr, c) }
  tree(LX0 + 1.6, LY1 - 2, 1.1); tree(LX0 + 1.8, LY0 + 2.2, 1.3); tree(LX1 - 1.8, LY0 + 1.8, 0.9)

  // labels (click a room to see its photos)
  const tag = (text, x, y, h, types, cls = '') => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'm3-tag ' + cls; el.textContent = text
    const has = photos.some((_, i) => types.includes(labels[i]))
    if (has) { el.classList.add('has'); el.onclick = () => openPhotos(types) } else el.disabled = true
    const o = new CSS2DObject(el); o.position.copy(P(x, y, h)); scene.add(o); return o
  }
  const roomTags = rs.filter((r, i, a) => r.type !== 'hallway' || a.filter(z => z.type === 'hallway').indexOf(r) === 0).map(r => {
    const c = r.poly.reduce((s, p) => [s[0] + p[0] / r.poly.length, s[1] + p[1] / r.poly.length], [0, 0])
    return tag(r.name, c[0], c[1], 0.6, PHOTO_OF[r.type] || [r.type])
  })
  const outTags = [tag(t('m3.front'), (X0 + X1) / 2, (Y1 + LY1) / 2, 0.4, PHOTO_OF.front, 'out'), tag(t('m3.yard'), (X0 + X1) / 2, (Y0 + LY0) / 2, 0.4, PHOTO_OF.backyard, 'out')]

  // camera
  const ctl = new OrbitControls(cam, renderer.domElement)
  ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI * 0.47; ctl.minDistance = 8; ctl.maxDistance = 90
  const fitD = () => Math.max(lotW, lotD) * (stage.clientWidth < stage.clientHeight ? 2.1 : 1.25) + 6
  ctl.target.set(cx, 0, -(cy + (LY1 - Y1) * 0.15)); { const f = fitD(); cam.position.set(cx + f * 0.55, f * 0.62, -(cy + f * 0.75)) }
  ctl.maxDistance = Math.max(90, fitD() * 1.6)
  ctl.autoRotate = true; ctl.autoRotateSpeed = 0.6
  renderer.domElement.addEventListener('pointerdown', () => { ctl.autoRotate = false }, { once: true })
  let insideView = false
  const setView = on => {
    insideView = on; roof.visible = !on
    walls.children.forEach(w => { w.scale.y = on ? 0.45 : 1; w.position.y = (on ? 0.45 : 1) * H / 2 })
    roomTags.forEach(o => { o.visible = on }); ov.querySelector('[data-in]').textContent = on ? t('m3.outside') : t('m3.inside')
  }
  ov.querySelector('[data-in]').onclick = () => { setView(!insideView); if (insideView) { const f = Math.max(W, D) * (stage.clientWidth < stage.clientHeight ? 2.3 : 1.35); cam.position.set(cx + f * 0.12, f * 1.05, -(cy + f * 0.5)); ctl.target.set(cx, 0, -cy) } }
  setView(false)
  note.textContent = data.source === 'map' ? t('m3.note_map') : t('m3.note_est')

  function size() { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h); labelsR.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix() }
  addEventListener('resize', size); size()
  const loop = () => { if (!alive) return; ctl.update(); renderer.render(scene, cam); labelsR.render(scene, cam); raf = requestAnimationFrame(loop) }
  loop()
}
