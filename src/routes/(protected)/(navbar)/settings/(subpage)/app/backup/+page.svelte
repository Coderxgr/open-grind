<!-- eslint-disable svelte/max-lines-per-block -- Restore workflow state machine and handlers. -->
<script lang="ts">
	import { version } from "$app/env";
	import { page } from "$app/state";
	import { onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		clearRecoveryMarker,
		readRecoveryMarker,
		type RestoreDiagnostic,
		type RestoreUiState,
	} from "#lib/phase05/backup-restore-state.ts";
	import {
		availableCategoriesOf,
		type BackupCategoryKey,
		computeAccountScopeTag,
		createEncryptedBackup,
		decryptAndValidateBackup,
		MAX_BACKUP_FILE_BYTES,
		MIN_BACKUP_PASSWORD_LEN,
		type RestoreConflictMode,
		type RestoreParseResult,
	} from "#lib/phase05/backup.ts";
	import {
		applyTransactionalRestore,
		buildSelectedBackupPayload,
		type CategorySelection,
		countSelected,
		mapBackupErrorMessage,
		saveEncryptedBackupFile,
	} from "./backup-orchestrator.ts";

	let password = $state("");
	let confirmPassword = $state("");
	let restorePassword = $state("");
	let showCreatePassword = $state(false);
	let showRestorePassword = $state(false);
	let backupSelection = $state<CategorySelection>({
		settings: true,
		savedLocations: true,
		savedPhrases: true,
	});
	let restoreSelection = $state<CategorySelection>({
		settings: false,
		savedLocations: false,
		savedPhrases: false,
	});
	let availableRestore = $state<Record<BackupCategoryKey, boolean>>({
		settings: false,
		savedLocations: false,
		savedPhrases: false,
	});
	let conflictMode = $state<RestoreConflictMode>("merge");
	let crossAccountMismatch = $state(false);
	let allowCrossAccount = $state(false);
	let busy = $state(false);
	let restoreState = $state<RestoreUiState>("IDLE");
	let lastDiagnostic = $state<RestoreDiagnostic | null>(null);
	let statusText = $state<string | null>(null);
	let errorText = $state<string | null>(null);
	let restoreRaw = $state<string | null>(null);
	let pickedFileName = $state<string | null>(null);
	let preview = $state<RestoreParseResult | null>(null);

	onMount(() => {
		const pending = readRecoveryMarker();
		if (pending) {
			restoreState = "RECOVERY_REQUIRED";
			lastDiagnostic = {
				stage: pending.stage,
				category: pending.category,
				mode: pending.mode,
				errorCode: pending.errorCode,
				rollbackVerified: false,
			};
			errorText = `Recovery required after interrupted restore (${pending.stage} / ${pending.category}).`;
		}
	});

	const activeProfileId = $derived(
		page.data.ourProfileId !== null && page.data.ourProfileId !== undefined
			? String(page.data.ourProfileId)
			: null,
	);
	const backupSelectedCount = $derived(countSelected(backupSelection));
	const restoreSelectedCount = $derived(countSelected(restoreSelection));
	const backupScopeLabel = $derived(
		backupSelection.savedLocations || backupSelection.savedPhrases
			? t("settings.backupRestore.scopeAccount")
			: t("settings.backupRestore.scopeGlobal"),
	);

	function clearPasswords(): void {
		password = "";
		confirmPassword = "";
		restorePassword = "";
		showCreatePassword = false;
		showRestorePassword = false;
	}

	function setAllBackup(value: boolean): void {
		backupSelection = {
			settings: value,
			savedLocations: value,
			savedPhrases: value,
		};
	}

	function setAllRestore(value: boolean): void {
		restoreSelection = {
			settings: value && availableRestore.settings,
			savedLocations: value && availableRestore.savedLocations,
			savedPhrases: value && availableRestore.savedPhrases,
		};
	}

	async function createBackup(): Promise<void> {
		errorText = null;
		statusText = null;
		if (backupSelectedCount === 0) {
			errorText = t("settings.backupRestore.noCategorySelected");
			return;
		}
		if (password.length < MIN_BACKUP_PASSWORD_LEN) {
			errorText = t("settings.backupRestore.passwordShort");
			return;
		}
		if (password !== confirmPassword) {
			errorText = t("settings.backupRestore.passwordMismatch");
			return;
		}
		busy = true;
		try {
			const payload = await buildSelectedBackupPayload({
				selection: backupSelection,
				rawAppVersion: version,
				profileId: activeProfileId,
			});
			const envelope = await createEncryptedBackup({ payload, password });
			const saved = await saveEncryptedBackupFile(envelope);
			statusText = t("settings.backupRestore.encryptedSuccess", {
				name: saved.displayName,
			});
			clearPasswords();
		} catch (err) {
			errorText = mapBackupErrorMessage(err);
		} finally {
			busy = false;
		}
	}

	async function onFilePicked(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		errorText = null;
		statusText = null;
		preview = null;
		allowCrossAccount = false;
		crossAccountMismatch = false;
		try {
			if (file.size > MAX_BACKUP_FILE_BYTES) {
				restoreRaw = null;
				pickedFileName = null;
				errorText = t("settings.backupRestore.tooLargeError");
				return;
			}
			restoreRaw = await file.text();
			pickedFileName = file.name;
		} catch {
			restoreRaw = null;
			pickedFileName = null;
			errorText = t("settings.backupRestore.corruptedError");
		} finally {
			input.value = "";
		}
	}

	async function validateRestore(): Promise<void> {
		if (!restoreRaw || restoreState === "RECOVERY_REQUIRED") return;
		errorText = null;
		statusText = null;
		lastDiagnostic = null;
		restoreState = "VALIDATING";
		busy = true;
		allowCrossAccount = false;
		crossAccountMismatch = false;
		try {
			const parsed = await decryptAndValidateBackup({
				rawJson: restoreRaw,
				password: restorePassword || null,
			});
			const avail = availableCategoriesOf(parsed);
			availableRestore = avail;
			restoreSelection = { ...avail };
			if (
				parsed.kind === "encrypted" &&
				parsed.payload.accountScopeTag &&
				activeProfileId
			) {
				const tag = await computeAccountScopeTag(activeProfileId);
				crossAccountMismatch = Boolean(
					tag && parsed.payload.accountScopeTag !== tag,
				);
			}
			preview = parsed;
			restoreState = "READY";
			statusText =
				parsed.kind === "legacy-unencrypted"
					? t("settings.backupRestore.legacyWarning")
					: t("settings.backupRestore.previewReady");
		} catch (err) {
			preview = null;
			restoreState = "IDLE";
			errorText = mapBackupErrorMessage(err);
		} finally {
			busy = false;
		}
	}

	async function applyRestore(): Promise<void> {
		if (busy || restoreState === "RECOVERY_REQUIRED") return;
		if (!preview || restoreSelectedCount === 0) {
			errorText = t("settings.backupRestore.noCategorySelected");
			statusText = null;
			return;
		}
		if (crossAccountMismatch && !allowCrossAccount) {
			errorText = t("settings.backupRestore.accountMismatchError");
			statusText = null;
			return;
		}
		busy = true;
		// Clear stale "preview ready" message so contradictory banners never coexist.
		statusText = null;
		errorText = null;
		lastDiagnostic = null;
		restoreState = "RESTORING";
		try {
			const outcome = await applyTransactionalRestore({
				preview,
				selection: restoreSelection,
				conflictMode,
				profileId: activeProfileId,
				allowCrossAccount,
			});
			if (outcome.state === "SUCCESS") {
				preview = null;
				restoreRaw = null;
				pickedFileName = null;
				allowCrossAccount = false;
				crossAccountMismatch = false;
				clearPasswords();
				restoreState = "SUCCESS";
				statusText = t("settings.backupRestore.restoreSuccess", {
					summary: outcome.summary,
				});
			} else if (outcome.state === "RECOVERY_REQUIRED") {
				restoreState = "RECOVERY_REQUIRED";
				lastDiagnostic = outcome.diagnostic ?? null;
				errorText =
					"Restore failed and rollback could not be fully verified. Recovery is required before retrying.";
			} else {
				restoreState = "FAILED_ROLLED_BACK";
				lastDiagnostic = outcome.diagnostic ?? null;
				errorText = t("settings.backupRestore.restoreRollback");
			}
		} catch (err) {
			const code = err instanceof Error ? err.message : "";
			restoreState = "READY";
			errorText =
				code === "account-mismatch"
					? t("settings.backupRestore.accountMismatchError")
					: t("settings.backupRestore.restoreRollback");
		} finally {
			busy = false;
		}
	}

	function acknowledgeRecovery(): void {
		clearRecoveryMarker();
		lastDiagnostic = null;
		errorText = null;
		statusText = null;
		restoreState = preview ? "READY" : "IDLE";
	}

	function cancelRestore(): void {
		preview = null;
		restoreRaw = null;
		pickedFileName = null;
		restorePassword = "";
		showRestorePassword = false;
		allowCrossAccount = false;
		crossAccountMismatch = false;
		errorText = null;
		statusText = null;
		lastDiagnostic = null;
		restoreState = readRecoveryMarker() ? "RECOVERY_REQUIRED" : "IDLE";
	}
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<h2
			class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("settings.backupRestore.backupSectionHeading")}
		</h2>
		<div
			class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4"
		>
			<div>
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
			</div>

			<div
				class="flex flex-col gap-2 rounded-xl border border-border bg-background/50 p-3"
			>
				<div class="flex items-center justify-between gap-2 text-xs">
					<span class="font-medium"
						>{t("settings.backupRestore.selectedCount", {
							count: backupSelectedCount,
						})}</span
					>
					<div class="flex gap-1">
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onclick={() => setAllBackup(true)}
						>
							{t("settings.backupRestore.selectAll")}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onclick={() => setAllBackup(false)}
						>
							{t("settings.backupRestore.deselectAll")}
						</Button>
					</div>
				</div>
				<div class="flex items-start justify-between gap-3 py-1">
					<div class="min-w-0">
						<p class="text-sm font-medium">
							{t("settings.backupRestore.catSettings")}
						</p>
						<p class="text-xs text-muted-foreground">
							{t("settings.backupRestore.catSettingsDesc")}
						</p>
					</div>
					<Switch
						bind:checked={backupSelection.settings}
						aria-label={t("settings.backupRestore.catSettings")}
					/>
				</div>
				<div
					class="flex items-start justify-between gap-3 border-t border-border py-1 pt-2"
				>
					<div class="min-w-0">
						<p class="text-sm font-medium">
							{t("settings.backupRestore.catLocations")}
						</p>
						<p class="text-xs text-muted-foreground">
							{t("settings.backupRestore.catLocationsDesc")}
						</p>
					</div>
					<Switch
						bind:checked={backupSelection.savedLocations}
						aria-label={t("settings.backupRestore.catLocations")}
					/>
				</div>
				<div
					class="flex items-start justify-between gap-3 border-t border-border py-1 pt-2"
				>
					<div class="min-w-0">
						<p class="text-sm font-medium">
							{t("settings.backupRestore.catPhrases")}
						</p>
						<p class="text-xs text-muted-foreground">
							{t("settings.backupRestore.catPhrasesDesc")}
						</p>
					</div>
					<Switch
						bind:checked={backupSelection.savedPhrases}
						aria-label={t("settings.backupRestore.catPhrases")}
					/>
				</div>
				<p class="text-xs text-muted-foreground">{backupScopeLabel}</p>
			</div>

			<div class="flex flex-col gap-2">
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
				<div
					class="flex items-center justify-between gap-2 text-xs text-muted-foreground"
				>
					<span
						>{password.length >= MIN_BACKUP_PASSWORD_LEN
							? t("settings.backupRestore.passwordStrengthGood")
							: t(
									"settings.backupRestore.passwordStrengthWeak",
								)}</span
					>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onclick={() =>
							(showCreatePassword = !showCreatePassword)}
					>
						{showCreatePassword
							? t("settings.backupRestore.hidePassword")
							: t("settings.backupRestore.showPassword")}
					</Button>
				</div>
				<Button
					type="button"
					disabled={busy || backupSelectedCount === 0}
					onclick={() => void createBackup()}
				>
					{t("settings.backupRestore.createButton")}
				</Button>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1.5">
		<h2
			class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("settings.backupRestore.restoreSectionHeading")}
		</h2>
		<div
			class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4"
		>
			<p class="text-sm font-semibold">
				{t("settings.backupRestore.restoreTitle")}
			</p>
			<input
				type="file"
				accept=".json,.rgbackup.json"
				onchange={(e) => void onFilePicked(e)}
				class="text-xs"
			/>
			{#if pickedFileName}
				<p class="truncate font-mono text-xs text-muted-foreground">
					{pickedFileName}
				</p>
			{/if}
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
				<div
					class="flex flex-col gap-2.5 rounded-xl border border-border bg-background/60 p-3 text-xs"
				>
					<p class="font-semibold">
						{t("settings.backupRestore.previewTitle")}
					</p>
					<div class="flex items-center justify-between gap-2">
						<span class="text-muted-foreground"
							>{t("settings.backupRestore.previewVersion")}</span
						>
						<Badge variant="secondary"
							>{preview.kind === "encrypted"
								? `v${preview.payload.version}`
								: "v1"}</Badge
						>
					</div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-muted-foreground"
							>{t(
								"settings.backupRestore.previewEncryption",
							)}</span
						>
						<Badge
							variant={preview.kind === "encrypted"
								? "secondary"
								: "destructive"}
						>
							{preview.kind === "encrypted"
								? t(
										"settings.backupRestore.previewEncryptedYes",
									)
								: t(
										"settings.backupRestore.previewEncryptedNo",
									)}
						</Badge>
					</div>
					{#if preview.kind === "encrypted"}
						<div class="flex items-center justify-between gap-2">
							<span class="text-muted-foreground"
								>{t(
									"settings.backupRestore.previewCreatedAt",
								)}</span
							>
							<span>{preview.createdAt}</span>
						</div>
					{/if}

					<div class="border-t border-border pt-2">
						<div
							class="mb-1 flex items-center justify-between gap-2"
						>
							<span class="font-medium"
								>{t(
									"settings.backupRestore.previewCategories",
								)}</span
							>
							<div class="flex gap-1">
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onclick={() => setAllRestore(true)}
									>{t(
										"settings.backupRestore.selectAll",
									)}</Button
								>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onclick={() => setAllRestore(false)}
									>{t(
										"settings.backupRestore.deselectAll",
									)}</Button
								>
							</div>
						</div>
						<div class="flex flex-col gap-2">
							<div
								class="flex items-center justify-between gap-2"
							>
								<span
									>{t(
										"settings.backupRestore.catSettings",
									)}{#if !availableRestore.settings}
										— {t(
											"settings.backupRestore.notIncluded",
										)}{/if}</span
								>
								<Switch
									disabled={!availableRestore.settings}
									bind:checked={restoreSelection.settings}
									aria-label={t(
										"settings.backupRestore.catSettings",
									)}
								/>
							</div>
							<div
								class="flex items-center justify-between gap-2"
							>
								<span
									>{t(
										"settings.backupRestore.catLocations",
									)}{#if !availableRestore.savedLocations}
										— {t(
											"settings.backupRestore.notIncluded",
										)}{/if}</span
								>
								<Switch
									disabled={!availableRestore.savedLocations}
									bind:checked={
										restoreSelection.savedLocations
									}
									aria-label={t(
										"settings.backupRestore.catLocations",
									)}
								/>
							</div>
							<div
								class="flex items-center justify-between gap-2"
							>
								<span
									>{t(
										"settings.backupRestore.catPhrases",
									)}{#if !availableRestore.savedPhrases}
										— {t(
											"settings.backupRestore.notIncluded",
										)}{/if}</span
								>
								<Switch
									disabled={!availableRestore.savedPhrases}
									bind:checked={restoreSelection.savedPhrases}
									aria-label={t(
										"settings.backupRestore.catPhrases",
									)}
								/>
							</div>
						</div>
					</div>

					{#if restoreSelection.savedLocations || restoreSelection.savedPhrases}
						<div
							class="flex flex-col gap-1.5 border-t border-border pt-2"
						>
							<div class="flex gap-2">
								<Button
									type="button"
									size="sm"
									variant={conflictMode === "merge"
										? "default"
										: "outline"}
									onclick={() => (conflictMode = "merge")}
								>
									{t("settings.backupRestore.modeMerge")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant={conflictMode === "replace"
										? "destructive"
										: "outline"}
									onclick={() => (conflictMode = "replace")}
								>
									{t("settings.backupRestore.modeReplace")}
								</Button>
							</div>
							{#if conflictMode === "replace"}
								<p class="text-destructive">
									{t("settings.backupRestore.replaceWarning")}
								</p>
							{/if}
						</div>
					{/if}

					{#if crossAccountMismatch}
						<div
							class="flex items-start justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2"
						>
							<p class="text-destructive">
								{t(
									"settings.backupRestore.crossAccountWarning",
								)}
							</p>
							<Switch
								bind:checked={allowCrossAccount}
								aria-label={t(
									"settings.backupRestore.confirmCrossAccount",
								)}
							/>
						</div>
					{/if}

					<p class="text-muted-foreground">
						{t("settings.backupRestore.previewExclusions")}
					</p>
					<div class="flex gap-2 pt-1">
						<Button
							type="button"
							disabled={busy || restoreSelectedCount === 0}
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
	</section>

	{#if errorText}
		<div
			role="alert"
			class="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
		>
			<p>{errorText}</p>
			{#if lastDiagnostic}
				<!-- eslint-disable-next-line no-restricted-syntax -- sanitized machine diagnostic tokens -->
				<p class="font-mono text-xs opacity-80">
					{lastDiagnostic.stage} / {lastDiagnostic.category} / {lastDiagnostic.mode}
					/ {lastDiagnostic.rollbackVerified
						? "verified"
						: "unverified"} / {lastDiagnostic.errorCode}
				</p>
			{/if}
			{#if restoreState === "RECOVERY_REQUIRED"}
				<div>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onclick={acknowledgeRecovery}
					>
						{t("settings.backupRestore.cancel")}
					</Button>
				</div>
			{/if}
		</div>
	{/if}
	{#if statusText}
		<p
			role="status"
			class="rounded-xl border border-border bg-card p-3 text-xs"
		>
			{statusText}
		</p>
	{/if}
</div>
