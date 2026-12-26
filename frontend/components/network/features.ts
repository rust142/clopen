/**
 * The features inside the Network modal, grouped for the rail.
 *
 * Adding a tool to a group means adding one entry here plus its panel; the
 * modal itself does not grow a branch per tool.
 */

import type { IconName } from '$shared/types/ui/icons';
import type { NetworkFeatureId } from '$frontend/stores/features/network.svelte';

export interface NetworkFeature {
	id: NetworkFeatureId;
	label: string;
	description: string;
	icon: IconName;
	/** Extra words the rail search should match, beyond the label and description. */
	keywords?: string[];
}

export interface NetworkFeatureGroup {
	name: string;
	features: NetworkFeature[];
}

export const NETWORK_GROUPS: NetworkFeatureGroup[] = [
	{
		name: 'Reachability',
		features: [
			{
				id: 'diagnostics',
				label: 'Diagnostics',
				description: 'DNS, port reachability and TLS certificate',
				icon: 'lucide:radar',
				keywords: ['tls', 'ssl', 'certificate', 'cert', 'timeout', 'reachability']
			},
			{
				id: 'http',
				label: 'HTTP check',
				description: 'Status, redirects, headers and size',
				icon: 'lucide:send-horizontal',
				keywords: ['curl', 'request', 'status', 'redirect', 'headers']
			},
			{
				id: 'ports',
				label: 'Port scan',
				description: 'Which ports on a host accept a connect',
				icon: 'lucide:scan-line',
				keywords: ['nmap', 'scan', 'tcp', 'connect']
			},
			{
				id: 'ping',
				label: 'Ping monitor',
				description: 'Continuous reachability and latency history',
				icon: 'lucide:activity',
				keywords: ['latency', 'icmp', 'echo', 'uptime']
			},
			{
				id: 'speed',
				label: 'Speed test',
				description: 'Download, upload, latency and jitter of this link',
				icon: 'lucide:gauge',
				keywords: ['bandwidth', 'mbps', 'throughput', 'jitter', 'cloudflare', 'ookla']
			}
		]
	},
	{
		name: 'Lookups',
		features: [
			{
				id: 'dns',
				label: 'DNS records',
				description: 'A, AAAA, CNAME, MX, NS, SRV and TXT answers',
				icon: 'lucide:globe',
				keywords: ['dig', 'lookup', 'resolve', 'mx', 'txt', 'ns', 'cname', 'aaaa', 'srv']
			},
			{
				id: 'whois',
				label: 'WHOIS / ASN',
				description: 'Registration data for domains, IPs and AS numbers',
				icon: 'lucide:id-card',
				keywords: ['rdap', 'asn', 'domain', 'registrar', 'ip']
			}
		]
	},
	{
		name: 'LAN',
		features: [
			{
				id: 'ip',
				label: 'IP in use',
				description: 'Whether a LAN address is already taken',
				icon: 'lucide:ethernet-port',
				keywords: ['lan', 'subnet', 'cidr', 'free', 'taken', 'range']
			},
			{
				id: 'arp',
				label: 'ARP table',
				description: 'Neighbours this machine resolved to a MAC',
				icon: 'lucide:table-2',
				keywords: ['neighbour', 'neighbor', 'mac', 'table']
			},
			{
				id: 'interfaces',
				label: 'Interfaces & IP',
				description: 'Local interfaces, gateway and public IP',
				icon: 'lucide:router',
				keywords: ['adapter', 'nic', 'gateway', 'public ip', 'mac', 'router']
			}
		]
	}
];
