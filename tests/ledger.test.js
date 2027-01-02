// Run with: node --test
// Tests ticking payments off and combining sessions (js/core/ledger.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const script = ['utils', 'settlement', 'ledger']
  .map(f => fs.readFileSync(path.join(__dirname, '..', 'js/core', `${f}.js`), 'utf8')).join('\n');
const app = new Function(`${script}\nreturn { normaliseData, buildPlan, sessionBalance, describeChange };`)();

let seed = 7;
const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const session = (id, members, groups, extra = {}) => ({ id, name: id, data: app.normaliseData({ members, groups, ...extra }) });
const group = (name, amt, participants) => ({ payments: [{ name, amt }], participants });
const tick = (t, sessions) => ({ id: 't' + rnd(1e9), from: t.from, to: t.to, amt: t.amt, sessions });
const key = t => `${t.from}>${t.to}:${t.amt.toFixed(2)}`;

// Paying everything in the plan must bring everyone to exactly zero
function assertSettles(sessions, payments) {
  const plan = app.buildPlan(sessions, payments), left = {};
  const add = (n, v) => { n = n.toLowerCase(); left[n] = (left[n] || 0) + v; };
  for (const s of sessions) { const b = app.sessionBalance(s.data); for (const n in b) add(n, b[n]); }
  for (const t of [...plan.paid, ...plan.remaining]) { add(t.from, Math.round(t.amt * 100)); add(t.to, -Math.round(t.amt * 100)); }
  for (const n in left) assert.equal(left[n], 0, n);
  return plan;
}

test('ticking a row removes only that row', () => {
  const s = session('a', 'A B C D E', [group('A', 501.37, ['A', 'B', 'C']), group('D', 777.77, ['B', 'C', 'E'])]);
  const before = app.buildPlan([s], []).remaining;
  for (const row of before) {
    const after = app.buildPlan([s], [tick(row, ['a'])]).remaining;
    assert.deepEqual(after.map(key), before.filter(t => t !== row).map(key));
  }
});

test('an undone payment stops counting', () => {
  const s = session('a', 'A B', [group('A', 100, ['A', 'B'])]);
  const p = { id: 'p', from: 'B', to: 'A', amt: 50, sessions: ['a'] };
  assert.equal(app.buildPlan([s], [p]).left, 0);
  assert.equal(app.buildPlan([s], [{ ...p, undoneAt: 1 }]).left, 50);
});

test('overpaying after an edit makes the receiver pay back', () => {
  const s = session('a', 'A B', [group('A', 60, ['A', 'B'])]); // was 100 when B paid 50
  const plan = assertSettles([s], [{ id: 'p', from: 'B', to: 'A', amt: 50, sessions: ['a'] }]);
  assert.deepEqual(plan.remaining.map(key), ['A>B:20.00']);
});

test('combining matches names ignoring capitals and nets debts between sessions', () => {
  const a = session('a', 'Saloni Ram', [group('Saloni', 100, ['Saloni', 'Ram'])]);
  const b = session('b', 'ram saloni', [group('ram', 100, ['ram', 'saloni'])]);
  assert.deepEqual(app.buildPlan([a, b], []).remaining, []);
});

test('a combined payment counts only where all its sessions are included', () => {
  const s = ['a', 'b', 'c'].map(id => session(id, 'A B', [group('A', 100, ['A', 'B'])]));
  const p = { id: 'p', from: 'B', to: 'A', amt: 100, sessions: ['a', 'b'] };
  assert.equal(app.buildPlan(s.slice(0, 2), [p]).left, 0);
  assert.equal(app.buildPlan(s, [p]).left, 50);
  for (const some of [[s[0]], [s[0], s[2]]]) assert.deepEqual(app.buildPlan(some, [p]).notCounted.map(x => x.id), ['p']);
  assert.deepEqual(app.buildPlan([s[2]], [p]).notCounted, []);
});

test('a session with invalid entries is reported, not miscounted', () => {
  const bad = session('bad', 'A B', [group('A', 100, [])]), good = session('good', 'A B', [group('A', 100, ['A', 'B'])]);
  const plan = app.buildPlan([bad, good], []);
  assert.equal(plan.problems.length, 1);
  assert.equal(plan.left, 50);
});

