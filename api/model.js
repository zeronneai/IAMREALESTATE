// GET /api/model?id=<inventory id>  Data for a home's 3D model on the website. No sign in, public listings only.
// The outside is real: the building outline comes from OpenStreetMap around the home's map point, and the lot size
// from the appraisal district. The inside is a suggested layout from beds, baths and square feet.
// Photos are labeled by room once (AI) and saved on the listing, so a room in the model opens its own photos.
import { sb } from './_lib/outreach.js'

export const config = { maxDuration: 30 }
const ROOMS = ['exterior', 'living', 'kitchen', 'dining', 'bedroom', 'bathroom', 'hallway', 'backyard', 'garage', 'aerial', 'other']

const R = 6378137
function toLocal(lat0, lng0, lat, lng) {
  const x = (lng - lng0) * Math.PI / 180 * R * Math.cos(lat0 * Math.PI / 180)
  const y = (lat - lat0) * Math.PI / 180 * R
  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100]
}
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1 } return Math.abs(a) / 2 }
function inside(p, [x, y]) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c } return c }
const cen = p => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]

async function geocode(address, zip) {
  const q = encodeURIComponent(`${address}${/TX/i.test(address) ? '' : ', El Paso, TX'} ${zip || ''}`.trim())
  const r = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${q}&benchmark=Public_AR_Current&format=json`, { signal: AbortSignal.timeout(8000) }).catch(() => null)
  const m = r?.ok ? (await r.json().catch(() => null))?.result?.addressMatches?.[0] : null
  return m ? { lat: m.coordinates.y, lng: m.coordinates.x } : null
}

// Buildings and nearby streets around the point, from OpenStreetMap.
// Building outlines for the whole US (FEMA USA Structures, made from aerial imagery; buildings over 450 sq ft).
async function structures(lat, lng) {
  const u = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/ArcGIS/rest/services/USA_Structures_View/FeatureServer/0/query?' + new URLSearchParams({
    geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    distance: '45', units: 'esriSRUnit_Meter', outFields: '*', returnGeometry: 'true', outSR: '4326', f: 'json', resultRecordCount: '30',
  })
  const r = await fetch(u, { signal: AbortSignal.timeout(10000) }).catch(() => null)
  const j = r?.ok ? await r.json().catch(() => null) : null
  if (!Array.isArray(j?.features)) { osmErr.push('fema:' + (r?.status || 'x') + (j?.error ? ':' + j.error.message : '')); return null }
  return j.features.filter(f => f.geometry?.rings?.[0]?.length > 3).map(f => ({ ring: f.geometry.rings[0], attr: f.attributes || {} }))
}
const osmErr = []
async function osm(lat, lng) {
  const q = `[out:json][timeout:20];(way["building"](around:70,${lat},${lng});way["highway"~"residential|tertiary|secondary|primary|unclassified|living_street"](around:90,${lat},${lng}););out geom;`
  const hosts = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
  const tries = hosts.map(async host => {
    const r = await fetch(`${host}?data=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'listing-3d-models/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(14000) }).catch(e => { osmErr.push(host.split('/')[2] + ':' + e.name); return null })
    if (!r) throw 0
    if (!r.ok) { osmErr.push(host.split('/')[2] + ':' + r.status); throw 0 }
    const j = await r.json().catch(() => null); if (!j?.elements) { osmErr.push(host.split('/')[2] + ':json'); throw 0 }
    return j.elements
  })
  return Promise.any(tries).catch(() => null)
}

async function labelPhotos(urls) {
  if (!process.env.ANTHROPIC_API_KEY || !urls.length) return null
  const content = [...urls.slice(0, 20).map(u => ({ type: 'image', source: { type: 'url', url: u } })),
    { type: 'text', text: `These are ${Math.min(urls.length, 20)} photos of one property, in order. For each photo give the room it shows, one of: ${ROOMS.join(', ')}. Use "aerial" for drone or top-down shots and "exterior" for the front of the house. Return ONLY a JSON array of strings, one per photo, in order.` }]
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(25000),
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.ANTHROPIC_VISION_MODEL || 'claude-haiku-5-5', max_tokens: 400, messages: [{ role: 'user', content }] }),
  }).catch(() => null)
  const j = r?.ok ? await r.json().catch(() => null) : null
  const txt = (j?.content || []).map(b => b.text || '').join('')
  try { const a = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1)); return Array.isArray(a) ? a.map(x => (ROOMS.includes(x) ? x : 'other')) : null } catch { return null }
}

