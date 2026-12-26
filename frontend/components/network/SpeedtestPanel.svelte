<!--
	Speed test — what this machine's link actually moves.

	Laid out like the speed test everyone knows: one dial, one big number, one
	GO button. The three phases are separate backend calls run one after
	another, so each number lands as soon as its phase finishes and download
	and upload never compete for the same pipe. Nothing is stored; this is a
	reading of the link right now.
-->
<script lang="ts">
	import { cubicOut } from 'svelte/easing';
	import { tweened } from 'svelte/motion';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import { networkSpeedStore as store } from '$frontend/stores/features/network-speed.svelte';
	import type { SpeedPhase } from '$shared/types/network';

	const running = $derived(store.running);

	const MAX_MBPS = 1000;
	const START_DEG = 150;
	const SWEEP_DEG = 240;
	const CX = 130;
	const CY = 130;
	const R_TRACK = 104;

	/** Log scale, so 1 Mbps and 1000 Mbps both get room on the dial. */
	function fraction(value: number): number {
		if (value <= 0) return 0;
		const clamped = Math.min(value, MAX_MBPS * 2);
		return Math.min(1, Math.log10(1 + clamped) / Math.log10(1 + MAX_MBPS));
	}

	function angleOf(value: number): number {
		return START_DEG + SWEEP_DEG * fraction(value);
	}

	function polar(radius: number, deg: number): { x: number; y: number } {
		const rad = (deg * Math.PI) / 180;
		return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
	}

	function arcPath(radius: number, fromDeg: number, toDeg: number): string {
		const start = polar(radius, fromDeg);
		const end = polar(radius, toDeg);
		const sweep = toDeg - fromDeg;
		const large = sweep > 180 ? 1 : 0;
		return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${large} 1 ${end.x} ${end.y}`;
	}

	const ticks = [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000].map((value) => {
		const deg = angleOf(value);
		const inner = polar(R_TRACK - 9, deg);
		const outer = polar(R_TRACK, deg);
		const label = polar(R_TRACK - 22, deg);
		return {
			value,
			inner,
			outer,
			label,
			text: String(value)
		};
	});

	/**
	 * The number the dial is showing: the live reading of the phase in flight,
	 * then its result, and zero between phases and after the run — so every
	 * climb starts from the bottom instead of stepping down between results.
	 */
	const target = $derived.by(() => {
		if (!store.running) return 0;
		if (store.phase === 'download') return store.live?.mbps ?? store.download?.mbps ?? 0;
		if (store.phase === 'upload') return store.live?.mbps ?? store.upload?.mbps ?? 0;
		return 0;
	});

	const shown = tweened(0, { duration: 400, easing: cubicOut });
	$effect(() => {
		shown.set(target);
	});

	const displayValue = $derived(
		$shown >= 100 ? String(Math.round($shown)) : $shown.toFixed(1)
	);
	const needleAngle = $derived(angleOf($shown));
	const progressPath = $derived(arcPath(R_TRACK, START_DEG, needleAngle));

	const caption = $derived.by(() => {
		if (!store.running) return 'Mbps';
		if (store.phase === 'latency') return 'Measuring latency';
		if (store.phase === 'download') {
			return store.live ? 'Download · live' : 'Testing download';
		}
		if (store.phase === 'upload') {
			return store.live ? 'Upload · live' : 'Testing upload';
		}
		return 'Mbps';
	});

	function mbps(value: number | null): string {
		if (value === null) return '—';
		return value >= 100 ? String(Math.round(value)) : value.toFixed(1);
	}

	/** While a phase runs the stat shows its live reading, then the result. */
	function phaseMbps(phase: 'download' | 'upload', result: SpeedPhase | null): number | null {
		if (store.phase === phase && store.live?.mbps != null) return store.live.mbps;
		return result?.mbps ?? null;
	}

	const stats = $derived([
		{
			label: 'Ping',
			value: store.latency?.latencyMs != null ? String(store.latency.latencyMs) : '—',
			unit: 'ms'
		},
		{
			label: 'Jitter',
			value: store.latency?.jitterMs != null ? String(store.latency.jitterMs) : '—',
			unit: 'ms'
		},
		{ label: 'Download', value: mbps(phaseMbps('download', store.download)), unit: 'Mbps' },
		{ label: 'Upload', value: mbps(phaseMbps('upload', store.upload)), unit: 'Mbps' }
	]);

	function start(): void {
		void store.run();
	}
</script>

<div class="flex flex-1 min-h-0 flex-col overflow-y-auto bg-slate-50 dark:bg-slate-950">
	<div class="flex flex-col items-center gap-3 px-4 py-5">
		{#if store.error}
			<div
				class="flex w-full max-w-md items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700 dark:text-rose-300"
			>
				<Icon name="lucide:triangle-alert" class="w-3.5 h-3.5 shrink-0 mt-0.5" />
				<span class="min-w-0 break-words">{store.error}</span>
			</div>
		{/if}

		<div class="flex flex-col items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
			<div class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
				<Icon name="lucide:cloud" class="w-3.5 h-3.5 shrink-0 text-slate-400" />
				<span>{store.latency?.serverName ?? 'Cloudflare nearest edge'}</span>
				{#if store.latency?.location}
					<span class="text-slate-300 dark:text-slate-700">·</span>
					<span>{store.latency.location}</span>
				{/if}
			</div>
			{#if store.latency?.city || store.latency?.isp || store.latency?.publicIp}
				<div class="flex max-w-sm flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">
					{#if store.latency.city}
						<span class="break-words">{store.latency.city}</span>
					{/if}
					{#if store.latency.isp}
						<span class="min-w-0 break-words">
							<span class="font-medium text-slate-400 dark:text-slate-500">ISP</span>
							{store.latency.isp}
						</span>
					{/if}
					{#if store.latency.publicIp}
						<span class="font-mono">
							<span class="font-sans font-medium text-slate-400 dark:text-slate-500">IP</span>
							{store.latency.publicIp}
						</span>
					{/if}
				</div>
			{/if}
		</div>

		<svg
			viewBox="0 0 260 208"
			class="w-full max-w-[300px] shrink-0 text-slate-400 dark:text-slate-500"
			role="img"
			aria-label="Bandwidth {displayValue} megabits per second"
		>
			<path
				d={arcPath(R_TRACK, START_DEG, START_DEG + SWEEP_DEG)}
				fill="none"
				stroke="currentColor"
				class="text-slate-200 dark:text-slate-800"
				stroke-width="8"
				stroke-linecap="round"
			/>
			{#if needleAngle > START_DEG + 0.5}
				<path
					d={progressPath}
					fill="none"
					stroke="currentColor"
					class="text-violet-500"
					stroke-width="8"
					stroke-linecap="round"
				/>
			{/if}

			{#each ticks as tick (tick.value)}
				<line
					x1={tick.inner.x}
					y1={tick.inner.y}
					x2={tick.outer.x}
					y2={tick.outer.y}
					stroke="currentColor"
					class="text-slate-300 dark:text-slate-700"
					stroke-width="1"
				/>
				<text
					x={tick.label.x}
					y={tick.label.y}
					text-anchor="middle"
					dominant-baseline="middle"
					class="fill-current text-[8px]"
				>
					{tick.text}
				</text>
			{/each}

			<g transform="rotate({needleAngle} {CX} {CY})">
				<line
					x1={CX}
					y1={CY}
					x2={CX + R_TRACK - 18}
					y2={CY}
					stroke="currentColor"
					class="text-slate-700 dark:text-slate-200"
					stroke-width="2.5"
					stroke-linecap="round"
				/>
			</g>
			<circle cx={CX} cy={CY} r="5" fill="currentColor" class="text-violet-500" />
			<circle cx={CX} cy={CY} r="2" fill="currentColor" class="text-white dark:text-slate-950" />

			<text
				x={CX}
				y={CY + 46}
				text-anchor="middle"
				class="fill-slate-800 dark:fill-slate-100"
				font-size="30"
				font-weight="600"
			>
				{displayValue}
			</text>
			<text
				x={CX}
				y={CY + 64}
				text-anchor="middle"
				class="fill-slate-400 dark:fill-slate-500"
				font-size="9"
			>
				{caption}
			</text>
		</svg>

		<button
			type="button"
			class="flex items-center justify-center gap-2 h-10 px-9 rounded-full bg-violet-600 border-none text-sm font-semibold uppercase tracking-wider text-white cursor-pointer transition-colors duration-150 hover:bg-violet-700 disabled:opacity-60 disabled:cursor-default"
			disabled={running}
			onclick={start}
		>
			<Icon
				name={running ? 'lucide:loader-circle' : 'lucide:play'}
				class="w-3.5 h-3.5 {running ? 'animate-spin' : ''}"
			/>
			{running ? 'Testing' : 'Go'}
		</button>

		<div
			class="grid w-full max-w-md shrink-0 grid-cols-4 border-y border-slate-200 dark:border-slate-800"
		>
			{#each stats as stat, index (stat.label)}
				<div
					class="flex flex-col items-center gap-0.5 px-1 py-2 {index > 0
						? 'border-l border-slate-200 dark:border-slate-800'
						: ''}"
				>
					<span class="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
						{stat.label}
					</span>
					<span class="flex items-baseline gap-1 min-w-0">
						<span class="font-mono text-sm font-semibold text-slate-800 dark:text-slate-100">
							{stat.value}
						</span>
						<span class="text-[10px] text-slate-400 dark:text-slate-500">{stat.unit}</span>
					</span>
				</div>
			{/each}
		</div>

		<p class="max-w-sm px-1 text-center text-[11px] text-slate-400 dark:text-slate-500">
			Download is measured for up to 10s; upload adapts its payload for a steadier reading
			through Cloudflare's nearest edge. Other traffic on this link shares the result.
		</p>
	</div>
</div>
