<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  let { dialog = $bindable(), label, closeLabel, variant, onclose, children }: {
    dialog: HTMLDialogElement | null;
    label: string;
    closeLabel: string;
    variant: 'history' | 'commands' | 'fonts';
    onclose: () => void;
    children: Snippet<[Snippet]>;
  } = $props();

  onMount(() => {
    const node = dialog!;
    // Avoid closing when a selection or a scrollbar drag ends outside the panel.
    let startedOutside = false;
    function outside(event: MouseEvent) {
      if (event.target !== node) return false;
      const box = node.getBoundingClientRect();
      return event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom;
    }
    node.onpointerdown = event => { startedOutside = outside(event); };
    node.onclick = event => {
      if (startedOutside && outside(event)) node.close();
      startedOutside = false;
    };
    return () => { node.onpointerdown = null; node.onclick = null; };
  });
</script>

{#snippet closeButton()}
  <button type="button" aria-label={closeLabel} onclick={() => dialog?.close()}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M4 4L16 16M16 4L4 16" />
    </svg>
  </button>
{/snippet}

<dialog bind:this={dialog} class={`${variant}Dialog`} aria-label={label} {onclose}>
  {@render children(closeButton)}
</dialog>

<style>
  dialog {
    margin: auto;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--panel-bg);
    color: var(--text-strong);
    box-shadow: 0 24px 80px #0005;
  }
  dialog::backdrop { background: rgb(0 0 0 / 44%); backdrop-filter: blur(6px); }
  .historyDialog { width: min(920px, calc(100vw - 32px)); height: min(85dvh, 680px); }
  .historyDialog[open] { display: flex; flex-direction: column; }
  .fontsDialog { width: min(64rem, 94vw); height: min(58.8rem, 92dvh); font-size: 14px; }
  .commandsDialog { margin: min(12dvh, 110px) auto auto; width: min(620px, 96vw); max-width: 96vw; }
  @media (max-width: 520px) { .commandsDialog { margin-top: 3dvh; } }
  button {
    display: grid; place-items: center; flex: none; width: 44px; height: 44px;
    margin: -6px; padding: 0; border: none; border-radius: 6px;
    background: transparent; color: var(--text-strong);
  }
  button:hover { background: var(--panel-subtle); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
