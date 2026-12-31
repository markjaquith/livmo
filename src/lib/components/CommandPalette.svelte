<script module lang="ts">
  import History from '@lucide/svelte/icons/history';
  import LayoutTemplate from '@lucide/svelte/icons/layout-template';
  import Search from '@lucide/svelte/icons/search';
  import Tag from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import { fragments, navigationStep, scopes, searchCommands, type Scope, type SearchItem } from '#lib/command-search.js';
  export type Command = SearchItem & { icon: typeof Search; run: () => void };
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import type { EditorEngine } from '#lib/editor-engine.js';
  import { extractTemplateVariables, parseStoredRichLines, tiptapDocFromLines, type LabelRecord } from '#lib/label.js';
  import type { PrintHistorySummary } from '#lib/print-history.js';

  let { actions, library, engine, onOpen, onInspect }: {
    actions: Command[];
    library: LabelRecord[];
    engine: EditorEngine;
    onOpen: (label: LabelRecord) => void;
    onInspect: (entry: PrintHistorySummary, entries: PrintHistorySummary[]) => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let list: HTMLDivElement;
  let shortcut = $state('Ctrl K');
  let open = $state(false);
  let query = $state('');
  let scope = $state<Scope>('All');
  let activeId = $state('');
  let history = $state.raw<PrintHistorySummary[]>([]);
  let historyStatus = $state('');
  let selectedWithEnter = false;

  function preview({ kind, contentJson, text, fontFamily }: LabelRecord) {
    if (kind === 'label') return text;
    let doc;
    if (contentJson) {
      try {
        doc = JSON.parse(contentJson);
      } catch {
        // Fall back to legacy lines or plain text.
      }
    }
    if (doc?.type !== 'doc') doc = tiptapDocFromLines(parseStoredRichLines(contentJson, text, fontFamily));
    return extractTemplateVariables(doc).map((key) => `{{${key}}}`).join(' ') || text;
  }

  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
  let saved = $derived.by((): Command[] => {
    if (!open) return [];
    return library.map((label) => ({
      group: label.kind === 'label' ? 'Labels' : 'Templates',
      id: `${label.kind}-${label.id}`, title: label.name, detail: preview(label),
      icon: label.kind === 'label' ? Tag : LayoutTemplate, hint: 'Open',
      run: () => onOpen(label)
    }));
  });
  let prints = $derived(history.map((entry): Command => ({
    group: 'History', id: `history-${entry.id}`, title: entry.name, icon: History,
    detail: `${date.format(new Date(entry.printedAt))} · ${entry.slot} · ${entry.text}`,
    hint: 'Inspect', run: () => onInspect(entry, history)
  })));
  let rows = $derived(open ? searchCommands([...actions, ...saved, ...prints], query, scope) : []);
  let active = $derived(rows.find((row) => row.item.id === activeId) ?? rows[0]);
  let status = $derived(scope === 'All' || scope === 'History' ? historyStatus : '');

  $effect(() => {
    if (!active) return;
    if (active === rows[0]) list.scrollTop = 0;
    else document.getElementById(`command-${active.item.id}`)?.scrollIntoView({ block: 'nearest' });
  });

  $effect(() => {
    if (!open) return;
    let stale = false;
    history = [];
    historyStatus = 'Loading recent prints…';
    engine.history(200).then((entries) => {
      if (stale) return;
      // A late response must not move Enter to a different result.
      activeId = active?.item.id ?? '';
      history = entries;
      historyStatus = '';
    }).catch(() => {
      if (!stale) historyStatus = 'History unavailable. Reopen to retry.';
    });
    return () => { stale = true; };
  });

  function show() {
    if (document.querySelector('dialog[open], [role="menu"][data-state="open"]')) return;
    query = '';
    scope = 'All';
    activeId = '';
    open = true;
    dialog.showModal();
    input.focus();
  }

  function close() {
    dialog.close();
    open = false;
  }

  function filter(next: Scope) {
    scope = next;
    activeId = '';
    input.focus();
  }

  function choose(item: Command) {
    close();
    item.run();
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    // Focus may return to Print. Never let a held Enter activate that button.
    if (event.key === 'Enter' && selectedWithEnter && event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    selectedWithEnter = false;
    const toggle = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
    if (!toggle && !open) return;
    const step = navigationStep(event);
    if (!toggle && !step && !['Escape', 'Tab', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (toggle) {
      if (!event.repeat) open ? close() : show();
    } else if (event.key === 'Escape') close();
    else if (event.key === 'Tab') {
      filter(scopes[(scopes.indexOf(scope) + (event.shiftKey ? -1 : 1) + scopes.length) % scopes.length]);
    } else if (event.key === 'Enter') {
      if (active && !event.repeat) {
        selectedWithEnter = true;
        choose(active.item);
      }
    } else if (active) {
      const index = rows.indexOf(active);
      activeId = rows[(index + step + rows.length) % rows.length].item.id;
    }
  }

  // Capture Mod-K before TipTap and Ctrl-P navigation before the editor's print shortcut.
  onMount(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) shortcut = '⌘ K';
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
</script>

{#snippet highlighted(text: string, matches: number[])}
  {#each fragments(text, matches) as part}
    {#if part.marked}<mark>{part.text}</mark>{:else}{part.text}{/if}
  {/each}
{/snippet}

<button type="button" class="trigger headerControl" aria-label="Search commands and labels" title={`Search commands and labels (${shortcut})`}
  aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K" onclick={show}>
  <Search size={17} /><span>Search</span><kbd>{shortcut}</kbd>
</button>

<dialog bind:this={dialog} aria-label="Command palette" oncancel={close}
  onpointerdown={(event) => { if (event.target === dialog) close(); }}>
  <div class="panel">
    <div class="search">
      <Search size={20} />
      <input bind:this={input} bind:value={query} role="combobox" aria-label="Search commands and labels"
        aria-controls="command-results" aria-expanded={open} aria-autocomplete="list"
        aria-activedescendant={active ? `command-${active.item.id}` : undefined}
        placeholder="Search actions, labels, templates…" autocomplete="off" spellcheck="false"
        oninput={() => activeId = ''} />
      <button type="button" aria-label="Close command palette" onclick={close}><X size={18} /></button>
    </div>
    <div class="filters" role="group" aria-label="Search scope">
      {#each scopes as name (name)}
        <button type="button" aria-pressed={scope === name} onclick={() => filter(name)}>{name}</button>
      {/each}
    </div>
    <div class="results" bind:this={list} id="command-results" role="listbox" aria-label={`${scope} results`}>
      {#each rows as row, i (row.item.id)}
        {#if row.item.group !== rows[i - 1]?.item.group}
          <div class="heading" role="presentation">{row.item.group}</div>
        {/if}
        <button type="button" role="option" tabindex="-1" id={`command-${row.item.id}`} aria-selected={active === row}
          aria-label={`${row.item.group}: ${row.item.title}${row.item.detail ? `, ${row.item.detail}` : ''}`}
          onpointermove={(event) => { if (event.pointerType === 'mouse' && (event.movementX || event.movementY)) activeId = row.item.id; }}
          onclick={() => choose(row.item)}>
          <span class="icon"><row.item.icon size={17} /></span>
          <span class="copy">
            <strong>{@render highlighted(row.item.title, row.title)}</strong>
            {#if row.item.detail}<small>{@render highlighted(row.item.detail, row.detail)}</small>{/if}
          </span>
          <small>{row.item.hint}</small>
        </button>
      {/each}
    </div>
    <div role="status">
      {#if status}<p>{status}</p>
      {:else if !rows.length}<p>{query.trim() ? 'No matches. Try fewer letters or another scope.' : `No ${scope.toLowerCase()} yet.`}</p>
      {:else}<span class="sr-only">{scope}, {rows.length} results shown</span>{/if}
    </div>
    <footer><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Select</span><span><kbd>Tab</kbd> Scope</span><span><kbd>Esc</kbd> Close</span></footer>
  </div>
</dialog>

<style>
  .trigger, dialog {
    --panel-bg: var(--card);
    --panel-subtle: var(--muted);
    --border: color-mix(in srgb, var(--foreground) 16%, var(--card));
    --text-strong: var(--foreground);
    --text-muted: color-mix(in srgb, var(--foreground) 68%, var(--card));
    --selection: color-mix(in srgb, var(--foreground) 10%, var(--card));
    -webkit-tap-highlight-color: transparent;
  }
  dialog button { color: inherit; cursor: pointer; background: transparent; }
  dialog button:focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
  dialog ::selection { background: var(--foreground); color: var(--card); }
  kbd, .icon { border: 1px solid var(--border); background: var(--panel-subtle); border-radius: 6px; }
  kbd { padding: 2px 5px; font: 600 11px/1.2 ui-monospace, monospace; color: var(--text-muted); border-bottom-width: 2px; }
  .trigger kbd { background: var(--card); }
  dialog { margin: min(12dvh, 110px) auto auto; width: min(620px, 96vw); max-width: 96vw; padding: 0; border: 1px solid var(--border); border-radius: 14px; background: var(--panel-bg); color: var(--text-strong); box-shadow: 0 28px 90px #0004; }
  dialog::backdrop { background: #0006; backdrop-filter: blur(4px); }
  .panel { display: flex; flex-direction: column; max-height: 76dvh; }
  .search, .filters, footer, [role=option] { display: flex; align-items: center; flex-shrink: 0; }
  .search { padding: 12px 14px 8px 20px; gap: 12px; color: var(--text-muted); }
  input { flex: 1; min-width: 0; font-size: 16px; color: var(--text-strong); caret-color: currentColor; outline: none; background: transparent; border: 0; }
  input::placeholder { color: var(--text-muted); }
  .search:focus-within { color: var(--foreground); }
  .search button, .icon { display: grid; place-items: center; width: 32px; height: 32px; }
  .filters { padding: 0 14px 10px; gap: 4px; border-bottom: 1px solid var(--border); overflow-x: auto; }
  .filters button { border-radius: 4px; padding: 6px 11px; font-size: 13px; font-weight: 600; color: var(--text-muted); }
  .filters button:hover, .search button:hover { background: var(--panel-subtle); }
  .filters button[aria-pressed=true] { background: var(--text-strong); color: var(--card); }
  .results { overflow-y: auto; overscroll-behavior: contain; padding: 0 8px 8px; scroll-padding: 32px 0 8px; }
  .heading { position: sticky; top: 0; background: var(--panel-bg); padding: 12px 12px 6px; font: bold 11px/14px system-ui; text-transform: uppercase; letter-spacing: .09em; color: var(--text-muted); }
  [role=option] { width: 100%; gap: 12px; border-radius: 8px; padding: 8px 12px; text-align: left; }
  [aria-selected=true] {
    border-radius: 2px 8px 8px 2px;
    background: linear-gradient(to right, var(--foreground) 3px, var(--selection) 3px);
  }
  [aria-selected=true] .icon { color: var(--foreground); background: var(--panel-bg); }
  .copy { display: grid; flex: 1; min-width: 0; }
  strong, small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  strong { font-size: 14px; font-weight: 600; }
  small, footer, p { font-size: 12px; color: var(--text-muted); }
  mark { color: var(--text-strong); background: transparent; text-decoration: underline 2px currentColor; text-underline-offset: 2px; }
  p { text-align: center; margin: 18px; font-size: 14px; }
  footer { gap: 18px; padding: 12px 18px; border-top: 1px solid var(--border); }
  footer span:last-child { margin-left: auto; }
  @media (max-width: 1020px) {
    .trigger { position: absolute; right: 80px; top: 28px; width: 44px; height: 44px; justify-content: center; }
    .trigger span, .trigger kbd { display: none; }
  }
  @media (max-width: 760px) { .trigger { right: 74px; top: 22px; } }
  @media (max-width: 520px) {
    .trigger { right: 70px; top: 18px; }
    dialog { margin-top: 3dvh; }
    .filters { gap: 0; padding: 0 5px 8px; justify-content: space-between; }
    .filters button { padding: 9px 5px; font-size: 12px; }
    .search { padding: 8px; gap: 6px; }
    footer { display: none; }
  }
</style>
