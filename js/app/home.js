// The home screen: where everything stands, then the folders and sessions. An open folder looks the same, with only its own sessions.

let showDeleted = false, filter = 'all', picking = false, picked = new Set();
let homeSeen = false; // the coins fill up when you arrive, not on every redraw

// How a session stands. The coin fills with gold as it gets paid.
function sessionStatus(session) {
  const plan = buildPlan([session], allPayments()), paid = plan.paid.reduce((a, p) => a + p.amt, 0);
  if (plan.problems.length) return { part: 0, text: 'Needs fixing', kind: 'warn' };
  if (plan.notCounted.length) {
    const together = comboStatus(withSettledTogether([session]));
    return together.kind === 'done' ? { ...together, text: 'Settled together' } : { ...together, text: 'In a combined settlement', kind: '' };
  }
  if (!plan.total && !plan.remaining.length && !plan.paid.length) return { part: 0, text: 'No expenses yet', kind: '' };
  return plan.remaining.length ? { part: paid / (paid + plan.left), text: `${shortMoney(plan.left)} left`, kind: 'due' } : { part: 1, text: 'All settled', kind: 'done' };
}

function comboStatus(sessions) {
  const plan = buildPlan(sessions, allPayments()), paid = plan.paid.reduce((a, p) => a + p.amt, 0);
  if (plan.problems.length) return { part: 0, text: 'Needs fixing', kind: 'warn' };
  return plan.left ? { part: paid / (paid + plan.left), text: `${shortMoney(plan.left)} left`, kind: 'due' } : { part: 1, text: 'All settled', kind: 'done' };
}

function folderStatus(folder) {
  const sessions = inFolder(allSessions(), folder.id).filter(s => !s.deletedAt), open = sessions.filter(s => !s.archivedAt);
  if (!sessions.length) return { part: 0, text: 'Empty', kind: '' };
  if (!open.length) return { part: 1, text: 'All archived', kind: 'done' };
  const status = comboStatus(withSettledTogether(open));
  return status.kind === 'done' && !open.some(s => sessionTotal(s.data) || s.data.debts.some(d => d.amt)) ? { part: 0, text: 'No expenses yet', kind: '' } : status;
}

// Where everything stands. Folders are worked out one by one and then listed together, never netted against each other.
function overallPlan(groups) {
  const plans = groups.filter(g => g.length).map(g => buildPlan(withSettledTogether(g), allPayments()));
  if (plans.length === 1) return plans[0];
  const names = new Map(), canon = n => { const k = n.toLowerCase(); if (!names.has(k)) names.set(k, n); return names.get(k); };
  const list = key => plans.flatMap(p => p[key]).map(t => ({ ...t, from: canon(t.from), to: canon(t.to) }));
  plans.forEach(p => p.people.forEach(x => canon(x.name)));
  const paid = list('paid'), remaining = list('remaining');
  return { paid, remaining, problems: plans.flatMap(p => p.problems), total: plans.reduce((a, p) => a + p.total, 0), left: paise(plans.reduce((a, p) => a + p.left, 0)),
    people: [...names.values()].map(name => ({ name, pays: remaining.filter(t => t.from === name), gets: remaining.filter(t => t.to === name) })) };
}

const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function emptyFolderHTML() {
  return `<section class="hero"><div class="hero-text"><h1>Nothing in here yet</h1>
    <p>${store.readOnly ? 'Sessions will show up here once there are some.' : 'Start a session in this folder, or add ones you already have.'}</p>
    ${store.readOnly ? '' : `<div class="actions"><button data-act="new">New session</button><button class="quiet-btn" data-act="add-to-folder">Add sessions</button></div>`}</div></section>`;
}

