// Pure functions: turn saved sessions and ticked payments into "who pays whom".
// Uses the settlement maths in settlement.js. Nothing here touches the page or the network.

const asList = v => Array.isArray(v) ? v.filter(x => x != null) : Object.values(v || {});

// Firebase drops empty lists and empty objects, so fill the gaps when reading
// Sessions saved before names could have spaces separated them with spaces or commas.
// Put commas between those, so "Ram Aman" stays two people.
function namesWithCommas(text) {
  return [...text.matchAll(/([^\s,{}]+)(?:\s*\{([^{}]*)\})?/g)]
    .map(([, name, inner]) => { const g = (inner || '').split(/[\s,]+/).filter(Boolean); return g.length ? `${name}{${g.join(', ')}}` : name; }).join(', ');
}

// Groups saved before they had a date of their own get the one most of their payments have
function usualDate(payments) {
  const dates = payments.map(p => p.date || ''), count = d => dates.filter(x => x === d).length;
  return dates.reduce((best, d) => count(d) > count(best) ? d : best, dates[0] || '');
}

function normaliseData(d) {
  d = d || {};
  const transfer = t => ({ from: t.from || '', to: t.to || '', amt: +t.amt || 0, desc: t.desc || '', date: t.date || '', ...(Number.isInteger(t.group) ? { group: t.group } : {}), ...(t.strict ? { strict: true } : {}) });
  return {
    names: 'commas', // how `members` is written; missing in older sessions
    members: d.names === 'commas' ? d.members || '' : namesWithCommas(d.members || ''),
    tripDate: d.tripDate || '',
    groups: asList(d.groups).map(g => ({
      name: g.name || '',
      date: g.date != null ? g.date : usualDate(asList(g.payments)),
      payments: asList(g.payments).map(p => ({ name: p.name || '', amt: +p.amt || 0, desc: p.desc || '', date: p.date || '' })),
      participants: asList(g.participants)
    })),
    debts: asList(d.debts).map(transfer),
    paid: asList(d.paid).map(transfer),
    restrictions: asList(d.restrictions).map(r => ({ from: r.from, to: r.to }))
  };
}

const groupLabel = (g, i) => g.name || `Group ${i + 1}`;

function parsePeople(data) {
  const parsed = parseMembersInput(data.members);
  return { members: parsed.members, guardianMap: validateGuardians(parsed.members, parsed.rawGuardianMap).guardianMap };
}

const sessionProblems = data => findInputProblems(data.groups, data.debts, data.paid);

// ── Strict dues: paid by exactly that person, to exactly that person ──
// They stay out of the maths that shortens payments, and no guardian takes them over.
// Kept as a Map of "from, to" (see restrictionKey) to paise.

function addStrict(strict, from, to, paise) { if (paise && from !== to) strict.set(restrictionKey(from, to), (strict.get(restrictionKey(from, to)) || 0) + paise); }

// Money from the same person to the same person covers their strict due first. Returns what's left of it.
function payStrict(strict, from, to, paise) {
  const key = restrictionKey(from, to), due = strict.get(key) || 0, used = Math.min(due, paise);
  if (used === due) strict.delete(key); else strict.set(key, due - used);
  return paise - used;
}

// Split a session's entries into strict dues and everything that can be simplified
function setStrictApart(data) {
  const strict = new Map();
  data.debts.forEach(d => { if (d.strict) addStrict(strict, d.from, d.to, toPaise(d.amt)); });
  const paid = data.paid.filter(d => d.amt).map(p => ({ ...p, amt: payStrict(strict, p.from, p.to, toPaise(p.amt)) / 100 })).filter(p => p.amt);
  return { strict, debts: data.debts.filter(d => d.amt && !d.strict), paid };
}

// What's still open in a session, in paise: the balance to simplify (after guardians) and the strict dues
function sessionDues(data, ticks = []) {
  const { members: people, guardianMap: guardians } = parsePeople(data), { strict, debts, paid } = setStrictApart(data);
  const raw = computeBalances(data.groups.filter(g => g.participants.length), debts, paid);
  // Added after rounding, so a tick never changes who carries a leftover paisa
  for (const t of ticks) {
    const rest = payStrict(strict, t.from, t.to, toPaise(t.amt));
    raw[t.from] = (raw[t.from] || 0) + rest; raw[t.to] = (raw[t.to] || 0) - rest;
  }
  return { balance: aggregateWithGuardians(raw, guardians, people).aggBalance, strict };
}

