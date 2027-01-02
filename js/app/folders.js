// Folders on the home screen. Each folder is a small home screen of its own: its sessions are counted and
// combined with each other, never with sessions outside it.
//
// A folder is stored next to the sessions, as an entry with kind "folder", so the existing Firebase rules
// cover it. Each session says which folder it's in.

const allFolders = () => Object.entries(store.live.sessions).filter(([, f]) => f.kind === 'folder' && !f.deletedAt)
  .map(([id, f]) => ({ ...f, id, name: f.name || 'Untitled folder' })).sort((a, b) => b.createdAt - a.createdAt);
const findFolder = id => allFolders().find(f => f.id === id);
const folderOf = session => session.folder && findFolder(session.folder) ? session.folder : ''; // '' means not in a folder
const inFolder = (sessions, id = route.folder || '') => sessions.filter(s => folderOf(s) === id);
const apart = sessions => new Set(sessions.map(folderOf)).size > 1;

// Everything ticked off together has to stay together, wherever it is
const comboHidden = combo => apart(combo.sessions) && !sharedPayments().some(p => comboKey(p.sessions) === comboKey(combo.ids));

// The link back to the list a session or combined settlement came from
function backTo(sessions) {
  const folder = sessions.length && !apart(sessions) && findFolder(sessions[0].folder);
  return folder ? { href: `#/folder/${folder.id}`, text: folder.name } : { href: '#/', text: 'All sessions' };
}
const backHTML = sessions => { const b = backTo(sessions); return `<a href="${esc(b.href)}" class="back-link">${esc(b.text)}</a>`; };

// ── Changing folders ────────────────────────────────────────────

const moveChanges = (sessions, folder) => Object.fromEntries(sessions.map(s => [`live/sessions/${s.id}/folder`, folder || null]));

// The sessions that have to move for these to move, once that's confirmed. Null if it was cancelled.
function confirmMove(sessions, folder) {
  const ids = new Set(sessions.map(s => s.id)), all = withSettledTogether(sessions).filter(s => ids.has(s.id) || folderOf(s) !== folder);
  const along = all.filter(s => !ids.has(s.id)), moving = new Set(all.map(s => s.id)), lines = [];
  if (along.length) lines.push(`${along.map(s => `"${s.name}"`).join(', ')} will move too, because payments were ticked off for these sessions together.`);
  const after = s => moving.has(s.id) ? folder : folderOf(s);
  const split = allCombos().filter(c => !apart(c.sessions) && new Set(c.sessions.map(after)).size > 1);
  if (split.length) lines.push(`${split.map(c => `"${c.title}"`).join(', ')} won't be shown while its sessions are in different places.`);
  return !lines.length || confirm(`${lines.join('\n\n')}\n\nMove anyway?`) ? all : null;
}

function createFolder(name, sessions) {
  const moving = confirmMove(sessions, 'new');
  if (!moving) return false;
  const id = `f${timeId()}`, now = Date.now();
  store.write(withLog({ [`live/sessions/${id}`]: { kind: 'folder', name, createdAt: now, updatedAt: now }, ...moveChanges(moving, id) },
    'folder-created', [{ id }, ...moving], { names: [name], added: moving.map(s => `Session: ${s.name}`) }));
  location.hash = `#/folder/${id}`;
  return true;
}

function moveTo(sessions, folder) {
  const moving = (confirmMove(sessions, folder) || []).filter(s => folderOf(s) !== folder);
  if (!moving.length) return false;
  const label = id => `Folder: ${id ? findFolder(id).name : 'none'}`;
  store.write(withLog(moveChanges(moving, folder), 'moved', moving, { removed: [...new Set(moving.map(folderOf))].map(label), added: [label(folder)] }));
  toast(folder ? `Moved to ${findFolder(folder).name}.` : 'Moved out of the folder.');
  return true;
}

function renameFolder(input) {
  const folder = findFolder(route.folder), name = input.value.trim();
  if (!folder || !name || name === folder.name) { input.value = folder ? folder.name : ''; return; }
  store.write(withLog({ [`live/sessions/${folder.id}/name`]: name }, 'folder-renamed', [{ id: folder.id, name }], { added: [`Name: ${name}`], removed: [`Name: ${folder.name}`] }));
}

