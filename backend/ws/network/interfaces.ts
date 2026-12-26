/**
 * Interface & public IP — what this machine is attached to, seen both from the
 * inside (OS interfaces, default route) and the outside (public egress IP).
 *
 * The public lookup is best-effort: a machine with no internet still has useful
 * interfaces, so a failed lookup sets `publicError` without discarding the
 * local report.
 */

import { networkInterfaces } from 'node:os';
import type { InterfaceEntry, InterfacesReport } from '$shared/types/network';
import { intToIpv4, ipv4ToInt } from '$shared/utils/ip-spec';
import { isVirtualInterface } from './ip';
import { captureCommand, describeError } from './probe';

const COMMAND_TIMEOUT_MS = 1500;
const PUBLIC_IP_TIMEOUT_MS = 5000;

export async function checkInterfaces(): Promise<InterfacesReport> {
	const started = performance.now();
	const interfaces = readLocalInterfaces().sort(
		(a, b) =>
			Number(a.internal) - Number(b.internal) ||
			Number(isVirtualInterface(a.name)) - Number(isVirtualInterface(b.name)) ||
			a.name.localeCompare(b.name) ||
			a.address.localeCompare(b.address)
	);
	const [gateway, publicResult] = await Promise.all([readDefaultGateway(), readPublicIp()]);
	return {
		interfaces,
		defaultGateway: gateway,
		publicIp: publicResult.ip,
		publicError: publicResult.error,
		ms: Math.round(performance.now() - started),
		error: null
	};
}

function readLocalInterfaces(): InterfaceEntry[] {
	const entries: InterfaceEntry[] = [];
	for (const [name, addresses] of Object.entries(networkInterfaces())) {
		for (const address of addresses ?? []) {
			entries.push({
				name,
				family: String(address.family),
				address: address.address,
				netmask: address.netmask,
				cidr: cidrOf(address),
				mac: address.mac && address.mac !== '00:00:00:00:00:00' ? address.mac.toLowerCase() : null,
				internal: address.internal
			});
		}
	}
	return entries;
}

function cidrOf(address: {
	family: string | number;
	address: string;
	netmask: string;
	cidr?: string | null;
}): string | null {
	if (address.cidr) return address.cidr;
	if (String(address.family) !== 'IPv4') return null;
	const mask = ipv4ToInt(address.netmask);
	if (mask === null) return null;
	const prefix = ((mask >>> 0).toString(2).match(/1/g) ?? []).length;
	const ip = ipv4ToInt(address.address);
	if (ip === null) return null;
	return `${intToIpv4((ip & mask) >>> 0)}/${prefix}`;
}

async function readDefaultGateway(): Promise<string | null> {
	const argv =
		process.platform === 'win32'
			? ['route', 'print', '-4', '0.0.0.0']
			: process.platform === 'darwin'
				? ['route', '-n', 'get', 'default']
				: ['ip', 'route', 'show', 'default'];
	try {
		const result = await captureCommand(argv, COMMAND_TIMEOUT_MS);
		if (result.timedOut) return null;
		return parseDefaultGateway(result.output);
	} catch {
		return null;
	}
}

/** Pull the gateway out of `route -n get default`, `ip route`, or Windows `route print`. */
export function parseDefaultGateway(output: string): string | null {
	const bsd = /^\s*gateway:\s*(\S+)/m.exec(output);
	if (bsd) return bsd[1];
	const linux = /\bdefault\s+via\s+(\S+)/.exec(output);
	if (linux) return linux[1];
	const windows = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})\b/m.exec(output);
	return windows ? windows[1] : null;
}

async function readPublicIp(): Promise<{ ip: string | null; error: string | null }> {
	try {
		const response = await fetch('https://api64.ipify.org?format=json', {
			headers: { accept: 'application/json' },
			signal: AbortSignal.timeout(PUBLIC_IP_TIMEOUT_MS)
		});
		if (!response.ok) {
			return { ip: null, error: `Public IP service answered HTTP ${response.status}` };
		}
		const data = (await response.json()) as { ip?: unknown };
		if (typeof data.ip !== 'string' || !data.ip.trim()) {
			return { ip: null, error: 'Public IP service returned no address' };
		}
		return { ip: data.ip.trim(), error: null };
	} catch (error) {
		return { ip: null, error: describeError(error) };
	}
}
