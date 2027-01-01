// The app around the calculator: session list, autosave, ticking payments off, combining, history.

const $ = id => document.getElementById(id);
const money = n => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = t => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;

// ── Reading what's saved ────────────────────────────────────────

const allSessions = () => Object.entries(store.live.sessions)
  .map(([id, s]) => ({ ...s, id, name: s.name || 'Untitled session', description: s.description || '', data: normaliseData(s.data) }))
  .sort((a, b) => b.createdAt - a.createdAt);
const activeSessions = () => allSessions().filter(s => !s.deletedAt);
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
  const session = { name, description: '', createdAt: now, updatedAt: now, rev: randomId(8) };
  store.write(withLog({ [`live/sessions/${id}`]: session }, 'created', [{ id, name }]));
  nameNewSession = true;
  location.hash = `#/session/${id}`;
}

function setDeleted(id, deleted) {
  const session = findSession(id);
  if (deleted) {
    if (allPayments().some(p => !p.undoneAt && p.sessions.length > 1 && p.sessions.includes(id))) {
      alert(`"${session.name}" is part of a combined settlement with ticked payments. Undo those payments first, then delete it.`);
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
const isDirty = () => !!openId && !store.readOnly && JSON.stringify(readForm()) !== savedForm;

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
  location.hash = `#/session/${openId}`;
}

// ── Ticking payments off ────────────────────────────────────────

function tickPayment(row) {
  const { from, to, max } = row.dataset;
  const input = row.querySelector('input'), amt = toPaise(parseFloat(input.value)) / 100;
  if (!(amt > 0) || amt > +max) { alert(`Enter an amount between ₹0.01 and ${money(+max)}.`); input.value = max; return; }
  const sessions = viewedSessions(), id = timeId();
  store.write(withLog({ [`live/payments/${id}`]: { from, to, amt, at: Date.now(), sessions: sessions.map(s => s.id) } },
    'paid', sessions, { from, to, amt }));
  celebratePayment(from, to, id);
}

function undoPayment(id) {
  const p = allPayments().find(x => x.id === id);
  store.write(withLog({ [`live/payments/${id}/undoneAt`]: Date.now() }, 'undone', p.sessions.map(findSession).filter(Boolean), { from: p.from, to: p.to, amt: p.amt }));
}

// ── Screens ─────────────────────────────────────────────────────

const TABS = { edit: 'Edit', settle: 'Settle up', results: 'Results', people: 'People', history: 'History' };
const COMBINED_TABS = { settle: TABS.settle, results: TABS.results, people: TABS.people };
let route = { view: 'home', ids: [], tab: 'edit' };
let showDeleted = false, picked = new Set(), logs = null, logsError = '';

function parseRoute() {
  const [view, ids = '', tab] = location.hash.replace(/^#\//, '').split('/');
  if (view === 'session') return { view, ids: [ids], tab: TABS[tab] ? tab : store.readOnly ? 'settle' : 'edit' };
  if (view === 'combine') return { view, ids: ids.split(',').filter(Boolean), tab: COMBINED_TABS[tab] ? tab : 'settle' };
  return { view: 'home', ids: [], tab: view === 'history' ? 'history' : 'sessions' };
}
const viewedSessions = () => route.ids.map(findSession).filter(s => s && !s.deletedAt);

function navigate() {
  document.querySelector('.coin-shower')?.remove();
  if (openId) saveForm();
  const before = route;
  route = parseRoute();
  if (route.view !== 'session' || route.ids[0] !== openId) openId = '';
  if (route.tab === 'history' && (before.tab !== 'history' || before.ids[0] !== route.ids[0])) loadLogs();
  const sameScreen = before.view === route.view && before.tab === route.tab;
  transition(() => { render(); if (before.view !== route.view) window.scrollTo(0, 0); }, sameScreen);
}

function render() {
  $('homeView').hidden = route.view !== 'home';
  $('combineView').hidden = route.view !== 'combine';
  $('sessionView').hidden = route.view !== 'session';
  // Empty the screens that aren't showing, so copy and download can only find the visible results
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

// The coin fills with gold as a session gets paid
function sessionStatus(session) {
  const plan = buildPlan([session], allPayments()), paid = plan.paid.reduce((a, p) => a + p.amt, 0);
  const coin = part => `<span class="coin" style="--part:${part}" aria-hidden="true"><span>₹</span></span>`;
  const chip = (text, kind = '') => `<span class="chip ${kind}">${text}</span>`;
  if (plan.problems.length) return { coin: coin(0), chip: chip('Needs fixing', 'warn') };
  if (plan.notCounted.length) return { coin: coin(0), chip: chip('In a combined settlement') };
  if (!plan.total && !plan.remaining.length && !plan.paid.length) return { coin: coin(0), chip: chip('No expenses yet') };
  return plan.remaining.length ? { coin: coin(paid / (paid + plan.left)), chip: chip(`${money(plan.left)} left`, 'due') } : { coin: coin(1), chip: chip('All settled', 'done') };
}

function renderHome() {
  const sessions = activeSessions(), deleted = allSessions().filter(s => s.deletedAt);
  picked = new Set([...picked].filter(id => sessions.some(s => s.id === id)));
  const list = sessions.map(s => { const status = sessionStatus(s); return `
    <div class="card session-card">
      ${sessions.length > 1 ? `<input type="checkbox" data-pick="${esc(s.id)}" ${picked.has(s.id) ? 'checked' : ''} aria-label="Select ${esc(s.name)} to combine">` : ''}
      ${status.coin}
      <a class="session-link" href="#/session/${esc(s.id)}">
        <strong class="session-title">${esc(s.name)}</strong>
        ${s.description ? `<span class="session-note">${esc(s.description)}</span>` : ''}
        <span class="session-meta">${people(parsePeople(s.data).members.length)}, ${money(sessionTotal(s.data))} spent. Edited ${when(s.updatedAt)}</span>
      </a>
      ${status.chip}
      ${store.readOnly ? '' : `<button class="quiet-btn" data-act="delete" data-id="${esc(s.id)}" aria-label="Delete ${esc(s.name)}">Delete</button>`}
    </div>`; }).join('');
  setHTML($('homeView'), `
    <div class="page-head">
      <h1>${route.tab === 'history' ? 'History' : 'Sessions'}</h1>
      <div class="actions">
        ${store.readOnly ? '' : `<button data-act="new">New session</button>
        <button class="quiet-btn" data-act="share">Copy view-only link</button>
        <button class="quiet-btn" data-act="owner">Copy my private link</button>`}
        <a class="text-link" href="${route.tab === 'history' ? '#/' : '#/history'}">${route.tab === 'history' ? 'Back to sessions' : 'See all history'}</a>
      </div>
    </div>
    ${route.tab === 'history' ? historyHTML() : `
      ${list ? `<div class="session-list">${list}</div>` : `<div class="card empty">${store.readOnly ? 'Nothing has been shared here yet.' : 'Start a session for a trip, a flat or a night out. Everything you enter is saved as you type.'}</div>`}
      ${sessions.length > 1 ? `<div class="combine-bar">
        <button data-act="combine" ${picked.size < 2 ? 'disabled' : ''}>Combine ${picked.size > 1 ? `${picked.size} sessions` : 'sessions'}</button>
        <button class="quiet-btn" data-act="pick-all">${picked.size === sessions.length ? 'Clear selection' : 'Select all'}</button>
        <span>Tick two or more sessions to settle them together.</span></div>` : ''}
      ${deleted.length && !store.readOnly ? `<button class="quiet-btn" data-act="toggle-deleted">${showDeleted ? 'Hide' : 'Show'} deleted (${deleted.length})</button>` : ''}
      ${showDeleted ? deleted.map(s => `<div class="card session-card deleted"><span class="session-link"><strong class="session-title">${esc(s.name)}</strong><span class="session-meta">Deleted ${when(s.deletedAt)}</span></span>
        <button class="quiet-btn" data-act="restore" data-id="${esc(s.id)}">Restore</button></div>`).join('') : ''}`}`);
}

function renderCombine() {
  const sessions = viewedSessions();
  if (sessions.length < 2) { setHTML($('combineView'), `<a href="#/" class="back-link">All sessions</a><div class="card empty">Pick at least two sessions from the list to combine them.</div>`); return; }
  const plan = buildPlan(sessions, allPayments());
  setHTML($('combineView'), `
    <a href="#/" class="back-link">All sessions</a>
    <div class="page-head"><h1>Combined settlement</h1></div>
    <p class="section-hint">${sessions.map(s => esc(s.name)).join(', ')}. People are matched by name, ignoring capitals.</p>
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
  $('editPanel').disabled = $('sessionName').disabled = $('sessionDesc').disabled = store.readOnly;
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
      <span class="pay-who"><strong>${esc(p.from)}</strong> paid <strong>${esc(p.to)}</strong>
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
  const canTick = !store.readOnly && !plan.problems.length;
  const sum = plan.paid.reduce((a, p) => a + p.amt, 0), all = sum + plan.left;
  const row = (t, done) => `
    <li class="pay-row ${done ? 'paid' : ''}" ${done ? `data-payment="${esc(t.id)}"` : `data-from="${esc(t.from)}" data-to="${esc(t.to)}" data-max="${t.amt}"`}>
      <button class="tick" ${canTick ? '' : 'disabled'} data-act="${done ? 'undo' : 'tick'}" ${done ? `data-id="${esc(t.id)}"` : ''} aria-pressed="${done}"
        aria-label="${done ? 'Undo' : 'Mark as paid'}: ${esc(t.from)} to ${esc(t.to)}, ${money(t.amt)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
      <span class="pay-who"><strong>${esc(t.from)}</strong> ${done ? 'paid' : 'pays'} <strong>${esc(t.to)}</strong>
        ${done ? `<small>${when(t.at)}</small>` : ''}${t.blocked ? `<small class="blocked-text">You blocked this payment, but no allowed route exists.</small>` : ''}</span>
      ${done || !canTick ? `<span class="pay-amt">${money(t.amt)}</span>` : `<label class="pay-amt rupee"><input type="number" min="0.01" max="${t.amt}" step="0.01" value="${t.amt.toFixed(2)}" aria-label="Amount paid"></label>`}
    </li>`;
  return noticesHTML(plan) + `
    <div class="settle-layout">${moneyMapHTML(plan)}
    <div class="card settle-card">
      ${all ? `<div class="progress-head"><strong>${plan.left ? `${money(plan.left)} left to pay` : 'All settled'}</strong><span>${money(sum)} of ${money(all)} paid</span></div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(sum / all * 100)}" aria-label="Paid so far"><span style="width:${sum / all * 100}%"></span></div>` : ''}
      ${plan.remaining.length ? `${canTick ? '<p class="section-hint">Tick a payment once the money is paid. For a part payment, change the amount first.</p>' : ''}<ul class="pay-list">${plan.remaining.map(t => row(t, false)).join('')}</ul>` : all ? '' : '<p class="empty">Nobody owes anything.</p>'}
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
    const items = line(p.pays, t => `Pay <strong>${esc(t.to)}</strong> ${money(t.amt)}`) + line(p.gets, t => `Get ${money(t.amt)} from <strong>${esc(t.from)}</strong>`);
    const done = line(p.paid, t => `Paid ${esc(t.to)} ${money(t.amt)}`) + line(p.received, t => `Got ${money(t.amt)} from ${esc(t.from)}`);
    return `<section class="card person">
      <h3>${esc(p.name)}</h3>
      <p class="person-net ${net < 0 ? 'owes' : net > 0 ? 'due' : ''}">${net < 0 ? `Owes ${money(-net)}` : net > 0 ? `Gets ${money(net)}` : items ? 'Passes money on' : 'Settled'}</p>
      ${items ? `<ul class="person-list">${items}</ul>` : ''}
      ${done ? `<ul class="person-list done">${done}</ul>` : ''}
      <div class="person-stats">${bar('Spent', p.spent, 'spent')}${bar('Share', p.share, 'share')}</div>
    </section>`; }).join('')}</div>`;
}

const LOG_TEXT = { created: 'Created', edited: 'Edited', deleted: 'Deleted', restored: 'Restored', reverted: 'Went back to an earlier version of', paid: 'Payment ticked in', undone: 'Payment undone in' };

async function loadLogs() {
  logs = null; logsError = '';
  // Wait for pending saves so the newest entries are included
  for (let i = 0; i < 20 && store.queue.length; i++) await new Promise(r => setTimeout(r, 100));
  try { logs = await store.readLogs(); } catch { logsError = "Couldn't load the history. Check your connection, then open this tab again."; }
  if (route.tab === 'history') render();
}

function historyHTML(sessionId) {
  if (logsError) return `<div class="card empty">${logsError}</div>`;
  if (!logs) return '<div class="card empty">Loading history…</div>';
  const shown = logs.filter(l => !sessionId || asList(l.sessions).includes(sessionId));
  if (!shown.length) return '<div class="card empty">Nothing has happened yet.</div>';
  return `<ol class="card log">${shown.map(l => `<li>
    <div class="log-head"><strong>${LOG_TEXT[l.type] || esc(l.type)} ${asList(l.names).map(esc).join(' + ')}</strong><time>${when(l.at)}</time></div>
    ${l.amt ? `<p>${esc(l.from)} to ${esc(l.to)}: ${money(l.amt)}</p>` : ''}
    ${asList(l.removed).map(x => `<p class="log-removed">${esc(x)}</p>`).join('')}${asList(l.added).map(x => `<p class="log-added">${esc(x)}</p>`).join('')}
    ${sessionId && l.snapshot && !store.readOnly ? `<button class="quiet-btn" data-act="revert" data-id="${esc(l.id)}">Go back to this version</button>` : ''}
  </li>`).join('')}</ol>`;
}

// ── Links and start-up ──────────────────────────────────────────

const pageUrl = query => location.origin + (location.protocol === 'file:' ? 'file://' : '') + location.pathname + query;
async function copyLink(link, message) {
  try { await navigator.clipboard.writeText(link); toast(message); } catch { prompt('Copy this link:', link); }
}

const ACTIONS = {
  'copy-result': copyResult,
  'download-result': downloadResult,
  new: createSession,
  delete: b => setDeleted(b.dataset.id, true),
  restore: b => setDeleted(b.dataset.id, false),
  tick: b => tickPayment(b.closest('.pay-row')),
  undo: b => undoPayment(b.dataset.id),
  revert: b => restoreVersion(logs.find(l => l.id === b.dataset.id)),
  combine: () => { location.hash = `#/combine/${[...picked].join(',')}`; },
  'pick-all': () => { const ids = activeSessions().map(s => s.id); picked = new Set(picked.size === ids.length ? [] : ids); render(); },
  'toggle-deleted': () => { showDeleted = !showDeleted; render(); },
  share: () => copyLink(pageUrl(`?view=${store.spaceId}`), 'View-only link copied. People who open it can see every session, but the page gives them no way to edit or tick.'),
  owner: () => copyLink(pageUrl(`?owner=${store.spaceId}`), 'Private link copied. Open it on your other devices to edit from there. Anyone who has it can edit everything, so keep it to yourself.')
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
    history.replaceState(null, '', location.pathname + location.hash); // keep the private id out of the address bar
  }
  local.set('fairsplit.space', id);
  return [id, false];
}

const STATUS = { connecting: 'Connecting…', saving: 'Saving…', saved: 'Saved', offline: 'Offline. Changes will be saved when you reconnect.', refused: 'Not saving' };

document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACTIONS[b.dataset.act](b); });
document.addEventListener('change', e => {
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