// groups: the open sessions of each folder on this screen, and the ones outside folders
function heroHTML(groups, archived) {
  const sessions = groups.flat(), folders = route.folder ? 0 : allFolders().length;
  const buttons = store.readOnly ? '' : `<button data-act="new">New session</button>`;
  if (!sessions.length && archived) return `<section class="hero"><div class="hero-text"><h1>All done</h1>
    <p>Nothing is open right now. ${count(archived, 'finished session is', 'finished sessions are')} in Archived.</p><div class="actions">${buttons}</div></div></section>`;
  if (!sessions.length && route.folder) return emptyFolderHTML();
  if (!sessions.length) {
    const t = (from, to, amt) => ({ from, to, amt }), names = ['Clark Kent', 'Bruce Wayne', 'Steve Rogers', 'Tony Stark', 'John Constantine'];
    const remaining = [t('Bruce Wayne', 'Clark Kent', 900), t('Steve Rogers', 'Clark Kent', 600), t('Tony Stark', 'John Constantine', 300)];
    const sample = { paid: [], remaining, people: names.map(name => ({ name, pays: remaining.filter(r => r.from === name), gets: remaining.filter(r => r.to === name) })) };
    return `<section class="hero"><div class="hero-text">
      <h1>${store.readOnly ? 'Nothing shared yet' : 'Split the costs, skip the maths'}</h1>
      <p>${store.readOnly ? 'Sessions will show up here once there are some.' : 'Start a session for a trip, a flat or a night out. Add who paid for what, and see who pays whom.'}</p>
      <div class="actions">${buttons}${store.readOnly ? '' : '<button class="quiet-btn" data-act="links">Open my sessions</button>'}</div></div>${store.readOnly ? '' : `<div class="hero-map" aria-hidden="true">${moneyMapHTML(sample)}</div>`}</section>`;
  }
  const counted = withSettledTogether(sessions), plan = overallPlan(groups); // may include archived ones that were settled together
  const broken = new Set(plan.problems.map(p => p.session.id)), spent = sessions.filter(s => !broken.has(s.id)).reduce((a, s) => a + sessionTotal(s.data), 0);
  const title = plan.left ? `${shortMoney(plan.left)} left to settle` : plan.total ? "Everyone's settled" : 'Nothing to settle yet';
  const facts = `${folders ? `${count(folders, 'folder')}, ` : ''}${count(sessions.length, 'session')}, ${count(plan.people.length, 'person', 'people')}, ${shortMoney(paise(spent))} spent.`;
  const together = sessions.length > 1 && plan.left && !folders ? ` Settled together, that's ${count(plan.remaining.length, 'payment')}.` : '';
  const skipped = broken.size;
  const map = moneyMapHTML(plan);
  return `<section class="hero"><div class="hero-text">
    <h1>${title}</h1>
    <p>${facts}${together}${skipped ? ` ${count(skipped, 'session needs', 'sessions need')} fixing and ${skipped === 1 ? "isn't" : "aren't"} counted.` : ''}</p>
    <div class="actions">${buttons}
      ${sessions.length > 1 && plan.left && !folders ? `<a class="button quiet" href="#/combine/${counted.map(s => esc(s.id)).join(',')}/settle">Settle everything together</a>` : ''}</div>
  </div>${map ? `<div class="hero-map">${map}</div>` : ''}</section>`;
}

function facesHTML(names) {
  const shown = names.slice(0, names.length > 6 ? 5 : 6);
  return `<span class="faces" aria-hidden="true">${shown.map(n => `<span class="face tint-${[...n.toLowerCase()].reduce((a, c) => a + c.codePointAt(0), 0) % 4}">${esc([...n][0].toUpperCase())}</span>`).join('')}${names.length > shown.length ? `<span class="face more">+${names.length - shown.length}</span>` : ''}</span>`;
}

