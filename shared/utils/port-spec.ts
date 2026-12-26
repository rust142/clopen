/**
 * Read a list of ports the way a developer types one: `22,80,443`,
 * `8000-8100`, `3000 5173 8080`.
 *
 * The cap is deliberate. This feeds a connect scan, so every port becomes a
 * socket and a timeout; an unbounded range would turn one keystroke into a
 * minute of hammering someone else's host.
 */

export type PortSpecParse = { ok: true; ports: number[] } | { ok: false; error: string };

/** Ports per scan. Enough for a dev box, small enough to finish in seconds. */
export const MAX_SCAN_PORTS = 200;

export function parsePortSpec(raw: string): PortSpecParse {
	const input = raw.trim();
	if (!input) return { ok: false, error: 'Enter at least one port' };

	const ports = new Set<number>();
	for (const token of input.split(/[\s,]+/).filter(Boolean)) {
		const range = /^(\d+)-(\d+)$/.exec(token);
		if (range) {
			const from = Number(range[1]);
			const to = Number(range[2]);
			if (!isPort(from) || !isPort(to)) return { ok: false, error: 'A port must be between 1 and 65535' };
			if (from > to) return { ok: false, error: `"${token}" counts down — write ${to}-${from}` };
			// Checked before expanding: `1-65535` must fail without building it.
			if (ports.size + (to - from + 1) > MAX_SCAN_PORTS) return tooMany();
			for (let port = from; port <= to; port++) ports.add(port);
			continue;
		}

		if (!/^\d+$/.test(token)) return { ok: false, error: `"${token}" is not a port or a range` };
		const port = Number(token);
		if (!isPort(port)) return { ok: false, error: 'A port must be between 1 and 65535' };
		ports.add(port);
		if (ports.size > MAX_SCAN_PORTS) return tooMany();
	}

	if (ports.size === 0) return { ok: false, error: 'Enter at least one port' };
	return { ok: true, ports: [...ports].sort((a, b) => a - b) };
}

function isPort(value: number): boolean {
	return Number.isInteger(value) && value >= 1 && value <= 65535;
}

function tooMany(): PortSpecParse {
	return { ok: false, error: `Scan at most ${MAX_SCAN_PORTS} ports at a time` };
}
