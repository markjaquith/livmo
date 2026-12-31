<script lang="ts">
  import { stock } from '../label-stock';
  import RowDelete from './RowDelete.svelte';
  import type { EditorEngine, VirtualPrinter } from '#lib/editor-engine.js';
  import { onMount } from 'svelte';
  import { getRecentPrints, hasRecentPrints } from '#lib/recent-prints.js';
  import type { PrintHistoryEntry, PrintHistorySummary } from '#lib/print-history.js';

  let { engine, virtualPrinter, canPrint, showRollSelector, refreshKey = 0, onUse, onPrinted }: {
    engine: EditorEngine;
    virtualPrinter?: VirtualPrinter;
    canPrint: boolean;
    showRollSelector: boolean;
    refreshKey?: number;
    onUse: (entry: PrintHistoryEntry) => void | Promise<void>;
    onPrinted: () => void;
  } = $props();
  const cache = hasRecentPrints() ? getRecentPrints() : undefined;
  let recent = $state.raw<PrintHistorySummary[]>(cache?.entries ?? []);
  let entries = $state.raw<PrintHistorySummary[]>([]);
  let selected = $state.raw<(PrintHistoryEntry & { preview?: string }) | null>(null);
  const paper = $derived(selected?.profile ?? stock(selected?.stockId));
  let dialog = $state<HTMLDialogElement | null>(null);
  let mounted = $state(false);
  let recentLoading = $state(cache?.entries === undefined);
  let loading = $state(false);
  let detailLoading = $state(false);
  let submitting = $state(false);
  let refreshingList = $state(false);
  let deleting = $state(false);
  const busy = $derived(submitting || refreshingList || deleting);
  let recentError = $state('');
  let error = $state('');
  let message = $state('');
  let recentRequest = 0;
  let listRequest = 0;
  let detailRequest = 0;
  let confirmUse: (() => boolean) | undefined;

  function updateRecent(summaries: PrintHistorySummary[]) {
    recent = summaries;
    if (cache) cache.entries = summaries;
  }

  async function refreshHistory(includeAll: boolean) {
    if (!mounted) return;
    const request = ++recentRequest;
    const list = includeAll ? ++listRequest : undefined;
    if (includeAll) refreshingList = true;
    try {
      const result = await engine.history(includeAll ? 200 : 2);
      if (list === listRequest) entries = result;
      if (request !== recentRequest) return;
      updateRecent(result.slice(0, 2));
      recentError = '';
    } catch (cause) {
      if (request === recentRequest) recentError = cause instanceof Error ? cause.message : 'History could not be loaded.';
    } finally {
      if (list === listRequest) {
        loading = false;
        refreshingList = false;
      }
      if (request === recentRequest) recentLoading = false;
    }
  }

  const refreshRecent = () => refreshHistory(false);

  $effect(() => {
    refreshKey;
    // onPrinted advances refreshKey. Share the resulting list with Recents.
    if (mounted) void refreshHistory(dialog?.open ?? false);
  });

  onMount(() => {
    mounted = true;
    const interval = window.setInterval(refreshRecent, 30000);
    window.addEventListener('focus', refreshRecent);
    return () => {
      mounted = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshRecent);
      recentRequest += 1;
      listRequest += 1;
      detailRequest += 1;
    };
  });

  function printedDate(value: string) {
    return new Date(value).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }

  async function selectEntry(entry: PrintHistorySummary) {
    const request = ++detailRequest;
    selected = null;
    detailLoading = true;
    error = '';
    message = '';
    try {
      const detail = await engine.entry(entry.id);
      if (request === detailRequest) selected = detail;
    } catch (cause) {
      if (request === detailRequest) error = cause instanceof Error ? cause.message : 'History entry could not be loaded.';
    } finally {
      if (request === detailRequest) detailLoading = false;
    }
  }

  async function loadEntries(summaries?: PrintHistorySummary[]) {
    const request = ++listRequest;
    refreshingList = false;
    loading = !summaries;
    try {
      const result = summaries ?? await engine.history(200);
      if (request === listRequest) entries = result;
    } catch (cause) {
      if (request === listRequest) error = cause instanceof Error ? cause.message : 'History could not be loaded.';
    } finally {
      if (request === listRequest) loading = false;
    }
  }

  export async function openHistory(entry?: PrintHistorySummary, summaries?: PrintHistorySummary[], allowReplacement?: () => boolean) {
    confirmUse = allowReplacement;
    detailRequest += 1;
    detailLoading = false;
    selected = null;
    error = '';
    message = '';
    dialog?.showModal();
    if (entry) void selectEntry(entry);
    await loadEntries(summaries);
  }

  async function deletePrint(entry: PrintHistorySummary) {
    if (busy || detailLoading) return;
    deleting = true;
    error = message = '';
    try {
      await engine.deleteHistory(entry.id);
      if (!mounted) return;
      if (selected?.id === entry.id) selected = null;
      entries = entries.filter(item => item.id !== entry.id);
      updateRecent(recent.filter(item => item.id !== entry.id));
      if (dialog?.open && (loading || entries.length === 199)) await refreshHistory(true);
      else void refreshRecent();
    } catch (cause) {
      const failure = cause instanceof Error ? cause.message : 'Could not delete this print.';
      if (dialog?.open) error = failure;
      else recentError = failure;
    } finally {
      deleting = false;
    }
  }

  async function reprint() {
    if (!selected || busy || !canPrint) return;
    const entry = selected;
    const request = detailRequest;
    submitting = true;
    error = '';
    message = '';
    try {
      const slot = showRollSelector ? entry.slot : 'Left';
      if (virtualPrinter) {
        await virtualPrinter.reprint(entry, slot);
        if (request === detailRequest) dialog?.close();
        return;
      }
      const result = await engine.reprint(entry.id, slot);
      if (request === detailRequest) message = result.historyWarning ? `1 label submitted. ${result.historyWarning}` : '1 label submitted.';
      onPrinted();
    } catch (cause) {
      if (request === detailRequest) error = cause instanceof Error ? cause.message : 'Reprint failed.';
    } finally {
      submitting = false;
    }
  }

  async function useAsNewLabel() {
    if (!selected || busy) return;
    if (confirmUse && !confirmUse()) return;
    try {
      await onUse(selected);
      dialog?.close();
    } catch {
      error = 'Could not open this label in the editor.';
    }
  }
