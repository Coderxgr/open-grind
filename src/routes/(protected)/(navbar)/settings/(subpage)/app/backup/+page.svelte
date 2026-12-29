<script lang="ts">
	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		BACKUP_FORMAT_VERSION,
		buildBackupFilename,
		createEncryptedBackup,
		decryptAndValidateBackup,
		MIN_BACKUP_PASSWORD_LEN,
		type RestoreParseResult,
	} from "#lib/phase05/backup.ts";

	let password = $state("");
	let confirmPassword = $state("");
	let restorePassword = $state("");
	let showCreatePassword = $state(false);
	let showRestorePassword = $state(false);
	let includePlaces = $state(false);
	let busy = $state(false);
	let statusText = $state<string | null>(null);
	let errorText = $state<string | null>(null);
	let restoreRaw = $state<string | null>(null);
	let preview = $state<RestoreParseResult | null>(null);

	function clearPasswords(): void {
		password = "";
		confirmPassword = "";
		restorePassword = "";
		showCreatePassword = false;
		showRestorePassword = false;
	}

	async function createBackup(): Promise<void> {
		errorText = null;
		statusText = null;
		if (
			password.length < MIN_BACKUP_PASSWORD_LEN ||
			password !== confirmPassword
		) {
			errorText = t("settings.backupRestore.passwordMismatch");
			return;
		}
		busy = true;
		try {
			const prefs = preferencesSnapshot();
			const envelope = await createEncryptedBackup({
				password,
				payload: {
					version: BACKUP_FORMAT_VERSION,
					createdAt: new Date().toISOString(),
					appVersion: "0.1.0-rc.3-dev",
					categories: {
						appearance: true,
						grid: true,
						browsePresets: true,
						quickReplies: true,
						archiveChats: true,
						favoriteFolders: true,
						places: includePlaces,
					},
					appearance: {
						themeSource: prefs.themeSource,
						themePresetId: prefs.themePresetId,
						dynamicColorsEnabled: prefs.dynamicColorsEnabled,
						navBarStyle: prefs.navBarStyle,
						navTabOrder: prefs.navTabOrder,
						showNavLabels: prefs.showNavLabels,
						fontFamily: prefs.fontFamily,
						fontSizePreset: prefs.fontSizePreset,
						animationMode: prefs.animationMode,
						chatBubbleShape: prefs.chatBubbleShape,
						chatBubbleOpacity: prefs.chatBubbleOpacity,
						chatBubbleCustomIn: prefs.chatBubbleCustomIn,
						chatBubbleCustomOut: prefs.chatBubbleCustomOut,
					},
					grid: {
						profileGridColumns: prefs.profileGridColumns,
						cardDensity: prefs.cardDensity,
						albumGridColumns: prefs.albumGridColumns,
						browseViewMode: prefs.browseViewMode,
					},
				},
			});
			const blob = new Blob([JSON.stringify(envelope, null, 2)], {
				type: "application/json",
			});
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = buildBackupFilename();
			link.click();
			URL.revokeObjectURL(url);
			statusText = t("settings.backupRestore.encryptedSuccess");
			clearPasswords();
		} catch {
			errorText = t("settings.backupRestore.decryptError");
		} finally {
			busy = false;
		}
	}

	async function onFilePicked(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		restoreRaw = await file.text();
		preview = null;
		errorText = null;
		statusText = null;
	}

	async function validateRestore(): Promise<void> {
		if (!restoreRaw) return;
		errorText = null;
		statusText = null;
		busy = true;
		try {
			preview = await decryptAndValidateBackup({
				rawJson: restoreRaw,
				password: restorePassword || null,
			});
			statusText =
				preview.kind === "legacy-unencrypted"
					? t("settings.backupRestore.legacyWarning")
					: t("settings.backupRestore.previewReady");
		} catch {
			preview = null;
			errorText = t("settings.backupRestore.decryptError");
		} finally {
			busy = false;
		}
	}

	async function applyRestore(): Promise<void> {
		if (!preview) return;
		busy = true;
		errorText = null;
		const prev = preferencesSnapshot();
		const rollbackPatch = {
			themeSource: prev.themeSource,
			themePresetId: prev.themePresetId,
			dynamicColorsEnabled: prev.dynamicColorsEnabled,
			navBarStyle: prev.navBarStyle,
			navTabOrder: prev.navTabOrder,
			showNavLabels: prev.showNavLabels,
			fontFamily: prev.fontFamily,
			fontSizePreset: prev.fontSizePreset,
			animationMode: prev.animationMode,
			chatBubbleShape: prev.chatBubbleShape,
			chatBubbleOpacity: prev.chatBubbleOpacity,
			chatBubbleCustomIn: prev.chatBubbleCustomIn,
			chatBubbleCustomOut: prev.chatBubbleCustomOut,
			profileGridColumns: prev.profileGridColumns,
			cardDensity: prev.cardDensity,
			albumGridColumns: prev.albumGridColumns,
			browseViewMode: prev.browseViewMode,
		};
		try {
			if (preview.kind === "encrypted") {
				const { appearance, grid } = preview.payload;
				await setPreferences({
					...(appearance ?? {}),
					...(grid ?? {}),
				});
			}
			preview = null;
			restoreRaw = null;
			clearPasswords();
			statusText = t("settings.backupRestore.restoreSuccess");
		} catch {
			await setPreferences(rollbackPatch).catch(() => undefined);
			errorText = t("settings.backupRestore.restoreRollback");
		} finally {
			busy = false;
		}
	}

	function cancelRestore(): void {
		preview = null;
		restoreRaw = null;
		restorePassword = "";
		showRestorePassword = false;
		errorText = null;
		statusText = null;
	}
