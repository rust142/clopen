/**
 * Port scan store — one host and one port spec, one report per run.
 *
 * The server caps a run at 200 ports and 32 concurrent connects, so 45s is a
 * ceiling for a fully timed-out scan rather than a guess.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { PortScanReport } from '$shared/types/network';

interface NetworkPortScanState {
	target: string;
	ports: string;
	isRunning: boolean;
	report: PortScanReport | null;
	error: string | null;
}

const state = $state<NetworkPortScanState>({
	target: '',
	ports: '22,80,443,3000,5432,6379,8080',
	isRunning: false,
	report: null,
	error: null
});

const REQUEST_TIMEOUT_MS = 45000;

export const networkPortScanStore = {
	get target(): string {
		return state.target;
	},
	set target(value: string) {
		state.target = value;
	},
	get ports(): string {
		return state.ports;
	},
	set ports(value: string) {
		state.ports = value;
	},
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): PortScanReport | null {
		return state.report;
	},
	get error(): string | null {
		return state.error;
	},

	async run(): Promise<void> {
		const target = state.target.trim();
		const ports = state.ports.trim();
		if (!target || !ports || state.isRunning) return;
		state.isRunning = true;
		state.error = null;
		try {
			const response = (await ws.http(
				'network:check-ports',
				{ target, ports },
				REQUEST_TIMEOUT_MS
			)) as { report: PortScanReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'Port scan failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
