<script lang="ts">
  let { disabled = false } = $props<{ disabled?: boolean }>();
  const models = [['450', '450'], ['turbo', '450 Turbo'], ['twin', '450 Twin Turbo']] as const;
</script>

<div class="model-tabs" role="tablist" aria-label="LabelWriter model">
  {#each models as [value, label] (value)}
    <button type="button" role="tab" id={`tab-${value}`} value={value}
      aria-selected={value === '450'} tabindex={value === '450' ? 0 : -1}
      {disabled} aria-controls="printer">{label}</button>
  {/each}
</div>
