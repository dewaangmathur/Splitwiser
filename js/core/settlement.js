// The settlement maths: who owes what, and a short list of payments that settles it.
// Nothing here reads or changes the page.

const KEY_SEP = '\n'; // names can't contain line breaks, so keys are never ambiguous
let restrictions = new Set(); // Set of "A B" meaning A cannot pay B

function restrictionKey(a, b) { return a + KEY_SEP + b; }
function isRestricted(a, b) { return restrictions.has(restrictionKey(a, b)); }

function parseMembersInput(raw) {
  const result = [];
  const rawGuardianMap = {};
  const warnings = [];
  const opens = (raw.match(/\{/g) || []).length, closed = (raw.match(/\{[^{}]*\}/g) || []).length;
  if (opens !== closed || opens !== (raw.match(/\}/g) || []).length) {
    warnings.push('⚠️ Unmatched { or } in the member names — please check the guardian format.');
  }
  // Commas separate names, so a name can have spaces. It can be followed by {guardians}, with commas between them too.
  const tidy = text => text.trim().replace(/\s+/g, ' ');
  for (const [, text, inner] of raw.matchAll(/([^,{}\n]+)(?:\{([^{}]*)\})?/g)) {
    const name = tidy(text);
    if (!name) continue;
    if (result.includes(name)) {
      warnings.push(`⚠️ "${name}" was entered more than once — only the first entry is used. Give people with the same name different labels.`);
      continue;
    }
    result.push(name);
    const guardians = [...new Set((inner || '').split(/[,\n]/).map(tidy).filter(Boolean))];
    if (guardians.length) rawGuardianMap[name] = guardians;
  }
  if (result.length === 1 && result[0].includes(' ')) warnings.push(`Only one person added: "${result[0]}". If these are different people, put commas between them.`);
  return { members: result, rawGuardianMap, warnings };
}

function validateGuardians(members, rawGuardianMap) {
  const memberSet = new Set(members);
  const guardianMap = {};
  const warnings = [];
  for (const [person, guardians] of Object.entries(rawGuardianMap)) {
    const invalid = guardians.filter(g => !memberSet.has(g));
    if (invalid.length) {
      warnings.push(`⚠️ Guardian name(s) [${invalid.join(', ')}] for "${person}" not found in members — treating "${person}" as a normal member.`);
    } else { guardianMap[person] = guardians; }
  }
  // Nobody can end up as their own guardian, directly (A{A}) or in a loop (A{B} B{A}).
  const loops = Object.keys(guardianMap).filter(person => {
    const seen = new Set(), stack = [...guardianMap[person]];
    while (stack.length) {
      const g = stack.pop();
      if (g === person) return true;
      if (!seen.has(g)) { seen.add(g); stack.push(...(guardianMap[g] || [])); }
    }
    return false;
  });
  loops.forEach(person => {
    warnings.push(`⚠️ "${person}" would end up as their own guardian — treating "${person}" as a normal member.`);
    delete guardianMap[person];
  });
  return { guardianMap, warnings };
}

