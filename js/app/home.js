// The home screen: where everything stands across all sessions, then the sessions themselves.

let showDeleted = false, filter = 'all', picking = false, picked = new Set();
let homeSeen = false; // the coins fill up when you arrive, not on every redraw

// How a session stands. The coin fills with gold as it gets paid.
function sessionStatus(session) {
  const plan = buildPlan([session], allPayments()), paid = plan.paid.reduce((a, p) => a + p.amt, 0);
  if (plan.problems.length) return { part: 0, text: 'Needs fixing', kind: 'warn' };
  if (plan.notCounted.length) return { part: 0, text: 'In a combined settlement', kind: '' };
  if (!plan.total && !plan.remaining.length && !plan.paid.length) return { part: 0, text: 'No expenses yet', kind: '' };
  return plan.remaining.length ? { part: paid / (paid + plan.left), text: `${shortMoney(plan.left)} left`, kind: 'due' } : { part: 1, text: 'All settled', kind: 'done' };
}

const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function heroHTML(sessions) {
  const buttons = store.readOnly ? '' : `<button data-act="new">New session</button>`;
  if (!sessions.length) {
    const t = (from, to, amt) => ({ from, to, amt }), names = ['Saloni', 'Ram', 'Aman', 'Priya', 'Kabir'];
    const remaining = [t('Ram', 'Saloni', 900), t('Aman', 'Saloni', 600), t('Priya', 'Kabir', 300)];
    const sample = { paid: [], remaining, people: names.map(name => ({ name, pays: remaining.filter(r => r.from === name), gets: remaining.filter(r => r.to === name) })) };
    return `<section class="hero"><div class="hero-text">
      <h1>${store.readOnly ? 'Nothing shared yet' : 'Split the costs, skip the maths'}</h1>
      <p>${store.readOnly ? 'Sessions will show up here once there are some.' : 'Start a session for a trip, a flat or a night out. Add who paid for what, and see who pays whom.'}</p>
      <div class="actions">${buttons}</div></div>${store.readOnly ? '' : `<div class="hero-map" aria-hidden="true">${moneyMapHTML(sample)}</div>`}</section>`;
  }
  const plan = buildPlan(sessions, allPayments());
  const title = plan.left ? `${shortMoney(plan.left)} left to settle` : plan.total ? "Everyone's settled" : 'Nothing to settle yet';
  const facts = `${count(sessions.length, 'session')}, ${count(plan.people.length, 'person', 'people')}, ${shortMoney(paise(plan.total))} spent.`;
  const together = sessions.length > 1 && plan.left ? ` Settled together, that's ${count(plan.remaining.length, 'payment')}.` : '';
  const skipped = new Set(plan.problems.map(p => p.session.id)).size;
  const map = moneyMapHTML(plan);
  return `<section class="hero"><div class="hero-text">
    <h1>${title}</h1>
    <p>${facts}${together}${skipped ? ` ${count(skipped, 'session needs', 'sessions need')} fixing and ${skipped === 1 ? "isn't" : "aren't"} counted.` : ''}</p>
    <div class="actions">${buttons}
      ${sessions.length > 1 && plan.left ? `<a class="button quiet" href="#/combine/${sessions.map(s => esc(s.id)).join(',')}/settle">Settle everything together</a>` : ''}</div>
  </div>${map ? `<div class="hero-map">${map}</div>` : ''}</section>`;
}

function facesHTML(names) {
  const shown = names.slice(0, names.length > 6 ? 5 : 6);
  return `<span class="faces" aria-hidden="true">${shown.map(n => `<span class="face tint-${[...n.toLowerCase()].reduce((a, c) => a + c.codePointAt(0), 0) % 4}">${esc([...n][0].toUpperCase())}</span>`).join('')}${names.length > shown.length ? `<span class="face more">+${names.length - shown.length}</span>` : ''}</span>`;
}