test('sessions saved with spaces between names keep the same people', () => {
  const old = app.normaliseData({ members: 'Saloni Ram{Saloni Aman}, Aman' });
  assert.equal(old.members, 'Saloni, Ram{Saloni, Aman}, Aman');
  assert.deepEqual(app.normaliseData(old), old); // converting again changes nothing
  assert.equal(app.normaliseData({ names: 'commas', members: 'Clark Kent, Ram' }).members, 'Clark Kent, Ram');
  const full = (a, b) => ({ id: 's', name: 's', data: app.normaliseData({ names: 'commas', members: `${a}, ${b}`, groups: [group(a, 100, [a, b])], restrictions: [] }) });
  assert.deepEqual(app.buildPlan([full('Clark Kent', 'Bruce Wayne')], []).remaining.map(key), ['Bruce Wayne>Clark Kent:50.00']);
});

test('groups get a date, and dues added in a group stay linked to it', () => {
  const old = app.normaliseData({ members: 'A B', groups: [{ participants: ['A'], payments: [{ name: 'A', amt: 1, date: '2027-01-03' }, { name: 'A', amt: 1, date: '2027-01-02' }, { name: 'B', amt: 1, date: '2027-01-02' }] }] });
  assert.equal(old.groups[0].date, '2027-01-02');
  assert.equal(app.normaliseData({ groups: [{ date: '', payments: [{ name: 'A', amt: 1, date: '2027-01-02' }] }] }).groups[0].date, '');
  const due = { from: 'A', to: 'B', amt: 30 }, groups = [group('A', 100, ['A', 'B'])];
  const [inside, outside] = [{ ...due, group: 0 }, due].map(d => session('a', 'A B', groups, { debts: [d] }));
  assert.equal(inside.data.debts[0].group, 0);
  assert.equal('group' in outside.data.debts[0], false);
  assert.deepEqual(app.buildPlan([inside], []).remaining, app.buildPlan([outside], []).remaining); // same money either way
});

test('the log describes exactly what changed', () => {
  const a = session('a', 'A B', [group('A', 100, ['A', 'B'])]).data, b = session('a', 'A B', [group('A', 120, ['A', 'B'])]).data;
  assert.deepEqual(app.describeChange(a, b), { added: ['Group 1: A paid ₹120.00'], removed: ['Group 1: A paid ₹100.00'] });
  assert.deepEqual(app.describeChange(a, a), { added: [], removed: [] });
});

test('a guardian added later takes over only what is still unpaid', () => {
  const s = session('a', 'A{B} B C', [group('C', 200, ['A', 'C'])]); // A owed 100 and had paid 30
  const plan = app.buildPlan([s], [{ id: 'p', from: 'A', to: 'C', amt: 30, sessions: ['a'] }]);
  assert.deepEqual(plan.remaining.map(key), ['B>C:70.00']);
});

test('payments are never rerouted through someone who has a guardian', () => {
  const s = session('a', 'A{B} B D E', [group('E', 200, ['D', 'E'])], { restrictions: [{ from: 'D', to: 'E' }] });
  assert.deepEqual(app.buildPlan([s], []).remaining.map(key), ['D>B:100.00', 'B>E:100.00']);
});

test('random sessions, ticks, part payments, edits and combinations always settle exactly', () => {
  const names = ['A', 'B', 'C', 'D', 'E'];
  const some = () => { const x = names.filter(() => rnd(2)); return x.length ? x : ['A']; };
  const random = id => session(id, { s1: 'A{B} B C D E', s2: 'A B{C,D} C D E', s3: 'A B C D E' }[id],
    Array.from({ length: 1 + rnd(3) }, () => group(names[rnd(5)], rnd(99999) / 100, some())),
    { restrictions: rnd(2) ? [{ from: 'D', to: 'E' }] : [] });
  for (let run = 0; run < 1500; run++) {
    const sessions = ['s1', 's2', 's3'].map(random), payments = [];
    for (let step = 0; step < 6; step++) {
      const view = sessions.filter(() => rnd(3)); if (!view.length) view.push(sessions[0]);
      const plan = assertSettles(view, payments);
      if (plan.remaining.length) {
        const t = plan.remaining[rnd(plan.remaining.length)];
        payments.push(tick({ ...t, amt: rnd(2) ? t.amt : Math.max(1, Math.floor(t.amt * 50)) / 100 }, view.map(s => s.id)));
        assertSettles(view, payments);
      }
      if (!rnd(4)) { const i = rnd(3); sessions[i] = random(sessions[i].id); }
    }
  }
});

