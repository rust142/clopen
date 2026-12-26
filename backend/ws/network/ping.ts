/**
 * One bounded ICMP echo, for the continuous ping monitor.
 *
 * Node and Bun expose no raw sockets, so this runs the platform `ping` for a
 * single echo. The monitor drives the cadence from the browser; each call here
 * is one self-contained sample that either gets a reply or explains why not.
 */

import type { PingReport } from '$shared/types/network';
import { parseNetworkTarget } from '$shared/utils/network-target';
import { captureCommand } from './probe';

const PING_TIMEOUT_MS = 1200;
const PING_GRACE_MS = 500;

export async function checkPing(rawTarget: string): Promise<PingReport> {
	const started = performance.now();
	const parsed = parseNetworkTarget(rawTarget);
	if (!parsed.ok) {
		return { host: rawTarget.trim(), alive: false, rttMs: null, ms: 0, error: parsed.error };
	}
	const host = parsed.host;
	// A host that starts with a dash would be read as a ping flag.
	if (host.startsWith('-')) {
		return {
			host,
			alive: false,
			rttMs: null,
			ms: Math.round(performance.now() - started),
			error: 'Enter a host name or IP address'
		};
	}

	let result: Awaited<ReturnType<typeof captureCommand>>;
	try {
		result = await captureCommand(pingArgv(host), PING_TIMEOUT_MS + PING_GRACE_MS);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			host,
			alive: false,
			rttMs: null,
			ms: Math.round(performance.now() - started),
			error: `Ping could not run: ${message}`
		};
	}

	const alive = !result.timedOut && result.exitCode === 0;
	return {
		host,
		alive,
		rttMs: alive ? parsePingRtt(result.output) : null,
		ms: Math.round(performance.now() - started),
		error: alive ? null : pingFailure(result.output, result.timedOut)
	};
}

function pingArgv(host: string): string[] {
	if (process.platform === 'win32') {
		return ['ping', '-n', '1', '-w', String(PING_TIMEOUT_MS), host];
	}
	if (process.platform === 'darwin') {
		return ['ping', '-n', '-c', '1', '-W', String(PING_TIMEOUT_MS), host];
	}
	return ['ping', '-n', '-c', '1', '-W', String(Math.ceil(PING_TIMEOUT_MS / 1000)), host];
}

/** `time=12.3 ms` on BSD/Linux, `time=12ms` or `time<1ms` on Windows. */
export function parsePingRtt(output: string): number | null {
	const match = /\btime\s*[=<]\s*([\d.]+)\s*ms\b/i.exec(output);
	if (!match) return null;
	const value = Number(match[1]);
	if (!Number.isFinite(value)) return null;
	return Math.round(value * 10) / 10;
}

function pingFailure(output: string, timedOut: boolean): string {
	if (timedOut) return 'No reply — timed out';
	const lower = output.toLowerCase();
	if (
		lower.includes('unknown host') ||
		lower.includes('could not resolve') ||
		lower.includes('name or service not known') ||
		lower.includes('no such host')
	) {
		return 'That host does not resolve';
	}
	if (lower.includes('unreachable')) return 'Destination unreachable';
	if (lower.includes('100% packet loss') || lower.includes('timed out')) {
		return 'No reply — timed out';
	}
	return 'No reply';
}
