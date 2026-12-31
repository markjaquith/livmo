<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { Editor } from '@tiptap/core';
  import type { RichLine } from '../../src/lib/label';
  import { alias, families, googleFamily, isGoogleFont, prepareFonts } from './google-fonts';

  let { editor, lines, refresh, favorites = $bindable() }: {
    editor: Editor; lines: RichLine[]; refresh: () => void; favorites: string[];
  } = $props();
  let dialog: HTMLDialogElement;
  let opened = $state(false);
  let query = $state('');
  let filter = $derived(query.trim().toLowerCase());
  let matches = $derived(families.filter(name => name.toLowerCase().includes(filter)));
  let choice = $state('');
  const storageKey = 'livmo-google-favorites';
  const saved = $derived(favorites.includes(choice));
  let storageError = $state('');

  onMount(() => {
    // The form fills the dialog, so only backdrop clicks target the dialog itself.
    let startedOutside = false;
    dialog.onpointerdown = event => { startedOutside = event.target === dialog; };
    dialog.onclick = event => {
      if (startedOutside && event.target === dialog) dialog.close();
      startedOutside = false;
    };
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      if (Array.isArray(stored)) {
        const names = new Set(stored);
        favorites = families.filter(name => names.has(name));
      }
    } catch {
      // A missing or unreadable list must not prevent editing.
    }
  });

  function toggleFavorite() {
    const next = saved ? favorites.filter(name => name !== choice)
      : [...favorites, choice].sort((a, b) => a.localeCompare(b));
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      favorites = next;
      storageError = '';
    } catch {
      storageError = 'Couldn’t update My Fonts. Allow site storage and try again.';
    }
  }
  let sample = $state('');
  const standardSample = 'The quick brown fox jumps over the lazy dog.\n0 1 2 3 4 5 6 7 8 9';
  let bold = $state(false);
  let italic = $state(false);
  let preview = $state('');
  let loading = $state(false);
  let error = $state('');
  let labelError = $state('');
  let retry = $state(0);
  let selection = $state.raw({ from: 0, to: 0 });
  let attempt = 0;

  // Reopening, undo, style changes and template substitution can all need new faces.
  $effect(() => {
    retry;
    const runs = lines.flatMap(line => line.segments);
    let current = true;
    labelError = '';
    if (runs.some(run => isGoogleFont(run.fontFamily))) {
      prepareFonts(runs).then(() => {
        if (current) refresh();
      }).catch(reason => {
        if (current) labelError = reason.message;
      });
    }
    return () => { current = false; };
  });

  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelPreview() {
    clearTimeout(previewTimer);
    attempt++;
  }
  onDestroy(cancelPreview);

  function choose(name: string, searching = false) {
    cancelPreview();
    choice = name;
    preview = error = storageError = '';
    loading = !!name;
    if (!name) return;
    if (searching) previewTimer = setTimeout(load, 250);
    else void load();
  }

  function open() {
    const { from, to } = editor.state.selection;
    selection = { from, to };
    sample = editor.state.doc.textBetween(from, to, '\n').trim() || editor.getText({ blockSeparator: '\n' }).trim();
    bold = editor.isActive('bold');
    italic = editor.isActive('italic');
    query = '';
    choose(googleFamily(editor.getAttributes('textStyle').fontFamily) ?? '');
    opened = true;
    dialog.showModal();
  }

  async function load() {
    const id = ++attempt;
    loading = true;
    error = '';
    const fontFamily = alias(choice);
    try {
      await prepareFonts([{ fontFamily, text: sample + standardSample, bold, italic }]);
      if (id === attempt) preview = fontFamily;
    } catch (reason) {
      if (id === attempt) error = (reason as Error).message;
    } finally {
      if (id === attempt) loading = false;
    }
  }

  function apply() {
    dialog.close();
    editor.chain().focus().setTextSelection(selection).setFontFamily(preview).run();
  }
</script>

