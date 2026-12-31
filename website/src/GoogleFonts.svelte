<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import FontSpecimen from './FontSpecimen.svelte';
  import type { Editor } from '@tiptap/core';
  import { Button } from '../../src/lib/components/ui/button/index.js';
  import type { RichLine } from '../../src/lib/label';
  import { alias, families, fontGroups, googleFamily, isGoogleFont, prepareFonts, standardSample } from './google-fonts';

  let { editor, lines, refresh, favorites = $bindable() }: {
    editor: Editor; lines: RichLine[]; refresh: () => void; favorites: string[];
  } = $props();
  let dialog: HTMLDialogElement;
  let searchInput: HTMLInputElement;
  let opened = $state(false);
  let query = $state('');
  let filter = $derived(query.trim().toLowerCase());
  let group = $state('All');
  let matches = $derived((fontGroups[group] ?? families).filter(name => name.toLowerCase().includes(filter)));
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
      storageError = 'Couldn’t update favorites. Allow site storage and try again.';
    }
  }
  let sample = $state('');
  let bold = $state(false);
  let italic = $state(false);
  let uppercase = $state(false);
  let list: HTMLDivElement;
  let height = $state(0);
  let scroll = $state(0);
  const rowHeight = 96;
  const first = $derived(Math.max(0, Math.floor(scroll / rowHeight) - 1));
  const visible = $derived(opened ? matches.slice(first, Math.ceil((scroll + height) / rowHeight) + 1) : []);
  const active = $derived(matches.indexOf(choice));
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
    void tick().then(() => {
      if (!opened || choice !== name) return;
      const top = active * rowHeight;
      if (active < 0 || searching) list.scrollTop = 0;
      else if (top < list.scrollTop) list.scrollTop = top;
      else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
      scroll = list.scrollTop;
    });
    if (!name) return;
    if (searching) previewTimer = setTimeout(load, 250);
    else void load();
  }

  function changeGroup(next: string) {
    group = next;
    choose(filter ? matches[0] ?? '' : '', true);
  }

  function stepFamily(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const index = event.key === 'ArrowDown' ? active + 1 : event.key === 'ArrowUp' ? active - 1
      : event.currentTarget === list && event.key === 'Home' ? 0
      : event.currentTarget === list && event.key === 'End' ? matches.length - 1 : undefined;
    if (index === undefined) return;
    event.preventDefault();
    const next = matches[index];
    if (next) choose(next);
  }

  function open() {
    const { from, to } = editor.state.selection;
    selection = { from, to };
    sample = editor.state.doc.textBetween(from, to, '\n').trim() || editor.getText({ blockSeparator: '\n' }).trim();
    bold = italic = uppercase = false;
    query = '';
    group = 'All';
    choose(googleFamily(editor.getAttributes('textStyle').fontFamily) ?? '');
    opened = true;
    dialog.showModal();
    searchInput.focus();
  }

  async function load() {
    const id = ++attempt;
    loading = true;
    error = '';
    const fontFamily = alias(choice);
    try {
      await prepareFonts([{ fontFamily, text: sample || standardSample,
        bold: editor.isActive('bold'), italic: editor.isActive('italic') }]);
      if (id === attempt) preview = fontFamily;
    } catch (reason) {
      if (id === attempt) error = (reason as Error).message;
    } finally {
      if (id === attempt) loading = false;
    }
  }

  function fitPreview(grid: HTMLElement) {
    const rows = Array.from(grid.children);
    const observer = new ResizeObserver(([entry]) => {
      if (!entry?.contentRect.height) return;
      const { height } = entry.contentRect;
      // Preserve the original wrap count for each row, including multiline labels.
      grid.style.removeProperty('font-size');
      const style = getComputedStyle(grid);
      const lineHeight = parseFloat(style.lineHeight);
      const lines = rows.map(row => Math.round(row.getBoundingClientRect().height / lineHeight));
      let low = Math.floor(parseFloat(style.fontSize));
      let high = Math.min(42, Math.floor(height / rows.length));
      // Measure the actual loaded faces. All probes finish before the next paint.
      while (low < high) {
        const size = Math.ceil((low + high) / 2);
        grid.style.fontSize = `${size}px`;
        const step = parseFloat(style.lineHeight);
        const fits = grid.getBoundingClientRect().height <= height + 0.5 &&
          rows.every((row, i) => Math.round(row.getBoundingClientRect().height / step) <= lines[i]!);
        if (fits) low = size;
        else high = size - 1;
      }
      grid.style.fontSize = `${low}px`;
    });
    observer.observe(grid.parentElement!);
    return () => observer.disconnect();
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
      <button type="button" class="close" aria-label="Close Google Fonts" onclick={() => dialog.close()}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="3">
          <path d="M4 4L16 16M16 4L4 16" />
        </svg>
      </button>
    </header>
    {#snippet chevron()}
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M3 5.5L8 10.5L13 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    {/snippet}
    <div class="filters">
      <input bind:this={searchInput} type="search" aria-label="Search Google Fonts" placeholder="Search fonts" onkeydown={stepFamily}
        value={query} oninput={event => { query = event.currentTarget.value; choose(filter ? matches[0] ?? '' : '', true); }} />
      <div class="family">
        <select aria-label="Filter Google Fonts" value={group} onchange={event => changeGroup(event.currentTarget.value)}>
          {#each Object.keys(fontGroups) as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
        {@render chevron()}
      </div>
    </div>
    <div class="toolbar">
      <span role="status">{matches.length} {matches.length === 1 ? 'family' : 'families'}</span>
      <div role="group" aria-label="Sample style">
        <Button variant="outline" size="sm" aria-label="Uppercase sample" aria-pressed={uppercase} onclick={() => uppercase = !uppercase}>AA</Button>
        <Button variant="outline" size="sm" aria-label="Bold sample" aria-pressed={bold} onclick={() => bold = !bold}><strong>B</strong></Button>
        <Button variant="outline" size="sm" aria-label="Italic sample" aria-pressed={italic} onclick={() => italic = !italic}><em>I</em></Button>
      </div>
    </div>
    <div class="results" bind:this={list} bind:clientHeight={height} onscroll={() => scroll = list.scrollTop}
      role="listbox" aria-label="Google font family" tabindex="0" onkeydown={stepFamily}
      aria-activedescendant={active >= first && active < first + visible.length ? `font-${active}` : undefined}>
      <div class="track" style:height={`${matches.length * rowHeight}px`}>
        {#each visible as name, i (name)}
          <div role="option" id={`font-${first+i}`} aria-label={name} aria-selected={choice === name}
            aria-posinset={first+i+1} aria-setsize={matches.length} tabindex="-1"
            style:top={`${(first+i)*rowHeight}px`} style:height={`${rowHeight}px`}
            onclick={() => { list.focus({ preventScroll: true }); choose(name); }}
            onkeydown={stepFamily}>
            <FontSpecimen family={name} {bold} {italic} {uppercase} />
          </div>
        {:else}
          {#if !matches.length}No matching families.{/if}
        {/each}
      </div>
    </div>
    <div class="previews" role="status">
      {#if preview}
        <div class="specimens" style:font-family={preview} {@attach fitPreview}>
          <div class="sample" dir="auto" style:font-weight={editor.isActive('bold') ? 700 : 400}
            style:font-style={editor.isActive('italic') ? 'italic' : 'normal'}>{sample || standardSample}</div>
        </div>
      {:else if error}
        {error} <button type="button" onclick={load}>Retry</button>
      {:else}
        {loading ? 'Loading…' : 'Choose a family to preview your label.'}
      {/if}
    </div>
    {#if selection.from === selection.to}
      <p>Select text first to format it, or apply at the cursor to type in this font.</p>
    {/if}
    {#if storageError}<p role="alert">{storageError}</p>{/if}
    <div class="actions">
      <span>{choice}</span>
      <Button class="shadow-[var(--control-shadow)] disabled:shadow-none" size="lg" disabled={!preview} onclick={apply}>Apply</Button>
      <Button class="shadow-[var(--control-shadow)] disabled:shadow-none" size="lg" variant="outline" disabled={!choice} aria-pressed={saved} onclick={toggleFavorite} title={saved ? 'Remove from favorites' : 'Add to favorites'}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linejoin="round">
          <path d="m12 2 3.1 6.4 7.1 1-5.1 5 1.2 7-6.3-3.3-6.3 3.3 1.2-7-5.1-5 7.1-1Z" />
        </svg>
        Favorite
      </Button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    margin: auto;
    padding: 0;
    width: min(64rem, 94vw);
    height: min(42rem, 92dvh);
    border: 1px solid var(--border);
    border-radius: 12px;
    color: var(--text-strong);
    background: var(--panel-bg);
    font-size: 14px;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 48%);
    backdrop-filter: blur(6px);
  }
  form { display: flex; flex-direction: column; gap: 12px; padding: 18px; box-sizing: border-box; height: 100%; }
  form > * { flex-shrink: 0; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; }
  .toolbar :global([aria-pressed=true]) { color: var(--panel-bg); background: var(--text-strong); }
  .results {
    flex: 1 1 0;
    min-height: 96px;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    background: white;
    color: #111827;
    border-radius: 6px;
  }
  .track { position: relative; }
  [role=option] { position: absolute; inset-inline: 0; display: grid; align-items: center; padding: 0 14px; cursor: pointer; border-bottom: 1px solid #e5e7eb; }
  [role=option]:hover { background: #f6f7fa; }
  [role=option][aria-selected=true] { background: #e8ebf0; box-shadow: inset 4px 0 #374151; }
  .previews { height: 84px; overflow: auto; background: white; color: #111827; padding: 10px 12px; border-radius: 6px; }
  header { display: flex; align-items: center; justify-content: space-between; }
  .close { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; margin: -10px -10px -6px 0; background: transparent; border-color: transparent; }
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
  dialog :is(input, select, button):focus-visible { outline: 2px solid var(--text-muted); outline-offset: 2px; }
  input::-webkit-search-cancel-button {
    appearance: none;
    width: 20px;
    height: 20px;
    cursor: pointer;
    background: var(--text-muted);
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M5 5L15 15M15 5L5 15' stroke='black' stroke-width='2'/%3E%3C/svg%3E") center / contain no-repeat;
  }
  .filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
  .filters input { min-width: 0; }
  .family { position: relative; display: flex; align-items: center; }
  .family select { appearance: none; width: 100%; padding-right: 40px; }
  .family svg { position: absolute; right: 10px; pointer-events: none; }
  button { cursor: pointer; font-size: 14px; font-weight: 600; }
  button:disabled { opacity: .5; cursor: default; }
  button:enabled:hover { border-color: var(--text-muted); }
  .trigger { min-height: 32px; font-size: 13px; }
  .specimens { display: grid; min-height: 100%; align-content: center; font-size: 20px; line-height: 1.3; }
  .sample { white-space: pre-wrap; overflow-wrap: anywhere; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  .actions span { align-self: center; margin-right: auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .actions :global([data-slot="button"]) { min-width: 88px; min-height: 44px; }
  [role=alert] { font-size: 14px; }
</style>
