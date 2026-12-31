<!-- eslint-disable svelte/max-lines-per-block -- Keep auth cancellation guards co-located with sign-in handlers. -->
<script lang="ts">
	import SiApple from "@icons-pack/svelte-simple-icons/icons/SiApple";
	import SiFacebook from "@icons-pack/svelte-simple-icons/icons/SiFacebook";
	import SiGoogle from "@icons-pack/svelte-simple-icons/icons/SiGoogle";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";
	import z from "zod";

	import { accountsStore } from "#lib/accounts/accounts.svelte.ts";
	import {
		beginAuthTransaction,
		cancelActiveAuthTransaction,
		finishAuthTransaction,
		isAuthTransactionCancelled,
		setAuthTransactionPhase,
	} from "#lib/api/auth-transaction.ts";
	import { googleSignInMode } from "#lib/api/google-handoff-state.svelte.ts";
	import { callMethod } from "#lib/api/methods.ts";
	import {
		companionDisabled,
		companionRefused,
		companionUnavailable,
		companionUntrusted,
		disabledCompanionMessage,
		finishSignIn,
		refusedCompanionMessage,
		reportSignInFailure,
		reportSignInFlowFailure,
		untrustedCompanionMessage,
	} from "#lib/api/sign-in.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Card from "#lib/components/ui/card/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Label } from "#lib/components/ui/label/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { type PlainMessageKey, t } from "#lib/i18n/index.ts";
	import { openExternalLink } from "#lib/platform/link-opener.ts";
	import {
		addonInstallerAvailable,
		addonPublishedHere,
		recaptchaUpdates,
	} from "#lib/updates/addon.svelte.ts";
	import { RECAPTCHA_COMPONENT } from "#lib/updates/components.ts";
	import {
		manualInstallHref,
		RECAPTCHA_HELPER_GUIDE,
	} from "#lib/updates/manual-install.ts";
	import RecaptchaHelperDialog from "./RecaptchaHelperDialog.svelte";

	type OauthProvider = "google" | "facebook" | "apple";

	const oauthProviders: Record<
		OauthProvider,
		{
			method:
				| "sign_in_with_google"
				| "sign_in_with_facebook"
				| "sign_in_with_apple";
			label: string;
			failures: Record<string, () => void>;
		}
	> = {
		google: {
			method: "sign_in_with_google",
			label: "Google",
			failures: {
				[companionUnavailable]: () => void goto("/auth/sign-in/google"),
				[companionDisabled]: () =>
					toast.error(disabledCompanionMessage()),
				[companionUntrusted]: () => {
					toast.error(untrustedCompanionMessage());
					void goto("/auth/sign-in/google?paste");
				},
				[companionRefused]: () => {
					toast.error(refusedCompanionMessage());
					void goto("/auth/sign-in/google?paste");
				},
			},
		},
		facebook: {
			method: "sign_in_with_facebook",
			label: "Facebook",
			failures: {
				"facebook-dialog-error": () =>
					toast.error(t("auth.signIn.facebook.errors.dialogError")),
				"facebook-handoff-refused": () =>
					toast.error(
						t("auth.signIn.facebook.errors.handoffRefused"),
					),
				"facebook-unverified": () =>
					toast.error(t("auth.signIn.facebook.errors.unverified")),
			},
		},
		apple: {
			method: "sign_in_with_apple",
			label: "Apple",
			failures: {
				"apple-dialog-error": () =>
					toast.error(t("auth.signIn.apple.errors.dialogError")),
				"apple-unverified": () =>
					toast.error(t("auth.signIn.apple.errors.unverified")),
			},
		},
	};

	let email = $state("");
	let password = $state("");
	let submitting: false | "password" | OauthProvider = $state(false);
	let cancelling = $state(false);
	let currentTxId: number | null = null;
	// Preserve Add Account mode even if a redirect or OAuth back-link drops `?addAccount=1`.
	const isAddAccountMode = $derived(
		page.url.searchParams.get("addAccount") === "1" ||
			accountsStore.registry.pendingRestoreAccountId !== null,
	);
	const showCancelAction = $derived(
		isAddAccountMode || submitting !== false,
	);

	onMount(() => {
		void accountsStore.load();
	});

	async function cancelSignInOrAddAccount(): Promise<void> {
		if (cancelling) return;
		cancelActiveAuthTransaction();
		currentTxId = null;
		submitting = false;
		helperDialog = null;
		if (!isAddAccountMode) {
			return;
		}
		cancelling = true;
		try {
			await accountsStore.cancelAddAccount();
		} finally {
			cancelling = false;
		}
	}

	const refusedCredentialsSchema = z.union([
		z.object({ kind: z.literal("Unauthorized") }),
		z.object({
			kind: z.literal("Api"),
			message: z.object({
				code: z.literal(4),
				message: z.literal("Invalid input parameters"),
			}),
		}),
	]);

	const rejectedCaptchaSchema = z.object({
		kind: z.literal("Api"),
		message: z.object({ code: z.literal(18) }),
	});

	const recaptchaErrorSchema = z.object({
		kind: z.literal("Recaptcha"),
		message: z.object({ reason: z.string() }),
	});

	const captchaGuideMessageKeys = {
		unsupportedPlatform:
			"auth.signIn.captcha.errors.credentialsOrUnsupportedPlatform",
		grindrMissing: "auth.signIn.captcha.errors.grindrMissing",
	} as const satisfies Record<string, PlainMessageKey>;

	const captchaSignInMessageKeys = {
		addonDisabled: "auth.signIn.captcha.errors.addonDisabled",
		addonUntrusted: "auth.signIn.captcha.errors.addonUntrusted",
	} as const satisfies Record<string, PlainMessageKey>;

	function captchaMessageKey(
		keys: Readonly<Record<string, PlainMessageKey>>,
		reason: string | undefined,
	): PlainMessageKey | undefined {
		return reason !== undefined && Object.hasOwn(keys, reason)
			? keys[reason]
			: undefined;
	}

	let helperDialog: "install" | "manual" | null = $state(null);

	async function signIn(event: SubmitEvent) {
		event.preventDefault();
		if (submitting || cancelling) return;
		const txId = beginAuthTransaction("SIGNING_IN");
		currentTxId = txId;
		submitting = "password";
		try {
			setAuthTransactionPhase(txId, "WAITING_FOR_SERVER");
			const refusal = await trySignIn(undefined, txId);
			if (isAuthTransactionCancelled(txId)) return;
			if (refusal) await trySignInWithCaptcha(refusal, txId);
		} finally {
			if (currentTxId === txId) {
				currentTxId = null;
				submitting = false;
			}
			if (!isAuthTransactionCancelled(txId)) {
				finishAuthTransaction(txId, "ERROR");
			}
		}
	}

	type Refusal = "credentials" | "captcha";

	const refusalAfterCaptchaMessageKeys = {
		captcha: "auth.signIn.captcha.errors.rejected",
		credentials: "auth.signIn.captcha.errors.credentialsOrRejected",
	} as const satisfies Record<Refusal, PlainMessageKey>;

	function refusalOf(error: unknown): Refusal | null {
		if (rejectedCaptchaSchema.safeParse(error).success) return "captcha";
		if (refusedCredentialsSchema.safeParse(error).success)
			return "credentials";
		return null;
	}

	async function trySignIn(
		captchaToken?: string,
		txId?: number,
	): Promise<Refusal | null> {
		try {
			const res = await callMethod("sign_in_with_email", {
				email,
				password,
				captchaToken,
			});
			if (txId !== undefined && isAuthTransactionCancelled(txId)) {
				return null;
			}
			await finishSignIn(res, {
				authProvider: "email",
				identifierHint: email,
				transactionId: txId,
			});
			return null;
		} catch (error) {
			if (txId !== undefined && isAuthTransactionCancelled(txId)) {
				return null;
			}
			const refusal = refusalOf(error);
			reportSignInFailure({ error, onFailure: () => refusal !== null });
			if (refusal === null || captchaToken === undefined) return refusal;
			showCaptchaGuideToast(refusalAfterCaptchaMessageKeys[refusal]);
			return null;
		}
	}

	async function captchaAssigned(): Promise<boolean> {
		try {
			return await callMethod("recaptcha_first_party_enabled");
		} catch (error) {
			console.error(
				"[sign-in] failed to check recaptcha_first_party assignment",
				error,
			);
			return false;
		}
	}

	async function trySignInWithCaptcha(refusal: Refusal, txId: number) {
		if (isAuthTransactionCancelled(txId)) return;
		if (refusal === "credentials" && !(await captchaAssigned())) {
			if (isAuthTransactionCancelled(txId)) return;
			toast.error(t("auth.signIn.errors.invalidCredentials"));
			return;
		}
		try {
			const captchaToken = await callMethod("mint_recaptcha_token", {
				action: "login",
			});
			if (isAuthTransactionCancelled(txId)) return;
			await trySignIn(captchaToken, txId);
		} catch (error) {
			if (isAuthTransactionCancelled(txId)) return;
			reportCaptchaFailure(error);
		}
	}

	function reportCaptchaFailure(error: unknown) {
		const parsed = recaptchaErrorSchema.safeParse(error);
		const reason = parsed.success ? parsed.data.message.reason : undefined;
		if (reason === "cancelled") return;
		if (reason === "addonUnavailable") {
			helperDialog = addonInstallerAvailable() ? "install" : "manual";
			return;
		}
		const guided = captchaMessageKey(captchaGuideMessageKeys, reason);
		if (guided) {
			showCaptchaGuideToast(guided);
			return;
		}
		toast.error(
			t(
				captchaMessageKey(captchaSignInMessageKeys, reason) ??
					"auth.signIn.captcha.errors.verifyFailed",
			),
		);
	}

	function showCaptchaGuideToast(message: PlainMessageKey) {
		toast.error(t(message), {
			action: {
				label: t("common.actions.learnMore"),
				onClick: () => openExternalLink(RECAPTCHA_HELPER_GUIDE),
			},
		});
	}

	async function continueToHelper() {
		const installable = helperDialog === "install";
		helperDialog = null;
		if (installable && (await addonPublishedHere(RECAPTCHA_COMPONENT))) {
			await recaptchaUpdates.installNow();
			return;
		}
		openExternalLink(manualInstallHref(RECAPTCHA_COMPONENT));
	}

	function startGoogleSignIn() {
		if (googleSignInMode() === "window") {
			void goto(
				isAddAccountMode
					? "/auth/sign-in/google?addAccount=1"
					: "/auth/sign-in/google",
			);
		} else {
			void signInWith("google");
		}
	}

	async function signInWith(provider: OauthProvider) {
		if (submitting || cancelling) return;
		const txId = beginAuthTransaction("WAITING_FOR_EXTERNAL_AUTH");
		currentTxId = txId;
		submitting = provider;
		const { method, label, failures } = oauthProviders[provider];
		try {
			const res = await callMethod(method);
			if (isAuthTransactionCancelled(txId)) return;
			await finishSignIn(res, {
				authProvider: provider,
				transactionId: txId,
			});
		} catch (error) {
			if (isAuthTransactionCancelled(txId)) return;
			reportSignInFailure({
				error,
				label: t("auth.signIn.errors.providerFailed", {
					provider: label,
				}),
				onAuthFailure: (message) => {
					const handle = failures[message];
					handle?.();
					return (
						handle !== undefined ||
						reportSignInFlowFailure({ message, provider: label })
					);
				},
			});
		} finally {
			if (currentTxId === txId) {
				currentTxId = null;
				submitting = false;
			}
			if (!isAuthTransactionCancelled(txId)) {
				finishAuthTransaction(txId, "ERROR");
			}
		}
	}
