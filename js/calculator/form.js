// The calculator form: members, expense groups, debts and already-paid rows.

const optionsHTML = (names, selected) => names.map(m => `<option value="${esc(m)}" ${m===selected?'selected':''}>${esc(m)}</option>`).join('');

let members = [];
let membersText = ''; // what was typed when the members were last set
let triedMembers = ''; // what was typed when Set Members last ran, even if it was refused
let guardianMap = {};
let groupCount = 0;
let customDebtCount = 0;
let apCounters = { global: 0 };

function setMembers() {
  const raw = document.getElementById('members').value.trim();
  triedMembers = raw;
  if (!raw) { alert("Please enter at least one member."); return; }
  const parsed = parseMembersInput(raw);
  if (!parsed.members.length) { alert("Please enter at least one member."); return; }
  const inUse = membersInUse();
  const missing = members.filter(m => inUse.has(m) && !parsed.members.includes(m));
  if (missing.length) {
    alert(`${missing.join(', ')} still has entries in an expense group, custom debt, already-paid item or ticked payment. Change those entries first, then remove the member.`);
    return;
  }
  const validated = validateGuardians(parsed.members, parsed.rawGuardianMap);
  const warnings = [...parsed.warnings, ...validated.warnings];
  members = parsed.members;
  membersText = raw;
  guardianMap = validated.guardianMap;
  // Keep restrictions between people who are still members
  restrictions = new Set([...restrictions].filter(k => k.split(KEY_SEP).every(m => members.includes(m))));
  updateRestrictionBadge();
  refreshMemberControls();
  document.getElementById('memberCount').innerText = `Members added: ${members.length} → ${members.join(", ")}`;
  const display = document.getElementById('guardianDisplay');
  display.innerHTML = '';
  warnings.forEach(w => { const d=document.createElement('div'); d.className='guardian-warning'; d.textContent=w; display.appendChild(d); });
  if (Object.keys(guardianMap).length) {
    const d=document.createElement('div'); d.className='guardian-info';
    d.innerHTML=`<strong>🔗 ${Object.keys(guardianMap).length} guardian assignment(s) confirmed.</strong>`; display.appendChild(d);
  }
}

// Members who can't be dropped without losing something already entered
function membersInUse() {
  const used = new Set();
  for (const g of readGroups()) {
    g.participants.forEach(p => used.add(p));
    g.payments.forEach(p => { if (p.amt) used.add(p.name); });
  }
  [...readTransfers('debt', customDebtCount), ...readTransfers('ap', apCounters.global)]
    .forEach(t => { if (t.amt) { used.add(t.from); used.add(t.to); } });
  tickedNames().forEach(n => used.add(n)); // people in payments already ticked off (js/app/sessions.js)
  return used;
}

// Bring existing groups, debts and already-paid rows in line with the current member list
function refreshMemberControls() {
  for (let i=1; i<=groupCount; i++) {
    const box = document.getElementById(`partCheckboxes_${i}`);
    if (!box) continue;
    box.innerHTML = participantCheckboxesHTML(i, getParticipants(i));
    updateParticipants(i);
  }
  const refresh = (prefix, count) => {
    for (let i=1; i<=count; i++) for (const side of ['From','To']) {
      const sel = document.getElementById(`${prefix}${side}_${i}`);
      if (sel) sel.innerHTML = optionsHTML(members, sel.value);
    }
  };
  refresh('debt', customDebtCount);
  refresh('ap', apCounters.global);
}

function getParticipants(groupNum) {
  return Array.from(document.querySelectorAll(`#partCheckboxes_${groupNum} input[type=checkbox]`)).filter(cb=>cb.checked).map(cb=>cb.value);
}

function participantCheckboxesHTML(groupNum, checked) {
  return members.map(m =>
    `<label><input type="checkbox" class="participantCheckbox" value="${esc(m)}" ${checked.includes(m)?'checked':''} onchange="updateParticipants(${groupNum})"> ${esc(m)}</label>`
  ).join(' ');
}

