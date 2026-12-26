import { describe, expect, test } from 'bun:test';
import { detectCdn } from './dns';

describe('detectCdn', () => {
	test('matches a CDN by CNAME suffix and reports the evidence', () => {
		expect(
			detectCdn(['www.example.com', 'example.com.cdn.cloudflare.net'])
		).toEqual({ provider: 'Cloudflare', evidence: 'example.com.cdn.cloudflare.net' });
		expect(detectCdn(['d111.cloudfront.net'])).toEqual({
			provider: 'Amazon CloudFront',
			evidence: 'd111.cloudfront.net'
		});
	});

	test('does not match unrelated names or lookalike suffixes', () => {
		expect(detectCdn(['example.com', 'notcloudflare.net'])).toBeNull();
		expect(detectCdn([])).toBeNull();
	});

	test('ignores case and trailing dots', () => {
		expect(detectCdn(['EDGE.AKAMAIEDGE.NET.'])).toEqual({
			provider: 'Akamai',
			evidence: 'edge.akamaiedge.net'
		});
	});
});
