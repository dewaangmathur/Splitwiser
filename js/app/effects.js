// The money map and the animations around it. Everything here is decoration on top of sessions.js:
// if motion is turned off on the device, the same information shows without moving.

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Screen changes cross-fade where the browser supports it
function transition(update, skip) {
  if (skip || calm() || !document.startViewTransition) { update(); return; }
  // The browser may skip the fade (hidden tab, quick taps). The screen still updates.
  document.startViewTransition(update).ready.catch(() => {});
}

// People in a ring, money moving from whoever pays to whoever gets it
function moneyMapHTML(plan) {
  const links = new Map();
  const link = (t, done) => {
    const k = JSON.stringify([t.from, t.to]), l = links.get(k) || { from: t.from, to: t.to, due: 0 };
    if (!done) l.due += t.amt;
    links.set(k, l);
  };
  plan.paid.forEach(t => link(t, true));
  plan.remaining.forEach(t => link(t, false));
  const names = plan.people.map(p => p.name).filter(n => [...links.values()].some(l => l.from === n || l.to === n));
  if (names.length < 2 || names.length > 12) return '';

  const W = 420, H = 380, R = 26, cx = W / 2, cy = H / 2;
  const spot = new Map(names.map((n, i) => {
    const a = (i / names.length) * 2 * Math.PI - (names.length === 2 ? Math.PI : Math.PI / 2);
    return [n, { x: cx + Math.cos(a) * 145, y: cy + Math.sin(a) * 130 }];
  }));
  const most = Math.max(...[...links.values()].map(l => l.due), 1);
  const edges = [...links.values()].map(l => {
    const a = spot.get(l.from), b = spot.get(l.to);
    // Bend towards the middle, and stop at the edge of each circle
    const mx = (a.x + b.x) / 2 + (cx - (a.x + b.x) / 2) * 0.35 + (b.y - a.y) * 0.08, my = (a.y + b.y) / 2 + (cy - (a.y + b.y) / 2) * 0.35 - (b.x - a.x) * 0.08;
    const trim = (p, gap) => { const d = Math.hypot(mx - p.x, my - p.y) || 1; return `${(p.x + (mx - p.x) / d * gap).toFixed(1)} ${(p.y + (my - p.y) / d * gap).toFixed(1)}`; };
    const d = `M${trim(a, R + 4)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${trim(b, R + 12)}`;
    const size = 5 + 5 * l.due / most;
    return `<g class="map-link ${l.due ? 'due' : 'done'}" data-from="${esc(l.from)}" data-to="${esc(l.to)}">
      <path class="map-line" d="${d}" marker-end="url(#mapArrow${l.due ? '' : 'Done'})"/>${l.due ? `<path class="map-coins" d="${d}" style="stroke-width:${size.toFixed(1)}"/>` : ''}</g>`;
  }).join('');
  const nodes = names.map(n => {
    const { x, y } = spot.get(n), p = plan.people.find(q => q.name === n);
    const kind = p.pays.length && !p.gets.length ? 'owes' : p.gets.length && !p.pays.length ? 'gets' : p.pays.length ? 'both' : 'settled';
    const most = names.length > 6 ? 12 : 16, label = [...n].length > most ? [...n].slice(0, most - 1).join('') + '…' : n; // more room when there are fewer people
    return `<g class="map-person ${kind}" data-person="${esc(n)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${R}"/>
      <text class="map-initial" x="${x.toFixed(1)}" y="${(y + 7).toFixed(1)}">${esc([...n][0].toUpperCase())}</text>
      <text class="map-name" x="${x.toFixed(1)}" y="${(y < cy - 20 ? y - R - 9 : y + R + 18).toFixed(1)}">${esc(label)}</text></g>`;
  }).join('');
  const arrow = id => `<marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>`;
  return `<div class="money-map"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of who pays whom. The same payments are listed next to it.">
    <defs>${arrow('mapArrow')}${arrow('mapArrowDone')}</defs>${edges}${nodes}</svg></div>`;
}

// Called right after a payment is ticked and the screen has been redrawn
function celebratePayment(from, to, paymentId) {
  const row = document.querySelector(`[data-payment="${paymentId}"]`);
  if (!row || calm()) return;
  row.classList.add('just-paid');
  const map = row.closest('.settle-layout').querySelector('.money-map svg');
  const everyonePaid = !document.querySelector('.pay-row:not(.paid)');
  if (!map) { if (everyonePaid) coinShower(row); return; }

  const line = [...map.querySelectorAll('.map-link')].find(l => l.dataset.from === from && l.dataset.to === to);
  const receiver = [...map.querySelectorAll('.map-person')].find(p => p.dataset.person === to);
  if (!line || !receiver) return;
  const path = line.querySelector('.map-line'), length = path.getTotalLength();
  const coin = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  coin.setAttribute('class', 'flying-coin');
  coin.innerHTML = '<circle r="15"/><text y="6">₹</text>';
  map.append(coin);
  const start = performance.now(), duration = 750;
  const step = now => {
    const t = Math.min(1, (now - start) / duration), eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    const { x, y } = path.getPointAtLength(length * eased);
    coin.setAttribute('transform', `translate(${x} ${y}) scale(${1 + 0.5 * Math.sin(Math.PI * t)})`);
    if (t < 1) { requestAnimationFrame(step); return; }
    coin.remove();
    receiver.classList.add('caught');
    if (everyonePaid) coinShower(receiver);
  };
  requestAnimationFrame(step);
}

// Every payment done: coins burst out of the last person paid
function coinShower(origin) {
  const box = origin.getBoundingClientRect(), layer = document.createElement('div');
  layer.className = 'coin-shower';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  const falls = Array.from({ length: 44 }, () => {
    const coin = document.createElement('span');
    coin.textContent = '₹';
    coin.style.left = `${box.left + box.width / 2}px`;
    coin.style.top = `${box.top + box.height / 2}px`;
    layer.append(coin);
    const dx = (Math.random() - 0.5) * Math.min(innerWidth, 900), up = 120 + Math.random() * 260, turn = 360 + Math.random() * 1080;
    return coin.animate([
      { transform: 'translate(-50%,-50%) scale(0.3)', opacity: 1, easing: 'cubic-bezier(0.1,0.7,0.3,1)' },
      { transform: `translate(${dx * 0.6}px,${-up}px) rotateY(${turn / 2}deg)`, opacity: 1, offset: 0.35, easing: 'cubic-bezier(0.5,0,0.9,0.6)' },
      { transform: `translate(${dx}px,${innerHeight}px) rotateY(${turn}deg)`, opacity: 1 }
    ], { duration: 1600 + Math.random() * 900, fill: 'forwards' }).finished;
  });
  Promise.allSettled(falls).then(() => layer.remove());
}

let toastTimer;
function toast(message) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = message;
  el.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('shown'), 7000);
}
