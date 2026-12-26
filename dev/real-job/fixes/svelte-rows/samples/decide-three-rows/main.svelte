<script>
	import Row from './Row.svelte';
	import { helper } from './helper.svelte.js';
	let items = $state([
		{ id: 'a', n: 0 },
		{ id: 'b', n: 0 },
		{ id: 'c', n: 0 }
	]);
	const change = (id) => (items = items.map((i) => (i.id === id ? { ...i, n: i.n + 1 } : i)));
</script>

{#each items as item, index (item.id)}
	{@const made = helper({ id: item.id, get index() { return index; } })}
	<Row item={items[index]} attach={made.attach} change={() => change(item.id)} />
{/each}
<button onclick={() => (items = [...items, { id: 'd', n: 0 }])}>add</button>
<button onclick={() => (items = items.toReversed())}>turn</button>
