<!--
	ARP / neighbour table — addresses this machine has resolved to a MAC.

	ARP never crosses a router, so the list is the local segment's view: useful
	for spotting a device by manufacturer prefix and for matching an IP that
	answered during a LAN scan. Loaded on open, refreshed on demand.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import { networkArpStore as store } from '$frontend/stores/features/network-arp.svelte';

	const report = $derived(store.report);
	const entries = $derived(report?.entries ?? []);
	const localCount = $derived(entries.filter((entry) => entry.local).length);

	onMount(() => {
		void store.ensureStarted();
	});
</script>

<div
	class="flex items-center justify-between gap-2 px-3 py-2 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
>
	<div class="flex items-center gap-2 min-w-0 text-[11px] text-slate-500 dark:text-slate-400">
		<Icon name="lucide:table-2" class="w-3.5 h-3.5 shrink-0 text-violet-500" />
		<span class="text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0">Neighbours</span>
		{#if report}
			<span class="truncate">
				{report.entries.length} entries · {localCount} on this segment · {report.ms} ms
			</span>
		{:else}
			<span class="truncate">Resolved link-layer addresses</span>
		{/if}
	</div>
	<button
		type="button"
		class="flex items-center justify-center w-7 h-7 shrink-0 rounded-md bg-transparent border-none text-slate-500 dark:text-slate-400 cursor-pointer transition-all duration-150 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-50 disabled:cursor-default"
		onclick={() => void store.load()}
		disabled={store.isRunning}
		title="Refresh neighbour table"
		aria-label="Refresh neighbour table"
	>
		<Icon
			name={store.isRunning ? 'lucide:loader-circle' : 'lucide:refresh-cw'}
			class="w-3.5 h-3.5 {store.isRunning ? 'animate-spin' : ''}"
		/>
	</button>
</div>

<div class="flex-1 min-h-0 overflow-y-auto bg-slate-50 dark:bg-slate-950">
	<div class="flex flex-col gap-3 p-3">
		{#if store.error}
			<div
				class="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700 dark:text-rose-300"
			>
				<Icon name="lucide:triangle-alert" class="w-3.5 h-3.5 shrink-0 mt-0.5" />
				<span class="min-w-0 break-words">{store.error}</span>
			</div>
		{/if}

		{#if !report && store.isRunning}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:loader-circle" class="w-7 h-7 animate-spin text-violet-500" />
				<p class="text-xs text-slate-500 dark:text-slate-400">Reading the neighbour table…</p>
			</div>
		{:else if !report}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:table-2" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Read the ARP / neighbour table this machine has learned on its local network.
				</p>
			</div>
		{:else}
			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center gap-2">
					<Icon name="lucide:table-2" class="w-4 h-4 shrink-0 text-violet-500" />
					<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
						Learned neighbours ({entries.length})
					</span>
				</div>
				{#if entries.length}
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each entries as entry (entry.ip)}
							<li class="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 min-w-0">
								<span class="font-mono text-xs text-slate-800 dark:text-slate-200 shrink-0">
									{entry.ip}
								</span>
								<span
									class="px-1.5 py-0.5 rounded-md font-mono text-[10px] shrink-0
										{entry.local
										? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
										: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}"
									title={entry.local ? 'On a segment this machine is attached to' : 'Outside the attached segments'}
								>
									{entry.local ? 'local' : 'routed'}
								</span>
								{#if entry.vendor}
									<span
										class="px-1.5 py-0.5 rounded-md bg-violet-500/10 text-[10px] text-violet-700 dark:text-violet-300 shrink-0 truncate max-w-[45%]"
										title="Vendor from the MAC OUI prefix"
									>
										{entry.vendor}
									</span>
								{/if}
								<span class="ml-auto flex flex-col items-end min-w-0 text-right">
									{#if entry.hostname}
										<span class="text-[11px] text-slate-700 dark:text-slate-300 truncate max-w-full">
											{entry.hostname}
										</span>
									{/if}
									<span class="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all">
										{entry.mac}
									</span>
								</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-[11px] text-slate-500 dark:text-slate-400">
						No neighbours learned yet — ping an address on the LAN, then refresh.
					</p>
				{/if}
			</section>
			<p class="px-1 text-[11px] text-slate-400 dark:text-slate-500">
				ARP answers only on this segment. A device behind a router will not appear here until
				this machine talks through that router; its MAC belongs to the router hop.
			</p>
		{/if}
	</div>
</div>
