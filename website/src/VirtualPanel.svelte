<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { VirtualPrinter, Slot } from '../../src/lib/editor-engine.js';
  import { rasterizeHosted } from './google-fonts';
  import { defaultStock } from '../../src/lib/label-stock';
  import { capabilities } from '../../src/lib/dymo.js';
  import type { setupPrinter } from './printer';
  import Printer from './Printer.svelte';

  let { busy, clear, feeding = $bindable(false), target = $bindable() }: {
    feeding?: boolean;
    busy: boolean;
    clear: HTMLButtonElement;
    target?: VirtualPrinter;
  } = $props();

  let panel = $state<HTMLDivElement>()!;
  let printer: ReturnType<typeof setupPrinter> | undefined;
  let error = $state('');
  let remaining = $state(0);
  let controller = new AbortController();

  // Reserve the virtual destination immediately, including while Three.js loads.
  // Never forward a failed virtual print to the connected USB printer.
  function select(model: string) {
    const { model: name, rollCount } = capabilities(model === 'twin' ? 34 : model === 'turbo' ? 33 : 32);
    target = {
      status: {
        ok: !!printer, status: printer ? 'Virtual' : 'Loading', model: name, rollCount,
        slots: rollCount === 2 ? ['Left', 'Right'] : ['Left'], jobCount: 0,
        checkedAt: new Date().toISOString(), message: 'Virtual printer'
      },
      async print(job) {
        if (job.stockId !== defaultStock) throw new Error('Virtual printing supports 30252 only.');
        const { canvas } = await rasterizeHosted(job);
        await feed(canvas, job.text, job.slot, job.quantity);
      },
      async reprint(entry, slot) {
        if (entry.stockId && entry.stockId !== defaultStock) throw new Error('Virtual printing supports 30252 only.');
        if (!entry.preview) throw new Error('Missing printed label snapshot.');
        const image = new Image();
        image.src = entry.preview;
        await image.decode();
        await feed(image, entry.text, slot, 1);
      }
    };
  }

  async function feed(image: CanvasImageSource, text: string, slot: Slot, copies: number) {
    const machine = printer;
    if (!machine || feeding) throw new Error('Virtual printer unavailable.');
    feeding = true;
    panel.scrollIntoView({ block: 'nearest' });
    const { signal } = controller;
    try {
      remaining = copies;
      if (!machine.print(text, slot === 'Left' ? 'left' : 'right', false, image, copies, n => remaining = n))
        throw new Error('Virtual printer busy.');
      await new Promise<void>(resolve => {
        const stage = panel;
        const done = () => {
          stage.removeEventListener('livmo:printed', done);
          signal.removeEventListener('abort', done);
          resolve();
        };
        stage.addEventListener('livmo:printed', done);
        signal.addEventListener('abort', done);
      });
    } finally {
      feeding = false;
      remaining = 0;
    }
  }

  function dispose() {
    controller.abort();
    printer?.destroy();
    printer = undefined;
  }
  onDestroy(dispose);

  function alignPrinter(stage: HTMLElement) {
    const tabs = stage.closest('.editorPanel')!.querySelector<HTMLElement>('.model-tabs')!;
    const observer = new ResizeObserver(() => {
      const bounds = tabs.getBoundingClientRect();
      const center = bounds.left + bounds.width / 2 - stage.getBoundingClientRect().left;
      stage.style.setProperty('--printer-center', `${center}px`);
    });
    observer.observe(stage);
    observer.observe(tabs);
    observer.observe(tabs.parentElement!);
    return () => observer.disconnect();
  }

  function exit() {
    dispose();
    target = undefined;
    error = '';
  }

  export async function start() {
    if (busy || target) return;
    controller = new AbortController();
    const { signal } = controller;
    select('450');
    await tick();
    panel.scrollIntoView({ block: 'nearest' });
    try {
      const { setupPrinter } = await import('./printer');
      if (signal.aborted) return;
      printer = setupPrinter(panel.closest<HTMLElement>('.editorPanel')!, clear, select, false);
      select('450');
    } catch {
      if (!signal.aborted) error = 'Could not load the virtual printer. Exit and try again.';
    }
  }
</script>

{#if target}
  <div class="simulating">
    <div class="virtual-stage" bind:this={panel} {@attach alignPrinter}>
      <Printer showTabs={false}>
        {#if remaining > 1}
          <button class="switch" type="button" onclick={() => printer?.stopAfterCurrent()}>Stop after this label</button>
        {:else}
          <button class="switch" type="button" disabled={busy || feeding} onclick={exit}>Exit virtual printer</button>
        {/if}
      </Printer>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
  </div>
{/if}

<style>
  .simulating {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .switch { grid-column: 1 / -1; }
  .virtual-stage {
    flex-basis: 100%;
  }
  .virtual-stage :global(.machine) { position: relative; }
  .virtual-stage :global(.printer-stage) {
    width: min(100%, clamp(210px, 28vh, 320px));
    margin-inline: auto;
    left: calc(var(--printer-center, 50%) - 50%);
  }
  .virtual-stage :global(.controls button), :global(.pile-controls button) {
    font: 600 14px system-ui;
    color: var(--text);
    border-color: var(--border-strong);
    background: var(--panel-subtle);
  }
  .virtual-stage :global(.controls button:enabled:hover), :global(.pile-controls button:enabled:hover) {
    color: var(--text-strong);
  }
  @media (min-width: 800px) and (max-width: 1020px), (min-width: 1120px) {
    .virtual-stage :global(.controls) {
      display: grid;
      grid-template-columns: 1fr auto;
      position: absolute;
      top: 50%;
      left: calc(var(--printer-center, 50%) + min(17vh, 170px));
      transform: translateY(-50%);
    }
  }
  :global(body:has(.simulating)) {
    position: relative;
    --paper-layer: 70;
  }
  :global(.pile-controls #clear-pile) {
    background: var(--sidebar-bg);
    box-shadow: var(--control-shadow);
    bottom: calc(28px + env(safe-area-inset-bottom));
  }
  @media (max-width: 1270px) {
    :global(.pile-controls #clear-pile) { bottom: calc(100px + env(safe-area-inset-bottom)); }
  }
  @media (max-width: 1020px) {
    :global(.pile-controls #clear-pile) { bottom: calc(166px + env(safe-area-inset-bottom)); }
  }
  :global(.pile-controls #clear-pile[hidden]) { display: none; }
  :global(.editorPanel:has(.simulating)) {
    overflow: visible;
    gap: 8px;
  }
  :global(.editorPanel:has(.simulating) .editPreview) { padding-block: 0; gap: 8px; }
  :global(.editorPanel:has(.simulating) .templateVars) { margin-top: 0; }
  @media (max-width: 719px) {
    .virtual-stage :global(.printer-stage) { width: min(56vw, 210px); }
    .virtual-stage :global(.controls) { margin-top: -5px; }
    .virtual-stage :global(.controls button) { font-size: 12px; padding-inline: 8px; }
  }
</style>
