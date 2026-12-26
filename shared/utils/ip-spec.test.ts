import { describe, expect, test } from 'bun:test';
import { parseIpSpec } from './ip-spec';

describe('parseIpSpec', () => {
	test('a single address is one probe', () => {
		expect(parseIpSpec('192.168.1.50')).toEqual({ ok: true, ips: ['192.168.1.50'] });
	});

	test('a /30 expands to its two hosts, skipping the reserved pair', () => {
		expect(parseIpSpec('192.168.1.0/30')).toEqual({
			ok: true,
			ips: ['192.168.1.1', '192.168.1.2']
		});
	});

	test('a /31 and a /32 have no reserved pair', () => {
		expect(parseIpSpec('10.0.0.0/31')).toEqual({ ok: true, ips: ['10.0.0.0', '10.0.0.1'] });
		expect(parseIpSpec('10.0.0.7/32')).toEqual({ ok: true, ips: ['10.0.0.7'] });
	});

	test('a range is inclusive and deduplicated against the rest', () => {
		expect(parseIpSpec('192.168.1.10-192.168.1.12, 192.168.1.11')).toEqual({
			ok: true,
			ips: ['192.168.1.10', '192.168.1.11', '192.168.1.12']
		});
	});

	test('a /24 fits, and a /23 does not', () => {
		const roomy = parseIpSpec('192.168.4.0/24');
		expect(roomy.ok && roomy.ips.length).toBe(254);
		expect(parseIpSpec('192.168.4.0/23').ok).toBe(false);
	});

	test('the cap is enforced before a huge block is expanded', () => {
		expect(parseIpSpec('10.0.0.0/8').ok).toBe(false);
		expect(parseIpSpec(`10.0.0.0/24 10.0.1.0/24`).ok).toBe(false);
		// 192.168.0.1 through 192.168.1.0 is exactly the cap.
		expect(parseIpSpec(`192.168.0.1-192.168.1.0`).ok).toBe(true);
		expect(parseIpSpec(`192.168.0.1-192.168.1.1`).ok).toBe(false);
	});

	test('rejects what cannot be probed', () => {
		expect(parseIpSpec('   ').ok).toBe(false);
		expect(parseIpSpec('localhost').ok).toBe(false);
		expect(parseIpSpec('192.168.1').ok).toBe(false);
		expect(parseIpSpec('192.168.1.256').ok).toBe(false);
		expect(parseIpSpec('192.168.1.0/33').ok).toBe(false);
		expect(parseIpSpec('192.168.1.20-192.168.1.10').ok).toBe(false);
		expect(parseIpSpec('fe80::1').ok).toBe(false);
	});
});
