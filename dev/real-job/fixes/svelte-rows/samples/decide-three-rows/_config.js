import { tick } from 'svelte';
import { test } from '../../test';

export default test({
	async test({ assert, target }) {
		const press = async (name) => {
			[...target.querySelectorAll('button')].find((b) => b.textContent === name).click();
			await tick();
		};
		const rows = () => [...target.querySelectorAll('p')].map((p) => p.textContent).join(' ');
		assert.equal(rows(), 'a0 b0 c0');
		for (const [name, shows] of [
			['a', 'a1 b0 c0'],
			['a', 'a2 b0 c0'],
			['b', 'a2 b1 c0'],
			['c', 'a2 b1 c1'],
			['a', 'a3 b1 c1'],
			['turn', 'c1 b1 a3'],
			['b', 'c1 b2 a3'],
			['add', 'c1 b2 a3 d0'],
			['d', 'c1 b2 a3 d1'],
			['a', 'c1 b2 a4 d1'],
			['c', 'c2 b2 a4 d1'],
			['d', 'c2 b2 a4 d2']
		]) {
			await press(name);
			assert.equal(rows(), shows);
		}
	}
});
