// Leaflet map: satellite by default (Esri imagery + labels), with a switch to the light street map. Loaded on demand.
import { scoreInk, esc, money, date } from './ui.js'

let L = null
async function lib() {
  if (L) return L
  const [mod] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
  L = mod.default || mod
  return L
}

export async function mountMap(el, parcels, { onOpen, zoom = 11, colorOf = null, extra = null, satellite = null } = {}) {
  const L = await lib()
  if (el._map) { el._map.remove(); el._map = null }
  const map = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: true, wheelPxPerZoomLevel: 90 }).setView([31.80, -106.40], zoom)
  // Base layers: satellite (Esri imagery with road and place labels on top) or the light street map.
  const street = L.tileLayer(import.meta.env.VITE_MAP_TILES_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, className: import.meta.env.VITE_MAP_TILES_URL ? '' : 'light-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  })
  const esri = n => `https://server.arcgisonline.com/ArcGIS/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`
  const sat = L.layerGroup([
    L.tileLayer(esri('World_Imagery'), { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
    L.tileLayer(esri('Reference/World_Transportation'), { maxZoom: 19, maxNativeZoom: 18, opacity: .75 }),
    L.tileLayer(esri('Reference/World_Boundaries_and_Places'), { maxZoom: 19, maxNativeZoom: 18 }),
  ])
  const useSat = satellite ?? (() => { try { return localStorage.getItem('iam_map_base') !== 'street' } catch { return true } })()
  ;(useSat ? sat : street).addTo(map)
  const names = { sat: document.documentElement.lang === 'es' ? 'Satélite' : 'Satellite', street: document.documentElement.lang === 'es' ? 'Mapa' : 'Map' }
  L.control.layers({ [names.sat]: sat, [names.street]: street }, null, { position: 'topright' }).addTo(map)
  map.on('baselayerchange', e => { try { localStorage.setItem('iam_map_base', e.layer === street ? 'street' : 'sat') } catch { /* private mode */ } })
  const pts = []
  for (const p of parcels) {
    if (p.lat == null || p.lng == null) continue
    pts.push([p.lat, p.lng])
    const c = colorOf ? colorOf(p) : scoreInk(p._score)
    if (!c) continue
    const big = !!colorOf
    const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="pin${big ? ' pin-lg' : ''}" style="background:${c}"></div>`, iconSize: big ? [18, 18] : [14, 14], iconAnchor: big ? [9, 9] : [7, 7] }) }).addTo(map)
    if (p._html) { m.bindPopup(p._html); continue }
    m.bindPopup(`${extra ? extra(p) : ''}<b>${esc(p.address)}</b><br/>${esc(p.owners?.[0]?.name || '')}<br/>${p.foreclosure ? 'Sale ' + esc(date(p.foreclosure.saleDate)) + '<br/>' : ''}Equity ${esc(money(p._d.equity, true))} · Score ${p._score}<br/><a href="#" data-open="${esc(p.id)}">Open</a>`)
  }
  map.on('popupopen', e => {
    const a = e.popup.getElement()?.querySelector('[data-open]')
    if (a) a.addEventListener('click', ev => { ev.preventDefault(); onOpen?.(a.dataset.open) })
  })
  if (pts.length > 1) map.fitBounds(pts, { padding: [24, 24], maxZoom: 13 })
  el._map = map
  setTimeout(() => map.invalidateSize(), 60)
  return map
}
