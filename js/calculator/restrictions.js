// The Payment Restrictions window.

function openRestrictionsModal() {
  if (members.length < 2) { alert("Add members first!"); return; }
  buildMatrix();
  document.getElementById('restrictionsModal').classList.add('active');
}

function closeRestrictionsModal() {
  document.getElementById('restrictionsModal').classList.remove('active');
}

function handleModalOverlayClick(e) {
  if (e.target === document.getElementById('restrictionsModal')) closeRestrictionsModal();
}

function buildMatrix() {
  const wrap = document.getElementById('restrictionMatrixWrap');
  let html = '<table class="restriction-matrix"><thead><tr><th>Pays ↓ &nbsp; Receives →</th>';
  members.forEach(m => { html += `<th>${esc(m)}</th>`; });
  html += '</tr></thead><tbody>';

  members.forEach((from, r) => {
    html += `<tr><td>${esc(from)}</td>`;
    members.forEach((to, c) => {
      if (from === to) {
        html += `<td class="cell-self">—</td>`;
      } else {
        const key = restrictionKey(from, to);
        const checked = restrictions.has(key) ? 'checked' : '';
        html += `<td><input type="checkbox" ${checked} aria-label="Block ${esc(from)} paying ${esc(to)}" id="r_${r}_${c}" onchange="updateRestrictionNote()"></td>`;
      }
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
  updateRestrictionNote();
}

// Grey out the boxes that would leave someone with no way to pay. Runs again after every tick,
// because each block can make others impossible (and unticking can free them up).
function updateRestrictionNote() {
  const ticked = getCheckedRestrictions();
  const limits = unblockablePayments(ticked);
  let greyed = 0;
  members.forEach((from, r) => members.forEach((to, c) => {
    const cb = document.getElementById(`r_${r}_${c}`);
    if (!cb) return;
    cb.disabled = limits.keys.has(restrictionKey(from, to));
    cb.title = !cb.disabled ? '' : limits.stuck ? 'Untick something first' : `Can't be blocked: someone would have no way to pay what they owe`;
    if (cb.disabled) greyed++;
  }));
  const note = document.getElementById('restrictionNote');
  note.classList.toggle('hidden', !greyed && !ticked.length);
  note.classList.toggle('stuck', limits.stuck);
  note.textContent = limits.stuck
    ? "With these blocks, someone has no way to pay what they owe. Untick one or more to fix it."
    : [ticked.length ? `${ticked.length} blocked. Money will go through someone else where needed.` : '',
       greyed ? "Greyed-out boxes can't be blocked, because someone would have no way to pay what they owe." : ''].filter(Boolean).join(' ');
}

function unblockablePayments(ticked) {
  const groups = readGroups(), debts = readTransfers('debt', customDebtCount), paid = readTransfers('ap', apCounters.global);
  // Amounts that can't be settled yet say nothing about who needs to pay whom
  if (findInputProblems(groups, debts, paid).length) return { stuck: false, keys: new Set() };
  const open = setStrictApart({ debts, paid }), balance = computeBalances(groups.filter(g => g.participants.length), open.debts, open.paid);
  const limits = findUnblockable(ticked.map(k => { const [from, to] = k.split(KEY_SEP); return { from, to }; }), balance, guardianMap, members);
  for (const key of open.strict.keys()) if (!ticked.includes(key)) limits.keys.add(key); // a strict due has to be paid directly
  return limits;
}

function getCheckedRestrictions() {
  const blocked = [];
  members.forEach((from, r) => {
    members.forEach((to, c) => {
      if (from === to) return;
      const cb = document.getElementById(`r_${r}_${c}`);
      if (cb && cb.checked) blocked.push(restrictionKey(from, to));
    });
  });
  return blocked;
}

function saveRestrictions() {
  restrictions = new Set(getCheckedRestrictions());
  updateRestrictionBadge();
  closeRestrictionsModal();
}

function updateRestrictionBadge() {
  const badge = document.getElementById('restrictionBadge');
  badge.textContent = restrictions.size;
  badge.classList.toggle('hidden', restrictions.size === 0);
}
