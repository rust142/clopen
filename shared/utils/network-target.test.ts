import { describe, expect, test } from 'bun:test';
import { parseNetworkTarget } from './network-target';

describe('parseNetworkTarget', () => {
	test('a bare host implies no port and is eligible for web auto-detect', () => {
		expect(parseNetworkTarget('example.com')).toEqual({
			ok: true,
			host: 'example.com',
			port: null,
			auto: true
		});
	});

	test('an explicit port wins and is never auto-detected', () => {
		expect(parseNetworkTarget('localhost:5432')).toEqual({
			ok: true,
			host: 'localhost',
			port: 5432,
			auto: false
		});
	});

	test('a scheme supplies the port it implies', () => {
		expect(parseNetworkTarget('https://api.example.com/v1/health')).toEqual({
			ok: true,
			host: 'api.example.com',
			port: 443,
			auto: false
		});
		expect(parseNetworkTarget('http://localhost:3000')).toEqual({
			ok: true,
			host: 'localhost',
			port: 3000,
			auto: false
		});
		expect(parseNetworkTarget('http://example.com')).toEqual({
			ok: true,
			host: 'example.com',
			port: 80,
			auto: false
		});
	});

	test('credentials and query strings are not the host', () => {
		expect(parseNetworkTarget('https://user:pw@example.com:8443/x?y=1')).toEqual({
			ok: true,
			host: 'example.com',
			port: 8443,
			auto: false
		});
	});

	test('IPv6 works with and without brackets', () => {
		expect(parseNetworkTarget('[::1]:8080')).toEqual({
			ok: true,
			host: '::1',
			port: 8080,
			auto: false
		});
		expect(parseNetworkTarget('::1')).toEqual({
			ok: true,
			host: '::1',
			port: null,
			auto: true
		});
	});

	test('rejects what cannot be dialled', () => {
		expect(parseNetworkTarget('   ').ok).toBe(false);
		expect(parseNetworkTarget('ftp://example.com').ok).toBe(false);
		expect(parseNetworkTarget('example.com:0').ok).toBe(false);
		expect(parseNetworkTarget('example.com:70000').ok).toBe(false);
		expect(parseNetworkTarget('example.com:https').ok).toBe(false);
		expect(parseNetworkTarget('exa mple.com').ok).toBe(false);
		expect(parseNetworkTarget('[::1').ok).toBe(false);
	});
});
