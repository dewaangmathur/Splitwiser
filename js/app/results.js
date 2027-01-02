// The Results page: one clear sheet for a session, or for several combined. It can be copied as text or
// downloaded as an image. Always built from what's saved, so it can't go out of date.

const shortMoney = n => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const paise = n => Math.round(n * 100) / 100;
const sessionNames = sessions => sessions.map(s => s.name).join(' + ');
const resultTitle = sessions => (sessions.length > 1 && (viewedCombo() || {}).name) || sessionNames(sessions);
const nowText = net => net < 0 ? `owes ${shortMoney(-net)}` : net > 0 ? `gets ${shortMoney(net)}` : 'settled';
const netOf = p => paise(p.gets.reduce((a, t) => a + t.amt, 0) - p.pays.reduce((a, t) => a + t.amt, 0));
const countedSessions = (sessions, plan) => sessions.filter(s => !plan.problems.some(p => p.session.id === s.id));

const sumOf = list => shortMoney(paise(list.reduce((a, t) => a + t.amt, 0)));
const who = (name, kind = '', text = '') => `<span class="who ${kind}">${esc(name)}${text}</span>`;

// Payments ticked in Settle up: those made in one session belong to it, the rest were made while combined
const ownTicks = s => allPayments().filter(p => !p.undoneAt && p.sessions.length === 1 && p.sessions[0] === s.id);
const combinedTicks = plan => plan.paid.filter(p => p.sessions.length > 1);

// What the money was for. Missing reasons are pointed out, so they can be filled in before sharing
const reasonHTML = (desc, date, label = 'For') => `<div class="reason">${desc ? `${label}: <b>${esc(desc)}</b>` : '<i>No reason added</i>'}${date ? `<small> ${date}</small>` : ''}</div>`;

// A list of money between two people, with whoever paid (or is owed) highlighted
function moneyListHTML(title, about, list, people, note) {
  if (!list.length) return '';
  return `<div class="money-list"><div class="sheet-row"><h4>${title}</h4><strong>${sumOf(list)}</strong></div><p class="about">${about}</p>
    <ul>${list.map(t => `<li><span>${people(t)}${note(t)}</span><strong>${shortMoney(t.amt)}</strong></li>`).join('')}</ul></div>`;
}
const settledListHTML = (title, about, list) => moneyListHTML(title, about, list, t => `${who(t.from, 'payer', ' paid')} ${who(t.to)}`, t => `${t.note ? reasonHTML(t.note, '', 'Note') : ''}<small>Ticked in Settle up, ${when(t.at)}</small>`);
// How much of a payment is a strict due
const strictText = t => !t.strict ? '' : t.strict < t.amt ? `${shortMoney(t.strict)} of this is strict` : 'Strict';
const signed = n => n > 0 ? `+${shortMoney(n)}` : n < 0 ? `−${shortMoney(-n)}` : shortMoney(0);

function resultsHTML(sessions, plan) {
  if (!plan.problems.length && !plan.total && !plan.people.some(p => p.pays.length || p.gets.length || p.paid.length)) {
    return `<div class="card empty"><p>No expenses yet. Add who's in and what was paid, and the results show up here.</p>
      ${sessions.length === 1 && !isLocked() ? `<a class="button" href="#/session/${esc(sessions[0].id)}/edit">Add expenses</a>` : ''}</div>`;
  }
  const counted = countedSessions(sessions, plan);
  if (!counted.length) return noticesHTML(plan) + `<div class="card empty"><p>Results show up here once that's fixed.</p></div>`;
  return noticesHTML(plan) + `
    <div class="result-actions">
      <button data-act="download-card">Final card image</button>
      <button class="quiet-btn" data-act="download-result">Full image</button>
      <button class="quiet-btn" data-act="download-pdf">PDF</button>
      <button class="quiet-btn" data-act="copy-result">Copy as Text</button>
    </div>
    <div class="sheet" id="resultSheet">
      ${finalCardHTML(counted, plan)}
      ${counted.length > 1 ? addsUpHTML(counted, plan) + (combinedTicks(plan).length ? `<section>${settledListHTML('Settled up together', 'Payments ticked as done while these sessions were combined.', combinedTicks(plan))}</section>` : '') : ''}
      ${counted.map(s => sessionBlockHTML(s, counted.length > 1)).join('')}
      ${counted.length > 1 ? `<div class="sheet-sum"><span>Total spent in ${counted.length} sessions</span><strong>${shortMoney(paise(plan.total))}</strong></div>` : ''}
    </div>
    <pre id="output" hidden>${esc(resultText(counted, plan))}</pre>`;
}