</script>

<section aria-label="Print history" class="historySection mb-6">
  <div class="mb-3 flex items-center justify-between gap-2">
    <h2 class="m-0 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">Recents</h2>
    <button class="allButton rounded px-2 py-1 text-xs font-bold text-[var(--text)] hover:bg-[var(--panel-subtle)]" type="button" aria-label="All print history" onclick={() => openHistory()}>All</button>
  </div>
  {#if recentError}
    <p role="alert" class="text-xs text-[var(--danger)]">{recentError} <button type="button" class="underline" onclick={refreshRecent}>Retry</button></p>
  {:else if recentLoading}
    <p class="px-2 text-[13px] text-[var(--text-muted)]">Loading history…</p>
  {:else if recent.length === 0}
    <p class="px-2 text-[13px] text-[var(--text-muted)]">No printed labels yet.</p>
  {/if}
  <div class="grid gap-1">
    {#each recent as entry (entry.id)}
      <div class="historyRow group flex min-w-0 items-center rounded-[3px] hover:bg-[var(--panel-subtle)] focus-within:bg-[var(--panel-subtle)]">
        <button class="recentPrint grid min-w-0 flex-1 gap-1 bg-transparent px-2.5 py-[9px] text-left text-[var(--text)]" type="button" disabled={deleting} onclick={() => openHistory(entry)}>
          <strong class="truncate text-sm">{entry.name}</strong>
          <span class="truncate text-[13px] text-[var(--text-muted)]">{entry.text}</span>
          <span class="text-[11px] text-[var(--text-muted)]">{printedDate(entry.printedAt)} · {entry.quantity} {entry.quantity === 1 ? 'label' : 'labels'}</span>
        </button>
        {@render trash(entry)}
      </div>
    {/each}
  </div>
</section>

<dialog bind:this={dialog} aria-label="Print history" class="historyDialog" onclose={() => { listRequest += 1; refreshingList = false; detailRequest += 1; detailLoading = false; }}>
  <header class="flex items-center justify-between gap-4 border-b border-[var(--border)] p-4">
    <div><h2 class="m-0 text-lg font-bold">Print history</h2><p class="m-0 mt-1 text-xs text-[var(--text-muted)]">The latest 200 prints, preserved as printed.</p></div>
    <button type="button" class="historyAction" aria-label="Close print history" onclick={() => dialog?.close()}>Close</button>
  </header>
  {#if error}<p role="alert" class="mx-4 text-sm text-[var(--danger)]">{error}</p>{/if}
  {#if message}<p role="status" class="mx-4 text-sm">{message}</p>{/if}
  <div class="historyBody">
    <div class="historyList" aria-label="Previously printed labels" aria-busy={loading}>
      {#if loading}<p class="p-3 text-sm text-[var(--text-muted)]">Loading…</p>{/if}
      {#if !loading && !error && entries.length === 0}<p class="p-3 text-sm text-[var(--text-muted)]">No printed labels yet.</p>{/if}
      {#each entries as entry (entry.id)}
        <div class="historyRow group">
          <button type="button" class={['historyEntry', { active: selected?.id === entry.id }]} aria-pressed={selected?.id === entry.id} onclick={() => selectEntry(entry)} disabled={busy}>
            <strong class="truncate">{entry.name}</strong>
            <span class="truncate text-[var(--text-muted)]">{entry.text}</span>
            <span class="text-xs text-[var(--text-muted)]">{printedDate(entry.printedAt)} · {entry.quantity} {entry.quantity === 1 ? 'label' : 'labels'}</span>
          </button>
          <div class="absolute top-1/2 right-0 -translate-y-1/2">{@render trash(entry)}</div>
        </div>
      {/each}
    </div>
    <section class="historyDetail" aria-label="Printed label details" aria-busy={detailLoading}>
      {#if detailLoading}
        <p class="text-sm text-[var(--text-muted)]">Loading snapshot…</p>
      {:else if selected}
        <h3 class="m-0 break-words text-lg font-bold">{selected.name}</h3>
        <div class="snapshotFrame" style:--ratio={paper.pageHeight / paper.pageWidth}><img class="snapshotImage" src={selected.preview ?? `/api/history/${selected.id}/preview`} alt="Printed label snapshot" /></div>
        <p class="text-xs text-[var(--text-muted)]">{paper.name} · {paper.size}</p>
        <p class="historyText text-sm whitespace-pre-wrap break-words">{selected.text}</p>
        <p class="text-xs text-[var(--text-muted)]">{printedDate(selected.printedAt)} · {selected.quantity} {selected.quantity === 1 ? 'label' : 'labels'}{#if showRollSelector} · {selected.slot} roll{/if}</p>
        <p class="text-xs text-[var(--text-muted)]">Frozen snapshot. Changes to the original label or template do not change this print.</p>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="historyAction primaryAction" disabled={busy || !canPrint} onclick={reprint}>{submitting ? 'Printing…' : virtualPrinter ? 'Reprint virtually' : 'Reprint 1 label'}</button>
          <button type="button" class="historyAction" disabled={busy} onclick={useAsNewLabel}>Use as new label</button>
          {#if engine.kind === 'server'}<a class="historyAction" href={`/api/history/${selected.id}/pdf`} target="_blank" rel="noreferrer">Original PDF</a>{/if}
        </div>
      {:else}
        <p class="text-sm text-[var(--text-muted)]">Select a print to see its original label.</p>
      {/if}
    </section>
  </div>
</dialog>

{#snippet trash(entry: PrintHistorySummary)}
  <RowDelete label={`Delete ${entry.name} from print history`} disabled={busy || detailLoading}
    onclick={() => deletePrint(entry)} />
{/snippet}

<style>
  .historyDialog { margin: auto; width: min(920px, calc(100vw - 32px)); height: min(85dvh, 680px); padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--panel-bg); color: var(--text-strong); box-shadow: 0 24px 80px #0005; }
  .historyDialog[open] { display: flex; flex-direction: column; }
  .historyDialog::backdrop { background: #10182888; }
  .historyBody { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); grid-template-rows: minmax(0, 1fr); }
  .historyList { overflow: auto; padding: 8px; border-right: 1px solid var(--border); }
  .historyEntry { display: grid; width: 100%; min-width: 0; gap: 5px; padding: 12px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--text); text-align: left; font-size: 13px; }
  .historyRow { position: relative; --delete-color: var(--danger); }
  .historyRow .historyEntry { padding-right: 48px; }
  .historyRow:hover .historyEntry:not(.active) { background: var(--panel-subtle); border-color: var(--border); }
  .historyEntry.active { background: var(--accent-soft); border-color: var(--selection-border); color: var(--accent); }
  .historyDetail { min-width: 0; overflow: auto; padding: 20px; }
  .historyText { min-height: 2lh; }
  .historyDetail p { margin: 10px 0; }
  .snapshotFrame { position: relative; overflow: hidden; width: 100%; aspect-ratio: var(--ratio); margin-top: 20px; border: 1px solid var(--border); border-radius: 5px; background: white; }
  .snapshotImage { position: absolute; top: 50%; left: 50%; width: calc(100% / var(--ratio)); height: calc(100% * var(--ratio)); max-width: none; transform: translate(-50%, -50%) rotate(-90deg); }
  .historyAction { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel-subtle); color: var(--text-strong); font-size: 12px; font-weight: 700; text-decoration: none; }
  .historyAction:disabled { opacity: .5; }
  .primaryAction { background: var(--print-action); color: white; border-color: var(--print-action); }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 640px) { .historyBody { grid-template-columns: minmax(0, 1fr); grid-template-rows: 30% minmax(0, 1fr); } .historyList { border-right: 0; border-bottom: 1px solid var(--border); } .historyAction { min-height: 44px; } .historyDetail { padding: 16px; } }
</style>
