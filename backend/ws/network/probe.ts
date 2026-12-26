/**
 * Small pieces every network probe needs: a bounded wait, a readable error and
 * one timed TCP connect.
 *
 * Bounded is the whole point — these probes answer questions about hosts the
 * user typed, and a firewall that silently drops packets would otherwise hold
 * the panel open forever.
 */

import type { Socket } from 'bun';

export const CONNECT_TIMEOUT_MS = 3000;

export function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
		work.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			}
		);
	});
}

/** Turn a socket/DNS error into a sentence worth reading in the panel. */
export function describeError(error: unknown): string {
	// fetch surfaces a timeout as the error *name*, sockets as `code`.
	const code =
		(error as { code?: string } | null)?.code ??
		(error instanceof Error ? error.name : undefined);
	switch (code) {
		case 'ECONNREFUSED':
			return 'Connection refused — nothing is listening on that port';
		case 'ENOTFOUND':
			return 'That host does not resolve';
		case 'ENODATA':
			return 'No records of that type';
		case 'EHOSTUNREACH':
		case 'ENETUNREACH':
			return 'No route to that host from this machine';
		case 'ETIMEDOUT':
			return 'Timed out — a firewall is probably dropping the packets';
		case 'TimeoutError':
			return 'Timed out waiting for a response';
		case 'DEPTH_ZERO_SELF_SIGNED_CERT':
			return 'Self-signed certificate';
		case undefined:
			return error instanceof Error ? error.message : String(error);
		default:
			return (error as Error).message || code;
	}
}

export interface CommandResult {
	output: string;
	exitCode: number | null;
	timedOut: boolean;
}

/**
 * Run a platform tool without a shell, bounded and with its output captured.
 * A missing binary rejects; a slow one is killed and reported as timed out.
 */
export async function captureCommand(argv: string[], timeoutMs: number): Promise<CommandResult> {
	const proc = Bun.spawn(argv, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		proc.kill();
	}, timeoutMs);
	try {
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited
		]);
		return { output: `${stdout}${stderr}`, exitCode, timedOut };
	} finally {
		clearTimeout(timer);
	}
}

/** One TCP connect, timed from dial to open, closed immediately after. */
export async function tcpConnectMs(
	host: string,
	port: number,
	timeoutMs: number = CONNECT_TIMEOUT_MS
): Promise<number> {
	const started = performance.now();
	const pending = Bun.connect({ hostname: host, port, socket: { data() {} } });
	let socket: Socket;
	try {
		socket = await withTimeout(pending, timeoutMs, 'Connection');
	} catch (error) {
		// A handshake that lands after the timeout would otherwise leave the
		// socket open for as long as the process lives.
		void pending.then((late) => late.end()).catch(() => {});
		throw error;
	}
	const ms = performance.now() - started;
	socket.end();
	return Math.round(ms);
}