</script>

<div class="flex flex-col gap-4">
	<div class="rounded-2xl border border-border bg-card p-4">
		<p class="text-sm font-semibold">
			{t("settings.backupRestore.createTitle")}
		</p>
		<p class="mt-1 text-xs text-muted-foreground">
			{t("settings.backupRestore.description")}
		</p>
		<p class="mt-1 text-xs text-muted-foreground">
			{t("settings.backupRestore.exclusionsNote")}
		</p>
		<p class="mt-1 text-xs text-muted-foreground">
			{t("settings.backupRestore.formatInfo")}
		</p>

		<div class="mt-3 flex flex-col gap-2">
			<Input
				type={showCreatePassword ? "text" : "password"}
				autocomplete="new-password"
				bind:value={password}
				placeholder={t("settings.backupRestore.password")}
			/>
			<Input
				type={showCreatePassword ? "text" : "password"}
				autocomplete="new-password"
				bind:value={confirmPassword}
				placeholder={t("settings.backupRestore.confirmPassword")}
			/>
			<div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
				<span>
					{password.length >= MIN_BACKUP_PASSWORD_LEN
						? t("settings.backupRestore.passwordStrengthGood")
						: t("settings.backupRestore.passwordStrengthWeak")}
				</span>
				<Button
					type="button"
					size="sm"
					variant="ghost"
					onclick={() => (showCreatePassword = !showCreatePassword)}
				>
					{showCreatePassword
						? t("settings.backupRestore.hidePassword")
						: t("settings.backupRestore.showPassword")}
				</Button>
			</div>
			<div class="flex items-center justify-between gap-2 py-1">
				<span class="text-xs">
					{t("settings.backupRestore.includePlaces")}
				</span>
				<Switch
					bind:checked={includePlaces}
					aria-label={t("settings.backupRestore.includePlaces")}
				/>
			</div>
			<Button
				type="button"
				disabled={busy}
				onclick={() => void createBackup()}
			>
				{t("settings.backupRestore.createButton")}
			</Button>
		</div>
	</div>

	<div class="rounded-2xl border border-border bg-card p-4">
		<p class="text-sm font-semibold">
			{t("settings.backupRestore.restoreTitle")}
		</p>
		<div class="mt-3 flex flex-col gap-2">
			<input
				type="file"
				accept=".json,.rgbackup.json"
				onchange={(e) => void onFilePicked(e)}
				class="text-xs"
			/>
			<Input
				type={showRestorePassword ? "text" : "password"}
				autocomplete="off"
				bind:value={restorePassword}
				placeholder={t("settings.backupRestore.password")}
			/>
			<div class="flex justify-end">
				<Button
					type="button"
					size="sm"
					variant="ghost"
					onclick={() => (showRestorePassword = !showRestorePassword)}
				>
					{showRestorePassword
						? t("settings.backupRestore.hidePassword")
						: t("settings.backupRestore.showPassword")}
				</Button>
			</div>
			<Button
				type="button"
				variant="secondary"
				disabled={busy || !restoreRaw}
				onclick={() => void validateRestore()}
			>
				{t("settings.backupRestore.restoreButton")}
			</Button>

			{#if preview}
				<div class="mt-2 flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3 text-xs">
					<p class="font-semibold">
						{t("settings.backupRestore.previewTitle")}
					</p>
					<div class="flex items-center justify-between gap-2">
						<span class="text-muted-foreground">
							{t("settings.backupRestore.previewVersion")}
						</span>
						<Badge variant="secondary">
							{preview.kind === "encrypted"
								? `v${preview.payload.version}`
								: "v1"}
						</Badge>
					</div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-muted-foreground">
							{t("settings.backupRestore.previewEncryption")}
						</span>
						<Badge
							variant={preview.kind === "encrypted"
								? "secondary"
								: "destructive"}
						>
							{preview.kind === "encrypted"
								? t("settings.backupRestore.previewEncryptedYes")
								: t("settings.backupRestore.previewEncryptedNo")}
						</Badge>
					</div>
					{#if preview.kind === "encrypted"}
						<div class="flex items-center justify-between gap-2">
							<span class="text-muted-foreground">
								{t("settings.backupRestore.previewCreatedAt")}
							</span>
							<span>{preview.createdAt}</span>
						</div>
					{/if}
					<p class="text-muted-foreground">
						{t("settings.backupRestore.previewExclusions")}
					</p>
					<div class="flex gap-2 pt-1">
						<Button
							type="button"
							disabled={busy}
							onclick={() => void applyRestore()}
						>
							{t("settings.backupRestore.applyRestore")}
						</Button>
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							onclick={cancelRestore}
						>
							{t("settings.backupRestore.cancel")}
						</Button>
					</div>
				</div>
			{/if}
		</div>
	</div>

	{#if errorText}
		<p role="alert" class="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
			{errorText}
		</p>
	{/if}
	{#if statusText}
		<p role="status" class="rounded-xl border border-border bg-card p-3 text-xs">
			{statusText}
		</p>
	{/if}
</div>