// The answer on its own: who pays whom. Also downloadable by itself, so it carries its own title.
function finalCardHTML(sessions, plan) {
  const row = (t, done) => `<li class="final-pay ${done ? 'done' : ''}">
      <span class="final-from">${esc(t.from)}</span><span class="final-arrow">→</span><span class="final-to">${esc(t.to)}</span>
      <span class="final-amt">${done ? 'Paid ' : ''}${shortMoney(t.amt)}</span>
      ${t.strict ? `<span class="final-strict">${strictText(t)}</span>` : ''}
      ${t.blocked ? '<span class="final-warning">You blocked this payment, but no allowed route exists.</span>' : ''}</li>`;
  return `<div class="final-card" id="finalCard">
    <header><div><h2>Final settlement</h2><p>${esc(resultTitle(sessions))}</p>${resultTitle(sessions) !== sessionNames(sessions) ? `<p class="which">${esc(sessionNames(sessions))}</p>` : ''}</div>
      <strong>${plan.remaining.length ? `${shortMoney(plan.left)} left` : 'All settled'}</strong></header>
    ${plan.remaining.length ? `<p class="about">${plan.remaining.length === 1 ? 'Once this is paid' : 'Once these are paid'}, everyone is settled.</p><ul>${plan.remaining.map(t => row(t, false)).join('')}</ul>` : `<p class="final-none">${plan.paid.length ? 'Everyone has paid.' : 'Nobody owes anything.'}</p>`}
    ${plan.paid.length ? `<h3>Already settled</h3><ul>${plan.paid.map(t => row(t, true)).join('')}</ul>` : ''}
    <footer>Made with Splitwiserrr</footer></div>`;
}

// A table where each row really adds up, left to right. Columns that are all zero are left out.
function sumTableHTML(rows, columns, lastLabel) {
  const used = columns.filter(c => c.always || rows.some(r => Math.abs(c.value(r)) >= 0.02));
  return `<div class="table-wrap"><table><thead><tr><th>Name</th>${used.map(c => `<td>${esc(c.label)}</td>`).join('')}<td>${lastLabel}</td></tr></thead><tbody>
    ${rows.map(r => `<tr><th>${esc(r.name)}</th>${used.map(c => `<td>${signed(paise(c.value(r)))}</td>`).join('')}<td class="${r.now < 0 ? 'owes' : r.now > 0 ? 'gets' : ''}">${nowText(r.now)}</td></tr>`).join('')}
    </tbody></table></div>${used.some(c => c.note) ? `<p class="table-note">${used.filter(c => c.note).map(c => `<b>${c.label}:</b> ${c.note}.`).join(' ')}</p>` : ''}`;
}

// Combined: what each session adds to each person's final amount
function addsUpHTML(sessions, plan) {
  const balances = sessions.map(s => {
    const out = new Map();
    for (const [name, v] of Object.entries(sessionBalance(s.data, ownTicks(s)))) out.set(name.toLowerCase(), (out.get(name.toLowerCase()) || 0) + v / 100);
    return out;
  });
  const from = (i, name) => balances[i].get(name.toLowerCase()) || 0;
  const rows = plan.people.map(p => {
    const now = netOf(p);
    return { name: p.name, now, settled: now - balances.reduce((a, b, i) => a + from(i, p.name), 0), spent: p.spent, share: -p.share };
  });
  // Too many sessions to fit side by side: show one figure for all of them
  const columns = sessions.length <= 4 ? sessions.map((s, i) => ({ label: s.name, always: true, value: r => from(i, r.name) }))
    : [{ label: `All ${sessions.length} sessions`, always: true, value: r => r.now - r.settled }];
  return `<section><h3>How it adds up</h3><p class="about">What each session adds for each person. Plus means they get money, minus means they owe it.</p>${sumTableHTML(rows, [...columns, { label: 'Settled', value: r => r.settled, note: 'payments ticked while these sessions were combined' }], 'Final')}</section>`;
}

