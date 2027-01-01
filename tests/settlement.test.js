// Run with: node --test
// Loads the real script out of index.html and tests its settlement maths.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const app = new Function(`${script}
  return { parseMembersInput, validateGuardians, computeBalances, settle, aggregateWithGuardians, todayISO,
           block: pairs => { restrictions = new Set(pairs.map(([a,b]) => restrictionKey(a,b))); } };`)();

const pay = (name, amt) => ({ name, amt });
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
const simple = ts => ts.map(t => [t.from, t.to, t.amt]);

// Deterministic random numbers, so failures are repeatable
let seed = 1;
const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };

function checkSettles(balance, txns) {
  const left = { ...balance };
  for (const t of txns) {
    assert.ok(t.amt > 0);
    left[t.from] = (left[t.from] || 0) + Math.round(t.amt * 100);
    left[t.to] = (left[t.to] || 0) - Math.round(t.amt * 100);
  }
  for (const p in left) assert.equal(left[p], 0, `${p} not settled`);
}

test('multiple guardians parse with commas and spaces', () => {
  for (const raw of ['aman{saloni,ram}, saloni, ram', 'aman{saloni, ram} saloni ram', 'aman {saloni ram},saloni,ram']) {
    const r = app.parseMembersInput(raw);
    assert.deepEqual(r.members, ['aman', 'saloni', 'ram']);
    assert.deepEqual(r.rawGuardianMap, { aman: ['saloni', 'ram'] });
    assert.equal(r.warnings.length, 0);
  }
});

test('duplicates and unmatched braces give a warning', () => {
  assert.deepEqual(app.parseMembersInput('A A B').members, ['A', 'B']);
  assert.equal(app.parseMembersInput('A A B').warnings.length, 1);
  assert.equal(app.parseMembersInput('A{B, B').warnings.length >= 1, true);
});

test('self-guardians and loops are ignored, chains are kept', () => {
  const g = (m, map) => app.validateGuardians(m, map).guardianMap;
  assert.deepEqual(g(['A', 'B'], { A: ['A'] }), {});
  assert.deepEqual(g(['A', 'B'], { A: ['B'], B: ['A'] }), {});
  assert.deepEqual(g(['A', 'B', 'C'], { B: ['C'], A: ['B'] }), { B: ['C'], A: ['B'] });
});

test('a payer outside the split gets everything back', () => {
  const b = app.computeBalances([{ payments: [pay('A', 300)], participants: ['B', 'C'] }]);
  assert.deepEqual({ ...b }, { A: 30000, B: -15000, C: -15000 });
});

test('guardian chains end at the last guardian in any order', () => {
  app.block([]);
  const { aggBalance } = app.aggregateWithGuardians({ A: -100, B: -50, C: 0, D: 150 }, { B: ['C'], A: ['B'] }, ['A', 'B', 'C', 'D']);
  assert.deepEqual({ ...aggBalance }, { A: 0, B: 0, C: -150, D: 150 });
});

test('blocked payments are rerouted, also after guardian transfer', () => {
  app.block([['A', 'B']]);
  assert.deepEqual(simple(app.settle({ A: -10000, B: 10000 }, ['A', 'B', 'C'])), [['A', 'C', 100], ['C', 'B', 100]]);
  const { aggTransactions } = app.aggregateWithGuardians({ A: 0, B: 10000, C: -10000 }, { C: ['A'] }, ['A', 'B', 'C', 'D']);
  assert.deepEqual(simple(aggTransactions), [['A', 'D', 100], ['D', 'B', 100]]); // not through C, who has a guardian
});

test('an unavoidable blocked payment is flagged', () => {
  app.block([['A', 'B'], ['A', 'C']]);
  const t = app.settle({ A: -10000, B: 10000 }, ['A', 'B', 'C']);
  assert.deepEqual(simple(t), [['A', 'B', 100]]);
  assert.equal(t[0].blocked, true);
});

test('pairings are revised when that avoids a blocked payment', () => {
  // A can pay C or D, B can only pay C. Nobody else may pay anyone.
  const all = ['A', 'B', 'C', 'D'], ok = ['A C', 'A D', 'B C'];
  app.block(all.flatMap(a => all.filter(b => a !== b && !ok.includes(`${a} ${b}`)).map(b => [a, b])));
  const t = app.settle({ A: -10000, B: -9000, C: 10000, D: 9000 }, all);
  assert.ok(!t.some(x => x.blocked));
  checkSettles({ A: -10000, B: -9000, C: 10000, D: 9000 }, t);
});

test('random groups: books balance, everyone settles, blocks are respected', () => {
  for (let run = 0; run < 3000; run++) {
    const n = 2 + rnd(6), all = Array.from({ length: n }, (_, i) => 'P' + i);
    const expenses = Array.from({ length: 1 + rnd(5) }, () => {
      const participants = all.filter(() => rnd(2));
      return { participants: participants.length ? participants : [all[0]],
               payments: Array.from({ length: 1 + rnd(3) }, () => pay(all[rnd(n)], rnd(100000) / 100)) };
    });
    const debts = [{ from: all[0], to: all[1], amt: rnd(5000) / 100 }];
    const b = app.computeBalances(expenses, debts, debts.map(d => ({ ...d, amt: rnd(5000) / 100 })));
    assert.equal(sum(b), 0);

    const blocked = new Set(), density = rnd(10);
    for (const x of all) for (const y of all) if (x !== y && rnd(10) < density) blocked.add(`${x} ${y}`);
    app.block([...blocked].map(k => k.split(' ')));
    const txns = app.settle(b, all);
    checkSettles(b, txns);
    for (const t of txns) assert.equal(blocked.has(`${t.from} ${t.to}`), !!t.blocked);

    // Independent check: if any group of people can't pay out what it owes, and only then, something is flagged
    let feasible = true;
    for (let mask = 1; mask < 1 << n; mask++) {
      const inside = all.filter((_, i) => mask >> i & 1), outside = all.filter((_, i) => !(mask >> i & 1));
      const closed = inside.every(x => outside.every(y => blocked.has(`${x} ${y}`)));
      if (closed && inside.reduce((a, p) => a + (b[p] || 0), 0) < 0) feasible = false;
    }
    assert.equal(txns.some(t => t.blocked), !feasible);

    const map = app.validateGuardians(all, { P0: [all[1 + rnd(n - 1)]], P1: all.filter(() => rnd(2)) }).guardianMap;
    for (const k in map) if (!map[k].length) delete map[k];
    const agg = app.aggregateWithGuardians(b, map, all);
    assert.equal(sum(agg.aggBalance), 0);
    for (const k in map) assert.equal(agg.aggBalance[k] || 0, 0);
    checkSettles(agg.aggBalance, agg.aggTransactions);
  }
});
