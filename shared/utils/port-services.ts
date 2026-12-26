/**
 * Well-known TCP port names and the presets a port scan starts from.
 *
 * Names are the conventional ones (IANA / nmap's `services`), so a port line
 * reads `:22 ssh` rather than asking the user to remember what 5432 is. A
 * port with no conventional name stays unnamed instead of guessing.
 */

const PORT_SERVICES: Record<number, string> = {
	20: 'ftp-data',
	21: 'ftp',
	22: 'ssh',
	23: 'telnet',
	25: 'smtp',
	53: 'dns',
	67: 'dhcp',
	68: 'dhcp',
	69: 'tftp',
	80: 'http',
	110: 'pop3',
	123: 'ntp',
	135: 'msrpc',
	139: 'netbios',
	143: 'imap',
	161: 'snmp',
	389: 'ldap',
	443: 'https',
	445: 'smb',
	465: 'smtps',
	514: 'syslog',
	587: 'submission',
	631: 'ipp',
	636: 'ldaps',
	873: 'rsync',
	993: 'imaps',
	995: 'pop3s',
	1080: 'socks',
	1433: 'mssql',
	1521: 'oracle',
	1883: 'mqtt',
	1900: 'upnp',
	2049: 'nfs',
	2375: 'docker',
	2376: 'docker-tls',
	3306: 'mysql',
	3389: 'rdp',
	5353: 'mdns',
	5432: 'postgres',
	5672: 'amqp',
	5900: 'vnc',
	5984: 'couchdb',
	6379: 'redis',
	6443: 'kubernetes',
	8080: 'http-alt',
	8443: 'https-alt',
	9090: 'prometheus',
	9200: 'elasticsearch',
	9300: 'elasticsearch',
	11211: 'memcached',
	27017: 'mongodb'
};

export function portService(port: number): string | null {
	return PORT_SERVICES[port] ?? null;
}

export interface PortPreset {
	id: string;
	label: string;
	/** Ready to drop into the port input and feed to `parsePortSpec`. */
	ports: string;
	hint: string;
}

export const PORT_PRESETS: PortPreset[] = [
	{
		id: 'common',
		label: 'Common',
		ports: '21,22,23,25,53,80,110,143,443,445,3306,3389,5432,6379,8080',
		hint: 'Everyday services a host is likely to expose'
	},
	{
		id: 'web',
		label: 'Web',
		ports: '80,443,3000,3001,4000,5000,8000,8080,8081,8443,8888,9000,9090',
		hint: 'HTTP/HTTPS including common dev and proxy ports'
	},
	{
		id: 'remote',
		label: 'Remote',
		ports: '22,23,3389,5900,5901',
		hint: 'Shell and desktop access: SSH, Telnet, RDP, VNC'
	},
	{
		id: 'database',
		label: 'Databases',
		ports: '1433,1521,3306,5432,6379,9200,11211,27017',
		hint: 'SQL, Redis, Elasticsearch, Memcached and MongoDB'
	}
];
