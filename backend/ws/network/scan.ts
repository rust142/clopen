/**
 * Port scan — which of these ports on this host accept a connection.
 *
 * A connect scan, not a stealth scan: it completes the handshake, so a closed
 * port says "refused" rather than leaving the reason to guesswork. Workers are
 * bounded (a fixed slice, each pulling from one cursor) so 200 ports mean a few
 * waves of sockets, not 200 at once — and every connect is capped by the shared
 * probe timeout.
 */

import type { PortScanEntry, PortScanReport } from '$shared/types/network';
import { portService } from '$shared/utils/port-services';
import { describeError, tcpConnectMs } from './probe';

/** Sockets open at once. Wide enough to be quick, narrow enough to stay polite. */
const CONCURRENCY = 32;

export async function checkPorts(host: string, ports: number[]): Promise<PortScanReport> {
	const started = performance.now();
	const entries: PortScanEntry[] = new Array(ports.length);
	let cursor = 0;

	async function worker(): Promise<void> {
		while (cursor < ports.length) {
			const index = cursor++;
			const port = ports[index];
			const service = portService(port);
			try {
				entries[index] = {
					port,
					service,
					open: true,
					ms: await tcpConnectMs(host, port),
					reason: null
				};
			} catch (error) {
				entries[index] = { port, service, open: false, ms: null, reason: describeError(error) };
			}
		}
	}

	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, ports.length) }, () => worker())
	);

	return {
		host,
		scanned: ports.length,
		openPorts: entries.filter((entry) => entry.open).map((entry) => entry.port),
		entries,
		ms: Math.round(performance.now() - started),
		error: null
	};
}
