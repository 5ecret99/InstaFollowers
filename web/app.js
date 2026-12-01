import { loadExport, analyze, diffSnapshots, toCsv } from './lib/instagram.js';

const $ = (id) => document.getElementById(id);
const PAGE = 100;
const STORE = { kept: 'fbc.kept', visited: 'fbc.visited', snapshot: 'fbc.snapshot', sort: 'fbc.sort' };

// ---------- storage (best effort; the page works without it) ----------
function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode etc. */ }
}

const state = {
  data: null,
  groups: null,
  isSample: true,
  sourceName: '',
  tab: 'notFollowingBack',
  query: '',
  sort: load(STORE.sort, 'recent'),
  hideKept: false,
  hideVisited: false,
  shown: PAGE,
  kept: new Set(load(STORE.kept, [])),
  visited: new Set(load(STORE.visited, [])),
  snapshot: load(STORE.snapshot, null),
};

// ---------- sample data so the page opens showing what it does ----------
function sampleData() {
  const names = ['nora.climbs', 'thefoodlab', 'jules_paints', 'marco.rossi', 'nat.geo.daily', 'studio.okra', 'lena_runs',
    'pixelpete', 'the.daily.fern', 'kai_on_film', 'ana.bakes', 'citybikes', 'tom.writes', 'oceanlog', 'mia.k', 'retro.radio',
    'zoe_trails', 'big.brand.official', 'sam.codes', 'olive.and.oak', 'dan.lifts', 'moonmilk', 'ivy.reads', 'leo_sketch'];
  const now = Math.floor(Date.now() / 1000);
  const acct = (u, i) => ({ username: u, href: `https://www.instagram.com/${u}/`, timestamp: now - (i * 37 + 3) * 86400 });
  const following = names.slice(0, 18).map(acct);
  const followers = names.filter((_, i) => i % 3 !== 1).map(acct);
  return { followers, following, pending: [], recentlyUnfollowed: [], closeFriends: [], found: { followers: true, following: true }, errors: [] };
}

// ---------- rendering ----------
const TABS = [
  { id: 'notFollowingBack', label: 'Not following back', tone: 'warn', hint: 'You follow them, they don’t follow you.' },
  { id: 'fans', label: 'Fans', hint: 'They follow you, you don’t follow them back.' },
  { id: 'mutuals', label: 'Mutuals', hint: 'You follow each other.' },
  { id: 'lost', label: 'Unfollowed you', tone: 'warn', hint: '' },
  { id: 'pending', label: 'Requests sent', hint: 'Follow requests you sent to private accounts that are still waiting.' },
];

function avatarColor(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 45%)`;
}

function fmtDate(ts) {
  if (!ts) return '';
  return new Date(ts * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function tabItems(id) {
  const g = state.groups;
  if (id === 'pending') return state.data.pending;
  if (id === 'lost') {
    if (!state.snapshot || state.isSample) return [];
    return diffSnapshots(state.snapshot.followers, state.data.followers).lost
      .map((u) => ({ username: u, href: `https://www.instagram.com/${encodeURIComponent(u)}/`, timestamp: null }));
  }
  return g[id];
}

function availableTabs() {
  return TABS.filter((t) => {
    if (t.id === 'pending') return state.data.pending.length > 0;
    if (t.id === 'lost') return state.snapshot && !state.isSample;
    return true;
  });
}

function visibleItems() {
  const q = state.query.trim().toLowerCase().replace(/^@/, '');
  let items = tabItems(state.tab).filter((a) => {
    const key = a.username.toLowerCase();
    if (q && !key.includes(q)) return false;
    if (state.hideKept && state.kept.has(key)) return false;
    if (state.hideVisited && state.visited.has(key)) return false;
    return true;
  });
  const by = {
    recent: (a, b) => (b.timestamp || 0) - (a.timestamp || 0),
    oldest: (a, b) => (a.timestamp || Infinity) - (b.timestamp || Infinity),
    az: (a, b) => a.username.localeCompare(b.username),
    za: (a, b) => b.username.localeCompare(a.username),
  }[state.sort];
  return items.slice().sort(by);
}

