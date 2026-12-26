/**
 * Network diagnostics — "does this host resolve, is that port open, is the
 * certificate still good".
 *
 * A report describes ONE probe run, so nothing here carries an id or a history:
 * the run is the result. A check that could not answer says so in `error` and
 * reports `skipped` rather than a plausible-looking zero — a failed probe that
 * reads like a slow one is worse than no probe.
 */

export type DiagnosticStatus = 'ok' | 'warn' | 'fail' | 'skipped';

/** A target normalised by `parseNetworkTarget`, not the raw input. */
export interface NetworkTarget {
	/** Host only: no scheme, no path, IPv6 without brackets. */
	host: string;
	/** Null when the input named no port and no scheme implied one. */
	port: number | null;
	/**
	 * True when the input named neither a scheme nor a port — the caller may
	 * auto-detect a web port instead of stopping at DNS.
	 */
	auto: boolean;
}

/** Which web protocol auto-detect landed on. */
export type AutoScheme = 'https' | 'http';

export interface DnsCheck {
	status: DiagnosticStatus;
	/** Every address the resolver returned, v4 first. Empty on failure. */
	addresses: string[];
	cname: string | null;
	/** How long the resolver took, regardless of outcome. */
	ms: number;
	error: string | null;
}

export interface ReachCheck {
	status: DiagnosticStatus;
	port: number;
	/** Round-trip of each successful TCP connect, in the order they ran. */
	samples: number[];
	minMs: number | null;
	avgMs: number | null;
	maxMs: number | null;
	error: string | null;
}

export interface TlsCheck {
	status: DiagnosticStatus;
	subject: string | null;
	issuer: string | null;
	/** ISO timestamps, straight from the certificate. */
	validFrom: string | null;
	validTo: string | null;
	daysRemaining: number | null;
	/** Negotiated protocol, e.g. `TLSv1.3`. */
	protocol: string | null;
	san: string[];
	/** False when the chain does not verify against this machine's CA store. */
	trusted: boolean;
	error: string | null;
}

export interface NetworkReport {
	/** Exactly what the user typed, so a shared screenshot reads back. */
	target: string;
	host: string;
	/** Null when nothing was dialled. */
	port: number | null;
	/**
	 * Set only when the target was a bare host and auto-detect picked the web
	 * port, so the report says "auto → https :443" instead of hiding the guess.
	 */
	autoScheme: AutoScheme | null;
	/** Why auto-detect found no web port: 443 and 80 both refused or timed out. */
	autoError: string | null;
	ranAt: string;
	totalMs: number;
	dns: DnsCheck;
	/** Null when no port was dialled (bare host with no web port answering). */
	reach: ReachCheck | null;
	tls: TlsCheck | null;
}