<button type="button" class="trigger" aria-haspopup="dialog" onclick={open}>Google Fonts…</button>
{#if labelError}
  <span role="alert">{labelError} <button type="button" onclick={() => retry++}>Retry</button></span>
{/if}
<dialog bind:this={dialog} aria-labelledby="google-title" onclose={() => { opened = false; cancelPreview(); }}>
  <form onsubmit={event => event.preventDefault()}>
    <header>
      <h2 id="google-title">Google Fonts</h2>
      <button type="button" class="close" aria-label="Close Google Fonts" onclick={() => dialog.close()}>×</button>
    </header>
    <input type="search" aria-label="Search Google Fonts" placeholder="Search by family name"
      value={query} oninput={event => { query = event.currentTarget.value; choose(filter ? matches[0] ?? '' : '', true); }} />
    <span role="status">{matches.length} {matches.length === 1 ? 'family' : 'families'}</span>
    <select aria-label="Google font family" value={choice} disabled={!matches.length}
      onchange={event => choose(event.currentTarget.value)}>
      {#if !choice}<option value="" disabled>{matches.length ? 'Choose a family' : 'No matches'}</option>{/if}
      {#each opened ? matches : [] as name (name)}
        <option value={name}>{name}</option>
      {/each}
    </select>
    <div class="previews" role="status">
      {#if preview}
        <div class="labels" style:font-family={preview} style:font-weight={bold ? 700 : 400} style:font-style={italic ? 'italic' : 'normal'}>
          {#if sample}
            <div class="sample" dir="auto">{sample}</div>
          {/if}
          <div class="sample" lang="en">{standardSample}</div>
        </div>
      {:else if error}
        {error} <button type="button" onclick={load}>Retry</button>
      {:else}
        {loading ? 'Loading…' : matches.length ? 'Choose a family to preview it.' : 'No matching families.'}
      {/if}
    </div>
    {#if selection.from === selection.to}
      <p>Select text first to format it, or apply at the cursor to type in this font.</p>
    {/if}
    {#if storageError}<p role="alert">{storageError}</p>{/if}
    <div class="actions">
      <button type="button" disabled={!preview} onclick={apply}>Apply</button>
      <button type="button" disabled={!choice} onclick={toggleFavorite} title={saved ? 'Remove from My Fonts' : 'Add to My Fonts'}>
        {saved ? 'Remove' : 'Add'}
      </button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    margin: auto;
    padding: 0;
    width: min(26rem, 94vw);
    max-height: 90dvh;
    border: 1px solid var(--border);
    border-radius: 12px;
    color: var(--text-strong);
    background: var(--panel-bg);
    font-size: 14px;
  }
  dialog::backdrop { background: rgb(0 0 0 / 48%); }
  form { display: grid; gap: 12px; padding: 18px; grid-template-columns: minmax(0, 1fr); }
  header { display: flex; align-items: center; justify-content: space-between; }
  .close { width: 44px; margin: -10px -10px -6px 0; background: transparent; border-color: transparent; font-size: 26px; line-height: 1; }
  h2 { font-size: 20px; font-weight: 700; }
  button, input, select {
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--panel-subtle);
    color: var(--text-strong);
    font-size: 16px;
    padding: 0 8px;
    min-height: 44px;
  }
  button { cursor: pointer; font-size: 14px; font-weight: 600; }
  button:disabled { opacity: .5; cursor: default; }
  button:enabled:hover { border-color: var(--text-muted); }
  .trigger { min-height: 32px; font-size: 13px; }
  .labels { display: grid; gap: 10px; font-size: clamp(22px, 6vw, 26px); line-height: 1.3; }
  .sample { padding: 12px; background: white; color: #111827; border: 1px solid var(--border); border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .sample:first-child:not(:only-child) { max-height: 22dvh; overflow: auto; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .actions button { flex: 1; }
  [role=alert] { font-size: 14px; }
</style>
