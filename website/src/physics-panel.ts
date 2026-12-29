import { controls, settings } from './physics-settings';

const storageKey = 'livmo:physics:v1';
const panel = document.createElement('details');
panel.id = 'physics-panel';
panel.innerHTML = `
  <summary>Debug</summary>
  <div class="body">
    <div class="actions"><button type="button" class="batch">Print 6 labels</button></div>
    <details open>
      <summary>Physics</summary>
      <div class="sliders"></div>
      <div class="actions">
        <button type="button" class="reset" title="Reset to defaults">Reset</button>
        <button type="button" class="copy">Copy JSON</button>
        <button type="button" class="download">Download JSON</button>
      </div>
      <div role="status"></div>
      <textarea hidden readonly aria-label="Physics JSON"></textarea>
    </details>
  </div>
  <style>
    #physics-panel {
      position: fixed;
      z-index: 100;
      left: max(.75rem, env(safe-area-inset-left));
      bottom: max(.75rem, env(safe-area-inset-bottom));
      background: var(--ink);
      color: var(--paper);
      font-size: .875rem;
      border-radius: .85rem;
      box-shadow: 0 4px 24px #18171433;
      accent-color: #ff795d;
    }
    body:has(#clear-pile:not([hidden])) #physics-panel[open] {
      bottom: calc(max(.75rem, env(safe-area-inset-bottom)) + 52px);
    }
    #physics-panel summary { padding: 0 1rem; line-height: 44px; font-weight: 750; cursor: pointer; }
    #physics-panel summary::marker { color: #ff795d; }
    #physics-panel details summary { padding: 0; }
    #physics-panel .body {
      width: min(21rem, 100vw - 1.5rem);
      max-height: 62dvh;
      overflow: auto;
      overscroll-behavior: contain;
      padding: 0 .85rem .75rem;
    }
    #physics-panel label { display: block; padding: .5rem 0; border-top: 1px solid #ffffff26; }
    #physics-panel label span { float: right; color: #ffab98; font-variant-numeric: tabular-nums; }
    #physics-panel input { display: block; width: 100%; margin: 0; height: 1.75rem; cursor: pointer; }
    #physics-panel .actions { display: flex; flex-wrap: wrap; gap: .35rem; }
    #physics-panel button {
      flex: auto;
      background: #ffffff18;
      border: none;
      border-radius: .45rem;
      font: inherit;
      font-size: .8125rem;
      font-weight: 650;
      color: inherit;
      cursor: pointer;
      min-height: 36px;
    }
    #physics-panel button:hover { background: #ffffff32; }
    #physics-panel :focus-visible { outline: 2px solid #ffab98; outline-offset: 2px; }
    #physics-panel [role=status]:not(:empty) { margin-top: .6rem; }
    #physics-panel textarea { width: 100%; margin-top: .5rem; font-size: 1rem; }
    @media (max-width: 820px) {
      #physics-panel .body { max-height: 30dvh; }
    }
    @media (pointer: coarse) {
      #physics-panel input, #physics-panel button { min-height: 44px; }
    }
  </style>`;
document.body.append(panel);
panel.querySelector('.batch')!.addEventListener('click', () => {
  window.dispatchEvent(new Event('livmo:debug-print'));
});

panel.addEventListener('toggle', () => {
  if (!panel.open) return;
  const printer = document.querySelector('#printer')!.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  if (printer.left < bounds.right && printer.top < innerHeight && printer.bottom > bounds.top) {
    window.scrollBy({ top: printer.bottom - bounds.top + 12, behavior: 'instant' });
  }
});

const sliders = panel.querySelector('.sliders')!;
const status = panel.querySelector('[role=status]')!;
const fallback = panel.querySelector('textarea')!;
const json = () => JSON.stringify(settings, null, 2);

function changed() {
  fallback.hidden = true;
  status.textContent = '';
  try {
    localStorage.setItem(storageKey, json());
  } catch {
    status.textContent = 'Settings will last until reload.';
  }
  window.dispatchEvent(new Event('livmo:physics-change'));
}

function restore(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
  } catch {
    // Storage may be unavailable or contain invalid JSON.
  }
  return {};
}

const saved = restore();
const resets: Array<() => void> = [];
for (const [key, control] of Object.entries(controls)) {
  const { label, min, max, step, unit } = control;
  const row = document.createElement('label');
  const value = document.createElement('span');
  const slider = document.createElement('input');
  Object.assign(slider, { type: 'range', min, max, step });
  slider.setAttribute('aria-label', label);
  row.append(value, label, slider);
  sliders.append(row);

  function update() {
    settings[key] = slider.valueAsNumber;
    value.textContent = slider.value + (unit ? ` ${unit}` : '');
    slider.setAttribute('aria-valuetext', value.textContent);
  }
  slider.oninput = () => {
    update();
    changed();
  };
  resets.push(() => {
    slider.valueAsNumber = control.default;
    update();
  });
  const stored = saved[key];
  // Native range inputs also snap restored values to the current step.
  slider.valueAsNumber = typeof stored === 'number' && stored >= min && stored <= max
    ? stored : control.default;
  update();
}
changed();

panel.querySelector('button.reset')!.addEventListener('click', () => {
  resets.forEach(reset => reset());
  changed();
});

panel.querySelector('button.copy')!.addEventListener('click', async () => {
  const text = json();
  try {
    await navigator.clipboard.writeText(text);
    fallback.hidden = true;
    status.textContent = 'JSON copied.';
  } catch {
    status.textContent = 'Copy the selected JSON:';
    fallback.value = text;
    fallback.hidden = false;
    fallback.focus();
    fallback.select();
  }
});

panel.querySelector('button.download')!.addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([json()], { type: 'application/json' }));
  link.download = 'livmo-physics.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
