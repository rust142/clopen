/**
 * DNS records — the question diagnostics only half answers.
 *
 * Diagnostics asks "does this resolve"; this asks "what exactly does it say" —
 * where mail goes, which nameserver is authoritative, what a TXT record claims.
 * One record type per run, because a full zone dump is unreadable and the
 * resolver call is per type anyway.
 */

import {
	resolve4,
	resolve6,
	resolveCname,
	resolveMx,
	resolveNs,
	resolveSrv,
	resolveTxt
} from 'node:dns/promises';
import type { DnsRecord, DnsRecordType, DnsRecordsReport } from '$shared/types/network';
import { describeError, withTimeout } from './probe';

const DNS_TIMEOUT_MS = 4000;

const RESOLVERS: Record<DnsRecordType, (host: string) => Promise<DnsRecord[]>> = {
	A: async (host) => (await resolve4(host)).map((value) => ({ type: 'A', value })),
	AAAA: async (host) => (await resolve6(host)).map((value) => ({ type: 'AAAA', value })),
	CNAME: async (host) => (await resolveCname(host)).map((value) => ({ type: 'CNAME', value })),
	NS: async (host) => (await resolveNs(host)).map((value) => ({ type: 'NS', value })),
	TXT: async (host) =>
		(await resolveTxt(host)).map((chunks) => ({ type: 'TXT', value: chunks.join('') })),
	// Priority first, as the record reads on paper; sorted so the preferred one
	// is at the top rather than wherever the resolver happened to put it.
	MX: async (host) =>
		(await resolveMx(host))
			.sort((a, b) => a.priority - b.priority)
			.map(({ priority, exchange }) => ({ type: 'MX', value: `${priority} ${exchange}` })),
	SRV: async (host) =>
		(await resolveSrv(host))
			.sort((a, b) => a.priority - b.priority || b.weight - a.weight)
			.map(
				({ priority, weight, port, name }) =>
					({ type: 'SRV', value: `${priority} ${weight} ${port} ${name}` }) as DnsRecord
			)
};

export async function lookupRecords(host: string, type: DnsRecordType): Promise<DnsRecordsReport> {
	const started = performance.now();
	try {
		const records = await withTimeout(RESOLVERS[type](host), DNS_TIMEOUT_MS, `DNS ${type} lookup`);
		return {
			host,
			type,
			records,
			ms: Math.round(performance.now() - started),
			error: null
		};
	} catch (error) {
		const reason = describeError(error);
		return {
			host,
			type,
			records: [],
			ms: Math.round(performance.now() - started),
			// The resolver reports a missing type as "host not found", which reads
			// as a typo when the name is fine and simply has no MX records.
			error:
				(error as { code?: string } | null)?.code === 'ENOTFOUND' ||
				(error as { code?: string } | null)?.code === 'ENODATA'
					? `No ${type} records — the name may not resolve`
					: reason
		};
	}
}
