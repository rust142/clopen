/**
 * ARP / neighbour table store — local link-layer entries this machine learned.
 *
 * The table changes as traffic flows, so the panel loads once on open and
 * leaves an explicit refresh for when the user has just pinged a device they
 * are looking for.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { NeighbourReport } from '$shared/types/network';

interface NetworkArpState {
	started: boolean;
	isRunning: boolean;
	report: NeighbourReport | null;
	error: string | null;
}

const state = $state<NetworkArpState>({
	started: false,
	isRunning: false,
	report: null,
	error: null
});

const REQUEST_TIMEOUT_MS = 10000;

export const networkArpStore = {
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): NeighbourReport | null {
		return state.report;
	},
	get error(): string | null {
		return state.error;
	},

	async ensureStarted(): Promise<void> {
		if (state.started) return;
		await networkArpStore.load();
	},

	async load(): Promise<void> {
		if (state.isRunning) return;
		state.started = true;
		state.isRunning = true;
		state.error = null;
		try {
			const response = (await ws.http(
				'network:check-neighbours',
				undefined,
				REQUEST_TIMEOUT_MS
			)) as { report: NeighbourReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'Neighbour table failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
