import { experienceURL } from './experience-route.js';

const CONTROL_SELECTOR = 'button, input, select';
const SKIP_LABEL_TAGS = new Set(['BUTTON', 'INPUT', 'OUTPUT', 'SCRIPT', 'SELECT', 'STYLE', 'TEXTAREA']);

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const err = new Error('Experience mount aborted');
  err.name = 'AbortError';
  return err;
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function rawLabelText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.nodeType !== 1 || SKIP_LABEL_TAGS.has(node.tagName)) return '';
  let out = '';
  for (let child = node.firstChild; child; child = child.nextSibling) out += rawLabelText(child);
  return out;
}

function labelOf(el, doc) {
  const ids = cleanText(el.getAttribute('aria-labelledby'));
  if (ids) {
    const text = ids.split(' ').map((id) => cleanText(doc.getElementById(id)?.textContent)).filter(Boolean).join(' ');
    if (text) return text;
  }
  const aria = cleanText(el.getAttribute('aria-label'));
  if (aria) return aria;
  if (el.labels?.length) {
    const text = Array.from(el.labels, (l) => cleanText(rawLabelText(l))).filter(Boolean).join(' ');
    if (text) return text;
  }
  const wrapped = el.closest('label');
  if (wrapped) {
    const text = cleanText(rawLabelText(wrapped));
    if (text) return text;
  }
  if (el.tagName === 'BUTTON') return cleanText(el.textContent);
  if (el.tagName === 'INPUT' && el.type === 'button') return cleanText(el.value);
  return cleanText(el.getAttribute('title') || el.name || el.id);
}

function isVisible(el, doc, win) {
  if (!el.isConnected || el.hidden || el.closest('[hidden], [aria-hidden="true"], template, [inert]')) return false;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkVisibilityCSS: true })) return false;
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const style = win.getComputedStyle?.(cur);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) return false;
  }
  const root = doc.documentElement?.getBoundingClientRect?.();
  if (root && (root.width > 0 || root.height > 0)) {
    const rect = el.getBoundingClientRect();
    if (el.getClientRects().length === 0 || rect.width <= 0 || rect.height <= 0) return false;
  }
  return true;
}

function classify(el) {
  if (el.disabled || el.readOnly || el.multiple || el.getAttribute('aria-disabled') === 'true') return null;
  if (el.matches(':disabled') || el.closest('a[href], area[href]')) return null;
  if (el.tagName === 'BUTTON') {
    const attr = (el.getAttribute('type') || '').toLowerCase();
    if (attr === 'submit' || el.hasAttribute('formaction') || (el.form && el.type === 'submit')) return null;
    return 'button';
  }
  if (el.tagName === 'SELECT') return 'select';
  if (el.tagName === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'button') return 'button';
    if (type === 'checkbox') return 'toggle';
    if (type === 'range' || type === 'number') return type;
  }
  return null;
}

