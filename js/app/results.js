// The Results page: one clear sheet for a session, or for several combined. It can be copied as text or
// downloaded as an image. Always built from what's saved, so it can't go out of date.

const shortMoney = n => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const paise = n => Math.round(n * 100) / 100;
const resultTitle = sessions => sessions.map(s => s.name).join(' + ');
const splitBetween = (g, all) => g.participants.length === all.length && all.length > 1 ? `everyone (${all.length})` : g.participants.join(', ');
const nowText = net => net < 0 ? `owes ${shortMoney(-net)}` : net > 0 ? `gets ${shortMoney(net)}` : 'settled';
const netOf = p => paise(p.gets.reduce((a, t) => a + t.amt, 0) - p.pays.reduce((a, t) => a + t.amt, 0));
const countedSessions = (sessions, plan) => sessions.filter(s => !plan.problems.some(p => p.session.id === s.id));

function resultsHTML(sessions, plan) {
  if (!plan.problems.length && !plan.total && !plan.people.some(p => p.pays.length || p.gets.length || p.paid.length)) {
    return `<div class="card empty"><p>No expenses yet. Add who's in and what was paid, and the results show up here.</p>
      ${sessions.length === 1 && !store.readOnly ? `<a class="button" href="#/session/${esc(sessions[0].id)}/edit">Add expenses</a>` : ''}</div>`;
  }
  return noticesHTML(plan) + `
    <div class="result-actions">
      <button data-act="download-result">Download as Image</button>
      <button class="quiet-btn" data-act="copy-result">Copy as Text</button>
    </div>
    <div class="sheet" id="resultSheet">${sheetHTML(countedSessions(sessions, plan), plan)}</div>
    <pre id="output" hidden>${esc(resultText(countedSessions(sessions, plan), plan))}</pre>`;
}

function sheetHTML(sessions, plan) {
  const combined = sessions.length > 1;
  const first = combined ? null : sessions[0];
  const about = combined ? `${sessions.length} sessions combined` : first ? [first.description, first.data.tripDate && formatDate(first.data.tripDate)].filter(Boolean).join(', ') : '';
  const payment = (t, done) => `<li class="sheet-pay ${done ? 'done' : ''}">
      <span class="sheet-from">${esc(t.from)}</span><span class="sheet-arrow">→</span><span class="sheet-to">${esc(t.to)}${done ? ' <span class="sheet-paid">Paid</span>' : ''}</span><span class="sheet-amt">${shortMoney(t.amt)}</span>
      ${t.blocked ? '<span class="sheet-warning">You blocked this payment, but no allowed route exists.</span>' : ''}</li>`;
  const payments = plan.remaining.map(t => payment(t, false)).join('') + plan.paid.map(t => payment(t, true)).join('');
  const person = p => { const net = netOf(p); return `<tr><th>${esc(p.name)}</th><td>${shortMoney(paise(p.spent))}</td><td>${shortMoney(paise(p.share))}</td><td class="${net < 0 ? 'owes' : net > 0 ? 'gets' : ''}">${nowText(net)}</td></tr>`; };
  return `
    <header class="sheet-head">
      <div><h2>${esc(resultTitle(sessions))}</h2>${about ? `<p>${esc(about)}</p>` : ''}</div>
      <div class="sheet-total"><span>Total spent</span><strong>${shortMoney(paise(plan.total))}</strong></div>
    </header>
    <section class="sheet-main">
      <h3>${plan.remaining.length ? `${shortMoney(plan.left)} left to pay` : 'All settled'}</h3>
      ${payments ? `<ul>${payments}</ul>` : '<p>Nobody owes anything.</p>'}
    </section>
    ${plan.people.length ? `<section><h3>Each person</h3><table>
      <thead><tr><th>Name</th><td>Spent</td><td>Share</td><td>Now</td></tr></thead><tbody>${plan.people.map(person).join('')}</tbody></table></section>` : ''}
    ${sessions.map(s => sessionLinesHTML(s, combined)).join('')}
    ${combined ? `<div class="sheet-sum"><span>Total of ${sessions.length} sessions</span><strong>${shortMoney(paise(plan.total))}</strong></div>` : ''}
    <footer>Made with FairSplit</footer>`;
}

