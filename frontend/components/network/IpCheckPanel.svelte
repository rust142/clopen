<!--
	LAN IP check — which addresses are taken, and which are free?

	Opens onto local networks and small private routes listed by the OS. A
	manual address, range or CIDR stays available when the route table has no
	entry for a remote building.

	Answers are split by what they prove: addresses that answered (with the
	evidence and MAC that answered), addresses nothing could be said about, and
	addresses ruled out. The last two stay collapsed, because a /24 is mostly
	empty and the one address the user cares about is the one that answered.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import NetworkBar from './NetworkBar.svelte';
	import { networkIpStore as store } from '$frontend/stores/features/network-ip.svelte';

	const report = $derived(store.report);
	const inUse = $derived(report?.entries.filter((entry) => entry.usage === 'in-use') ?? []);
	const unknown = $derived(report?.entries.filter((entry) => entry.usage === 'unknown') ?? []);
	const free = $derived(report?.entries.filter((entry) => entry.usage === 'free') ?? []);
	let remoteScanOpen = $state(false);

	onMount(() => {
		void store.ensureStarted();
	});

	function toggleRemoteScan(): void {
		if (!remoteScanOpen) store.spec = '';
		remoteScanOpen = !remoteScanOpen;
	}
</script>

<div class="flex items-center justify-end px-3 py-2 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
	<button
		type="button"
		class="flex items-center gap-1.5 h-7 px-2 rounded-md bg-transparent border-none text-xs font-medium text-violet-600 dark:text-violet-400 cursor-pointer transition-colors hover:bg-violet-500/10 disabled:opacity-50 disabled:cursor-default"
		onclick={toggleRemoteScan}
		disabled={store.isBusy}
		aria-expanded={remoteScanOpen}
	>
		<Icon name={remoteScanOpen ? 'lucide:x' : 'lucide:route'} class="w-3.5 h-3.5" />
		{remoteScanOpen ? 'Close remote scan' : 'Scan another subnet'}
	</button>
</div>