function renderStats() {
  const d = state.data, g = state.groups;
  const cells = [
    ['Followers', d.followers.length],
    ['Following', d.following.length],
    ['Not following back', g.notFollowingBack.length, 'hot'],
    ['Mutuals', g.mutuals.length],
  ];
  $('stats').innerHTML = cells.map(([lbl, n, cls]) =>
    `<div class="stat ${cls || ''}"><span class="num">${n.toLocaleString()}</span><span class="lbl">${lbl}</span></div>`).join('');
}

function renderSource() {
  const label = $('source-label');
  if (state.isSample) {
    label.innerHTML = '<span class="sample-tag">Example</span>Showing made-up accounts. Drop your export above to see yours.';
  } else {
    const snap = state.snapshot
      ? ` · compared with snapshot from <b>${new Date(state.snapshot.date).toLocaleDateString()}</b>`
      : '';
    label.innerHTML = `Loaded <b>${escapeHtml(state.sourceName)}</b>${snap}`;
  }
  $('snapshot-btn').hidden = state.isSample;
  $('reset-btn').hidden = state.isSample;
}

function renderTabs() {
  const tabs = availableTabs();
  if (!tabs.some((t) => t.id === state.tab)) state.tab = 'notFollowingBack';
  $('tabs').innerHTML = tabs.map((t) => `
    <button type="button" class="tab" role="tab" data-tab="${t.id}" data-tone="${t.tone || ''}"
      aria-selected="${t.id === state.tab}">${t.label}<span class="badge">${tabItems(t.id).length.toLocaleString()}</span></button>`).join('');
  const t = TABS.find((x) => x.id === state.tab);
  $('tab-hint').textContent = t.id === 'lost'
    ? `In your snapshot from ${new Date(state.snapshot.date).toLocaleDateString()} but no longer following you.`
    : t.hint;
}

const ICONS = {
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
};

function renderList() {
  const items = visibleItems();
  const list = $('list');
  if (!items.length) {
    const total = tabItems(state.tab).length;
    list.innerHTML = `<li class="empty">${total ? 'No accounts match your filters.' : 'Nobody here. Nice.'}</li>`;
  } else {
    list.innerHTML = items.slice(0, state.shown).map((a) => {
      const key = a.username.toLowerCase();
      const kept = state.kept.has(key), visited = state.visited.has(key);
      const since = a.timestamp ? `<small>${state.tab === 'fans' ? 'Followed you' : state.tab === 'pending' ? 'Requested' : 'You followed'} ${fmtDate(a.timestamp)}</small>` : '';
      return `<li class="row${kept ? ' kept' : ''}${visited ? ' visited' : ''}" data-user="${escapeHtml(key)}">
        <span class="avatar" style="background:${avatarColor(key)}">${escapeHtml(a.username[0] || '?')}</span>
        <span class="who"><a href="${a.href}" target="_blank" rel="noopener noreferrer" data-act="visit">@${escapeHtml(a.username)}</a>${since}</span>
        <span class="row-actions">
          <button type="button" class="icon-btn${kept ? ' on' : ''}" data-act="keep" aria-pressed="${kept}" title="${kept ? 'Remove from whitelist' : 'Whitelist (hide with filter)'}" aria-label="Whitelist @${escapeHtml(a.username)}">${ICONS.star}</button>
          <a class="icon-btn${visited ? ' done' : ''}" href="${a.href}" target="_blank" rel="noopener noreferrer" data-act="visit" title="Open profile on Instagram" aria-label="Open @${escapeHtml(a.username)} on Instagram">${ICONS.open}</a>
        </span>
      </li>`;
    }).join('');
  }
  $('more').hidden = items.length <= state.shown;
  $('more').textContent = `Show more (${(items.length - state.shown).toLocaleString()} left)`;
  $('count-label').textContent = `${items.length.toLocaleString()} account${items.length === 1 ? '' : 's'} in this view`;
}