// Anything that would otherwise be dropped or miscounted without the user noticing
function findInputProblems(groups, customDebts, alreadyPaid) {
  const problems=[];
  groups.forEach((g,i) => {
    if (g.payments.some(p=>p.amt<0)) problems.push(`${g.name||`Expense Group #${i+1}`}: amounts can't be negative.`);
    if (!g.participants.length && g.payments.some(p=>p.amt)) problems.push(`${g.name||`Expense Group #${i+1}`}: has a payment but no participants selected.`);
  });
  for (const [label, rows] of [['Custom debt',customDebts],['Already paid',alreadyPaid]]) rows.forEach((r,i) => {
    const where = groups[r.group] ? `${groups[r.group].name||`Expense Group #${r.group+1}`}: ${label.toLowerCase()} entry` : `${label} entry ${i+1}`;
    if (r.amt<0) problems.push(`${where}: amount can't be negative.`);
    if (r.amt && r.from===r.to) problems.push(`${where}: "From" and "To" are both ${r.from}.`);
  });
  return problems;
}

// ── Saving and loading the calculator ───────────────────────────

function computeBalances(expenses, customDebts=[], alreadyPaid=[]) {
  const balance = Object.create(null);
  const add = (p, amt) => { balance[p] = (balance[p] || 0) + amt; };
  expenses.forEach(exp => {
    const total = exp.payments.reduce((acc,p)=>acc+toPaise(p.amt),0);
    exp.payments.forEach(p => add(p.name, toPaise(p.amt))); // the payer need not be a participant
    exp.participants.forEach(p => add(p, -total/exp.participants.length));
  });
  customDebts.forEach(d => { add(d.from, -toPaise(d.amt)); add(d.to, toPaise(d.amt)); });
  alreadyPaid.forEach(ap => { add(ap.from, toPaise(ap.amt)); add(ap.to, -toPaise(ap.amt)); });
  return roundToZeroSum(balance);
}

// Round to whole paise, giving any leftover paise to whoever lost most by rounding
function roundToZeroSum(balance) {
  const rounded = Object.create(null);
  let leftover = 0;
  for (const p in balance) { rounded[p] = Math.round(balance[p]) || 0; leftover -= rounded[p]; }
  const step = Math.sign(leftover);
  Object.keys(balance)
    .sort((a,b) => step * ((balance[b]-rounded[b]) - (balance[a]-rounded[a])))
    .slice(0, Math.abs(leftover))
    .forEach(p => { rounded[p] += step; });
  return rounded;
}

// Settle balances without using blocked payments wherever that is possible.
// Biggest debtor pays biggest creditor; if that is blocked, the shortest allowed route is used.
// (Max-flow with BFS: earlier pairings are revised when that lets everyone settle.)
// Anything that has no allowed route at all comes back marked `blocked: true`.
function settle(balance, allMembers) {
  const byAmount = sign => Object.keys(balance).filter(p=>sign*balance[p]>0).sort((a,b)=>sign*(balance[b]-balance[a]));
  const debtors = byAmount(-1), creditors = byAmount(1);
  const owes = new Map(debtors.map(p=>[p,-balance[p]])), due = new Map(creditors.map(p=>[p,balance[p]]));
  const people = [...new Set([...creditors, ...allMembers, ...debtors])];
  const flow = new Map();
  const get = (a,b) => flow.get(restrictionKey(a,b)) || 0;
  const set = (a,b,amt) => { const k=restrictionKey(a,b); if (amt) flow.set(k,amt); else flow.delete(k); };
  const capacity = (a,b) => isRestricted(a,b) ? get(b,a) : Infinity;
  const push = (a,b,amt) => { const back=Math.min(amt,get(b,a)); set(b,a,get(b,a)-back); set(a,b,get(a,b)+amt-back); };

  const findRoute = start => {
    const queue=[[start]], visited=new Set([start]);
    while (queue.length) {
      const path=queue.shift(), cur=path[path.length-1];
      for (const next of people) {
        if (visited.has(next) || capacity(cur,next)<=0) continue;
        const route=[...path,next];
        if (due.get(next)>0) return route;
        visited.add(next); queue.push(route);
      }
    }
    return null;
  };

  for (const d of debtors) {
    let route;
    while (owes.get(d)>0 && (route=findRoute(d))) {
      const c=route[route.length-1];
      let amt=Math.min(owes.get(d),due.get(c));
      for (let k=0;k<route.length-1;k++) amt=Math.min(amt,capacity(route[k],route[k+1]));
      for (let k=0;k<route.length-1;k++) push(route[k],route[k+1],amt);
      owes.set(d,owes.get(d)-amt); due.set(c,due.get(c)-amt);
    }
  }
  removeCycles(flow);

  // List payments so that a go-between receives money before passing it on
  let pending=[...flow].map(([k,amt])=>{ const [from,to]=k.split(KEY_SEP); return {from,to,amt:amt/100}; });
  const transactions=[];
  while (pending.length) {
    const i=pending.findIndex(t=>!pending.some(o=>o.to===t.from));
    transactions.push(...pending.splice(i,1));
  }
  // No allowed route left for these
  for (const d of debtors) for (const c of creditors) {
    const amt=Math.min(owes.get(d),due.get(c));
    if (amt<=0) continue;
    transactions.push({from:d,to:c,amt:amt/100,blocked:true});
    owes.set(d,owes.get(d)-amt); due.set(c,due.get(c)-amt);
  }
  return transactions;
}

// Drop money that would only travel in a circle
function removeCycles(flow) {
  const findCycle = () => {
    const done=new Set();
    const visit=(node,path)=>{
      if (path.includes(node)) return [...path.slice(path.indexOf(node)),node];
      if (done.has(node)) return null;
      for (const k of flow.keys()) {
        const [from,to]=k.split(KEY_SEP);
        if (from===node) { const c=visit(to,[...path,node]); if (c) return c; }
      }
      done.add(node); return null;
    };
    for (const k of [...flow.keys()]) { const c=visit(k.split(KEY_SEP)[0],[]); if (c) return c; }
    return null;
  };
  let cycle;
  while ((cycle=findCycle())) {
    const keys=cycle.slice(0,-1).map((p,i)=>restrictionKey(p,cycle[i+1]));
    const amt=Math.min(...keys.map(k=>flow.get(k)));
    keys.forEach(k=>{ if (flow.get(k)===amt) flow.delete(k); else flow.set(k,flow.get(k)-amt); });
  }
}

function aggregateWithGuardians(balance, guardianMap, allMembers) {
  const notes = [];
  const agg = Object.assign(Object.create(null), balance);
  // Handle a guardian who is themselves guarded only after everyone they cover
  const todo = new Set(Object.keys(guardianMap));
  while (todo.size) {
    const person = [...todo].find(p => ![...todo].some(q => guardianMap[q].includes(p)));
    todo.delete(person);
    const guardians = guardianMap[person];
    const personBal = agg[person] || 0;
    if (!personBal) { notes.push({type:'info',text:`✅ ${person} was already settled — no transfer needed.`}); continue; }
    const each = Math.trunc(personBal/guardians.length), extra = Math.abs(personBal % guardians.length);
    guardians.forEach((guardian,idx)=>{
      const portion = each + (idx<extra ? Math.sign(personBal) : 0);
      if (!portion) return;
      agg[guardian] = (agg[guardian]||0) + portion;
      const shown = (Math.abs(portion)/100).toFixed(2);
      if(personBal>0) notes.push({type:'credit',text:`💚 ${guardian} receives ₹${shown} on behalf of ${person}`});
      else notes.push({type:'debit',text:`💸 ${guardian} pays ₹${shown} on behalf of ${person}`});
    });
    agg[person]=0;
  }
  // Someone with a guardian doesn't handle money, so payments aren't rerouted through them either
  return { aggTransactions: settle(agg, allMembers.filter(m => !guardianMap[m])), notes, aggBalance: agg };
}

// Settle with a given list of blocked payments instead of the saved ones
function settleWith(blocked, balance, people) {
  const before = restrictions;
  restrictions = new Set(blocked.map(r => restrictionKey(r.from, r.to)));
  try { return settle(balance, people); } finally { restrictions = before; }
}

// Which payments can't be blocked on top of `blocked` ([{from, to}]) without leaving someone no way to
// pay what they owe? Checks the plan before and, if there are guardians, after they take over.
// Returns { stuck, keys }: stuck means the current blocks already leave no way, so nothing more can be added.
function findUnblockable(blocked, balance, guardianMap, allMembers) {
  const plans = [{ balance, people: allMembers }];
  if (Object.keys(guardianMap).length) {
    plans.push({ balance: aggregateWithGuardians(balance, guardianMap, allMembers).aggBalance, people: allMembers.filter(m => !guardianMap[m]) });
  }
  const works = list => plans.every(p => !settleWith(list, p.balance, p.people).some(t => t.blocked));
  const already = new Set(blocked.map(r => restrictionKey(r.from, r.to)));
  const stuck = !works(blocked), keys = new Set();
  for (const from of allMembers) for (const to of allMembers) {
    if (from === to || already.has(restrictionKey(from, to))) continue;
    if (stuck || !works([...blocked, { from, to }])) keys.add(restrictionKey(from, to));
  }
  return { stuck, keys };
}
