import { t, getLang } from '../i18n.js'
import * as S from '../store.js'
import { esc, money, date, modal, toast, icon, photoUrl, liveSearch } from '../ui.js'
import { CAT, invCat } from '../cats.js'

const STAT = ['acquisition', 'rehab', 'listed', 'rented', 'financed', 'owned', 'sold']
const statCls = { acquisition: 'blue', rehab: 'warn', listed: 'gold', rented: 'ok', financed: 'purple', owned: 'blue', sold: '' }
let filter = ''

export const invMath = v => {
  const months = v.acquiredOn ? Math.max(1, Math.round(((v.soldOn ? new Date(v.soldOn) : new Date()) - new Date(v.acquiredOn)) / (30.4 * 86400000))) : 1
  const holding = (v.holdingMonth || 0) * months
  const invested = (v.purchasePrice || 0) + (v.rehabActual || 0) + holding
  const exit = v.soldPrice || v.listPrice || v.arv || 0
  const sellCost = exit * 0.07
  const profit = exit - sellCost - invested
  // Without what they paid and a price to sell at, a profit would be made up.
  return { known: v.purchasePrice > 0 && exit > 0, months, holding, invested, exit, profit, roi: invested ? (profit / invested) * 100 : 0 }
}

export function inventoryView(el) {
  const all = S.inventory()
  // Sold homes are not theirs anymore: only under their own "Sold" filter, never in "All".
  const items = all.filter(v => filter ? v.status === filter : v.status !== 'sold')
  const active = all.filter(v => v.status !== 'sold')
  const tot = active.reduce((a, v) => { const m = invMath(v); a.inv += v.purchasePrice > 0 ? m.invested : 0; a.list += v.status !== 'rented' ? (v.listPrice || 0) : 0; if (m.known) { a.profit += m.profit; a.base += m.invested; a.n++ }; a.rent += S.homeFacts(v).rent; return a }, { inv: 0, list: 0, profit: 0, rent: 0, base: 0, n: 0 })
  const of = n => (getLang() === 'es' ? `${n} de ${active.length} casas con datos` : `${n} of ${active.length} homes with data`)

  el.innerHTML = `
  <div class="kpis fade-in" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="kpi"><div class="l">${esc(t('inv.invested'))}</div><div class="v">${money(tot.inv, true)}</div><div class="s">${esc(of(active.filter(v => v.purchasePrice > 0).length))}</div></div>
    <div class="kpi"><div class="l">${esc(t('inv.listtot'))}</div><div class="v">${money(tot.list, true)}</div></div>
    <div class="kpi hero"><div class="l">${esc(t('inv.profit'))}</div><div class="v">${tot.n ? money(tot.profit, true) : 'n/a'}</div><div class="s">${tot.n ? `${esc(t('inv.roi'))} ${tot.base ? Math.round((tot.profit / tot.base) * 100) : 0}% · ` : ''}${esc(of(tot.n))}</div></div>
    <div class="kpi"><div class="l">${esc(t('inv.rent'))}</div><div class="v">${money(tot.rent)}</div><div class="s">${all.filter(v => v.status === 'rented').length} ${esc(t('is.rented').toLowerCase())}</div></div>
  </div>
  <div class="pub-banner fade-in"><span class="pub-dot"></span><div><b>${esc(t('pub.live_count'))}: ${all.filter(v => v.published && v.status !== 'sold').length}</b><small>${esc(t('pub.banner'))}</small></div><a class="btn sm" href="/#homes" target="_blank" rel="noopener">${esc(t('pub.see_site'))}</a></div>
  <div class="toolbar">
    <div class="chips"><button class="chip ${!filter ? 'on' : ''}" data-s="">${esc(t('f.all'))} · ${all.filter(v => v.status !== 'sold').length}</button>${STAT.map(s => `<button class="chip ${filter === s ? 'on' : ''}" data-s="${s}">${esc(t('is.' + s))} · ${all.filter(v => v.status === s).length}</button>`).join('')}</div>
    <span class="sp"></span><button class="btn ghost" data-jfillall title="${esc(t('jf.tip'))}">✨ ${esc(t('jf.all'))}</button><button class="btn gold" data-add>${icon('plus')}${esc(t('inv.add'))}</button>
  </div>
  <label class="hm-search" style="margin:12px 0 14px">${icon('search')}<input type="search" data-invq placeholder="${esc(t('hm.search_homes'))}" aria-label="${esc(t('hm.search_homes'))}"></label>
  <div class="inv-grid">${items.map(v => {
    const m = invMath(v); const over = (v.rehabActual || 0) > (v.rehabBudget || 0)
    const lp = v.parcelId && S.parcel(v.parcelId)
    // Real photos first; if none, the Google Street View photo of the address (until they upload theirs).
    const cover = v.listing?.photos?.[0] || (lp && !lp.demo ? photoUrl(lp, 'street', 640, 300, true) : (!v.demo && v.address ? photoUrl({ address: v.address, zip: v.zip, city: 'El Paso', state: 'TX' }, 'street', 640, 300, true) : null))
    return `<article class="inv fade-in ${v.published ? 'is-pub' : ''}" data-find="${esc([v.address, v.zip, v.tenant, ...S.obligations().filter(o => o.invId === v.id && o.active !== false).map(o => `${o.party} ${o.unit}`)].join(' ').toLowerCase())}" data-id="${esc(v.id)}" style="--acc:${invCat(v) ? CAT[invCat(v)] : '#9a9a9a'}">
      ${cover ? `<img class="inv-cover" src="${esc(cover)}" alt="" onerror="this.remove()">` : ''}
      <button class="pub-toggle ${v.published ? 'on' : ''}" data-pub="${esc(v.id)}" ${v.status === 'sold' ? 'disabled' : ''} title="${esc(t(v.published ? 'pub.hint_on' : 'pub.hint_off'))}">
        <span class="pt-track"><span class="pt-knob"></span></span><span class="pt-label">${esc(t(v.published ? 'pub.public' : 'pub.internal'))}</span>
      </button>
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:start"><h4>${esc(v.address)}</h4><select class="inv-move pill ${statCls[v.status]}" data-move="${esc(v.id)}" title="${esc(t('inv.move'))}">${STAT.map(s => `<option value="${s}" ${v.status === s ? 'selected' : ''}>${esc(t('is.' + s))}</option>`).join('')}</select></div>
      <div class="row"><span>${esc(t('inv.acquired'))}</span><b>${esc(date(v.acquiredOn))} · ${m.months} mo</b></div>
      <div class="row"><span>${esc(t('inv.purchase'))}</span><b>${v.purchasePrice > 0 ? money(v.purchasePrice) : 'n/a'}</b></div>
      <div><div class="row"><span>${esc(t('inv.rehab'))} <button class="linkish" data-rehab="${esc(v.id)}">🔨 ${esc(t('rh.open'))}</button></span><b>${money(v.rehabActual)} / ${money(v.rehabBudget)}</b></div><div class="prog ${over ? 'over' : ''}" style="margin-top:6px"><i style="width:${Math.min(100, ((v.rehabActual || 0) / Math.max(1, v.rehabBudget || 1)) * 100)}%"></i></div></div>
      ${v.soldPrice || v.listPrice ? `<div class="row"><span>${esc(t(v.soldPrice ? 'inv.sold' : 'inv.list'))}</span><b>${money(v.soldPrice || v.listPrice)}</b></div>` : ''}
      ${(() => { const f = S.homeFacts(v); return `${f.rent ? `<div class="row"><span>${esc(t('inv.tenant'))}</span><b>${esc(f.tenant || 'n/a')} · ${money(f.rent)}/mo</b></div>` : ''}
      ${f.mortgagePay || f.balance ? `<div class="row"><span>${esc(t('hf.mortgage'))}${f.lender ? ' · ' + esc(f.lender) : ''}</span><b>${f.mortgagePay ? money(f.mortgagePay) + '/mo' : ''}${f.balance ? ' · ' + esc(t('hf.bal')) + ' ' + money(f.balance) : ''}</b></div>` : ''}
      ${f.rent || f.costs ? `<div class="row"><span>${esc(t('hf.cashflow'))}</span><b style="color:${f.cashflow >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(f.cashflow)}/mo</b></div>` : ''}` })()}
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px"><span>${esc(t('inv.profit'))} · ${esc(t('inv.roi'))}</span>${m.known ? `<b style="color:${m.profit >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(m.profit)} · ${Math.round(m.roi)}%</b>` : `<b class="muted">${esc(getLang() === 'es' ? 'Falta precio de compra' : 'Needs purchase price')}</b>`}</div>
      <a class="btn sm gold" href="#/home?id=${esc(v.id)}" data-hm>${(n => n > 1 ? `${n} ${esc(t('un.units'))} · ` : '')(S.homeUnits(v.id).length)}${esc(t('hm.open'))}</a>
    </article>`
  }).join('')}</div>`

  liveSearch(el.querySelector('[data-invq]'), el, '[data-find]')
  el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { filter = b.dataset.s; inventoryView(el) })
  // Fill every home at once: only empty fields, nothing the team typed is changed.
  el.querySelector('[data-jfillall]').onclick = async b => {
    const btn = b.currentTarget; btn.disabled = true
    let homes = 0, fields = 0
    for (const v of S.inventory()) {
      if (!v.id) continue
      const got = jarvisFill(v), patch = {}
      for (const [k, val] of Object.entries(got)) { if (val == null || val === '') continue; const cur = v[k]; if (cur && cur !== 0 && cur !== '0') continue; patch[k] = val }
      if (!Object.keys(patch).length) continue
      try { await S.saveInventory({ ...v, ...patch }); homes++; fields += Object.keys(patch).length } catch { /* next home */ }
    }
    btn.disabled = false
    toast(homes ? t('jf.all_done').replace('{h}', homes).replace('{n}', fields) : t('jf.none'))
  }
  el.querySelector('[data-add]').onclick = () => editInventory({ status: 'acquisition', acquiredOn: new Date().toISOString().slice(0, 10), docs: [], statements: [] }, () => inventoryView(el))
  el.querySelectorAll('[data-move]').forEach(sel => { sel.onclick = e => e.stopPropagation(); sel.onchange = async () => { const v = S.inventory().find(x => x.id === sel.dataset.move); try { await S.saveInventory({ ...v, status: sel.value }); toast(t('toast.saved')) } catch (err) { toast(err.message) } inventoryView(el) } })
  el.querySelectorAll('[data-rehab]').forEach(b => b.onclick = e => { e.stopPropagation(); rehabModal(S.inventory().find(x => x.id === b.dataset.rehab), () => inventoryView(el)) })
  el.querySelectorAll('.inv').forEach(c => c.onclick = e => { if (!e.target.closest('[data-pub],[data-move],[data-rehab],[data-hm]')) location.hash = '#/home?id=' + c.dataset.id })
  el.querySelectorAll('[data-pub]').forEach(b => b.onclick = async e => {
    e.stopPropagation()
    const v = S.inventory().find(x => x.id === b.dataset.pub)
    if (v.published) { try { await S.setPublished(v.id, false); toast(t('pub.now_internal')) } catch (err) { toast(err.message) } return }
    publishEditor(v)
  })
}

// Jarvis fills the empty boxes with what the portal already knows about this home (the team checks and saves):
// purchase date and price from the deed, rent and tenant from Cartera, holding cost from its monthly bills,
// rehab actual from the rehab items, list price from the website listing.
function jarvisFill(v) {
  const out = {}
  const key = a => String(a || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ')
  const p = (v.parcelId && S.parcel(v.parcelId)) || S.parcels().find(x => key(x.address) && key(x.address) === key(v.address)) || null
  if (p?.lastDeedDate && (!v.acquiredOn || Math.abs(new Date(p.lastDeedDate) - new Date(v.acquiredOn)) < 120 * 86400e3)) {
    out.acquiredOn = p.lastDeedDate
    if (p.lastSalePrice) out.purchasePrice = Math.round(p.lastSalePrice)
  }
  const obs = S.obligations().filter(o => o.invId === v.id && o.active !== false)
  const rent = obs.find(o => o.kind === 'rent') || obs.find(o => S.dirOf(o.kind) === 'in')
  if (rent) { out.rent = Math.round(rent.amount); if (rent.party) out.tenant = rent.party }
  const perMonth = o => o.freq === 'monthly' ? o.amount : o.freq === 'quarterly' ? o.amount / 3 : o.freq === 'yearly' ? o.amount / 12 : 0
  const hold = obs.filter(o => S.dirOf(o.kind) === 'out').reduce((a, o) => a + perMonth({ ...o, amount: +o.amount || 0 }), 0)
  if (hold > 0) out.holdingMonth = Math.round(hold)
  const spent = (v.rehabItems || []).reduce((a, i) => a + (+i.actual || 0), 0)
  if (spent > 0) out.rehabActual = Math.round(spent)
  if (v.listing?.price) out.listPrice = Math.round(+v.listing.price)
  if (v.status === 'rented' && !out.tenant && rent?.party) out.tenant = rent.party
  return out
}

export function editInventory(v, done = () => {}) {
  const fld = (k, label, type = 'number', extra = '') => `<div class="f"><label>${esc(label)}</label><input name="${k}" type="${type}" value="${esc(v[k] ?? '')}" ${extra}/></div>`
  modal(`<h3>${esc(v.address || t('inv.add'))}</h3>
  <form class="form-grid" data-f>
    <div class="f full"><label>${esc(t('c.address'))}</label><input name="address" value="${esc(v.address || '')}" required /></div>
    ${fld('zip', 'ZIP', 'text')}
    <div class="f"><label>${esc(t('inv.status'))}</label><select name="status">${STAT.map(s => `<option value="${s}" ${v.status === s ? 'selected' : ''}>${esc(t('is.' + s))}</option>`).join('')}</select></div>
    ${fld('acquiredOn', t('inv.acquired'), 'date')}${fld('purchasePrice', t('inv.purchase'), 'number', 'step="1000"')}
    ${fld('rehabBudget', 'Rehab budget', 'number', 'step="500"')}${fld('rehabActual', 'Rehab actual', 'number', 'step="500"')}
    ${fld('listPrice', 'List price', 'number', 'step="1000"')}
    ${fld('soldPrice', 'Sold price', 'number', 'step="1000"')}${fld('soldOn', 'Sold on', 'date')}
    ${fld('tenant', t('inv.tenant'), 'text')}${fld('rent', t('inv.rent'), 'number', 'step="25"')}
    ${fld('holdingMonth', 'Holding cost / month', 'number', 'step="25"')}
    <div class="f full"><label>${esc(t('d.notes'))}</label><input name="notes" value="${esc(v.notes || '')}" /></div>
    <div class="full" style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap">${v.id ? `<span style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-weblist>${icon('upload')}${esc(t('pub.edit_listing'))}</button>${v.status !== 'sold' ? `<button type="button" class="btn ghost" data-notours title="${esc(t('rm.notours_tip'))}">${esc(t('rm.notours'))}</button>` : ''}<button type="button" class="btn ghost" data-delinv title="${esc(t('rm.delete_tip'))}">🗑</button></span>` : '<span></span>'}<span style="display:flex;gap:8px">${v.id ? `<button type="button" class="btn ghost" data-jfill title="${esc(t('jf.tip'))}">✨ ${esc(t('jf.btn'))}</button>` : ''}<button type="button" class="btn ghost" data-close>${esc(t('d.close'))}</button><button class="btn gold">${esc(t('s.save'))}</button></span></div>
  </form>`, (box, close) => {
    box.querySelector('[data-jfill]')?.addEventListener('click', () => {
      const f = box.querySelector('[data-f]'), got = jarvisFill(v)
      let n = 0
      for (const [k, val] of Object.entries(got)) {
        const inp = f.elements[k]; if (!inp || val == null || val === '') continue
        const cur = String(inp.value || '').trim()
        if (cur && cur !== '0') continue // never overwrite what the team typed
        inp.value = val; inp.classList.add('jf-new'); n++
      }
      toast(n ? t('jf.done').replace('{n}', n) : t('jf.none'))
    })
    // No longer ours: moves to Sold (hidden from All) and stops its rents and bills in Cartera; history stays.
    box.querySelector('[data-notours]')?.addEventListener('click', async e => {
      const b = e.currentTarget
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = t('rm.sure'); return }
      try {
        const cur = S.inventory().find(x => x.id === v.id)
        await S.saveInventory({ ...cur, status: 'sold', soldOn: cur.soldOn || new Date().toISOString().slice(0, 10) })
        for (const o of S.obligations().filter(o => o.invId === v.id && o.active !== false)) await S.saveObligation({ ...o, active: false })
        toast(t('rm.done')); close(); done()
      } catch (err) { toast(err.message) }
    })
    box.querySelector('[data-delinv]')?.addEventListener('click', async e => {
      const b = e.currentTarget
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = t('rm.del_sure'); return }
      try { await S.deleteInventory(v.id); toast(t('rm.deleted')); close(); done() } catch (err) { toast(err.message) }
    })
    box.querySelector('[data-weblist]')?.addEventListener('click', () => { close(); publishEditor(S.inventory().find(x => x.id === v.id), { publishAfter: false }) })
    box.querySelector('[data-f]').onsubmit = async e => {
      e.preventDefault()
      const fd = Object.fromEntries(new FormData(e.target))
      for (const k of ['purchasePrice', 'rehabBudget', 'rehabActual', 'arv', 'listPrice', 'soldPrice', 'rent', 'holdingMonth']) { if (!(k in fd)) continue; fd[k] = fd[k] === '' ? null : +fd[k] }
      await S.saveInventory({ ...v, ...fd }); toast(t('toast.saved')); close(); done()
    }
  })
}

// ---------- publish to the website ----------
const AREAS = ['West Side', 'Eastside', 'Northeast', 'Central', 'Socorro', 'Horizon City', 'Upper Valley', 'Lower Valley', 'Santa Teresa', 'Canutillo']
export function publishEditor(v, { publishAfter = true } = {}) {
  const p = v.parcelId ? S.parcel(v.parcelId) : S.parcels().find(x => x.address && v.address && x.address.toUpperCase() === v.address.toUpperCase())
  const L = { type: v.status === 'rented' ? 'rent' : 'sale', price: v.status === 'rented' ? (v.rent || '') : (v.listPrice || ''), beds: p?.beds || '', baths: p?.baths || '', sqft: p?.sqft || '', year: p?.yearBuilt || '', area: '', desc_en: '', desc_es: '', photos: [], ...(v.listing || {}) }
  L.photos = [...(L.photos || [])]
  modal('<div></div>', (box, close) => {
    const paint = () => {
      box.innerHTML = `<h3>${esc(t('pub.title'))}</h3><p class="muted" style="margin:0">${esc(v.address)} · ${esc(t('pub.lead'))}</p>
      <form class="form-grid" data-pf>
        <div class="f"><label>${esc(t('pub.type'))}</label><select name="type">${['sale', 'rent', 'multi'].map(x => `<option value="${x}" ${L.type === x ? 'selected' : ''}>${esc(t('pub.t_' + x))}</option>`).join('')}</select></div>
        <div class="f"><label>${esc(L.type === 'rent' ? t('pub.rent') : t('pub.price'))} <span class="dim">(${esc(t('own.optional'))})</span></label><input name="price" type="number" step="100" value="${esc(L.price ?? '')}" placeholder="${esc(t('pub.no_price'))}"></div>
        <div class="f"><label>${esc(t('pub.area'))}</label><select name="area"><option value="">El Paso</option>${AREAS.map(a => `<option ${L.area === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>
        <div class="f"><label>${esc(t('pub.beds'))}</label><input name="beds" type="number" step="1" value="${esc(L.beds)}"></div>
        <div class="f"><label>${esc(t('pub.baths'))}</label><input name="baths" type="number" step="0.5" value="${esc(L.baths)}"></div>
        <div class="f"><label>${esc(t('pub.sqft'))}</label><input name="sqft" type="number" step="10" value="${esc(L.sqft)}"></div>
        <div class="f"><label>${esc(t('pub.year'))}</label><input name="year" type="number" step="1" value="${esc(L.year)}"></div>
        ${L.type !== 'rent' ? `<div class="full pub-terms"><label class="chk"><input type="checkbox" name="owner_finance" ${L.owner_finance ? 'checked' : ''}> ${esc(t('pub.of'))}</label>
          <div class="f"><label>${esc(t('pub.down'))}</label><input name="down" type="number" step="100" value="${esc(L.down ?? '')}"></div>
          <div class="f"><label>${esc(t('pub.monthly'))}</label><input name="monthly" type="number" step="10" value="${esc(L.monthly ?? '')}"></div>
          <div class="f"><label>${esc(t('pub.rate'))}</label><input name="rate" type="number" step="0.01" value="${esc(L.rate ?? '')}"></div>
          <div class="f"><label>${esc(t('pub.term'))}</label><input name="term_years" type="number" step="1" value="${esc(L.term_years ?? '')}"></div>
          <div class="f full"><label>${esc(t('pub.terms_note'))}</label><input name="terms_note" value="${esc(L.terms_note || '')}" placeholder="${esc(t('pub.terms_ph'))}"></div></div>` : ''}
        ${L.type === 'rent' ? `<div class="f"><label>${esc(t('pub.deposit'))}</label><input name="deposit" type="number" step="50" value="${esc(L.deposit ?? '')}"></div>` : ''}
        <div class="f ${L.type === 'rent' ? '' : 'full'}"><label>${esc(t('pub.tour'))} <span class="dim">(${esc(t('own.optional'))})</span></label><input name="tour_url" type="text" inputmode="url" value="${esc(L.tour_url || '')}" placeholder="https://my.matterport.com/show/?m=..."></div>
        <div class="f full"><label>${esc(t('pub.desc_en'))}</label><textarea name="desc_en" rows="2" placeholder="${esc(t('pub.desc_ph'))}">${esc(L.desc_en)}</textarea></div>
        <div class="f full"><label>${esc(t('pub.desc_es'))}</label><textarea name="desc_es" rows="2">${esc(L.desc_es)}</textarea></div>
        <div class="f full"><label>${esc(t('pub.photos'))} · ${L.photos.length}</label>
          <div class="pub-photos">${L.photos.map((u, i) => `<div class="pub-ph ${i === 0 ? 'cover' : ''}"><img src="${esc(u)}" alt=""><span>${i === 0 ? esc(t('pub.cover')) : ''}</span><button type="button" data-first="${i}" title="${esc(t('pub.make_cover'))}">★</button><button type="button" data-rm="${i}" title="${esc(t('team.remove'))}">×</button></div>`).join('')}
            <label class="pub-add">${icon('plus')}<span>${esc(t('pub.add_photos'))}</span><input type="file" accept="image/*" multiple hidden data-files></label>
            ${L.photos.length ? '' : `<button type="button" class="pub-add" data-cover title="${esc(t('pub.cover_tip'))}">🖼<span>${esc(t('pub.cover_make'))}</span></button>`}</div>
          <small class="muted">${esc(t('pub.photo_hint'))}</small></div>
        <div class="full pub-terms"><label class="chk"><input type="checkbox" name="showcase" ${L.showcase ? 'checked' : ''}> ⭐ ${esc(t('pub.showcase'))}</label>
          <div class="f"><label>${esc(t('pub.sc_stage'))}</label><select name="showcase_stage">${['owned', 'acquired', 'renovated', 'sold'].map(x => `<option value="${x}" ${(L.showcase_stage || (v.status === 'sold' ? 'sold' : 'owned')) === x ? 'selected' : ''}>${esc(t('pub.sc_' + x))}</option>`).join('')}</select></div>
          <div class="f full"><label>${esc(t('pub.sc_text'))}</label><input name="showcase_en" maxlength="300" value="${esc(L.showcase_en || '')}" placeholder="${esc(t('pub.sc_ph'))}"></div>
          <small class="muted full">${esc(t('pub.sc_hint'))}</small></div>
        <div class="full" style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;align-items:center"><small class="muted">${esc(t('pub.private_note'))}</small>
          <span style="display:flex;gap:8px"><button type="button" class="btn ghost" data-close>${esc(t('cancel'))}</button><button class="btn gold">${esc(publishAfter && !v.published ? t('pub.publish') : t('org.save'))}</button></span></div>
      </form>`
      const f = box.querySelector('[data-pf]')
      const sync = () => { const fd = Object.fromEntries(new FormData(f)); if (f.querySelector('[name=owner_finance]')) fd.owner_finance = !!fd.owner_finance; fd.showcase = !!fd.showcase; Object.assign(L, fd) }
      f.querySelector('[name=type]').onchange = () => { sync(); paint() }
      f.querySelector('[data-files]').onchange = async e => {
        sync(); const files = [...e.target.files].slice(0, 20 - L.photos.length)
        const add = f.querySelector('.pub-add span'); add.textContent = t('pub.uploading')
        for (const file of files) { try { L.photos.push(await S.uploadListingPhoto(v.id, file)) } catch (err) { toast(err.message); break } }
        paint()
      }
      f.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { sync(); L.photos.splice(+b.dataset.rm, 1); paint() })
      // No photos yet: a branded cover with the address, price and specs, so the home can go live today.
      f.querySelector('[data-cover]')?.addEventListener('click', async e => {
        sync(); e.currentTarget.disabled = true
        try { L.photos.push(await S.uploadListingPhoto(v.id, await coverFile(v, L))) } catch (err) { toast(err.message) }
        paint()
      })
      f.querySelectorAll('[data-first]').forEach(b => b.onclick = () => { sync(); const [x] = L.photos.splice(+b.dataset.first, 1); L.photos.unshift(x); paint() })
      f.onsubmit = async e => {
        e.preventDefault(); sync()
        const num = k => (L[k] === '' || L[k] == null ? null : +L[k])
        const listing = { ...(v.listing || {}), owner_finance: !!L.owner_finance, down: num('down'), monthly: num('monthly'), rate: num('rate'), term_years: num('term_years'), terms_note: String(L.terms_note || '').trim(), type: L.type, price: num('price'), beds: num('beds'), baths: num('baths'), sqft: num('sqft'), year: num('year'), area: L.area || '', desc_en: String(L.desc_en || '').trim(), desc_es: String(L.desc_es || '').trim(), photos: L.photos,
          deposit: num('deposit'), tour_url: /^https:\/\//i.test(String(L.tour_url || '').trim()) ? String(L.tour_url).trim() : '', showcase: !!L.showcase, showcase_stage: L.showcase_stage || '', showcase_en: String(L.showcase_en || '').trim() }
        if (publishAfter && !listing.photos.length) return toast(t('pub.need_photo'))
        if (listing.showcase && !listing.photos.length) return toast(t('pub.need_photo'))
        try {
          await S.saveListing(v.id, listing)
          if (publishAfter && !v.published) { await S.setPublished(v.id, true); toast(t('pub.now_public')) } else toast(t('org.saved'))
          close()
        } catch (err) { toast(err.message) }
      }
    }
    paint()
  }, { wide: true })
}