function sessionCardHTML(s, status, combos) {
  const names = parsePeople(s.data).members, id = esc(s.id), on = picked.has(s.id);
  return `<article class="session-card ${on ? 'picked' : ''}" data-session="${id}">
    <span class="coin" style="--part:${status.part}" aria-hidden="true"><span>₹</span></span>
    <div class="session-main">
      <h3 class="session-title">${picking ? `<label><input type="checkbox" data-pick="${id}" ${on ? 'checked' : ''}> ${esc(s.name)}</label>` : `<a class="session-link" href="#/session/${id}">${esc(s.name)}</a>`}</h3>
      ${s.description ? `<p class="session-note">${esc(s.description)}</p>` : ''}
      <p class="session-money"><strong class="chip ${status.kind}">${status.text}</strong>${sessionTotal(s.data) ? `, ${shortMoney(paise(sessionTotal(s.data)))} spent` : ''}</p>
      ${combos.map(c => `<p class="part-of wire-${c.tint}">${esc(c.title)}</p>`).join('')}
      <div class="session-foot">${facesHTML(names)}<span class="sr-only">${count(names.length, 'person', 'people')}</span>
        <span class="session-meta"><span class="edited-word">Edited </span>${new Date(s.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
        ${store.readOnly || picking ? '' : `<span class="card-actions"><button class="delete-btn plain" data-act="move" data-id="${id}" aria-label="Move ${esc(s.name)} to a folder">Move</button>
          <button class="delete-btn plain" data-act="${s.archivedAt ? 'unarchive' : 'archive'}-session" data-id="${id}" aria-label="${s.archivedAt ? 'Bring back' : 'Archive'} ${esc(s.name)}">${s.archivedAt ? 'Bring back' : 'Archive'}</button>
          <button class="delete-btn" data-act="delete" data-id="${id}" aria-label="Delete ${esc(s.name)}">Delete</button></span>`}</div>
    </div></article>`;
}

function comboCardHTML(c) {
  const status = comboStatus(c.sessions), id = esc(c.id);
  return `<article class="combo-card wire-${c.tint}" data-combo="${id}">
    <span class="coin" style="--part:${status.part}" aria-hidden="true"><span>₹</span></span>
    <div class="session-main">
      <h3 class="session-title"><a class="session-link" href="#/combine/${c.ids.map(esc).join(',')}">${esc(c.title)}</a></h3>
      <p class="session-money"><strong class="chip ${status.kind}">${status.text}</strong>, ${shortMoney(paise(c.sessions.reduce((a, s) => a + sessionTotal(s.data), 0)))} spent</p>
      <p class="combo-parts">${c.sessions.map(s => `<span>${esc(s.name)}</span>`).join('')}</p>
      ${store.readOnly ? '' : `<div class="session-foot"><span class="card-actions"><button class="delete-btn plain" data-act="${c.archivedAt ? 'unarchive' : 'archive'}-combo" data-id="${id}" aria-label="${c.archivedAt ? 'Bring back' : 'Archive'} ${esc(c.title)} and its sessions">${c.archivedAt ? 'Bring back' : 'Archive'}</button>
        <button class="delete-btn" data-act="delete-combo" data-id="${id}" aria-label="Remove ${esc(c.title)}">Remove</button></span></div>`}
    </div></article>`;
}

function folderCardHTML({ folder, status }) {
  const sessions = inFolder(allSessions(), folder.id).filter(s => !s.deletedAt), people = new Map(), spent = sessions.reduce((a, s) => a + sessionTotal(s.data), 0);
  sessions.forEach(s => parsePeople(s.data).members.forEach(n => { if (!people.has(n.toLowerCase())) people.set(n.toLowerCase(), n); }));
  return `<article class="folder-card" data-folder="${esc(folder.id)}">
    <span class="coin" style="--part:${status.part}" aria-hidden="true"><span>₹</span></span>
    <div class="session-main">
      <h3 class="session-title"><a class="session-link" href="#/folder/${esc(folder.id)}">${esc(folder.name)}</a></h3>
      <p class="session-money"><strong class="chip ${status.kind}">${status.text}</strong>${spent ? `, ${shortMoney(paise(spent))} spent` : ''}</p>
      <div class="session-foot">${facesHTML([...people.values()])}<span class="session-meta">${count(sessions.length, 'session')}</span></div>
    </div></article>`;
}