// One session, told in order: what was paid and by whom, other dues, and where that leaves each person
function sessionBlockHTML(s, combined) {
  const { members: all, guardianMap: guardians } = parsePeople(s.data);
  const date = t => t.date ? formatDate(t.date) : '';
  const details = (...parts) => parts.filter(Boolean).map(esc).join(', ');
  const groups = s.data.groups.map((g, i) => {
    const paid = g.payments.filter(p => p.amt);
    if (!g.participants.length || !paid.length) return '';
    const payers = new Set(paid.map(p => p.name)), total = paid.reduce((a, p) => a + p.amt, 0);
    const each = shortMoney(paise(total / g.participants.length));
    return `<div class="expense"><div class="sheet-row"><h4>${esc(groupLabel(g, i))}</h4><small>${date(g)}</small></div><p class="about">${esc([...payers].join(' and '))} paid ${shortMoney(paise(total))} for ${g.participants.length === 1 ? '1 person' : `${g.participants.length} people, so each share is ${each}`}.</p>
      ${paid.map(p => `<div class="expense-line"><span>${who(p.name, 'payer', ' paid')}${reasonHTML(p.desc, p.date === g.date ? '' : date(p))}</span><strong>${shortMoney(p.amt)}</strong></div>`).join('')}
      <div class="expense-split"><small>Shared by</small>
        <div>${g.participants.map(n => who(n, payers.has(n) ? 'payer' : '', ` ${each}`)).join(' ')}</div></div></div>`;
  }).join('');
  const from = t => s.data.groups[t.group] ? `<small>Added in ${esc(groupLabel(s.data.groups[t.group], t.group))}</small>` : '';
  const debts = s.data.debts.filter(d => d.amt), before = s.data.paid.filter(d => d.amt);

  const ticks = ownTicks(s), costs = spending(s.data), balance = sessionBalance(s.data, ticks);
  const net = (list, name) => list.reduce((a, t) => a + (t.from === name ? t.amt : 0) - (t.to === name ? t.amt : 0), 0);
  const rows = [...new Set([...all, ...costs.keys(), ...Object.keys(balance)])].map(name => {
    const c = costs.get(name) || { spent: 0, share: 0 }, now = (balance[name] || 0) / 100;
    const dues = net(before, name) - net(debts, name), settled = net(ticks, name);
    const rest = now - c.spent + c.share - dues - settled, rounding = Math.abs(rest) < 0.02; // a leftover paisa belongs to the share
    return { name, now, spent: c.spent, share: -c.share + (rounding ? rest : 0), dues, settled, moved: rounding ? 0 : rest };
  });
  const table = rows.length ? sumTableHTML(rows, [
    { label: 'Spent', always: true, value: r => r.spent }, { label: 'Share', always: true, value: r => r.share }, { label: 'Dues', value: r => r.dues, note: 'unequal dues and already paid' },
    { label: 'Settled', value: r => r.settled, note: 'payments ticked in Settle up' }, { label: 'Guardian', value: r => r.moved, note: 'moved to or from the person who settles for someone' }
  ], combined ? 'Result' : 'Final') : '';
  return `<section class="session-block">
    <div class="sheet-row"><div><h3>${esc(s.name)}</h3>${s.description || s.data.tripDate ? `<p>${details(s.description, s.data.tripDate && formatDate(s.data.tripDate))}</p>` : ''}</div>
      <div class="spent"><small>Spent</small><strong>${shortMoney(paise(sessionTotal(s.data)))}</strong></div></div>
    ${groups}
    ${moneyListHTML('Unequal dues', 'Owed from one person to another, outside the group split.', debts, t => `${who(t.from)} owes ${who(t.to, 'payer')}`, t => reasonHTML(t.desc, date(t)) + (t.strict ? '<small>Strict, paid directly</small>' : '') + from(t))}
    ${moneyListHTML('Already paid', 'Money that had already changed hands, so it counts towards the result.', before, t => `${who(t.from, 'payer', ' paid')} ${who(t.to)}`, t => reasonHTML(t.desc, date(t)) + from(t))}
    ${settledListHTML('Settled up', 'Payments ticked as done in Settle up.', ticks)}
    ${Object.keys(guardians).length ? `<p>${esc(Object.entries(guardians).map(([p, g]) => `${g.join(' and ')} settle${g.length > 1 ? '' : 's'} for ${p}.`).join(' '))}</p>` : ''}
    ${table ? `<h4>${combined ? `After ${esc(s.name)}` : 'Each person'}</h4><p class="about">Read across: what they spent, minus their share, with the other columns added in.</p>${table}` : ''}</section>`;
}

