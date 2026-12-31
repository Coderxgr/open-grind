/* eslint max-lines: ["error", { "max": 720, "skipBlankLines": true, "skipComments": true }] -- Coordinated multi-store restore transaction with verified rollback. */
import { invoke } from "@tauri-apps/api/core";

import {
	accountEpoch,
	isAccountEpochCurrent,
} from "#lib/api/account-caches.ts";
import {
	getPreferences,
	type Preferences,
	setPreferences,
} from "#lib/app-data/preferences.svelte.ts";
import {
	SAVED_LOCATIONS_SCHEMA_VERSION,
	type SavedLocation,
	savedLocationsStore,
} from "#lib/browse/phase03/saved-locations.svelte.ts";
import { savedPhrasePrefs } from "#lib/chat/phase02/phrase-prefs.svelte.ts";
import {
	quickRepliesStore,
	type QuickReplyCategory,
	type QuickReplyItem,
} from "#lib/chat/phase02/quick-replies.svelte.ts";
import { downloadPrefs } from "#lib/downloads/download-prefs.svelte.ts";
import { t } from "#lib/i18n/index.ts";
import {
	ALLOWED_APP_SETTING_KEYS,
	ALLOWED_APPEARANCE_KEYS,
	ALLOWED_GRID_KEYS,
	buildAndValidateRestorePlan,
	type CategoryRestoreStats,
	clearRecoveryMarker,
	filterAllowlisted,
	formatRestoreSummary,
	readRecoveryMarker,
	type RestoreDiagnostic,
	type RestoreOutcome,
	toPlainClone,
	writeRecoveryMarker,
} from "#lib/phase05/backup-restore-state.ts";
import {
	BACKUP_FORMAT_VERSION,
	type BackupCategoryKey,
	type BackupPayload,
	buildBackupFilename,
	computeAccountScopeTag,
	type EncryptedBackupEnvelope,
	resolveRestoredLocations,
	resolveRestoredPhrases,
	type RestoreConflictMode,
	type RestoreParseResult,
} from "#lib/phase05/backup.ts";
import {
	refreshSecurityState,
	securityState,
} from "#lib/security/security.svelte.ts";
import { extractCleanVersion } from "#lib/updates/changelog.ts";

export interface CategorySelection {
	settings: boolean;
	savedLocations: boolean;
	savedPhrases: boolean;
}

let restoreInFlight = false;

export function isRestoreInFlight(): boolean {
	return restoreInFlight;
}

export function countSelected(sel: CategorySelection): number {
	return (
		(sel.settings ? 1 : 0) +
		(sel.savedLocations ? 1 : 0) +
		(sel.savedPhrases ? 1 : 0)
	);
}

