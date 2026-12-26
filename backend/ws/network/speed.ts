/**
 * Speed test against Cloudflare's open speed endpoints.
 *
 * The test runs from this machine, one phase per call so the panel can show a
 * number the moment it lands instead of waiting for the slowest phase. Phases
 * are sequential on the client so download and upload never fight for the same
 * pipe; latency piggybacks the edge trace, which is one tiny request either way.
 *
 * Download is time-boxed and counted from bytes actually streamed, so a slow
 * link reports what it moved instead of stalling. Upload calibrates with a
 * small payload, then sizes the measured request for a steadier sample.
 */

import { reverse } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { SpeedLatencyReport, SpeedPhase, SpeedProgress } from '$shared/types/network';
import { describeError } from './probe';

const DOWNLOAD_URLS = ['t0', 't1', 't2', 't3'].map(
	(host) => `https://${host}.speed.cloudflare.com/__down`
);
const UP_URL = 'https://speed.cloudflare.com/__up';
const META_URL = 'https://speed.cloudflare.com/meta';
const TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
/**
 * Probes go to the trace, not to `__down?bytes=0`: that endpoint stalls for
 * seconds in bursts, and a stalled probe read as a 700 ms sample turns a
 * steady 70 ms link into a fake 200 ms jitter.
 */
const PROBE_URL = TRACE_URL;

const PROBES = 6;
const PROBE_TIMEOUT_MS = 4000;
const DOWNLOAD_BUDGET_MS = 10_000;
/**
 * Chunked requests: Cloudflare answers 429 once a single `bytes=` asks for
 * 10 MB or more, so each request stays under that and the loop just repeats.
 */
const DOWNLOAD_CHUNK_BYTES = 8_000_000;
const DOWNLOAD_MAX_BYTES = 200_000_000;
/**
 * Cloudflare also stalls a chunk for seconds after a burst of requests. The
 * rate is therefore read as the fastest stretch actually streamed, and a gap
 * longer than this ends the phase instead of waiting out the stall — a stalled
 * chunk counted as transfer time is what turned a 70 Mbps link into 7 Mbps.
 */
const DOWNLOAD_STALL_MS = 3000;
/** Shortest stretch a windowed rate may cover, so a buffered burst cannot inflate it. */
const DOWNLOAD_MIN_WINDOW_MS = 500;
/** Readings kept for the live window; older ones cannot describe the link now. */
const DOWNLOAD_WINDOW_MS = 1500;
const UPLOAD_WARMUP_BYTES = 1_000_000;
const UPLOAD_CALIBRATION_BYTES = 5_000_000;
const UPLOAD_MAX_BYTES = 100_000_000;
const UPLOAD_TARGET_MS = 8000;
const UPLOAD_MIN_SAMPLE_MS = 5000;
const UPLOAD_CHUNK_BYTES = 65_536;
const UPLOAD_TIMEOUT_MS = 30_000;
const TRACE_TIMEOUT_MS = 4000;
/** Live readings are throttled so the dial animates instead of flooding the socket. */
const PROGRESS_INTERVAL_MS = 200;

/** Called while a phase is still moving bytes, so the dial can climb with it. */
export type SpeedProgressListener = (progress: SpeedProgress) => void;

/** Cloudflare colo codes worth naming; anything else is shown as its code. */
const EDGE_CITIES: Record<string, string> = {
	CGK: 'Jakarta',
	DPS: 'Denpasar',
	SUB: 'Surabaya',
	KNO: 'Medan',
	UPG: 'Makassar',
	BPN: 'Balikpapan',
	SOC: 'Solo',
	JOG: 'Yogyakarta',
	SIN: 'Singapore',
	KUL: 'Kuala Lumpur',
	HKG: 'Hong Kong',
	NRT: 'Tokyo',
	SGN: 'Ho Chi Minh City',
	BKK: 'Bangkok',
	SYD: 'Sydney',
	SJC: 'San Jose',
	LAX: 'Los Angeles',
};

/** Human label for an edge code, e.g. `CGK` → `Jakarta (CGK)`. */
export function edgeLabel(code: string | null): string | null {
	if (!code) return null;
	const upper = code.toUpperCase();
	const city = EDGE_CITIES[upper];
	return city ? `${city} (${upper})` : upper;
}

