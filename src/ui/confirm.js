import { escapeHtml } from './html.js';

let currentClose = null;

function closeCurrent() {
  if (typeof currentClose === 'function') currentClose();
}

export function openModal({ title, body, actions = [], onMount, onClose } = {}) {
  closeCurrent();

  const root = document.getElementById('modal-root');
  const layer = document.createElement('div');
  layer.className = 'modal-layer';
  layer.innerHTML = `
    <div class="modal-backdrop" data-modal-backdrop></div>
    <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title || '')}">
      <div class="modal__head">
        <h2 class="modal__title">${escapeHtml(title || '')}</h2>
        <button class="modal__close" type="button" data-modal-backdrop aria-label="关闭">×</button>
      </div>
      <div class="modal__body">${body || ''}</div>
      <div class="modal__actions"></div>
    </div>
  `;
  root.append(layer);

  const bodyEl = layer.querySelector('.modal__body');
  const actionsEl = layer.querySelector('.modal__actions');
  let closed = false;

  const api = {
    el: layer,
    body: bodyEl,
    close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKeydown);
      layer.remove();
      if (currentClose === api.close) currentClose = null;
      if (typeof onClose === 'function') onClose();
    },
    setError(message) {
      let el = bodyEl.querySelector('.modal__error');
      if (!el) {
        el = document.createElement('p');
        el.className = 'modal__error field-error';
        bodyEl.append(el);
      }
      el.textContent = message;
    },
  };

  function onKeydown(event) {
    if (event.key === 'Escape') api.close();
  }
  document.addEventListener('keydown', onKeydown);

  layer.querySelectorAll('[data-modal-backdrop]').forEach((el) => {
    el.addEventListener('click', () => api.close());
  });

  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn${action.primary ? ' btn--primary' : ''}${action.danger ? ' btn--danger' : ''}`;
    button.textContent = action.label;
    button.addEventListener('click', async () => {
      if (!action.onClick) {
        api.close();
        return;
      }
      button.disabled = true;
      try {
        const keepOpen = await action.onClick(api);
        if (keepOpen !== false) api.close();
      } finally {
        button.disabled = false;
      }
    });
    actionsEl.append(button);
  }

  currentClose = api.close;
  if (typeof onMount === 'function') onMount(api);
  const focusable = bodyEl.querySelector('input, textarea, select');
  if (focusable) focusable.focus();

  return api;
}

export function confirmDialog({
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openModal({
      title,
      body: `<p class="modal__text">${escapeHtml(message)}</p>`,
      actions: [
        { label: cancelText, onClick: () => settle(false) },
        {
          label: confirmText,
          primary: !danger,
          danger,
          onClick: () => settle(true),
        },
      ],
      onClose: () => settle(false),
    });
  });
}

export function promptDialog({
  title,
  label,
  value = '',
  placeholder = '',
  confirmText = '保存',
  validate,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    openModal({
      title,
      body: `
        <label class="field">
          <span class="field__label">${escapeHtml(label || '')}</span>
          <input class="input" name="value" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}">
        </label>
      `,
      actions: [
        { label: '取消', onClick: () => settle(null) },
        {
          label: confirmText,
          primary: true,
          onClick: (api) => {
            const input = api.body.querySelector('input[name="value"]');
            const text = input ? input.value.trim() : '';
            const error = validate ? validate(text) : (text ? '' : '不能为空');
            if (error) {
              api.setError(error);
              return false;
            }
            settle(text);
            return true;
          },
        },
      ],
      onClose: () => settle(null),
    });
  });
}
