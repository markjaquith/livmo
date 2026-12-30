<script lang="ts">
  import './printer.css';
  import type { Snippet } from 'svelte';
  import ModelTabs from './ModelTabs.svelte';
  let { locked = false, showTabs = true, children } = $props<{ locked?: boolean; showTabs?: boolean; children?: Snippet }>();
</script>

<div class="machine">
  <div class="printer-stage">
    {#if showTabs}<ModelTabs />{/if}
    <div id="printer" inert={locked} role="tabpanel" aria-labelledby="tab-450"></div>
  </div>
  <div class="controls" inert={locked}>
    <button id="tear" type="button" disabled>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7V3h14v4M3 13v4h14v-4"/><path d="M1 10h18" stroke-dasharray="3 2"/></svg>
      Tear it off
    </button>
    <button id="mute" type="button" aria-label="Mute printer" aria-pressed="false" title="Mute printer">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M2 7h4l5-4v14l-5-4H2z"/>
        <path class="waves" d="M14 7q2 3 0 6m2-9q5 6 0 12"/>
        <path class="cross" d="M14 8l4 4m0-4-4 4"/>
      </svg>
    </button>
    {@render children?.()}
  </div>
</div>
