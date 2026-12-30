<script lang="ts">
	import MenuSurface from '$frontend/components/common/overlay/MenuSurface.svelte';
	import { clickOutside } from '$frontend/utils/click-outside';
	import ws from '$frontend/utils/ws';
	import { mobileDevState } from '$frontend/stores/features/mobile-dev.svelte';
	import NavigatorButton from './NavigatorButton.svelte';
	import ToolsGrid from './ToolsGrid.svelte';
	import { toolsActive } from './tools';

	const { collapsed = false }: { collapsed?: boolean } = $props();

	let isOpen = $state(false);

	function toggleMenu(): void {
		isOpen = !isOpen;
		if (isOpen) void refreshMobileDevActivity();
	}

	async function refreshMobileDevActivity(): Promise<void> {
		try {
			const status = await ws.http('mobile-dev:emulator-running', {});
			mobileDevState.emulatorRunning = status.running;
		} catch {
			// Keep the last known activity state if the mobile probe is unavailable.
		}
	}
</script>

<div class="relative" use:clickOutside={() => (isOpen = false)}>
	<NavigatorButton label="Tools" icon="lucide:wrench" {collapsed} expanded={isOpen} busy={toolsActive()} onClick={toggleMenu} />
	{#if isOpen}
		<!-- Capped and scrolling: it grows with every tool, upward from the bottom of the sidebar. -->
		<MenuSurface prefer="start" width="w-96" class="max-h-[28rem]" label="Tools" onClose={() => (isOpen = false)}>
			<div class="flex flex-col gap-4 py-3"><ToolsGrid onPick={() => (isOpen = false)} /></div>
		</MenuSurface>
	{/if}
</div>
