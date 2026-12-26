/**
 * WHOIS / ASN over RDAP — registration data from the registry that owns the
 * address space, domain or autonomous system.
 *
 * RDAP is JSON over HTTPS, so there is no local `whois` binary to depend on and
 * no shell command to quote. `rdap.org` bootstraps to the right registry; the
 * response is flattened into fields, entities and events the panel can read.
 */

import { isIP } from 'node:net';
import type {
	WhoisEmail,
	WhoisEntity,
	WhoisField,
	WhoisKind,
	WhoisReport
} from '$shared/types/network';
import { describeError } from './probe';

const RDAP_TIMEOUT_MS = 8000;

interface WhoisQuery {
	kind: WhoisKind;
	/** Display form, e.g. `example.com`, `1.1.1.1`, `AS13335`. */
	query: string;
	/** URL path segment for rdap.org. */
	path: 'ip' | 'domain' | 'autnum';
	/** Value sent in the URL path. */
	value: string;
}

type WhoisParse = ({ ok: true } & WhoisQuery) | { ok: false; error: string };

const EVENT_LABELS: Record<string, string> = {
	registration: 'Registered',
	expiration: 'Expires',
	'last changed': 'Updated',
	'last update of rdap database': 'Database updated',
	transfer: 'Transferred',
	reregistration: 'Reregistered',
	unregistered: 'Unregistered'
};

export function parseWhoisQuery(raw: string): WhoisParse {
	const original = raw.trim();
	if (!original) return { ok: false, error: 'Enter a domain, IP address or AS number' };
	// Accept a pasted URL or `whois`-style target by reducing it to the host.
	const input = original
		.toLowerCase()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
		.split(/[/?#]/)[0]
		.replace(/\.$/, '');
	if (!input) return { ok: false, error: 'Enter a domain, IP address or AS number' };

	const ipFamily = isIP(input);
	if (ipFamily === 4 || ipFamily === 6) {
		return { ok: true, kind: 'ip', query: input, path: 'ip', value: input };
	}

	const asn = /^(?:as)?(\d{1,10})$/.exec(input);
	if (asn) {
		const number = Number(asn[1]);
		if (number < 1 || number > 4294967295) {
			return { ok: false, error: 'An AS number must be between 1 and 4294967295' };
		}
		return { ok: true, kind: 'asn', query: `AS${number}`, path: 'autnum', value: String(number) };
	}

	if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(input)) {
		return { ok: true, kind: 'domain', query: input, path: 'domain', value: input };
	}

	return { ok: false, error: 'Enter a domain, IP address or AS number' };
}

export async function checkWhois(raw: string): Promise<WhoisReport> {
	const started = performance.now();
	const parsed = parseWhoisQuery(raw);
	if (!parsed.ok) {
		return {
			query: raw.trim(),
			kind: 'domain',
			title: null,
			fields: [],
			entities: [],
			emails: [],
			nameservers: [],
			statuses: [],
			link: null,
			ms: Math.round(performance.now() - started),
			error: parsed.error
		};
	}

	const blank: WhoisReport = {
		query: parsed.query,
		kind: parsed.kind,
		title: null,
		fields: [],
		entities: [],
		emails: [],
		nameservers: [],
		statuses: [],
		link: null,
		ms: 0,
		error: null
	};

	try {
		const response = await fetch(
			`https://rdap.org/${parsed.path}/${encodeURIComponent(parsed.value)}`,
			{
				headers: { accept: 'application/rdap+json, application/json' },
				redirect: 'follow',
				signal: AbortSignal.timeout(RDAP_TIMEOUT_MS)
			}
		);
		if (!response.ok) {
			return {
				...blank,
				ms: Math.round(performance.now() - started),
				error: rdapHttpError(response.status)
			};
		}
		const data: unknown = await response.json();
		const report = summarizeRdap(data, parsed);
		return { ...report, ms: Math.round(performance.now() - started) };
	} catch (error) {
		return {
			...blank,
			ms: Math.round(performance.now() - started),
			error: describeError(error)
		};
	}
}

function rdapHttpError(status: number): string {
	if (status === 404) return 'No registry record found for that query';
	if (status === 429) return 'Registry is rate limiting lookups — try again shortly';
	if (status >= 500) return `Registry answered HTTP ${status}`;
	return `Lookup failed with HTTP ${status}`;
}

/** Flatten an RDAP object into the report shape; exported for direct tests. */
export function summarizeRdap(
	raw: unknown,
	parsed: Pick<WhoisQuery, 'kind' | 'query'>
): Omit<WhoisReport, 'ms'> {
	const data = asRecord(raw);
	if (!data) {
		return {
			query: parsed.query,
			kind: parsed.kind,
			title: null,
			fields: [],
			entities: [],
			emails: [],
			nameservers: [],
			statuses: [],
			link: null,
			error: 'Registry returned an unexpected response'
		};
	}

	const fields: WhoisField[] = [];
	const push = (label: string, value: unknown) => {
		if (typeof value !== 'string' && typeof value !== 'number') return;
		const text = String(value).trim();
		if (!text) return;
		fields.push({ label, value: text });
	};

	const statuses = stringList(data.status);
	const entities: WhoisEntity[] = [];
	const emails: WhoisEmail[] = [];
	collectEntities(data.entities, entities, emails);
	const nameservers = collectNameservers(data.nameservers);

	let title: string | null = null;
	if (parsed.kind === 'domain') {
		title = firstString(data.ldhName, data.unicodeName, data.handle);
		push('Domain', data.unicodeName ?? data.ldhName);
		push('Handle', data.handle);
	} else if (parsed.kind === 'ip') {
		title = firstString(data.name, data.handle);
		push('Network', data.name);
		push('Handle', data.handle);
		push('Country', data.country);
		push('Type', data.type);
		const range = [firstString(data.startAddress), firstString(data.endAddress)]
			.filter(Boolean)
			.join(' – ');
		push('Range', range);
		push('Parent', data.parentHandle);
		const cidrs = collectCidrs(data.cidr0_cidrs);
		if (cidrs.length) push('CIDR', cidrs.join(', '));
	} else {
		title = firstString(data.name, data.handle);
		push('Name', data.name);
		push('Handle', data.handle);
		push('Country', data.country);
		push('Type', data.type);
		const range =
			data.startAutnum !== undefined && data.endAutnum !== undefined
				? `AS${data.startAutnum} – AS${data.endAutnum}`
				: '';
		push('Range', range);
	}

	for (const event of eventFields(data.events)) fields.push(event);

	return {
		query: parsed.query,
		kind: parsed.kind,
		title,
		fields,
		entities,
		emails,
		nameservers,
		statuses,
		link: findLink(data.links),
		error: null
	};
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function firstString(...values: unknown[]): string | null {
	for (const value of values) {
		if (typeof value === 'string' && value.trim()) return value.trim();
		if (typeof value === 'number') return String(value);
	}
	return null;
}

function stringList(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === 'string');
}

function collectCidrs(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const item of value) {
		const record = asRecord(item);
		if (!record) continue;
		const prefix = firstString(record.v4prefix, record.v6prefix);
		if (!prefix) continue;
		const length = record.length;
		out.push(typeof length === 'number' || typeof length === 'string' ? `${prefix}/${length}` : prefix);
	}
	return out;
}

