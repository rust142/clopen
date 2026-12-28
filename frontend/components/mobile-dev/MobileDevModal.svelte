<script lang="ts">
	import { onMount } from 'svelte';
	import { cubicOut } from 'svelte/easing';
	import { scale } from 'svelte/transition';
	import Icon from '$frontend/components/common/display/Icon.svelte';
	import PathBrowser from '$frontend/components/common/form/PathBrowser.svelte';
	import Dialog from '$frontend/components/common/overlay/Dialog.svelte';
	import Modal from '$frontend/components/common/overlay/Modal.svelte';
	import ToolInstallCard from '$frontend/components/settings/stack/ToolInstallCard.svelte';
	import ws from '$frontend/utils/ws';
	import { projectState } from '$frontend/stores/core/projects.svelte';
	import { mobileDevState, setMobileDevProjectTarget } from '$frontend/stores/features/mobile-dev.svelte';
	import { cleanTerminalOutput, processAnsiCodes } from '$frontend/utils/terminal-formatter';
	import { anchoredPopover } from '$frontend/utils/anchored-popover';
	import { logicallyContains, portal } from '$frontend/utils/portal';
	import { ANDROID_AVD_API_OPTIONS, ANDROID_AVD_DEVICE_OPTIONS, DEFAULT_ANDROID_AVD, getAndroidAvdLabel, getAndroidAvdName, type AndroidAvdSelection } from '$shared/types/mobile-dev';
	import type {
		MobileDevEnvironmentStatus,
		MobileDevEnvironmentTarget,
		MobileDevInspection,
		MobileFlutterCommandAction,
		MobileFlutterProjectScan,
		MobileFlutterRunStatus,
		MobileFvmState
	} from '$shared/types/mobile-dev';
	import { matchesFlutterVersionConstraint, recommendFlutterVersions } from '$shared/utils/flutter-version-constraint';

	interface Props {
		isOpen: boolean;
		onClose: () => void;
	}

	let { isOpen = $bindable(), onClose }: Props = $props();
	let activeTab = $state<'run' | 'flutter' | 'android'>('run');
	let inspection = $state<MobileDevInspection | null>(null);
	let fvmState = $state<MobileFvmState | null>(null);
	let androidEnvironmentStatus = $state<MobileDevEnvironmentStatus | null>(null);
	let fvmPathStatus = $state<MobileDevEnvironmentStatus | null>(null);
	let flutterPathStatus = $state<MobileDevEnvironmentStatus | null>(null);
	let projectScan = $state<MobileFlutterProjectScan | null>(null);
	let selectedProjectId = $state('');
	let projectScanPath = $state('');
	let runArguments = $state('');
	let selectedMakeTarget = $state('');
	let selectedAvd = $state('');
	let selectedAndroidApiLevel = $state<AndroidAvdSelection['apiLevel']>(DEFAULT_ANDROID_AVD.apiLevel);
	let selectedAndroidDeviceId = $state<AndroidAvdSelection['deviceId']>(DEFAULT_ANDROID_AVD.deviceId);
	let isInstallingAndroidAvd = $state(false);
	let androidAvdDownloadSize = $state<{ apiLevel: AndroidAvdSelection['apiLevel']; abi: 'arm64-v8a' | 'x86_64'; bytes: number } | null>(null);
	let isLoadingAndroidAvdSize = $state(false);
	let androidAvdSizeError = $state('');
	let androidAvdSizeRequest = 0;
	let emulatorStatus = $state({ running: false, ready: false });
	let emulatorStatusKnown = $state(false);
	let emulatorStatusCheckFailed = $state(false);
	let flutterRunSessionId = $state<string | null>(null);
	let flutterRunAction = $state<MobileFlutterCommandAction | null>(null);
	let flutterRunStatus = $state<MobileFlutterRunStatus | null>(null);
	let flutterRunCommand = $state('');
	let flutterRunOutput = $state<string[]>([]);
	let flutterRunError = $state('');
	let flutterRunCursor = $state(0);
	let isLoading = $state(false);
	let isLoadingFvm = $state(false);
	let isScanningProject = $state(false);
	let isLoadingEnvironment = $state(false);
	let isAddingEnvironment = $state<MobileDevEnvironmentTarget | null>(null);
	let environmentAddedTarget = $state<MobileDevEnvironmentTarget | null>(null);
	let isLaunching = $state(false);
	let isStoppingEmulator = $state(false);
	let isStartingFlutterRun = $state(false);
	let isSendingFlutterRunInput = $state(false);
	let error = $state('');
	let notice = $state('');
	let projectScanError = $state('');
	let environmentError = $state('');
	let environmentErrorTarget = $state<MobileDevEnvironmentTarget | null>(null);
	let androidLicensesAccepted = $state(false);
	let installRoot = $state<string | null>(null);
	let projectPathPickerOpen = $state(false);
	let flutterVersionToInstall = $state('stable');
	let fvmReleaseMenuOpen = $state(false);
	let fvmReleaseFocusAfterSelection = false;
	let fvmReleasePickerRoot = $state<HTMLDivElement | null>(null);
	let fvmReleaseInput = $state<HTMLInputElement | null>(null);
	let selectedGlobalVersion = $state('');
	let installedFlutterCardExpanded = $state(true);
	let removeFlutterVersionConfirmOpen = $state(false);
	let isRemovingFvmVersion = $state(false);
	let isSwitchingFvmVersion = $state(false);
	let fvmError = $state('');
	let fvmInstallSessionId = $state<string | null>(null);
	let fvmInstallStatus = $state<'idle' | 'running' | 'success' | 'failed' | 'cancelled'>('idle');
	let fvmInstallLines = $state<string[]>([]);
	let request = 0;
	let projectScanRequest = 0;
	let emulatorStatusRequest = 0;
	let launchRequest = 0;
	let flutterRunPollRequest = 0;
	const emulatorReadyTimeoutMs = 120_000;
	const emulatorPollIntervalMs = 2_000;
	const scannableProjects = $derived(projectState.projects.filter((project) => project.kind !== 'home' && !project.missing));
	const selectedProjectPath = $derived(
		(projectState.currentProject?.id === selectedProjectId ? projectState.currentProject.path : null) ??
		projectState.projects.find((project) => project.id === selectedProjectId)?.path ??
		projectState.currentProject?.path ??
		''
	);
	const selectedFolderName = $derived.by(() => {
		const selectedPath = projectScanPath.replace(/\\/g, '/').replace(/\/+$/, '');
		if (!selectedPath) return '';
		const candidates = [
			...projectState.projects.filter((project) => !project.missing),
			...(projectState.currentProject ? [projectState.currentProject] : [])
		].map((project) => ({
			name: project.name,
			path: project.path.replace(/\\/g, '/').replace(/\/+$/, '')
		}));
		const insensitive = /^[A-Za-z]:/.test(selectedPath);
		const normalize = (path: string) => insensitive ? path.toLowerCase() : path;
		const owner = candidates
			.filter(({ path }) => {
				const root = normalize(path);
				const target = normalize(selectedPath);
				return target === root || target.startsWith(`${root}/`);
			})
			.sort((left, right) => right.path.length - left.path.length)[0];
		if (owner) {
			const relativePath = selectedPath.slice(owner.path.length).replace(/^\/+/, '');
			return relativePath ? `${owner.name} > ${relativePath.split('/').join(' > ')}` : owner.name;
		}
		const parts = selectedPath.split('/').filter(Boolean);
		return parts.length > 1 ? `${parts.at(-2)} > ${parts.at(-1)}` : parts[0] ?? selectedPath;
	});
	const recommendedFlutterReleases = $derived.by(() => {
		if (!projectScan?.isFlutterProject || !fvmState) return [];
		return recommendFlutterVersions(fvmState.availableVersions, projectScan.flutterConstraint);
	});
	const fvmReleaseOptions = $derived.by(() => {
		const releases = fvmState?.availableVersions ?? [];
		const query = flutterVersionToInstall.trim().toLowerCase();
		if (!query) return releases;
		return releases.filter((release) => `${release.version} ${release.channel} ${release.releaseDate ?? ''}`.toLowerCase().includes(query));
	});
	const selectedInstalledFlutterVersion = $derived(
		fvmState?.versions.find((version) => version.name === selectedGlobalVersion) ?? null
	);
	const projectConstraintSupported = $derived(
		!projectScan?.flutterConstraint || matchesFlutterVersionConstraint('0.0.0', projectScan.flutterConstraint) !== null
	);
	const canRunFlutterProject = $derived(Boolean(
		projectScan?.isFlutterProject && selectedAvd && emulatorStatus.ready && (
			selectedMakeTarget
				? projectScan.makeTargets.includes(selectedMakeTarget)
				: fvmState?.installed || inspection?.flutter.installed
		)
	));
	const runCommandPreview = $derived(
		selectedMakeTarget
			? `make ${selectedMakeTarget}`
			: `${fvmState?.installed ? 'fvm flutter' : 'flutter'} run -d ${selectedAvd}${runArguments.trim() ? ` ${runArguments.trim()}` : ''}`
	);
	const flutterDevToolsUrl = $derived.by(() => {
		if (flutterRunAction !== 'run' || flutterRunStatus !== 'running') return null;
		const match = cleanTerminalOutput(flutterRunOutput.join('')).match(
			/Flutter DevTools debugger and profiler[\s\S]{0,240}?available at:\s*(https?:\/\/[^\s]+)/i
		);
		const candidate = match?.[1]?.replace(/[),.;]+$/, '');
		if (!candidate) return null;
		try {
			const url = new URL(candidate);
			if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.searchParams.has('uri')) return null;
			return url.toString();
		} catch {
			return null;
		}
	});
	const canRunFlutterTools = $derived(Boolean(
		projectScan?.isFlutterProject && (fvmState?.installed || inspection?.flutter.installed)
	));
	const canInstallAndroidSdk = $derived(Boolean(androidLicensesAccepted && inspection?.androidCli.installed));
	const canCreateAndroidAvd = $derived(Boolean(inspection?.androidCli.installed && inspection?.emulator.installed));
	const canInstallAndroidAvd = $derived(Boolean(
		androidLicensesAccepted && canCreateAndroidAvd && androidAvdDownloadSize?.apiLevel === selectedAndroidApiLevel
	));
	const selectedAndroidAvd = $derived({ apiLevel: selectedAndroidApiLevel, deviceId: selectedAndroidDeviceId });
	const selectedAndroidAvdName = $derived(getAndroidAvdName(selectedAndroidAvd));
	const selectedAndroidAvdLabel = $derived(getAndroidAvdLabel(selectedAndroidAvd));
	const selectedAndroidAvdMatches = $derived(
		inspection?.emulator.avdProfiles.filter((profile) => profile.deviceId === selectedAndroidDeviceId && profile.apiLevel === selectedAndroidApiLevel) ?? []
	);
	const selectedAndroidAvdInstalled = $derived(selectedAndroidAvdMatches.length > 0);
	const selectedAndroidAvdRunSelected = $derived(selectedAndroidAvdMatches.some((profile) => profile.name === selectedAvd));
	const closeFvmReleasePicker = (): void => {
		fvmReleaseMenuOpen = false;
	};
	const onFvmReleasePointerDown = (event: PointerEvent): void => {
		if (!fvmReleaseMenuOpen || !fvmReleasePickerRoot) return;
		if (!logicallyContains(fvmReleasePickerRoot, event.target as Node | null)) closeFvmReleasePicker();
	};
	const selectFvmRelease = (version: string): void => {
		flutterVersionToInstall = version;
		closeFvmReleasePicker();
		if (document.activeElement !== fvmReleaseInput) {
			fvmReleaseFocusAfterSelection = true;
			fvmReleaseInput?.focus();
		}
	};
	const formatAndroidDownloadSize = (bytes: number): string => {
		const gibibytes = bytes / 1024 ** 3;
		if (gibibytes >= 1) return `${gibibytes.toFixed(1)} GiB`;
		return `${Math.round(bytes / 1024 ** 2)} MiB`;
	};

	const refreshAndroidAvdDownloadSize = async (apiLevel: AndroidAvdSelection['apiLevel'] = selectedAndroidApiLevel): Promise<void> => {
		const currentRequest = ++androidAvdSizeRequest;
		androidAvdDownloadSize = null;
		androidAvdSizeError = '';
		if (!canCreateAndroidAvd) {
			isLoadingAndroidAvdSize = false;
			return;
		}
		isLoadingAndroidAvdSize = true;
		try {
			const result = await ws.http('mobile-dev:avd-download-size', { apiLevel });
			if (currentRequest !== androidAvdSizeRequest) return;
			androidAvdDownloadSize = { apiLevel, abi: result.abi, bytes: result.downloadSizeBytes };
		} catch {
			if (currentRequest === androidAvdSizeRequest) androidAvdSizeError = 'Could not read the image size. Check your connection and try again.';
		} finally {
			if (currentRequest === androidAvdSizeRequest) isLoadingAndroidAvdSize = false;
		}
	};

	$effect(() => {
		if (!isOpen || activeTab !== 'flutter') closeFvmReleasePicker();
	});
	const syncAndroidAvdProfile = (avdName: string): void => {
		const profile = inspection?.emulator.avdProfiles.find((entry) => entry.name === avdName);
		if (!profile || profile.deviceId === null || profile.apiLevel === null) return;
		const device = ANDROID_AVD_DEVICE_OPTIONS.find((option) => option.deviceId === profile.deviceId);
		const version = ANDROID_AVD_API_OPTIONS.find((option) => option.apiLevel === profile.apiLevel);
		if (!device || !version) return;
		selectedAndroidDeviceId = device.deviceId;
		selectedAndroidApiLevel = version.apiLevel;
		if (activeTab === 'android') void refreshAndroidAvdDownloadSize(version.apiLevel);
	};
	const androidSdkReady = $derived(
		Boolean(
			inspection?.androidSdk.installed &&
			inspection.adb.installed &&
			inspection.emulator.installed &&
			inspection.androidCli.installed &&
			inspection.androidSdk.platforms.some((name) => name === 'android-37' || name.startsWith('android-37.')) &&
			inspection.androidSdk.buildTools.includes('36.0.0')
		)
	);
	function normalizeEnvironmentPath(path: string): string {
		const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
		return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized || '/';
	}
	function environmentPathDirectory(path: string): string {
		const normalized = path.replace(/\\/g, '/');
		const separator = normalized.lastIndexOf('/');
		return separator < 0 ? normalized : separator === 0 ? '/' : normalized.slice(0, separator);
	}
	function hasMissingEnvironmentPath(path: string, missingEntries: string[]): boolean {
		const expected = normalizeEnvironmentPath(path);
		return missingEntries.some((entry) => entry.startsWith('PATH: ') && normalizeEnvironmentPath(entry.slice('PATH: '.length)) === expected);
	}
	function isEnvironmentPathWithin(path: string, root: string): boolean {
		const normalizedPath = normalizeEnvironmentPath(path);
		const normalizedRoot = normalizeEnvironmentPath(root);
		const rootPrefix = normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`;
		return normalizedPath === normalizedRoot || normalizedPath.startsWith(rootPrefix);
	}
	const androidEnvironmentPath = $derived.by(() => {
		const candidates = [
			{ label: 'Android SDK', path: inspection?.androidSdk.path ?? null },
			{ label: 'Android Command-line Tools', path: inspection?.androidCli.path ?? null },
			{ label: 'Android Platform Tools', path: inspection?.adb.path ?? null },
			{ label: 'Android Emulator', path: inspection?.emulator.path ?? null }
		];
		return candidates.find((entry) => entry.path) ?? null;
	});
	const androidEnvironmentPathConfigured = $derived.by(() => {
		const status = androidEnvironmentStatus;
		if (!status) return false;
		const sdkPath = inspection?.androidSdk.path ?? null;
		const toolDirectories = [inspection?.androidCli.path, inspection?.adb.path, inspection?.emulator.path]
			.filter((path): path is string => typeof path === 'string' && path.length > 0)
			.map(environmentPathDirectory)
			.map(normalizeEnvironmentPath);
		const hasMissingAndroidPath = status.missingEntries.some((entry) => {
			if (!entry.startsWith('PATH: ')) return false;
			const path = entry.slice('PATH: '.length);
			return (sdkPath !== null && isEnvironmentPathWithin(path, sdkPath)) || toolDirectories.includes(normalizeEnvironmentPath(path));
		});
		return !status.missingEntries.includes('ANDROID_HOME') && !hasMissingAndroidPath;
	});
	const javaEnvironmentPathConfigured = $derived.by(() => {
		const status = androidEnvironmentStatus;
		const javaPath = inspection?.java.path;
		if (!status) return false;
		if (!javaPath) return !status.missingEntries.includes('JAVA_HOME');
		return !status.missingEntries.includes('JAVA_HOME') && !hasMissingEnvironmentPath(environmentPathDirectory(javaPath), status.missingEntries);
	});

	async function refresh(): Promise<void> {
		const currentRequest = ++request;
		isLoading = true;
		error = '';
		notice = '';
		try {
			const result = await ws.http('mobile-dev:inspect', {});
			if (currentRequest !== request) return;
			inspection = result;
			installRoot = result.installRoot;
			mobileDevState.emulatorRunning = result.devices.some((device) => device.emulator && device.status === 'device');
			if (!result.emulator.avds.includes(selectedAvd)) {
				selectedAvd = result.emulator.avds[0] ?? '';
				emulatorStatusKnown = false;
				emulatorStatusCheckFailed = false;
			}
			if (activeTab !== 'android') syncAndroidAvdProfile(selectedAvd);
			setMobileDevProjectTarget(mobileDevState.projectTarget.projectId, mobileDevState.projectTarget.folderPath, selectedAvd);
			if (activeTab === 'android' && result.androidCli.installed && result.emulator.installed) {
				void refreshAndroidAvdDownloadSize(selectedAndroidApiLevel);
			}
			void refreshEmulatorStatus(selectedAvd);
		} catch (cause) {
			if (currentRequest === request) error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			if (currentRequest === request) isLoading = false;
		}
	}

	async function refreshEmulatorStatus(avdName = selectedAvd): Promise<{ running: boolean; ready: boolean } | null> {
		const currentRequest = ++emulatorStatusRequest;
		if (!avdName) {
			emulatorStatus = { running: false, ready: false };
			emulatorStatusKnown = true;
			emulatorStatusCheckFailed = false;
			mobileDevState.emulatorReady = false;
			return emulatorStatus;
		}
		emulatorStatusCheckFailed = false;
		try {
			const status = await ws.http('mobile-dev:emulator-status', { avdName });
			if (currentRequest === emulatorStatusRequest && avdName === selectedAvd) {
				emulatorStatus = status;
				emulatorStatusKnown = true;
				emulatorStatusCheckFailed = false;
				mobileDevState.emulatorReady = status.ready;
				if (status.running) mobileDevState.emulatorRunning = true;
				else void refreshAnyEmulatorStatus();
				return status;
			}
			return null;
		} catch {
			if (currentRequest === emulatorStatusRequest) {
				emulatorStatusKnown = false;
				emulatorStatusCheckFailed = true;
				mobileDevState.emulatorReady = false;
			}
			return null;
		}
	}

	async function refreshAnyEmulatorStatus(): Promise<void> {
		try {
			const status = await ws.http('mobile-dev:emulator-running', {});
			mobileDevState.emulatorRunning = status.running;
		} catch {
			// Keep the last known activity state if the mobile probe is unavailable.
		}
	}

	const selectAvd = (avdName: string): void => {
		selectedAvd = avdName;
		emulatorStatusKnown = false;
		emulatorStatusCheckFailed = false;
		syncAndroidAvdProfile(avdName);
		setMobileDevProjectTarget(
			mobileDevState.projectTarget.projectId,
			mobileDevState.projectTarget.folderPath,
			avdName,
			runArguments,
			selectedMakeTarget
		);
		void refreshEmulatorStatus(avdName);
	};

	async function refreshFvm(): Promise<void> {
		isLoadingFvm = true;
		fvmError = '';
		try {
			const result = await ws.http('mobile-dev:fvm-state', {});
			fvmState = result;
			if (!result.versions.some((version) => version.name === selectedGlobalVersion)) {
				selectedGlobalVersion = result.globalVersion && result.versions.some((version) => version.name === result.globalVersion)
					? result.globalVersion
					: result.versions[0]?.name ?? '';
			}
		} catch (cause) {
			fvmError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isLoadingFvm = false;
		}
	}

	async function refreshEnvironment(): Promise<void> {
		isLoadingEnvironment = true;
		environmentError = '';
		environmentErrorTarget = null;
		environmentAddedTarget = null;
		try {
			const [androidStatus, fvmStatus, flutterStatus] = await Promise.all([
				ws.http('mobile-dev:environment-status', { target: 'android' }),
				ws.http('mobile-dev:environment-status', { target: 'fvm' }),
				ws.http('mobile-dev:environment-status', { target: 'flutter' })
			]);
			androidEnvironmentStatus = androidStatus;
			fvmPathStatus = fvmStatus;
			flutterPathStatus = flutterStatus;
		} catch (cause) {
			environmentError = cause instanceof Error ? cause.message : String(cause);
			environmentErrorTarget = 'all';
		} finally {
			isLoadingEnvironment = false;
		}
	}

	async function addEnvironmentToPath(target: Exclude<MobileDevEnvironmentTarget, 'all'>): Promise<void> {
		let status: MobileDevEnvironmentStatus | null = null;
		if (target === 'android') status = androidEnvironmentStatus;
		else if (target === 'fvm') status = fvmPathStatus;
		else status = flutterPathStatus;
		if (isAddingEnvironment || status?.configured || !status?.canConfigure) return;
		isAddingEnvironment = target;
		environmentError = '';
		environmentErrorTarget = null;
		try {
			const updated = await ws.http('mobile-dev:add-to-path', { target });
			if (target === 'android') androidEnvironmentStatus = updated;
			else if (target === 'fvm') fvmPathStatus = updated;
			else flutterPathStatus = updated;
			environmentAddedTarget = updated.configured ? target : null;
		} catch (cause) {
			environmentError = cause instanceof Error ? cause.message : String(cause);
			environmentErrorTarget = target;
		} finally {
			if (isAddingEnvironment === target) isAddingEnvironment = null;
		}
	}

	async function scanProject(projectId = selectedProjectId, path = projectScanPath): Promise<void> {
		if (!projectId && !path) {
			const savedTarget = mobileDevState.projectTarget;
			path = savedTarget.folderPath;
			projectId = savedTarget.projectId && scannableProjects.some((project) => project.id === savedTarget.projectId)
				? savedTarget.projectId
				: '';
			if (!projectId && !path) {
				const activeProject = projectState.currentProject;
				projectId = activeProject?.kind !== 'home' && activeProject && !activeProject.missing
					? activeProject.id
					: scannableProjects[0]?.id ?? '';
				if (projectId) setMobileDevProjectTarget(projectId, '', selectedAvd);
			}
			selectedProjectId = path ? '' : projectId;
			projectScanPath = path;
			if (!projectId && !path) {
				projectScan = null;
				projectScanError = '';
				return;
			}
		}
		const currentRequest = ++projectScanRequest;
		isScanningProject = true;
		projectScanError = '';
		try {
			const result = path
				? await ws.http('mobile-dev:scan-project', { path })
				: await ws.http('mobile-dev:scan-project', { projectId });
			if (currentRequest === projectScanRequest) {
				projectScan = result;
				if (selectedMakeTarget && !result.makeTargets.includes(selectedMakeTarget)) {
					selectedMakeTarget = '';
					setMobileDevProjectTarget(result.projectId, path, selectedAvd, runArguments, '');
				}
			}
		} catch (cause) {
			if (currentRequest === projectScanRequest) {
				projectScan = null;
				projectScanError = cause instanceof Error ? cause.message : String(cause);
			}
		} finally {
			if (currentRequest === projectScanRequest) isScanningProject = false;
		}
	}

	async function startFlutterProject(): Promise<void> {
		if (!projectScan?.isFlutterProject || !selectedAvd || !canRunFlutterProject || isStartingFlutterRun) return;
		isStartingFlutterRun = true;
		flutterRunError = '';
		flutterRunOutput = [];
		flutterRunCursor = 0;
		flutterRunStatus = null;
		flutterRunSessionId = null;
		flutterRunAction = 'run';
		mobileDevState.flutterRunSessionId = null;
		mobileDevState.flutterRunAction = 'run';
		mobileDevState.flutterRunStatus = null;
		try {
			const target = projectScan.projectId
				? { projectId: projectScan.projectId, avdName: selectedAvd, runArguments, makeTarget: selectedMakeTarget || undefined }
				: { path: projectScanPath, avdName: selectedAvd, runArguments, makeTarget: selectedMakeTarget || undefined };
			const result = await ws.http('mobile-dev:run-start', target);
			flutterRunSessionId = result.sessionId;
			flutterRunAction = 'run';
			flutterRunCommand = result.command;
			flutterRunStatus = 'running';
			mobileDevState.flutterRunSessionId = result.sessionId;
			mobileDevState.flutterRunAction = 'run';
			mobileDevState.flutterRunStatus = 'running';
			mobileDevState.flutterRunDockOpen = true;
			void pollFlutterRun(result.sessionId);
		} catch (cause) {
			flutterRunAction = 'run';
			flutterRunStatus = 'failed';
			mobileDevState.flutterRunSessionId = null;
			mobileDevState.flutterRunAction = 'run';
			mobileDevState.flutterRunStatus = 'failed';
			flutterRunError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isStartingFlutterRun = false;
		}
	}

	async function pollFlutterRun(sessionId: string, after = 0): Promise<void> {
		const pollRequest = ++flutterRunPollRequest;
		let cursor = after;
		while (sessionId === flutterRunSessionId && pollRequest === flutterRunPollRequest) {
			try {
				const snapshot = await ws.http('mobile-dev:run-status', { sessionId, after: cursor });
				if (sessionId !== flutterRunSessionId || pollRequest !== flutterRunPollRequest) return;
				if (snapshot.output.length > 0) {
					flutterRunOutput = [...flutterRunOutput, ...snapshot.output.map((chunk) => chunk.data)].slice(-300);
				}
				cursor = snapshot.nextSequence;
				flutterRunCursor = cursor;
				flutterRunStatus = snapshot.status;
				flutterRunAction = snapshot.action;
				mobileDevState.flutterRunSessionId = snapshot.sessionId;
				mobileDevState.flutterRunAction = snapshot.action;
				mobileDevState.flutterRunStatus = snapshot.status;
				if (snapshot.status === 'exited' || snapshot.status === 'failed') return;
			} catch (cause) {
				flutterRunStatus = 'failed';
				mobileDevState.flutterRunStatus = 'failed';
				flutterRunError = cause instanceof Error ? cause.message : String(cause);
				return;
			}
			await new Promise<void>((resolve) => window.setTimeout(resolve, 500));
		}
	}

	async function refreshCurrentFlutterRun(): Promise<void> {
		try {
			const snapshot = await ws.http('mobile-dev:run-current', {});
			if (!snapshot) return;
			flutterRunSessionId = snapshot.sessionId;
			flutterRunAction = snapshot.action;
			flutterRunStatus = snapshot.status;
			flutterRunCommand = snapshot.command;
			mobileDevState.flutterRunSessionId = snapshot.sessionId;
			mobileDevState.flutterRunAction = snapshot.action;
			mobileDevState.flutterRunStatus = snapshot.status;
			flutterRunOutput = snapshot.output.map((chunk) => chunk.data).slice(-300);
			flutterRunCursor = snapshot.nextSequence;
			if (snapshot.status === 'running' || snapshot.status === 'stopping') {
				void pollFlutterRun(snapshot.sessionId, snapshot.nextSequence);
			}
		} catch {
			// A missing run session is normal when Mobile Dev opens for the first time.
		}
	}

	async function startFlutterTool(action: Exclude<MobileFlutterCommandAction, 'run'>): Promise<void> {
		if (!projectScan?.isFlutterProject || !canRunFlutterTools || isStartingFlutterRun) return;
		isStartingFlutterRun = true;
		flutterRunError = '';
		flutterRunOutput = [];
		flutterRunCursor = 0;
		flutterRunStatus = null;
		flutterRunSessionId = null;
		flutterRunAction = action;
		mobileDevState.flutterRunSessionId = null;
		mobileDevState.flutterRunAction = action;
		mobileDevState.flutterRunStatus = null;
		try {
			const target = projectScan.projectId ? { projectId: projectScan.projectId, action } : { path: projectScanPath, action };
			const result = await ws.http('mobile-dev:flutter-tool-start', target);
			flutterRunSessionId = result.sessionId;
			flutterRunAction = action;
			flutterRunCommand = result.command;
			flutterRunStatus = 'running';
			mobileDevState.flutterRunSessionId = result.sessionId;
			mobileDevState.flutterRunAction = action;
			mobileDevState.flutterRunStatus = 'running';
			void pollFlutterRun(result.sessionId);
		} catch (cause) {
			flutterRunAction = action;
			flutterRunStatus = 'failed';
			mobileDevState.flutterRunSessionId = null;
			mobileDevState.flutterRunAction = action;
			mobileDevState.flutterRunStatus = 'failed';
			flutterRunError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isStartingFlutterRun = false;
		}
	}

	async function sendFlutterRunInput(input: 'hot-reload' | 'hot-restart' | 'license-accept' | 'license-reject'): Promise<void> {
		if (!flutterRunSessionId || flutterRunStatus !== 'running' || isSendingFlutterRunInput) return;
		isSendingFlutterRunInput = true;
		flutterRunError = '';
		try {
			const result = await ws.http('mobile-dev:run-input', { sessionId: flutterRunSessionId, input });
			if (!result.sent) throw new Error('Flutter run session is no longer active.');
		} catch (cause) {
			flutterRunError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isSendingFlutterRunInput = false;
		}
	}

	async function stopFlutterProject(): Promise<void> {
		if (!flutterRunSessionId || !['running', 'stopping'].includes(flutterRunStatus ?? '')) return;
		flutterRunError = '';
		try {
			const result = await ws.http('mobile-dev:run-stop', { sessionId: flutterRunSessionId });
			if (result.stopping) {
				flutterRunStatus = 'stopping';
				mobileDevState.flutterRunStatus = 'stopping';
			}
		} catch (cause) {
			flutterRunError = cause instanceof Error ? cause.message : String(cause);
		}
	}

	async function installFlutterVersion(): Promise<void> {
		const version = flutterVersionToInstall.trim();
		if (!version || !fvmState?.installed || fvmInstallStatus === 'running' || isRemovingFvmVersion) return;
		fvmReleaseMenuOpen = false;
		fvmError = '';
		fvmInstallLines = [];
		fvmInstallStatus = 'running';
		fvmInstallSessionId = null;
		try {
			const result = await ws.http('stack:install-start', {
				tool: 'mobile-flutter-version',
				flutterVersion: version
			});
			fvmInstallSessionId = result.sessionId;
		} catch (cause) {
			fvmInstallStatus = 'failed';
			fvmError = cause instanceof Error ? cause.message : String(cause);
		}
	}

	async function cancelFlutterVersionInstall(): Promise<void> {
		if (!fvmInstallSessionId) return;
		try {
			await ws.http('stack:install-cancel', { sessionId: fvmInstallSessionId });
		} catch {
			// The finish event reports the final state.
		}
	}

	async function uninstallInstalledFlutterVersion(): Promise<void> {
		const version = selectedInstalledFlutterVersion?.name;
		if (!version || isRemovingFvmVersion || isLoadingFvm || version === fvmState?.globalVersion) return;
		isRemovingFvmVersion = true;
		fvmError = '';
		try {
			await ws.http('mobile-dev:fvm-remove', { version });
			await refreshFvm();
		} catch (cause) {
			fvmError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isRemovingFvmVersion = false;
		}
	}

	async function switchGlobalFlutterVersion(): Promise<void> {
		if (!selectedGlobalVersion || isSwitchingFvmVersion || isRemovingFvmVersion) return;
		isSwitchingFvmVersion = true;
		fvmError = '';
		try {
			await ws.http('mobile-dev:fvm-global', { version: selectedGlobalVersion });
			await refreshFvm();
		} catch (cause) {
			fvmError = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isSwitchingFvmVersion = false;
		}
	}

	async function useRecommendedFlutterVersion(version: string): Promise<void> {
		if (!fvmState?.installed || fvmInstallStatus === 'running' || isRemovingFvmVersion) return;
		if (fvmState.versions.some((entry) => entry.name === version)) {
			selectedGlobalVersion = version;
			await switchGlobalFlutterVersion();
			return;
		}
		flutterVersionToInstall = version;
		await installFlutterVersion();
	}

	async function launch(): Promise<void> {
		if (!selectedAvd || isLaunching) return;
		const avdName = selectedAvd;
		const currentLaunch = ++launchRequest;
		isLaunching = true;
		error = '';
		notice = '';
		try {
			await ws.http('mobile-dev:launch', { avdName });
			notice = `Starting ${avdName}…`;
			const deadline = Date.now() + emulatorReadyTimeoutMs;
			let ready = false;
			while (isOpen && currentLaunch === launchRequest && Date.now() < deadline) {
				const status = await ws.http('mobile-dev:emulator-status', { avdName });
				if (currentLaunch !== launchRequest) return;
				emulatorStatus = status;
				emulatorStatusKnown = true;
				emulatorStatusCheckFailed = false;
				mobileDevState.emulatorReady = status.ready;
				if (status.running) mobileDevState.emulatorRunning = true;
				if (status.ready) {
					ready = true;
					break;
				}
				await new Promise<void>((resolve) => window.setTimeout(resolve, emulatorPollIntervalMs));
			}
			if (!isOpen || currentLaunch !== launchRequest) return;
			if (ready) {
				void refresh();
				const readyNotice = `${avdName} is ready`;
				notice = readyNotice;
				window.setTimeout(() => {
					if (notice === readyNotice) notice = '';
				}, 4_000);
			} else {
				notice = '';
				error = `${avdName} did not become ready. Check the emulator window.`;
			}
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			isLaunching = false;
		}
	}

	function showStoppedNotice(avdName: string): void {
		const stoppedNotice = `${avdName} stopped`;
		error = '';
		notice = stoppedNotice;
		window.setTimeout(() => {
			if (notice === stoppedNotice) notice = '';
		}, 4_000);
	}

	async function stopEmulator(): Promise<void> {
		if (!selectedAvd || !emulatorStatus.running || isStoppingEmulator) return;
		const avdName = selectedAvd;
		launchRequest += 1;
		isStoppingEmulator = true;
		error = '';
		notice = `Stopping ${avdName}…`;
		try {
			await ws.http('mobile-dev:emulator-stop', { avdName });
			const deadline = Date.now() + 15_000;
			let running = true;
			while (isOpen && Date.now() < deadline) {
				const status = await refreshEmulatorStatus(avdName);
				if (status && !status.running) {
					running = false;
					break;
				}
				await new Promise<void>((resolve) => window.setTimeout(resolve, 500));
			}
			if (!isOpen) return;
			if (running) {
				notice = '';
				error = `${avdName} did not stop. Check the emulator window.`;
			} else {
				showStoppedNotice(avdName);
			}
		} catch (cause) {
			const status = await refreshEmulatorStatus(avdName);
			if (status && !status.running) showStoppedNotice(avdName);
			else {
				error = cause instanceof Error ? cause.message : String(cause);
				notice = '';
			}
		} finally {
			isStoppingEmulator = false;
		}
	}

	function handleOpen(): void {
		void refresh();
		void refreshFvm();
		void refreshEnvironment();
		void refreshCurrentFlutterRun();
		const activeProject = projectState.currentProject;
		activeTab = 'run';
		const savedTarget = mobileDevState.projectTarget;
		selectedAvd = savedTarget.avdName;
		runArguments = savedTarget.runArguments;
		selectedMakeTarget = savedTarget.makeTarget;
		projectScanPath = savedTarget.folderPath;
		const savedProjectId = savedTarget.projectId && scannableProjects.some((project) => project.id === savedTarget.projectId)
			? savedTarget.projectId
			: '';
		selectedProjectId = savedTarget.folderPath
			? ''
			: savedProjectId || (activeProject?.kind !== 'home' && activeProject && !activeProject.missing
				? activeProject.id
				: scannableProjects[0]?.id ?? '');
		if (!savedTarget.folderPath && !savedProjectId && selectedProjectId) {
			setMobileDevProjectTarget(selectedProjectId, '', selectedAvd, runArguments);
		}
		void scanProject(selectedProjectId, projectScanPath);
	}

	$effect(() => {
		const open = isOpen;
		const avdName = selectedAvd;
		if (!open || !avdName) return;
		void refreshEmulatorStatus(avdName);
		const poll = window.setInterval(() => {
			if (!isStoppingEmulator) void refreshEmulatorStatus(avdName);
		}, 3_000);
		return () => window.clearInterval(poll);
	});

	function showRunDock(): void {
		mobileDevState.flutterRunDockOpen = true;
		onClose();
	}

	function updateRunArguments(value: string): void {
		runArguments = value;
		const projectId = projectScan?.projectId ?? (selectedProjectId || null);
		setMobileDevProjectTarget(projectScanPath ? null : projectId, projectScanPath, selectedAvd, value, selectedMakeTarget);
	}

	function updateMakeTarget(value: string): void {
		selectedMakeTarget = value;
		const projectId = projectScan?.projectId ?? (selectedProjectId || null);
		setMobileDevProjectTarget(projectScanPath ? null : projectId, projectScanPath, selectedAvd, runArguments, value);
	}

	$effect(() => {
		const open = isOpen;
		const avdName = selectedAvd;
		if (!open || !avdName) return;
		void refreshEmulatorStatus(avdName);
		const poll = window.setInterval(() => {
			if (!isStoppingEmulator) void refreshEmulatorStatus(avdName);
		}, 3_000);
		return () => window.clearInterval(poll);
	});

	onMount(() => {
		const cleanups = [
			ws.on('stack:install-started', (event) => {
				if (event.tool === 'mobile-android-avd') {
					isInstallingAndroidAvd = true;
					return;
				}
				if (event.tool !== 'mobile-flutter-version') return;
				fvmInstallSessionId = event.sessionId;
				fvmInstallStatus = 'running';
				fvmInstallLines = [];
			}),
			ws.on('stack:install-stream', (event) => {
				if (event.tool !== 'mobile-flutter-version' || event.sessionId !== fvmInstallSessionId) return;
				fvmInstallLines = [...fvmInstallLines.slice(-119), event.line];
			}),
			ws.on('stack:install-finished', (event) => {
				if (event.tool === 'mobile-android-avd') isInstallingAndroidAvd = false;
				if (event.tool === 'mobile-flutter-version' && event.sessionId === fvmInstallSessionId) {
					fvmInstallStatus = event.status;
					if (event.status === 'success') {
						const installedVersion = flutterVersionToInstall.trim();
						selectedGlobalVersion = installedVersion;
						installedFlutterCardExpanded = true;
						flutterVersionToInstall = 'stable';
						void refreshFvm();
					}
				}
				if (event.status === 'success' && event.tool === 'mobile-android-avd') {
					const installedAvdName = getAndroidAvdName(selectedAndroidAvd);
					void refresh().then(() => {
						if (inspection?.emulator.avds.includes(installedAvdName)) selectAvd(installedAvdName);
					});
				}
				if (event.status === 'success' && (event.tool === 'mobile-android-cli' || event.tool === 'mobile-android-sdk' || event.tool === 'mobile-java' || event.tool === 'mobile-fvm')) {
					void refresh();
					void refreshFvm();
					void refreshEnvironment();
				}
			})
		];
		return () => cleanups.forEach((cleanup) => cleanup());
	});

</script>

<svelte:window onpointerdown={onFvmReleasePointerDown} />


<Modal
	bind:isOpen
	{onClose}
	onOpened={handleOpen}
	bare
	mobileFullscreen
	ariaLabelledBy="mobile-dev-title"
	className="flex flex-col w-full max-w-2xl h-[82dvh] max-h-[820px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_25px_50px_-12px_rgba(0,0,0,0.25)] dark:shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]"
>
	{#snippet children()}
		<header class="flex items-center justify-between gap-3 px-4 py-3 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
			<div class="flex items-center gap-2.5 min-w-0">
				<Icon name="lucide:smartphone" class="w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400" />
				<div class="min-w-0">
					<h2 id="mobile-dev-title" class="text-sm font-bold text-slate-900 dark:text-slate-100">Mobile Dev</h2>
					<p class="text-xs text-slate-500 dark:text-slate-400">Flutter and Android tools</p>
				</div>
			</div>
			<div class="flex items-center gap-1">
				<button
					type="button"
					class="flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
					onclick={() => {
						void refresh();
						void refreshFvm();
						void refreshEnvironment();
					}}
					disabled={isLoading || isLoadingFvm || isLoadingEnvironment}
					title="Refresh mobile development status"
					aria-label="Refresh mobile development status"
				>
					<Icon name="lucide:refresh-cw" class={`w-4 h-4 ${isLoading || isLoadingFvm || isLoadingEnvironment ? 'animate-spin' : ''}`} />
				</button>
				<button
					type="button"
					class="flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
					onclick={onClose}
					title="Close"
					aria-label="Close"
				>
					<Icon name="lucide:x" class="w-5 h-5" />
				</button>
			</div>
		</header>
		<nav class="flex items-center gap-1 px-4 sm:px-6 bg-white dark:bg-slate-900 shrink-0" aria-label="Mobile Dev sections">
			<button
				type="button"
				class={activeTab === 'run'
					? 'px-3 py-2.5 border-b-2 border-violet-600 text-sm font-medium text-violet-700 dark:text-violet-300'
					: 'px-3 py-2.5 border-b-2 border-transparent text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'}
				aria-pressed={activeTab === 'run'}
				onclick={() => (activeTab = 'run')}
			>
				Run
			</button>
			<button
				type="button"
			class={activeTab === 'flutter'
					? 'px-3 py-2.5 border-b-2 border-violet-600 text-sm font-medium text-violet-700 dark:text-violet-300'
					: 'px-3 py-2.5 border-b-2 border-transparent text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'}
			aria-pressed={activeTab === 'flutter'}
			onclick={() => (activeTab = 'flutter')}
			>
			Flutter
		</button>
		<button
			type="button"
			class={activeTab === 'android'
				? 'px-3 py-2.5 border-b-2 border-violet-600 text-sm font-medium text-violet-700 dark:text-violet-300'
				: 'px-3 py-2.5 border-b-2 border-transparent text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'}
			aria-pressed={activeTab === 'android'}
			onclick={() => {
				activeTab = 'android';
				void refreshAndroidAvdDownloadSize();
				void refreshEnvironment();
			}}
		>
			Android
			</button>
		</nav>

		<div class="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 space-y-6">
			{#if error}
				<p class="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-sm text-rose-700 dark:text-rose-300" role="alert">
					{error}
				</p>
			{:else if notice}
				<p class="rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-sm text-emerald-700 dark:text-emerald-300" role="status">
					{notice}
				</p>
			{/if}

			<section aria-labelledby="mobile-dev-emulator-heading" hidden={activeTab !== 'run'}>
				<div class="flex items-center justify-between gap-3 mb-3">
					<h3 id="mobile-dev-emulator-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Android Emulator</h3>
					{#if inspection}
						<span class="text-xs text-slate-500 dark:text-slate-400">{inspection.emulator.avds.length} AVD{inspection.emulator.avds.length === 1 ? '' : 's'} available</span>
					{/if}
				</div>
				<div class="flex flex-col sm:flex-row gap-2">
					<label class="sr-only" for="mobile-dev-avd">Select AVD</label>
					<select
						id="mobile-dev-avd"
						class="min-w-0 flex-1 h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
						bind:value={selectedAvd}
						disabled={!inspection || inspection.emulator.avds.length === 0 || isLoading || isLaunching || isStoppingEmulator}
						onchange={(event) => selectAvd(event.currentTarget.value)}
					>
						{#if !inspection || inspection.emulator.avds.length === 0}
							<option value="">No AVDs found</option>
						{:else}
							{#each inspection.emulator.avds as avd (avd)}
								<option value={avd}>{avd}</option>
							{/each}
						{/if}
					</select>
					{#if isLaunching || isStoppingEmulator || (emulatorStatusKnown && emulatorStatus.running)}
						<button
							type="button"
							class="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg border border-rose-300 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-sm font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
							onclick={() => void stopEmulator()}
							disabled={!emulatorStatus.running || isStoppingEmulator || isLoading}
						>
							{#if isStoppingEmulator || (isLaunching && !emulatorStatus.running)}<Icon name="lucide:loader-circle" class="w-4 h-4 animate-spin" />{:else}<Icon name="lucide:square" class="w-4 h-4" />{/if}
							{isStoppingEmulator ? 'Stopping…' : 'Stop Emulator'}
						</button>
					{:else if !emulatorStatusKnown}
						<button
							type="button"
							class="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-600 dark:text-slate-300 disabled:cursor-not-allowed disabled:opacity-60"
							onclick={() => void refreshEmulatorStatus()}
							disabled={isLoading}
						>
							{#if emulatorStatusCheckFailed}<Icon name="lucide:refresh-cw" class="w-4 h-4" />Retry status{:else}<Icon name="lucide:loader-circle" class="w-4 h-4 animate-spin" />Checking status…{/if}
						</button>
					{:else}
						<button
							type="button"
							class="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-violet-600 text-white text-sm font-medium hover:bg-violet-700 active:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
							onclick={() => void launch()}
							disabled={!selectedAvd || isLoading || !inspection?.emulator.installed}
						>
							<Icon name="lucide:play" class="w-4 h-4" />
							Launch Emulator
						</button>
					{/if}
				</div>
				{#if inspection && inspection.emulator.avds.length === 0}
					<p class="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
						No virtual devices found. Install one from the Android tab.
					</p>
				{/if}
				{#if inspection?.devices.length}
					<ul class="mt-3 divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
						{#each inspection.devices as device (device.serial)}
							<li class="flex items-center justify-between gap-3 py-2 text-xs">
								<span class="min-w-0 truncate text-slate-700 dark:text-slate-300" title={device.model ?? device.serial}>
									{device.model ?? device.serial}
									{#if device.emulator}<span class="text-slate-400 dark:text-slate-500"> · emulator</span>{/if}
								</span>
								<span class={device.status === 'device' ? 'shrink-0 text-emerald-600 dark:text-emerald-400' : 'shrink-0 text-amber-600 dark:text-amber-400'}>{device.status}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section aria-labelledby={activeTab === 'android' ? 'mobile-dev-sdk-heading' : 'mobile-dev-project-heading'}>
				<div class="mb-3" hidden={activeTab !== 'android'}>
					<h3 id="mobile-dev-sdk-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Android toolchain</h3>
					<p class="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Install missing tools here. The Android SDK stays in its current folder.</p>
				</div>
				{#if inspection}
					<div class="mb-3 border-y border-slate-200 dark:border-slate-800 py-3 space-y-2 text-xs" hidden={activeTab !== 'android'}>
						<div class="flex items-center justify-between gap-3">
							<span class="font-medium text-slate-800 dark:text-slate-200">Android SDK</span>
							<span class={androidSdkReady ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>{androidSdkReady ? 'Ready' : 'Missing components'}</span>
						</div>
						<p class="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={inspection.androidSdk.path ?? ''}>{inspection.androidSdk.path ?? 'SDK not found'}</p>
						<p class="text-slate-500 dark:text-slate-400">Platforms: {inspection.androidSdk.platforms.join(', ') || 'none'} · Build Tools: {inspection.androidSdk.buildTools.join(', ') || 'none'}</p>
						<div class="flex flex-wrap gap-x-4 gap-y-1 text-slate-500 dark:text-slate-400">
							<span>Android Studio: {inspection.androidStudio.installed ? 'Detected' : 'Not found'}</span>
							<span>Command-line Tools: {inspection.androidCli.installed ? 'Available' : 'Not found'}</span>
						</div>
					</div>
				{:else if isLoading}
					<div class="h-16 mb-3 rounded-md bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" hidden={activeTab !== 'android'} aria-label="Checking Android SDK"></div>
				{/if}
				{#key installRoot}
					<div class="space-y-2.5">
						<div hidden={activeTab !== 'flutter'}>
							{#if fvmState?.installed}
								<div class="space-y-3">
									<div class="flex flex-col gap-1">
										<div class="flex items-center justify-between gap-3">
											<h4 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Flutter versions</h4>
											<span class="text-xs text-emerald-700 dark:text-emerald-400">FVM detected</span>
										</div>
									<p class="text-xs text-slate-500 dark:text-slate-400">
										Global: {fvmState.globalVersion ?? 'not set'}
										{#if fvmState.cachePath}
											· Cache: <span class="font-mono">{fvmState.cachePath}</span>
										{/if}
									</p>
									{#if inspection?.flutter.installed}
										<div class="space-y-1 text-xs text-slate-500 dark:text-slate-400">
											<p>Flutter SDK on PATH · {inspection.flutter.version ?? 'version unknown'}</p>
											<p class="truncate font-mono" title={inspection.flutter.path ?? ''}>Location: {inspection.flutter.path ?? 'Unknown'}</p>
										</div>
									{/if}
									</div>
									{#if fvmState.versions.length > 0}
										<div class="flex flex-col sm:flex-row gap-2">
											<label class="sr-only" for="fvm-global-version">Installed Flutter versions</label>
											<select
												id="fvm-global-version"
												class="min-w-0 flex-1 h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
												bind:value={selectedGlobalVersion}
												disabled={isRemovingFvmVersion}
											>
												{#each fvmState.versions as version (version.name)}
													<option value={version.name}>{version.name}{version.dartVersion ? ` · Dart ${version.dartVersion}` : ''}</option>
												{/each}
											</select>
											<button
												type="button"
												class="h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
												onclick={() => void switchGlobalFlutterVersion()}
												disabled={!selectedGlobalVersion || selectedGlobalVersion === fvmState.globalVersion || isSwitchingFvmVersion || isRemovingFvmVersion}
											>
												{isSwitchingFvmVersion ? 'Switching…' : 'Set active'}
											</button>
										</div>
										<p class="text-xs text-slate-500 dark:text-slate-400">Install a release before making it active. Search below or enter a version.</p>
									{:else}
										<p class="text-xs text-slate-500 dark:text-slate-400">No Flutter versions installed yet.</p>
									{/if}
									{#if selectedInstalledFlutterVersion}
										<div class="rounded-xl border border-slate-200 dark:border-slate-700/50 bg-white dark:bg-slate-800/50 overflow-hidden">
											<button
												type="button"
												class="w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/80"
												aria-expanded={installedFlutterCardExpanded}
												onclick={() => (installedFlutterCardExpanded = !installedFlutterCardExpanded)}
											>
												<div class="min-w-0">
													<h5 class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">Flutter SDK</h5>
													<p class="text-xs text-slate-500 dark:text-slate-400 truncate">{selectedInstalledFlutterVersion.name}{selectedInstalledFlutterVersion.dartVersion ? ` · Dart ${selectedInstalledFlutterVersion.dartVersion}` : ''}</p>
												</div>
												<div class="flex items-center gap-2 shrink-0">
													<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400">
														<span class="w-1.5 h-1.5 rounded-full bg-green-500"></span>
														Installed
													</span>
													<Icon name="lucide:chevron-down" class="w-4 h-4 text-slate-400 transition-transform {installedFlutterCardExpanded ? 'rotate-180' : ''}" />
												</div>
											</button>
											{#if installedFlutterCardExpanded}
												<div class="px-4 py-4 space-y-3 border-t border-slate-200 dark:border-slate-700/50">
													<div class="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
														<Icon name="lucide:tag" class="w-4 h-4 shrink-0 text-slate-400" />
														<span>Version: <span class="font-mono font-medium text-slate-900 dark:text-slate-100">{selectedInstalledFlutterVersion.flutterVersion}</span></span>
													</div>
													<div class="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
														<Icon name="lucide:folder" class="w-3.5 h-3.5 mt-0.5 shrink-0" />
														<span class="min-w-0 font-mono break-all" title={selectedInstalledFlutterVersion.directory}>{selectedInstalledFlutterVersion.directory}</span>
													</div>
													<div class="flex flex-wrap items-center gap-2">
														<button
															type="button"
															class="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
															onclick={() => void refreshFvm()}
															disabled={isLoadingFvm || isRemovingFvmVersion}
															aria-label="Refresh installed Flutter versions"
														>
															<Icon name="lucide:refresh-cw" class={`w-4 h-4 ${isLoadingFvm ? 'animate-spin' : ''}`} />
															Refresh
														</button>
														<button
															type="button"
															class="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-rose-300 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-sm text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
															onclick={() => (removeFlutterVersionConfirmOpen = true)}
															disabled={isLoadingFvm || isRemovingFvmVersion || selectedInstalledFlutterVersion.name === fvmState.globalVersion}
															aria-label="Uninstall selected Flutter version"
															title={selectedInstalledFlutterVersion.name === fvmState.globalVersion ? 'Set another version active before uninstalling this one' : 'Uninstall this Flutter SDK'}
														>
															{#if isRemovingFvmVersion}
																<Icon name="lucide:loader" class="w-4 h-4 animate-spin" />
																Uninstalling…
															{:else}
																<Icon name="lucide:trash-2" class="w-4 h-4" />
																Uninstall
															{/if}
														</button>
													</div>
													{#if selectedInstalledFlutterVersion.name === fvmState.globalVersion}
														<p class="text-xs text-slate-500 dark:text-slate-400">Set another Flutter version active before uninstalling this one.</p>
													{/if}
												</div>
											{/if}
										</div>
									{/if}
									<div class="flex flex-col sm:flex-row gap-2">
										<label class="sr-only" for="fvm-install-version">Flutter version to install</label>
										<div bind:this={fvmReleasePickerRoot} class="relative min-w-0 flex-1">
											<input
												id="fvm-install-version"
												bind:this={fvmReleaseInput}
												class="w-full h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
												bind:value={flutterVersionToInstall}
												placeholder="Search releases or enter a version"
												role="combobox"
												aria-autocomplete="list"
												aria-haspopup="listbox"
												aria-controls={fvmReleaseMenuOpen ? 'fvm-release-options' : undefined}
												aria-expanded={fvmReleaseMenuOpen}
												onfocus={() => {
													if (fvmReleaseFocusAfterSelection) {
														fvmReleaseFocusAfterSelection = false;
														return;
													}
													if (fvmInstallStatus !== 'running') fvmReleaseMenuOpen = true;
												}}
												onclick={() => {
													if (fvmInstallStatus !== 'running') fvmReleaseMenuOpen = true;
												}}
												oninput={() => {
													if (fvmInstallStatus !== 'running') fvmReleaseMenuOpen = true;
												}}
												disabled={fvmInstallStatus === 'running' || isRemovingFvmVersion}
											/>
											{#if fvmReleaseMenuOpen}
												<div
													use:portal
													use:anchoredPopover={{ anchor: fvmReleaseInput, onClose: closeFvmReleasePicker, maxHeight: 320, gap: 6, side: 'below' }}
													style="position: fixed; z-index: 9999;"
													class="w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl"
													transition:scale={{ duration: 130, easing: cubicOut, start: 0.97, opacity: 0 }}
												>
													<div id="fvm-release-options" class="max-h-[320px] overflow-y-auto py-1" role="listbox" aria-label="Available Flutter releases">
														{#if fvmReleaseOptions.length === 0}
															<p class="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">No releases match. Enter a version above to install it.</p>
														{:else}
															{#each fvmReleaseOptions as release (`${release.channel}:${release.version}`)}
																<button
																	type="button"
																	role="option"
																	aria-selected={flutterVersionToInstall === release.version}
																	data-popover-item
																	onpointerdown={(event) => event.preventDefault()}
																	onclick={() => selectFvmRelease(release.version)}
																	class="block w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:bg-slate-100 dark:focus-visible:bg-slate-700"
																>
																	<span class="block text-sm font-medium text-slate-800 dark:text-slate-200">{release.version}</span>
																	<span class="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{release.channel}{release.releaseDate ? ` · ${release.releaseDate.slice(0, 10)}` : ''}</span>
																</button>
															{/each}
														{/if}
													</div>
												</div>
											{/if}
										</div>
										<button
											type="button"
											class="inline-flex items-center justify-center gap-2 h-10 px-3 py-2 rounded-lg bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
											onclick={() => void installFlutterVersion()}
											disabled={!flutterVersionToInstall.trim() || fvmInstallStatus === 'running' || isRemovingFvmVersion}
										>
											{#if fvmInstallStatus === 'running'}
												<Icon name="lucide:loader" class="w-3.5 h-3.5 animate-spin" />
											{/if}
											{fvmInstallStatus === 'running' ? 'Installing…' : 'Install version'}
										</button>
									</div>
									{#if fvmInstallStatus !== 'idle'}
										<div class="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
											<div class="flex items-center justify-between gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-900 text-xs">
												<div class="flex items-center gap-2 text-slate-600 dark:text-slate-300">
													{#if fvmInstallStatus === 'running'}
														<Icon name="lucide:loader" class="w-3.5 h-3.5 animate-spin text-violet-500" />
														<span>Installing Flutter SDK…</span>
													{:else if fvmInstallStatus === 'success'}
														<Icon name="lucide:circle-check" class="w-3.5 h-3.5 text-green-500" />
														<span class="text-green-600 dark:text-green-400">Installed</span>
													{:else if fvmInstallStatus === 'cancelled'}
														<Icon name="lucide:circle-slash" class="w-3.5 h-3.5 text-amber-500" />
														<span class="text-amber-600 dark:text-amber-400">Cancelled</span>
													{:else}
														<Icon name="lucide:circle-x" class="w-3.5 h-3.5 text-rose-500" />
														<span class="text-rose-600 dark:text-rose-400">Install failed</span>
													{/if}
												</div>
												{#if fvmInstallStatus === 'running'}
													<button type="button" class="text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400" onclick={() => void cancelFlutterVersionInstall()}>Cancel</button>
												{/if}
											</div>
											<pre class="max-h-40 overflow-auto whitespace-pre-wrap break-words bg-slate-950 px-3 py-2 text-[11px] leading-5 text-slate-200">{fvmInstallLines.join('\n')}</pre>
										</div>
									{/if}
							{#if fvmError}
								<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{fvmError}</p>
							{/if}
								<p class="text-xs leading-5 text-slate-500 dark:text-slate-400">The global version does not override a project's <code class="font-mono">.fvmrc</code>. Set Android Studio's Flutter SDK path to FVM's default link.</p>
								</div>
							{:else if fvmState}
						{#if inspection?.flutter.installed}
							<div class="space-y-1 text-xs text-slate-500 dark:text-slate-400">
								<p>Flutter SDK on PATH · {inspection.flutter.version ?? 'version unknown'}</p>
								<p class="truncate font-mono" title={inspection.flutter.path ?? ''}>Location: {inspection.flutter.path ?? 'Unknown'}</p>
							</div>
						{/if}
								<ToolInstallCard tool="mobile-fvm" title="FVM" description="Optional version manager for multiple Flutter SDKs" />
							{:else if isLoadingFvm}
								<div class="h-14 rounded-md bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" aria-label="Checking FVM"></div>
							{:else if fvmError}
								<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{fvmError}</p>
							{/if}
						</div>
						<section aria-labelledby="mobile-dev-flutter-path-heading" class="border-t border-slate-200 dark:border-slate-800 py-3 space-y-3" hidden={activeTab !== 'flutter'}>
							<div>
								<h4 id="mobile-dev-flutter-path-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Flutter PATH</h4>
								<p class="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">FVM and standalone Flutter use separate PATH entries. Add each one independently.</p>
							</div>
							{#if fvmState?.installed}
								<div class="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 sm:flex-row sm:items-center">
									<div class="min-w-0 flex-1">
										<p class="text-xs font-medium text-slate-700 dark:text-slate-300">FVM</p>
										<p class="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={fvmState.path ?? ''}>{fvmState.path ?? 'Path not detected'}</p>
									</div>
									<button
										type="button"
										class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
										onclick={() => void addEnvironmentToPath('fvm')}
										disabled={isLoadingEnvironment || isAddingEnvironment !== null || !fvmPathStatus?.supported || !fvmPathStatus.canConfigure || fvmPathStatus.configured}
									>
										{isAddingEnvironment === 'fvm' ? 'Adding…' : fvmPathStatus?.configured ? 'Already in PATH' : 'Add FVM to PATH'}
									</button>
								</div>
							{/if}
							{#if inspection?.flutter.installed}
								<div class="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 sm:flex-row sm:items-center">
									<div class="min-w-0 flex-1">
										<p class="text-xs font-medium text-slate-700 dark:text-slate-300">Standalone Flutter SDK</p>
										<p class="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={inspection.flutter.path ?? ''}>{inspection.flutter.path ?? 'Path not detected'}</p>
									</div>
									<button
										type="button"
										class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
										onclick={() => void addEnvironmentToPath('flutter')}
										disabled={isLoadingEnvironment || isAddingEnvironment !== null || !flutterPathStatus?.supported || !flutterPathStatus.canConfigure || flutterPathStatus.configured}
									>
										{isAddingEnvironment === 'flutter' ? 'Adding…' : flutterPathStatus?.configured ? 'Already in PATH' : 'Add Flutter to PATH'}
									</button>
								</div>
							{/if}
							{#if isLoadingFvm && !fvmState}
								<p class="text-xs text-slate-500 dark:text-slate-400" role="status">Checking Flutter tools…</p>
							{:else if !fvmState?.installed && !inspection?.flutter.installed}
								<p class="text-xs text-slate-500 dark:text-slate-400">No FVM or standalone Flutter SDK detected.</p>
							{/if}
							{#if environmentErrorTarget === 'all' || environmentErrorTarget === 'fvm' || environmentErrorTarget === 'flutter'}
								<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{environmentError}</p>
							{/if}
						</section>
						<section aria-labelledby="mobile-dev-project-heading" class="border-t border-slate-200 dark:border-slate-800 py-3 space-y-3" hidden={activeTab === 'android'}>
							<div>
								<h3 id="mobile-dev-project-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">{activeTab === 'run' ? 'Project to run' : 'Project compatibility'}</h3>
								<p class="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
									{activeTab === 'run'
										? 'Choose a Flutter project, then run it on the selected emulator.'
										: 'Read pubspec.yaml and install a compatible Flutter release through FVM.'}
								</p>
							</div>
							<div class="flex flex-col sm:flex-row gap-2">
								<label class="sr-only" for="mobile-dev-project">Project to scan</label>
								<select
									id="mobile-dev-project"
									class="min-w-0 flex-1 h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
									bind:value={selectedProjectId}
									disabled={scannableProjects.length === 0 || isScanningProject}
									onchange={(event) => {
										const projectId = event.currentTarget.value;
										selectedProjectId = projectId;
										projectScanPath = '';
										runArguments = '';
									selectedMakeTarget = '';
									setMobileDevProjectTarget(projectId, '', selectedAvd, runArguments, selectedMakeTarget);
										void scanProject(projectId, '');
									}}
								>
									{#if projectScanPath}
										<option value="">{selectedFolderName}</option>
									{:else if scannableProjects.length === 0}
										<option value="">No workspace projects</option>
									{:else if !selectedProjectId}
										<option value="" disabled>Select a project</option>
									{/if}
									{#each scannableProjects as project (project.id)}
										<option value={project.id}>{project.name}</option>
									{/each}
								</select>
								<button
									type="button"
									class="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
									onclick={() => (projectPathPickerOpen = true)}
									disabled={isScanningProject}
								>
									Choose folder
								</button>
								<button
									type="button"
									class="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
									onclick={() => void scanProject()}
									disabled={(!selectedProjectId && !projectScanPath && !mobileDevState.projectTarget.projectId && !mobileDevState.projectTarget.folderPath && scannableProjects.length === 0) || isScanningProject}
									title="Rescan selected project"
								>
									<Icon name="lucide:refresh-cw" class={`w-3.5 h-3.5 ${isScanningProject ? 'animate-spin' : ''}`} />
									{isScanningProject ? 'Scanning…' : 'Scan project'}
								</button>
							</div>
							{#if projectScanError}
								<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{projectScanError}</p>
							{:else if isScanningProject}
								<p class="text-xs text-slate-500 dark:text-slate-400" role="status">Reading project configuration…</p>
							{:else if projectScan?.isFlutterProject}
								<div class="space-y-2" hidden={activeTab !== 'flutter'}>
									<p class="text-xs text-slate-600 dark:text-slate-300">
										Flutter: <code class="font-mono">{projectScan.flutterConstraint ?? 'not specified'}</code>
										<span class="text-slate-400 dark:text-slate-500"> · </span>
										Dart: <code class="font-mono">{projectScan.dartConstraint ?? 'not specified'}</code>
									</p>
									{#if !fvmState?.installed}
										<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
											<p class="text-xs text-slate-500 dark:text-slate-400">{activeTab === 'run' ? 'Install FVM from the Flutter tab to browse compatible releases.' : 'Install FVM above to browse compatible releases.'}</p>
											{#if activeTab === 'run'}
												<button type="button" class="text-xs font-medium text-violet-700 dark:text-violet-300 hover:underline underline-offset-2" onclick={() => (activeTab = 'flutter')}>Open Flutter</button>
											{/if}
										</div>
									{:else if projectScan.flutterConstraint && !projectConstraintSupported}
										<p class="text-xs text-amber-700 dark:text-amber-400">Could not match this Flutter constraint to a release. Choose one from the full list.</p>
									{:else if recommendedFlutterReleases.length > 0}
										<div class="flex flex-wrap items-center gap-2">
											<span class="text-xs text-slate-500 dark:text-slate-400">Recommended:</span>
											{#each recommendedFlutterReleases as release (`${release.channel}:${release.version}`)}
												{@const installed = fvmState.versions.some((version) => version.name === release.version)}
												<button
													type="button"
													class="inline-flex items-center gap-1.5 min-h-9 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
													onclick={() => void useRecommendedFlutterVersion(release.version)}
																														disabled={fvmInstallStatus === 'running' || isRemovingFvmVersion || (installed && release.version === fvmState.globalVersion)}
												>
													{release.version}<span class="text-slate-400 dark:text-slate-500">{installed ? '· Set active' : '· Install'}</span>
												</button>
											{/each}
										</div>
									{:else if fvmState.availableVersions.length === 0}
										<p class="text-xs text-slate-500 dark:text-slate-400">Could not load the FVM release list. Enter a version below.</p>
									{:else}
										<p class="text-xs text-slate-500 dark:text-slate-400">No FVM release matches this Flutter constraint.</p>
									{/if}
								</div>
								<div class="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2.5" hidden={activeTab !== 'run'}>
									<div class="flex flex-wrap items-center justify-between gap-2">
										<h4 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Run on emulator</h4>
										{#if flutterRunStatus === 'running'}
											<span class="text-xs text-emerald-700 dark:text-emerald-400">Running</span>
										{:else if flutterRunStatus === 'stopping'}
											<span class="text-xs text-amber-700 dark:text-amber-400">Stopping</span>
										{:else if flutterRunStatus === 'failed'}
											<span class="text-xs text-rose-700 dark:text-rose-400">Run failed</span>
										{:else if flutterRunStatus === 'exited'}
											<span class="text-xs text-slate-500 dark:text-slate-400">Exited{flutterRunStatus && flutterRunCommand ? ` · ${flutterRunCommand}` : ''}</span>
										{/if}
									</div>
									{#if selectedMakeTarget}
										<p class="text-xs leading-5 text-slate-500 dark:text-slate-400">Runs this Makefile target from the selected project folder.</p>
									{:else}
										<p class="text-xs leading-5 text-slate-500 dark:text-slate-400">Uses the project’s FVM version and `.fvmrc` when present.</p>
									{/if}
									{#if projectScan.makeTargets.length > 0}
										<div class="space-y-1.5">
										<label class="text-xs font-medium text-slate-700 dark:text-slate-300" for="flutter-run-target">Run command</label>
										<select
											id="flutter-run-target"
											class="w-full h-10 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
											value={selectedMakeTarget}
											onchange={(event) => updateMakeTarget(event.currentTarget.value)}
											disabled={isStartingFlutterRun || flutterRunStatus === 'running' || flutterRunStatus === 'stopping'}
										>
											<option value="">Flutter run</option>
											{#each projectScan.makeTargets as target (target)}
												<option value={target}>make {target}</option>
											{/each}
										</select>
									</div>
									{/if}
									{#if !selectedMakeTarget}
										<div class="space-y-1.5">
										<label class="text-xs font-medium text-slate-700 dark:text-slate-300" for="flutter-run-arguments">Additional Run arguments</label>
										<input
											id="flutter-run-arguments"
											class="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
											value={runArguments}
											oninput={(event) => updateRunArguments(event.currentTarget.value)}
											placeholder="--flavor staging --dart-define=KEY=value"
											disabled={isStartingFlutterRun || flutterRunStatus === 'running' || flutterRunStatus === 'stopping'}
										/>
										<p class="text-[11px] text-slate-500 dark:text-slate-400">clopen saves these arguments with the project and adds them to <code class="font-mono">flutter run</code>.</p>
										</div>
									{/if}
									<p class="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={runCommandPreview}>{runCommandPreview}</p>
									{#if isStartingFlutterRun}
										<button type="button" class="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-60" disabled>
											<Icon name="lucide:loader-circle" class="w-4 h-4 animate-spin" />
											Starting Flutter…
										</button>
									{:else if (flutterRunStatus === 'running' || flutterRunStatus === 'stopping') && flutterRunAction === 'run'}
										<div class="flex flex-wrap gap-2">
											<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800" onclick={showRunDock}>Show run dock</button>
											<button
												type="button"
												class="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
												onclick={() => void sendFlutterRunInput('hot-reload')}
												disabled={flutterRunStatus !== 'running' || isSendingFlutterRunInput}
											>
												<Icon name="lucide:refresh-cw" class="w-3.5 h-3.5" />
												Hot reload
											</button>
											<button
												type="button"
												class="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
												onclick={() => void sendFlutterRunInput('hot-restart')}
												disabled={flutterRunStatus !== 'running' || isSendingFlutterRunInput}
											>
												<Icon name="lucide:rotate-cw" class="w-3.5 h-3.5" />
												Hot restart
											</button>
											<button
												type="button"
												class="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-rose-300 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
												onclick={() => void stopFlutterProject()}
												disabled={flutterRunStatus === 'stopping'}
											>
												{#if flutterRunStatus === 'stopping'}<Icon name="lucide:loader-circle" class="w-3.5 h-3.5 animate-spin" />{:else}<Icon name="lucide:square" class="w-3.5 h-3.5" />{/if}
												Stop run
											</button>
										</div>
									{:else if flutterRunStatus === 'running' || flutterRunStatus === 'stopping'}
										<p class="text-xs text-slate-500 dark:text-slate-400">A Flutter command is active in the Flutter tab.</p>
										<button type="button" class="text-xs font-medium text-violet-700 dark:text-violet-300 hover:underline underline-offset-2" onclick={() => (activeTab = 'flutter')}>Open Flutter tab</button>
									{:else}
										<div class="flex flex-wrap items-center gap-2">
										<button
											type="button"
											class="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
											onclick={() => void startFlutterProject()}
											disabled={!canRunFlutterProject || isStartingFlutterRun}
										>
											<Icon name="lucide:play" class="w-3.5 h-3.5" />
											Run
										</button>
										<button type="button" class="inline-flex items-center justify-center h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800" onclick={showRunDock}>Open run dock</button>
										</div>
										{#if !emulatorStatus.ready}
											<p class="text-xs text-slate-500 dark:text-slate-400">Start the selected emulator before running the project.</p>
										{:else if !selectedMakeTarget && !fvmState?.installed && !inspection?.flutter.installed}
											<p class="text-xs text-slate-500 dark:text-slate-400">Install FVM or Flutter before running this project.</p>
										{/if}
									{/if}
									{#if flutterRunAction === 'run' && flutterRunError}<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{flutterRunError}</p>{/if}
									{#if flutterRunAction === 'run' && flutterRunSessionId && flutterRunOutput.length > 0}
										<div class="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
											<div class="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-3 py-2">
												<p class="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={flutterRunCommand}>{flutterRunCommand}</p>
												{#if flutterDevToolsUrl}
													<a
														href={flutterDevToolsUrl}
														target="_blank"
														rel="noopener noreferrer"
														class="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
														title="Inspect app traffic in Flutter DevTools"
													>
														<Icon name="lucide:external-link" class="h-3.5 w-3.5" />
														Open DevTools
													</a>
												{/if}
											</div>
											<pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words bg-slate-950 px-3 py-2 text-[11px] leading-5 text-slate-200" aria-live="polite">{@html processAnsiCodes(cleanTerminalOutput(flutterRunOutput.join('')))}</pre>
										</div>
									{/if}
								</div>
							{:else if projectScan}
								<p class="text-xs text-slate-500 dark:text-slate-400">No Flutter project found in {projectScan.projectName}. Select another workspace project or folder.</p>
							{:else if !selectedProjectId && !projectScanPath}
								<p class="text-xs text-slate-500 dark:text-slate-400">Open a project in Clopen to scan its Flutter configuration.</p>
							{/if}
						</section>
						<section aria-labelledby="mobile-dev-flutter-commands-heading" class="border-t border-slate-200 dark:border-slate-800 py-3 space-y-3" hidden={activeTab !== 'flutter'}>
							<div>
								<h4 id="mobile-dev-flutter-commands-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Flutter commands</h4>
								<p class="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Run checks and project commands with the selected Flutter SDK.</p>
							</div>
							{#if isStartingFlutterRun}
								<p class="text-xs text-slate-500 dark:text-slate-400" role="status">Starting {flutterRunAction === 'run' ? 'Flutter run' : 'Flutter command'}…</p>
							{:else if (flutterRunStatus === 'running' || flutterRunStatus === 'stopping') && flutterRunAction === 'run'}
								<div class="flex flex-wrap items-center gap-2">
									<p class="mr-auto text-xs text-slate-500 dark:text-slate-400">Flutter app is running on the Run tab.</p>
									<button type="button" class="text-xs font-medium text-violet-700 dark:text-violet-300 hover:underline underline-offset-2" onclick={() => (activeTab = 'run')}>Open Run</button>
								</div>
							{:else if flutterRunStatus === 'running' || flutterRunStatus === 'stopping'}
								<div class="flex flex-wrap items-center gap-2">
									<span class="mr-auto min-w-0 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={flutterRunCommand}>{flutterRunCommand}</span>
									{#if flutterRunAction === 'licenses' && flutterRunStatus === 'running'}
										<button type="button" class="h-9 px-3 rounded-lg bg-violet-600 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-50" onclick={() => void sendFlutterRunInput('license-accept')} disabled={isSendingFlutterRunInput}>Accept current license</button>
										<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void sendFlutterRunInput('license-reject')} disabled={isSendingFlutterRunInput}>Reject</button>
									{/if}
									<button type="button" class="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-rose-300 dark:border-rose-900/70 text-xs font-medium text-rose-700 dark:text-rose-300 disabled:opacity-50" onclick={() => void stopFlutterProject()} disabled={flutterRunStatus === 'stopping'}>
										{#if flutterRunStatus === 'stopping'}<Icon name="lucide:loader-circle" class="w-3.5 h-3.5 animate-spin" />{:else}<Icon name="lucide:square" class="w-3.5 h-3.5" />{/if}
										Stop command
									</button>
								</div>
							{:else}
								<div class="flex flex-wrap gap-2">
									<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void startFlutterTool('doctor')} disabled={!canRunFlutterTools || isStartingFlutterRun}>Doctor</button>
									<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void startFlutterTool('licenses')} disabled={!canRunFlutterTools || isStartingFlutterRun}>Review Android licenses</button>
									<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void startFlutterTool('pub-get')} disabled={!canRunFlutterTools || isStartingFlutterRun}>Pub get</button>
									<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void startFlutterTool('analyze')} disabled={!canRunFlutterTools || isStartingFlutterRun}>Analyze</button>
									<button type="button" class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" onclick={() => void startFlutterTool('clean')} disabled={!canRunFlutterTools || isStartingFlutterRun} title="Remove generated build artifacts">Clean</button>
								</div>
								{#if !canRunFlutterTools}<p class="text-xs text-slate-500 dark:text-slate-400">Scan a Flutter project and install FVM or Flutter to enable these commands.</p>{/if}
							{/if}
							{#if flutterRunAction !== 'run' && flutterRunError}<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{flutterRunError}</p>{/if}
							{#if flutterRunSessionId && flutterRunAction !== 'run' && flutterRunOutput.length > 0}
								<div class="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
									<pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words bg-slate-950 px-3 py-2 text-[11px] leading-5 text-slate-200" aria-live="polite">{@html processAnsiCodes(cleanTerminalOutput(flutterRunOutput.join('')))}</pre>
								</div>
							{/if}
						</section>
						<div class="space-y-2.5" hidden={activeTab !== 'android'}>
						<ToolInstallCard tool="mobile-java" title="Java / JDK 17" description="JDK 17" />
						{#if !androidSdkReady}
							{#if inspection?.androidCli.installed}
								<label class="flex items-start gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs leading-5 text-amber-900 dark:text-amber-200">
									<input class="mt-0.5 accent-amber-600" type="checkbox" bind:checked={androidLicensesAccepted} />
									<span>I accept the <a class="font-semibold underline underline-offset-2" href="https://developer.android.com/studio/terms" target="_blank" rel="noopener noreferrer">Android SDK License</a>. Required before installing SDK packages.</span>
								</label>
								<ToolInstallCard
									tool="mobile-android-sdk"
									title="Install missing SDK packages"
									description="Uses the available SDK package manager."
									installAllowed={canInstallAndroidSdk}
									acceptLicenses={androidLicensesAccepted}
								/>
							{:else}
								<ToolInstallCard tool="mobile-android-cli" title="Android Command-line Tools" description="Manage Android SDK packages." />
						{/if}
						{/if}
						{#if inspection}
							<section aria-labelledby="mobile-dev-avd-install-heading" class="border-b border-slate-200 dark:border-slate-800 py-3 space-y-3">
								<div>
									<h4 id="mobile-dev-avd-install-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Virtual devices</h4>
									<p class="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Choose a device and Android version. Check the system image size before creating an AVD.</p>
								</div>
								{#if inspection.emulator.avds.length > 0}
									<div class="space-y-1.5">
										<label class="text-xs font-medium text-slate-700 dark:text-slate-300" for="mobile-dev-existing-avd">Existing AVD</label>
										<select
											id="mobile-dev-existing-avd"
											class="block w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
											bind:value={selectedAvd}
											disabled={isInstallingAndroidAvd || isLoading}
											onchange={(event) => selectAvd(event.currentTarget.value)}
										>
											{#each inspection.emulator.avds as avd (avd)}
												<option value={avd}>{avd}</option>
											{/each}
										</select>
									</div>
								{/if}
								{#if canCreateAndroidAvd}
								<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
									<label class="min-w-0 text-xs font-medium text-slate-700 dark:text-slate-300">
										Device profile
										<select
											class="mt-1 block w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
											bind:value={selectedAndroidDeviceId}
											disabled={isInstallingAndroidAvd || isLoading}
										>
											{#each ANDROID_AVD_DEVICE_OPTIONS as device (device.deviceId)}
												<option value={device.deviceId}>{device.label}</option>
											{/each}
										</select>
									</label>
									<label class="min-w-0 text-xs font-medium text-slate-700 dark:text-slate-300">
										Android version
										<select
											class="mt-1 block w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-60"
											bind:value={selectedAndroidApiLevel}
											disabled={isInstallingAndroidAvd || isLoading}
											onchange={(event) => {
												const apiLevel = Number(event.currentTarget.value) as AndroidAvdSelection['apiLevel'];
												void refreshAndroidAvdDownloadSize(apiLevel);
										}}
										>
											{#each ANDROID_AVD_API_OPTIONS as version (version.apiLevel)}
												<option value={version.apiLevel}>{version.label}</option>
											{/each}
										</select>
									</label>
								</div>
								{#if isLoadingAndroidAvdSize}
									<p class="text-xs text-slate-500 dark:text-slate-400" role="status">Checking system image size…</p>
								{:else if androidAvdDownloadSize?.apiLevel === selectedAndroidApiLevel}
									<p class="text-xs text-slate-600 dark:text-slate-300" role="status">
										Download size: <span class="font-semibold">{formatAndroidDownloadSize(androidAvdDownloadSize.bytes)}</span> ({androidAvdDownloadSize.abi}). SDK Manager skips the download if the image is already current. Unpacked files use more disk space.
									</p>
								{:else}
									<div class="flex flex-wrap items-center gap-2">
										<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{androidAvdSizeError || 'Could not read the image size. Check your connection and try again.'}</p>
										<button type="button" class="text-xs font-medium text-violet-700 dark:text-violet-300 hover:underline underline-offset-2 disabled:opacity-50" onclick={() => void refreshAndroidAvdDownloadSize()} disabled={isLoadingAndroidAvdSize}>Check size again</button>
									</div>
								{/if}
								{#if selectedAndroidAvdInstalled}
									<p class="text-xs text-emerald-700 dark:text-emerald-400" role="status">
										{#if selectedAndroidAvdRunSelected}{selectedAndroidAvdLabel} is selected for Run.{:else}{selectedAndroidAvdLabel} is installed. Choose it from Existing AVD above.{/if}
									</p>
								{:else}
									{#if androidSdkReady}
										<label class="flex items-start gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs leading-5 text-amber-900 dark:text-amber-200">
											<input class="mt-0.5 accent-amber-600" type="checkbox" bind:checked={androidLicensesAccepted} disabled={isInstallingAndroidAvd} />
											<span>I accept the <a class="font-semibold underline underline-offset-2" href="https://developer.android.com/studio/terms" target="_blank" rel="noopener noreferrer">Android SDK License</a>. Required before downloading the system image.</span>
										</label>
									{/if}
									{#key selectedAndroidAvdName}
										<ToolInstallCard
											tool="mobile-android-avd"
											title={selectedAndroidAvdLabel}
											description="Download system image and create AVD"
											installAllowed={canInstallAndroidAvd}
											acceptLicenses={androidLicensesAccepted}
											androidAvd={selectedAndroidAvd}
										/>
									{/key}
								{/if}
							{:else}
								<p class="text-xs leading-5 text-slate-500 dark:text-slate-400">
									{#if inspection.emulator.avds.length > 0}
										Existing AVDs are available above. Install Android Command-line Tools to create another.
									{:else}
										Install Android Command-line Tools and Android Emulator to create an AVD.
									{/if}
								</p>
							{/if}
							</section>
						{/if}
						</div>
					</div>
				{/key}
				<section
					aria-labelledby="mobile-dev-environment-heading"
					class="border-t border-slate-200 dark:border-slate-800 py-3 space-y-2.5"
					hidden={activeTab !== 'android' || (!androidEnvironmentStatus?.canConfigure && environmentErrorTarget !== 'android' && environmentErrorTarget !== 'all')}
				>
					<div>
						<h4 id="mobile-dev-environment-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Android and Java paths</h4>
						{#if androidEnvironmentStatus?.target}
							<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">Target: <span class="font-mono">{androidEnvironmentStatus.target}</span></p>
						{:else if androidEnvironmentStatus && !androidEnvironmentStatus.supported}
							<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">Automatic setup supports zsh, bash, sh, and Windows user environment.</p>
						{/if}
					</div>
					{#if androidEnvironmentPath || inspection?.java.path}
						<div class="space-y-2.5">
							{#if androidEnvironmentPath}
								<div class="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 sm:flex-row sm:items-center">
									<div class="min-w-0 flex-1">
										<p class="text-xs font-medium text-slate-700 dark:text-slate-300">{androidEnvironmentPath.label}</p>
										<p class="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={androidEnvironmentPath.path}>{androidEnvironmentPath.path}</p>
									</div>
									<span class={androidEnvironmentPathConfigured
										? 'inline-flex h-9 shrink-0 items-center rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-500 dark:text-slate-400'
										: 'inline-flex h-9 shrink-0 items-center rounded-lg border border-amber-300 dark:border-amber-800 px-3 text-xs font-medium text-amber-700 dark:text-amber-400'}
									>
										{androidEnvironmentPathConfigured ? 'Already in PATH' : 'Needs setup'}
									</span>
								</div>
							{/if}
							{#if inspection?.java.path}
								<div class="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 sm:flex-row sm:items-center">
									<div class="min-w-0 flex-1">
										<p class="text-xs font-medium text-slate-700 dark:text-slate-300">Java / JDK 17</p>
										<p class="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" title={inspection.java.path}>{inspection.java.path}</p>
									</div>
									<span class={javaEnvironmentPathConfigured
										? 'inline-flex h-9 shrink-0 items-center rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-500 dark:text-slate-400'
										: 'inline-flex h-9 shrink-0 items-center rounded-lg border border-amber-300 dark:border-amber-800 px-3 text-xs font-medium text-amber-700 dark:text-amber-400'}
									>
										{javaEnvironmentPathConfigured ? 'Already in PATH' : 'Needs setup'}
									</span>
								</div>
							{/if}
						</div>
					{/if}
					{#if environmentError && (environmentErrorTarget === 'android' || environmentErrorTarget === 'all')}
						<p class="text-xs text-rose-600 dark:text-rose-400" role="alert">{environmentError}</p>
					{:else if androidEnvironmentStatus?.configured}
						<p class="text-xs text-emerald-700 dark:text-emerald-400" role="status">
							{environmentAddedTarget === 'android' ? 'Added Android and Java paths. Open a new terminal to load changes.' : 'Android and Java paths are already configured.'}
						</p>
					{:else if androidEnvironmentStatus?.canConfigure && androidEnvironmentStatus.missingEntries.length > 0}
						<div class="space-y-1.5">
							<p class="text-xs font-medium text-slate-600 dark:text-slate-300">Missing environment entries</p>
							<ul class="space-y-1">
								{#each androidEnvironmentStatus.missingEntries as entry (entry)}
									<li class="flex min-w-0 items-start gap-2 text-xs">
										{#if entry.startsWith('PATH: ')}
											<span class="shrink-0 text-slate-500 dark:text-slate-400">PATH</span>
											<code class="min-w-0 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">{entry.slice('PATH: '.length)}</code>
										{:else}
											<span class="shrink-0 text-slate-500 dark:text-slate-400">Variable</span>
											<code class="min-w-0 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">{entry}</code>
										{/if}
									</li>
								{/each}
							</ul>
						</div>
					{:else if androidEnvironmentStatus && !androidEnvironmentStatus.canConfigure}
						<p class="text-xs text-slate-500 dark:text-slate-400">No installed mobile tools are ready to add.</p>
					{:else}
						<p class="text-xs text-slate-500 dark:text-slate-400" role="status">Checking installed tool paths…</p>
					{/if}
					<button
						type="button"
						class="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
						onclick={() => void addEnvironmentToPath('android')}
						disabled={isAddingEnvironment !== null || isLoadingEnvironment || !androidEnvironmentStatus?.supported || !androidEnvironmentStatus.canConfigure || androidEnvironmentStatus.configured}
					>
						{isAddingEnvironment === 'android' ? 'Updating…' : androidEnvironmentStatus?.configured ? 'Already configured' : 'Add Android and Java paths'}
					</button>
				</section>
			</section>
		</div>
	{/snippet}
</Modal>
<PathBrowser
	bind:isOpen={projectPathPickerOpen}
	onClose={() => (projectPathPickerOpen = false)}
	onSelect={(path) => {
		projectPathPickerOpen = false;
		selectedProjectId = '';
		projectScanPath = path;
		runArguments = '';
		selectedMakeTarget = '';
		setMobileDevProjectTarget(null, path, selectedAvd, runArguments, selectedMakeTarget);
		void scanProject('', path);
	}}
	title="Choose a Flutter project folder"
	confirmText="Scan folder"
	initialPath={selectedProjectPath}
	mode="directory"
	allowFolderActions={false}
/>
<Dialog
	bind:isOpen={removeFlutterVersionConfirmOpen}
	onClose={() => (removeFlutterVersionConfirmOpen = false)}
	type="warning"
	title="Uninstall Flutter SDK?"
	message={selectedInstalledFlutterVersion
		? `Remove Flutter ${selectedInstalledFlutterVersion.name} from the FVM cache? Projects using this version will need another SDK.`
		: 'Remove this Flutter SDK from the FVM cache?'}
	confirmText="Uninstall"
	cancelText="Cancel"
	onConfirm={() => void uninstallInstalledFlutterVersion()}
/>