// What each person owes (-) or is due (+) in paise, after guardians and ticked payments
function sessionBalance(data, ticks = []) {
  const { balance, strict } = sessionDues(data, ticks);
  for (const [key, paise] of strict) { const [from, to] = key.split(KEY_SEP); balance[from] = (balance[from] || 0) - paise; balance[to] = (balance[to] || 0) + paise; }
  return balance;
}

// The payments for some dues. A strict due to someone you'd pay anyway becomes one payment, with `strict` saying how much of it is.
function paymentsFor({ balance, strict }, blocked, people) {
  const rows = settleWith(blocked, balance, people), extra = [];
  for (const [key, paise] of strict) {
    const [from, to] = key.split(KEY_SEP), row = rows.find(t => t.from === from && t.to === to);
    if (row) Object.assign(row, { amt: (toPaise(row.amt) + paise) / 100, strict: paise / 100 });
    else extra.push({ from, to, amt: paise / 100, strict: paise / 100 });
  }
  return [...extra, ...rows];
}

// Payments still to be made. While every ticked payment matches the original plan, the other rows
// stay exactly as they were. If the session was edited since, the rest is worked out again.
function remainingPayments(before, after, ticks, blocked, people) {
  const left = paymentsFor(before, blocked, people).map(t => ({ ...t, paise: toPaise(t.amt) }));
  for (const tick of ticks) {
    const row = left.find(t => t.from === tick.from && t.to === tick.to && t.paise >= toPaise(tick.amt));
    if (!row) return paymentsFor(after, blocked, people);
    row.paise -= toPaise(tick.amt);
  }
  return left.filter(t => t.paise > 0).map(({ paise, strict, ...t }) => {
    const due = after.strict.get(restrictionKey(t.from, t.to));
    return { ...t, amt: paise / 100, ...(due ? { strict: due / 100 } : {}) };
  });
}

// Share of costs and money paid towards costs, per person, in rupees
function spending(data) {
  const out = new Map(parsePeople(data).members.map(m => [m, { share: 0, spent: 0 }]));
  const person = n => { if (!out.has(n)) out.set(n, { share: 0, spent: 0 }); return out.get(n); };
  for (const g of data.groups) {
    if (!g.participants.length) continue;
    const total = g.payments.reduce((a, p) => a + p.amt, 0);
    g.payments.forEach(p => { person(p.name).spent += p.amt; });
    g.participants.forEach(p => { person(p).share += total / g.participants.length; });
  }
  return out;
}

const sessionTotal = data => data.groups.filter(g => g.participants.length)
  .reduce((a, g) => a + g.payments.reduce((b, p) => b + p.amt, 0), 0);

