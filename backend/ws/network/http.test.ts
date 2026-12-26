import { describe, expect, test } from 'bun:test';
import { analyzeCookies, analyzeSecurityHeaders, analyzeTechHints } from './http';

describe('analyzeSecurityHeaders', () => {
	test('flags missing headers and accepts good values', () => {
		const result = analyzeSecurityHeaders([
			{ name: 'Content-Security-Policy', value: "default-src 'self'" },
			{ name: 'Strict-Transport-Security', value: 'max-age=31536000' },
			{ name: 'X-Content-Type-Options', value: 'nosniff' },
			{ name: 'X-Frame-Options', value: 'SAMEORIGIN' }
		]);
		expect(result.find((header) => header.name === 'Content-Security-Policy')?.status).toBe('ok');
		expect(result.find((header) => header.name === 'Strict-Transport-Security')?.status).toBe('ok');
		expect(result.find((header) => header.name === 'X-Content-Type-Options')?.status).toBe('ok');
		expect(result.find((header) => header.name === 'Referrer-Policy')?.status).toBe('missing');
	});

	test('warns on weak values', () => {
		const result = analyzeSecurityHeaders([
			{ name: 'Strict-Transport-Security', value: 'max-age=0' },
			{ name: 'X-Content-Type-Options', value: 'something' },
			{ name: 'X-Frame-Options', value: 'ALLOWALL' }
		]);
		expect(result.find((header) => header.name === 'Strict-Transport-Security')?.status).toBe('warn');
		expect(result.find((header) => header.name === 'X-Content-Type-Options')?.status).toBe('warn');
		expect(result.find((header) => header.name === 'X-Frame-Options')?.status).toBe('warn');
	});
});

describe('analyzeTechHints', () => {
	test('derives hints from server, proxy headers and cookies', () => {
		const hints = analyzeTechHints(
			[
				{ name: 'server', value: 'nginx/1.25.3' },
				{ name: 'x-powered-by', value: 'Express' },
				{ name: 'cf-ray', value: 'abc-SIN' }
			],
			['__cf_bm=abc; Secure', 'PHPSESSID=123']
		);
		expect(hints).toEqual([
			{ name: 'Nginx', source: 'Server' },
			{ name: 'Express (Node.js)', source: 'X-Powered-By' },
			{ name: 'Cloudflare', source: 'cf-ray' },
			{ name: 'PHP', source: 'Cookie PHPSESSID' }
		]);
	});
});

describe('analyzeCookies', () => {
	test('parses flags and lists what is missing', () => {
		const cookies = analyzeCookies([
			'sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax',
			'theme=dark',
			'token=x; SameSite=None'
		]);
		expect(cookies).toEqual([
			{ name: 'sid', secure: true, httpOnly: true, sameSite: 'Lax', issues: [] },
			{
				name: 'theme',
				secure: false,
				httpOnly: false,
				sameSite: null,
				issues: ['Missing Secure', 'Missing HttpOnly', 'Missing SameSite']
			},
			{
				name: 'token',
				secure: false,
				httpOnly: false,
				sameSite: 'None',
				issues: ['Missing Secure', 'Missing HttpOnly', 'SameSite=None requires Secure']
			}
		]);
	});
});
