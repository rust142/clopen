import { PtyKitManager, type Session } from '@myrialabs/ptykit/core';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { FILTERED_NAMES } from '$backend/utils/env';
import { ws } from '$backend/utils/ws';
import type { MobileDevInspection } from '$shared/types/mobile-dev';
import { inspectMobileDev, getAndroidEmulatorTarget } from './service';
import { getMobileInstallRoot } from './config';
import { resolveFvmBinary } from './fvm';
import { resolveBinary } from '../utils/cli';

const MAX_OUTPUT_CHUNKS = 1_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
const SESSION_RETENTION_MS = 5 * 60_000;

type RunStatus = 'running' | 'stopping' | 'exited' | 'failed';
export type FlutterCommandAction = 'run' | 'doctor' | 'licenses' | 'clean' | 'pub-get' | 'analyze';
type RunInput = 'hot-reload' | 'hot-restart' | 'license-accept' | 'license-reject';

interface OutputChunk {
	sequence: number;
	data: string;
}

interface FlutterRunSession {
	id: string;
	ownerConnectionId: string;
	ownerUserId: string | null;
	projectId: string | null;
	action: FlutterCommandAction;
	avdName: string;
	command: string;
	session: Session;
	status: RunStatus;
	exitCode: number | null;
	chunks: OutputChunk[];
	nextSequence: number;
	outputBytes: number;
	retentionTimer: ReturnType<typeof setTimeout> | null;
}

const manager = new PtyKitManager({
	scrollback: MAX_OUTPUT_CHUNKS,
	idleTtl: null,
	retainExitedMs: SESSION_RETENTION_MS,
	outputCoalesceMs: 24,
	env: { sanitize: true, exclude: [...FILTERED_NAMES] }
});

const sessions = new Map<string, FlutterRunSession>();
let activeSessionId: string | null = null;
let startInProgress = false;

function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

function powerShellQuote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function buildFlutterRunCommand(executable: string, args: string[], windows = process.platform === 'win32'): string {
	if (windows) {
		return `& ${powerShellQuote(executable)} ${args.map(powerShellQuote).join(' ')}; $code = $LASTEXITCODE; exit $code`;
	}
	return `exec ${[executable, ...args].map(shellQuote).join(' ')}`;
}

function javaHome(inspection: MobileDevInspection): string | null {
	return inspection.java.path ? dirname(dirname(inspection.java.path)) : null;
}

