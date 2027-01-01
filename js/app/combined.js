// Combined settlements that are kept, and archiving whatever is finished.
//
// A combined settlement is stored next to the sessions, as an entry with kind "combined" and a list of
// session ids, so the existing Firebase rules cover it. Its id comes from that list: combining the same
// sessions again, on any device, opens the same one.

const comboKey = ids => [...new Set(ids)].sort().join();
const comboId = ids => `c${textHash(comboKey(ids))}`;
const sharedPayments = () => allPayments().filter(p => !p.undoneAt && p.sessions.length > 1);

function allCombos() {
  const found = new Map();
  const add = (ids, entry) => { const key = comboKey(ids); if (!found.has(key)) found.set(key, { id: comboId(ids), ids: key.split(','), name: '', ...entry }); };
  for (const entry of Object.values(store.live.sessions)) if (entry.kind === 'combined') add(asList(entry.sessions), entry);
  // Payments ticked before combined settlements were kept still belong to one
  for (const p of sharedPayments()) add(p.sessions, { createdAt: p.at });
  const ticked = new Set(sharedPayments().map(p => comboKey(p.sessions)));
  return [...found.values()]
    .map(c => ({ ...c, sessions: c.ids.map(findSession).filter(s => s && !s.deletedAt).sort((a, b) => a.createdAt - b.createdAt) }))
    .filter(c => c.sessions.length > 1 && (!c.deletedAt || ticked.has(comboKey(c.ids))))
    // It follows its sessions when they were all archived or brought back one by one
    .map(c => { const away = c.sessions.filter(s => s.archivedAt); return { ...c, archivedAt: !away.length ? null : away.length === c.sessions.length ? Math.max(...away.map(s => s.archivedAt)) : c.archivedAt }; })
    .map(c => ({ ...c, title: c.name || (c.sessions.length > 3 ? `${c.sessions.length} sessions` : c.sessions.map(s => s.name).join(' + ')) }))
    .sort((a, b) => b.createdAt - a.createdAt);
}
const findCombo = ids => allCombos().find(c => c.id === comboId(ids));
const viewedCombo = () => route.view === 'combine' ? findCombo(route.ids) : undefined;

// The changes that set some fields of a combined settlement, creating it if it isn't kept yet
function comboChanges(ids, fields = {}) {
  const path = `live/sessions/${comboId(ids)}`, now = Date.now();
  if (!store.live.sessions[comboId(ids)]) return { [path]: { kind: 'combined', name: '', sessions: comboKey(ids).split(','), createdAt: now, updatedAt: now, ...fields } };
  return Object.fromEntries(Object.entries({ deletedAt: null, ...fields }).map(([k, v]) => [`${path}/${k}`, v]));
}

function keepCombo(ids) {
  if (!store.readOnly && !findCombo(ids)) store.write(withLog(comboChanges(ids), 'combined', ids.map(findSession)));
  location.hash = `#/combine/${ids.join(',')}`;
}

function renameCombo(name) {
  const combo = viewedCombo(), sessions = viewedSessions();
  if (name === (combo ? combo.name : '')) return;
  store.write(withLog(comboChanges(route.ids, { name }), 'renamed', sessions, { added: [`Name: ${name || 'none'}`], removed: [`Name: ${(combo && combo.name) || 'none'}`] }));
}

function deleteCombo(id) {
  const combo = allCombos().find(c => c.id === id);
  if (sharedPayments().some(p => comboKey(p.sessions) === comboKey(combo.ids))) {
    alert(`"${combo.title}" has ticked payments. Undo them first, or archive it instead.`);
    return;
  }
  if (!confirm(`Remove the combined settlement "${combo.title}"? Its sessions stay as they are.`)) return;
  store.write(withLog(comboChanges(combo.ids, { deletedAt: Date.now() }), 'uncombined', combo.sessions));
}

// Sessions plus any others they have been settled together with. Money only adds up when all of them are counted.
function withSettledTogether(sessions) {
  const ids = new Set(sessions.map(s => s.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const p of sharedPayments()) if (p.sessions.some(id => ids.has(id)) && !p.sessions.every(id => ids.has(id))) { p.sessions.forEach(id => ids.add(id)); grew = true; }
  }
  return [...ids].map(findSession).filter(s => s && !s.deletedAt);
}

// ── Archive ─────────────────────────────────────────────────────

const archiveChanges = (sessions, at) => Object.fromEntries(sessions.map(s => [`live/sessions/${s.id}/archivedAt`, at]));

function setArchived({ session, combo }, archived) {
  if (!archived) filter = 'all'; // show it among the open sessions again
  const sessions = combo ? combo.sessions : [session], at = archived ? Date.now() : null;
  if (archived) {
    const left = buildPlan(withSettledTogether(sessions), allPayments()).left, what = combo ? combo.title : session.name;
    if (left && !confirm(`${money(left)} is still to be paid in "${what}". Archive it anyway? You can bring it back later.`)) return;
  }
  store.write(withLog({ ...archiveChanges(sessions, at), ...(combo ? comboChanges(combo.ids, { archivedAt: at }) : {}) }, archived ? 'archived' : 'unarchived', sessions));
  toast(archived ? 'Moved to Archived. Find it on the home screen.' : 'Back with your open sessions.');
}

// "All settled": everything left is marked as paid, and it all moves to Archived
function settleEverything() {
  const sessions = viewedSessions(), combined = route.view === 'combine', plan = buildPlan(sessions, allPayments());
  const many = combined ? `these ${sessions.length} sessions` : 'this session';
  if (plan.remaining.length && !confirm(`Mark ${plan.remaining.length === 1 ? 'the last payment' : `all ${plan.remaining.length} payments`} (${money(plan.left)}) as paid and move ${many} to Archived?`)) return;
  const at = Date.now(), ids = sessions.map(s => s.id), changes = {};
  for (const t of plan.remaining) changes[`live/payments/${paymentId(ids, t.from, t.to, t.amt)}`] = { from: t.from, to: t.to, amt: t.amt, at, sessions: ids };
  store.write(withLog({ ...changes, ...archiveChanges(sessions, at), ...(combined ? comboChanges(ids, { archivedAt: at }) : {}) },
    plan.remaining.length ? 'settled' : 'archived', sessions, { added: plan.remaining.map(t => `${t.from} paid ${t.to} ₹${t.amt.toFixed(2)}`) }));
  toast('All settled and moved to Archived. Find it on the home screen.');
  if (!calm()) coinShower(document.querySelector('.settle-card') || document.body);
}

// Archived things can be looked at and shared, but not changed until they're brought back
function isLocked() {
  if (store.readOnly) return true;
  if (route.view === 'session') return !!(findSession(route.ids[0]) || {}).archivedAt;
  if (route.view === 'combine') return !!(viewedCombo() || {}).archivedAt || viewedSessions().every(s => s.archivedAt);
  return false;
}

function archivedBannerHTML(at, kind, id) {
  return `<div class="archived-banner"><span>Archived${at ? ` on ${new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. You can look and download, but not change anything.</span>
    ${store.readOnly ? '' : `<button class="quiet-btn" data-act="unarchive-${kind}" data-id="${esc(id)}">Bring back</button>`}</div>`;
}
