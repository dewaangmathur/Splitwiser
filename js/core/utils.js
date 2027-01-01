// Small helpers used everywhere: escaping, paise and dates.

const esc = v => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toPaise = rupees => Math.round(rupees * 100);

function formatDate(val) { if (!val) return ''; const [y,m,d]=val.split('-'); return `${d}/${m}/${y}`; }
function todayISO() { // local date, not UTC
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