// ── Strict dues ─────────────────────────────────────────────────

const due = (from, to, amt, strict) => ({ from, to, amt, ...(strict ? { strict: true } : {}) });

test('a strict due is paid directly while the rest is simplified', () => {
  const chain = strict => session('a', 'A, B, C', [], { names: 'commas', debts: [due('A', 'B', 100, strict), due('B', 'C', 100)] });
  assert.deepEqual(app.buildPlan([chain(false)], []).remaining.map(key), ['A>C:100.00']);
  assert.deepEqual(assertSettles([chain(true)], []).remaining.map(key).sort(), ['A>B:100.00', 'B>C:100.00']);
});

test('a strict due ignores guardians and blocked payments, and is not cancelled out', () => {
  const s = session('a', 'A{C}, B, C', [], { names: 'commas', debts: [due('A', 'B', 100, true), due('B', 'A', 40)], restrictions: [{ from: 'A', to: 'B' }] });
  const rows = assertSettles([s], []).remaining;
  assert.deepEqual(rows.map(key).sort(), ['A>B:100.00', 'B>C:40.00']);
  assert.ok(!rows.some(r => r.blocked));
});

test('a strict due joins another payment between the same two people, and is covered first', () => {
  const s = session('a', 'A, B', [], { names: 'commas', debts: [due('A', 'B', 100, true), due('A', 'B', 50)] });
  const row = app.buildPlan([s], []).remaining;
  assert.deepEqual(row, [{ from: 'A', to: 'B', amt: 150, strict: 100 }]);
  assert.deepEqual(app.buildPlan([s], [tick({ from: 'A', to: 'B', amt: 30 }, ['a'])]).remaining, [{ from: 'A', to: 'B', amt: 120, strict: 70 }]);
  const paid = { ...s, data: { ...s.data, paid: [due('A', 'B', 100)] } };
  assert.deepEqual(app.buildPlan([paid], []).remaining, [{ from: 'A', to: 'B', amt: 50 }]);
});

test('strict dues always reach exactly the right person, in any mix of sessions, ticks and edits', () => {
  const names = ['A', 'B', 'C', 'D', 'E'], other = n => names.filter(x => x !== n)[rnd(4)];
  for (let i = 0; i < 400; i++) {
    const make = id => session(id, rnd(3) ? names.join(', ') : 'A{B}, B, C, D, E', [group(names[rnd(5)], 1 + rnd(90000) / 100, names.filter(() => rnd(2)).concat('A').slice(0, 5).filter((x, j, l) => l.indexOf(x) === j))],
      { names: 'commas', debts: Array.from({ length: rnd(5) }, () => { const f = names[rnd(5)]; return due(f, other(f), 1 + rnd(30000) / 100, rnd(2)); }), paid: rnd(2) ? [due('C', 'D', 1 + rnd(9000) / 100)] : [] });
    const sessions = rnd(2) ? [make('a')] : [make('a'), make('b')], ids = sessions.map(s => s.id), payments = [];
    for (let step = 0; step < 4; step++) {
      const plan = assertSettles(sessions, payments), direct = {};
      const sent = (from, to, list) => list.filter(t => t.from === from && t.to === to).reduce((a, t) => a + Math.round(t.amt * 100), 0);
      for (const s of sessions) for (const d of s.data.debts) if (d.strict) direct[d.from + d.to] = (direct[d.from + d.to] || 0) + Math.round(d.amt * 100);
      for (const k in direct) {
        const before = sessions.flatMap(s => s.data.paid);
        assert.ok(sent(k[0], k[1], [...plan.remaining, ...plan.paid, ...before]) >= direct[k], `${k} gets all of it directly`);
      }
      assert.ok(new Set(plan.remaining.map(t => t.from + t.to)).size === plan.remaining.length, 'one row per pair');
      if (!plan.remaining.length) break;
      const t = plan.remaining[rnd(plan.remaining.length)];
      payments.push(tick({ ...t, amt: rnd(2) ? t.amt : Math.max(0.01, Math.round(t.amt * 50) / 100) }, ids));
      if (step === 1) { const d = sessions[0].data.debts[0]; if (d) d.amt += 10; } // edited after ticking
    }
  }
});
