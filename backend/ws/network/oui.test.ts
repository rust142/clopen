import { describe, expect, test } from 'bun:test';
import { isLocallyAdministered, lookupVendor } from './oui';

describe('lookupVendor', () => {
	test('resolves a known OUI prefix', () => {
		expect(lookupVendor('3c:22:fb:00:00:01')).toBe('Apple');
		expect(lookupVendor('b8:27:eb:12:34:56')).toBe('Raspberry Pi');
	});

	test('leaves unknown prefixes unnamed', () => {
		expect(lookupVendor('02:11:22:33:44:55')).toBeNull();
		expect(lookupVendor('0c:11:22:33:44:55')).toBeNull();
	});

	test('treats locally-administered MACs as random, not a vendor', () => {
		expect(isLocallyAdministered('02:11:22:33:44:55')).toBe(true);
		expect(isLocallyAdministered('3c:22:fb:00:00:01')).toBe(false);
		expect(lookupVendor('02:11:22:33:44:55')).toBeNull();
	});
});
