/**
 * Network diagnostics — the three probes behind the report.
 *
 * Each one is bounded, because all three run against a target the user typed
 * and a firewall that silently drops packets would otherwise hold the panel
 * open: DNS gets 4s, a connect 3s, a handshake 5s. Reachability stops at the
 * first refused sample — a closed port is closed every time, and repeating it
 * only makes the failure slower to read.
 *
 * These dial out from the server, which is the point: the browser cannot report
 * a certificate or an ICMP-free connect time, and "reachable from this machine"
 * is the answer a dev server question actually needs.
 */

import { resolve4, resolve6, resolveCname } from 'node:dns/promises';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import type { AutoScheme, DnsCheck, DiagnosticStatus, ReachCheck, TlsCheck } from '$shared/types/network';
import { describeError, tcpConnectMs, withTimeout } from './probe';

const DNS_TIMEOUT_MS = 4000;
const TLS_TIMEOUT_MS = 5000;
/** Three connects: one reading is a number, three is a spread worth looking at. */
const REACH_SAMPLES = 3;


export async function checkDns(host: string): Promise<DnsCheck> {
	const started = performance.now();
	try {
		const [v4, v6, alias] = await withTimeout(
			Promise.allSettled([resolve4(host), resolve6(host), resolveCname(host)]),
			DNS_TIMEOUT_MS,
			'DNS lookup'
		);
		const addresses: string[] = [];
		if (v4.status === 'fulfilled') addresses.push(...v4.value);
		if (v6.status === 'fulfilled') addresses.push(...v6.value);
		const cname = alias.status === 'fulfilled' ? (alias.value[0] ?? null) : null;

		if (addresses.length === 0) {
			const reason = v4.status === 'rejected' ? v4.reason : v6.status === 'rejected' ? v6.reason : null;
			return {
				status: 'fail',
				addresses,
				cname,
				ms: Math.round(performance.now() - started),
				error: describeError(reason ?? new Error(`No address for ${host}`))
			};
		}

		return { status: 'ok', addresses, cname, ms: Math.round(performance.now() - started), error: null };
	} catch (error) {
		return {
			status: 'fail',
			addresses: [],
			cname: null,
			ms: Math.round(performance.now() - started),
			error: describeError(error)
		};
	}
}

/** Web ports a bare host is probed on, in preference order. */
const WEB_PORTS = [443, 80] as const;

/**
 * Find which web port a bare host answers on: 443 first, 80 as fallback, both
 * dialled in parallel so an unreachable host costs one timeout instead of two.
 */
export async function detectWebPort(
	host: string
): Promise<{ port: number | null; scheme: AutoScheme | null; error: string | null }> {
	const attempts = await Promise.allSettled(WEB_PORTS.map((port) => tcpConnectMs(host, port)));
	const index = attempts.findIndex((attempt) => attempt.status === 'fulfilled');
	if (index !== -1) {
		const port = WEB_PORTS[index];
		return { port, scheme: port === 443 ? 'https' : 'http', error: null };
	}
	const reasons = attempts.map((attempt, i) => {
		const reason = (attempt as PromiseRejectedResult).reason;
		return `${WEB_PORTS[i]}: ${describeError(reason)}`;
	});
	return {
		port: null,
		scheme: null,
		error: `No web port answered — ${reasons.join('; ')}. Name a port to check something else.`
	};
}

export async function checkReach(host: string, port: number): Promise<ReachCheck> {
	const samples: number[] = [];
	let error: string | null = null;

	for (let i = 0; i < REACH_SAMPLES; i++) {
		try {
			samples.push(await tcpConnectMs(host, port));
		} catch (failure) {
			error = describeError(failure);
			break;
		}
	}

	const status: DiagnosticStatus =
		samples.length === REACH_SAMPLES ? 'ok' : samples.length > 0 ? 'warn' : 'fail';

	return {
		status,
		port,
		samples,
		minMs: samples.length ? Math.min(...samples) : null,
		avgMs: samples.length ? Math.round(samples.reduce((sum, ms) => sum + ms, 0) / samples.length) : null,
		maxMs: samples.length ? Math.max(...samples) : null,
		error
	};
}

/** True for a bare IPv4/IPv6 literal, which has no name to validate against. */
function isIpLiteral(host: string): boolean {
	return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

/** Node's cert fields can be a list when the DN repeats an attribute. */
function firstText(value: string | string[] | null | undefined): string | null {
	if (Array.isArray(value)) return value[0] ?? null;
	return value ?? null;
}

function splitSan(subjectAltName: string | undefined): string[] {
	if (!subjectAltName) return [];
	return subjectAltName
		.split(',')
		.map((entry) => entry.trim().replace(/^DNS:/, ''))
		.filter(Boolean);
}

export function checkTls(host: string, port: number): Promise<TlsCheck> {
	const empty: TlsCheck = {
		status: 'skipped',
		subject: null,
		issuer: null,
		validFrom: null,
		validTo: null,
		daysRemaining: null,
		protocol: null,
		san: [],
		trusted: false,
		error: null
	};

	return new Promise((resolve) => {
		let settled = false;
		let socket: TLSSocket | null = null;

		const finish = (check: TlsCheck) => {
			if (settled) return;
			settled = true;
			socket?.destroy();
			resolve(check);
		};

		const fail = (error: unknown) => {
			// A plain-HTTP port is the common case, and "wrong version number" is
			// the handshake saying so — that is not a broken certificate.
			const code = (error as { code?: string } | null)?.code ?? '';
			const plaintext = code.includes('WRONG_VERSION_NUMBER') || code === 'EPROTO';
			finish({ ...empty, status: 'skipped', error: plaintext ? 'Served without TLS' : describeError(error) });
		};

		try {
			// `rejectUnauthorized: false` keeps the handshake going long enough to
			// read the certificate; whether it verifies is reported, not enforced.
			const sock = tlsConnect(
				{
					host,
					port,
					servername: isIpLiteral(host) ? undefined : host,
					rejectUnauthorized: false
				},
				() => {
					const cert = sock.getPeerCertificate();
					const validTo = cert.valid_to ? new Date(cert.valid_to) : null;
					const daysRemaining = validTo
						? Math.floor((validTo.getTime() - Date.now()) / 86_400_000)
						: null;
					const trusted = sock.authorized;

					let status: DiagnosticStatus = 'ok';
					if (daysRemaining !== null && daysRemaining < 0) status = 'fail';
					else if (!trusted || (daysRemaining !== null && daysRemaining <= 14)) status = 'warn';

					finish({
						status,
						subject: firstText(cert.subject?.CN),
						issuer: firstText(cert.issuer?.O) ?? firstText(cert.issuer?.CN),
						validFrom: cert.valid_from ? new Date(cert.valid_from).toISOString() : null,
						validTo: validTo ? validTo.toISOString() : null,
						daysRemaining,
						protocol: sock.getProtocol(),
						san: splitSan(cert.subjectaltname),
						trusted,
						error: trusted ? null : 'Not trusted by this machine\u2019s CA store'
					});
				}
			);
			socket = sock;

			sock.setTimeout(TLS_TIMEOUT_MS, () => finish({ ...empty, status: 'fail', error: 'Handshake timed out' }));
			sock.on('error', fail);
		} catch (error) {
			fail(error);
		}
	});
}
