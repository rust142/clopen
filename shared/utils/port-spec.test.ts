import { describe, expect, test } from 'bun:test';
import { MAX_SCAN_PORTS, parsePortSpec } from './port-spec';

describe('parsePortSpec', () => {
	test('a comma list is deduplicated and sorted', () => {
		expect(parsePortSpec('443,80,443')).toEqual({ ok: true, ports: [80, 443] });
	});

	test('whitespace works as a separator too', () => {
		expect(parsePortSpec('3000 5173')).toEqual({ ok: true, ports: [3000, 5173] });
	});

	test('ranges expand in order', () => {
		expect(parsePortSpec('8080-8082')).toEqual({ ok: true, ports: [8080, 8081, 8082] });
		expect(parsePortSpec('9000,8081-8082')).toEqual({ ok: true, ports: [8081, 8082, 9000] });
	});

	test('the cap is enforced before a huge range is expanded', () => {
		const result = parsePortSpec('1-65535');
		expect(result.ok).toBe(false);
		expect(parsePortSpec(`1-${MAX_SCAN_PORTS + 1}`).ok).toBe(false);
		expect(parsePortSpec(`1-${MAX_SCAN_PORTS}`).ok).toBe(true);
	});

	test('rejects what cannot be scanned', () => {
		expect(parsePortSpec('   ').ok).toBe(false);
		expect(parsePortSpec('http').ok).toBe(false);
		expect(parsePortSpec('0').ok).toBe(false);
		expect(parsePortSpec('70000').ok).toBe(false);
		expect(parsePortSpec('8100-8000').ok).toBe(false);
		expect(parsePortSpec('80-').ok).toBe(false);
	});
});