{#if remoteScanOpen}
	<NetworkBar
		bind:value={store.spec}
		placeholder="CIDR or range, e.g. 10.20.30.0/24"
		actionLabel="Scan"
		isRunning={store.isBusy}
		onSubmit={() => void store.run()}
	/>
	<p class="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
		Enter a CIDR or range, up to 256 addresses. If results stay unknown, verify the route and check the gateway or switch MAC table; firewalls may filter probes.
	</p>
{/if}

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

		{#if store.segments.length || store.isBusy}
			<div class="flex flex-wrap items-center gap-1.5 px-1">
				<span class="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">Networks</span>
				{#each store.segments as segment (segment.cidr)}
					{@const active = report?.spec === segment.cidr}
					<button
						type="button"
						class="flex items-center gap-1.5 px-1.5 h-6 rounded-md font-mono text-[11px] cursor-pointer transition-all duration-150 disabled:opacity-50 disabled:cursor-default
							{active
							? 'bg-violet-500/10 text-violet-600 dark:text-violet-400'
							: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400'}"
						onclick={() => store.scan(segment.cidr)}
						disabled={store.isBusy}
						title={segment.source === 'route'
							? `Routed subnet ${segment.cidr}${segment.nextHop ? ` via ${segment.nextHop}` : ''}`
							: `${segment.name} · ${segment.address} · ${segment.netmask}`}
					>
						<Icon
							name={segment.source === 'route' ? 'lucide:route' : 'lucide:ethernet-port'}
							class="w-3 h-3 shrink-0"
						/>
						{#if segment.source === 'route'}
							<span class="font-sans text-[9px] uppercase tracking-wide text-slate-400">route</span>
						{/if}
						{segment.cidr}
					</button>
				{/each}
				<button
					type="button"
					class="flex items-center justify-center w-6 h-6 shrink-0 rounded-md bg-transparent border-none text-slate-500 dark:text-slate-400 cursor-pointer transition-all duration-150 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-50 disabled:cursor-default"
					onclick={() => void store.refresh()}
					disabled={store.isBusy}
					title="Detect LAN again"
					aria-label="Detect LAN again"
				>
					<Icon
						name={store.isBusy ? 'lucide:loader-circle' : 'lucide:refresh-cw'}
						class="w-3.5 h-3.5 {store.isBusy ? 'animate-spin' : ''}"
					/>
				</button>
			</div>
		{/if}

		{#if !report && store.isBusy}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:loader-circle" class="w-7 h-7 animate-spin text-violet-500" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Detecting the LAN and sweeping
					<span class="font-mono">{store.spec || 'its addresses'}</span>…
				</p>
			</div>
		{:else if !report}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:ethernet-port" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Find out which addresses on your LAN are already taken — across a switch in
					another building too, as long as this machine can reach it.
				</p>
				<p class="text-[11px] text-slate-400 dark:text-slate-500 max-w-xs">
					Same segment: the neighbour table answers, so a silent address is reported as free.
					Behind a router: only a reply counts, and silence stays unknown.
				</p>
				<p class="text-[11px] text-slate-400 dark:text-slate-500 max-w-xs">
					Choose <span class="font-medium text-slate-500 dark:text-slate-400">Scan another subnet</span>
					to enter a remote CIDR or IP range, up to 256 addresses.
				</p>
			</div>
		{:else}
			<div class="flex items-center gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
				<span class="font-mono truncate">{report.spec}</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.scanned} checked</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0 text-emerald-600 dark:text-emerald-400">
					{report.inUse.length} in use
				</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.free.length} free</span>
				{#if report.unknown.length}
					<span class="shrink-0">·</span>
					<span class="shrink-0 text-amber-600 dark:text-amber-400">
						{report.unknown.length} unknown
					</span>
				{/if}
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.ms} ms</span>
			</div>
			{#if unknown.length}
				<div
					role="status"
					class="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
				>
					<Icon name="lucide:info" class="w-3.5 h-3.5 shrink-0 mt-0.5" />
					<span class="min-w-0 break-words">
						No probe confirmed {unknown.length} address{unknown.length === 1 ? '' : 'es'}. Check the CIDR and route, then verify with the gateway or switch MAC table. Firewalls may filter ICMP/TCP.
					</span>
				</div>
			{/if}

			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center gap-2">
					<Icon name="lucide:plug" class="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
					<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
						In use ({inUse.length})
					</span>
				</div>
				{#if inUse.length}
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each inUse as entry (entry.ip)}
							<li class="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 min-w-0">
								<span class="font-mono text-xs text-slate-800 dark:text-slate-200 shrink-0">
									{entry.ip}
								</span>
								{#if entry.hostname}
									<span class="text-[11px] text-slate-700 dark:text-slate-300 truncate max-w-[60%]">
										{entry.hostname}
									</span>
								{/if}
								{#if entry.vendor}
									<span
										class="px-1.5 py-0.5 rounded-md bg-violet-500/10 text-[10px] text-violet-700 dark:text-violet-300 shrink-0"
										title="Vendor from the MAC OUI prefix"
									>
										{entry.vendor}
									</span>
								{/if}
								<span class="flex flex-wrap gap-1 min-w-0">
									{#each entry.evidence as signal (signal)}
										<span
											class="px-1.5 py-0.5 rounded-md bg-emerald-500/10 font-mono text-[10px] text-emerald-700 dark:text-emerald-300"
										>
											{signal}
										</span>
									{/each}
								</span>
								<span class="ml-auto flex items-center gap-2 shrink-0 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
									{#if entry.mac}
										<span title="MAC from the neighbour table">{entry.mac}</span>
									{/if}
									{#if entry.ms !== null}
										<span>{entry.ms} ms</span>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-[11px] text-slate-500 dark:text-slate-400">
						Nothing answered on those addresses.
					</p>
				{/if}
			</section>

			{#if unknown.length}
				<details
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<summary
						class="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-200"
					>
						<Icon name="lucide:circle-question-mark" class="w-4 h-4 shrink-0 text-amber-500" />
						Unknown ({unknown.length})
					</summary>
					<p class="pt-2 text-[11px] text-slate-500 dark:text-slate-400">
						No response means the address status is unknown: it may be unused, offline, or filtering probes.
						Check the gateway or switch MAC table to confirm.
					</p>
					<div class="flex flex-wrap gap-1 pt-1">
						{#each unknown as entry (entry.ip)}
							<span
								class="px-1.5 py-0.5 rounded-md bg-amber-500/10 font-mono text-[11px] text-amber-700 dark:text-amber-300"
								title="No reply to ICMP, ARP or TCP"
							>
								{entry.ip}
							</span>
						{/each}
					</div>
				</details>
			{/if}

			{#if free.length}
				<details
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<summary
						class="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-200"
					>
						<Icon name="lucide:circle-off" class="w-4 h-4 shrink-0 text-slate-500" />
						Free ({free.length})
					</summary>
					<div class="flex flex-wrap gap-1 pt-2">
						{#each free as entry (entry.ip)}
							<span
								class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-400"
							>
								{entry.ip}
							</span>
						{/each}
					</div>
				</details>
			{/if}
		{/if}
	</div>
</div>
