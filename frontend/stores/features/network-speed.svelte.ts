/**
 * Bandwidth speed test store.
 *
 * The three phases are separate backend calls run one after another, so each
 * number shows up the moment it lands and the phases never compete for the
 * same pipe. Results are one run, kept in memory: a speed test is a reading of
 * the link right now, not a history to accumulate.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { SpeedLatencyReport, SpeedPhase, SpeedProgress } from '$shared/types/network';

/** Six probes, each capped at 4s server-side; allow the worst case plus slack. */
const LATENCY_TIMEOUT_MS = 30_000;
/** Download is time-boxed at 10s server-side. */
const DOWNLOAD_TIMEOUT_MS = 25_000;
/** Calibration and measured upload each cap at 30s server-side. */
const UPLOAD_TIMEOUT_MS = 45_000;
/** Beat between phases so the dial can drop back to zero before the next climb. */
const SETTLE_MS = 800;

interface SpeedState {
	running: boolean;
	latency: SpeedLatencyReport | null;
	download: SpeedPhase | null;
	upload: SpeedPhase | null;
	/** Which phase is in flight, so the panel can name it. */
	phase: 'latency' | 'download' | 'upload' | 'settle' | null;
	/** Latest live reading of the phase in flight, so the dial climbs with it. */
	live: SpeedProgress | null;
	error: string | null;
}

const state = $state<SpeedState>({
	running: false,
	latency: null,
	download: null,
	upload: null,
	phase: null,
	live: null,
	error: null
});

function phaseError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Live readings arrive while a phase runs; they belong to that phase only. */
ws.on('network:speed-progress', (progress) => {
	if (!state.running) return;
	if (progress.phase !== state.phase) return;
	state.live = progress;
});

/** Pause between phases, with the dial dropping to zero meanwhile. */
async function settle(): Promise<void> {
	state.phase = 'settle';
	state.live = null;
	await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

export const networkSpeedStore = {
	get running(): boolean {
		return state.running;
	},
	get phase(): SpeedState['phase'] {
		return state.phase;
	},
	get latency(): SpeedLatencyReport | null {
		return state.latency;
	},
	get download(): SpeedPhase | null {
		return state.download;
	},
	get upload(): SpeedPhase | null {
		return state.upload;
	},
	get live(): SpeedProgress | null {
		return state.live;
	},
	get error(): string | null {
		return state.error;
	},

	async run(): Promise<void> {
		if (state.running) return;
		state.running = true;
		state.error = null;
		state.latency = null;
		state.download = null;
		state.upload = null;
		state.live = null;

		try {
			state.phase = 'latency';
			try {
				const response = (await ws.http('network:speed-latency', undefined, LATENCY_TIMEOUT_MS)) as {
					report: SpeedLatencyReport | null;
				};
				state.latency = response?.report ?? null;
			} catch (error) {
				debug.error('network', 'Speed latency failed:', error);
				state.error = `Latency: ${phaseError(error)}`;
			}

			await settle();
			state.phase = 'download';
			state.live = null;
			try {
				const response = (await ws.http(
					'network:speed-download',
					undefined,
					DOWNLOAD_TIMEOUT_MS
				)) as { report: SpeedPhase | null };
				state.download = response?.report ?? null;
			} catch (error) {
				debug.error('network', 'Speed download failed:', error);
				state.error = state.error ?? `Download: ${phaseError(error)}`;
			}

			await settle();
			state.phase = 'upload';
			state.live = null;
			try {
				const response = (await ws.http('network:speed-upload', undefined, UPLOAD_TIMEOUT_MS)) as {
					report: SpeedPhase | null;
				};
				state.upload = response?.report ?? null;
				if (state.upload?.mbps == null) {
					const uploadError = `Upload: ${state.upload?.error ?? 'No data received'}`;
					state.error = state.error ? `${state.error} · ${uploadError}` : uploadError;
				}
			} catch (error) {
				debug.error('network', 'Speed upload failed:', error);
				state.error = state.error ?? `Upload: ${phaseError(error)}`;
			}

			await settle();
		} finally {
			state.phase = null;
			state.live = null;
			state.running = false;
		}
	}
};
