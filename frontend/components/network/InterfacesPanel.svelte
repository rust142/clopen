<!--
	Interface & public IP — what this machine is attached to, inside and out.

	Local interfaces and the default gateway come from the OS; the public egress
	address is a best-effort lookup, so a failed lookup leaves the local facts
	intact and says why the public one is missing.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import { networkInterfacesStore as store } from '$frontend/stores/features/network-interfaces.svelte';

	const report = $derived(store.report);
	const interfaces = $derived(report?.interfaces ?? []);
	const active = $derived(interfaces.filter((entry) => !entry.internal));

	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | null = null;

	onMount(() => {
		void store.ensureStarted();
	});

	onDestroy(() => {
		if (copyTimer !== null) clearTimeout(copyTimer);
	});

	async function copyPublicIp(): Promise<void> {
		const ip = report?.publicIp;
		if (!ip || !navigator.clipboard) return;
		try {
			await navigator.clipboard.writeText(ip);
			copied = true;
			if (copyTimer !== null) clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				copied = false;
				copyTimer = null;
			}, 1500);
		} catch {
			// Clipboard permission can be denied; the address is still readable.
		}
	}
</script>

<div
	class="flex items-center justify-between gap-2 px-3 py-2 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
>
	<div class="flex items-center gap-2 min-w-0 text-[11px] text-slate-500 dark:text-slate-400">
		<Icon name="lucide:router" class="w-3.5 h-3.5 shrink-0 text-violet-500" />
		<span class="text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0">This machine</span>
		{#if report}
			<span class="truncate">
				{interfaces.length} addresses · {active.length} active · {report.ms} ms
			</span>
		{:else}
			<span class="truncate">Local interfaces and egress address</span>
		{/if}
	</div>
	<button
		type="button"
		class="flex items-center justify-center w-7 h-7 shrink-0 rounded-md bg-transparent border-none text-slate-500 dark:text-slate-400 cursor-pointer transition-all duration-150 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-50 disabled:cursor-default"
		onclick={() => void store.load()}
		disabled={store.isRunning}
		title="Refresh interfaces and public IP"
		aria-label="Refresh interfaces and public IP"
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
				<p class="text-xs text-slate-500 dark:text-slate-400">
					Reading interfaces and public IP…
				</p>
			</div>
		{:else if !report}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:router" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					See this machine's interfaces, default gateway and public IP address.
				</p>
			</div>
		{:else}
			<section
				class="flex flex-col p-3 gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex flex-wrap items-start gap-x-3 gap-y-2">
					<div class="flex flex-col gap-0.5 min-w-0 flex-1">
						<span class="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
							Public IP
						</span>
						{#if report.publicIp}
							<span class="font-mono text-base font-semibold text-slate-900 dark:text-slate-100 break-all">
								{report.publicIp}
							</span>
						{:else}
							<span class="text-xs text-slate-500 dark:text-slate-400">Unavailable</span>
						{/if}
					</div>
					{#if report.publicIp}
						<button
							type="button"
							class="flex items-center gap-1.5 h-7 px-2 rounded-md bg-slate-100 dark:bg-slate-800 border-none text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer transition-all duration-150 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400"
							onclick={() => void copyPublicIp()}
						>
							<Icon name={copied ? 'lucide:check' : 'lucide:copy'} class="w-3 h-3 shrink-0" />
							{copied ? 'Copied' : 'Copy'}
						</button>
					{/if}
				</div>
				{#if report.publicError}
					<p class="text-[11px] text-amber-600 dark:text-amber-400 break-words">
						Public IP lookup failed: {report.publicError}
					</p>
				{/if}
				<div class="flex flex-wrap items-center gap-x-2 gap-y-1 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
					<span class="text-slate-500 dark:text-slate-400">Default gateway</span>
					<span class="font-mono text-slate-800 dark:text-slate-200">
						{report.defaultGateway ?? '—'}
					</span>
				</div>
			</section>

			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center gap-2">
					<Icon name="lucide:waypoints" class="w-4 h-4 shrink-0 text-violet-500" />
					<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
						Interfaces ({interfaces.length})
					</span>
				</div>
				{#if interfaces.length}
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each interfaces as entry (entry.name + entry.address + entry.family)}
							<li class="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-1.5 min-w-0">
								<span class="font-mono text-xs text-slate-800 dark:text-slate-200 shrink-0">
									{entry.name}
								</span>
								<span
									class="px-1.5 py-0.5 rounded-md font-mono text-[10px] shrink-0
										{entry.internal
										? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
										: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}"
								>
									{entry.internal ? 'internal' : entry.family}
								</span>
								<span class="text-[11px] text-slate-700 dark:text-slate-300 break-all min-w-0">
									{entry.address}{entry.cidr ? ` · ${entry.cidr}` : ''}
								</span>
								<span class="ml-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 justify-end font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
									{#if entry.mac}
										<span>{entry.mac}</span>
									{/if}
									{#if !entry.internal && entry.netmask}
										<span title="Netmask">{entry.netmask}</span>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-[11px] text-slate-500 dark:text-slate-400">
						The OS reported no network interfaces.
					</p>
				{/if}
			</section>
		{/if}
	</div>
</div>