export default async function handler(req, res) {
  const db = sb(); if (!db.ok) return res.status(503).json({ error: 'not_configured' })
  const id = String(req.query?.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'bad_id' })
  const row = (await (await db.rest(`inventory?id=eq.${id}&select=id,address,zip,published,listing,parcels(lat,lng,epcad_property_id,legal_description)`)).json().catch(() => []))?.[0]
  if (!row || (!row.published && row.listing?.showcase !== true)) return res.status(404).json({ error: 'not_found' })
  const l = row.listing || {}
  const p = row.parcels || {}
  const photos = (l.photos || []).filter(u => /^https:\/\//.test(u)).slice(0, 20)

  // Saved result from a previous visit (the outline and the photo labels do not change).
  const saved = l.model3d
  if (saved && saved.v === 3 && !req.query?.debug && saved.photosKey === photos.join('|').length) {
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800')
    return res.status(200).json({ ...saved, beds: +l.beds || 0, baths: +l.baths || 0, sqft: +l.sqft || saved.sqft || 0, photos, type: l.type || 'sale', commercial: /commercial/i.test(String(l.desc_en || '') + ' ' + String(l.terms_note || '')) })
  }

  let lat = +p.lat, lng = +p.lng
  if (!lat || !lng) { const g = await geocode(String(row.address || ''), row.zip); if (g) ({ lat, lng } = g) }
  let lotSqft = null, livingSqft = +l.sqft || null
  if (p.epcad_property_id) {
    const e = (await (await db.rest(`epcad_parcels?prop_id=eq.${encodeURIComponent(p.epcad_property_id)}&select=living_sqft,land_sqft&limit=1`)).json().catch(() => []))?.[0]
    if (e) { lotSqft = +e.land_sqft || null; livingSqft = livingSqft || +e.living_sqft || null }
  }
  if (!lotSqft) { const m = String(p.legal_description || '').match(/\(([\d,]+)\s*SQ\s*FT\)/i); if (m) lotSqft = +m[1].replace(/,/g, '') }

  let footprint = null, source = 'estimate', street = null
  const dbg = { lat, lng, parcel: !!p.lat }
  if (lat && lng) {
    const [fema, els] = await Promise.all([structures(lat, lng), osm(lat, lng)])
    if (req.query?.debug) { dbg.fema = fema ? fema.length : 'failed'; dbg.attr = fema?.[0]?.attr ? Object.keys(fema[0].attr).slice(0, 20) : null }
    if (req.query?.debug) { dbg.osm = els ? els.length : 'failed'; dbg.err = osmErr.slice(0, 6); dbg.bld = els ? els.filter(e => e.tags?.building).length : 0 }
    if (els || fema) {
      const raw = [...(fema || []).map(f => f.ring.map(([x, y]) => ({ lat: y, lon: x }))), ...(els || []).filter(e => e.tags?.building && e.geometry?.length > 3).map(e => e.geometry)]
      const bld = raw.map(g0 => {
        const poly = g0.map(g => toLocal(lat, lng, g.lat, g.lon)); if (poly.length > 1 && poly[0][0] === poly.at(-1)[0] && poly[0][1] === poly.at(-1)[1]) poly.pop()
        const c = cen(poly); return { poly, a: area(poly), d: Math.hypot(c[0], c[1]), hit: inside(poly, [0, 0]) }
      }).filter(b => b.a > 40 && b.a < 4000)
      // The building under the map point, else the biggest one close to it (garages and sheds are smaller).
      const pick = bld.find(b => b.hit) || bld.filter(b => b.d < 30).sort((a, b) => b.a - a.a)[0]
      if (pick) {
        const c = cen(pick.poly)
        footprint = pick.poly.map(([x, y]) => [Math.round((x - c[0]) * 100) / 100, Math.round((y - c[1]) * 100) / 100]); source = 'map'
        // Other buildings on the same lot (detached garage, shed), placed around the house.
        var extras = bld.filter(b => b !== pick && b.d < 22 && b.a < pick.a * 0.5).slice(0, 3).map(b => b.poly.map(([x, y]) => [Math.round((x - c[0]) * 100) / 100, Math.round((y - c[1]) * 100) / 100]))
        // Nearest street segment, to know which side is the front.
        let best = null
        for (const e of (els || []).filter(e => e.tags?.highway && e.geometry)) for (let i = 1; i < e.geometry.length; i++) {
          const a = toLocal(lat, lng, e.geometry[i - 1].lat, e.geometry[i - 1].lon), b = toLocal(lat, lng, e.geometry[i].lat, e.geometry[i].lon)
          const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
          const q = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(q[0] - c[0], q[1] - c[1])
          if (!best || d < best.d) best = { d, dir: Math.atan2(q[1] - c[1], q[0] - c[0]), name: e.tags.name || null }
        }
        if (best) street = { angle: Math.round(best.dir * 1000) / 1000, dist: Math.round(best.d * 10) / 10, name: best.name }
      }
    }
  }
  if (!footprint) {
    // No outline on the map: a rectangle the size of the living area plus a garage.
    const m2 = Math.max(70, (livingSqft || 1400) * 0.0929 * 1.18), w = Math.sqrt(m2 * 1.6), d = m2 / w
    footprint = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(q => q.map(v => Math.round(v * 100) / 100))
  }

  let labels = photos.length ? (saved?.labels?.length === photos.length ? saved.labels : await labelPhotos(photos)) : null
  if (labels) labels = labels.slice(0, photos.length)
  const out = { v: 3, footprint, extras: typeof extras !== 'undefined' ? extras : [], source, street, lotSqft, sqft: livingSqft, labels, photosKey: photos.join('|').length }
  // Save it on the listing so the next visit is instant.
  if (source === 'map' || labels) await db.rest(`inventory?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ listing: { ...l, model3d: out } }) }).catch(() => {})
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400')
  res.status(200).json({ ...out, ...(req.query?.debug ? { dbg } : {}), beds: +l.beds || 0, baths: +l.baths || 0, photos, type: l.type || 'sale', commercial: /commercial/i.test(String(l.desc_en || '') + ' ' + String(l.terms_note || '')) })
}
