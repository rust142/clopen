/**
 * Read a set of LAN addresses the way one is actually asked for:
 * `192.168.1.50`, `192.168.1.0/24`, `192.168.1.10-192.168.1.60`, or a mix.
 *
 * The cap is deliberate for the same reason as the port cap: every address
 * becomes a probe, so a `/16` must fail here rather than turn one keystroke
 * into minutes of sweeping somebody's network.
 *
 * Only IPv4. An address space that has to be scanned to be understood is a
 * v4 problem; v6 hosts answer to their own tools.
 */

export type IpSpecParse = { ok: true; ips: string[] } | { ok: false; error: string };

/** Addresses per run: a /24 minus its network and broadcast ends at 254. */
export const MAX_SCAN_IPS = 256;

export function parseIpSpec(raw: string): IpSpecParse {
	const input = raw.trim();
	if (!input) return { ok: false, error: 'Enter an address, a range or a CIDR block' };

	const ips = new Set<number>();
	for (const token of input.split(/[\s,]+/).filter(Boolean)) {
		const cidr = /^([^/]+)\/(\d{1,2})$/.exec(token);
		if (cidr) {
			const base = ipv4ToInt(cidr[1]);
			if (base === null) return { ok: false, error: `"${cidr[1]}" is not an IPv4 address` };
			const prefix = Number(cidr[2]);
			if (prefix > 32) return { ok: false, error: 'A prefix must be between 0 and 32' };
			// Checked before expanding: `10.0.0.0/8` must fail without building it.
			if (size(prefix) + ips.size > MAX_SCAN_IPS) return tooMany();
			const network = base & mask(prefix);
			// The network and broadcast addresses are not hosts. A /31 and a /32
			// have no reserved pair, so both ends answer there.
			const first = prefix <= 30 ? network + 1 : network;
			const last = prefix <= 30 ? network + size(prefix) - 2 : network + size(prefix) - 1;
			for (let value = first; value <= last; value++) ips.add(value);
			continue;
		}

		const range = /^([0-9.]+)-([0-9.]+)$/.exec(token);
		if (range) {
			const from = ipv4ToInt(range[1]);
			const to = ipv4ToInt(range[2]);
			if (from === null) return { ok: false, error: `"${range[1]}" is not an IPv4 address` };
			if (to === null) return { ok: false, error: `"${range[2]}" is not an IPv4 address` };
			if (from > to) {
				return { ok: false, error: `"${token}" counts down — write ${range[2]}-${range[1]}` };
			}
			if (to - from + 1 + ips.size > MAX_SCAN_IPS) return tooMany();
			for (let value = from; value <= to; value++) ips.add(value);
			continue;
		}

		const single = ipv4ToInt(token);
		if (single === null) return { ok: false, error: `"${token}" is not an IPv4 address` };
		ips.add(single);
		if (ips.size > MAX_SCAN_IPS) return tooMany();
	}

	if (ips.size === 0) return { ok: false, error: 'Enter an address, a range or a CIDR block' };
	return { ok: true, ips: [...ips].sort((a, b) => a - b).map(intToIpv4) };
}

/** Null for anything that is not four dotted octets, including IPv6. */
export function ipv4ToInt(raw: string): number | null {
	const parts = raw.trim().split('.');
	if (parts.length !== 4) return null;
	let value = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (octet > 255) return null;
		value = value * 256 + octet;
	}
	return value;
}

export function intToIpv4(value: number): string {
	return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
}

function size(prefix: number): number {
	return 2 ** (32 - prefix);
}

function mask(prefix: number): number {
	// `<< 32` is a shift by zero in JS, so the /0 case is spelled out.
	return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function tooMany(): IpSpecParse {
	return { ok: false, error: `Check at most ${MAX_SCAN_IPS} addresses at a time` };
}
