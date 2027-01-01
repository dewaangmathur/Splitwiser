// Light and dark themes. Follows the device until someone picks one. Loaded in <head> so the page never
// flashes the wrong colours.

const deviceIsLight = matchMedia('(prefers-color-scheme: light)');
function pickedTheme() { try { return localStorage.getItem('fairsplit.theme'); } catch { return null; } }

function applyTheme(theme = pickedTheme() || (deviceIsLight.matches ? 'light' : 'dark')) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#e4f3f2' : '#0c3237';
  const button = document.getElementById('themeToggle');
  if (button) button.setAttribute('aria-label', `Switch to ${theme === 'light' ? 'dark' : 'light'} theme`);
}

function toggleTheme(button) {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  try { localStorage.setItem('fairsplit.theme', theme); } catch { /* private mode: lasts until the page closes */ }
  if (calm() || !document.startViewTransition) { applyTheme(theme); return; }
  // The new theme spreads out from the button
  const { left, top, width, height } = button.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)), root = document.documentElement;
  root.classList.add('theme-changing');
  const change = document.startViewTransition(() => applyTheme(theme));
  change.ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
    { duration: 450, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  change.finished.finally(() => root.classList.remove('theme-changing'));
}

applyTheme();
deviceIsLight.addEventListener('change', () => applyTheme());
document.addEventListener('DOMContentLoaded', () => applyTheme());