// The same content for WhatsApp and the like
function resultText(sessions, plan) {
  const r = n => `₹${n.toFixed(2)}`, note = t => (t.desc ? ` → ${t.desc}` : '') + (t.date ? ` (${formatDate(t.date)})` : '');
  const tickText = t => `${t.from} paid ${r(t.amt)} to ${t.to}${t.note ? ` → ${t.note}` : ''} (${when(t.at)})`;
  const out = [`📒 ${resultTitle(sessions)}`, ...(resultTitle(sessions) !== sessionNames(sessions) ? [sessionNames(sessions)] : [])], add = (title, lines) => { if (lines.length) out.push('', title, ...lines.map(l => `   ${l}`)); };
  for (const s of sessions) {
    const { guardianMap: guardians } = parsePeople(s.data);
    if (sessions.length > 1) out.push('', `━━ ${s.name}: ${r(sessionTotal(s.data))} ━━`);
    if (s.description) out.push(s.description);
    if (s.data.tripDate) out.push(`📅 ${formatDate(s.data.tripDate)}`);
    const within = t => s.data.groups[t.group] ? ` [${groupLabel(s.data.groups[t.group], t.group)}]` : '';
    s.data.groups.forEach((g, i) => {
      if (g.participants.length) add(`💡 ${groupLabel(g, i)}${g.date ? ` (${formatDate(g.date)})` : ''}`, [...g.payments.filter(p => p.amt).map(p => `${p.name} paid ${r(p.amt)}${note(p.date === g.date ? { desc: p.desc } : p)}`), `Shared by ${g.participants.length}, ${r(g.payments.reduce((a, p) => a + p.amt, 0) / g.participants.length)} each: ${g.participants.join(', ')}`]);
    });
    add('💸 Unequal dues:', s.data.debts.filter(d => d.amt).map(d => `${d.from} owes ${d.to} ${r(d.amt)}${note(d)}${within(d)}${d.strict ? ' 🔒 strict' : ''}`));
    add('✅ Already paid:', s.data.paid.filter(d => d.amt).map(d => `${d.from} → ${d.to}: ${r(d.amt)}${note(d)}${within(d)}`));
    add('🔗 Guardians:', Object.entries(guardians).map(([p, g]) => `${g.join(' and ')} for ${p}`));
    add('🤝 Settled up:', ownTicks(s).map(tickText));
    if (sessions.length > 1) add('⚖ After this session:', Object.entries(sessionBalance(s.data, ownTicks(s))).map(([n, v]) => `${n}: ${v < 0 ? `owes ${r(-v / 100)}` : v > 0 ? `gets ${r(v / 100)}` : 'settled up ✅'}`));
  }
  out.push('', `💰 Total spent: ${r(plan.total)}`);
  if (sessions.length > 1) out.push('', '━━ All together ━━');
  add('⚖ Final balances:', plan.people.map(p => { const n = netOf(p); return `${p.name}: ${n < 0 ? `owes ${r(-n)}` : n > 0 ? `gets ${r(n)}` : 'settled up ✅'}`; }));
  add('💳 Final settlement:', plan.remaining.length ? plan.remaining.map(t => `${t.from} pays ${r(t.amt)} to ${t.to}${t.strict ? `  🔒 ${strictText(t).toLowerCase()}` : ''}${t.blocked ? '  ⚠️ blocked, but no allowed route exists' : ''}`) : ['All settled up! 🎉']);
  if (sessions.length > 1) add('🤝 Settled up together:', combinedTicks(plan).map(tickText));
  return out.join('\n');
}

async function copyResult(button) {
  const text = $('output').textContent;
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch {
    const box = document.createElement('textarea');
    box.value = text; document.body.append(box); box.select();
    ok = document.execCommand('copy'); box.remove();
  }
  if (!ok) { alert("Couldn't copy the results. Try Download as Image instead."); return; }
  button.textContent = 'Copied';
  setTimeout(() => { button.textContent = 'Copy as Text'; }, 2000);
}
