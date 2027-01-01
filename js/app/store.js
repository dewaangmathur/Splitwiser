// Saves to Firebase Realtime Database through its REST API (no SDK or API key needed).
//
//   spaces/<spaceId>/live/sessions/<id>   name, description, data, createdAt, updatedAt, rev, deletedAt
//                                         archivedAt, or kind "combined" with a list of session ids
//   spaces/<spaceId>/live/payments/<id>   from, to, amt, at, sessions, note, undoneAt
//   spaces/<spaceId>/logs/<id>            everything that happened, never deleted
//
// A space is one person's set of sessions. Its long random id is what keeps it private.

const DB_URL = 'https://splitwiser-bfa89-default-rtdb.firebaseio.com';

// Keys saved in the browser keep the app's first name, "fairsplit". Renaming them would lose everyone's sessions.
const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: keep going without it */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* same */ } },
  keys() { try { return Object.keys(localStorage); } catch { return []; } }
};

function randomId(length = 24) {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 characters, none easily confused
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), b => chars[b % 32]).join('');
}
const timeId = () => Date.now().toString(36).padStart(9, '0') + randomId(8); // sorts by time

function setPath(tree, path, value) {
  const keys = path.split('/').filter(Boolean), last = keys.pop();
  let node = tree;
  for (const k of keys) { if (typeof node[k] !== 'object' || node[k] === null) node[k] = {}; node = node[k]; }
  if (value === null) delete node[last]; else node[last] = value;
}

const store = {
  spaceId: '', readOnly: false, loaded: false, status: 'connecting',
  heard: [], // places the server has told us about since our last save was sent
  server: {}, queue: [], live: { sessions: {}, payments: {} },
  onChange() {}, onStatus() {},

  open(spaceId, readOnly) {
    this.spaceId = spaceId;
    this.readOnly = readOnly;
    if (!readOnly) this.restoreQueue();
    this.refresh();
    this.connect();
    this.flush();
  },

  url(path, query = '') { return `${DB_URL}/spaces/${this.spaceId}/${path}.json${query}`; },

  setStatus(status) { if (status !== this.status) { this.status = status; this.onStatus(status); } },

  // What the page shows = what the server has + our changes that are still on their way
  refresh() {
    const root = { live: structuredClone(this.server) };
    for (const change of this.queue) for (const path in change) if (path.startsWith('live/')) setPath(root, path, structuredClone(change[path]));
    this.live = { sessions: (root.live || {}).sessions || {}, payments: (root.live || {}).payments || {} };
    this.onChange();
  },

  connect() {
    const source = new EventSource(this.url('live'));
    const receive = merge => e => {
      const { path, data } = JSON.parse(e.data);
      for (const p of merge ? Object.keys(data).map(k => `${path}/${k}`) : [path]) this.heard.push(`/live${p}/`.replace(/\/+/g, '/'));
      if (merge) for (const k in data) setPath(this.server, `${path}/${k}`, data[k]);
      else if (path === '/') this.server = data || {};
      else setPath(this.server, path, data);
      this.loaded = true;
      if (!this.queue.length) this.setStatus('saved');
      this.refresh();
    };
    source.addEventListener('put', receive(false));
    source.addEventListener('patch', receive(true));
    source.addEventListener('cancel', () => { source.close(); this.setStatus('refused'); });
    source.onerror = () => {
      source.close();
      fetch(this.url('live', '?shallow=true')).then(r => this.setStatus(r.status === 401 || r.status === 403 ? 'refused' : 'offline'), () => this.setStatus('offline'));
      setTimeout(() => this.connect(), 5000);
    };
  },

  // changes: { 'live/sessions/abc/name': 'Goa', ... }. All of it is saved, or none of it.
  write(changes) {
    if (this.readOnly) return;
    this.queue.push(changes);
    this.persistQueue();
    this.setStatus('saving');
    this.refresh();
    this.flush();
  },

  async flush() {
    if (this.flushing) return;
    this.flushing = true;
    clearTimeout(this.retry);
    while (this.queue.length) {
      const change = this.queue[0];
      let problem = '';
      this.heard = [];
      try {
        const body = JSON.stringify(change);
        // keepalive lets a small save finish even if the tab is being closed
        const r = await fetch(`${DB_URL}/spaces/${this.spaceId}.json?print=silent`, { method: 'PATCH', body, keepalive: body.length < 30000 });
        if (!r.ok) problem = r.status < 500 && r.status !== 429 ? 'refused' : 'offline';
      } catch { problem = 'offline'; }
      if (problem) {
        this.setStatus(problem);
        this.persistQueue();
        this.retry = setTimeout(() => this.flush(), 5000);
        break;
      }
      const root = { live: this.server };
      for (const path in change) {
        // If the live connection already covered this place, what it said is at least as new as our save
        const told = this.heard.some(h => `/${path}/`.startsWith(h) || h.startsWith(`/${path}/`));
        if (path.startsWith('live/') && !told) setPath(root, path, structuredClone(change[path]));
      }
      this.queue.shift();
      this.persistQueue();
      if (!this.queue.length) this.setStatus('saved');
      this.refresh();
    }
    this.flushing = false;
  },

  // Unsent changes survive a reload or a closed tab. Each tab keeps its own list.
  persistQueue() {
    const key = `fairsplit.unsent.${this.spaceId}.${this.tabId}`;
    if (this.queue.length) local.set(key, JSON.stringify({ at: Date.now(), queue: this.queue })); else local.remove(key);
  },
  restoreQueue() {
    try { this.tabId = sessionStorage.getItem('fairsplit.tab') || ''; } catch { this.tabId = ''; }
    if (!this.tabId) { this.tabId = randomId(8); try { sessionStorage.setItem('fairsplit.tab', this.tabId); } catch { /* fine */ } }
    const prefix = `fairsplit.unsent.${this.spaceId}.`;
    for (const key of local.keys().filter(k => k.startsWith(prefix)).sort()) {
      try {
        const saved = JSON.parse(local.get(key));
        // A tab that is still open and retrying updates its time every few seconds
        if (key !== prefix + this.tabId && Date.now() - saved.at < 60000) continue;
        this.queue.push(...saved.queue);
        local.remove(key);
      } catch { /* unreadable entry */ }
    }
    this.persistQueue();
  },

  async readLogs() {
    const r = await fetch(this.url('logs', '?orderBy=%22%24key%22&limitToLast=500'));
    if (!r.ok) throw new Error(`Firebase answered ${r.status}`);
    return Object.entries(await r.json() || {}).sort(([a], [b]) => (a < b ? 1 : -1)).map(([id, v]) => ({ id, ...v }));
  }
};
