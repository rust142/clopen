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
import type {
	DnsCdnHint,
	DnsRecord,
	DnsRecordType,
	DnsRecordsReport,
	DnsResolveReport
} from '$shared/types/network';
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

/** CNAME suffixes that name a CDN edge, matched case-insensitively. */
const CDN_RULES: { provider: string; suffixes: string[] }[] = [
	{ provider: 'Cloudflare', suffixes: ['cdn.cloudflare.net', 'cloudflare.net'] },
	{ provider: 'Amazon CloudFront', suffixes: ['cloudfront.net'] },
	{
		provider: 'Akamai',
		suffixes: ['akamaiedge.net', 'akamai.net', 'edgekey.net', 'edgesuite.net', 'akamaized.net']
	},
	{ provider: 'Fastly', suffixes: ['fastly.net', 'fastlylb.net'] },
	{ provider: 'Vercel', suffixes: ['vercel-dns.com', 'vercel.app'] },
	{ provider: 'Netlify', suffixes: ['netlify.app', 'netlify.com'] },
	{ provider: 'GitHub Pages', suffixes: ['github.io', 'github.map.fastly.net'] },
	{
		provider: 'Microsoft Azure',
		suffixes: ['azureedge.net', 'azurefd.net', 'trafficmanager.net', 'cloudapp.azure.com']
	},
	{ provider: 'Google Cloud', suffixes: ['googleusercontent.com', 'googlehosted.com', 'appspot.com'] },
	{ provider: 'Bunny CDN', suffixes: ['b-cdn.net', 'bunnycdn.com'] },
	{ provider: 'Imperva', suffixes: ['incapdns.net'] },
	{ provider: 'Sucuri', suffixes: ['sucuri.net'] }
];

function matchesSuffix(name: string, suffix: string): boolean {
	return name === suffix || name.endsWith(`.${suffix}`);
}

/** Find a CDN provider from hostnames in the CNAME chain, or null. */
export function detectCdn(hostnames: string[]): DnsCdnHint | null {
	for (const raw of hostnames) {
		const name = raw.toLowerCase().replace(/\.$/, '');
		for (const rule of CDN_RULES) {
			if (rule.suffixes.some((suffix) => matchesSuffix(name, suffix))) {
				return { provider: rule.provider, evidence: name };
			}
		}
	}
	return null;
}

/** Follow CNAME links one hop at a time, bounded so a loop cannot spin. */
export async function resolveCnameChain(host: string): Promise<string[]> {
	const chain: string[] = [host];
	const seen = new Set<string>([host.toLowerCase()]);
	let current = host;
	for (let hop = 0; hop < 8; hop++) {
		try {
			const targets = await resolveCname(current);
			const next = targets[0]?.trim().replace(/\.$/, '');
			if (!next || seen.has(next.toLowerCase())) break;
			seen.add(next.toLowerCase());
			chain.push(next);
			current = next;
		} catch {
			break;
		}
	}
	// No alias means there is no chain to show.
	return chain.length > 1 ? chain : [];
}

/** Resolve every common record type in parallel, with the CNAME chain and CDN hint. */
export async function resolveAll(host: string): Promise<DnsResolveReport> {
	const started = performance.now();
	const types: DnsRecordType[] = ['A', 'AAAA', 'MX', 'NS', 'TXT', 'SRV'];
	const settled = await withTimeout(
		Promise.all([
			Promise.allSettled(types.map((type) => RESOLVERS[type](host))),
			Promise.allSettled([resolveCnameChain(host)])
		]),
		DNS_TIMEOUT_MS,
		'DNS resolve'
	).catch(() => null);

	if (!settled) {
		return {
			host,
			addresses: [],
			cnameChain: [],
			cdn: null,
			records: [],
			ms: Math.round(performance.now() - started),
			error: `DNS resolve timed out after ${DNS_TIMEOUT_MS / 1000}s`
		};
	}

	const [lookups, chains] = settled;
	const records: DnsRecord[] = [];
	const failures: unknown[] = [];
	for (const result of lookups) {
		if (result.status === 'fulfilled') records.push(...result.value);
		else failures.push(result.reason);
	}
	const cnameChain = chains[0]?.status === 'fulfilled' ? chains[0].value : [];
	if (cnameChain.length > 1) {
		for (const target of cnameChain.slice(1)) records.push({ type: 'CNAME', value: target });
	}

	const addresses = records
		.filter((record) => record.type === 'A' || record.type === 'AAAA')
		.map((record) => record.value);
	const error =
		records.length === 0
			? failures.length
				? describeError(failures[0])
				: `No records found for ${host}`
			: null;

	return {
		host,
		addresses,
		cnameChain,
		cdn: detectCdn(cnameChain),
		records,
		ms: Math.round(performance.now() - started),
		error
	};
}
