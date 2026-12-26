/**
 * HTTP check — status, redirect chain, headers, size.
 *
 * Redirects are followed by hand rather than by fetch so the chain is visible:
 * "it works" hides whether a `http://` request survived one hop or four. The
 * body is never kept — the declared length is read from the header, and when
 * the server sends none the stream is drained up to a cap and dropped.
 */

import type {
	HttpCookieFlag,
	HttpHeader,
	HttpHop,
	HttpReport,
	HttpSecurityHeader,
	HttpTechHint
} from '$shared/types/network';
import { describeError } from './probe';

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 8000;
/** Enough to measure a normal page, small enough to never matter on a big one. */
const MAX_BODY_BYTES = 1_000_000;

/** `localhost:3000` is a URL to a developer; `http://` is the scheme they meant. */
function normalize(raw: string): string {
	return /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
}

async function readBytes(response: Response): Promise<number | null> {
	const declared = response.headers.get('content-length');
	if (declared && /^\d+$/.test(declared)) {
		// Nothing here needs the payload; do not pull a video to prove it exists.
		await response.body?.cancel();
		return Number(declared);
	}
	if (!response.body) return 0;

	let read = 0;
	const reader = response.body.getReader();
	try {
		while (read < MAX_BODY_BYTES) {
			const { done, value } = await reader.read();
			if (done) break;
			read += value.byteLength;
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	return read;
}

/** Security headers worth checking, with what a good value looks like. */
export function analyzeSecurityHeaders(headers: HttpHeader[]): HttpSecurityHeader[] {
	const map = new Map(headers.map((header) => [header.name.toLowerCase(), header.value]));
	const result: HttpSecurityHeader[] = [];
	const has = (name: string): string | null => map.get(name) ?? null;

	const csp = has('content-security-policy');
	result.push({
		name: 'Content-Security-Policy',
		present: csp !== null,
		value: csp,
		status: csp ? 'ok' : 'missing',
		note: csp ? 'Declared' : 'No CSP — injected scripts are unconstrained'
	});

	const hsts = has('strict-transport-security');
	if (!hsts) {
		result.push({
			name: 'Strict-Transport-Security',
			present: false,
			value: null,
			status: 'missing',
			note: 'No HSTS — browsers may still try plain HTTP once'
		});
	} else {
		const maxAge = /max-age=(\d+)/i.exec(hsts)?.[1];
		const weak = maxAge !== undefined && Number(maxAge) === 0;
		result.push({
			name: 'Strict-Transport-Security',
			present: true,
			value: hsts,
			status: weak ? 'warn' : 'ok',
			note: weak ? 'max-age=0 disables HSTS' : 'HTTPS enforced'
		});
	}

	const nosniff = has('x-content-type-options');
	result.push({
		name: 'X-Content-Type-Options',
		present: nosniff !== null,
		value: nosniff,
		status: nosniff === null ? 'missing' : nosniff.toLowerCase().includes('nosniff') ? 'ok' : 'warn',
		note:
			nosniff === null
				? 'Missing — browsers may sniff responses'
				: nosniff.toLowerCase().includes('nosniff')
					? 'nosniff'
					: 'Value is not nosniff'
	});

	const frame = has('x-frame-options');
	const frameGood = frame !== null && /^(deny|sameorigin)$/i.test(frame.trim());
	result.push({
		name: 'X-Frame-Options',
		present: frame !== null,
		value: frame,
		status: frame === null ? 'missing' : frameGood ? 'ok' : 'warn',
		note:
			frame === null
				? 'Missing — framing is not restricted (CSP frame-ancestors also covers this)'
				: frameGood
					? 'Framing restricted'
					: 'Unexpected value'
	});

	const referrer = has('referrer-policy');
	result.push({
		name: 'Referrer-Policy',
		present: referrer !== null,
		value: referrer,
		status: referrer ? 'ok' : 'missing',
		note: referrer ? 'Declared' : 'Missing — full URLs may leak to other origins'
	});

	const permissions = has('permissions-policy');
	result.push({
		name: 'Permissions-Policy',
		present: permissions !== null,
		value: permissions,
		status: permissions ? 'ok' : 'missing',
		note: permissions ? 'Declared' : 'Missing — browser features are not restricted'
	});

	return result;
}

/** Server header values mapped to a short product name. */
const SERVER_PATTERNS: [pattern: RegExp, name: string][] = [
	[/cloudflare/i, 'Cloudflare'],
	[/nginx/i, 'Nginx'],
	[/apache/i, 'Apache'],
	[/litespeed/i, 'LiteSpeed'],
	[/openresty/i, 'OpenResty'],
	[/caddy/i, 'Caddy'],
	[/microsoft-iis/i, 'Microsoft IIS'],
	[/kestrel/i, 'Kestrel'],
	[/gunicorn/i, 'Gunicorn'],
	[/werkzeug/i, 'Werkzeug'],
	[/envoy/i, 'Envoy'],
	[/amazons3/i, 'Amazon S3'],
	[/github\.com/i, 'GitHub'],
	[/google frontend/i, 'Google Frontend'],
	[/vercel/i, 'Vercel'],
	[/openresty|jetty|tomcat/i, 'Java HTTP Server']
];

/** Header→technology signals, checked by presence. */
const HEADER_TECH: [header: string, name: string][] = [
	['cf-ray', 'Cloudflare'],
	['x-vercel-id', 'Vercel'],
	['x-vercel-cache', 'Vercel'],
	['x-nf-request-id', 'Netlify'],
	['x-amz-cf-id', 'Amazon CloudFront'],
	['x-amz-request-id', 'Amazon Web Services'],
	['x-amz-id-2', 'Amazon Web Services'],
	['x-fastly-request-id', 'Fastly'],
	['x-served-by', 'Fastly'],
	['x-akamai-transformed', 'Akamai'],
	['akamai-grn', 'Akamai'],
	['x-msedge-ref', 'Azure Front Door'],
	['x-azure-ref', 'Microsoft Azure'],
	['x-github-request-id', 'GitHub'],
	['x-shopify-stage', 'Shopify'],
	['x-drupal-cache', 'Drupal'],
	['x-drupal-dynamic-cache', 'Drupal'],
	['x-litespeed-cache', 'LiteSpeed'],
	['x-nextjs-cache', 'Next.js'],
	['x-nextjs-prerender', 'Next.js'],
	['x-deno-ray', 'Deno Deploy'],
	['x-envoy-upstream-service-time', 'Envoy']
];

/** Cookie names that betray a stack. */
const COOKIE_TECH: [prefix: string, name: string][] = [
	['__cf_bm', 'Cloudflare'],
	['awsalb', 'AWS Elastic Load Balancer'],
	['phpsessid', 'PHP'],
	['jsessionid', 'Java Servlet'],
	['asp.net_sessionid', 'ASP.NET'],
	['laravel_session', 'Laravel'],
	['wp-settings', 'WordPress'],
	['wordpress_logged_in', 'WordPress'],
	['csrftoken', 'Django'],
	['connect.sid', 'Express'],
	['ci_session', 'CodeIgniter']
];

export function analyzeTechHints(headers: HttpHeader[], setCookies: string[]): HttpTechHint[] {
	const hints: HttpTechHint[] = [];
	const seen = new Set<string>();
	const add = (name: string, source: string): void => {
		const key = name.toLowerCase();
		if (!name || seen.has(key)) return;
		seen.add(key);
		hints.push({ name, source });
	};
	const map = new Map(headers.map((header) => [header.name.toLowerCase(), header.value]));

	const server = map.get('server')?.trim();
	if (server) {
		const known = SERVER_PATTERNS.find(([pattern]) => pattern.test(server));
		add(known ? known[1] : server, 'Server');
	}

	const powered = map.get('x-powered-by')?.trim();
	if (powered) {
		if (/express/i.test(powered)) add('Express (Node.js)', 'X-Powered-By');
		else if (/next\.?js/i.test(powered)) add('Next.js', 'X-Powered-By');
		else if (/asp\.?net/i.test(powered)) add('ASP.NET', 'X-Powered-By');
		else if (/php/i.test(powered)) add('PHP', 'X-Powered-By');
		else add(powered, 'X-Powered-By');
	}

	const via = map.get('via')?.trim();
	if (via) add(`Proxy: ${via}`, 'Via');

	for (const [header, name] of HEADER_TECH) {
		if (map.has(header)) add(name, header);
	}

	for (const raw of setCookies) {
		const name = raw.split('=', 1)[0]?.trim().toLowerCase();
		if (!name) continue;
		for (const [prefix, tech] of COOKIE_TECH) {
			if (name === prefix || name.startsWith(prefix)) add(tech, `Cookie ${raw.split('=', 1)[0]?.trim()}`);
		}
	}

	return hints;
}

export function analyzeCookies(setCookies: string[]): HttpCookieFlag[] {
	const cookies: HttpCookieFlag[] = [];
	for (const raw of setCookies) {
		const parts = raw.split(';').map((part) => part.trim());
		const pair = parts[0] ?? '';
		const eq = pair.indexOf('=');
		if (eq <= 0) continue;
		const name = pair.slice(0, eq).trim();
		const attributes = parts.slice(1);
		const hasFlag = (flag: string): boolean =>
			attributes.some((attribute) => attribute.toLowerCase() === flag);
		const attrValue = (key: string): string | null => {
			for (const attribute of attributes) {
				const idx = attribute.indexOf('=');
				if (idx < 0) continue;
				if (attribute.slice(0, idx).trim().toLowerCase() === key) {
					return attribute.slice(idx + 1).trim() || null;
				}
			}
			return null;
		};
		const secure = hasFlag('secure');
		const httpOnly = hasFlag('httponly');
		const sameSite = attrValue('samesite');
		const issues: string[] = [];
		if (!secure) issues.push('Missing Secure');
		if (!httpOnly) issues.push('Missing HttpOnly');
		if (!sameSite) issues.push('Missing SameSite');
		else if (sameSite.toLowerCase() === 'none' && !secure) {
			issues.push('SameSite=None requires Secure');
		}
		cookies.push({
			name,
			secure,
			httpOnly,
			sameSite: sameSite
				? sameSite.charAt(0).toUpperCase() + sameSite.slice(1).toLowerCase()
				: null,
			issues
		});
	}
	return cookies;
}

export async function checkHttp(rawUrl: string): Promise<HttpReport> {
	const requested = rawUrl.trim();
	const started = performance.now();
	const base: HttpReport = {
		url: requested,
		finalUrl: requested,
		status: 0,
		statusText: '',
		hops: [],
		headers: [],
		securityHeaders: [],
		techHints: [],
		cookies: [],
		bytes: null,
		totalMs: 0,
		error: null
	};

	let current: URL;
	try {
		current = new URL(normalize(requested));
	} catch {
		return { ...base, error: 'That is not a URL' };
	}
	if (current.protocol !== 'http:' && current.protocol !== 'https:') {
		return { ...base, error: `Only http and https, not ${current.protocol.replace(':', '')}` };
	}

	const hops: HttpHop[] = [];
	const finish = (report: Omit<HttpReport, 'totalMs'>): HttpReport => ({
		...report,
		totalMs: Math.round(performance.now() - started)
	});

	try {
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			const hopStart = performance.now();
			const response = await fetch(current, {
				redirect: 'manual',
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			const location = response.headers.get('location');
			hops.push({
				url: current.toString(),
				status: response.status,
				location,
				ms: Math.round(performance.now() - hopStart)
			});

			if (response.status >= 300 && response.status < 400 && location) {
				await response.body?.cancel();
				current = new URL(location, current);
				continue;
			}

			const headers: HttpHeader[] = [...response.headers].map(([name, value]) => ({ name, value }));
			const setCookies = response.headers.getSetCookie?.() ?? [];
			return finish({
				...base,
				finalUrl: current.toString(),
				status: response.status,
				statusText: response.statusText,
				hops,
				headers,
				securityHeaders: analyzeSecurityHeaders(headers),
				techHints: analyzeTechHints(headers, setCookies),
				cookies: analyzeCookies(setCookies),
				bytes: await readBytes(response),
				error: null
			});
		}

		return finish({
			...base,
			finalUrl: current.toString(),
			hops,
			error: `Gave up after ${MAX_REDIRECTS} redirects`
		});
	} catch (error) {
		return finish({ ...base, finalUrl: current.toString(), hops, error: describeError(error) });
	}
}
