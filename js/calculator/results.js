// Compute Settlements, the receipt, Copy as Text and Download as Image.

function compute() {
  if (members.length === 0) { alert("Add members first!"); return; }
  const tripDate = formatDate(document.getElementById('tripDate').value);
  const groups = readGroups();
  const debtRows = readTransfers('debt', customDebtCount);
  const paidRows = readTransfers('ap', apCounters.global);
  const problems = findInputProblems(groups, debtRows, paidRows);
  if (problems.length) { alert("Please fix these first:\n\n• " + problems.join("\n• ")); return; }
  const expenses = groups.filter(g=>g.participants.length);
  const customDebts = debtRows.filter(d=>d.amt);
  const allAlreadyPaid = paidRows.filter(d=>d.amt);

  let out="";
  if(tripDate) out+=`📅 Trip / Group Date: ${tripDate}\n${'─'.repeat(38)}\n\n`;

  groups.forEach((g,i)=>{
    if(!g.participants.length) return;
    out+=`💡 Group #${i+1}\n`;
    g.payments.forEach(p=>{ out+=`   ${p.name} paid ₹${p.amt.toFixed(2)} → ${p.desc||'No description'}`; if(p.date) out+=` (${formatDate(p.date)})`; out+=`\n`; });
    out+=`   Participants: ${g.participants.join(", ")}\n\n`;
  });

  if(allAlreadyPaid.length>0){
    out+="✅ Already Paid:\n";
    allAlreadyPaid.forEach(ap=>{out+=`   ${ap.from} → ${ap.to}: ₹${ap.amt.toFixed(2)}`; if(ap.desc) out+=` (${ap.desc})`; if(ap.date) out+=` (${formatDate(ap.date)})`; out+=`\n`;});
    out+=`\n`;
  }

  if(customDebts.length>0){
    out+="💸 Custom Debts:\n";
    customDebts.forEach(d=>{out+=`   ${d.from} owes ${d.to} ₹${d.amt.toFixed(2)}`; if(d.desc) out+=` → ${d.desc}`; if(d.date) out+=` (${formatDate(d.date)})`; out+="\n";});
    out+="\n";
  }

  const balance = computeBalances(expenses, customDebts, allAlreadyPaid);
  const transactions = settle(balance, members);
  const txnLine = t => `   ${t.from} pays ₹${t.amt.toFixed(2)} to ${t.to}${t.blocked?'  ⚠️ blocked, but no allowed route exists':''}\n`;
  const restrictionsActive = restrictions.size > 0;

  out+="⚖ Final Balances:\n";
  members.forEach(p=>{
    const amt=(balance[p]||0)/100;
    if(amt>0) out+=`   ${p}: gets ₹${amt.toFixed(2)}\n`;
    else if(amt<0) out+=`   ${p}: owes ₹${(-amt).toFixed(2)}\n`;
    else out+=`   ${p}: settled up ✅\n`;
  });

  out+=`\n💳 Simplified Transactions${restrictionsActive?' (with payment restrictions)':''}:\n`;
  if(transactions.length===0) out+="   All settled up! 🎉\n";
  else transactions.forEach(t=>out+=txnLine(t));
  if(restrictionsActive) out+=`   (🚫 ${restrictions.size} restriction(s) applied)\n`;

  let aggTransactions = [];
  const hasGuardians = Object.keys(guardianMap).length > 0;

  if(hasGuardians){
    const result = aggregateWithGuardians(balance, guardianMap, members);
    aggTransactions = result.aggTransactions;
    const { notes } = result;
    out+=`\n${'─'.repeat(38)}\n`;
    out+="🔗 Aggregated Transactions (After Guardian Transfer)\n";
    out+=`${'─'.repeat(38)}\n\n📋 Transfer Notes:\n`;
    if(notes.length) notes.forEach(n=>out+=`   ${n.text}\n`); else out+="   (no transfers needed)\n";
    out+="\n💳 Aggregated Simplified Transactions:\n";
    if(aggTransactions.length===0) out+="   All settled up! 🎉";
    else aggTransactions.forEach(t=>out+=txnLine(t));
  }

  document.getElementById("output").innerText = out;
  document.querySelector('.receipt-banner-sub').textContent = [...transactions, ...aggTransactions].some(t=>t.blocked)
    ? `⚠️ Some blocked payments have no allowed route`
    : restrictionsActive ? `🚫 Payment restrictions applied`
    : `What everyone actually needs to pay`;
  renderReceipt(transactions, aggTransactions, hasGuardians);
}

