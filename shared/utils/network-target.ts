/**
 * Read a target the way a developer types one.
 *
 * `example.com`, `example.com:5432`, `https://example.com/health`,
 * `http://localhost:3000`, `[::1]:8080` — all of these are the same question
 * asked five ways, and the port is the part worth getting right: 443 is only
 * implied by `https`, and guessing it for a bare host would probe a port the
 * user never named. A bare host is therefore marked `auto`: diagnostics may
 * try the web ports, and must say so in the report instead of pretending the
 * host was checked on 443 alone.
 *
 * The backend validates with this and echoes the normalised host/port back, so
 * what ran is what the report shows.
 */

import type { NetworkTarget } from '../types/network/diagnostics';

export type NetworkTargetParse =
	| ({ ok: true } & NetworkTarget)
	| { ok: false; error: string };

/** Longest legal DNS name, which is also a sane cap on what we will look up. */
const MAX_HOST_LENGTH = 253;

const DEFAULT_PORTS: Record<string, number> = { http: 80, https: 443 };

export function parseNetworkTarget(raw: string): NetworkTargetParse {
	const input = raw.trim();
	if (!input) return { ok: false, error: 'Enter a host or URL' };
	// Bounded before any parsing: this string ends up in a DNS query and a socket.
	if (input.length > 2048) return { ok: false, error: 'That target is too long' };

	let rest = input;
	let port: number | null = null;
	let schemeNamed = false;

	const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(input);
	if (scheme) {
		schemeNamed = true;
		const name = scheme[1].toLowerCase();
		const implied = DEFAULT_PORTS[name];
		if (implied === undefined) {
			return { ok: false, error: `Only http and https are supported, not ${name}` };
		}
		port = implied;
		rest = input.slice(scheme[0].length);
		// Credentials are part of a URL, never part of the host to probe.
		const at = rest.lastIndexOf('@');
		if (at !== -1) rest = rest.slice(at + 1);
	}

	// Path, query and fragment describe a page; this diagnoses the endpoint.
	const authorityEnd = rest.search(/[/?#]/);
	if (authorityEnd !== -1) rest = rest.slice(0, authorityEnd);

	let host: string;
	if (rest.startsWith('[')) {
		const close = rest.indexOf(']');
		if (close === -1) return { ok: false, error: 'Missing ] after an IPv6 address' };
		host = rest.slice(1, close);
		const after = rest.slice(close + 1);
		if (after.startsWith(':')) {
			const parsed = parsePort(after.slice(1));
			if (!parsed.ok) return parsed;
			port = parsed.port;
		} else if (after) {
			return { ok: false, error: `Unexpected "${after}" after an IPv6 address` };
		}
	} else {
		const colons = rest.split(':').length - 1;
		if (colons === 1) {
			const [head, tail] = rest.split(':');
			const parsed = parsePort(tail);
			if (!parsed.ok) return parsed;
			host = head;
			port = parsed.port;
		} else {
			// Bare IPv6 (more than one colon) carries no port.
			host = rest;
		}
	}

	host = host.trim();
	if (!host) return { ok: false, error: 'Enter a host or URL' };
	if (host.length > MAX_HOST_LENGTH) return { ok: false, error: 'That host name is too long' };
	// A host is a name or an address, never whitespace and never another URL.
	if (/[\s\u0000-\u001f]/.test(host)) return { ok: false, error: 'That host contains spaces' };

	// Only a bare host is eligible for web auto-detect: a named port or scheme
	// is an instruction and must be followed exactly.
	const auto = !schemeNamed && port === null;
	return { ok: true, host, port, auto };
}

function parsePort(value: string): { ok: true; port: number } | { ok: false; error: string } {
	if (!/^\d+$/.test(value)) return { ok: false, error: `"${value}" is not a port number` };
	const port = Number(value);
	if (port < 1 || port > 65535) return { ok: false, error: 'A port must be between 1 and 65535' };
	return { ok: true, port };
}