export async function buildSelectedBackupPayload({
	selection,
	rawAppVersion,
	profileId,
}: {
	selection: CategorySelection;
	rawAppVersion: string;
	profileId: string | null;
}): Promise<BackupPayload> {
	const includesAccountData =
		selection.savedLocations || selection.savedPhrases;
	const scopeTag =
		includesAccountData && profileId
			? await computeAccountScopeTag(profileId)
			: null;

	const payload: BackupPayload = {
		version: BACKUP_FORMAT_VERSION,
		createdAt: new Date().toISOString(),
		appVersion: extractCleanVersion(rawAppVersion) || "0.1.0-rc.3",
		scope: includesAccountData ? "account" : "global",
		accountScopeTag: scopeTag,
		categories: {
			settings: selection.settings,
			savedLocations: selection.savedLocations,
			savedPhrases: selection.savedPhrases,
			appearance: selection.settings,
			grid: selection.settings,
			browsePresets: selection.settings,
			quickReplies: selection.savedPhrases,
			archiveChats: false,
			favoriteFolders: false,
			places: selection.savedLocations,
		},
		counts: {},
	};

	if (selection.settings) {
		const prefs = toPlainClone(await getPreferences());
		savedPhrasePrefs.load();
		downloadPrefs.load();
		const sec = securityState();
		payload.appearance = {
			themeSource: prefs.themeSource,
			themePresetId: prefs.themePresetId,
			activeCustomThemeId: prefs.activeCustomThemeId,
			customThemes: prefs.customThemes,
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
		};
		payload.grid = {
			profileGridColumns: prefs.profileGridColumns,
			cardDensity: prefs.cardDensity,
			albumGridColumns: prefs.albumGridColumns,
			browseViewMode: prefs.browseViewMode,
			gridSearchFilters: prefs.gridSearchFilters,
			rightNowFeedFilters: prefs.rightNowFeedFilters,
		};
		payload.appSettings = {
			language: prefs.language,
			units: prefs.units,
			backdropBlurQuality: prefs.backdropBlurQuality,
			hapticFeedback: prefs.hapticFeedback,
			stayOnline: prefs.stayOnline,
			revealMessageRead: prefs.revealMessageRead,
			revealProfileViews: prefs.revealProfileViews,
			giphyConsent: prefs.giphyConsent,
			autoUpdateLocation: prefs.autoUpdateLocation,
		};
		payload.savedPhrasePrefs = {
			showBar: savedPhrasePrefs.showBar,
			showAddButton: savedPhrasePrefs.showAddButton,
		};
		payload.downloadPrefs = {
			concurrency: downloadPrefs.concurrency,
			wifiOnly: downloadPrefs.wifiOnly,
			autoRetry: downloadPrefs.autoRetry,
			notifications: downloadPrefs.notifications,
		};
		const privacyPrefs = {
			screenshotMode: sec.screenshotMode,
			recentAppsPrivacy: sec.recentAppsPrivacy,
			notificationPrivacyMode: sec.notificationPrivacyMode,
		};
		payload.privacyPrefs = privacyPrefs;
		payload.counts!.settingsFields =
			Object.keys(payload.appearance).length +
			Object.keys(payload.grid).length +
			Object.keys(payload.appSettings).length +
			Object.keys(payload.savedPhrasePrefs).length +
			Object.keys(payload.downloadPrefs).length +
			Object.keys(privacyPrefs).length;
	}

	if (selection.savedLocations && profileId) {
		if (!savedLocationsStore.loaded) {
			await savedLocationsStore.load(profileId);
		}
		payload.places = savedLocationsStore.locations.map((l) =>
			toPlainClone(l),
		);
		payload.counts!.savedLocations = payload.places.length;
	}

	if (selection.savedPhrases && profileId) {
		if (!quickRepliesStore.loaded) {
			await quickRepliesStore.load(profileId);
		}
		payload.savedPhrases = quickRepliesStore.replies.map((r) =>
			toPlainClone(r),
		);
		payload.counts!.savedPhrases = payload.savedPhrases.length;
	}

	return payload;
}

