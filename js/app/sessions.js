// The app around the calculator: session list, autosave, ticking payments off, combining, history.

const $ = id => document.getElementById(id);
const money = n => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = t => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// ── Reading what's saved ────────────────────────────────────────

const allSessions = () => Object.entries(store.live.sessions).filter(([, s]) => !s.kind) // folders and combined settlements are kept here too
  .map(([id, s]) => ({ ...s, id, name: s.name || 'Untitled session', description: s.description || '', data: normaliseData(s.data) }))
  .sort((a, b) => b.createdAt - a.createdAt);
const activeSessions = () => allSessions().filter(s => !s.deletedAt && !s.archivedAt);
const findSession = id => allSessions().find(s => s.id === id);
const allPayments = () => Object.entries(store.live.payments)
  .map(([id, p]) => ({ ...p, id, sessions: asList(p.sessions) })).sort((a, b) => a.at - b.at);

// Names that ticked payments depend on in the open session (used by setMembers in calculator/form.js)
function tickedNames() {
  if (!openId) return [];
  return allPayments().filter(p => !p.undoneAt && p.sessions.includes(openId)).flatMap(p => [p.from, p.to])
    .flatMap(n => members.filter(m => m.toLowerCase() === n.toLowerCase()));
}

// ── Saving, always together with a log entry ────────────────────

const logEntry = (type, sessions, extra = {}) =>
  ({ type, sessions: sessions.map(s => s.id), names: sessions.map(s => s.name), at: Date.now(), serverAt: { '.sv': 'timestamp' }, ...extra });
const withLog = (changes, type, sessions, extra) => ({ ...changes, [`logs/${timeId()}`]: logEntry(type, sessions, extra) });

function createSession() {
  const id = timeId(), now = Date.now();
  const name = `Session ${allSessions().length + 1}`;
  const session = { name, description: '', createdAt: now, updatedAt: now, rev: randomId(8), ...(findFolder(route.folder) ? { folder: route.folder } : {}) };
  store.write(withLog({ [`live/sessions/${id}`]: session }, 'created', [{ id, name }]));
  nameNewSession = true;
  location.hash = `#/session/${id}/edit`;
}

function setDeleted(id, deleted) {
  const session = findSession(id);
  if (deleted) {
    if (allPayments().some(p => !p.undoneAt && p.sessions.length > 1 && p.sessions.includes(id))) {
      alert(`"${session.name}" is part of a combined settlement with ticked payments. Undo those payments first, or archive it instead.`);
      return;
    }
    if (!confirm(`Delete "${session.name}"? You can restore it later from the session list.`)) return;
  }
  store.write(withLog({ [`live/sessions/${id}/deletedAt`]: deleted ? Date.now() : null }, deleted ? 'deleted' : 'restored', [session]));
}

// ── Editor: load, autosave, log ─────────────────────────────────

let nameNewSession = false; // put the cursor in the name once the editor shows
let openId = '', savedForm = '', myRev = '', saveTimer, burst = null;

const readForm = () => ({ name: $('sessionName').value.trim() || 'Untitled session', description: $('sessionDesc').value.trim(), data: getSessionData() });
const isDirty = () => !!openId && !isLocked() && JSON.stringify(readForm()) !== savedForm;

function loadForm(session) {
  burst = null;
  $('sessionName').value = session.name;
  $('sessionDesc').value = session.description;
  loadSessionData(session.data);
  myRev = session.rev;
  savedForm = JSON.stringify(readForm());
}

