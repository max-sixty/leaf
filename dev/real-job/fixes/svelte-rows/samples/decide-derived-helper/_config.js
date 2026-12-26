import { tick } from 'svelte';
import { test } from '../../test';

export default test({
	async test({ assert, target }) {
		const [kind, n] = target.querySelectorAll('button');
		const shows = () =>
			['i', 'p', 'b'].map((name) => target.querySelector(name)?.textContent ?? '').join(' ');
		assert.equal(shows(), 'k0 0 ');
		for (const [button, now] of [
			[kind, 'k1 0 '],
			[n, 'k1 1 '],
			[kind, 'k2 1 '],
			[n, 'k2 2 more'],
			[kind, 'k3 2 more'],
			[n, 'k3 3 more']
		]) {
			button.click();
			await tick();
			assert.equal(shows(), now);
		}
	}
});