export async function saveEncryptedBackupFile(
	envelope: EncryptedBackupEnvelope,
): Promise<{ displayName: string; destinationLabel: string }> {
	const filename = buildBackupFilename();
	const contents = JSON.stringify(envelope, null, 2);
	try {
		const saved = await invoke<{
			fileUri: string;
			displayName: string;
			sizeBytes: number;
			destinationLabel: string;
		}>("backup_save_encrypted", { filename, contents });
		return {
			displayName: saved.displayName,
			destinationLabel: saved.destinationLabel,
		};
	} catch (err) {
		if (
			typeof document !== "undefined" &&
			typeof URL.createObjectURL === "function"
		) {
			const blob = new Blob([contents], { type: "application/json" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = filename;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 5_000);
			// eslint-disable-next-line no-restricted-syntax -- browser fallback destination label
			return { displayName: filename, destinationLabel: "Downloads" };
		}
		throw err;
	}
}

export async function applyTransactionalRestore({
	preview,
	selection,
	conflictMode,
	profileId,
	allowCrossAccount,
}: {
	preview: RestoreParseResult;
	selection: Record<BackupCategoryKey, boolean>;
	conflictMode: RestoreConflictMode;
	profileId: string | null;
	allowCrossAccount: boolean;
}): Promise<RestoreOutcome> {
	if (restoreInFlight) {
		return {
			state: "FAILED_ROLLED_BACK",
			stats: [],
			summary: "",
			diagnostic: {
				stage: "plan-validation",
				category: "all",
				mode: conflictMode,
				errorCode: "restore-already-running",
				rollbackVerified: true,
			},
		};
	}
	if (readRecoveryMarker() !== null) {
		return {
			state: "RECOVERY_REQUIRED",
			stats: [],
			summary: "",
			diagnostic: {
				stage: "plan-validation",
				category: "all",
				mode: conflictMode,
				errorCode: "recovery-pending",
				rollbackVerified: false,
			},
		};
	}

	restoreInFlight = true;
	const startEpoch = accountEpoch();
	let currentStage: RestoreDiagnostic["stage"];
	let currentCategory: RestoreDiagnostic["category"] = "all";

	// 1. Validate complete plan BEFORE touching persistent storage.
	try {
		buildAndValidateRestorePlan({
			preview,
			selection,
			mode: conflictMode,
			profileId,
		});
		if (
			preview.kind === "encrypted" &&
			preview.payload.accountScopeTag &&
			profileId
		) {
			const currentTag = await computeAccountScopeTag(profileId);
			if (
				(selection.savedLocations || selection.savedPhrases) &&
				currentTag &&
				preview.payload.accountScopeTag !== currentTag &&
				!allowCrossAccount
			) {
				restoreInFlight = false;
				throw new Error("account-mismatch");
			}
		}
		} catch (err) {
			restoreInFlight = false;
			if (err instanceof Error && err.message === "account-mismatch") {
				throw err;
			}
			return {
				state: "FAILED_ROLLED_BACK",
				stats: [],
				summary: "",
				diagnostic: {
					stage: "plan-validation",
					category: currentCategory,
					mode: conflictMode,
					errorCode:
						err instanceof Error
							? err.message
							: "invalid-restore-plan",
					rollbackVerified: true,
				},
			};
		}

	// 2. Capture plain (non-proxied) pre-restore snapshots and verify them.
	currentStage = "snapshot";
	let prevPrefs: Preferences | null = null;
	let prevPhrasePrefs: { showBar: boolean; showAddButton: boolean } | null =
		null;
	let prevDownloadPrefs: {
		concurrency: number;
		wifiOnly: boolean;
		autoRetry: boolean;
		notifications: boolean;
	} | null = null;
	let prevSecurity: {
		screenshotMode: "off" | "sensitive" | "all";
		recentAppsPrivacy: boolean;
		notificationPrivacyMode: "full" | "hide-content" | "private";
	} | null = null;
	let prevLocations: SavedLocation[] | null = null;
	let prevPhrases: QuickReplyItem[] | null = null;
	let prevPhraseCategories: QuickReplyCategory[] | null = null;
	let wrotePrefs = false;
	let wrotePhrasePrefs = false;
	let wroteDownloadPrefs = false;
	let wroteSecurity = false;
	let wroteLocations = false;
	let wrotePhrases = false;
	const stats: CategoryRestoreStats[] = [];

	try {
		if (selection.settings) {
			// FIX: use getPreferences() (non-proxied clone) instead of structuredClone(preferencesSnapshot())
			// which threw DataCloneError on Svelte 5 $state proxies.
			prevPrefs = toPlainClone(await getPreferences());
			savedPhrasePrefs.load();
			prevPhrasePrefs = {
				showBar: savedPhrasePrefs.showBar,
				showAddButton: savedPhrasePrefs.showAddButton,
			};
			downloadPrefs.load();
			prevDownloadPrefs = {
				concurrency: downloadPrefs.concurrency,
				wifiOnly: downloadPrefs.wifiOnly,
				autoRetry: downloadPrefs.autoRetry,
				notifications: downloadPrefs.notifications,
			};
			const sec = securityState();
			prevSecurity = {
				screenshotMode: sec.screenshotMode,
				recentAppsPrivacy: sec.recentAppsPrivacy,
				notificationPrivacyMode: sec.notificationPrivacyMode,
			};
		}

		if (
			preview.kind === "encrypted" &&
			selection.savedLocations &&
			profileId
		) {
			if (!savedLocationsStore.loaded) {
				await savedLocationsStore.load(profileId);
			}
			prevLocations = savedLocationsStore.locations.map((l) =>
				toPlainClone(l),
			);
		}

		if (
			preview.kind === "encrypted" &&
			selection.savedPhrases &&
			profileId
		) {
			if (!quickRepliesStore.loaded) {
				await quickRepliesStore.load(profileId);
			}
			prevPhrases = quickRepliesStore.replies.map((r) => toPlainClone(r));
			prevPhraseCategories = quickRepliesStore.categories.map((c) =>
				toPlainClone(c),
			);
		}

		const ensureSameAccount = () => {
			if (!isAccountEpochCurrent(startEpoch)) {
				currentStage = "account-switch";
				throw new Error("account-switched");
			}
		};

		// 3. Apply Settings (allowlisted only — never touches App Lock/PIN/tokens).
		if (selection.settings) {
			ensureSameAccount();
			currentCategory = "settings";
			currentStage = "settings-write";
			const enc = preview.kind === "encrypted" ? preview.payload : null;
			const aRes = filterAllowlisted(
				preview.payload.appearance,
				ALLOWED_APPEARANCE_KEYS,
			);
			const gRes = filterAllowlisted(
				preview.payload.grid,
				ALLOWED_GRID_KEYS,
			);
			const appRes = filterAllowlisted(
				enc?.appSettings,
				ALLOWED_APP_SETTING_KEYS,
			);
			const mergedPatch: Record<string, unknown> = {
				...aRes.filtered,
				...gRes.filtered,
				...appRes.filtered,
			};
			let updated = 0;
			let unchanged = 0;
			const prevRecord = prevPrefs as unknown as Record<string, unknown>;
			for (const [k, v] of Object.entries(mergedPatch)) {
				if (JSON.stringify(prevRecord[k]) === JSON.stringify(v)) {
					unchanged += 1;
				} else {
					updated += 1;
				}
			}
			if (Object.keys(mergedPatch).length > 0) {
				wrotePrefs = true;
				await setPreferences(mergedPatch);
			}
			if (enc?.savedPhrasePrefs) {
				wrotePhrasePrefs = true;
				savedPhrasePrefs.setShowBar(enc.savedPhrasePrefs.showBar);
				savedPhrasePrefs.setShowAddButton(
					enc.savedPhrasePrefs.showAddButton,
				);
			}
			if (enc?.downloadPrefs) {
				wroteDownloadPrefs = true;
				downloadPrefs.setConcurrency(enc.downloadPrefs.concurrency);
				downloadPrefs.setWifiOnly(enc.downloadPrefs.wifiOnly);
				downloadPrefs.setAutoRetry(enc.downloadPrefs.autoRetry);
				downloadPrefs.setNotifications(enc.downloadPrefs.notifications);
			}
			if (enc?.privacyPrefs) {
				wroteSecurity = true;
				if (enc.privacyPrefs.screenshotMode) {
					await invoke("security_set_screenshot_mode", {
						mode: enc.privacyPrefs.screenshotMode,
					});
				}
				if (typeof enc.privacyPrefs.recentAppsPrivacy === "boolean") {
					await invoke("security_set_recent_apps_privacy", {
						enabled: enc.privacyPrefs.recentAppsPrivacy,
					});
				}
				if (enc.privacyPrefs.notificationPrivacyMode) {
					await invoke("security_set_notification_privacy_mode", {
						mode: enc.privacyPrefs.notificationPrivacyMode,
					});
				}
				await refreshSecurityState();
			}
			// Verify persisted preferences read back cleanly.
			currentStage = "verification";
			await getPreferences();
			stats.push({
				category: "settings",
				imported: 0,
				updated,
				unchanged,
				skippedDuplicates: 0,
				unsupported:
					aRes.unsupported + gRes.unsupported + appRes.unsupported,
				failed: 0,
			});
		}

		// 4. Apply Saved Locations (plain JSON payload, never auto-activates).
		if (
			preview.kind === "encrypted" &&
			selection.savedLocations &&
			profileId &&
			preview.payload.places
		) {
			ensureSameAccount();
			currentCategory = "savedLocations";
			currentStage = "locations-write";
			const merged = resolveRestoredLocations({
				existing: prevLocations ?? [],
				incoming: preview.payload.places,
				mode: conflictMode,
			});
			const plainLocations = merged.next.map((l) => toPlainClone(l));
			wroteLocations = true;
			await invoke("browse_saved_locations_save", {
				profileId,
				record: {
					version: SAVED_LOCATIONS_SCHEMA_VERSION,
					profileId,
					locations: plainLocations,
				},
			});
			currentStage = "verification";
			await savedLocationsStore.load(profileId);
			stats.push({
				category: "savedLocations",
				imported: merged.added,
				updated: 0,
				unchanged: Math.max(0, plainLocations.length - merged.added),
				skippedDuplicates: merged.skippedDuplicates,
				unsupported: 0,
				failed: 0,
			});
		}

		// 5. Apply Saved Phrases (plain JSON payload, never auto-sends).
		if (
			preview.kind === "encrypted" &&
			selection.savedPhrases &&
			profileId &&
			preview.payload.savedPhrases
		) {
			ensureSameAccount();
			currentCategory = "savedPhrases";
			currentStage = "phrases-write";
			const merged = resolveRestoredPhrases({
				existing: prevPhrases ?? [],
				incoming: preview.payload.savedPhrases,
				mode: conflictMode,
			});
			const plainReplies = merged.next.map((r) => toPlainClone(r));
			const plainCategories = (prevPhraseCategories ?? []).map((c) =>
				toPlainClone(c),
			);
			wrotePhrases = true;
			await invoke("chat_quick_replies_save", {
				profileId,
				record: {
					version: 1,
					profileId,
					categories: plainCategories,
					replies: plainReplies,
				},
			});
			currentStage = "verification";
			await quickRepliesStore.load(profileId);
			stats.push({
				category: "savedPhrases",
				imported: merged.added,
				updated: 0,
				unchanged: Math.max(0, plainReplies.length - merged.added),
				skippedDuplicates: merged.skippedDuplicates,
				unsupported: 0,
				failed: 0,
			});
		}

		clearRecoveryMarker();
		return {
			state: "SUCCESS",
			stats,
			summary: formatRestoreSummary(stats),
		};
	} catch (err) {
		const errorCode =
			err instanceof Error && err.message
				? err.message
				: "restore-write-failed";
		let rollbackVerified = true;

		if (wrotePrefs && prevPrefs) {
			try {
				await setPreferences(prevPrefs);
				await getPreferences();
			} catch {
				rollbackVerified = false;
			}
		}
		if (wrotePhrasePrefs && prevPhrasePrefs) {
			try {
				savedPhrasePrefs.setShowBar(prevPhrasePrefs.showBar);
				savedPhrasePrefs.setShowAddButton(
					prevPhrasePrefs.showAddButton,
				);
			} catch {
				rollbackVerified = false;
			}
		}
		if (wroteDownloadPrefs && prevDownloadPrefs) {
			try {
				downloadPrefs.setConcurrency(prevDownloadPrefs.concurrency);
				downloadPrefs.setWifiOnly(prevDownloadPrefs.wifiOnly);
				downloadPrefs.setAutoRetry(prevDownloadPrefs.autoRetry);
				downloadPrefs.setNotifications(prevDownloadPrefs.notifications);
			} catch {
				rollbackVerified = false;
			}
		}
		if (wroteSecurity && prevSecurity) {
			try {
				await invoke("security_set_screenshot_mode", {
					mode: prevSecurity.screenshotMode,
				});
				await invoke("security_set_recent_apps_privacy", {
					enabled: prevSecurity.recentAppsPrivacy,
				});
				await invoke("security_set_notification_privacy_mode", {
					mode: prevSecurity.notificationPrivacyMode,
				});
				await refreshSecurityState();
			} catch {
				rollbackVerified = false;
			}
		}
		if (wroteLocations && prevLocations && profileId) {
			try {
				await invoke("browse_saved_locations_save", {
					profileId,
					record: {
						version: SAVED_LOCATIONS_SCHEMA_VERSION,
						profileId,
						locations: prevLocations,
					},
				});
				await savedLocationsStore.load(profileId);
			} catch {
				rollbackVerified = false;
			}
		}
		if (wrotePhrases && prevPhrases && profileId) {
			try {
				await invoke("chat_quick_replies_save", {
					profileId,
					record: {
						version: 1,
						profileId,
						categories: prevPhraseCategories ?? [],
						replies: prevPhrases,
					},
				});
				await quickRepliesStore.load(profileId);
			} catch {
				rollbackVerified = false;
			}
		}

		const diagnostic: RestoreDiagnostic = {
			stage: currentStage,
			category: currentCategory,
			mode: conflictMode,
			errorCode,
			rollbackVerified,
		};

		if (!rollbackVerified) {
			writeRecoveryMarker({
				at: Date.now(),
				stage: currentStage,
				category: currentCategory,
				mode: conflictMode,
				errorCode,
			});
			return {
				state: "RECOVERY_REQUIRED",
				stats,
				summary: "",
				diagnostic,
			};
		}

		return {
			state: "FAILED_ROLLED_BACK",
			stats,
			summary: "",
			diagnostic,
		};
	} finally {
		restoreInFlight = false;
	}
}

export function mapBackupErrorMessage(err: unknown): string {
	const code = err instanceof Error ? err.message : String(err);
	switch (code) {
		case "password-too-short":
			return t("settings.backupRestore.passwordShort");
		case "password-required":
			return t("settings.backupRestore.passwordRequired");
		case "backup-too-large":
			return t("settings.backupRestore.tooLargeError");
		case "invalid-backup-json":
		case "corrupted-backup":
		case "invalid-crypto-params":
			return t("settings.backupRestore.corruptedError");
		case "unsupported-backup-format":
			return t("settings.backupRestore.unsupportedError");
		case "forbidden-backup-field":
			return t("settings.backupRestore.forbiddenError");
		case "account-mismatch":
			return t("settings.backupRestore.accountMismatchError");
		case "storage-write-failed":
		case "storage-unavailable":
			return t("settings.backupRestore.storageError");
		default:
			return t("settings.backupRestore.decryptError");
	}
}