function saveForm() {
  clearTimeout(saveTimer);
  if (!isDirty()) return;
  const now = Date.now(), form = readForm(), before = findSession(openId);
  // Edits made close together share one log entry instead of one per keystroke
  if (!burst || now - burst.last > 30000 || now - burst.start > 240000) {
    burst = { id: timeId(), start: now, from: { name: before.name, description: before.description, data: before.data } };
  }
  burst.last = now;
  const change = describeChange(burst.from.data, normaliseData(form.data));
  if (form.name !== burst.from.name) { change.removed.unshift(`Name: ${burst.from.name}`); change.added.unshift(`Name: ${form.name}`); }
  if (form.description !== burst.from.description) { change.removed.push(`Description: ${burst.from.description || 'none'}`); change.added.push(`Description: ${form.description || 'none'}`); }
  myRev = randomId(8);
  savedForm = JSON.stringify(form);
  const path = `live/sessions/${openId}`;
  store.write({
    [`${path}/name`]: form.name, [`${path}/description`]: form.description, [`${path}/data`]: form.data,
    [`${path}/updatedAt`]: now, [`${path}/rev`]: myRev,
    [`logs/${burst.id}`]: logEntry('edited', [{ id: openId, name: form.name }], { ...change, snapshot: form })
  });
}

function formTouched() {
  // Run after the calculator's own handlers have updated the form
  setTimeout(() => { if (isDirty()) { store.setStatus('saving'); clearTimeout(saveTimer); saveTimer = setTimeout(saveForm, 900); }
    else if (openId && !store.readOnly && !store.queue.length && store.status === 'saving') store.setStatus('saved');
  });
}

// Names typed without pressing Set Members would otherwise never be saved
$('members').addEventListener('change', () => setTimeout(() => {
  const typed = $('members').value.trim();
  if (openId && typed && typed !== triedMembers) { setMembers(); formTouched(); }
}, 300));

function restoreVersion(log) {
  if (!confirm(`Put this session back to how it was on ${when(log.at)}? Ticked payments are kept.`)) return;
  const session = findSession(openId), data = normaliseData(log.snapshot.data), now = Date.now();
  const snapshot = { name: log.snapshot.name, description: log.snapshot.description || '', data };
  const path = `live/sessions/${openId}`;
  store.write(withLog({
    [`${path}/name`]: snapshot.name, [`${path}/description`]: snapshot.description, [`${path}/data`]: data,
    [`${path}/updatedAt`]: now, [`${path}/rev`]: randomId(8)
  }, 'reverted', [session], { ...describeChange(session.data, data), snapshot }));
  location.hash = `#/session/${openId}/edit`;
}

// ── Ticking payments off ────────────────────────────────────────

// The same payment ticked on two devices at once gets the same id, so it's only counted once
function paymentId(sessionIds, from, to, amt) {
  const ids = [...sessionIds].sort().join();
  const earlier = allPayments().filter(p => p.from === from && p.to === to && [...p.sessions].sort().join() === ids).map(p => p.id).sort();
  return `t${textHash(JSON.stringify([ids, from, to, amt, earlier]))}`;
}

function tickPayment(row) {
  const { from, to, max } = row.dataset;
  const input = row.querySelector('input'), amt = toPaise(parseFloat(input.value)) / 100;
  if (!(amt > 0) || amt > +max) { alert(`Enter an amount between ₹0.01 and ${money(+max)}.`); input.value = max; return; }
  const sessions = viewedSessions(), ids = sessions.map(s => s.id), id = paymentId(ids, from, to, amt);
  store.write(withLog({ [`live/payments/${id}`]: { from, to, amt, at: Date.now(), sessions: ids }, ...(ids.length > 1 ? comboChanges(ids) : {}) },
    'paid', sessions, { from, to, amt }));
  celebratePayment(from, to, id);
}

function undoPayment(id) {
  const p = allPayments().find(x => x.id === id);
  store.write(withLog({ [`live/payments/${id}/undoneAt`]: Date.now() }, 'undone', p.sessions.map(findSession).filter(Boolean), { from: p.from, to: p.to, amt: p.amt }));
}

function notePayment(id) {
  const p = allPayments().find(x => x.id === id), note = prompt(`Note for ${p.from} paying ${p.to} ${money(p.amt)} (for example UPI or cash):`, p.note || '');
  if (note === null || note.trim() === (p.note || '')) return;
  store.write(withLog({ [`live/payments/${id}/note`]: note.trim().slice(0, 200) || null }, 'noted', p.sessions.map(findSession).filter(Boolean), { from: p.from, to: p.to, amt: p.amt, added: [`Note: ${note.trim().slice(0, 200) || 'none'}`] }));
}

