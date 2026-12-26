<!--
	HTTP check — status, redirect chain, headers and response size.
-->
<script lang="ts">
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import NetworkBar from './NetworkBar.svelte';
	import { networkHttpStore as store } from '$frontend/stores/features/network-http.svelte';
	import type { HttpReport, HttpSecurityHeader } from '$shared/types/network';

	const report = $derived(store.report);
	const securityHeaders = $derived(report?.securityHeaders ?? []);
	const coreHeaders = $derived(securityHeaders.filter((header) => header.group === 'core'));
	const extendedHeaders = $derived(securityHeaders.filter((header) => header.group === 'extended'));
	const extendedFlags = $derived(
		extendedHeaders.filter((header) => header.status === 'warn' || header.status === 'missing').length
	);
	let showExtended = $state(false);

	function headerTone(header: HttpSecurityHeader): string {
		if (header.status === 'ok') return 'bg-emerald-500';
		if (header.status === 'warn') return 'bg-amber-500';
		if (header.status === 'info') return 'bg-sky-500';
		return header.group === 'core' ? 'bg-rose-500' : 'bg-slate-400';
	}

	function statusTone(report: HttpReport): string {
		if (report.status >= 200 && report.status < 400) {
			return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
		}
		if (report.status >= 400 && report.status < 500) {
			return 'bg-amber-500/10 text-amber-600 dark:text-amber-400';
		}
		return 'bg-rose-500/10 text-rose-600 dark:text-rose-400';
	}

	function formatBytes(bytes: number | null): string {
		if (bytes === null) return 'unknown';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
</script>

<NetworkBar
	bind:value={store.target}
	placeholder="https://example.com/health"
	actionLabel="Check"
	isRunning={store.isRunning}
	onSubmit={() => void store.run()}
/>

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
				<Icon name="lucide:send-horizontal" class="w-8 h-8 text-slate-300 dark:text-slate-700" />
				<p class="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
					Fetch a URL from this machine and see the status, redirects, headers and size.
				</p>
			</div>
		{:else}
			<section
				class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
			>
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2 min-w-0">
						<Icon name="lucide:send-horizontal" class="w-4 h-4 shrink-0 text-violet-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">Response</span>
					</div>
					<span
						class="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold font-mono {statusTone(
							report
						)}"
					>
						{report.status || '—'} {report.statusText}
					</span>
				</div>
				<div class="flex flex-col gap-1 text-[11px]">
					<span class="font-mono text-slate-800 dark:text-slate-200 break-all">
						{report.finalUrl}
					</span>
					<span class="text-slate-500 dark:text-slate-400">
						{report.totalMs} ms · {formatBytes(report.bytes)} · {report.hops.length} {report.hops
							.length === 1
							? 'hop'
							: 'hops'}
					</span>
				</div>
				{#if report.error}
					<p class="text-[11px] text-rose-600 dark:text-rose-400 break-words">{report.error}</p>
				{/if}
			</section>

			{#if coreHeaders.length}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center gap-2">
						<Icon name="lucide:shield-check" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
							Security headers
						</span>
					</div>
					{@render headerRows(coreHeaders)}
				</section>
			{/if}

			{#if extendedHeaders.length}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<button
						type="button"
						class="flex items-center gap-2 text-left"
						onclick={() => (showExtended = !showExtended)}
						aria-expanded={showExtended}
					>
						<Icon name="lucide:shield-alert" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
							Extended checks ({extendedHeaders.length})
						</span>
						{#if extendedFlags}
							<span class="text-[11px] text-amber-600 dark:text-amber-400">
								{extendedFlags} flagged
							</span>
						{/if}
						<Icon
							name={showExtended ? 'lucide:chevron-down' : 'lucide:chevron-right'}
							class="w-3.5 h-3.5 shrink-0 ml-auto text-slate-400"
						/>
					</button>
					{#if showExtended}
						{@render headerRows(extendedHeaders)}
					{/if}
				</section>
			{/if}

			{#snippet headerRows(headers: HttpSecurityHeader[])}
				<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
					{#each headers as header (header.name)}
						<li class="flex items-start gap-2 py-1.5 min-w-0 text-[11px]">
							<span
								class="mt-1 w-1.5 h-1.5 rounded-full shrink-0 {headerTone(header)}"
								title={header.status}
							></span>
							<div class="flex flex-col gap-0.5 min-w-0 flex-1">
								<span class="font-mono text-slate-800 dark:text-slate-200 break-all">
									{header.name}
								</span>
								<span class="text-slate-500 dark:text-slate-400 break-words">
									{header.note}{#if header.value}
										<span class="font-mono"> · {header.value}</span>
									{/if}
								</span>
							</div>
						</li>
					{/each}
				</ul>
			{/snippet}

			{#if report.techHints.length}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center gap-2">
						<Icon name="lucide:fingerprint-pattern" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">Tech hints</span>
					</div>
					<ul class="flex flex-wrap gap-1.5">
						{#each report.techHints as hint (hint.name)}
							<li
								class="flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-500/10 text-[11px] text-violet-700 dark:text-violet-300"
								title="Source: {hint.source}"
							>
								<span class="font-medium">{hint.name}</span>
								<span class="font-mono text-[10px] text-violet-500/80 dark:text-violet-400/80">
									{hint.source}
								</span>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if report.cookies.length}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center gap-2">
						<Icon name="lucide:cookie" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
							Cookies ({report.cookies.length})
						</span>
					</div>
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each report.cookies as cookie, index (index)}
							<li class="flex flex-col gap-1 py-1.5 min-w-0 text-[11px]">
								<div class="flex flex-wrap items-center gap-1.5 min-w-0">
									<span class="font-mono text-slate-800 dark:text-slate-200 break-all">
										{cookie.name}
									</span>
									<span class="ml-auto flex flex-wrap items-center gap-1 shrink-0">
										<span
											class="px-1.5 py-0.5 rounded-md text-[10px] {cookie.secure
												? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
												: 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}"
										>
											Secure
										</span>
										<span
											class="px-1.5 py-0.5 rounded-md text-[10px] {cookie.httpOnly
												? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
												: 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}"
										>
											HttpOnly
										</span>
										<span
											class="px-1.5 py-0.5 rounded-md text-[10px] {cookie.sameSite
												? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
												: 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}"
										>
											SameSite{cookie.sameSite ? `=${cookie.sameSite}` : ''}
										</span>
									</span>
								</div>
								{#if cookie.issues.length}
									<span class="text-amber-600 dark:text-amber-400">
										{cookie.issues.join(' · ')}
									</span>
								{/if}
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if report.hops.length > 1}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center gap-2">
						<Icon name="lucide:corner-down-right" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">Redirects</span>
					</div>
					<ul class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
						{#each report.hops as hop, index (index)}
							<li class="flex items-start gap-2 py-1.5 min-w-0 text-[11px]">
								<span class="font-mono shrink-0 text-slate-500 dark:text-slate-400">
									{hop.status}
								</span>
								<span class="font-mono text-slate-800 dark:text-slate-200 break-all">
									{hop.url}
								</span>
								<span class="ml-auto shrink-0 font-mono text-slate-500 dark:text-slate-400">
									{hop.ms} ms
								</span>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if report.headers.length}
				<section
					class="flex flex-col gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
				>
					<div class="flex items-center gap-2">
						<Icon name="lucide:list" class="w-4 h-4 shrink-0 text-slate-500" />
						<span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
							Headers ({report.headers.length})
						</span>
					</div>
					<dl class="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
						{#each report.headers as header, index (`${header.name}:${index}`)}
							<div class="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 py-1.5">
								<dt class="font-mono text-slate-500 dark:text-slate-400 break-all">
									{header.name}
								</dt>
								<dd class="font-mono text-slate-800 dark:text-slate-200 break-all">
									{header.value}
								</dd>
							</div>
						{/each}
					</dl>
				</section>
			{/if}
		{/if}
	</div>
</div>