function deleteFolder() {
  const folder = findFolder(route.folder), inside = allSessions().filter(s => s.folder === folder.id), kept = inside.filter(s => !s.deletedAt).length;
  if (!confirm(`Remove the folder "${folder.name}"? ${kept ? `Nothing is deleted. ${count(kept, 'session goes', 'sessions go')} back to the home screen.` : 'It has no sessions.'}`)) return;
  store.write(withLog({ [`live/sessions/${folder.id}/deletedAt`]: Date.now(), ...moveChanges(inside, '') }, 'folder-deleted', [folder, ...inside], { names: [folder.name] }));
  location.hash = '#/';
}

// ── The window for making a folder, adding to it, or moving a session ─

let folderForm = null; // what happens on submit: { kind: 'new' | 'add' | 'move', session }

function openFolderForm(kind, session) {
  folderForm = { kind, session };
  const loose = inFolder(activeSessions(), ''), now = session && folderOf(session);
  const row = (type, value, label, attrs = '') => `<label class="pick-row"><input type="${type}" name="folderChoice" value="${esc(value)}" ${attrs}> <span>${esc(label)}</span></label>`;
  const nameField = `<input id="folderNewName" maxlength="100" placeholder="Goa trip" aria-label="Folder name">`;
  $('folderTitle').textContent = kind === 'new' ? 'New folder' : kind === 'add' ? `Add sessions to ${findFolder(route.folder).name}` : `Move ${session.name}`;
  $('folderFields').innerHTML = kind === 'move'
    ? `${row('radio', '', 'Home screen, not in a folder', now ? '' : 'checked')}${allFolders().map(f => row('radio', f.id, f.name, f.id === now ? 'checked' : '')).join('')}${row('radio', 'new', 'New folder')}<div id="folderNewRow" hidden>${nameField}</div>`
    : `${kind === 'new' ? `<label for="folderNewName">Name</label>${nameField}` : ''}
      ${loose.length ? `<p>${kind === 'new' ? 'Sessions to put in it. You can add more later.' : 'Sessions that are not in a folder yet.'}</p>${loose.map(s => row('checkbox', s.id, s.name)).join('')}` : kind === 'add' ? '<p>Every open session is already in a folder. Use Move on a session to bring it here.</p>' : ''}`;
  $('folderError').textContent = '';
  $('folderSubmit').textContent = { new: 'Create folder', add: 'Add', move: 'Move' }[kind];
  $('folderSubmit').hidden = kind === 'add' && !loose.length;
  $('folderDialog').showModal();
  if (kind === 'new') $('folderNewName').focus();
}

document.addEventListener('change', e => {
  if (e.target.name !== 'folderChoice' || folderForm.kind !== 'move' || e.target.type !== 'radio') return;
  $('folderNewRow').hidden = e.target.value !== 'new';
  if (e.target.value === 'new') $('folderNewName').focus();
});

document.addEventListener('submit', e => {
  if (e.target.id !== 'folderForm') return;
  e.preventDefault();
  const { kind, session } = folderForm, chosen = [...$('folderForm').querySelectorAll('[name=folderChoice]:checked')].map(x => x.value);
  const sessions = (kind === 'move' ? [session.id] : chosen).map(findSession).filter(Boolean), making = kind === 'new' || chosen[0] === 'new';
  const name = making ? $('folderNewName').value.trim() : '';
  $('folderError').textContent = making && !name ? 'Give the folder a name.' : kind === 'add' && !sessions.length ? 'Pick at least one session.' : '';
  if ($('folderError').textContent) return;
  const target = kind === 'add' ? route.folder : chosen[0];
  if (kind === 'move' && !making && target === folderOf(sessions[0])) { $('folderDialog').close(); return; } // already there
  if (making ? createFolder(name, sessions) : moveTo(sessions, target)) $('folderDialog').close();
});