function renderHome() {
  if (route.tab === 'history') {
    setHTML($('homeView'), `<a href="#/" class="back-link">All sessions</a><div class="page-head"><h1>History</h1></div>${historyHTML()}`);
    return;
  }
  const here = findFolder(route.folder);
  if (route.folder && !here) { setHTML($('homeView'), `<div class="card empty">This folder doesn't exist any more. <a href="#/">See all sessions</a></div>`); return; }
  const open = activeSessions(), sessions = inFolder(open), deleted = inFolder(allSessions()).filter(s => s.deletedAt), archived = inFolder(allSessions()).filter(s => s.archivedAt && !s.deletedAt);
  const folders = here ? [] : allFolders().map(folder => ({ folder, status: folderStatus(folder) })), away = folders.filter(f => f.status.text === 'All archived');
  if (!homeSeen && (sessions.length || folders.length)) {
    homeSeen = true;
    $('homeView').classList.add('arriving');
    setTimeout(() => $('homeView').classList.remove('arriving'), 1200);
  }
  picked = new Set([...picked].filter(id => sessions.some(s => s.id === id)));
  if (sessions.length < 2) picking = false;
  const combos = allCombos().map((c, i) => ({ ...c, tint: i % 4 }));
  const all = sessions.map(s => ({ s, status: sessionStatus(s) }));
  const groups = { all: [archived.length || away.length ? 'Open' : 'All', all] };
  if (sessions.length >= 4) { groups.open = ['To settle', all.filter(x => x.status.kind !== 'done')]; groups.done = ['Settled', all.filter(x => x.status.kind === 'done')]; }
  if (archived.length || away.length) groups.archived = ['Archived', archived.map(s => ({ s, status: sessionStatus(s) }))];
  if (!groups[filter] || picking) filter = 'all';
  const shown = groups[filter][1], ids = new Set(shown.map(x => x.s.id));
  const shownFolders = picking ? [] : folders.filter(f => filter === 'archived' ? away.includes(f) : !away.includes(f) && (filter === 'all' || (f.status.kind === 'done') === (filter === 'done')));
  const size = id => groups[id][1].length + (id === 'archived' ? away.length : 0);
  const shownCombos = picking ? [] : combos.filter(c => !comboHidden(c) && !!c.archivedAt === (filter === 'archived') && c.ids.some(id => ids.has(id)));
  setHTML($('homeView'), `
    ${here ? `<div class="folder-head"><a href="#/" class="back-link">All sessions</a>
      <div class="session-head"><input id="folderName" class="session-name" maxlength="100" value="${esc(here.name)}" aria-label="Folder name" ${store.readOnly ? 'disabled' : ''}></div>
      ${store.readOnly ? '' : '<button class="delete-btn" data-act="delete-folder">Remove folder</button>'}</div>` : ''}
    ${heroHTML(here ? [sessions] : [sessions, ...folders.map(f => inFolder(open, f.folder.id))], archived.length + away.length)}
    ${sessions.length || archived.length || folders.length ? `<div class="list-head"><h2>Sessions</h2>
      ${Object.keys(groups).length > 1 && !picking ? `<div class="filters" role="group" aria-label="Show">${Object.entries(groups).map(([id, [label]]) => `<button data-act="filter" data-id="${id}" aria-pressed="${filter === id}">${label} ${size(id)}</button>`).join('')}</div>` : ''}
      <div class="actions">
        ${sessions.length > 1 && !picking && filter !== 'archived' ? `<button class="text-btn" data-act="pick">Combine</button>` : ''}
        ${store.readOnly || picking ? '' : here ? '<button class="text-btn" data-act="add-to-folder">Add sessions</button>' : '<button class="text-btn" data-act="new-folder">New folder</button>'}
        ${store.readOnly ? '' : `<button class="text-btn" data-act="links">Sync and share</button>`}
        <a class="text-btn" href="#/history">History</a></div></div>
    ${shownFolders.length ? `<div class="folder-grid">${shownFolders.map(folderCardHTML).join('')}</div>` : ''}
    <div class="board ${shownCombos.length ? 'has-combos' : ''}">
      <div class="session-grid">${shown.map(x => sessionCardHTML(x.s, x.status, shownCombos.filter(c => c.ids.includes(x.s.id)))).join('') || (shownFolders.length ? '' : `<p class="empty">${filter === 'all' && archived.length ? 'Nothing open. Finished sessions are in Archived.' : 'No sessions here.'}</p>`)}</div>
      ${shownCombos.length ? `<svg class="wires" aria-hidden="true"></svg><div class="combo-list"><h3>Combined settlements</h3>${shownCombos.map(comboCardHTML).join('')}</div>` : ''}
    </div>` : ''}
    ${picking ? `<div class="pick-bar"><span>${picked.size < 2 ? 'Pick two or more sessions' : `${picked.size} sessions picked`}</span>
      <button class="quiet-btn" data-act="pick-all">${picked.size === sessions.length ? 'Clear' : 'Select all'}</button>
      <button class="quiet-btn" data-act="stop-picking">Cancel</button>
      <button data-act="combine" ${picked.size < 2 ? 'disabled' : ''}>Combine</button></div>` : ''}
    ${deleted.length && !store.readOnly ? `<button class="text-btn" data-act="toggle-deleted">${showDeleted ? 'Hide' : 'Show'} deleted (${deleted.length})</button>
      ${showDeleted ? deleted.map(s => `<div class="deleted-row"><span><strong>${esc(s.name)}</strong><span class="session-meta">Deleted ${when(s.deletedAt)}</span></span>
        <button class="quiet-btn" data-act="restore" data-id="${esc(s.id)}">Restore</button></div>`).join('') : ''}` : ''}
    ${!sessions.length && !archived.length && !folders.length && !here && !store.readOnly ? '<div class="actions first-links"><a class="text-btn" href="#/history">History</a></div>' : ''}`);
  drawWires();
}

