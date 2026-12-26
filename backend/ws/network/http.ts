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
	const add = (
		group: HttpSecurityHeader['group'],
		name: string,
		value: string | null,
		status: HttpSecurityHeader['status'],
		note: string
	): void => {
		result.push({ group, name, present: value !== null, value, status, note });
	};

	const csp = has('content-security-policy');
	add(
		'core',
		'Content-Security-Policy',
		csp,
		csp ? 'ok' : 'missing',
		csp ? 'Declared' : 'No CSP — injected scripts are unconstrained'
	);

	const hsts = has('strict-transport-security');
	if (!hsts) {
		add(
			'core',
			'Strict-Transport-Security',
			null,
			'missing',
			'No HSTS — browsers may still try plain HTTP once'
		);
	} else {
		const maxAge = /max-age=(\d+)/i.exec(hsts)?.[1];
		const weak = maxAge !== undefined && Number(maxAge) === 0;
		add(
			'core',
			'Strict-Transport-Security',
			hsts,
			weak ? 'warn' : 'ok',
			weak ? 'max-age=0 disables HSTS' : 'HTTPS enforced'
		);
	}

	const nosniff = has('x-content-type-options');
	add(
		'core',
		'X-Content-Type-Options',
		nosniff,
		nosniff === null ? 'missing' : nosniff.toLowerCase().includes('nosniff') ? 'ok' : 'warn',
		nosniff === null
			? 'Missing — browsers may sniff responses'
			: nosniff.toLowerCase().includes('nosniff')
				? 'nosniff'
				: 'Value is not nosniff'
	);

	const frame = has('x-frame-options');
	const frameGood = frame !== null && /^(deny|sameorigin)$/i.test(frame.trim());
	add(
		'core',
		'X-Frame-Options',
		frame,
		frame === null ? 'missing' : frameGood ? 'ok' : 'warn',
		frame === null
			? 'Missing — framing is not restricted (CSP frame-ancestors also covers this)'
			: frameGood
				? 'Framing restricted'
				: 'Unexpected value'
	);

	const referrer = has('referrer-policy');
	add(
		'core',
		'Referrer-Policy',
		referrer,
		referrer ? 'ok' : 'missing',
		referrer ? 'Declared' : 'Missing — full URLs may leak to other origins'
	);

	const permissions = has('permissions-policy');
	add(
		'core',
		'Permissions-Policy',
		permissions,
		permissions ? 'ok' : 'missing',
		permissions ? 'Declared' : 'Missing — browser features are not restricted'
	);

	// Extended checks: real gaps in some contexts, noise in others, so they are
	// reported separately and never dressed up as a core failure.

	const coop = has('cross-origin-opener-policy');
	const coopValue = coop?.trim().toLowerCase() ?? null;
	add(
		'extended',
		'Cross-Origin-Opener-Policy',
		coop,
		coop === null
			? 'missing'
			: coopValue === 'same-origin' || coopValue === 'same-origin-allow-popups'
				? 'ok'
				: coopValue === 'unsafe-none'
					? 'warn'
					: 'ok',
		coop === null
			? 'Missing — cross-origin windows keep a reference to this one'
			: coopValue === 'unsafe-none'
				? 'unsafe-none explicitly opts out of isolation'
				: 'Cross-origin opener isolated'
	);

	const coep = has('cross-origin-embedder-policy');
	const coepValue = coep?.trim().toLowerCase() ?? null;
	add(
		'extended',
		'Cross-Origin-Embedder-Policy',
		coep,
		coep === null
			? 'info'
			: coepValue === 'require-corp' || coepValue === 'credentialless'
				? 'ok'
				: coepValue === 'unsafe-none'
					? 'warn'
					: 'ok',
		coep === null
			? 'Only needed for cross-origin isolation (SharedArrayBuffer, precise timers)'
			: coepValue === 'unsafe-none'
				? 'unsafe-none explicitly disables isolation'
				: 'Cross-origin isolation enabled'
	);

	const corp = has('cross-origin-resource-policy');
	const corpValue = corp?.trim().toLowerCase() ?? null;
	add(
		'extended',
		'Cross-Origin-Resource-Policy',
		corp,
		corp === null
			? 'info'
			: corpValue === 'same-origin' || corpValue === 'same-site' || corpValue === 'cross-origin'
				? 'ok'
				: 'warn',
		corp === null
			? 'Only enforced alongside COEP — protects resources from cross-origin reads'
			: corpValue === 'cross-origin'
				? 'Any origin may embed this resource'
				: 'Embedding restricted'
	);

	const acao = has('access-control-allow-origin');
	const acac = has('access-control-allow-credentials');
	const acaoValue = acao?.trim() ?? null;
	const credentials = acac?.trim().toLowerCase() === 'true';
	add(
		'extended',
		'Access-Control-Allow-Origin',
		acao,
		acao === null
			? 'ok'
			: acaoValue === '*' && credentials
				? 'warn'
				: acaoValue === '*'
					? 'info'
					: 'ok',
		acao === null
			? 'No CORS — cross-origin reads blocked by default'
			: acaoValue === '*' && credentials
				? 'Wildcard origin with credentials — browsers reject this pair'
				: acaoValue === '*'
					? 'Any origin can read responses'
					: `Restricted to ${acaoValue}`
	);

	const cacheControl = has('cache-control');
	const cacheValue = cacheControl?.toLowerCase() ?? '';
	const publicCache = cacheValue.includes('public');
	const hasSetCookie = map.has('set-cookie');
	add(
		'extended',
		'Cache-Control',
		cacheControl,
		cacheControl === null ? 'missing' : publicCache && hasSetCookie ? 'warn' : 'ok',
		cacheControl === null
			? 'No Cache-Control — shared caches may store this response'
			: publicCache && hasSetCookie
				? 'public with Set-Cookie — a shared cache may store the session'
				: 'Cache policy declared'
	);

	const clearSite = has('clear-site-data');
	add(
		'extended',
		'Clear-Site-Data',
		clearSite,
		clearSite ? 'ok' : 'info',
		clearSite ? 'Declared' : 'Only meaningful on logout endpoints'
	);

	const crossDomain = has('x-permitted-cross-domain-policies');
	add(
		'extended',
		'X-Permitted-Cross-Domain-Policies',
		crossDomain,
		crossDomain === null ? 'info' : crossDomain.trim().toLowerCase() === 'none' ? 'ok' : 'warn',
		crossDomain === null
			? 'Legacy Flash/PDF policy — rarely needed now'
			: crossDomain.trim().toLowerCase() === 'none'
				? 'none'
				: 'Policy allows cross-domain files'
	);

	const contentType = has('content-type');
	add(
		'extended',
		'Content-Type',
		contentType,
		contentType ? 'ok' : 'warn',
		contentType ? 'Declared' : 'Missing — browsers may sniff the response'
	);

	const server = has('server');
	add(
		'extended',
		'Server',
		server,
		server ? 'info' : 'ok',
		server ? 'Reveals server software' : 'Not disclosed'
	);

	const poweredBy = has('x-powered-by');
	add(
		'extended',
		'X-Powered-By',
		poweredBy,
		poweredBy ? 'info' : 'ok',
		poweredBy ? 'Reveals application stack' : 'Not disclosed'
	);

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
