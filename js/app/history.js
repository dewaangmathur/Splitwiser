// The History screen: everything that happened, newest first, grouped by day.

const LOG_TEXT = { created: 'Session created', edited: 'Edited', deleted: 'Session deleted', restored: 'Session restored', reverted: 'Went back to an earlier version', paid: 'Payment ticked', undone: 'Payment undone', noted: 'Note on a payment', settled: 'All settled and archived', archived: 'Archived', unarchived: 'Brought back from the archive', combined: 'Sessions combined', uncombined: 'Combined settlement removed', renamed: 'Combined settlement renamed', moved: 'Moved', 'folder-created': 'Folder created', 'folder-renamed': 'Folder renamed', 'folder-deleted': 'Folder removed' };
let logs = null, logsError = '';

async function loadLogs() {
  logs = null; logsError = '';
  // Wait for pending saves so the newest entries are included
  for (let i = 0; i < 20 && store.queue.length; i++) await new Promise(r => setTimeout(r, 100));
  try { logs = await store.readLogs(); } catch { logsError = "Couldn't load the history. Check your connection, then open this tab again."; }
  if (route.tab === 'history') render();
}

function dayName(time) {
  const day = d => new Date(d).toDateString(), yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(time) === day(Date.now())) return 'Today';
  if (day(time) === day(yesterday)) return 'Yesterday';
  return new Date(time).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// "Group 1: Ram paid ₹500.00 for Cab" becomes what it's about and its value
function splitLine(line) {
  const m = line.match(/^(.*?) (₹.*)$/) || line.match(/^(.* split between) (.*)$/) || line.match(/^(Members|.* date|Name|Description|Folder|Session): (.*)$/);
  return m ? { label: m[1], value: m[2] } : { label: line, value: '' };
}

// Pair a removed line with an added one about the same thing, so it reads as one change
function listChanges(log) {
  const added = asList(log.added).map(splitLine), rows = [];
  for (const old of asList(log.removed).map(splitLine)) {
    const i = added.findIndex(a => a.value && a.label === old.label);
    if (i < 0) rows.push({ kind: 'removed', ...old });
    else rows.push({ kind: 'changed', label: old.label, before: old.value, value: added.splice(i, 1)[0].value });
  }
  return [...rows, ...added.map(a => ({ kind: 'added', ...a }))];
}

const CHANGE_TEXT = { added: 'Added', removed: 'Removed', changed: 'Changed' };
const changeHTML = c => `<li class="${c.kind}"><span class="change-kind">${CHANGE_TEXT[c.kind]}</span><span class="change-label">${esc(c.label)}</span><span class="change-value">${c.before ? `<del>${esc(c.before)}</del> ` : ''}${esc(c.value)}</span></li>`;

function logEntryHTML(l, sessionId) {
  const changes = listChanges(l), names = asList(l.names).map(esc).join(' + ');
  const combined = asList(l.sessions).length > 1;
  return `<li class="log-entry ${esc(l.type)}">
    <div class="log-head"><strong>${LOG_TEXT[l.type] || esc(l.type)}${!sessionId || combined ? `: ${names}` : ''}</strong>
      <time>${new Date(l.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</time></div>
    ${l.amt ? `<p>${esc(l.from)} to ${esc(l.to)}, <strong>${money(l.amt)}</strong></p>` : ''}
    ${changes.length ? `<ul class="changes">${changes.map(changeHTML).join('')}</ul>` : ''}
    ${sessionId && l.snapshot && !isLocked() ? `<button class="quiet-btn" data-act="revert" data-id="${esc(l.id)}">Go back to this version</button>` : ''}
  </li>`;
}

function historyHTML(sessionId) {
  if (logsError) return `<div class="card empty">${logsError}</div>`;
  if (!logs) return '<div class="card empty">Loading history…</div>';
  const shown = logs.filter(l => !sessionId || asList(l.sessions).includes(sessionId));
  if (!shown.length) return '<div class="card empty">Nothing has happened yet.</div>';
  const days = new Map();
  for (const l of shown) { const d = dayName(l.at); if (!days.has(d)) days.set(d, []); days.get(d).push(l); }
  return [...days].map(([day, list]) => `<h3 class="log-day">${day}</h3><ol class="log">${list.map(l => logEntryHTML(l, sessionId)).join('')}</ol>`).join('');
}
