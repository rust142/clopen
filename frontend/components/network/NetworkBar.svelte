<!--
	Shared query bar for network tools that run against one typed target.
	Keeps the input, optional extra controls and action button on one row.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$frontend/components/common/display/Icon.svelte';

	interface Props {
		value: string;
		placeholder: string;
		actionLabel: string;
		isRunning: boolean;
		onSubmit: () => void;
		children?: Snippet;
	}

	let {
		value = $bindable(''),
		placeholder,
		actionLabel,
		isRunning,
		onSubmit,
		children
	}: Props = $props();

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		onSubmit();
	}
</script>

<form
	class="flex items-center gap-2 px-3 py-2 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
	onsubmit={submit}
>
	<div
		class="flex items-center gap-2 flex-1 min-w-0 px-2.5 h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
	>
		<Icon name="lucide:search" class="w-3.5 h-3.5 shrink-0 text-slate-400" />
		{@render children?.()}
		<input
			type="text"
			class="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
			{placeholder}
			bind:value
			autocapitalize="off"
			autocomplete="off"
			spellcheck={false}
		/>
	</div>
	<button
		type="submit"
		class="flex items-center justify-center gap-1.5 h-8 px-3 shrink-0 bg-violet-600 border-none rounded-lg text-xs font-medium text-white cursor-pointer transition-all duration-150 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-default"
		disabled={isRunning || !value.trim()}
	>
		<Icon
			name={isRunning ? 'lucide:loader-circle' : 'lucide:play'}
			class="w-3.5 h-3.5 {isRunning ? 'animate-spin' : ''}"
		/>
		{isRunning ? 'Running' : actionLabel}
	</button>
</form>