// ── Screens ─────────────────────────────────────────────────────

const TABS = { results: 'Results', settle: 'Settle up', edit: 'Edit', people: 'People', history: 'History' }; // in the order shown
const COMBINED_TABS = { results: TABS.results, settle: TABS.settle, people: TABS.people };
let started = false;
let route = { view: 'home', ids: [], tab: 'edit' };

function parseRoute() {
  const [view, ids = '', tab] = location.hash.replace(/^#\//, '').split('/');
  if (view === 'session') return { view, ids: [ids], tab: TABS[tab] ? tab : 'results' };
  if (view === 'combine') return { view, ids: [...new Set(ids.split(',').filter(Boolean))], tab: COMBINED_TABS[tab] ? tab : 'results' };
  return { view: 'home', ids: [], tab: view === 'history' ? 'history' : 'sessions', folder: view === 'folder' ? ids : '' };
}
const viewedSessions = () => route.ids.map(findSession).filter(s => s && !s.deletedAt).sort((a, b) => a.createdAt - b.createdAt); // oldest first

function navigate() {
  document.querySelector('.coin-shower')?.remove();
  if (openId) saveForm();
  const before = route;
  route = parseRoute();
  if (route.view !== 'session' || route.ids[0] !== openId) openId = '';
  if (route.tab === 'history' && (before.tab !== 'history' || before.ids[0] !== route.ids[0])) loadLogs();
  const sameScreen = !started || (before.view === route.view && before.tab === route.tab && before.folder === route.folder); // nothing to fade from at start-up
  started = true;
  if (before.folder !== route.folder) { filter = 'all'; picking = false; picked.clear(); showDeleted = false; homeSeen = false; }
  transition(() => { render(); if (before.view !== route.view || before.folder !== route.folder) window.scrollTo(0, 0); }, sameScreen);
}

function render() {
  $('homeView').hidden = route.view !== 'home';
  $('combineView').hidden = route.view !== 'combine';
  $('sessionView').hidden = route.view !== 'session';
  // Empty the screens that aren't showing, so copy and download can only find the visible results
  if (route.view !== 'home') homeSeen = false;
  if (route.view !== 'combine') setHTML($('combineView'), '');
  if (route.view !== 'session') setHTML($('sessionPanel'), '');
  if (!store.loaded && !Object.keys(store.live.sessions).length) {
    $('sessionView').hidden = true; $('combineView').hidden = true; $('homeView').hidden = false;
    setHTML($('homeView'), `<div class="card empty">${store.status === 'connecting' ? 'Loading your sessions…' : 'Your sessions will appear here once the connection is back.'}</div>`);
    return;
  }
  ({ home: renderHome, combine: renderCombine, session: renderSession })[route.view]();
}

// Replace the contents only if something changed, so running animations and typed amounts survive a sync
const shownHTML = new WeakMap();
function setHTML(el, html) { if (shownHTML.get(el) !== html) { shownHTML.set(el, html); el.innerHTML = html; } }

const tabsHTML = (tabs, current, base) => Object.entries(tabs).map(([id, label]) =>
  `<a role="tab" aria-selected="${id === current}" class="tab ${id === current ? 'active' : ''}" href="${esc(base)}/${id}">${label}</a>`).join('');

function renderCombine() {
  const sessions = viewedSessions();
  if (sessions.length < 2) { setHTML($('combineView'), `<a href="#/" class="back-link">All sessions</a><div class="card empty">Pick at least two sessions from the list to combine them.</div>`); return; }
  if (apart(sessions) && comboHidden({ ids: route.ids, sessions })) { setHTML($('combineView'), `<a href="#/" class="back-link">All sessions</a><div class="card empty">These sessions are in different folders, so they aren't combined. Move them to the same folder to see them together.</div>`); return; }
  const plan = buildPlan(sessions, allPayments()), combo = viewedCombo(), archived = isLocked() && !store.readOnly || !!(combo || {}).archivedAt;
  setHTML($('combineView'), `
    ${backHTML(sessions)}
    <div class="session-head"><input id="comboName" class="session-name" maxlength="100" value="${esc(combo ? combo.name : '')}" placeholder="Combined settlement" aria-label="Name of this combined settlement" ${isLocked() ? 'disabled' : ''}>
    <p class="section-hint">${sessions.map(s => `<a href="#/session/${esc(s.id)}">${esc(s.name)}</a>`).join(', ')}. People are matched by name, ignoring capitals.</p></div>
    ${archived ? archivedBannerHTML((combo || sessions[0]).archivedAt, 'combo', comboId(route.ids)) : ''}
    <div class="tabs" role="tablist">${tabsHTML(COMBINED_TABS, route.tab, `#/combine/${route.ids.join(',')}`)}</div>
    ${planHTML(sessions, plan)}`);
}

function renderSession() {
  const session = findSession(route.ids[0]);
  if (!session || session.deletedAt) {
    openId = '';
    $('sessionView').hidden = true; $('homeView').hidden = false;
    setHTML($('homeView'), `<div class="card empty">This session ${session ? 'was deleted' : "doesn't exist"}. <a href="#/">See all sessions</a></div>`);
    return;
  }
  if (openId !== session.id) { openId = session.id; loadForm(session); }
  else if (session.rev !== myRev && !isDirty()) loadForm(session); // changed on another device
  const back = backTo([session]);
  $('sessionBack').href = back.href; $('sessionBack').textContent = back.text;
  $('editPanel').disabled = $('sessionName').disabled = $('sessionDesc').disabled = isLocked();
  setHTML($('sessionBanner'), session.archivedAt ? archivedBannerHTML(session.archivedAt, 'session', session.id) : '');
  $('sessionTabs').innerHTML = tabsHTML(TABS, route.tab, `#/session/${session.id}`);
  $('editPanel').hidden = route.tab !== 'edit';
  $('sessionPanel').hidden = route.tab === 'edit';
  if (route.tab === 'edit') {
    setHTML($('tickedList'), tickedListHTML(session));
    if (nameNewSession) { nameNewSession = false; $('sessionName').select(); }
    return;
  }
  const plan = route.tab === 'history' ? null : buildPlan([session], allPayments());
  setHTML($('sessionPanel'), plan ? planHTML([session], plan) : historyHTML(session.id));
}

// Payments ticked in Settle up, shown in the editor. They're already counted, so they aren't form rows.
function tickedListHTML(session) {
  const ticked = allPayments().filter(p => !p.undoneAt && p.sessions.includes(session.id));
  if (!ticked.length) return '';
  const row = p => {
    const combined = p.sessions.length > 1;
    const others = p.sessions.filter(id => id !== session.id).map(id => (findSession(id) || {}).name || 'deleted session');
    return `<li class="ticked-row">
      <span class="pay-who"><strong>${esc(p.from)}</strong> paid <strong>${esc(p.to)}</strong>${p.note ? `<small>${esc(p.note)}</small>` : ''}
        <small>${combined ? `Ticked in the combined settlement with ${others.map(esc).join(', ')}` : 'Ticked in Settle up'}, ${when(p.at)}</small></span>
      <span class="pay-amt">${money(p.amt)}</span>
      <a href="#/${combined ? `combine/${p.sessions.map(esc).join(',')}` : `session/${esc(session.id)}`}/settle">Change</a></li>`;
  };
  return `<h4>From Settle up</h4><ul class="pay-list">${ticked.map(row).join('')}</ul>`;
}

const planHTML = (sessions, plan) => route.tab === 'people' ? peopleHTML(plan) : route.tab === 'results' ? resultsHTML(sessions, plan) : settleHTML(plan);

function openResults() { location.hash = `#/session/${openId}/results`; }

function noticesHTML(plan) {
  const other = plan.notCounted.reduce((a, p) => a + p.amt, 0);
  const combos = [...new Set(plan.notCounted.map(p => p.sessions.join(',')))];
  return plan.problems.map(p => `<div class="guardian-warning">${esc(p.session.name)}: ${esc(p.text)} It isn't counted until this is fixed.</div>`).join('') +
    (other ? `<div class="guardian-info">${money(other)} was ticked off in a combined settlement and isn't counted here. ${combos.map(c => `<a href="#/combine/${esc(c)}/settle">Open ${c.split(',').map(id => esc((findSession(id) || {}).name || 'deleted session')).join(' + ')}</a>`).join(', ')}</div>` : '');
}

function settleHTML(plan) {
  const canTick = !isLocked() && !plan.problems.length;
  const sum = plan.paid.reduce((a, p) => a + p.amt, 0), all = sum + plan.left;
  const row = (t, done) => `
    <li class="pay-row ${done ? 'paid' : ''}" ${done ? `data-payment="${esc(t.id)}"` : `data-from="${esc(t.from)}" data-to="${esc(t.to)}" data-max="${t.amt}"`}>
      <button class="tick" ${canTick ? '' : 'disabled'} data-act="${done ? 'undo' : 'tick'}" ${done ? `data-id="${esc(t.id)}"` : ''} aria-pressed="${done}"
        aria-label="${done ? 'Undo' : 'Mark as paid'}: ${esc(t.from)} to ${esc(t.to)}, ${money(t.amt)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
      <span class="pay-who"><strong>${esc(t.from)}</strong> ${done ? 'paid' : 'pays'} <strong>${esc(t.to)}</strong>
        ${done ? `${t.note ? `<small>${esc(t.note)}</small>` : ''}<small>${when(t.at)}${canTick ? ` <button class="note-btn" data-act="note" data-id="${esc(t.id)}">${t.note ? 'Edit note' : 'Add note'}</button>` : ''}</small>` : ''}${t.strict ? `<small class="strict-tag">${LOCK} ${strictText(t)}</small>` : ''}${t.blocked ? `<small class="blocked-text">You blocked this payment, but no allowed route exists.</small>` : ''}</span>
      ${done || !canTick ? `<span class="pay-amt">${money(t.amt)}</span>` : `<label class="pay-amt rupee"><input type="number" min="0.01" max="${t.amt}" step="0.01" value="${t.amt.toFixed(2)}" aria-label="Amount paid"></label>`}
    </li>`;
  return noticesHTML(plan) + `
    <div class="settle-layout">${moneyMapHTML(plan)}
    <div class="card settle-card">
      ${all ? `<div class="progress-head"><strong>${plan.left ? `${money(plan.left)} left to pay` : 'All settled'}</strong><span>${money(sum)} of ${money(all)} paid</span></div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(sum / all * 100)}" aria-label="Paid so far"><span style="width:${sum / all * 100}%"></span></div>` : ''}
      ${plan.remaining.length ? `${canTick ? '<p class="section-hint">Tick a payment once the money is paid. For a part payment, change the amount first.</p>' : ''}<ul class="pay-list">${plan.remaining.map(t => row(t, false)).join('')}</ul>` : all ? '' : '<p class="empty">Nobody owes anything.</p>'}
      ${canTick && all ? `<div class="all-settled"><button ${plan.left ? 'class="quiet-btn"' : ''} data-act="settle-all">${plan.left ? 'All settled' : 'Archive'}</button>
        <span>${plan.left ? 'Everyone has paid? This marks the rest as paid and' : 'Nothing left to pay. This'} moves ${route.view === 'combine' ? 'these sessions' : 'this session'} to Archived.</span></div>` : ''}
      ${plan.paid.length ? `<h3>Paid</h3><ul class="pay-list">${plan.paid.map(t => row(t, true)).join('')}</ul>` : ''}
    </div></div>`;
}

function peopleHTML(plan) {
  if (!plan.people.length) return noticesHTML(plan) + '<div class="card empty">Add members to see what each person owes.</div>';
  const most = Math.max(1, ...plan.people.flatMap(p => [p.spent, p.share]));
  const bar = (label, amt, kind) => `<div class="bar-row"><span>${label}</span><span class="bar ${kind}"><i style="width:${amt / most * 100}%"></i></span><span>${money(amt)}</span></div>`;
  const line = (rows, text) => rows.map(t => `<li>${text(t)}</li>`).join('');
  return noticesHTML(plan) + `<div class="people-grid">${plan.people.map(p => {
    const owes = p.pays.reduce((a, t) => a + t.amt, 0), due = p.gets.reduce((a, t) => a + t.amt, 0), net = Math.round((due - owes) * 100) / 100;
    const items = line(p.pays, t => `Pay <strong>${esc(t.to)}</strong> ${money(t.amt)}${t.strict ? ` <small>${strictText(t)}</small>` : ''}`) + line(p.gets, t => `Get ${money(t.amt)} from <strong>${esc(t.from)}</strong>`);
    const done = line(p.paid, t => `Paid ${esc(t.to)} ${money(t.amt)}`) + line(p.received, t => `Got ${money(t.amt)} from ${esc(t.from)}`);
    return `<section class="card person">
      <h3>${esc(p.name)}</h3>
      <p class="person-net ${net < 0 ? 'owes' : net > 0 ? 'due' : ''}">${net < 0 ? `Owes ${money(-net)}` : net > 0 ? `Gets ${money(net)}` : items ? 'Passes money on' : 'Settled'}</p>
      ${items ? `<ul class="person-list">${items}</ul>` : ''}
      ${done ? `<ul class="person-list done">${done}</ul>` : ''}
      <div class="person-stats">${bar('Spent', p.spent, 'spent')}${bar('Share', p.share, 'share')}</div>
    </section>`; }).join('')}</div>`;
}

// ── Links and start-up ──────────────────────────────────────────

const pageUrl = query => location.origin + (location.protocol === 'file:' ? 'file://' : '') + location.pathname + query;
async function copyLink(link, message) {
  $('linksDialog').close();
  try { await navigator.clipboard.writeText(link); toast(message); } catch { prompt('Copy this link:', link); }
}

const ACTIONS = {
  'copy-result': copyResult,
  'download-card': b => downloadImage(b, $('finalCard'), 'final'),
  'download-result': b => downloadImage(b, $('resultSheet'), 'full'),
  'download-pdf': b => downloadPdf(b, $('resultSheet')),
  new: createSession,
  delete: b => setDeleted(b.dataset.id, true),
  restore: b => setDeleted(b.dataset.id, false),
  tick: b => tickPayment(b.closest('.pay-row')),
  undo: b => undoPayment(b.dataset.id),
  note: b => notePayment(b.dataset.id),
  revert: b => restoreVersion(logs.find(l => l.id === b.dataset.id)),
  theme: toggleTheme,
  'settle-all': settleEverything,
  'archive-session': b => setArchived({ session: findSession(b.dataset.id) }, true),
  'unarchive-session': b => setArchived({ session: findSession(b.dataset.id) }, false),
  'archive-combo': b => setArchived({ combo: allCombos().find(c => c.id === b.dataset.id) }, true),
  'unarchive-combo': b => setArchived({ combo: allCombos().find(c => c.id === b.dataset.id) || { ids: route.ids, sessions: viewedSessions(), title: '' } }, false),
  'delete-combo': b => deleteCombo(b.dataset.id),
  filter: b => { filter = b.dataset.id; render(); },
  pick: () => { picking = true; render(); },
  'stop-picking': () => { picking = false; picked.clear(); render(); },
  combine: () => { const ids = [...picked]; picking = false; picked.clear(); keepCombo(ids); },
  'pick-all': () => { const ids = inFolder(activeSessions()).map(s => s.id); picked = new Set(picked.size === ids.length ? [] : ids); render(); },
  'new-folder': () => openFolderForm('new'),
  'add-to-folder': () => openFolderForm('add'),
  move: b => openFolderForm('move', findSession(b.dataset.id)),
  'delete-folder': deleteFolder,
  'close-folder': () => $('folderDialog').close(),
  'toggle-deleted': () => { showDeleted = !showDeleted; render(); },
  links: () => openDevices(),
  'change-login': () => { $('loginForm').hidden = false; $('loginActions').hidden = true; $('loginPassword').focus(); },
  'sign-out': () => signOut(),
  'close-links': () => $('linksDialog').close(),
  share: () => copyLink(pageUrl(`?view=${store.spaceId}`), 'Friends link copied.'),
  owner: () => copyLink(pageUrl(`?owner=${store.spaceId}`), 'Private link copied. Keep it somewhere safe.')
};

function openSpace() {
  const params = new URLSearchParams(location.search), valid = id => /^[a-z0-9]{20,40}$/.test(id || '');
  const mine = local.get('fairsplit.space'), owner = params.get('owner'), view = params.get('view');
  if (valid(view)) return [view, true];
  let id = valid(mine) ? mine : randomId();
  if (valid(owner)) {
    if (owner !== mine && valid(mine)) {
      if (confirm('This link opens a different set of sessions than the one on this device. Switch to it? To come back later you will need the private link of the current set.')) id = owner;
    } else id = owner;
    if (id !== mine) local.remove('fairsplit.login'); // that name belongs to the sessions this device had before
    history.replaceState(null, '', location.pathname + location.hash); // keep the private id out of the address bar
  }
  local.set('fairsplit.space', id);
  return [id, false];
}

const STATUS = { connecting: 'Connecting…', saving: 'Saving…', saved: 'Saved', offline: 'Offline. Changes will be saved when you reconnect.', refused: 'Not saving' };

// A double click must not act twice: after the first tick the next payment slides under the pointer
let lastAct = { act: '', at: 0, x: 0, y: 0 };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const repeat = b.dataset.act === lastAct.act && e.timeStamp - lastAct.at < 500 && Math.hypot(e.clientX - lastAct.x, e.clientY - lastAct.y) < 12;
  lastAct = { act: b.dataset.act, at: e.timeStamp, x: e.clientX, y: e.clientY };
  if (!repeat) ACTIONS[b.dataset.act](b);
});
document.addEventListener('change', e => {
  if (e.target.id === 'comboName') renameCombo(e.target.value.trim());
  if (e.target.id === 'folderName') renameFolder(e.target);
  const id = e.target.dataset.pick;
  if (!id) return;
  if (e.target.checked) picked.add(id); else picked.delete(id);
  render();
});
// Scrolling over a focused amount would change it, so let go of the field and just scroll
document.addEventListener('wheel', () => { const el = document.activeElement; if (el && el.type === 'number') el.blur(); }, { passive: true, capture: true });
document.addEventListener('submit', e => e.preventDefault());
for (const type of ['input', 'change', 'click']) { $('sessionView').addEventListener(type, formTouched); $('restrictionsModal').addEventListener(type, formTouched); }
window.addEventListener('hashchange', navigate);
window.addEventListener('pagehide', saveForm);
window.addEventListener('beforeunload', e => { saveForm(); if (store.queue.length) e.preventDefault(); });

store.onStatus = status => {
  $('syncStatus').textContent = store.readOnly && status === 'saved' ? 'View only' : STATUS[status];
  $('syncStatus').dataset.status = status;
  $('notice').hidden = status !== 'refused';
  $('notice').textContent = status === 'refused' ? 'Firebase is refusing requests, usually because the test-mode rules have expired. Publish the rules from database.rules.json in the Firebase console. Unsaved changes are kept on this device.' : '';
  if (!store.loaded) render();
};
let typingRender = false;
store.onChange = () => {
  // Don't rebuild a list while someone is typing an amount in it
  const el = document.activeElement;
  if (el && el.matches('.pay-row input') && el.value !== el.defaultValue) { typingRender = true; return; }
  render();
};
document.addEventListener('focusout', () => setTimeout(() => { if (typingRender && !document.activeElement.matches('.pay-row input')) { typingRender = false; render(); } }, 200));

$('syncStatus').textContent = STATUS.connecting;
const [spaceId, readOnly] = openSpace();
document.body.classList.toggle('read-only', readOnly);
store.open(spaceId, readOnly);
navigate();
