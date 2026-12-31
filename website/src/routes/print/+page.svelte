<script lang="ts">
  import { onMount } from 'svelte';
  import '../../../../src/lib/editor.css';
  import VirtualPanel from '../../VirtualPanel.svelte';
  import ModelTabs from '../../ModelTabs.svelte';
  import GoogleFonts from '../../GoogleFonts.svelte';
  import { alias } from '../../google-fonts';
  import type { VirtualPrinter } from '../../../../src/lib/editor-engine.js';

  let virtualPrinter = $state.raw<VirtualPrinter>();
  let feeding = $state(false);
  let simulator = $state<VirtualPanel>()!;
  let googleFonts = $state<GoogleFonts>()!;
  let clear = $state<HTMLButtonElement>()!;
  let favorites = $state.raw<string[]>([]);
  const myFonts = $derived(favorites.map(name => ({ id: alias(name), label: name })));

  async function start() {
    const [{ default: Editor }, { browserEngine }] = await Promise.all([
      import('../../../../src/lib/LabelEditor.svelte'), import('../../browser-engine')
    ]);
    const engine = await browserEngine();
    const labels = await engine.labels();
    return { Editor, engine, data: { labels, selectedLabelId: null, selectedTemplateId: null, newLabel: false } };
  }
  // Keep the prerendered loading indicator mounted while IndexedDB opens.
  const library = new Promise<Awaited<ReturnType<typeof start>>>(resolve => {
    onMount(() => { resolve(start()); });
  });
</script>

<svelte:head>
  <title>Livmo Labels</title>
  <meta name="description" content="Design and print six DYMO LabelWriter label sizes from a browser over USB." />
</svelte:head>

<noscript><div class="editorLoading">Enable JavaScript to open the label editor.</div></noscript>
{#await library}
  <div class="editorLoading" role="status">
    <img src="/roll.svg" width="48" height="40" alt="Livmo" />
    <span>Opening your labels…</span>
  </div>
{:then app}
    <app.Editor data={app.data} engine={app.engine} {virtualPrinter} {myFonts} tryPrinter={() => simulator.start()} openFontPicker={sample => googleFonts.open(sample)}>
      {#snippet fontPicker(editor, lines, refresh)}
        <GoogleFonts bind:this={googleFonts} {editor} {lines} {refresh} bind:favorites />
      {/snippet}
      {#snippet printerSelector(disabled: boolean)}
        <ModelTabs disabled={disabled || feeding} />
      {/snippet}
      {#snippet printerPanel(busy: boolean)}
        <VirtualPanel bind:this={simulator} {busy} {clear} bind:feeding bind:target={virtualPrinter} />
      {/snippet}
    </app.Editor>
    <div class="controls pile-controls">
      <button id="clear-pile" type="button" bind:this={clear} hidden>Clear pile</button>
    </div>
{:catch}
  <div class="editorLoading" role="alert">Livmo couldn’t open your labels. Allow browser storage for this site and reload.</div>
{/await}

<style>
  :global(.titleActions .model-tabs) {
    --ink: var(--text-strong);
    --paper: var(--panel-bg);
    position: static;
    transform: none;
    width: 300px;
    height: 32px;
    margin-left: 16px;
    padding: 2px;
    border-radius: 6px;
    background: var(--panel-subtle);
    border-color: var(--border-strong);
    box-shadow: var(--control-shadow);
  }
  :global(.titleActions .model-tabs button) {
    padding: 0;
    font-family: inherit;
    font-size: 14px;
    font-weight: 500;
    line-height: 20px;
  }
  :global(.titleActions .model-tabs button[aria-selected=false]) {
    color: var(--text);
  }
  :global(.titleActions .model-tabs button[aria-selected=false]:enabled:hover) {
    color: var(--text-strong);
    background: color-mix(in srgb, var(--text-muted), transparent 88%);
  }
  @media (max-width: 1020px) {
    :global(.titleActions .model-tabs) {
      grid-column: 1 / -1;
      margin-left: 0;
      width: 100%;
      height: 50px;
    }
    :global(.titleActions .model-tabs button) { font-size: min(14px, 3.6vw); }
  }
</style>
