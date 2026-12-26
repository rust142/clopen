/**
 * HTTP check store — one request run, report held until the next run.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { HttpReport } from '$shared/types/network';

interface NetworkHttpState {
	target: string;
	isRunning: boolean;
	report: HttpReport | null;
	error: string | null;
}

const state = $state<NetworkHttpState>({
	target: '',
	isRunning: false,
	report: null,
	error: null
});

/** Up to five redirects at 8s each is the server ceiling; keep transport above it. */
const REQUEST_TIMEOUT_MS = 45000;

export const networkHttpStore = {
	get target(): string {
		return state.target;
	},
	set target(value: string) {
		state.target = value;
	},
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): HttpReport | null {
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
			const response = (await ws.http(
				'network:check-http',
				{ target },
				REQUEST_TIMEOUT_MS
			)) as { report: HttpReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'HTTP check failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
