<!--
	Continuous ping monitor — one echo every tick until stopped.

	The browser drives the cadence; each tick asks the backend for one bounded
	ping sample and appends it to a capped history. The strip shows recent
	samples at a glance, the summary shows loss and round-trip range, and the
	last failure explains itself without flooding the panel with every timeout.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import {
		networkPingStore as store,
		type PingIntervalMs
	} from '$frontend/stores/features/network-ping.svelte';
	import type { PingSample } from '$shared/types/network';

	const INTERVAL_OPTIONS: { value: PingIntervalMs; label: string }[] = [
		{ value: 500, label: '0.5s' },
		{ value: 1000, label: '1s' },
		{ value: 2000, label: '2s' },
		{ value: 5000, label: '5s' }
	];
	const BAR_COUNT = 60;

	const samples = $derived(store.samples);
	const total = $derived(samples.length);
	const received = $derived(samples.filter((sample) => sample.alive));
	const rtts = $derived(
		received.map((sample) => sample.rttMs).filter((value): value is number => value !== null)
	);
	const lossPct = $derived(total ? Math.round(((total - received.length) / total) * 100) : 0);
	const minRtt = $derived(rtts.length ? Math.min(...rtts) : null);
	const maxRtt = $derived(rtts.length ? Math.max(...rtts) : null);
	const avgRtt = $derived(
		rtts.length ? Math.round((rtts.reduce((sum, value) => sum + value, 0) / rtts.length) * 10) / 10 : null
	);
	const last = $derived(total ? samples[total - 1] : null);
	const bars = $derived(samples.slice(-BAR_COUNT));
	const barMaxRtt = $derived(
		Math.max(
			1,
			...bars
				.filter((sample) => sample.alive && sample.rttMs !== null)
				.map((sample) => sample.rttMs as number)
		)
	);

	onDestroy(() => {
		store.stop();
	});

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (store.running) store.stop();
		else void store.start();
	}

	function changeInterval(event: Event): void {
		const value = Number((event.currentTarget as HTMLSelectElement).value);
		store.intervalMs = value as PingIntervalMs;
	}

	function barHeight(sample: PingSample): number {
		if (!sample.alive || sample.rttMs === null) return 24;
		return Math.max(18, Math.round((sample.rttMs / barMaxRtt) * 100));
	}

	function barTitle(sample: PingSample): string {
		const time = new Date(sample.at).toLocaleTimeString();
		if (!sample.alive) return `${time} · ${sample.error ?? 'no reply'}`;
		return `${time} · ${sample.rttMs ?? '—'} ms`;
	}
</script>

<form
	class="flex flex-wrap items-center gap-2 px-3 py-2 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
	onsubmit={submit}