// ---------- Rehab: notes, itemized repairs and budget per home ----------
const RH_STATUS = ['todo', 'doing', 'done']
export async function rehabModal(v, done = () => {}) {
  let list = []
  try { list = await S.rehabItems(v.id) } catch (err) { return toast(err.message) }
  const draw = (box) => {
    const est = list.reduce((a, r) => a + (+r.estimate || 0), 0), spent = list.reduce((a, r) => a + (+r.actual || 0), 0)
    const budget = +v.rehabBudget || 0, pct = budget ? spent / budget : 0, doneN = list.filter(r => r.status === 'done').length
    box.querySelector('[data-rhsum]').innerHTML = `
      <div class="pf-kpi"><small>${esc(t('rh.budget'))}</small><b>${money(budget)}</b><span class="muted">${esc(t('rh.estimated'))} ${money(est)}</span></div>
      <div class="pf-kpi"><small>${esc(t('rh.spent'))}</small><b class="${pct > 1 ? 'neg' : ''}">${money(spent)}</b><span class="muted">${budget ? Math.round(pct * 100) + '%' : ''} ${pct > 1 ? esc(t('rh.over')) : pct >= .9 ? esc(t('rh.near')) : ''}</span><div class="pf-bar ${pct > 1 ? 'over' : ''}"><i style="width:${Math.min(100, pct * 100)}%"></i></div></div>
      <div class="pf-kpi"><small>${esc(t('rh.progress'))}</small><b>${doneN} / ${list.length}</b><span class="muted">${esc(t('rh.items_done'))}</span><div class="pf-bar"><i style="width:${list.length ? doneN / list.length * 100 : 0}%"></i></div></div>`
    box.querySelector('[data-rhlist]').innerHTML = list.map(r => `<tr data-rid="${esc(r.id)}">
      <td><b>${esc(r.item)}</b>${r.area ? `<br><small class="dim">${esc(r.area)}</small>` : ''}${r.notes ? `<br><small class="muted">${esc(r.notes)}</small>` : ''}</td>
      <td>${esc(r.vendor || '')}</td><td class="num">${r.estimate != null ? money(r.estimate) : ''}</td>
      <td class="num"><input class="rh-in" data-act type="number" step="1" value="${r.actual ?? ''}" placeholder="0"></td>
      <td><select class="rh-in" data-st>${RH_STATUS.map(x => `<option value="${x}" ${r.status === x ? 'selected' : ''}>${esc(t('rh.s_' + x))}</option>`).join('')}</select></td>
      <td><button class="btn sm ghost" data-del title="${esc(t('org.delete'))}">✕</button></td></tr>`).join('') || `<tr><td colspan="6" class="muted">${esc(t('rh.empty'))}</td></tr>`
    box.querySelectorAll('[data-rid]').forEach(tr => {
      const r = list.find(x => x.id === tr.dataset.rid)
      const save = async patch => { try { await S.saveRehabItem(v.id, { ...r, ...patch }); list = await S.rehabItems(v.id); v = S.inventory().find(x => x.id === v.id) || v; draw(box) } catch (err) { toast(err.message) } }
      tr.querySelector('[data-act]').onchange = e => save({ actual: e.target.value })
      tr.querySelector('[data-st]').onchange = e => save({ status: e.target.value })
      tr.querySelector('[data-del]').onclick = async () => { await S.deleteRehabItem(v.id, r.id); list = await S.rehabItems(v.id); v = S.inventory().find(x => x.id === v.id) || v; draw(box) }
    })
  }
  modal(`<h3>🔨 ${esc(t('rh.title'))} · ${esc(v.address)}</h3>
    <form data-rhbudget style="display:flex;gap:8px;align-items:end;flex-wrap:wrap"><div class="f"><label>${esc(t('rh.budget'))}</label><input name="budget" type="number" step="100" value="${esc(v.rehabBudget || '')}"></div><button class="btn sm">${esc(t('s.save'))}</button><span class="muted" style="font-size:12px;flex:1;min-width:200px">${esc(t('rh.jarvis'))}</span></form>
    <div class="pf-kpis" data-rhsum style="margin:4px 0"></div>
    <div class="tbl-wrap" style="max-height:300px"><table class="seq-tbl"><thead><tr><th>${esc(t('rh.item'))}</th><th>${esc(t('rh.vendor'))}</th><th class="num">${esc(t('rh.estimate'))}</th><th class="num">${esc(t('rh.actual'))}</th><th>${esc(t('rh.status'))}</th><th></th></tr></thead><tbody data-rhlist></tbody></table></div>
    <form class="form-grid" data-rhadd>
      <div class="f"><label>${esc(t('rh.area'))}</label><input name="area" placeholder="${esc(t('rh.area_ph'))}"></div>
      <div class="f"><label>${esc(t('rh.item'))}</label><input name="item" required placeholder="${esc(t('rh.item_ph'))}"></div>
      <div class="f"><label>${esc(t('rh.vendor'))}</label><input name="vendor"></div>
      <div class="f"><label>${esc(t('rh.estimate'))}</label><input name="estimate" type="number" step="1"></div>
      <div class="f full"><label>${esc(t('d.notes'))}</label><input name="notes"></div>
      <div class="full" style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="btn ghost" data-close>${esc(t('d.close'))}</button><button class="btn gold">${esc(t('rh.add'))}</button></div>
    </form>`, (box, close) => {
    draw(box)
    box.querySelector('[data-rhbudget]').onsubmit = async e => { e.preventDefault(); const b = new FormData(e.target).get('budget'); v = { ...v, rehabBudget: b === '' ? null : +b }; await S.saveInventory(v); toast(t('toast.saved')); draw(box) }
    box.querySelector('[data-rhadd]').onsubmit = async e => {
      e.preventDefault(); const f = e.target
      try { await S.saveRehabItem(v.id, Object.fromEntries(new FormData(f))); list = await S.rehabItems(v.id); v = S.inventory().find(x => x.id === v.id) || v; f.reset(); draw(box) } catch (err) { toast(err.message) }
    }
    box.addEventListener('close', done)
  }, { wide: true })
}