function makeRunEnvironment(inspection: MobileDevInspection, executable: string, fvmBinary: string | null): Record<string, string> {
	const sdk = inspection.androidSdk.path;
	const java = javaHome(inspection);
	const pathEntries = [
		dirname(executable),
		...(inspection.androidCli.path ? [dirname(inspection.androidCli.path)] : []),
		...(java ? [join(java, 'bin')] : []),
		...(sdk
			? ['platform-tools', 'emulator', join('cmdline-tools', 'latest', 'bin')]
				.map((entry) => join(sdk, entry))
				.filter((path) => existsSync(path))
			: [])
	];
	const seen = new Set<string>();
	const mergedPath = [...pathEntries, ...(process.env.PATH || process.env.Path || '').split(delimiter)]
		.filter(Boolean)
		.filter((path) => {
			const key = process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.join(delimiter);
	const env: Record<string, string> = { PATH: mergedPath };
	if (java) env.JAVA_HOME = java;
	if (sdk) {
		env.ANDROID_HOME = sdk;
		env.ANDROID_SDK_ROOT = sdk;
	}
	const root = getMobileInstallRoot();
	const managedFvm = root ? join(root, 'bin', process.platform === 'win32' ? 'fvm.exe' : 'fvm') : null;
	if (root && fvmBinary && managedFvm && resolve(fvmBinary) === resolve(managedFvm)) {
		env.FVM_CACHE_PATH = join(root, 'fvm-cache');
	}
	return env;
}

function ownsSession(session: FlutterRunSession, connectionId: string, userId: string | null): boolean {
	return session.ownerUserId ? session.ownerUserId === userId : session.ownerConnectionId === connectionId;
}

function getOwnedSession(sessionId: string, connectionId: string, userId: string | null): FlutterRunSession {
	const session = sessions.get(sessionId);
	if (!session || !ownsSession(session, connectionId, userId)) throw new Error('Flutter run session was not found.');
	return session;
}

function appendOutput(session: FlutterRunSession, data: string): void {
	let chunk = data;
	if (chunk.length > MAX_OUTPUT_BYTES) chunk = chunk.slice(-MAX_OUTPUT_BYTES);
	session.chunks.push({ sequence: session.nextSequence++, data: chunk });
	session.outputBytes += chunk.length;
	while (session.chunks.length > MAX_OUTPUT_CHUNKS || session.outputBytes > MAX_OUTPUT_BYTES) {
		const removed = session.chunks.shift();
		if (!removed) break;
		session.outputBytes -= removed.data.length;
	}
}

function finishSession(session: FlutterRunSession, exitCode: number): void {
	if (session.status !== 'stopping') session.status = exitCode === 0 ? 'exited' : 'failed';
	else session.status = 'exited';
	session.exitCode = exitCode;
	if (activeSessionId === session.id) activeSessionId = null;
	if (session.retentionTimer) clearTimeout(session.retentionTimer);
	session.retentionTimer = setTimeout(() => sessions.delete(session.id), SESSION_RETENTION_MS);
	session.retentionTimer.unref?.();
}

export async function startFlutterRun(options: {
	projectId: string | null;
	projectPath: string;
	avdName: string;
	connectionId: string;
	userId: string | null;
}): Promise<{ sessionId: string; command: string }> {
	return startFlutterCommand('run', options);
}

export async function startFlutterTool(action: Exclude<FlutterCommandAction, 'run'>, options: {
	projectId: string | null;
	projectPath: string;
	connectionId: string;
	userId: string | null;
}): Promise<{ sessionId: string; command: string }> {
	return startFlutterCommand(action, options);
}

async function startFlutterCommand(action: FlutterCommandAction, options: {
	projectId: string | null;
	projectPath: string;
	avdName?: string;
	connectionId: string;
	userId: string | null;
}): Promise<{ sessionId: string; command: string }> {
	if (startInProgress) throw new Error('A Flutter run is already starting.');
	if (activeSessionId && ['running', 'stopping'].includes(sessions.get(activeSessionId)?.status ?? '')) {
		throw new Error('A Flutter command is already active. Stop it before starting another.');
	}
	startInProgress = true;
	try {
		const avd = action === 'run' && options.avdName ? await getAndroidEmulatorTarget(options.avdName) : null;
		if (action === 'run' && !avd?.ready) throw new Error('Start the selected emulator and wait until Android is ready.');
		const fvmBinary = resolveFvmBinary();
		const flutterBinary = resolveBinary('flutter');
		const executable = fvmBinary ?? flutterBinary;
		if (!executable) throw new Error('Install FVM or Flutter before running Flutter commands.');
		const flutterArgs = action === 'run'
			? ['run', '-d', avd!.serial]
			: action === 'doctor'
				? ['doctor', '-v']
				: action === 'licenses'
					? ['doctor', '--android-licenses']
					: action === 'pub-get'
						? ['pub', 'get']
						: [action];
		const args = fvmBinary ? ['flutter', ...flutterArgs] : flutterArgs;
		const command = `${fvmBinary ? 'fvm' : 'flutter'} ${args.join(' ')}`;
		const id = crypto.randomUUID();
		const session = await manager.createSession({
			sessionId: id,
			namespace: `mobile-dev:${options.projectId ?? options.connectionId}`,
			cwd: options.projectPath,
			cols: 120,
			rows: 32,
			env: makeRunEnvironment(await inspectMobileDev(), executable, fvmBinary)
		});
		const record: FlutterRunSession = {
			id,
			ownerConnectionId: options.connectionId,
			ownerUserId: options.userId,
			projectId: options.projectId,
			action,
			avdName: options.avdName ?? '',
			command,
			session,
			status: 'running',
			exitCode: null,
			chunks: [],
			nextSequence: 1,
			outputBytes: 0,
			retentionTimer: null
		};
		sessions.set(id, record);
		activeSessionId = id;
		session.addDataListener((data) => appendOutput(record, data));
		session.addExitListener((event) => finishSession(record, event.exitCode));
		if (session.status === 'exited') finishSession(record, session.exitCode ?? 1);
		else if (!session.write(`${buildFlutterRunCommand(executable, args)}\r`)) {
			manager.killSession(id, 'SIGTERM');
			finishSession(record, -1);
			throw new Error('Could not start Flutter in the project terminal.');
		}
		return { sessionId: id, command };
	} finally {
		startInProgress = false;
	}
}

export function getFlutterRunStatus(sessionId: string, connectionId: string, userId: string | null, after: number) {
	const session = getOwnedSession(sessionId, connectionId, userId);
	return sessionSnapshot(session, after);
}

function sessionSnapshot(session: FlutterRunSession, after: number) {
	const cursor = Math.max(0, Math.floor(after));
	const firstSequence = session.chunks[0]?.sequence ?? session.nextSequence;
	return {
		sessionId: session.id,
		action: session.action,
		status: session.status,
		command: session.command,
		exitCode: session.exitCode,
		output: session.chunks.filter((chunk) => chunk.sequence > cursor),
		nextSequence: session.nextSequence - 1,
		truncated: cursor < firstSequence - 1
	};
}

export function getCurrentFlutterRun(connectionId: string, userId: string | null) {
	if (!activeSessionId) return null;
	const session = sessions.get(activeSessionId);
	if (!session || !ownsSession(session, connectionId, userId)) return null;
	return sessionSnapshot(session, 0);
}

export function sendFlutterRunInput(sessionId: string, connectionId: string, userId: string | null, input: RunInput): boolean {
	const session = getOwnedSession(sessionId, connectionId, userId);
	if (session.status !== 'running') return false;
	if (input === 'license-accept' || input === 'license-reject') {
		if (session.action !== 'licenses') return false;
		return session.session.write(input === 'license-accept' ? 'y\r' : 'n\r');
	}
	if (session.action !== 'run') return false;
	return session.session.write(input === 'hot-reload' ? 'r' : 'R');
}

export function stopFlutterRun(sessionId: string, connectionId: string, userId: string | null): boolean {
	const session = getOwnedSession(sessionId, connectionId, userId);
	if (session.status !== 'running') return false;
	session.status = 'stopping';
	session.session.cancel();
	const timer = setTimeout(() => {
		if (session.status === 'stopping') {
			manager.killSession(session.id, 'SIGTERM');
			finishSession(session, -1);
		}
	}, 2_500);
	timer.unref?.();
	return true;
}