>
	<div
		class="flex items-center gap-2 flex-1 min-w-[10rem] px-2.5 h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
	>
		<Icon name="lucide:activity" class="w-3.5 h-3.5 shrink-0 text-slate-400" />
		<input
			type="text"
			class="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 disabled:opacity-60"
			placeholder="example.com or 1.1.1.1"
			bind:value={store.target}
			disabled={store.running}
			autocapitalize="off"
			autocomplete="off"
			spellcheck={false}
		/>
	</div>
	<select
		class="h-8 px-1.5 shrink-0 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs text-slate-700 dark:text-slate-300 cursor-pointer outline-none disabled:opacity-50 disabled:cursor-default"
		value={store.intervalMs}
		onchange={changeInterval}
		disabled={store.running}
		aria-label="Ping interval"
	>
		{#each INTERVAL_OPTIONS as option (option.value)}
			<option value={option.value}>{option.label}</option>
		{/each}
	</select>
	<button
		type="submit"
		class="flex items-center justify-center gap-1.5 h-8 px-3 shrink-0 border-none rounded-lg text-xs font-medium text-white cursor-pointer transition-all duration-150 disabled:opacity-50 disabled:cursor-default
			{store.running ? 'bg-rose-600 hover:bg-rose-700' : 'bg-violet-600 hover:bg-violet-700'}"
		disabled={!store.running && !store.target.trim()}
	>
		<Icon
			name={store.running ? 'lucide:square' : 'lucide:play'}
			class="w-3.5 h-3.5"
		/>
		{store.running ? 'Stop' : 'Start'}
	</button>
	<button
		type="button"
		class="flex items-center justify-center w-8 h-8 shrink-0 rounded-lg bg-transparent border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer transition-all duration-150 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-50 disabled:cursor-default"
		onclick={() => store.clear()}
		disabled={store.running || total === 0}
		title="Clear history"
		aria-label="Clear history"
	>
		<Icon name="lucide:trash-2" class="w-3.5 h-3.5" />
	</button>
</form>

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

		{#if total === 0}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				{#if store.running}
					<Icon name="lucide:loader-circle" class="w-7 h-7 animate-spin text-violet-500" />
					<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
						Pinging <span class="font-mono">{store.target.trim()}</span>…
					</p>
				{:else}
					<Icon name="lucide:activity" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
					<p class="text-xs text-slate-500 dark:text-slate-500 max-w-xs">
						Ping a host repeatedly to watch reachability and latency over time.
					</p>
					<p class="text-[11px] text-slate-400 dark:text-slate-500 max-w-xs">
						History is capped at 120 samples and kept in memory only.
					</p>
				{/if}
			</div>
		{:else}
			<div class="flex items-center gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
				<span class="font-mono truncate">{store.target.trim()}</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0">{total} samples</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0 {lossPct > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}">
					{lossPct}% loss
				</span>
				{#if store.running}
					<span class="shrink-0">·</span>
					<span class="shrink-0 text-violet-600 dark:text-violet-400">live</span>
				{/if}
			</div>

			<section
				class="flex flex-col gap-3 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2 min-w-0">
						<Icon
							name={last?.alive ? 'lucide:circle-check' : 'lucide:circle-x'}
							class="w-4 h-4 shrink-0 {last?.alive
								? 'text-emerald-600 dark:text-emerald-400'
								: 'text-rose-600 dark:text-rose-400'}"
						/>
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
							{last?.alive ? `Reply in ${last.rttMs ?? '—'} ms` : last?.error ?? 'No reply'}
						</span>
					</div>
					{#if store.running}
						<Icon name="lucide:loader-circle" class="w-3.5 h-3.5 shrink-0 animate-spin text-violet-500" />
					{/if}
				</div>

				<div class="flex items-end gap-0.5 h-20 px-0.5 pt-2 border-b border-slate-100 dark:border-slate-800">
					{#each bars as sample (sample.at)}
						<span
							class="flex-1 min-w-[2px] max-w-2 rounded-t-sm transition-all duration-150 {sample.alive
								? 'bg-emerald-500/70'
								: 'bg-rose-500/70'}"
							style="height: {barHeight(sample)}%"
							title={barTitle(sample)}
						></span>
					{/each}
				</div>

				<dl class="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2 text-[11px]">
					<div class="flex flex-col gap-0.5">
						<dt class="text-slate-500 dark:text-slate-400">Received</dt>
						<dd class="font-mono text-slate-800 dark:text-slate-200">
							{received.length}/{total}
						</dd>
					</div>
					<div class="flex flex-col gap-0.5">
						<dt class="text-slate-500 dark:text-slate-400">Min</dt>
						<dd class="font-mono text-slate-800 dark:text-slate-200">
							{minRtt !== null ? `${minRtt} ms` : '—'}
						</dd>
					</div>
					<div class="flex flex-col gap-0.5">
						<dt class="text-slate-500 dark:text-slate-400">Avg</dt>
						<dd class="font-mono text-slate-800 dark:text-slate-200">
							{avgRtt !== null ? `${avgRtt} ms` : '—'}
						</dd>
					</div>
					<div class="flex flex-col gap-0.5">
						<dt class="text-slate-500 dark:text-slate-400">Max</dt>
						<dd class="font-mono text-slate-800 dark:text-slate-200">
							{maxRtt !== null ? `${maxRtt} ms` : '—'}
						</dd>
					</div>
				</dl>
			</section>
		{/if}
	</div>
</div>