</script>

<form onsubmit={signIn} class="contents">
	<Card.Root class="m-auto w-full max-w-sm">
		<Card.Header>
			<Card.Title role="heading" aria-level={1}>
				{t("auth.signIn.heading")}
			</Card.Title>
			<Card.Description>
				{t("auth.signIn.description")}
			</Card.Description>
			<Card.Action>
				<Button variant="link" href="/auth/sign-up" class="px-0">
					{t("auth.signIn.signUp")}
				</Button>
			</Card.Action>
		</Card.Header>
		<Card.Content>
			<div class="flex flex-col gap-6">
				<div class="grid gap-2">
					<Label for="email">{t("auth.signIn.email.label")}</Label>
					<Input
						id="email"
						type="email"
						placeholder={t("auth.signIn.email.placeholder")}
						required
						autocomplete="username"
						bind:value={email}
						disabled={submitting !== false}
					/>
				</div>
				<div class="grid gap-2">
					<div class="flex items-center">
						<Label for="password"
							>{t("auth.signIn.password.label")}</Label
						>
						<a
							href="/auth/password-reset"
							class="ms-auto inline-block text-sm underline-offset-4 hover:underline"
						>
							{t("auth.signIn.forgotPassword")}
						</a>
					</div>
					<Input
						id="password"
						type="password"
						required
						autocomplete="current-password"
						bind:value={password}
						disabled={submitting !== false}
					/>
				</div>
			</div>
		</Card.Content>
		<Card.Footer class="flex-col gap-2">
			<Button
				type="submit"
				class="w-full"
				disabled={submitting !== false}
				aria-busy={submitting === "password"}
			>
				{#if submitting === "password"}
					<Spinner aria-hidden="true" />
				{/if}
				{t("auth.signIn.submit")}
			</Button>
			<Button
				type="button"
				variant="outline"
				class="w-full"
				disabled={submitting !== false}
				aria-busy={submitting === "google"}
				onclick={startGoogleSignIn}
			>
				{#if submitting === "google"}
					<Spinner aria-hidden="true" />
				{:else}
					<SiGoogle class="size-4" aria-hidden="true" />
				{/if}
				{t("auth.signIn.withGoogle")}
			</Button>
			<Button
				type="button"
				variant="outline"
				class="w-full"
				disabled={submitting !== false}
				aria-busy={submitting === "facebook"}
				onclick={() => signInWith("facebook")}
			>
				{#if submitting === "facebook"}
					<Spinner aria-hidden="true" />
				{:else}
					<SiFacebook class="size-4" aria-hidden="true" />
				{/if}
				{t("auth.signIn.withFacebook")}
			</Button>
			<Button
				type="button"
				variant="outline"
				class="w-full"
				disabled={submitting !== false}
				aria-busy={submitting === "apple"}
				onclick={() => signInWith("apple")}
			>
				{#if submitting === "apple"}
					<Spinner aria-hidden="true" />
				{:else}
					<SiApple class="size-4" aria-hidden="true" />
				{/if}
				{t("auth.signIn.withApple")}
			</Button>
			{#if showCancelAction}
				<Button
					type="button"
					variant="ghost"
					class="w-full"
					disabled={cancelling || accountsStore.switching}
					onclick={() => void cancelSignInOrAddAccount()}
				>
					{t("settings.accounts.cancel")}
				</Button>
			{/if}
		</Card.Footer>
	</Card.Root>
</form>
<RecaptchaHelperDialog
	bind:open={
		() => helperDialog !== null,
		(next) => {
			if (!next) helperDialog = null;
		}
	}
	onContinue={() => void continueToHelper()}
/>