/** Median of the samples, or null when there are none. */
export function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
	return Math.round(value * 10) / 10;
}

/** Mean gap between consecutive samples — higher means a less steady link. */
export function jitterMs(samples: number[]): number | null {
	if (samples.length < 2) return null;
	let total = 0;
	for (let i = 1; i < samples.length; i++) total += Math.abs(samples[i] - samples[i - 1]);
	return Math.round((total / (samples.length - 1)) * 10) / 10;
}

/** Megabits per second from a byte count and a duration, one decimal. */
export function megabitRate(bytes: number, ms: number): number | null {
	if (bytes <= 0 || ms <= 0) return null;
	const mbps = (bytes * 8) / (ms / 1000) / 1_000_000;
	return Math.round(mbps * 10) / 10;
}

/** One reading of the download stream: bytes moved by that moment. */
export interface DownloadPoint {
	ms: number;
	bytes: number;
}

/**
 * Fastest rate over any window of at least `minSpanMs`, one decimal; null when
 * the stream never covered that much time. Taking the fastest stretch keeps a
 * stalled request — Cloudflare re-answering a chunk after seconds — out of the
 * result, where counting it as transfer time would report a fraction of the link.
 */
export function peakMegabits(
	points: DownloadPoint[],
	minSpanMs = DOWNLOAD_MIN_WINDOW_MS
): number | null {
	let best: number | null = null;
	let left = 0;
	for (let right = 1; right < points.length; right++) {
		// Slide the window forward while the next point still spans enough time.
		while (left < right - 1 && points[right].ms - points[left + 1].ms >= minSpanMs) left++;
		const span = points[right].ms - points[left].ms;
		if (span < minSpanMs) continue;
		const rate = megabitRate(points[right].bytes - points[left].bytes, span);
		if (rate != null && (best == null || rate > best)) best = rate;
	}
	return best;
}

/** Rate of the stretch in flight, so the dial follows what the stream is doing now. */
export function liveRate(points: DownloadPoint[], bytes: number, ms: number): number | null {
	const first = points[0];
	if (points.length > 1 && ms - first.ms >= DOWNLOAD_MIN_WINDOW_MS) {
		return megabitRate(bytes - first.bytes, ms - first.ms);
	}
	return megabitRate(bytes, ms);
}

/** Bytes needed for an upload sample near the target duration, within safe bounds. */
export function uploadBytesForRate(mbps: number): number {
	if (!Number.isFinite(mbps) || mbps <= 0) return UPLOAD_CALIBRATION_BYTES;
	return Math.min(
		UPLOAD_MAX_BYTES,
		Math.max(UPLOAD_CALIBRATION_BYTES, Math.ceil(mbps * UPLOAD_TARGET_MS * 125))
	);
}

/** The `key=value` lines of a Cloudflare trace, narrowed to what the panel shows. */
export function parseTrace(text: string): {
	publicIp: string | null;
	server: string | null;
	location: string | null;
} {
	const fields = new Map<string, string>();
	for (const line of text.split('\n')) {
		const idx = line.indexOf('=');
		if (idx > 0) fields.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
	}
	return {
		publicIp: fields.get('ip') || null,
		server: fields.get('colo') || null,
		location: fields.get('loc') || null
	};
}

/** Cloudflare's speed-test metadata, narrowed to display-safe fields. */
export function parseMeta(raw: unknown): {
	publicIp: string | null;
	server: string | null;
	location: string | null;
	city: string | null;
	isp: string | null;
} {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return { publicIp: null, server: null, location: null, city: null, isp: null };
	}
	const data = raw as Record<string, unknown>;
	const stringField = (key: string): string | null => {
		const value = data[key];
		return typeof value === 'string' && value.trim() ? value.trim() : null;
	};
	return {
		publicIp: stringField('clientIp'),
		server: stringField('colo'),
		location: stringField('country'),
		city: stringField('city'),
		isp: stringField('asOrganization')
	};
}

export function ispFromPtr(hostnames: string[]): string | null {
	for (const hostname of hostnames) {
		const labels = hostname
			.trim()
			.toLowerCase()
			.replace(/\.$/, '')
			.split('.')
			.filter(Boolean);
		if (labels.length < 2) continue;
		const provider = /^(?:ip|cpe|dsl|dynamic|static|pool|host|client|customer|cust|subscriber)[-_]?\d/i.test(
			labels[0]
		)
			? labels.slice(1)
			: labels;
		if (provider.length >= 2) return provider.join('.');
	}
	return null;
}