// ── Payment Restrictions ────────────────────────────────────────

// ── Render receipt box ──────────────────────────────────────────
function renderReceipt(transactions, aggTransactions, hasGuardians) {
  const wrap = document.getElementById('finalReceiptWrap');
  const txnDiv = document.getElementById('receiptTransactions');
  const aggSection = document.getElementById('receiptAggSection');
  const aggDiv = document.getElementById('receiptAggTransactions');

  txnDiv.innerHTML = '';
  aggDiv.innerHTML = '';

  const colLabels = `
    <div class="receipt-col-labels">
      <span class="col-label-from">Sender</span>
      <span class="col-label-spacer"></span>
      <span class="col-label-to">Receiver</span>
      <span class="col-label-amt">Amount</span>
    </div>`;

  if (transactions.length === 0) {
    txnDiv.innerHTML = '<div class="receipt-settled">🎉 All settled up!</div>';
  } else {
    txnDiv.innerHTML = colLabels;
    transactions.forEach(t => {
      txnDiv.innerHTML += `
        <div class="txn-row ${t.blocked?'txn-blocked':''}">
          <span class="txn-from">${esc(t.from)}</span>
          <span class="txn-arrow">→</span>
          <span class="txn-to">${esc(t.to)}</span>
          <span class="txn-amt">₹${t.amt.toFixed(2)}</span>${t.blocked?'<span class="txn-blocked-note">🚫 You blocked this payment, but no allowed route exists.</span>':''}
        </div>`;
    });
  }

  if (hasGuardians) {
    aggSection.classList.remove('hidden');
    if (aggTransactions.length === 0) {
      aggDiv.innerHTML = '<div class="receipt-settled receipt-settled-sm">🎉 All settled up!</div>';
    } else {
      aggDiv.innerHTML = colLabels;
      aggTransactions.forEach(t => {
        aggDiv.innerHTML += `
          <div class="txn-row agg-txn-row ${t.blocked?'txn-blocked':''}">
            <span class="txn-from">${esc(t.from)}</span>
            <span class="txn-arrow">→</span>
            <span class="txn-to">${esc(t.to)}</span>
            <span class="txn-amt">₹${t.amt.toFixed(2)}</span>${t.blocked?'<span class="txn-blocked-note">🚫 You blocked this payment, but no allowed route exists.</span>':''}
          </div>`;
      });
    }
  } else {
    aggSection.classList.add('hidden');
  }

  wrap.style.display = 'block';
}

function copyText() {
  const text=document.getElementById('output').innerText;
  if(!text.trim()){alert("Compute settlements first!");return;}
  const btn=document.getElementById('copyBtn');
  const done=()=>{btn.innerText='Copied';setTimeout(()=>btn.innerText='Copy as Text',2000);};
  const fallback=()=>{
    const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();
    const ok=document.execCommand('copy');document.body.removeChild(ta);
    if(ok) done(); else alert("Couldn't copy. Please select the text and copy it manually.");
  };
  if(navigator.clipboard) navigator.clipboard.writeText(text).then(done,fallback); else fallback();
}

function downloadImage() {
  const output=document.getElementById('output');
  if(!output.innerText.trim()){alert("Compute settlements first!");return;}
  if(typeof html2canvas==='undefined'){alert("Image download isn't available right now. Try Copy as Text instead.");return;}
  const btn=document.getElementById('dlBtn'); const orig=btn.innerText;
  btn.innerText='Generating…'; btn.disabled=true;
  document.getElementById('resultActions').style.visibility='hidden';
  html2canvas(document.getElementById('resultsCard'),{scale:2,backgroundColor:'#124349',useCORS:true}).then(canvas=>{
    document.getElementById('resultActions').style.visibility='visible';
    btn.innerText=orig; btn.disabled=false;
    const link=document.createElement('a'); link.download='fairsplit-results.png'; link.href=canvas.toDataURL('image/png'); link.click();
  }).catch(()=>{document.getElementById('resultActions').style.visibility='visible';btn.innerText=orig;btn.disabled=false;alert("Image failed. Try Copy as Text instead.");});
}
