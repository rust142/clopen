/**
 * HTTP check — status, redirect chain, headers, size.
 *
 * Redirects are followed by hand rather than by fetch so the chain is visible:
 * "it works" hides whether a `http://` request survived one hop or four. The
 * body is never kept — the declared length is read from the header, and when
 * the server sends none the stream is drained up to a cap and dropped.
 */

import type { HttpHeader, HttpHop, HttpReport } from '$shared/types/network';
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
			return finish({
				...base,
				finalUrl: current.toString(),
				status: response.status,
				statusText: response.statusText,
				hops,
				headers,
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
