<script>
	import { helper } from './helper.svelte.js';
	let kind = $state(0);
	let n = $state(0);
	const made = $derived(helper(kind));
</script>

<i>{made.name}</i>
<p>{n}</p>
{#if n > 1}<b>more</b>{/if}
<button onclick={() => (kind += 1)}>kind</button>
<button onclick={() => (n += 1)}>n</button>