// ── Lines from each session to the combined settlements it's in ─

function drawWires() {
  const svg = document.querySelector('.wires');
  if (!svg) return;
  const board = svg.parentElement, box = board.getBoundingClientRect(), lines = [];
  for (const combo of board.querySelectorAll('.combo-card')) {
    const c = combo.getBoundingClientRect(), { ids } = allCombos().find(x => x.id === combo.dataset.combo) || { ids: [] };
    for (const session of board.querySelectorAll('.session-card')) {
      if (!ids.includes(session.dataset.session)) continue;
      const s = session.getBoundingClientRect(), x1 = s.right - box.left, y1 = s.top + s.height / 2 - box.top, x2 = c.left - box.left, y2 = c.top + c.height / 2 - box.top, bend = (x2 - x1) / 2;
      const tint = [...combo.classList].find(n => n.startsWith('wire-'));
      lines.push(`<g class="wire ${tint}" data-from="${esc(session.dataset.session)}" data-to="${esc(combo.dataset.combo)}"><path pathLength="1" d="M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}"/><circle cx="${x1}" cy="${y1}" r="5"/><circle cx="${x2}" cy="${y2}" r="5"/></g>`);
    }
  }
  setHTML(svg, lines.join(''));
  if (!board.watched) { board.watched = true; new ResizeObserver(drawWires).observe(board); }
}

// Pointing at a card picks out everything it's connected to
for (const type of ['pointerover', 'focusin']) document.addEventListener(type, e => {
  const board = document.querySelector('.board.has-combos');
  if (!board) return;
  const card = e.target.closest && e.target.closest('.session-card, .combo-card'), id = card && (card.dataset.session || card.dataset.combo);
  const wires = [...board.querySelectorAll('.wire')].filter(w => id && (w.dataset.from === id || w.dataset.to === id)), on = new Set(wires.flatMap(w => [w.dataset.from, w.dataset.to]));
  board.classList.toggle('focused', wires.length > 0);
  board.querySelectorAll('.wire').forEach(w => w.classList.toggle('on', wires.includes(w)));
  board.querySelectorAll('.session-card, .combo-card').forEach(c => c.classList.toggle('on', on.has(c.dataset.session || c.dataset.combo)));
});
