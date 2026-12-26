/**
 * WHOIS / ASN store — one RDAP lookup, report held until the next one.
 *
 * The backend accepts a domain, an IP or an AS number and normalises it, so the
 * panel only needs to send the typed query.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { WhoisReport } from '$shared/types/network';

interface NetworkWhoisState {
	query: string;
	isRunning: boolean;
	report: WhoisReport | null;
	error: string | null;
}

const state = $state<NetworkWhoisState>({
	query: '',
	isRunning: false,
	report: null,
	error: null
});

/** RDAP request is capped at 8s server-side; allow redirects and transport. */
const REQUEST_TIMEOUT_MS = 15000;

export const networkWhoisStore = {
	get query(): string {
		return state.query;
	},
	set query(value: string) {
		state.query = value;
	},
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): WhoisReport | null {
		return state.report;
	},
	get error(): string | null {
		return state.error;
	},

	async run(): Promise<void> {
		const query = state.query.trim();
		if (!query || state.isRunning) return;
		state.isRunning = true;
		state.error = null;
		try {
			const response = (await ws.http(
				'network:check-whois',
				{ query },
				REQUEST_TIMEOUT_MS
			)) as { report: WhoisReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'WHOIS lookup failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
