import { describe, expect, test } from 'bun:test';
import {
	edgeLabel,
	ispFromPtr,
	jitterMs,
	liveRate,
	median,
	megabitRate,
	parseMeta,
	parseTrace,
	measureDownload,
	peakMegabits,
	uploadBytesForRate
} from './speed';

describe('median', () => {
	test('takes the middle sample, or the mean of the two middle ones', () => {
		expect(median([30, 10, 20])).toBe(20);
		expect(median([10, 20, 30, 40])).toBe(25);
	});

	test('has no answer without samples', () => {
		expect(median([])).toBeNull();
	});
});

describe('jitterMs', () => {
	test('averages the gap between consecutive samples', () => {
		expect(jitterMs([10, 20, 15])).toBe(7.5);
	});

	test('needs two samples to see a gap', () => {
		expect(jitterMs([10])).toBeNull();
		expect(jitterMs([])).toBeNull();
	});
});

describe('megabitRate', () => {
	test('converts bytes over milliseconds to megabits per second', () => {
		// 5 MB in 1s is 40 Mbps.
		expect(megabitRate(5_000_000, 1000)).toBe(40);
		expect(megabitRate(1_250_000, 500)).toBe(20);
	});

	test('refuses a zero-length or zero-duration phase', () => {
		expect(megabitRate(0, 1000)).toBeNull();
		expect(megabitRate(1000, 0)).toBeNull();
	});
});

describe('peakMegabits', () => {
	test('takes the fastest stretch instead of charging a stall to the link', () => {
		// 8 MB in 1s, then the next request answers 6s late: 55 Mbps, not 9.
		const points = [
			{ ms: 0, bytes: 0 },
			{ ms: 1000, bytes: 8_000_000 },
			{ ms: 7000, bytes: 16_000_000 }
		];
		expect(peakMegabits(points)).toBe(64);
		expect(peakMegabits(points, 3000)).toBe(10.7);
	});

	test('has no answer before the stream covered the window', () => {
		expect(peakMegabits([])).toBeNull();
		expect(peakMegabits([{ ms: 0, bytes: 0 }, { ms: 400, bytes: 4_000_000 }])).toBeNull();
	});

	test('reads a slow link as slow', () => {
		const points = [
			{ ms: 0, bytes: 0 },
			{ ms: 1000, bytes: 125_000 },
			{ ms: 2000, bytes: 250_000 }
		];
		expect(peakMegabits(points)).toBe(1);
	});
});

describe('liveRate', () => {
	test('follows the recent window once it is long enough to trust', () => {
		const points = [
			{ ms: 1000, bytes: 8_000_000 },
			{ ms: 2000, bytes: 16_000_000 }
		];
		expect(liveRate(points, 16_000_000, 2000)).toBe(64);
	});

	test('falls back to the whole phase while the window is still short', () => {
		expect(liveRate([{ ms: 0, bytes: 0 }], 2_000_000, 500)).toBe(32);
	});
});

describe('uploadBytesForRate', () => {
	test('targets an eight-second sample within the payload bounds', () => {
		expect(uploadBytesForRate(80)).toBe(80_000_000);
		expect(uploadBytesForRate(1)).toBe(5_000_000);
		expect(uploadBytesForRate(1000)).toBe(100_000_000);
	});

	test('falls back to the calibration payload for invalid rates', () => {
		expect(uploadBytesForRate(0)).toBe(5_000_000);
		expect(uploadBytesForRate(Number.NaN)).toBe(5_000_000);
	});
});

describe('measureDownload', () => {
	test('uses four Cloudflare hosts and keeps results when a stream fails after data', async () => {
		const realFetch = globalThis.fetch;
		const calls = new Map<string, number>();
		const hosts = new Set<string>();
		globalThis.fetch = Object.assign(
			async (input: RequestInfo | URL): Promise<Response> => {
				const url = new URL(input.toString());
				hosts.add(url.hostname);
				const count = (calls.get(url.hostname) ?? 0) + 1;
				calls.set(url.hostname, count);
				if (count > 1) throw new Error('end mocked stream');
				return new Response(new Uint8Array(1024));
			},
			{ preconnect: realFetch.preconnect.bind(realFetch) }
		);

		try {
			const report = await measureDownload();
			expect([...hosts].sort()).toEqual([
				't0.speed.cloudflare.com',
				't1.speed.cloudflare.com',
				't2.speed.cloudflare.com',
				't3.speed.cloudflare.com'
			]);
			expect(report.bytes).toBe(4096);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

describe('edgeLabel', () => {
	test('names known colos and falls back to the bare code', () => {
		expect(edgeLabel('CGK')).toBe('Jakarta (CGK)');
		expect(edgeLabel('sin')).toBe('Singapore (SIN)');
		expect(edgeLabel('ZZZ')).toBe('ZZZ');
		expect(edgeLabel(null)).toBeNull();
	});
});

describe('parseTrace', () => {
	test('picks the public address, edge and country out of the trace lines', () => {
		const trace = [
			'fl=218f152',
			'h=www.cloudflare.com',
			'ip=157.119.221.202',
			'ts=1798254111.000',
			'colo=CGK',
			'loc=ID'
		].join('\n');
		expect(parseTrace(trace)).toEqual({
			publicIp: '157.119.221.202',
			server: 'CGK',
			location: 'ID'
		});
	});

	test('returns nulls for fields the trace omitted', () => {
		expect(parseTrace('ip=1.1.1.1')).toEqual({
			publicIp: '1.1.1.1',
			server: null,
			location: null
		});
		expect(parseTrace('')).toEqual({ publicIp: null, server: null, location: null });
	});
});

describe('parseMeta', () => {
	test('reads public IP, edge, location, city and network organization', () => {
		expect(
			parseMeta({
				clientIp: '203.0.113.10',
				colo: 'CGK',
				country: 'ID',
				city: 'Jakarta',
				asOrganization: 'Example Network'
			})
		).toEqual({
			publicIp: '203.0.113.10',
			server: 'CGK',
			location: 'ID',
			city: 'Jakarta',
			isp: 'Example Network'
		});
	});

	test('returns nulls for malformed metadata', () => {
		expect(parseMeta(null)).toEqual({
			publicIp: null,
			server: null,
			location: null,
			city: null,
			isp: null
		});
	});
});

describe('ispFromPtr', () => {
	test('derives a provider domain from IP-shaped reverse hostnames', () => {
		expect(ispFromPtr(['ip221-202.des.net.id.'])).toBe('des.net.id');
	});

	test('works with different provider domains and rejects short names', () => {
		expect(ispFromPtr(['cpe-12.provider.example'])).toBe('provider.example');
		expect(ispFromPtr(['some-isp.example'])).toBe('some-isp.example');
		expect(ispFromPtr(['localhost'])).toBeNull();
	});
});
