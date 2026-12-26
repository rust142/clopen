<!--
	DNS records — what the zone actually says.

	One record type per run, because a zone dump is noise: the MX answer and the
	TXT answer are read for different reasons, and asking for both at once makes
	neither obvious.
-->
<script lang="ts">
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import NetworkBar from './NetworkBar.svelte';
	import { networkDnsStore as store } from '$frontend/stores/features/network-dns.svelte';
	import type { DnsRecordType } from '$shared/types/network';

	const TYPES: DnsRecordType[] = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'SRV', 'TXT'];
	const report = $derived(store.report);
</script>

<NetworkBar
	bind:value={store.target}
	placeholder="example.com"
	actionLabel="Look up"
	isRunning={store.isRunning}
	onSubmit={() => void store.run()}
>
	{#snippet children()}
		<select
			class="w-20 h-6 px-1 shrink-0 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-md font-mono text-xs text-slate-700 dark:text-slate-300 cursor-pointer outline-none"
			bind:value={store.type}
			aria-label="Record type"
		>
			{#each TYPES as type (type)}
				<option value={type}>{type}</option>
			{/each}
		</select>
	{/snippet}
</NetworkBar>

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

		{#if !report}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:globe" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Look up a record type for a host — A, AAAA, CNAME, MX, NS, SRV or TXT.
				</p>
			</div>
		{:else}
			<div class="flex items-center gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
				<span class="font-mono truncate">{report.host}</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0 font-mono text-violet-600 dark:text-violet-400">{report.type}</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.records.length} records</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.ms} ms</span>
			</div>

			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center gap-2">
					<Icon name="lucide:globe" class="w-4 h-4 shrink-0 text-violet-500" />
					<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
						{report.type} records
					</span>
				</div>
				{#if report.error}
					<p class="text-[11px] text-amber-600 dark:text-amber-400 break-words">
						{report.error}
					</p>
				{:else if report.records.length}
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each report.records as record, index (index)}
							<li class="flex items-start gap-2 py-1.5 min-w-0">
								<span
									class="shrink-0 px-1.5 py-0.5 rounded-md bg-violet-500/10 font-mono text-[10px] text-violet-700 dark:text-violet-300"
								>
									{record.type}
								</span>
								<span class="font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
									{record.value}
								</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-[11px] text-slate-500 dark:text-slate-400">
						No {report.type} records returned.
					</p>
				{/if}
			</section>
		{/if}
	</div>
</div>
