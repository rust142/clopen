import { describe, expect, test } from 'bun:test';
import { parsePortSpec } from './port-spec';
import { PORT_PRESETS, portService } from './port-services';

describe('portService', () => {
	test('names well-known ports and leaves unknown ones unnamed', () => {
		expect(portService(22)).toBe('ssh');
		expect(portService(5432)).toBe('postgres');
		expect(portService(50000)).toBeNull();
	});
});

describe('PORT_PRESETS', () => {
	test('every preset is a valid port spec within the scan cap', () => {
		for (const preset of PORT_PRESETS) {
			const parsed = parsePortSpec(preset.ports);
			expect(parsed.ok).toBe(true);
			if (parsed.ok) expect(parsed.ports.length).toBeLessThanOrEqual(200);
		}
	});
});