async function lookupIsp(publicIp: string | null, fallback: string | null): Promise<string | null> {
	if (!publicIp || isIP(publicIp) === 0) return fallback;
	try {
		return ispFromPtr(await reverse(publicIp)) ?? fallback;
	} catch {
		return fallback;
	}
}

async function trace(): Promise<{
	publicIp: string | null;
	server: string | null;
	location: string | null;
	city: string | null;
	isp: string | null;
}> {
	try {
		const response = await fetch(META_URL, {
			signal: AbortSignal.timeout(TRACE_TIMEOUT_MS),
			cache: 'no-store'
		});
		if (response.ok) {
			const metadata = parseMeta(await response.json());
			if (metadata.publicIp || metadata.server || metadata.city || metadata.isp) {
				return {
					...metadata,
					isp: await lookupIsp(metadata.publicIp, metadata.isp)
				};
			}
		}
	} catch {
		// Fall back to the lightweight trace when richer metadata is unavailable.
	}

	try {
		const response = await fetch(TRACE_URL, {
			signal: AbortSignal.timeout(TRACE_TIMEOUT_MS),
			cache: 'no-store'
		});
		if (!response.ok) {
			return { publicIp: null, server: null, location: null, city: null, isp: null };
		}
		const identity = parseTrace(await response.text());
		return { ...identity, city: null, isp: await lookupIsp(identity.publicIp, null) };
	} catch {
		// Metadata is a nicety; speed measurements still run without it.
		return { publicIp: null, server: null, location: null, city: null, isp: null };
	}
}

async function probeOnce(): Promise<number> {
	const started = performance.now();
	const response = await fetch(PROBE_URL, {
		signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		cache: 'no-store'
	});
	await response.arrayBuffer();
	if (!response.ok) throw new Error(`Cloudflare answered ${response.status}`);
	return performance.now() - started;
}

export async function measureLatency(): Promise<SpeedLatencyReport> {
	const started = performance.now();
	const samples: number[] = [];
	let failure: string | null = null;

	const [edge] = await Promise.all([
		trace(),
		(async () => {
			// One discarded probe: the first request pays DNS and the handshake, and
			// that one-off cost is not what the link does for the next packet.
			try {
				await probeOnce();
			} catch {
				// A dead link is reported by the samples below.
			}
			for (let i = 0; i < PROBES; i++) {
				try {
					samples.push(await probeOnce());
				} catch (error) {
					// Keep every probe that answered; one dropped probe is not a dead link.
					failure ??= describeError(error);
				}
			}
		})()
	]);

	return {
		latencyMs: median(samples),
		jitterMs: jitterMs(samples),
		samples: samples.map((value) => Math.round(value * 10) / 10),
		server: edge.server,
		serverName: edgeLabel(edge.server),
		location: edge.location,
		publicIp: edge.publicIp,
		city: edge.city,
		isp: edge.isp,
		ms: Math.round(performance.now() - started),
		error: samples.length > 0 ? null : (failure ?? 'No probe answered')
	};
}

