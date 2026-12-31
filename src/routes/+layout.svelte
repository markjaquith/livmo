<script lang="ts">
	import '#lib/editor.css';
	import { setRecentPrints } from '#lib/recent-prints.js';

	setRecentPrints({});
	const { children } = $props();
</script>

{@render children()}
