let timer = null;

export function toast(message, { danger = false } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast${danger ? ' toast--danger' : ''}`;
  el.setAttribute('role', danger ? 'alert' : 'status');
  el.textContent = message;
  root.append(el);

  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    el.remove();
    timer = null;
  }, 3200);
}
