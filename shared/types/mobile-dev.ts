export interface MobileDevToolStatus {
	installed: boolean;
	version: string | null;
	path: string | null;
}

export interface MobileDevInspection {
	installRoot: string | null;
	flutter: MobileDevToolStatus & { dartVersion: string | null };
	androidCli: MobileDevToolStatus;
	androidStudio: MobileDevToolStatus;
	androidSdk: MobileDevToolStatus & { platforms: string[]; buildTools: string[] };
	adb: MobileDevToolStatus;
	emulator: MobileDevToolStatus & { avds: string[] };
	java: MobileDevToolStatus;
	devices: Array<{ serial: string; status: string; model: string | null; emulator: boolean }>;
}

export interface MobileFvmVersion {
	name: string;
	flutterVersion: string;
	dartVersion: string | null;
	directory: string;
	isSetup: boolean;
}

export interface MobileFvmRelease {
	version: string;
	channel: string;
	releaseDate: string | null;
}

export interface MobileFvmState {
	installed: boolean;
	path: string | null;
	cachePath: string | null;
	globalVersion: string | null;
	versions: MobileFvmVersion[];
	availableVersions: MobileFvmRelease[];
}

export interface MobileFlutterProjectScan {
	projectId: string | null;
	projectName: string;
	isFlutterProject: boolean;
	flutterConstraint: string | null;
	dartConstraint: string | null;
	makeTargets: string[];
}

export interface MobileDevEnvironmentStatus {
	supported: boolean;
	configured: boolean;
	canConfigure: boolean;
	target: string | null;
	missingEntries: string[];
}

export type MobileFlutterRunStatus = 'running' | 'stopping' | 'exited' | 'failed';
export type MobileFlutterCommandAction = 'run' | 'doctor' | 'licenses' | 'clean' | 'pub-get' | 'analyze';

export interface MobileFlutterRunOutput {
	sequence: number;
	data: string;
}

export interface MobileFlutterRunSnapshot {
	sessionId: string;
	action: MobileFlutterCommandAction;
	status: MobileFlutterRunStatus;
	command: string;
	exitCode: number | null;
	output: MobileFlutterRunOutput[];
	nextSequence: number;
	truncated: boolean;
}

export interface MobileFvmVersion {
	name: string;
	flutterVersion: string;
	dartVersion: string | null;
	directory: string;
	isSetup: boolean;
}

export interface MobileFvmState {
	installed: boolean;
	path: string | null;
	cachePath: string | null;
	globalVersion: string | null;
	versions: MobileFvmVersion[];
}
