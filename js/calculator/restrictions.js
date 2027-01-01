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

function updateRestrictionNote() {
  const note = document.getElementById('restrictionNote');
  const blocked = getCheckedRestrictions();
  if (blocked.length === 0) { note.classList.add('hidden'); return; }
  note.classList.remove('hidden');
  note.innerHTML = `⚠️ <strong>${blocked.length} restriction(s) active.</strong> The engine will reroute payments through intermediaries. If no valid route exists, the blocked payment is shown with a warning.`;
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
  // Don't leave results on screen that ignore the new restrictions
  if (document.getElementById('output').innerText.trim()) compute();
}

function updateRestrictionBadge() {
  const badge = document.getElementById('restrictionBadge');
  badge.textContent = restrictions.size;
  badge.classList.toggle('hidden', restrictions.size === 0);
}