export async function measureDownload(onProgress?: SpeedProgressListener): Promise<SpeedPhase> {
	const started = performance.now();
	const controllers = DOWNLOAD_URLS.map(() => new AbortController());
	let bytes = 0;
	let lastProgress = 0;
	let deadlineReached = false;
	let limitReached = false;
	let failure: string | null = null;
	/** Readings of the stream, newest last, trimmed to the live window. */
	const points: DownloadPoint[] = [{ ms: 0, bytes: 0 }];
	const stopAll = (): void => controllers.forEach((controller) => controller.abort());
	const deadline = setTimeout(() => {
		deadlineReached = true;
		stopAll();
	}, DOWNLOAD_BUDGET_MS);

	/** Result from what the stream already showed, or a clean failure when nothing moved. */
	const finish = (error: string | null = null): SpeedPhase => {
		const ms = Math.round(performance.now() - started);
		const mbps = bytes > 0 ? (peakMegabits(points) ?? megabitRate(bytes, ms)) : null;
		if (mbps == null) return { mbps: null, bytes, ms, error: error ?? 'No data received' };
		return { mbps, bytes, ms, error: null };
	};

	try {
		await Promise.all(
			DOWNLOAD_URLS.map(async (url, index) => {
				const controller = controllers[index];
				try {
					while (!deadlineReached && !limitReached) {
						// Bound headers and each read independently; one stalled host must
						// not cancel the other three connections.
						const headerTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_MS);
						let response: Response;
						try {
							response = await fetch(`${url}?bytes=${DOWNLOAD_CHUNK_BYTES}`, {
								signal: controller.signal,
								cache: 'no-store'
							});
						} finally {
							clearTimeout(headerTimer);
						}
						if (!response.ok || !response.body) {
							throw new Error(`Cloudflare answered ${response.status}`);
						}

						const reader = response.body.getReader();
						for (;;) {
							const readTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_MS);
							const result = await reader.read().finally(() => clearTimeout(readTimer));
							const now = performance.now();
							if (result.done) break;

							bytes += result.value.byteLength;
							points.push({ ms: now - started, bytes });
							while (
								points.length > 2 &&
								now - started - points[0].ms > DOWNLOAD_WINDOW_MS
							) {
								points.shift();
							}

							if (onProgress && now - lastProgress >= PROGRESS_INTERVAL_MS) {
								lastProgress = now;
								onProgress({
									phase: 'download',
									mbps: liveRate(points, bytes, now - started),
									bytes,
									ms: Math.round(now - started)
								});
							}

							if (bytes >= DOWNLOAD_MAX_BYTES) {
								limitReached = true;
								stopAll();
								void reader.cancel();
								return;
							}
							if (deadlineReached) {
								void reader.cancel();
								return;
							}
						}
					}
				} catch (error) {
					if (!deadlineReached && !limitReached) failure ??= describeError(error);
				}
			})
		);

		return finish(failure);
	} finally {
		clearTimeout(deadline);
	}
}

async function uploadPayload(
	bytes: number,
	onProgress?: SpeedProgressListener
): Promise<SpeedPhase> {
	const started = performance.now();
	let lastProgress = 0;

	// A stream body is pulled as the socket drains, so the bytes handed over are
	// a live estimate. A larger calibrated payload keeps the final reading long
	// enough to reduce handshake and response-time noise.
	let pulled = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (pulled >= bytes) {
				controller.close();
				return;
			}
			const size = Math.min(UPLOAD_CHUNK_BYTES, bytes - pulled);
			controller.enqueue(new Uint8Array(size));
			pulled += size;

			const now = performance.now();
			if (onProgress && now - lastProgress >= PROGRESS_INTERVAL_MS) {
				lastProgress = now;
				onProgress({
					phase: 'upload',
					mbps: megabitRate(pulled, now - started),
					bytes: pulled,
					ms: Math.round(now - started)
				});
			}
		}
	});

	try {
		const response = await fetch(`${UP_URL}?bytes=${bytes}`, {
			method: 'POST',
			body,
			headers: { 'content-type': 'application/octet-stream' },
			signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
			cache: 'no-store',
			duplex: 'half'
		} as RequestInit & { duplex: 'half' });
		await response.arrayBuffer();
		const ms = Math.round(performance.now() - started);
		if (!response.ok) throw new Error(`Cloudflare answered ${response.status}`);
		return { mbps: megabitRate(bytes, ms), bytes, ms, error: null };
	} catch (error) {
		const ms = Math.round(performance.now() - started);
		const timeout = (error as { name?: string } | null)?.name === 'TimeoutError';
		return {
			mbps: null,
			bytes: 0,
			ms,
			error: timeout
				? `Upload did not finish in ${UPLOAD_TIMEOUT_MS / 1000}s`
				: describeError(error)
		};
	}
}

export async function measureUpload(onProgress?: SpeedProgressListener): Promise<SpeedPhase> {
	const warmup = await uploadPayload(UPLOAD_WARMUP_BYTES);
	if (warmup.mbps == null) return warmup;

	const calibration = await uploadPayload(UPLOAD_CALIBRATION_BYTES);
	if (calibration.mbps == null || calibration.ms >= UPLOAD_MIN_SAMPLE_MS) return calibration;

	return uploadPayload(uploadBytesForRate(calibration.mbps), onProgress);
}
