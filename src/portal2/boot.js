// Preview portals (/portal2 and /portal3). They never ask for a password: if this browser is already signed in to the
// portal they show the real information, if not they open with sample data (so a shared link never shows client data).
const u = new URL(location.href)
let signedIn = false
try { signedIn = Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k) && localStorage.getItem(k)) } catch { /* private mode */ }
if (!signedIn && !u.searchParams.has('demo')) { u.searchParams.set('demo', 'auto'); history.replaceState(null, '', u) }
if (signedIn && u.searchParams.get('demo') === 'auto') { u.searchParams.delete('demo'); history.replaceState(null, '', u) }
import('./main.js')
