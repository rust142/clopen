import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { MobileFlutterProjectScan } from '$shared/types/mobile-dev';

const MAX_PUBSPEC_BYTES = 256 * 1024;

function parseScalar(value: string): string | null {
	const withoutComment = value.replace(/\s+#.*$/, '').trim();
	if (!withoutComment) return null;
	const quoted = withoutComment.match(/^(?:"([^"]*)"|'([^']*)')$/);
	return quoted ? quoted[1] ?? quoted[2] ?? null : withoutComment;
}

function readEnvironmentConstraint(source: string, key: 'flutter' | 'sdk'): string | null {
	let inEnvironment = false;
	for (const line of source.split(/\r?\n/)) {
		if (!inEnvironment) {
			if (/^environment:\s*(?:#.*)?$/.test(line)) inEnvironment = true;
			continue;
		}
		if (line && !/^\s/.test(line)) break;
		const match = line.match(new RegExp(`^ {2}${key}:\\s*(.*?)\\s*$`));
		if (match) return parseScalar(match[1]);
	}
	return null;
}

function hasFlutterSdkDependency(source: string): boolean {
	let section = '';
	let inFlutterDependency = false;
	for (const line of source.split(/\r?\n/)) {
		const topLevel = line.match(/^([A-Za-z_][\w-]*):\s*(?:#.*)?$/);
		if (topLevel) {
			section = topLevel[1];
			inFlutterDependency = false;
			continue;
		}
		if (section !== 'dependencies' && section !== 'dev_dependencies') continue;
		if (/^ {2}flutter:\s*(?:#.*)?$/.test(line)) {
			inFlutterDependency = true;
			continue;
		}
		if (inFlutterDependency && /^ {2}\S/.test(line)) inFlutterDependency = false;
		if (inFlutterDependency && /^ {4}sdk:\s*flutter\s*(?:#.*)?$/.test(line)) return true;
	}
	return false;
}

export function parseFlutterPubspec(source: string): Pick<MobileFlutterProjectScan, 'isFlutterProject' | 'flutterConstraint' | 'dartConstraint'> {
	const isFlutterProject = /^flutter:\s*(?:#.*)?$/m.test(source) || hasFlutterSdkDependency(source);
	return {
		isFlutterProject,
		flutterConstraint: readEnvironmentConstraint(source, 'flutter'),
		dartConstraint: readEnvironmentConstraint(source, 'sdk')
	};
}

export async function scanFlutterProject(
	projectId: string | null,
	projectName: string,
	root: string
): Promise<MobileFlutterProjectScan> {
	const pubspecPath = join(root, 'pubspec.yaml');
	let source: string;
	try {
		const info = await stat(pubspecPath);
		if (!info.isFile()) throw new Error('pubspec.yaml is not a file.');
		if (info.size > MAX_PUBSPEC_BYTES) throw new Error('pubspec.yaml exceeds 256 KB.');
		source = await readFile(pubspecPath, 'utf8');
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
			return { projectId, projectName, isFlutterProject: false, flutterConstraint: null, dartConstraint: null };
		}
		throw error;
	}
	return { projectId, projectName, ...parseFlutterPubspec(source) };
}
