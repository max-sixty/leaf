<script>
	let { item, attach, change } = $props();
</script>

<p>{item.id}{item.n}</p>
{#if item.n > 1}<i>many</i>{/if}
<b {@attach attach}>=</b>
<button onclick={change}>{item.id}</button>
