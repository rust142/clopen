import { describe, expect, test } from 'bun:test';
import { parseNeighbourTable, parseRoutedNetworks, scanCidrFor } from './ip';

describe('parseNeighbourTable', () => {
	test('reads the BSD layout and pads short octets', () => {
		const table = parseNeighbourTable(
			[
				'? (192.168.1.1) at 0:11:22:33:44:55 on en0 ifscope [ethernet]',
				'? (192.168.1.7) at (incomplete) on en0 ifscope [ethernet]'
			].join('\n')
		);
		expect(table.get('192.168.1.1')).toBe('00:11:22:33:44:55');
		expect(table.has('192.168.1.7')).toBe(false);
	});

	test('reads the Linux layout, ignoring failed entries', () => {
		const table = parseNeighbourTable(
			[
				'192.168.1.20 dev eth0 lladdr a4:2b:b0:11:22:33 REACHABLE',
				'192.168.1.21 dev eth0 FAILED'
			].join('\n')
		);
		expect(table.get('192.168.1.20')).toBe('a4:2b:b0:11:22:33');
		expect(table.has('192.168.1.21')).toBe(false);
	});

	test('reads the Windows layout with dashes', () => {
		const table = parseNeighbourTable(
			['Interface: 192.168.1.5 --- 0x4', '  192.168.1.1           00-11-22-33-44-66     dynamic'].join(
				'\n'
			)
		);
		expect(table.get('192.168.1.1')).toBe('00:11:22:33:44:66');
		expect(table.has('192.168.1.5')).toBe(false);
	});

	test('drops the broadcast and null artefacts', () => {
		const table = parseNeighbourTable(
			[
				'? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]',
				'? (0.0.0.0) at 0:0:0:0:0:0 on en0 ifscope [ethernet]'
			].join('\n')
		);
		expect(table.size).toBe(0);
	});
});

describe('scanCidrFor', () => {
	test('keeps a /24 as its network block', () => {
		expect(scanCidrFor('192.168.1.42', 0xc0a80100, 24)).toBe('192.168.1.0/24');
	});

	test('narrows a /16 to the /24 around this address', () => {
		expect(scanCidrFor('10.12.34.56', 0x0a0c0000, 16)).toBe('10.12.34.0/24');
	});

	test('keeps a /32 as a single address', () => {
		expect(scanCidrFor('10.0.0.7', 0x0a000007, 32)).toBe('10.0.0.7/32');
	});
});

describe('parseRoutedNetworks', () => {
	test('keeps small private Linux routes and ignores broad or public routes', () => {
		const routes = parseRoutedNetworks(
			[
				'default via 192.168.1.1 dev en0',
				'10.42.7.0/24 via 192.168.1.1 dev en0 proto static',
				'10.42.0.0/16 via 192.168.1.1 dev en0',
				'8.8.8.0/24 via 192.168.1.1 dev en0'
			].join('\n'),
			'linux'
		);

		expect(routes).toEqual([
			{
				cidr: '10.42.7.0/24',
				prefix: 24,
				nextHop: '192.168.1.1',
				interfaceName: 'en0',
				sourceAddress: null
			}
		]);
	});

	test('reads abbreviated BSD route destinations', () => {
		expect(
			parseRoutedNetworks('10.42.7/24 192.168.1.1 UGSc en0', 'darwin')
		).toMatchObject([
			{ cidr: '10.42.7.0/24', nextHop: '192.168.1.1', interfaceName: 'en0' }
		]);
	});

	test('reads Windows destination and netmask columns', () => {
		expect(
			parseRoutedNetworks(
				'10.42.7.0 255.255.255.0 192.168.1.1 192.168.1.42 25',
				'win32'
			)
		).toMatchObject([
			{ cidr: '10.42.7.0/24', nextHop: '192.168.1.1', sourceAddress: '192.168.1.42' }
		]);
	});
});