// Everything that was entered, so the total can be checked line by line
function sessionLinesHTML(s, combined) {
  const { members: all, guardianMap: guardians } = parsePeople(s.data);
  const line = (title, note, amt) => `<li><span><strong>${esc(title)}</strong><small>${esc(note)}</small></span><span class="sheet-amt">${amt}</span></li>`;
  const date = t => t.date ? `, ${formatDate(t.date)}` : '';
  const expenses = s.data.groups.flatMap((g, i) => !g.participants.length ? [] : g.payments.filter(p => p.amt).map(p =>
    line(p.desc || `Expense group ${i + 1}`, `${p.name} paid${date(p)}. Split between ${splitBetween(g, all)}`, shortMoney(p.amt))));
  const other = [
    ...s.data.debts.filter(d => d.amt).map(d => line(`${d.from} owes ${d.to}`, `${d.desc || 'Unequal due'}${date(d)}`, shortMoney(d.amt))),
    ...s.data.paid.filter(d => d.amt).map(d => line(`${d.from} already paid ${d.to}`, `${d.desc || 'Before this session'}${date(d)}`, shortMoney(d.amt)))
  ];
  const notes = Object.entries(guardians).map(([p, g]) => `${g.join(' and ')} settle${g.length > 1 ? '' : 's'} for ${p}.`);
  if (s.data.restrictions.length) notes.push(`${s.data.restrictions.length} payment restriction${s.data.restrictions.length > 1 ? 's' : ''} applied.`);
  if (!expenses.length && !other.length && !combined) return '';
  return `<section>
    <div class="sheet-row"><h3>${combined ? esc(s.name) : 'Expenses'}</h3><strong>${shortMoney(paise(sessionTotal(s.data)))}</strong></div>
    ${expenses.length ? `<ul class="sheet-lines">${expenses.join('')}</ul>` : '<p>No expenses.</p>'}
    ${other.length ? `<h4>Outside the split</h4><ul class="sheet-lines">${other.join('')}</ul>` : ''}
    ${notes.length ? `<p>${esc(notes.join(' '))}</p>` : ''}</section>`;
}

// The same content for WhatsApp and the like
function resultText(sessions, plan) {
  const r = n => `₹${n.toFixed(2)}`, note = t => (t.desc ? ` → ${t.desc}` : '') + (t.date ? ` (${formatDate(t.date)})` : '');
  const out = [`📒 ${resultTitle(sessions)}`], add = (title, lines) => { if (lines.length) out.push('', title, ...lines.map(l => `   ${l}`)); };
  for (const s of sessions) {
    const { members: all, guardianMap: guardians } = parsePeople(s.data);
    if (sessions.length > 1) out.push('', `━━ ${s.name}: ${r(sessionTotal(s.data))} ━━`);
    if (s.description) out.push(s.description);
    if (s.data.tripDate) out.push(`📅 ${formatDate(s.data.tripDate)}`);
    s.data.groups.forEach((g, i) => {
      if (g.participants.length) add(`💡 Group #${i + 1}`, [...g.payments.filter(p => p.amt).map(p => `${p.name} paid ${r(p.amt)}${note(p)}`), `Split between ${splitBetween(g, all)}`]);
    });
    add('💸 Custom debts:', s.data.debts.filter(d => d.amt).map(d => `${d.from} owes ${d.to} ${r(d.amt)}${note(d)}`));
    add('✅ Already paid:', s.data.paid.filter(d => d.amt).map(d => `${d.from} → ${d.to}: ${r(d.amt)}${note(d)}`));
    add('🔗 Guardians:', Object.entries(guardians).map(([p, g]) => `${g.join(' and ')} for ${p}`));
  }
  out.push('', `💰 Total spent: ${r(plan.total)}`);
  add('⚖ Where everyone stands:', plan.people.map(p => { const n = netOf(p); return `${p.name}: ${n < 0 ? `owes ${r(-n)}` : n > 0 ? `gets ${r(n)}` : 'settled up ✅'}`; }));
  add('💳 To pay:', plan.remaining.length ? plan.remaining.map(t => `${t.from} pays ${r(t.amt)} to ${t.to}${t.blocked ? '  ⚠️ blocked, but no allowed route exists' : ''}`) : ['All settled up! 🎉']);
  add('✅ Paid in Settle up:', plan.paid.map(t => `${t.from} paid ${r(t.amt)} to ${t.to}`));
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

async function downloadResult(button) {
  if (typeof html2canvas === 'undefined') { alert("Image download isn't available right now. Try Copy as Text instead."); return; }
  const name = resultTitle(viewedSessions()).replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  button.textContent = 'Generating…'; button.disabled = true;
  try {
    // A fixed page width makes the image look the same from a phone and a laptop
    const canvas = await html2canvas($('resultSheet'), { scale: 2, backgroundColor: '#ffffff', windowWidth: 900 });
    const link = document.createElement('a');
    link.download = `fairsplit-${name || 'results'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  } catch { alert("The image couldn't be made. Try Copy as Text instead."); }
  button.textContent = 'Download as Image'; button.disabled = false;
}