function sessionCardHTML(s, status) {
  const names = parsePeople(s.data).members, id = esc(s.id), on = picked.has(s.id);
  return `<article class="session-card ${on ? 'picked' : ''}">
    <span class="coin" style="--part:${status.part}" aria-hidden="true"><span>₹</span></span>
    <div class="session-main">
      <h3 class="session-title">${picking ? `<label><input type="checkbox" data-pick="${id}" ${on ? 'checked' : ''}> ${esc(s.name)}</label>` : `<a class="session-link" href="#/session/${id}">${esc(s.name)}</a>`}</h3>
      ${s.description ? `<p class="session-note">${esc(s.description)}</p>` : ''}
      <p class="session-money"><strong class="chip ${status.kind}">${status.text}</strong>${sessionTotal(s.data) ? `, ${shortMoney(paise(sessionTotal(s.data)))} spent` : ''}</p>
      <div class="session-foot">${facesHTML(names)}<span class="sr-only">${count(names.length, 'person', 'people')}</span>
        <span class="session-meta"><span class="edited-word">Edited </span>${new Date(s.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
        ${store.readOnly || picking ? '' : `<button class="delete-btn" data-act="delete" data-id="${id}" aria-label="Delete ${esc(s.name)}">Delete</button>`}</div>
    </div></article>`;
}

function renderHome() {
  if (route.tab === 'history') {
    setHTML($('homeView'), `<a href="#/" class="back-link">All sessions</a><div class="page-head"><h1>History</h1></div>${historyHTML()}`);
    return;
  }
  const sessions = activeSessions(), deleted = allSessions().filter(s => s.deletedAt);
  if (!homeSeen && sessions.length) {
    homeSeen = true;
    $('homeView').classList.add('arriving');
    setTimeout(() => $('homeView').classList.remove('arriving'), 1200);
  }
  picked = new Set([...picked].filter(id => sessions.some(s => s.id === id)));
  if (sessions.length < 2) picking = false;
  const all = sessions.map(s => ({ s, status: sessionStatus(s) }));
  const groups = { all: ['All', () => true], open: ['To settle', x => x.status.kind !== 'done'], done: ['Settled', x => x.status.kind === 'done'] };
  if (sessions.length < 4) filter = 'all';
  const shown = all.filter(groups[filter][1]);
  setHTML($('homeView'), `
    ${heroHTML(sessions)}
    ${sessions.length ? `<div class="list-head"><h2>Sessions</h2>
      ${sessions.length >= 4 ? `<div class="filters" role="group" aria-label="Show">${Object.entries(groups).map(([id, [label, test]]) => `<button data-act="filter" data-id="${id}" aria-pressed="${filter === id}">${label} ${all.filter(test).length}</button>`).join('')}</div>` : ''}
      <div class="actions">
        ${sessions.length > 1 && !picking ? `<button class="text-btn" data-act="pick">Combine</button>` : ''}
        ${store.readOnly ? '' : `<button class="text-btn" data-act="links">Links</button>`}
        <a class="text-btn" href="#/history">History</a></div></div>
    <div class="session-grid">${shown.map(x => sessionCardHTML(x.s, x.status)).join('') || '<p class="empty">No sessions here.</p>'}</div>` : ''}
    ${picking ? `<div class="pick-bar"><span>${picked.size < 2 ? 'Pick two or more sessions' : `${picked.size} sessions picked`}</span>
      <button class="quiet-btn" data-act="pick-all">${picked.size === sessions.length ? 'Clear' : 'Select all'}</button>
      <button class="quiet-btn" data-act="stop-picking">Cancel</button>
      <button data-act="combine" ${picked.size < 2 ? 'disabled' : ''}>Combine</button></div>` : ''}
    ${deleted.length && !store.readOnly ? `<button class="text-btn" data-act="toggle-deleted">${showDeleted ? 'Hide' : 'Show'} deleted (${deleted.length})</button>
      ${showDeleted ? deleted.map(s => `<div class="deleted-row"><span><strong>${esc(s.name)}</strong><span class="session-meta">Deleted ${when(s.deletedAt)}</span></span>
        <button class="quiet-btn" data-act="restore" data-id="${esc(s.id)}">Restore</button></div>`).join('') : ''}` : ''}
    ${!sessions.length && !store.readOnly ? '<div class="actions first-links"><button class="text-btn" data-act="links">Links</button><a class="text-btn" href="#/history">History</a></div>' : ''}`);
}
