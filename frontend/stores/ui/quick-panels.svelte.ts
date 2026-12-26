/**
 * Quick Panels Store
 * SSOT for the open/closed state of top-level panels that can be triggered
 * from more than one entry point (sidebar footer buttons, Command Palette).
 * Data/logic for each panel still lives in its own feature store — this only
 * tracks whether the modal is visible.
 */

import { networkStore, type NetworkFeatureId } from '$frontend/stores/features/network.svelte';

interface QuickPanelsState {
	newProjectOpen: boolean;
	remoteAccessOpen: boolean;
	tunnelOpen: boolean;
	dbClientOpen: boolean;
	sshClientOpen: boolean;
	portsOpen: boolean;
	containersOpen: boolean;
	networkOpen: boolean;
	memoryOpen: boolean;
	notesOpen: boolean;
	deploymentsOpen: boolean;
	mobileDevOpen: boolean;
}

export const quickPanelsState = $state<QuickPanelsState>({
	newProjectOpen: false,
	remoteAccessOpen: false,
	tunnelOpen: false,
	dbClientOpen: false,
	sshClientOpen: false,
	portsOpen: false,
	containersOpen: false,
	networkOpen: false,
	memoryOpen: false,
	notesOpen: false,
	deploymentsOpen: false,
	mobileDevOpen: false
});

export function openNewProjectDialog() {
	quickPanelsState.newProjectOpen = true;
}

export function closeNewProjectDialog() {
	quickPanelsState.newProjectOpen = false;
}

export function openRemoteAccessDialog() {
	quickPanelsState.remoteAccessOpen = true;
}

export function closeRemoteAccessDialog() {
	quickPanelsState.remoteAccessOpen = false;
}

export function openTunnelDialog() {
	quickPanelsState.tunnelOpen = true;
}

export function closeTunnelDialog() {
	quickPanelsState.tunnelOpen = false;
}

export function openDbClientDialog() {
	quickPanelsState.dbClientOpen = true;
}

export function closeDbClientDialog() {
	quickPanelsState.dbClientOpen = false;
}

export function openSshClientDialog() {
	quickPanelsState.sshClientOpen = true;
}

export function closeSshClientDialog() {
	quickPanelsState.sshClientOpen = false;
}

export function openPortsDialog() {
	quickPanelsState.portsOpen = true;
}

export function closePortsDialog() {
	quickPanelsState.portsOpen = false;
}

export function openContainersDialog() {
	quickPanelsState.containersOpen = true;
}

export function closeContainersDialog() {
	quickPanelsState.containersOpen = false;
}

export function openNetworkDialog(feature?: NetworkFeatureId) {
	if (feature) networkStore.setActiveFeature(feature);
	quickPanelsState.networkOpen = true;
}

export function closeNetworkDialog() {
	quickPanelsState.networkOpen = false;
}

export function openMemoryDialog() {
	quickPanelsState.memoryOpen = true;
}

export function closeMemoryDialog() {
	quickPanelsState.memoryOpen = false;
}

export function openNotesDialog() {
	quickPanelsState.notesOpen = true;
}

export function closeNotesDialog() {
	quickPanelsState.notesOpen = false;
}

export function openDeploymentsDialog() {
	quickPanelsState.deploymentsOpen = true;
}

export function closeDeploymentsDialog() {
	quickPanelsState.deploymentsOpen = false;
}

export function openMobileDevDialog() {
	quickPanelsState.mobileDevOpen = true;
}

export function closeMobileDevDialog() {
	quickPanelsState.mobileDevOpen = false;
}
