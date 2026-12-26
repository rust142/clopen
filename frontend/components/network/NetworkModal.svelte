<!--
	Network — the shell around the network tools.

	Like the DB Client modal, the frame stays put and the features live inside
	it: a rail lists what this modal can do, the main area renders the active
	one. Diagnostics is the first tenant; DNS/hosts or an API client can slot in
	by adding a panel and a feature entry without touching this shell.
-->
<script lang="ts">
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import Modal from '$frontend/components/common/overlay/Modal.svelte';
	import DiagnosticsPanel from './DiagnosticsPanel.svelte';
	import DnsPanel from './DnsPanel.svelte';
	import HttpPanel from './HttpPanel.svelte';
	import PortScanPanel from './PortScanPanel.svelte';
	import IpCheckPanel from './IpCheckPanel.svelte';
	import ArpPanel from './ArpPanel.svelte';
	import WhoisPanel from './WhoisPanel.svelte';
	import PingPanel from './PingPanel.svelte';
	import SpeedtestPanel from './SpeedtestPanel.svelte';
	import InterfacesPanel from './InterfacesPanel.svelte';
	import { NETWORK_GROUPS } from './features';
	import { networkStore } from '$frontend/stores/features/network.svelte';

	interface Props {
		isOpen: boolean;
		onClose: () => void;
	}

	let { isOpen = $bindable(), onClose }: Props = $props();

	let query = $state('');

	const filteredGroups = $derived.by(() => {
		const term = query.trim().toLowerCase();
		if (!term) return NETWORK_GROUPS;
		return NETWORK_GROUPS.flatMap((group) => {
			if (group.name.toLowerCase().includes(term)) return [group];
			const features = group.features.filter((feature) =>
				[feature.label, feature.description, ...(feature.keywords ?? [])].some((text) =>
					text.toLowerCase().includes(term)
				)
			);
			return features.length > 0 ? [{ ...group, features }] : [];
		});
	});
</script>

<Modal
	bind:isOpen
	{onClose}
	bare
	mobileFullscreen
	ariaLabelledBy="network-title"
	className="flex flex-col w-full max-w-3xl h-[85dvh] max-h-[820px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_25px_50px_-12px_rgba(0,0,0,0.25)] dark:shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]"
>
	{#snippet children()}
		<header
			class="flex items-center justify-between gap-3 px-4 py-2.5 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
		>
			<div class="flex items-center gap-2.5 min-w-0">
				<Icon name="lucide:network" class="w-4 h-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
				<span id="network-title" class="text-md font-bold text-slate-900 dark:text-slate-100">
					Network
				</span>
				<span class="hidden sm:block text-xs text-slate-500 dark:text-slate-500 truncate">
					from this machine
				</span>
			</div>
			<button
				type="button"
				class="flex items-center justify-center w-9 h-9 shrink-0 bg-transparent border-none rounded-lg text-slate-500 cursor-pointer transition-all duration-150 hover:bg-violet-500/10"
				onclick={onClose}
				aria-label="Close"
			>
				<Icon name="lucide:x" class="w-5 h-5" />
			</button>
		</header>

		<div class="flex flex-1 min-h-0 flex-col sm:flex-row">
			<aside
				class="flex flex-col shrink-0 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sm:w-44"
			>
				<div class="p-2 pb-1">
					<div
						class="flex items-center gap-1.5 px-2 h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
					>
						<Icon name="lucide:search" class="w-3.5 h-3.5 shrink-0 text-slate-400" />
						<input
							type="text"
							class="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
							placeholder="Search tools"
							aria-label="Search network tools"
							bind:value={query}
							onkeydown={(event) => {
								if (event.key === 'Escape') query = '';
							}}
							autocapitalize="off"
							autocomplete="off"
							spellcheck={false}
						/>
						{#if query}
							<button
								type="button"
								class="flex items-center justify-center w-4 h-4 shrink-0 bg-transparent border-none rounded text-slate-400 cursor-pointer hover:text-slate-700 dark:hover:text-slate-200"
								onclick={() => (query = '')}
								aria-label="Clear search"
							>
								<Icon name="lucide:x" class="w-3 h-3" />
							</button>
						{/if}
					</div>
				</div>
				<nav
					class="flex sm:flex-col gap-1 p-2 pt-1 sm:flex-1 min-h-0 overflow-x-auto sm:overflow-x-hidden sm:overflow-y-auto"
					aria-label="Network tools"
				>
					{#if filteredGroups.length === 0}
						<p class="px-2 py-2 text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
							No tools match “{query.trim()}”.
						</p>
					{:else}
						{#each filteredGroups as group, groupIndex (group.name)}
							{#if groupIndex > 0}
								<div
									class="sm:hidden w-px shrink-0 self-stretch my-1 bg-slate-200 dark:bg-slate-800"
									aria-hidden="true"
								></div>
								<div
									class="hidden sm:block mx-2 my-1 border-t border-slate-200 dark:border-slate-800"
									aria-hidden="true"
								></div>
							{/if}
							<div class="flex sm:flex-col gap-1 shrink-0">
								<div
									class="hidden sm:block px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500"
								>
									{group.name}
								</div>
								{#each group.features as feature (feature.id)}
									{@const active = networkStore.activeFeature === feature.id}
									<button
										type="button"
										class="flex items-center gap-2 px-2.5 py-2 shrink-0 rounded-lg text-left text-xs font-medium cursor-pointer transition-all duration-150
											{active
											? 'bg-violet-500/10 text-violet-600 dark:text-violet-400'
											: 'text-slate-600 dark:text-slate-400 hover:bg-violet-500/10 hover:text-slate-900 dark:hover:text-slate-100'}"
										onclick={() => networkStore.setActiveFeature(feature.id)}
										aria-current={active ? 'page' : undefined}
										title={feature.description}
									>
										<Icon name={feature.icon} class="w-4 h-4 shrink-0" />
										<span class="flex flex-col min-w-0">
											<span class="truncate">{feature.label}</span>
											<span class="hidden sm:block text-[10px] font-normal text-slate-500 dark:text-slate-400 truncate">
												{feature.description}
											</span>
										</span>
									</button>
								{/each}
							</div>
						{/each}
					{/if}
				</nav>
			</aside>

			<div class="flex flex-1 min-h-0 min-w-0 flex-col">
				{#if networkStore.activeFeature === 'diagnostics'}
					<DiagnosticsPanel />
				{:else if networkStore.activeFeature === 'dns'}
					<DnsPanel />
				{:else if networkStore.activeFeature === 'http'}
					<HttpPanel />
				{:else if networkStore.activeFeature === 'ports'}
					<PortScanPanel />
				{:else if networkStore.activeFeature === 'ip'}
					<IpCheckPanel />
				{:else if networkStore.activeFeature === 'arp'}
					<ArpPanel />
				{:else if networkStore.activeFeature === 'whois'}
					<WhoisPanel />
				{:else if networkStore.activeFeature === 'ping'}
					<PingPanel />
				{:else if networkStore.activeFeature === 'speed'}
					<SpeedtestPanel />
				{:else}
					<InterfacesPanel />
				{/if}
			</div>
		</div>
	{/snippet}
</Modal>