function selectAll(groupNum) {
  const checkboxes = document.querySelectorAll(`#partCheckboxes_${groupNum} input[type=checkbox]`);
  const allChecked = Array.from(checkboxes).every(cb => cb.checked);
  checkboxes.forEach(cb => cb.checked = !allChecked);
  updateParticipants(groupNum);
}

function addGroup() {
  if (members.length === 0) { alert("Add members first!"); return; }
  groupCount++;
  const div = document.createElement('div');
  div.className = 'card fade-in';
  div.id = `group_${groupCount}`;
  const checkboxesHTML = participantCheckboxesHTML(groupCount, []);
  div.innerHTML = `
    <div class="group-header-row">
      <input class="group-header" id="groupName_${groupCount}" maxlength="60" aria-label="Group name" title="Click to name this group">
      <label class="group-date">Date <input type="date" id="groupDate_${groupCount}" value="${todayISO()}" data-was="${todayISO()}" onchange="groupDateChanged(${groupCount})"></label>
      <button onclick="deleteGroup(${groupCount})" class="delete-btn">Delete</button>
    </div>
    <div class="field-head"><span>Split equally between</span>
    <button class="select-all-btn" onclick="selectAll(${groupCount})">Select / Deselect All</button></div>
    <div class="participants-checkboxes" id="partCheckboxes_${groupCount}">${checkboxesHTML}</div>
    <div class="participantCount" id="participantCount_${groupCount}"></div>
    <div class="field-head"><label for="num_${groupCount}">Number of payments</label>
    <input type="number" id="num_${groupCount}" value="1" min="1" class="input-num-sm" onchange="updatePayers(${groupCount})"></div>
    <div id="payers_${groupCount}"></div>
    <div id="groupDues_${groupCount}"></div>
    <div class="group-extras"><span>Only between two people?</span>
      <button class="text-btn" onclick="addCustomDebt(${groupCount})">+ Unequal due</button>
      <button class="text-btn" onclick="addAlreadyPaid(${groupCount})">+ Already paid</button></div>
  `;
  document.getElementById('groups').appendChild(div);
  renumberGroups();
  updateParticipants(groupCount);
  updatePayers(groupCount);
}

function deleteGroup(groupNum) {
  const groupDiv = document.getElementById(`group_${groupNum}`);
  if (groupDiv) { groupDiv.remove(); renumberGroups(); }
}

function renumberGroups() {
  let visibleNum = 1;
  for (let i = 1; i <= groupCount; i++) {
    const groupDiv = document.getElementById(`group_${i}`);
    if (groupDiv) { groupDiv.querySelector('.group-header').placeholder=`Expense Group #${visibleNum}`; visibleNum++; }
  }
}

// Everything in a group takes the group's date, except where someone picked a different one
function groupDateChanged(groupNum) {
  const el = document.getElementById(`groupDate_${groupNum}`);
  document.querySelectorAll(`#payers_${groupNum} input[type=date], #groupDues_${groupNum} input[type=date]`).forEach(d => { if (d.value === el.dataset.was) d.value = el.value; });
  el.dataset.was = el.value;
}
const groupDate = groupNum => document.getElementById(`groupDate_${groupNum}`).value;