function render() {
  state.groups = analyze(state.data);
  renderSource();
  renderStats();
  renderTabs();
  renderList();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setStatus(msg, isError = false) {
  $('status').textContent = msg;
  $('status').classList.toggle('error', isError);
}

// ---------- loading files ----------
async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  setStatus('Reading your export…');
  try {
    const data = await loadExport(files);
    if (!data.found.followers || !data.found.following) {
      const missing = [!data.found.followers && 'followers', !data.found.following && 'following'].filter(Boolean).join(' and ');
      setStatus(`Couldn’t find your ${missing} list in that file. Make sure the export includes “Followers and following”, or select both followers_1.json and following.json.`, true);
      return;
    }
    state.data = data;
    state.isSample = false;
    state.sourceName = files.length === 1 ? files[0].name : `${files.length} files`;
    state.tab = 'notFollowingBack';
    state.shown = PAGE;
    render();
    const warn = data.errors.length ? ` (${data.errors.length} file(s) could not be read)` : '';
    setStatus(`Done. ${data.followers.length.toLocaleString()} followers and ${data.following.length.toLocaleString()} following found${warn}.`);
    $('howto').open = false;
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    setStatus(`Couldn’t read that file: ${err.message}`, true);
  }
}

// ---------- events ----------
$('file-input').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });

const drop = $('drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); });

$('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tab]');
  if (!btn) return;
  state.tab = btn.dataset.tab;
  state.shown = PAGE;
  renderTabs();
  renderList();
});

$('search').addEventListener('input', (e) => { state.query = e.target.value; state.shown = PAGE; renderList(); });
$('sort').value = state.sort;
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; save(STORE.sort, state.sort); renderList(); });
$('hide-kept').addEventListener('change', (e) => { state.hideKept = e.target.checked; renderList(); });
$('hide-visited').addEventListener('change', (e) => { state.hideVisited = e.target.checked; renderList(); });
$('more').addEventListener('click', () => { state.shown += PAGE; renderList(); });

$('list').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const key = el.closest('.row').dataset.user;
  if (el.dataset.act === 'keep') {
    state.kept.has(key) ? state.kept.delete(key) : state.kept.add(key);
    save(STORE.kept, [...state.kept]);
  } else if (el.dataset.act === 'visit') {
    state.visited.add(key);
    save(STORE.visited, [...state.visited]);
  }
  // Re-render after the link has had a chance to open.
  setTimeout(renderList, 0);
});

$('snapshot-btn').addEventListener('click', () => {
  state.snapshot = { date: Date.now(), followers: state.data.followers.map((a) => a.username) };
  save(STORE.snapshot, state.snapshot);
  setStatus('Snapshot saved in this browser. Next time you load a newer export, the “Unfollowed you” tab shows who left.');
  render();
});

$('reset-btn').addEventListener('click', () => {
  state.data = sampleData();
  state.isSample = true;
  state.tab = 'notFollowingBack';
  setStatus('');
  render();
});

$('copy-btn').addEventListener('click', () => {
  const text = visibleItems().map((a) => a.username).join('\n');
  const fallback = $('copy-fallback');
  const showFallback = () => { fallback.value = text; fallback.hidden = false; fallback.select(); setStatus('Select the text below and copy it.'); };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => { fallback.hidden = true; setStatus(`Copied ${visibleItems().length} usernames.`); })
      .catch(showFallback);
  } else showFallback();
});

$('csv-btn').addEventListener('click', () => {
  const tab = TABS.find((t) => t.id === state.tab);
  const blob = new Blob([toCsv(visibleItems())], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${tab.label.toLowerCase().replace(/\s+/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- start ----------
state.data = sampleData();
render();
