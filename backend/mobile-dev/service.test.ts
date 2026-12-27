import { describe, expect, test } from 'bun:test';
import { parseAndroidDevices, parseAvds, parseEmulatorAvdName, parseToolVersion } from './service';
import { parseFvmReleases, parseFvmVersions } from './fvm';
import { parseFlutterPubspec, parseMakefileTargets } from './project';
import { buildPosixEnvironmentLines } from './environment';
import { buildFlutterRunCommand, parseFlutterRunArguments } from './flutter-run';
import { matchesFlutterVersionConstraint, recommendFlutterVersions } from '$shared/utils/flutter-version-constraint';

describe('mobile development probes', () => {
	test('parses AVD names and ignores empty lines', () => {
		expect(parseAvds('\r\nPixel_8_API_35\r\nSmall phone\n')).toEqual(['Pixel_8_API_35', 'Small phone']);
	});

	test('parses connected Android devices without losing status or model', () => {
		expect(parseAndroidDevices('List of devices attached\nemulator-5554 device product:sdk model:Pixel_8\nR58M offline')).toEqual([
			{ serial: 'emulator-5554', status: 'device', model: 'Pixel_8', emulator: true },
			{ serial: 'R58M', status: 'offline', model: null, emulator: false }
		]);
	});

	test('reads the selected AVD name from the Android Emulator console response', () => {
		expect(parseEmulatorAvdName('Pixel_8_API_35\r\nOK\r\n')).toBe('Pixel_8_API_35');
		expect(parseEmulatorAvdName('OK\n')).toBeNull();
	});

	test('quotes shell environment paths with spaces and apostrophes', () => {
		expect(buildPosixEnvironmentLines({
			javaHome: '/opt/JDK 17',
			androidHome: '/opt/Android SDK',
			pathEntries: ['/opt/mobile/bin', "/opt/O'Neil/bin"]
		})).toEqual([
			"export JAVA_HOME='/opt/JDK 17'",
			"export ANDROID_HOME='/opt/Android SDK'",
			"export PATH='/opt/mobile/bin':'/opt/O'\\''Neil/bin':\"$PATH\""
		]);
	});

	test('builds safe interactive Flutter commands for POSIX and PowerShell shells', () => {
		expect(buildFlutterRunCommand('/opt/flutter sdk/bin/fvm', ['flutter', 'run', '-d', 'emulator-5554'], false)).toBe(
			"exec '/opt/flutter sdk/bin/fvm' 'flutter' 'run' '-d' 'emulator-5554'"
		);
		expect(buildFlutterRunCommand("C:\\SDK user's\\fvm.exe", ['flutter', 'run', '-d', 'emulator-5554'], true)).toBe(
			"& 'C:\\SDK user''s\\fvm.exe' 'flutter' 'run' '-d' 'emulator-5554'; $code = $LASTEXITCODE; exit $code"
		);
		expect(buildFlutterRunCommand('/usr/bin/make', ['run'], false)).toBe(
			"exec '/usr/bin/make' 'run'"
		);
	});

	test('parses editable Flutter run arguments without letting them replace the selected device', () => {
		expect(parseFlutterRunArguments('--flavor staging --dart-define="API_URL=https://example.test/v1"')).toEqual([
			'--flavor', 'staging', '--dart-define=API_URL=https://example.test/v1'
		]);
		expect(() => parseFlutterRunArguments('-d emulator-5554')).toThrow('Choose the target device from the AVD selector.');
		expect(() => parseFlutterRunArguments('--dart-define="missing-close')).toThrow('Close the quote in Run arguments.');
	});

	test('extracts tool versions from command output', () => {
		expect(parseToolVersion('Android Debug Bridge version 1.0.41\nVersion 35.0.2-12147458', /^Version\s+([^\s]+)/im)).toBe('35.0.2-12147458');
	});

	test('parses FVM cached SDKs for active-version controls', () => {
		expect(parseFvmVersions(JSON.stringify({ versions: [{ name: '3.50.0', directory: '/fvm/versions/3.50.0', flutterSdkVersion: '3.50.0', dartSdkVersion: '3.14.3', isSetup: true }] }))).toEqual([
			{ name: '3.50.0', directory: '/fvm/versions/3.50.0', flutterVersion: '3.50.0', dartVersion: '3.14.3', isSetup: true }
		]);
	});

	test('parses FVM releases for searchable version selection', () => {
		expect(parseFvmReleases(JSON.stringify({ versions: [
			{ version: '3.50.3', channel: 'stable', release_date: '2026-12-10T00:00:00Z' },
			{ version: '3.50.3', channel: 'stable', release_date: '2026-12-10T00:00:00Z' },
			{ version: '3.51.0-0.1.pre', channel: 'beta', release_date: '2026-12-12T00:00:00Z' }
		] }))).toEqual([
			{ version: '3.50.3', channel: 'stable', releaseDate: '2026-12-10T00:00:00Z' },
			{ version: '3.51.0-0.1.pre', channel: 'beta', releaseDate: '2026-12-12T00:00:00Z' }
		]);
	});

	test('reads Flutter and Dart constraints from a Flutter pubspec', () => {
		expect(parseFlutterPubspec([
			'name: sample_app',
			'environment:',
			'  sdk: ">=3.4.0 <4.0.0"',
			'  flutter: ^3.22.0',
			'flutter:',
			'  uses-material-design: true'
		].join('\n'))).toEqual({
			isFlutterProject: true,
			flutterConstraint: '^3.22.0',
			dartConstraint: '>=3.4.0 <4.0.0'
		});
	});

	test('detects Flutter SDK dependencies in packages without a root Flutter section', () => {
		expect(parseFlutterPubspec([
			'name: sample_package',
			'dependencies:',
			'  flutter:',
			'    sdk: flutter'
		].join('\n'))).toEqual({
			isFlutterProject: true,
			flutterConstraint: null,
			dartConstraint: null
		});
	});

	test('lists static Makefile targets and ignores assignments, recipes, and pattern rules', () => {
		const makefile = [
			'APP_NAME := sample',
			'.PHONY: run android-build',
			'run: deps',
			'android-build package: run',
			'run: other-dep',
			'%.o: %.c',
			'\techo recipe-target: ignored'
		].join('\n');
		expect(parseMakefileTargets(makefile)).toEqual(['run', 'android-build', 'package']);
	});

	test('matches common Dart version ranges and recommends newest compatible stable releases', () => {
		expect(matchesFlutterVersionConstraint('3.29.2', '^3.22.0')).toBe(true);
		expect(matchesFlutterVersionConstraint('4.0.0', '^3.22.0')).toBe(false);
		expect(matchesFlutterVersionConstraint('3.29.2', '>=3.20.0 <4.0.0')).toBe(true);
		expect(matchesFlutterVersionConstraint('3.29.2', 'latest')).toBeNull();
		expect(recommendFlutterVersions([
			{ version: '3.29.2', channel: 'stable' },
			{ version: '3.22.4', channel: 'stable' },
			{ version: '4.0.0', channel: 'stable' },
			{ version: '3.30.0-0.1.pre', channel: 'beta' }
		], '^3.22.0')).toEqual([
			{ version: '3.29.2', channel: 'stable' },
			{ version: '3.22.4', channel: 'stable' }
		]);
	});
});
