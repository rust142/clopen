import { describe, expect, test } from 'bun:test';
import { parseDefaultGateway } from './interfaces';
import { parsePingRtt } from './ping';
import { parseWhoisQuery, summarizeRdap } from './whois';

describe('parsePingRtt', () => {
	test('reads the BSD/Linux reply time', () => {
		expect(parsePingRtt('64 bytes from 1.1.1.1: icmp_seq=0 ttl=57 time=12.34 ms')).toBe(12.3);
	});

	test('reads the Windows reply time, including a sub-millisecond one', () => {
		expect(parsePingRtt('Reply from 1.1.1.1: bytes=32 time=9ms TTL=57')).toBe(9);
		expect(parsePingRtt('Reply from 1.1.1.1: bytes=32 time<1ms TTL=57')).toBe(1);
	});

	test('returns null when the output carries no timing', () => {
		expect(parsePingRtt('Request timed out.')).toBeNull();
	});
});

describe('parseWhoisQuery', () => {
	test('accepts a domain, a URL and a trailing dot', () => {
		expect(parseWhoisQuery('example.com')).toMatchObject({
			ok: true,
			kind: 'domain',
			path: 'domain',
			value: 'example.com'
		});
		expect(parseWhoisQuery('https://example.com/path')).toMatchObject({
			ok: true,
			query: 'example.com'
		});
		expect(parseWhoisQuery('Example.COM.')).toMatchObject({ ok: true, query: 'example.com' });
	});

	test('accepts an IP address', () => {
		expect(parseWhoisQuery('1.1.1.1')).toMatchObject({
			ok: true,
			kind: 'ip',
			path: 'ip',
			value: '1.1.1.1'
		});
	});

	test('normalises an AS number and rejects an out-of-range one', () => {
		expect(parseWhoisQuery('AS13335')).toMatchObject({
			ok: true,
			kind: 'asn',
			query: 'AS13335',
			path: 'autnum',
			value: '13335'
		});
		expect(parseWhoisQuery('13335')).toMatchObject({ ok: true, query: 'AS13335' });
		expect(parseWhoisQuery('AS4294967296')).toMatchObject({ ok: false });
	});

	test('rejects an empty or unusable query', () => {
		expect(parseWhoisQuery('   ')).toMatchObject({ ok: false });
		expect(parseWhoisQuery('not a host')).toMatchObject({ ok: false });
	});
});

describe('summarizeRdap', () => {
	test('flattens a domain record into fields, contacts and nameservers', () => {
		const report = summarizeRdap(
			{
				ldhName: 'EXAMPLE.COM',
				handle: '123',
				status: ['active', 'client transfer prohibited'],
				events: [{ eventAction: 'expiration', eventDate: '2025-01-02T00:00:00Z' }],
				nameservers: [{ ldhName: 'A.IANA-SERVERS.NET' }],
				entities: [
					{
						roles: ['registrar'],
						vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar']]],
						entities: [
							{
								roles: ['abuse'],
								vcardArray: [
									'vcard',
									[
										['fn', {}, 'text', 'Abuse Desk'],
										['email', {}, 'text', 'abuse@example.com']
									]
								]
							}
						]
					}
				],
				links: [{ rel: 'self', href: 'https://rdap.example.com/domain/example.com' }]
			},
			{ kind: 'domain', query: 'example.com' }
		);

		expect(report.title).toBe('EXAMPLE.COM');
		expect(report.fields).toContainEqual({ label: 'Domain', value: 'EXAMPLE.COM' });
		expect(report.fields).toContainEqual({ label: 'Expires', value: '2025-01-02' });
		expect(report.nameservers).toEqual(['a.iana-servers.net']);
		expect(report.entities).toEqual([
			{ role: 'registrar', name: 'Example Registrar' },
			{ role: 'abuse', name: 'Abuse Desk' }
		]);
		expect(report.emails).toEqual([{ address: 'abuse@example.com', role: 'abuse' }]);
		expect(report.statuses).toEqual(['active', 'client transfer prohibited']);
		expect(report.link).toBe('https://rdap.example.com/domain/example.com');
		expect(report.error).toBeNull();
	});

	test('summarises an IP network range', () => {
		const report = summarizeRdap(
			{
				name: 'CLOUDFLARENET',
				handle: 'NET-1.1.1.0-1',
				country: 'US',
				startAddress: '1.1.1.0',
				endAddress: '1.1.1.255',
				cidr0_cidrs: [{ v4prefix: '1.1.1.0', length: 24 }]
			},
			{ kind: 'ip', query: '1.1.1.1' }
		);

		expect(report.fields).toContainEqual({ label: 'Range', value: '1.1.1.0 – 1.1.1.255' });
		expect(report.fields).toContainEqual({ label: 'CIDR', value: '1.1.1.0/24' });
		expect(report.fields).toContainEqual({ label: 'Country', value: 'US' });
	});

	test('reports an unexpected payload instead of throwing', () => {
		expect(summarizeRdap(null, { kind: 'domain', query: 'example.com' })).toMatchObject({
			error: 'Registry returned an unexpected response'
		});
	});
});

describe('parseDefaultGateway', () => {
	test('reads the macOS route output', () => {
		expect(parseDefaultGateway('route to: default\n  gateway: 192.168.0.1\n')).toBe('192.168.0.1');
	});

	test('reads the Linux route output', () => {
		expect(parseDefaultGateway('default via 10.0.0.1 dev eth0 proto dhcp')).toBe('10.0.0.1');
	});

	test('reads the Windows route table', () => {
		expect(
			parseDefaultGateway(
				'          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.20     25'
			)
		).toBe('192.168.1.1');
	});

	test('returns null when no default route is printed', () => {
		expect(parseDefaultGateway('no routes here')).toBeNull();
	});
});
