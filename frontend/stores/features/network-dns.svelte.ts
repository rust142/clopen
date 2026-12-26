/**
 * DNS records store — one host, one record type, one report per run.
 *
 * The report is kept until the next run so the panel does not blank between
 * lookups; nothing is persisted because a DNS answer is a moment in time.
 */

import { debug } from '$shared/utils/logger';
import ws from '$frontend/utils/ws';
import type { DnsRecordType, DnsRecordsReport } from '$shared/types/network';

interface NetworkDnsState {
	target: string;
	type: DnsRecordType;
	isRunning: boolean;
	report: DnsRecordsReport | null;
	error: string | null;
}

const state = $state<NetworkDnsState>({
	target: '',
	type: 'A',
	isRunning: false,
	report: null,
	error: null
});

/** One resolver call capped at 4s server-side; a little slack for transport. */
const REQUEST_TIMEOUT_MS = 10000;

export const networkDnsStore = {
	get target(): string {
		return state.target;
	},
	set target(value: string) {
		state.target = value;
	},
	get type(): DnsRecordType {
		return state.type;
	},
	set type(value: DnsRecordType) {
		state.type = value;
	},
	get isRunning(): boolean {
		return state.isRunning;
	},
	get report(): DnsRecordsReport | null {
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
				'network:check-dns',
				{ target, type: state.type },
				REQUEST_TIMEOUT_MS
			)) as { report: DnsRecordsReport | null; error: string | null };
			if (response?.report) state.report = response.report;
			state.error = response?.error ?? null;
		} catch (error) {
			debug.warn('network', 'DNS lookup failed:', error);
			state.error = error instanceof Error ? error.message : String(error);
		} finally {
			state.isRunning = false;
		}
	}
};
