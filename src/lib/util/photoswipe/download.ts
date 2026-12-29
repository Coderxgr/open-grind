import type PhotoSwipe from "photoswipe";
import type PhotoSwipeLightbox from "photoswipe/lightbox";

import { t } from "#lib/i18n/index.ts";
import { followLocaleWhileOpen } from "./follow-locale";

export const DOWNLOAD_SVG = `<svg aria-hidden="true" class="pswp__icn" viewBox="0 0 256 256" width="32" height="32"><path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z"/></svg>`;

const CHECK_SVG = `<svg aria-hidden="true" viewBox="0 0 256 256" width="18" height="18" fill="currentColor"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z"/></svg>`;

export interface DownloadSnackbarState {
	message: string;
	remainingCount?: number;
}

export function applyPhotoSwipeDownload(
	lightbox: PhotoSwipeLightbox,
	{
		canDownload,
		onDownload,
		onSaveMore,
	}: {
		canDownload: (pswp: PhotoSwipe) => boolean;
		onDownload: (
			pswp: PhotoSwipe,
		) => Promise<DownloadSnackbarState | null>;
		onSaveMore?: (
			pswp: PhotoSwipe,
		) => Promise<DownloadSnackbarState | null>;
	},
): void {
	let snackbarEl: HTMLElement | null = null;
	let messageEl: HTMLSpanElement | null = null;
	let moreBtn: HTMLButtonElement | null = null;
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	let downloadBtn: HTMLElement | null = null;
	let busy = false;

	function clearHideTimer(): void {
		if (hideTimer !== undefined) {
			clearTimeout(hideTimer);
			hideTimer = undefined;
		}
	}

	function hideSnackbar(): void {
		clearHideTimer();
		if (snackbarEl) snackbarEl.hidden = true;
	}

	function showSnackbar(state: DownloadSnackbarState, pswp: PhotoSwipe): void {
		if (!snackbarEl || !messageEl || !moreBtn) return;
		messageEl.textContent = state.message;
		const count = state.remainingCount ?? 0;
		if (count > 0 && onSaveMore) {
			moreBtn.hidden = false;
			moreBtn.textContent = t("media.lightbox.downloadSaveMore", { count });
		} else {
			moreBtn.hidden = true;
			moreBtn.textContent = "";
		}
		snackbarEl.hidden = false;
		clearHideTimer();
		hideTimer = setTimeout(() => {
			if (pswp.opener.isOpen) hideSnackbar();
		}, 6_000);
	}

	function syncButton(pswp: PhotoSwipe): void {
		if (!downloadBtn) return;
		const allowed = canDownload(pswp);
		downloadBtn.hidden = !allowed;
		downloadBtn.style.display = allowed ? "flex" : "none";
	}

	function labelButton(): void {
		if (!downloadBtn) return;
		const label = t("media.lightbox.download");
		downloadBtn.title = label;
		downloadBtn.setAttribute("aria-label", label);
	}

	lightbox.on("uiRegister", () => {
		lightbox.pswp?.ui?.registerElement({
			name: "download",
			order: 11,
			isButton: true,
			html: DOWNLOAD_SVG,
			className: "pswp__button--download",
			onInit: (el, pswp) => {
				downloadBtn = el;
				labelButton();
				syncButton(pswp);
				pswp.on("firstUpdate", () => syncButton(pswp));
				pswp.on("afterInit", () => syncButton(pswp));
				pswp.on("openingAnimationEnd", () => syncButton(pswp));
				pswp.on("loadComplete", () => syncButton(pswp));
				pswp.on("change", () => syncButton(pswp));
				pswp.on("destroy", () => {
					downloadBtn = null;
				});
			},
			onClick: (_event, _el, pswp) => {
				if (busy || !canDownload(pswp)) return;
				const activeIndex = pswp.currIndex;
				busy = true;
				void onDownload(pswp)
					.then((state) => {
						if (
							state &&
							pswp.opener.isOpen &&
							pswp.currIndex === activeIndex
						) {
							showSnackbar(state, pswp);
						} else if (state && pswp.opener.isOpen) {
							showSnackbar({ message: state.message }, pswp);
						}
					})
					.catch(() => {
						if (pswp.opener.isOpen) {
							showSnackbar(
								{
									message: t(
										"media.lightbox.downloadUnavailable",
									),
								},
								pswp,
							);
						}
					})
					.finally(() => {
						busy = false;
					});
			},
		});

		lightbox.pswp?.ui?.registerElement({
			name: "download-snackbar",
			appendTo: "root",
			onInit: (el, pswp) => {
				el.className = "pswp__download-snackbar";
				el.setAttribute("role", "status");
				el.setAttribute("aria-live", "polite");
				el.setAttribute("data-pswp-interactive", "");
				el.hidden = true;

				const row = document.createElement("div");
				row.className = "pswp__download-snackbar-inner";

				const iconWrap = document.createElement("span");
				iconWrap.className = "pswp__download-snackbar-icon";
				iconWrap.innerHTML = CHECK_SVG;

				const msg = document.createElement("span");
				msg.className = "pswp__download-snackbar-message";

				const action = document.createElement("button");
				action.type = "button";
				action.className = "pswp__download-snackbar-action";
				action.hidden = true;
				action.addEventListener("click", (event) => {
					event.stopPropagation();
					if (busy || !onSaveMore) return;
					busy = true;
					clearHideTimer();
					void onSaveMore(pswp)
						.then((state) => {
							if (state && pswp.opener.isOpen) {
								showSnackbar(state, pswp);
							}
						})
						.catch(() => {
							if (pswp.opener.isOpen) {
								showSnackbar(
									{
										message: t(
											"media.lightbox.downloadUnavailable",
										),
									},
									pswp,
								);
							}
						})
						.finally(() => {
							busy = false;
						});
				});

				row.append(iconWrap, msg, action);
				el.append(row);

				snackbarEl = el;
				messageEl = msg;
				moreBtn = action;

				pswp.on("destroy", () => {
					clearHideTimer();
					snackbarEl = null;
					messageEl = null;
					moreBtn = null;
				});
			},
		});
	});

	followLocaleWhileOpen({
		lightbox,
		apply: labelButton,
	});
}
