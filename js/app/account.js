// One name and password for the same sessions on every device. There's no login server: the two are turned
// into a long id (slowly, so guessing is expensive), and the entry stored under that id says which space to
// open. Neither the password nor anything that reveals it is saved or sent.

const LOGIN_KEY = 'fairsplit.login';
const savedLogin = () => { try { return JSON.parse(local.get(LOGIN_KEY)); } catch { return null; } };

async function loginId(name, password) {
  const text = new TextEncoder(), key = await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = text.encode(`splitwiserrr:${name.trim().toLowerCase().replace(/\s+/g, ' ')}`);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, key, 240));
  return Array.from(bits, b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

async function request(path, options) {
  const r = await fetch(`${DB_URL}/spaces/${path}`, options);
  if (!r.ok) throw new Error(`Firebase answered ${r.status}`);
  return r.status === 204 ? null : r.json();
}
const patchSpace = (id, changes) => request(`${id}.json?print=silent`, { method: 'PATCH', body: JSON.stringify(changes) });
const readPointer = async id => ((await request(`${id}/live/sessions/login.json`)) || {}).space || '';
// Kept as an entry of the kind the Firebase rules already allow
const writePointer = (id, space) => patchSpace(id, { 'live/sessions/login': { kind: 'login', name: 'login', createdAt: Date.now(), space } });

async function signIn(name, password) {
  if (openId) saveForm();
  for (let i = 0; i < 50 && store.queue.length; i++) await new Promise(r => setTimeout(r, 100));
  if (store.queue.length || !store.loaded) throw new Error('offline');
  const id = await loginId(name, password), space = await readPointer(id), before = savedLogin();
  const remember = () => local.set(LOGIN_KEY, JSON.stringify({ name: name.trim(), id }));

  if (!space) { // not in use yet: make it open what's on this device
    if (!confirm(before ? `Change the name and password for these sessions? Your other devices stay signed in.`
      : `Nothing is saved under that name and password yet.\n\nSet it up now, with the sessions on this device? If you already set it up on another device, press Cancel and check for typos.`)) return '';
    await writePointer(id, store.spaceId);
    if (before && before.id !== id) await writePointer(before.id, ''); // the old password stops working
    remember();
    return 'Done. Use the same name and password on your other devices.';
  }
  if (space === store.spaceId) { remember(); return 'This device already shows those sessions.'; }

  const own = allSessions().filter(s => !s.deletedAt).length;
  if (own && confirm(`This device has ${count(own, 'session')} of its own. Add ${own === 1 ? 'it' : 'them'} to the sessions you're opening?\n\nOK adds ${own === 1 ? 'it' : 'them'}. Cancel opens without ${own === 1 ? 'it' : 'them'}.`)) {
    const changes = {};
    for (const kind of ['sessions', 'payments']) for (const [k, v] of Object.entries(store.live[kind])) changes[`live/${kind}/${k}`] = v;
    for (const { id: k, ...entry } of await store.readLogs()) changes[`logs/${k}`] = entry;
    await patchSpace(space, changes);
  }
  remember();
  local.set('fairsplit.space', space);
  location.hash = '#/';
  location.reload();
  return 'Opening your sessions…';
}

function signOut() {
  if (!confirm('Sign out on this device? Your sessions stay saved. Sign in with your name and password to see them again.')) return;
  local.remove(LOGIN_KEY);
  local.remove('fairsplit.space');
  location.hash = '#/';
  location.reload();
}

function openDevices() {
  const login = savedLogin();
  $('loginState').textContent = login ? `Signed in as ${login.name}. Type the same name and password on your other devices.` : 'Choose a name and password here, then type the same on your phone or laptop. Both show the same sessions and stay in sync.';
  $('loginName').value = login ? login.name : '';
  $('loginPassword').value = '';
  $('loginError').textContent = '';
  $('loginForm').hidden = !!login;
  $('loginActions').hidden = !login;
  $('linksDialog').showModal();
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('loginName').value, password = $('loginPassword').value, button = $('loginButton'), error = $('loginError');
  error.textContent = !name.trim() ? 'Enter a name.' : password.length < 6 ? 'Use at least 6 characters for the password.' : '';
  if (error.textContent || button.disabled) return;
  button.disabled = true; button.textContent = 'Checking…';
  try {
    const message = await signIn(name, password);
    if (message) { $('linksDialog').close(); toast(message); }
  } catch { error.textContent = "Couldn't reach your saved sessions. Check your connection and try again."; }
  button.disabled = false; button.textContent = 'Continue';
});
