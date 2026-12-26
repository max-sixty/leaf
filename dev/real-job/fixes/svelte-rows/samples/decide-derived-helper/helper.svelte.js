export function helper(kind) {
	$effect(() => () => {});
	$effect(() => {
		void 0;
	});
	$effect(() => () => {});
	return { name: `k${kind}` };
}