function collectNameservers(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const item of value) {
		const record = asRecord(item);
		if (!record) continue;
		const name = firstString(record.ldhName, record.unicodeName);
		if (name) out.push(name.toLowerCase());
	}
	return out;
}

function collectEntities(value: unknown, out: WhoisEntity[], emails: WhoisEmail[]): void {
	if (!Array.isArray(value)) return;
	for (const item of value) {
		const entity = asRecord(item);
		if (!entity) continue;
		const roles = stringList(entity.roles);
		const role = roles.join(', ');
		const name = entityName(entity);
		if (role && name) {
			if (!out.some((existing) => existing.role === role && existing.name === name)) {
				out.push({ role, name });
			}
		}
		for (const address of entityEmails(entity)) {
			const key = address.toLowerCase();
			const existing = emails.find((entry) => entry.address.toLowerCase() === key);
			if (!existing) emails.push({ address, role: role || 'contact' });
			else if (role && !existing.role.split(', ').includes(role)) existing.role += `, ${role}`;
		}
		collectEntities(entity.entities, out, emails);
	}
}

/** Published `email` properties from an entity vCard, or an RDAP `email` field. */
function entityEmails(entity: Record<string, unknown>): string[] {
	const out: string[] = [];
	const vcard = entity.vcardArray;
	if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
		for (const property of vcard[1]) {
			if (!Array.isArray(property) || property.length < 4) continue;
			const key = typeof property[0] === 'string' ? property[0].toLowerCase() : '';
			if (key !== 'email') continue;
			const text = vcardValue(property[3]);
			if (text && text.includes('@')) out.push(text);
		}
	}
	const direct = firstString(entity.email);
	if (direct && direct.includes('@')) out.push(direct);
	return out;
}

/** vCard `fn` is the display name; fall back to `org`. */
function entityName(entity: Record<string, unknown>): string | null {
	const vcard = entity.vcardArray;
	if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
		let fn: string | null = null;
		let org: string | null = null;
		for (const property of vcard[1]) {
			if (!Array.isArray(property) || property.length < 4) continue;
			const key = typeof property[0] === 'string' ? property[0].toLowerCase() : '';
			if (key !== 'fn' && key !== 'org') continue;
			const text = vcardValue(property[3]);
			if (!text) continue;
			if (key === 'fn') fn ??= text;
			if (key === 'org') org ??= text;
		}
		if (fn || org) return fn && org && fn !== org ? `${fn} (${org})` : fn || org;
	}
	return firstString(entity.name, entity.handle);
}

function vcardValue(value: unknown): string | null {
	if (typeof value === 'string') return value.trim() || null;
	if (Array.isArray(value)) {
		const parts = value.filter((part): part is string => typeof part === 'string');
		return parts.length ? parts.join(' ').trim() : null;
	}
	return null;
}

function eventFields(value: unknown): WhoisField[] {
	if (!Array.isArray(value)) return [];
	const out: WhoisField[] = [];
	for (const item of value) {
		const event = asRecord(item);
		if (!event) continue;
		const action = firstString(event.eventAction);
		const date = firstString(event.eventDate);
		if (!action || !date) continue;
		const label = EVENT_LABELS[action.toLowerCase()] ?? action;
		out.push({ label, value: formatDate(date) });
	}
	return out;
}

function formatDate(value: string): string {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString().slice(0, 10);
}

function findLink(value: unknown): string | null {
	if (!Array.isArray(value)) return null;
	for (const item of value) {
		const link = asRecord(item);
		if (!link) continue;
		const href = firstString(link.href);
		if (!href) continue;
		if (link.rel === 'self') return href;
	}
	for (const item of value) {
		const link = asRecord(item);
		const href = firstString(link?.href);
		if (href) return href;
	}
	return null;
}
