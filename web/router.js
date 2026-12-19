// Navigation: one address per view (#playground, #upgrade, #judge/3 …), so refresh, back and bookmarks work.
const $ = (id) => document.getElementById(id), tabs = [...document.querySelectorAll('nav button[data-tab]')], TITLE = document.title;
const btn = (t) => tabs.find((b) => b.dataset.tab === t), head = () => location.hash.slice(1).split('/')[0];
const closeMenus = () => { $('nav').classList.remove('open'); $('menu-btn').setAttribute('aria-expanded', 'false'); $('more-menu').classList.remove('open'); $('more-btn').setAttribute('aria-expanded', 'false'); };
for (const b of tabs) b.addEventListener('click', () => {
  const t = b.dataset.tab; closeMenus(); $('more-btn').classList.toggle('active', !!b.closest('#more-menu'));
  document.title = t === 'home' ? TITLE : `${b.textContent.trim()} · Hybrid PQ Signer`;
  if (head() !== t && !(t === 'home' && !head())) history.pushState(null, '', t === 'home' ? location.pathname + location.search : `#${t}`);
  dispatchEvent(new CustomEvent('view', { detail: t }));
});
const toggle = (b, el) => b.addEventListener('click', () => { const on = el.classList.toggle('open'); b.setAttribute('aria-expanded', String(on)); });
toggle($('menu-btn'), $('nav')); toggle($('more-btn'), $('more-menu'));
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; const m = $('more-menu').classList.contains('open') ? $('more-btn') : $('nav').classList.contains('open') ? $('menu-btn') : null; if (m) { closeMenus(); m.focus(); } });
document.addEventListener('click', (e) => { if (!e.target.closest('header.top')) closeMenus(); });
const follow = () => { const b = btn(head() || 'home') ?? btn('home'); if (b.getAttribute('aria-current') !== 'page') b.click(); else dispatchEvent(new CustomEvent('view', { detail: b.dataset.tab })); };
addEventListener('popstate', follow); addEventListener('hashchange', follow);
if (head()) follow();
const net = () => { $('offline').hidden = navigator.onLine; }; addEventListener('online', net); addEventListener('offline', net); net();