// groupNum is set when it's added from inside an expense group
function addAlreadyPaid(groupNum) {
  if (members.length === 0) { alert("Add members first!"); return; }
  apCounters.global++;
  const apId = apCounters.global;
  const opts = optionsHTML(members);
  const div = document.createElement('div');
  div.className = 'debt-card fade-in';
  div.id = `ap_${apId}`;
  div.innerHTML = `${groupNum ? '<h4>Already paid</h4>' : ''}
    <button onclick="deleteAlreadyPaid(${apId})" class="debt-delete" aria-label="Delete">Delete</button>
    <label>Who paid</label><select id="apFrom_${apId}">${opts}</select>
    <label>Who got it</label><select id="apTo_${apId}">${opts}</select>
    <span class="rupee"><input type="number" id="apAmt_${apId}" min="0" step="0.01" value="0" class="input-short" aria-label="Already paid amount"></span>
    <input type="text" id="apDesc_${apId}" placeholder="Description (optional)" class="input-med" aria-label="Description">
    <input type="date" id="apDate_${apId}" value="${groupNum ? groupDate(groupNum) : todayISO()}" class="input-date-w" aria-label="Payment date">
  `;
  document.getElementById(groupNum ? `groupDues_${groupNum}` : 'alreadyPaidList').appendChild(div);
}

function deleteAlreadyPaid(apId) { const el=document.getElementById(`ap_${apId}`); if(el) el.remove(); }

function addCustomDebt(groupNum) {
  if (members.length === 0) { alert("Add members first!"); return; }
  customDebtCount++;
  const div = document.createElement('div');
  div.className = 'debt-card fade-in';
  div.id = `debt_${customDebtCount}`;
  div.innerHTML = `${groupNum ? '<h4>Unequal due</h4>' : ''}
    <button onclick="deleteDebt(${customDebtCount})" class="debt-delete" aria-label="Delete">Delete</button>
    <label>Who owes</label><select id="debtFrom_${customDebtCount}">${optionsHTML(members)}</select>
    <label>Who gets it</label><select id="debtTo_${customDebtCount}">${optionsHTML(members)}</select>
    <span class="rupee"><input type="number" id="debtAmt_${customDebtCount}" min="0" step="0.01" value="0" class="input-short" aria-label="Debt amount"></span>
    <input type="text" id="debtDesc_${customDebtCount}" placeholder="Description (optional)" class="input-med" aria-label="Description">
    <input type="date" id="debtDate_${customDebtCount}" value="${groupNum ? groupDate(groupNum) : todayISO()}" class="input-date-w" aria-label="Debt date">
    <div class="strict-row"><button type="button" id="debtStrict_${customDebtCount}" class="strict-btn" aria-pressed="false" onclick="toggleStrict(${customDebtCount})">${LOCK} Strict</button>
      <span>Paid directly, never through anyone else</span></div>
  `;
  document.getElementById(groupNum ? `groupDues_${groupNum}` : 'customDebts').appendChild(div);
}

// ── Strict dues ─────────────────────────────────────────────────

const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2"/><rect x="2.5" y="7" width="11" height="7.5" rx="2"/></svg>';
const isStrict = n => document.getElementById(`debtStrict_${n}`).getAttribute('aria-pressed') === 'true';
const setStrict = (n, on) => document.getElementById(`debtStrict_${n}`).setAttribute('aria-pressed', on);
let strictAsked = 0; // the due the confirmation is about

