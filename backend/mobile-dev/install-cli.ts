import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ANDROID_AVD_API_OPTIONS, ANDROID_AVD_DEVICE_OPTIONS, getAndroidAvdLabel, getAndroidAvdName, type AndroidAvdSelection } from '$shared/types/mobile-dev';
import { getAndroidSystemImagePackage } from './system-images';
import { getMobileInstallRoot } from './config';
import { runFvmInstall } from './fvm';

type Component = 'java' | 'android-cli' | 'android-sdk' | 'android-avd' | 'fvm' | 'fvm-version';
let activeStaging: string | null = null;

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.once(signal, () => {
		if (activeStaging) rmSync(activeStaging, { recursive: true, force: true });
		process.exit(signal === 'SIGINT' ? 130 : 143);
	});
}

function log(line: string): void {
	process.stdout.write(`${line}\n`);
}

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

function mobileDir(): string {
	const root = process.argv[3] || getMobileInstallRoot();
	if (!root) throw new Error('Choose an install folder in Mobile Dev first.');
	return root;
}

function androidSdkPath(): string {
	const explicit = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
	if (explicit) return explicit;
	if (process.platform === 'darwin') return join(homedir(), 'Library', 'Android', 'sdk');
	if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
	return join(homedir(), 'Android', 'Sdk');
}

async function hashFile(path: string, algorithm: string): Promise<string> {
	const hash = createHash(algorithm);
	const reader = Bun.file(path).stream().getReader();
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			hash.update(value);
		}
	} finally {
		reader.releaseLock();
	}
	return hash.digest('hex');
}

async function download(url: string, target: string, expected: string, algorithm = 'sha256'): Promise<void> {
	const response = await fetch(url);
	if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${url}`);
	await Bun.write(target, response);
	const actual = await hashFile(target, algorithm);
	if (actual.toLowerCase() !== expected.toLowerCase()) {
		rmSync(target, { force: true });
		throw new Error(`${algorithm.toUpperCase()} verification failed for ${basename(target)}.`);
	}
}

async function extract(archive: string, destination: string): Promise<void> {
	mkdirSync(destination, { recursive: true });
	const proc = Bun.spawn(['tar', '-xf', archive, '-C', destination], {
		stdin: 'ignore',
		stdout: 'inherit',
		stderr: 'inherit'
	});
	if ((await proc.exited) !== 0) throw new Error(`Could not extract ${basename(archive)}.`);
}

async function jdkRelease(): Promise<{ url: string; sha256: string; version: string }> {
	const os = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
	const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x64' : null;
	if (!arch) throw new Error(`Temurin JDK 17 is not available for ${process.platform}/${process.arch}.`);
	const query = new URLSearchParams({ architecture: arch, heap_size: 'normal', image_type: 'jdk', jvm_impl: 'hotspot', os, vendor: 'eclipse', page_size: '1' });
	const response = await fetch(`https://api.adoptium.net/v3/assets/feature_releases/17/ga?${query}`);
	if (!response.ok) throw new Error(`Temurin release list unavailable (${response.status}).`);
	const releases = (await response.json()) as Array<{ version_data?: { semver?: string }; binaries?: Array<{ package?: { link?: string; checksum?: string } }> }>;
	const pkg = releases[0]?.binaries?.[0]?.package;
	if (!pkg?.link || !pkg.checksum) throw new Error('Temurin JDK 17 archive or SHA-256 was not published for this platform.');
	return { url: pkg.link, sha256: pkg.checksum, version: releases[0]?.version_data?.semver ?? '17' };
}

async function installJava(staging: string): Promise<void> {
	const release = await jdkRelease();
	const archive = join(staging, 'temurin-jdk');
	log(`Temurin JDK ${release.version} · SHA-256 check`);
	await download(release.url, archive, release.sha256);
	const unpacked = join(staging, 'unpacked-jdk');
	await extract(archive, unpacked);
	const source = readdirSync(unpacked).map((entry) => join(unpacked, entry)).find((path) => existsSync(path));
	if (!source) throw new Error('JDK archive extracted without a JDK directory.');
	const target = join(mobileDir(), 'jdk', '17');
	if (existsSync(target)) throw new Error(`JDK target already exists: ${target}`);
	mkdirSync(join(mobileDir(), 'jdk'), { recursive: true });
	renameSync(source, target);
	log(`JDK ${release.version} installed to ${target}`);
}

function androidCliPlatform(): string {
	if (process.platform === 'darwin' && process.arch === 'arm64') return 'darwin_arm64';
	if (process.platform === 'darwin' && process.arch === 'x64') return 'darwin_x86_64';
	if (process.platform === 'linux' && process.arch === 'arm64') return 'linux_arm64';
	if (process.platform === 'linux' && process.arch === 'x64') return 'linux_x86_64';
	if (process.platform === 'win32' && process.arch === 'x64') return 'windows_x86_64';
	throw new Error(`Android CLI install is not available for ${process.platform}/${process.arch}.`);
}

