/** Tiny DOM helpers (no framework). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function pad(n, w = 2) {
  return String(Math.floor(n)).padStart(w, '0');
}

export function fmtClock(ms, withHours = true) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return withHours ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(mm + hh * 60)}:${pad(ss)}`;
}

export function fmtTimeOfDay(d = new Date()) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** styled range slider bound to a value; returns { root, set(value) } */
export function slider({ min, max, step, value, onInput, onChange, format }) {
  const input = h('input', { type: 'range', min, max, step, value, class: 'range' });
  const fill = () => input.style.setProperty('--v', `${((input.value - min) / (max - min)) * 100}%`);
  input.addEventListener('input', () => {
    fill();
    onInput?.(parseFloat(input.value));
    if (format) readout.textContent = format(parseFloat(input.value));
  });
  input.addEventListener('change', () => onChange?.(parseFloat(input.value)));
  const readout = h('span', { class: 'readout' }, format ? format(value) : value);
  fill();
  return {
    input,
    readout,
    set(v) {
      if (document.activeElement === input && input.matches(':active')) return;
      if (parseFloat(input.value) === v) return;
      input.value = v;
      fill();
      if (format) readout.textContent = format(v);
    },
  };
}
