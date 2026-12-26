/**
 * Continuous ping monitor store.
 *
 * The cadence lives in the browser and each tick is one bounded ping sample
 * from the backend, run strictly one after another so a slow reply delays the
 * next sample instead of piling requests up. History is capped and kept in
 * memory only; stopping the monitor cancels any in-flight wait and ignores a
 * late reply from the previous run.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { PingReport, PingSample } from '$shared/types/network';

/** Keep a couple of minutes at 1s cadence; enough to see a pattern, not grow forever. */
const MAX_SAMPLES = 120;

const INTERVALS = [500, 1000, 2000, 5000] as const;
export type PingIntervalMs = (typeof INTERVALS)[number];

interface NetworkPingState {
	target: string;
	intervalMs: PingIntervalMs;
	running: boolean;
	samples: PingSample[];
	error: string | null;
}

const state = $state<NetworkPingState>({
	target: '',
	intervalMs: 1000,
	running: false,
	samples: [],
	error: null
});

/** One ping attempt is capped at ~1.7s server-side. */
const REQUEST_TIMEOUT_MS = 6000;

let generation = 0;
let waitTimer: ReturnType<typeof setTimeout> | null = null;
let wakeWait: (() => void) | null = null;

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		wakeWait = resolve;
		waitTimer = setTimeout(() => {
			waitTimer = null;
			wakeWait = null;
			resolve();
		}, ms);
	});
}

function cancelWait(): void {
	if (waitTimer !== null) {
		clearTimeout(waitTimer);
		waitTimer = null;
	}
	const wake = wakeWait;
	wakeWait = null;
	wake?.();
}

function appendSample(sample: PingSample): void {
	if (state.samples.length >= MAX_SAMPLES) {
		state.samples = state.samples.slice(state.samples.length - MAX_SAMPLES + 1);
	}
	state.samples = [...state.samples, sample];
}

export const networkPingStore = {
	get target(): string {
		return state.target;
	},
	set target(value: string) {
		state.target = value;
	},
	get intervalMs(): PingIntervalMs {
		return state.intervalMs;
	},
	set intervalMs(value: PingIntervalMs) {
		if (state.running) return;
		state.intervalMs = value;
	},
	get running(): boolean {
		return state.running;
	},
	get samples(): PingSample[] {
		return state.samples;
	},
	get error(): string | null {
		return state.error;
	},

	async start(): Promise<void> {
		const target = state.target.trim();
		if (state.running) return;
		if (!target) {
			state.error = 'Enter a host or IP address';
			return;
		}
		state.running = true;
		state.error = null;
		state.samples = [];
		const current = ++generation;

		while (state.running && current === generation) {
			const at = Date.now();
			try {
				const response = (await ws.http(
					'network:check-ping',
					{ target },
					REQUEST_TIMEOUT_MS
				)) as { report: PingReport | null; error: string | null };
				if (current !== generation) return;
				const report = response?.report;
				if (report) {
					appendSample({ at, alive: report.alive, rttMs: report.rttMs, error: report.error });
				} else {
					appendSample({
						at,
						alive: false,
						rttMs: null,
						error: response?.error ?? 'Ping failed'
					});
				}
			} catch (error) {
				if (current !== generation) return;
				debug.warn('network', 'Ping sample failed:', error);
				appendSample({
					at,
					alive: false,
					rttMs: null,
					error: error instanceof Error ? error.message : String(error)
				});
			}

			if (!state.running || current !== generation) break;
			await wait(state.intervalMs);
		}
	},

	stop(): void {
		if (!state.running) return;
		state.running = false;
		generation++;
		cancelWait();
	},

	clear(): void {
		if (state.running) return;
		state.samples = [];
		state.error = null;
	}
};
