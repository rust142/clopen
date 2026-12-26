/**
 * Interface & public IP store — local interfaces, default route, egress IP.
 *
 * Loaded on open and kept until refresh, because addresses only change when a
 * link comes up, goes down or the machine moves networks.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { InterfacesReport } from '$shared/types/network';

interface NetworkInterfacesState {
	started: boolean;
	isRunning: boolean;
	report: InterfacesReport | null;
	error: string | null;
}

const state = $state<NetworkInterfacesState>({
	started: false,
	isRunning: false,
	report: null,
	error: null
});

/** Public lookup is capped at 5s server-side; keep transport a little above it. */
const REQUEST_TIMEOUT_MS = 15000;

export const networkInterfacesStore = {
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): InterfacesReport | null {
		return state.report;
	},
	get error(): string | null {
		return state.error;
	},

	async ensureStarted(): Promise<void> {
		if (state.started) return;
		await networkInterfacesStore.load();
	},

	async load(): Promise<void> {
		if (state.isRunning) return;
		state.started = true;
		state.isRunning = true;
		state.error = null;
		try {
			const response = (await ws.http(
				'network:check-interfaces',
				undefined,
				REQUEST_TIMEOUT_MS
			)) as { report: InterfacesReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'Interface lookup failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