function parseNum(raw, fallback) {
  if (raw === '' || raw == null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function collectControls(doc, win) {
  const counts = new Map();
  const items = [];
  for (const el of doc.querySelectorAll(CONTROL_SELECTOR)) {
    const kind = classify(el);
    if (!kind || !isVisible(el, doc, win)) continue;
    const label = labelOf(el, doc);
    const baseKey = el.id || el.name || label || kind;
    const count = (counts.get(baseKey) || 0) + 1;
    counts.set(baseKey, count);
    const item = { key: count === 1 ? baseKey : `${baseKey}#${count}`, id: el.id || '', name: el.name || '', label, kind, el };
    if (kind === 'toggle') item.value = Boolean(el.checked);
    else if (kind === 'range' || kind === 'number') {
      item.value = el.value === '' ? null : Number(el.value);
      item.min = parseNum(el.min, kind === 'range' ? 0 : undefined);
      item.max = parseNum(el.max, kind === 'range' ? 100 : undefined);
      item.step = el.step === 'any' ? undefined : parseNum(el.step, undefined);
    } else if (kind === 'select') {
      item.value = el.value;
      item.options = Array.from(el.options)
        .filter((o) => !o.disabled && !o.closest('optgroup[disabled]'))
        .map((o) => ({ value: o.value, label: cleanText(o.textContent) }));
    }
    items.push(item);
  }
  return items;
}

function findControl(items, key) {
  if (typeof key !== 'string' || !key) throw new TypeError('Control key must be a non-empty string');
  const exact = items.find((c) => c.key === key);
  if (exact) return exact;
  for (const field of ['id', 'name']) {
    const matches = items.filter((c) => c[field] === key);
    if (matches.length === 1) return matches[0];
  }
  const norm = cleanText(key).toLowerCase();
  const byLabel = items.filter((c) => c.label.toLowerCase() === norm);
  if (byLabel.length === 1) return byLabel[0];
  throw new Error(`Control not found or ambiguous: ${key}`);
}

function setInRealm(win, ctor, el, prop, val) {
  const setter = Object.getOwnPropertyDescriptor(win[ctor]?.prototype || {}, prop)?.set;
  if (setter) setter.call(el, val);
  else el[prop] = val;
  if (typeof win.Event === 'function') {
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }
}

// Bind the first same-origin document only. No polling, event loop or
// renderer remains active on the host after the frame is released.
export function mountExperience(container,id,{base,signal,title,params,timeout=30000}={}){
  const doc=container?.ownerDocument,win=doc?.defaultView;
  if(!win || !container.isConnected)throw new TypeError('Expected a connected container');
  if(!Number.isFinite(timeout)||timeout<=0||timeout>2147483647)throw new RangeError('Invalid timeout');
  const root=new URL(base??'./',doc.baseURI);
  const target=new URL(experienceURL(id,{base:root,params}));
  if(target.origin!==win.location.origin)throw new TypeError('Expected a same-origin experience');
  const frame=doc.createElement('iframe');
  frame.title=title||id;
  frame.referrerPolicy='same-origin';
  frame.allowFullscreen=true;
  Object.assign(frame.style,{display:'block',width:'100%',height:'100%',border:'0'});
  let active=null,disposed=false,resolveReady,rejectReady;
  const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});
  const timer=win.setTimeout(()=>teardown(new Error('Experience load timed out')),timeout);
  const abort=()=>teardown(abortError(signal));
  function teardown(error){
    if(disposed)return;
    disposed=true;
    win.clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    frame.removeEventListener('load',load);
    frame.removeEventListener('error',failed);
    frame.remove();
    active=null;
    rejectReady(error??new Error('Experience disposed'))
  }
  function failed(){teardown(new Error('Experience failed to load'))}
  function load(){
    const child=frame.contentDocument;
    if(child?.URL==='about:blank')return;
    if(!child || child.location.pathname!==target.pathname || (active && child!==active) ||
       !child.querySelector('button,canvas,select,input'))return failed();
    active=child;
    win.clearTimeout(timer);
    resolveReady()
  }
  function activeContext(){
    if(!active || active!==frame.contentDocument || !frame.isConnected || active.location.pathname!==target.pathname)return null;
    return {doc:active,win:active.defaultView}
  }
  if(signal?.aborted)abort();
  else{
    frame.addEventListener('load',load);
    frame.addEventListener('error',failed);
    signal?.addEventListener('abort',abort,{once:true});
    frame.src=target.href;
    try{container.appendChild(frame)}catch(error){teardown(error)}
  }

  function requireContext() {
    const ctx = activeContext();
    if (!ctx) throw new Error('Experience is not active');
    return ctx;
  }

  return {
    frame,
    ready,
    controls() {
      const ctx = activeContext();
      return ctx ? collectControls(ctx.doc, ctx.win).map(({ el: _el, ...desc }) => desc) : [];
    },
    press(key) {
      const ctx = requireContext();
      const ctrl = findControl(collectControls(ctx.doc, ctx.win), key);
      if (ctrl.kind !== 'button' && ctrl.kind !== 'toggle') throw new TypeError(`Control "${ctrl.key}" cannot be pressed`);
      ctrl.el.click();
      return ctrl.kind === 'toggle' ? Boolean(ctrl.el.checked) : true;
    },
    set(key, value) {
      const ctx = requireContext();
      const ctrl = findControl(collectControls(ctx.doc, ctx.win), key);
      if (ctrl.kind === 'toggle') {
        if (typeof value !== 'boolean') throw new TypeError('Toggle value must be a boolean');
        setInRealm(ctx.win, 'HTMLInputElement', ctrl.el, 'checked', value);
        return Boolean(ctrl.el.checked);
      }
      if (ctrl.kind === 'range' || ctrl.kind === 'number') {
        const num = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
        if (!Number.isFinite(num)) throw new TypeError('Numeric control value must be finite');
        let next = num;
        if (ctrl.min !== undefined && next < ctrl.min) next = ctrl.min;
        if (ctrl.max !== undefined && next > ctrl.max) next = ctrl.max;
        setInRealm(ctx.win, 'HTMLInputElement', ctrl.el, 'value', String(next));
        return Number(ctrl.el.value);
      }
      if (ctrl.kind === 'select') {
        const raw = String(value);
        const match = ctrl.options.find((o) => o.value === raw) || ctrl.options.find((o) => o.label === cleanText(raw));
        if (!match) throw new RangeError(`Invalid option for "${ctrl.key}"`);
        setInRealm(ctx.win, 'HTMLSelectElement', ctrl.el, 'value', match.value);
        return ctrl.el.value;
      }
      throw new TypeError(`Control "${ctrl.key}" cannot be set`);
    },
    dispose() { teardown(); }
  };
}