function toggleStrict(n) {
  if (isStrict(n)) { setStrict(n, false); return; }
  const value = id => document.getElementById(`debt${id}_${n}`).value, from = value('From'), to = value('To'), amt = parseFloat(value('Amt')) || 0;
  if (from === to) { alert('Pick two different people first.'); return; }
  strictAsked = n;
  document.getElementById('strictText').innerHTML = `<strong>${esc(from)}</strong> has to pay <strong>${esc(to)}</strong> ${amt > 0 ? `<strong>₹${amt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>` : 'this amount'} directly.`;
  document.getElementById('strictBlocked').textContent = isRestricted(from, to) ? `You blocked ${from} from paying ${to}. Strict comes first, so this is still paid directly.` : '';
  document.getElementById('strictDialog').showModal();
}

function confirmStrict() {
  if (document.getElementById(`debtStrict_${strictAsked}`)) setStrict(strictAsked, true);
  document.getElementById('strictDialog').close();
  formTouched(); // the window isn't part of the form, so save from here (js/app/sessions.js)
}

function deleteDebt(debtNum) { const el=document.getElementById(`debt_${debtNum}`); if(el) el.remove(); }

function updateParticipants(groupNum) {
  document.getElementById(`participantCount_${groupNum}`).innerText = `Participants: ${getParticipants(groupNum).join(", ")}`;
  updatePayers(groupNum);
}

function updatePayers(groupNum) {
  const numEl = document.getElementById(`num_${groupNum}`);
  const n = Math.max(1, parseInt(numEl.value) || 1);
  numEl.value = n;
  const payerDiv = document.getElementById(`payers_${groupNum}`);
  const participants = getParticipants(groupNum);
  // Hide rather than wipe, so entered payments survive "Deselect All"
  payerDiv.classList.toggle('hidden', participants.length === 0);
  if (participants.length === 0) return;
  let existingData = [];
  for (let i=0; document.getElementById(`payerName_${groupNum}_${i}`); i++) {
    const sel=document.getElementById(`payerName_${groupNum}_${i}`);
    const amt=document.getElementById(`payerAmt_${groupNum}_${i}`).value;
    // Only an untouched default payer may follow the participant list
    const chosen = members.includes(sel.value) && (sel.dataset.chosen==='1' || parseFloat(amt)>0);
    existingData[i]={
      name: chosen||participants.includes(sel.value) ? sel.value : participants[0], chosen, amt,
      desc: document.getElementById(`payerDesc_${groupNum}_${i}`).value,
      date: document.getElementById(`payerDate_${groupNum}_${i}`).value
    };
  }
  let html='';
  for (let i=0; i<n; i++) {
    const prev=existingData[i]||{name:participants[0],chosen:false,amt:0,desc:'',date:groupDate(groupNum)};
    const others=members.filter(m=>!participants.includes(m));
    html+=`
      <div class="payer-row"><label for="payerName_${groupNum}_${i}">Payment ${i+1}</label>
      <select id="payerName_${groupNum}_${i}" data-chosen="${prev.chosen?1:0}" onchange="this.dataset.chosen='1'" aria-label="Payer ${i+1}">${optionsHTML(participants,prev.name)}${others.length?`<optgroup label="Paid, but not in this split">${optionsHTML(others,prev.name)}</optgroup>`:''}</select>
      <span class="rupee"><input type="number" id="payerAmt_${groupNum}_${i}" min="0" step="0.01" value="${esc(prev.amt)}" aria-label="Amount paid"></span>
      <input type="text" id="payerDesc_${groupNum}_${i}" placeholder="What was it for?" value="${esc(prev.desc)}" class="input-desc" aria-label="Payment description">
      <input type="date" id="payerDate_${groupNum}_${i}" value="${esc(prev.date)}" class="input-date-w" aria-label="Payment date"></div>
    `;
  }
  payerDiv.innerHTML=html;
}

// ── Settlement maths ────────────────────────────────────────────
// Balances are whole paise that always add up to exactly zero.

function readGroups() {
  const groups=[];
  for (let i=1; i<=groupCount; i++) {
    if (!document.getElementById(`group_${i}`)) continue;
    const payments=[];
    for (let j=0; document.getElementById(`payerName_${i}_${j}`); j++) {
      payments.push({
        name: document.getElementById(`payerName_${i}_${j}`).value,
        amt: parseFloat(document.getElementById(`payerAmt_${i}_${j}`).value)||0,
        desc: document.getElementById(`payerDesc_${i}_${j}`).value.trim(),
        date: document.getElementById(`payerDate_${i}_${j}`).value
      });
    }
    groups.push({name:document.getElementById(`groupName_${i}`).value.trim(),date:groupDate(i),payments,participants:getParticipants(i)});
  }
  return groups;
}

// prefix: 'debt' (custom debts) or 'ap' (already paid)
function readTransfers(prefix, count) {
  const rows=[], groups=[...document.getElementById('groups').children];
  for (let i=1;i<=count;i++) {
    const fromEl=document.getElementById(`${prefix}From_${i}`);
    if(!fromEl) continue;
    const group=groups.findIndex(g=>g.contains(fromEl)); // which expense group it was added in, if any
    rows.push({
      from: fromEl.value, to: document.getElementById(`${prefix}To_${i}`).value,
      amt: parseFloat(document.getElementById(`${prefix}Amt_${i}`).value)||0,
      desc: document.getElementById(`${prefix}Desc_${i}`).value.trim(),
      date: document.getElementById(`${prefix}Date_${i}`).value,
      ...(group<0 ? {} : {group}), ...(prefix==='debt' && isStrict(i) ? {strict:true} : {})
    });
  }
  return rows;
}

function getSessionData() {
  return {
    names: 'commas',
    members: membersText,
    tripDate: document.getElementById('tripDate').value,
    groups: readGroups(),
    debts: readTransfers('debt', customDebtCount),
    paid: readTransfers('ap', apCounters.global),
    restrictions: [...restrictions].map(k => { const [from,to]=k.split(KEY_SEP); return {from,to}; })
  };
}

function loadSessionData(data) {
  for (const id of ['groups','customDebts','alreadyPaidList','guardianDisplay']) document.getElementById(id).innerHTML='';
  members=[]; membersText=''; triedMembers=data.members; guardianMap={}; restrictions=new Set();
  groupCount=0; customDebtCount=0; apCounters.global=0;
  document.getElementById('memberCount').innerText='Members added: 0';
  document.getElementById('members').value=data.members;
  document.getElementById('tripDate').value=data.tripDate;
  if (data.members) setMembers();
  restrictions=new Set(data.restrictions.map(r=>restrictionKey(r.from,r.to)));
  updateRestrictionBadge();

  const fill=(id,values)=>{ for (const k in values) document.getElementById(id.replace('*',k)).value=values[k]; };
  data.groups.forEach(g => {
    addGroup();
    const n=groupCount;
    document.getElementById(`groupName_${n}`).value=g.name;
    const dateEl=document.getElementById(`groupDate_${n}`);
    dateEl.value=dateEl.dataset.was=g.date;
    // Payer rows need someone selected to be built, so select everyone first
    const boxes=[...document.querySelectorAll(`#partCheckboxes_${n} input[type=checkbox]`)];
    boxes.forEach(cb=>cb.checked=true);
    document.getElementById(`num_${n}`).value=Math.max(1,g.payments.length);
    updatePayers(n);
    g.payments.forEach((p,i)=>{
      fill(`payer*_${n}_${i}`,{Name:p.name,Amt:p.amt,Desc:p.desc,Date:p.date});
      document.getElementById(`payerName_${n}_${i}`).dataset.chosen='1';
    });
    boxes.forEach(cb=>cb.checked=g.participants.includes(cb.value));
    updateParticipants(n);
  });
  const cardOf=d=>d.group<data.groups.length ? d.group+1 : undefined;
  data.debts.forEach(d=>{ addCustomDebt(cardOf(d)); fill(`debt*_${customDebtCount}`,{From:d.from,To:d.to,Amt:d.amt,Desc:d.desc,Date:d.date}); setStrict(customDebtCount, !!d.strict); });
  data.paid.forEach(d=>{ addAlreadyPaid(cardOf(d)); fill(`ap*_${apCounters.global}`,{From:d.from,To:d.to,Amt:d.amt,Desc:d.desc,Date:d.date}); });
}

function compute() {
  if (members.length === 0) { alert("Add members first!"); return; }
  const problems = findInputProblems(readGroups(), readTransfers('debt', customDebtCount), readTransfers('ap', apCounters.global));
  if (problems.length) { alert("Please fix these first:\n\n• " + problems.join("\n• ")); return; }
  openResults();
}
