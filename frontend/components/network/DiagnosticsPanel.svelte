<!--
	Diagnostics — does this host resolve, is that port open, is the certificate
	still good.

	Everything is probed from the server, so the answer is "reachable from the
	machine Clopen runs on" — the same vantage point a dev server has, and the
	only one that can report a certificate or a connect time.
-->
<script lang="ts">
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import { networkDiagnosticsStore as store } from '$frontend/stores/features/network-diagnostics.svelte';
	import type { DiagnosticStatus } from '$shared/types/network';

	const report = $derived(store.report);

	const TONE: Record<DiagnosticStatus, string> = {
		ok: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
		warn: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
		fail: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
		skipped: 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
	};

	function submit(event: SubmitEvent) {
		event.preventDefault();
		void store.run();
	}

	function date(iso: string | null): string {
		return iso ? new Date(iso).toLocaleDateString() : 'unknown';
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
		<input
			type="text"
			class="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
			placeholder="example.com, example.com:443, https://localhost:3000"
			bind:value={store.target}
			autocapitalize="off"
			autocomplete="off"
			spellcheck={false}
		/>
	</div>
	<button
		type="submit"
		class="flex items-center justify-center gap-1.5 h-8 px-3 shrink-0 bg-violet-600 border-none rounded-lg text-xs font-medium text-white cursor-pointer transition-all duration-150 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-default"
		disabled={store.isRunning || !store.target.trim()}
	>
		<Icon
			name={store.isRunning ? 'lucide:loader-circle' : 'lucide:play'}
			class="w-3.5 h-3.5 {store.isRunning ? 'animate-spin' : ''}"
		/>
		{store.isRunning ? 'Running' : 'Run'}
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

		{#if !report}
			<div class="flex flex-col items-center gap-2 py-14 text-center">
				<Icon name="lucide:radar" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Resolve a host, dial a port and read its certificate.
				</p>
				<p class="text-[11px] text-slate-400 dark:text-slate-500 max-w-xs">
					A bare host tries <code class="font-mono">https</code> on :443, then
					<code class="font-mono">http</code> on :80. Name a port to check anything else.
				</p>
			</div>
		{:else}
			<div class="flex items-center gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
				<span class="font-mono truncate">
					{report.host}{report.port === null ? '' : `:${report.port}`}
				</span>
				{#if report.autoScheme}
					<span
						class="shrink-0 px-1.5 py-0.5 rounded-md bg-violet-500/10 font-mono text-[10px] text-violet-600 dark:text-violet-400"
					>
						auto → {report.autoScheme} :{report.port}
					</span>
				{/if}
				<span class="shrink-0">·</span>
				<span class="shrink-0">{report.totalMs} ms</span>
				<span class="shrink-0">·</span>
				<span class="shrink-0 truncate">ran {new Date(report.ranAt).toLocaleTimeString()}</span>
			</div>

			<!-- DNS -->
			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2 min-w-0">
						<Icon name="lucide:globe" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">DNS</span>
					</div>
					<span
						class="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase {TONE[
							report.dns.status
						]}"
					>
						{report.dns.status}
					</span>
				</div>
				{#if report.dns.addresses.length}
					<div class="flex flex-wrap gap-1">
						{#each report.dns.addresses as address (address)}
							<span
								class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300"
							>
								{address}
							</span>
						{/each}
					</div>
				{/if}
				{#if report.dns.cname}
					<p class="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
						alias → {report.dns.cname}
					</p>
				{/if}
				<p class="text-[11px] text-slate-500 dark:text-slate-400">{report.dns.ms} ms</p>
				{#if report.dns.error}
					<p class="text-[11px] text-rose-600 dark:text-rose-400 break-words">{report.dns.error}</p>
				{/if}
			</section>

			{#if report.reach}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-2 min-w-0">
							<Icon name="lucide:cable" class="w-4 h-4 shrink-0 text-slate-500" />
							<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
								Port {report.reach.port}
							</span>
						</div>
						<span
							class="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase {TONE[
								report.reach.status
							]}"
						>
							{report.reach.status}
						</span>
					</div>
					{#if report.reach.samples.length}
						<div class="flex flex-wrap items-center gap-1">
							{#each report.reach.samples as sample, index (index)}
								<span
									class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300"
								>
									{sample} ms
								</span>
							{/each}
						</div>
						<p class="text-[11px] text-slate-500 dark:text-slate-400">
							min {report.reach.minMs} · avg {report.reach.avgMs} · max {report.reach.maxMs} ms
						</p>
					{/if}
					{#if report.reach.error}
						<p class="text-[11px] text-rose-600 dark:text-rose-400 break-words">
							{report.reach.error}
						</p>
					{/if}
				</section>
			{/if}

			{#if report.tls}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-2 min-w-0">
							<Icon name="lucide:shield-check" class="w-4 h-4 shrink-0 text-slate-500" />
							<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
								Certificate
							</span>
						</div>
						<span
							class="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase {TONE[
								report.tls.status
							]}"
						>
							{report.tls.status}
						</span>
					</div>
					{#if report.tls.validTo}
						<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
							<dt class="text-slate-500 dark:text-slate-400">Subject</dt>
							<dd class="font-mono text-slate-800 dark:text-slate-200 truncate">
								{report.tls.subject ?? '—'}
							</dd>
							<dt class="text-slate-500 dark:text-slate-400">Issuer</dt>
							<dd class="text-slate-800 dark:text-slate-200 truncate">{report.tls.issuer ?? '—'}</dd>
							<dt class="text-slate-500 dark:text-slate-400">Valid</dt>
							<dd class="text-slate-800 dark:text-slate-200">
								{date(report.tls.validFrom)} → {date(report.tls.validTo)}
								{#if report.tls.daysRemaining !== null}
									<span class="text-slate-500 dark:text-slate-400">
										({report.tls.daysRemaining} days left)
									</span>
								{/if}
							</dd>
							<dt class="text-slate-500 dark:text-slate-400">Protocol</dt>
							<dd class="text-slate-800 dark:text-slate-200">{report.tls.protocol ?? '—'}</dd>
							<dt class="text-slate-500 dark:text-slate-400">Trusted</dt>
							<dd class="text-slate-800 dark:text-slate-200">
								{report.tls.trusted ? 'yes' : 'no'}
							</dd>
						</dl>
						{#if report.tls.san.length}
							<div class="flex flex-wrap gap-1">
								{#each report.tls.san.slice(0, 6) as name (name)}
									<span
										class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300"
									>
										{name}
									</span>
								{/each}
								{#if report.tls.san.length > 6}
									<span class="text-[11px] text-slate-500 dark:text-slate-400">
										+{report.tls.san.length - 6} more
									</span>
								{/if}
							</div>
						{/if}
					{/if}
					{#if report.tls.error}
						<p class="text-[11px] text-amber-600 dark:text-amber-400 break-words">
							{report.tls.error}
						</p>
					{/if}
				</section>
			{:else if report.autoError}
				<p class="px-1 text-[11px] text-amber-600 dark:text-amber-400 break-words">
					{report.autoError}
				</p>
			{:else}
				<p class="px-1 text-[11px] text-slate-500 dark:text-slate-400">
					No reachability or certificate check ran for this target.
				</p>
			{/if}
		{/if}
	</div>
</div>
