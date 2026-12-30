<script lang="ts">
  import LabelEditor from '#lib/LabelEditor.svelte';
  import { serverEngine } from '#lib/server-engine.js';
  import type { ComponentProps } from 'svelte';

  let { data }: Pick<ComponentProps<typeof LabelEditor>, 'data'> = $props();
</script>

<LabelEditor {data} engine={serverEngine} />