// Branded cover image for a listing without photos (IAM black and gold): street, city, price, specs and phone.
async function coverFile(v, L) {
  const W = 1600, H = 1067, c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d')
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#141210'); g.addColorStop(1, '#0b0a09'); x.fillStyle = g; x.fillRect(0, 0, W, H)
  x.strokeStyle = 'rgba(212,168,67,.55)'; x.lineWidth = 3; x.strokeRect(48, 48, W - 96, H - 96)
  for (let i = 0; i < 14; i++) { x.strokeStyle = `rgba(212,168,67,${0.05 + i * 0.006})`; x.lineWidth = 1; x.beginPath(); x.moveTo(W * 0.55 + i * 34, H); x.lineTo(W, H * 0.35 + i * 30); x.stroke() }
  try { await document.fonts?.ready } catch { /* fonts are optional */ }
  const logo = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = '/img/iam-logo@2x.png' })
  if (logo) { const h = 70, w = logo.naturalWidth * h / logo.naturalHeight; x.drawImage(logo, 110, 110, w, h) }
  x.fillStyle = '#d4a843'; x.font = '600 26px system-ui, sans-serif'; x.fillText('REAL ESTATE', 110 + (logo ? 170 : 0), 158)
  const street = String(v.address || '').split(',')[0].trim(), city = String(v.address || '').split(',').slice(1).join(',').trim() || 'El Paso, TX'
  x.fillStyle = '#f3ede2'; x.font = '700 92px Georgia, serif'
  const words = street.split(' '); let line = '', y = 470
  for (const w of words) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > W - 260 && line) { x.fillText(line, 110, y); y += 104; line = w } else line = t }
  x.fillText(line, 110, y)
  x.fillStyle = 'rgba(243,237,226,.75)'; x.font = '400 40px system-ui, sans-serif'; x.fillText(city, 110, y + 70)
  const price = +L.price ? (L.type === 'rent' ? '$' + Math.round(+L.price).toLocaleString('en-US') + '/mo' : '$' + Math.round(+L.price).toLocaleString('en-US')) : ''
  x.fillStyle = '#d4a843'; x.font = '700 84px Georgia, serif'; if (price) x.fillText(price, 110, y + 200)
  const specs = [+L.beds ? L.beds + ' beds' : '', +L.baths ? L.baths + ' baths' : '', +L.sqft ? Math.round(+L.sqft).toLocaleString('en-US') + ' sq ft' : '', L.owner_finance ? 'Owner financing' : ''].filter(Boolean).join('   ·   ')
  x.fillStyle = '#f3ede2'; x.font = '500 36px system-ui, sans-serif'; if (specs) x.fillText(specs, 110, y + 270)
  x.fillStyle = 'rgba(243,237,226,.6)'; x.font = '500 30px system-ui, sans-serif'; x.fillText((L.type === 'rent' ? 'Call to schedule a showing  ·  915 348 3560' : 'Call to schedule a showing  ·  915 268 0716'), 110, H - 120)
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9))
  return new File([blob], 'cover.jpg', { type: 'image/jpeg' })
}