async function installAndroidCli(staging: string): Promise<void> {
	const platform = androidCliPlatform();
	const executable = process.platform === 'win32' ? 'android.exe' : 'android';
	const url = `https://dl.google.com/android/cli/latest/${platform}/${executable}`;
	const probe = await fetch(url, { method: 'HEAD' });
	const md5Base64 = probe.headers.get('x-goog-hash')?.match(/(?:^|,)\s*md5=([^,]+)/)?.[1];
	if (!probe.ok || !md5Base64) throw new Error('Google did not provide an Android CLI checksum; install paused.');
	const md5 = Buffer.from(md5Base64, 'base64').toString('hex');
	const tempBinary = join(staging, executable);
	log('Android CLI · Google-hosted MD5 check');
	await download(url, tempBinary, md5, 'md5');
	const target = join(mobileDir(), 'bin', executable);
	mkdirSync(join(mobileDir(), 'bin'), { recursive: true });
	if (existsSync(target)) throw new Error(`Android CLI target already exists: ${target}`);
	renameSync(tempBinary, target);
	if (process.platform !== 'win32') await Bun.spawn(['chmod', '755', target]).exited;
	log(`Android CLI installed to ${target}`);
}

async function installAndroidSdk(): Promise<void> {
	if (!process.argv.includes('--accept-licenses')) throw new Error('Accept the Android SDK licenses in Mobile Dev before installing packages.');
	const root = process.argv[3] || getMobileInstallRoot();
	const android = root ? join(root, 'bin', process.platform === 'win32' ? 'android.exe' : 'android') : '';
	const androidCommand = android && existsSync(android) ? android : Bun.which('android');
	const sdk = androidSdkPath();
	mkdirSync(sdk, { recursive: true });
	log(`Target Android SDK: ${sdk}`);
	const sdkmanagerPath = join(sdk, 'cmdline-tools', 'latest', 'bin', process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager');
	const sdkmanager = existsSync(sdkmanagerPath) ? sdkmanagerPath : Bun.which('sdkmanager');
	if (!androidCommand && !sdkmanager) throw new Error('Android SDK Command-line Tools were not found. Install the command-line tools first.');
	const packages = ['cmdline-tools/latest', 'platform-tools', 'emulator', 'platforms/android-37', 'build-tools/36.0.0'];
	const argv = androidCommand
		? [androidCommand, '--no-metrics', `--sdk=${sdk}`, 'sdk', 'install', ...packages]
		: [sdkmanager!, `--sdk_root=${sdk}`, 'cmdline-tools;latest', 'platform-tools', 'emulator', 'platforms;android-37', 'build-tools;36.0.0'];
	const proc = Bun.spawn(argv, { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' });
	proc.stdin.write(`${Array(32).fill('y').join('\n')}\n`);
	proc.stdin.end();
	if ((await proc.exited) !== 0) throw new Error('Android SDK package installation failed. Review Android CLI output.');
	log('Android SDK command-line tools, platform-tools, emulator, Android 17 Platform, and Build Tools installed.');
}

async function installAndroidAvd(): Promise<void> {
	if (!process.argv.includes('--accept-licenses')) throw new Error('Accept the Android SDK licenses in Mobile Dev before installing a virtual device.');
	const apiLevel = Number(process.argv[4]);
	const deviceId = process.argv[5];
	const api = ANDROID_AVD_API_OPTIONS.find((option) => option.apiLevel === apiLevel);
	const device = ANDROID_AVD_DEVICE_OPTIONS.find((option) => option.deviceId === deviceId);
	if (!api || !device) throw new Error('Choose a supported Android API and device profile in Mobile Dev.');
	const selection: AndroidAvdSelection = { apiLevel: api.apiLevel, deviceId: device.deviceId };
	const avdName = getAndroidAvdName(selection);
	const avdLabel = getAndroidAvdLabel(selection);
	const sdk = androidSdkPath();
	const sdkmanagerName = process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager';
	const avdmanagerName = process.platform === 'win32' ? 'avdmanager.bat' : 'avdmanager';
	const emulatorName = process.platform === 'win32' ? 'emulator.exe' : 'emulator';
	const sdkmanagerPath = join(sdk, 'cmdline-tools', 'latest', 'bin', sdkmanagerName);
	const avdmanagerPath = join(sdk, 'cmdline-tools', 'latest', 'bin', avdmanagerName);
	const emulatorPath = join(sdk, 'emulator', emulatorName);
	const sdkmanager = existsSync(sdkmanagerPath) ? sdkmanagerPath : Bun.which('sdkmanager');
	const avdmanager = existsSync(avdmanagerPath) ? avdmanagerPath : Bun.which('avdmanager');
	const emulator = existsSync(emulatorPath) ? emulatorPath : Bun.which('emulator');
	if (!sdkmanager || !avdmanager || !emulator) throw new Error('Install Android Command-line Tools and Android Emulator from the Android tab first.');

	const avdList = Bun.spawn([emulator, '-list-avds'], { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' });
	const [avdOutput, avdExitCode] = await Promise.all([new Response(avdList.stdout).text(), avdList.exited]);
	if (avdExitCode !== 0) throw new Error('Could not check existing Android virtual devices.');
	if (avdOutput.split(/\r?\n/).some((line) => line.trim() === avdName)) {
		throw new Error(`${avdName} already exists. Select it from the emulator list.`);
	}

	const { packagePath: systemImage } = await getAndroidSystemImagePackage(selection.apiLevel);
	const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
	log(`Downloading ${avdLabel} system image...`);
	const packageInstall = Bun.spawn([sdkmanager, `--sdk_root=${sdk}`, systemImage], {
		stdin: 'pipe', stdout: 'inherit', stderr: 'inherit', env
	});
	packageInstall.stdin.write(`${Array(32).fill('y').join('\n')}\n`);
	packageInstall.stdin.end();
	if ((await packageInstall.exited) !== 0) throw new Error('Android system image installation failed. Review Android CLI output.');

	log(`Creating ${avdName}...`);
	const avdCreate = Bun.spawn([
		avdmanager, 'create', 'avd', '-n', avdName,
		'-k', systemImage, '-d', selection.deviceId
	], { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit', env });
	avdCreate.stdin.write('no\n');
	avdCreate.stdin.end();
	if ((await avdCreate.exited) !== 0) throw new Error('Android virtual device creation failed. Review Android CLI output.');
	log(`${avdLabel} is ready in the emulator list.`);
}

function fvmAssetName(version: string): string {
	const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
	const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : null;
	if (!arch) throw new Error(`FVM is not available for ${process.platform}/${process.arch}.`);
	const extension = process.platform === 'win32' ? 'zip' : 'tar.gz';
	return `fvm-${version}-${platform}-${arch}.${extension}`;
}

function findBinary(root: string, name: string, depth = 0): string | null {
	if (depth > 4) return null;
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		const path = join(root, entry.name);
		if (entry.isFile() && entry.name === name) return path;
		if (entry.isDirectory()) {
			const found = findBinary(path, name, depth + 1);
			if (found) return found;
		}
	}
	return null;
}

async function installFvm(staging: string): Promise<void> {
	const root = mobileDir();
	const response = await fetch('https://api.github.com/repos/leoafarias/fvm/releases/latest', {
		headers: { accept: 'application/vnd.github+json', 'user-agent': 'Clopen-Mobile-Dev' }
	});
	if (!response.ok) throw new Error(`FVM release list unavailable (${response.status}).`);
	const release = (await response.json()) as {
		tag_name?: string;
		assets?: Array<{ name?: string; browser_download_url?: string; digest?: string | null }>;
	};
	const version = release.tag_name?.replace(/^v/, '') ?? '';
	const asset = release.assets?.find((item) => item.name === fvmAssetName(version));
	const sha256 = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1];
	if (!version || !asset?.browser_download_url || !sha256) {
		throw new Error('GitHub did not provide a verified FVM release asset for this platform.');
	}
	const archive = join(staging, basename(asset.name!));
	log(`FVM ${version} · SHA-256 check`);
	await download(asset.browser_download_url, archive, sha256);
	const unpacked = join(staging, 'fvm');
	await extract(archive, unpacked);
	const executable = process.platform === 'win32' ? 'fvm.exe' : 'fvm';
	const source = findBinary(unpacked, executable);
	if (!source) throw new Error('FVM archive did not contain the expected executable.');
	const target = join(root, 'bin', executable);
	if (existsSync(target)) throw new Error(`FVM target already exists: ${target}`);
	mkdirSync(join(root, 'bin'), { recursive: true });
	renameSync(source, target);
	if (process.platform !== 'win32') {
		const chmod = Bun.spawn(['chmod', '755', target]);
		if ((await chmod.exited) !== 0) throw new Error('Could not mark the FVM executable.');
	}
	log(`FVM ${version} installed to ${target}`);
}

async function installFvmVersion(): Promise<void> {
	const version = process.argv[4] ?? '';
	log(`Installing Flutter ${version} through FVM`);
	await runFvmInstall(version);
	log(`Flutter ${version} is cached in FVM.`);
}

async function main(): Promise<void> {
	const component = process.argv[2] as Component | undefined;
	const staging = mkdtempSync(join(tmpdir(), 'clopen-mobile-'));
	activeStaging = staging;
	try {
		switch (component) {
			case 'java': await installJava(staging); break;
			case 'android-cli': await installAndroidCli(staging); break;
			case 'android-sdk': await installAndroidSdk(); break;
			case 'android-avd': await installAndroidAvd(); break;
			case 'fvm': await installFvm(staging); break;
			case 'fvm-version': await installFvmVersion(); break;
			default: throw new Error('Unknown mobile tool install target.');
		}
	} finally {
		rmSync(staging, { recursive: true, force: true });
		activeStaging = null;
	}
}

if (import.meta.main) main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
