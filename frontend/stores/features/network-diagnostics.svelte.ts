/**
 * Network diagnostics store — one target, one report, held until the next run.
 *
 * Nothing is persisted: a probe describes the network at the moment it ran, and
 * a week-old certificate reading is worse than none. The last report stays on
 * screen while the next one is in flight, so the panel does not blank out
 * between runs.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { NetworkReport } from '$shared/types/network';

interface NetworkDiagnosticsState {
	/** The text field, kept in the store so the palette can prefill it. */
	target: string;
	isRunning: boolean;
	report: NetworkReport | null;
	error: string | null;
}

const state = $state<NetworkDiagnosticsState>({
	target: '',
	isRunning: false,
	report: null,
	error: null
});

/** Three probes plus their timeouts can legitimately take ~12s in the worst case. */
const REQUEST_TIMEOUT_MS = 20000;

export const networkDiagnosticsStore = {
	get target(): string {
		return state.target;
	},
	set target(value: string) {
		state.target = value;
	},
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): NetworkReport | null {
		return state.report;
	},
	get error(): string | null {
		return state.error;
	},

	async run(): Promise<void> {
		const target = state.target.trim();
		if (!target || state.isRunning) return;

		state.isRunning = true;
		state.error = null;
		try {
			const response = (await ws.http('network:check', { target }, REQUEST_TIMEOUT_MS)) as {
				report: NetworkReport | null;
				error: string | null;
			};
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'Diagnostics run failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
