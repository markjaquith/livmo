<script lang="ts">
  import Page from '../../+page.svelte';
  import type { PageData } from './$types';

  let { data } = $props<{ data: PageData }>();
</script>

<Page {data} />