// One plan for one or more sessions.
//   sessions: [{ id, name, data }]   payments: [{ id, from, to, amt, sessions: [ids], undoneAt? }]
// A ticked payment belongs to the exact set of sessions it was ticked for. It counts here only if all
// of those sessions are included; otherwise it is reported in `notCounted`.
function buildPlan(sessions, payments) {
  const problems = [];
  const usable = sessions.filter(s => {
    const found = sessionProblems(s.data);
    found.forEach(text => problems.push({ session: s, text }));
    return !found.length;
  });
  const ids = new Set(usable.map(s => s.id));

  // The same person in several sessions is matched by name, ignoring capitals
  const single = sessions.length === 1;
  const names = new Map();
  const canon = n => {
    const key = single ? n : n.toLowerCase();
    if (!names.has(key)) names.set(key, n);
    return names.get(key);
  };
  usable.forEach(s => parsePeople(s.data).members.forEach(canon));

  const active = payments.filter(p => !p.undoneAt);
  const counted = active.filter(p => p.sessions.every(id => ids.has(id)));
  const notCounted = active.filter(p => !counted.includes(p) && p.sessions.some(id => ids.has(id)));
  const isWhole = p => p.sessions.length === ids.size;
  const inSession = (p, s) => p.sessions.length === 1 && p.sessions[0] === s.id;

  const before = { balance: Object.create(null), strict: new Map() }, after = { balance: Object.create(null), strict: new Map() };
  const add = ({ balance }, name, paise) => { balance[canon(name)] = (balance[canon(name)] || 0) + paise; };
  const addDues = (target, dues) => {
    for (const n in dues.balance) add(target, n, dues.balance[n]);
    for (const [key, paise] of dues.strict) addStrict(target.strict, ...key.split(KEY_SEP).map(canon), paise);
  };
  const pay = (target, p) => { const rest = payStrict(target.strict, canon(p.from), canon(p.to), toPaise(p.amt)); add(target, p.from, rest); add(target, p.to, -rest); };
  for (const s of usable) {
    const own = counted.filter(p => inSession(p, s));
    const full = sessionDues(s.data, own);
    addDues(after, full);
    addDues(before, single ? sessionDues(s.data) : full);
  }
  if (!single) counted.filter(p => p.sessions.length > 1).forEach(p => { pay(after, p); if (!isWhole(p)) pay(before, p); });

  const blocked = usable.flatMap(s => s.data.restrictions.map(r => ({ from: canon(r.from), to: canon(r.to) })));
  const people = [...new Set([...names.values()])];
  // Payments can be rerouted through anyone who doesn't have a guardian in every session they're in
  const goBetweens = new Set(usable.flatMap(s => { const p = parsePeople(s.data); return p.members.filter(m => !p.guardianMap[m]).map(canon); }));
  const ticks = counted.filter(p => single || (p.sessions.length > 1 && isWhole(p)))
    .map(p => ({ ...p, from: canon(p.from), to: canon(p.to) }));
  const remaining = remainingPayments(before, after, ticks, blocked, [...goBetweens]);

  const stats = new Map(people.map(n => [n, { name: n, share: 0, spent: 0, pays: [], gets: [], paid: [], received: [] }]));
  const stat = n => { n = canon(n); if (!stats.has(n)) stats.set(n, { name: n, share: 0, spent: 0, pays: [], gets: [], paid: [], received: [] }); return stats.get(n); };
  usable.forEach(s => spending(s.data).forEach((v, n) => { stat(n).share += v.share; stat(n).spent += v.spent; }));
  remaining.forEach(t => { stat(t.from).pays.push(t); stat(t.to).gets.push(t); });
  counted.forEach(p => { stat(p.from).paid.push(p); stat(p.to).received.push(p); });

  return {
    remaining, problems, notCounted,
    paid: counted.map(p => ({ ...p, from: canon(p.from), to: canon(p.to) })),
    people: [...stats.values()],
    total: usable.reduce((a, s) => a + sessionTotal(s.data), 0),
    left: remaining.reduce((a, t) => a + toPaise(t.amt), 0) / 100
  };
}

// Plain-language lines describing a session, used to log exactly what an edit changed
function describeData(data) {
  const lines = [], rupees = n => `₹${(+n).toFixed(2)}`, note = t => (t.desc ? ` for ${t.desc}` : '') + (t.date ? ` (${formatDate(t.date)})` : '');
  if (data.members) lines.push(`Members: ${data.members}`);
  if (data.tripDate) lines.push(`Trip date: ${formatDate(data.tripDate)}`);
  const within = t => data.groups[t.group] ? ` in ${groupLabel(data.groups[t.group], t.group)}` : '';
  data.groups.forEach((g, i) => {
    if (g.date) lines.push(`${groupLabel(g, i)} date: ${formatDate(g.date)}`);
    lines.push(`${groupLabel(g, i)} split between ${g.participants.join(', ') || 'nobody'}`);
    g.payments.forEach(p => { if (p.amt) lines.push(`${groupLabel(g, i)}: ${p.name} paid ${rupees(p.amt)}${note(p)}`); });
  });
  data.debts.forEach(d => { if (d.amt) lines.push(`${d.from} owes ${d.to} ${rupees(d.amt)}${note(d)}${within(d)}${d.strict ? ', strict' : ''}`); });
  data.paid.forEach(d => { if (d.amt) lines.push(`${d.from} already paid ${d.to} ${rupees(d.amt)}${note(d)}${within(d)}`); });
  data.restrictions.forEach(r => lines.push(`${r.from} can't pay ${r.to}`));
  return lines;
}

function describeChange(before, after) {
  const a = describeData(before), b = describeData(after);
  const without = (x, y) => { const rest = [...y]; return x.filter(l => { const i = rest.indexOf(l); if (i < 0) return true; rest.splice(i, 1); return false; }); };
  return { added: without(b, a), removed: without(a, b) };
}
