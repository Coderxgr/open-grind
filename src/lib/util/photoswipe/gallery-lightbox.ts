import type PhotoSwipeLightbox from "photoswipe/lightbox";

import { enqueueUnifiedMediaDownload } from "#lib/downloads/media-download-contract.ts";
import { t } from "#lib/i18n/index.ts";
import { extractSourceHttpsUrl } from "#lib/util/media.ts";
import {
	applyPhotoSwipeBackGesture,
	applyPhotoSwipeErrorUi,
	applyPhotoSwipeLabels,
	applyPhotoSwipeThumbDimensions,
	applyPhotoSwipeViewportSync,
	CLOSE_SVG,
	ZOOM_ANIMATION_MS,
	ZOOM_SVG,
} from ".";
import { applyPhotoSwipeDownload } from "./download";
import { fullImageSizeInTime, knownFullImageSize } from "./full-size";
import { applyPhotoSwipePanKeys } from "./pan-keys";
import { applyPhotoSwipeRoundedCrops } from "./rounded-crop";
import { applyPhotoSwipeLoadedSize } from "./sizing";
import { applyPhotoSwipeThumbRadii } from "./thumb-radius";

function setThumbsVisibility({
	gallery,
	visibility,
}: {
	gallery: HTMLElement;
	visibility: "hidden" | "";
}) {
	gallery.querySelectorAll(".item").forEach((item) => {
		if (item instanceof HTMLElement) item.style.visibility = visibility;
	});
}

export function applyThumbnailHandoff({
	lightbox,
	gallery,
}: {
	lightbox: PhotoSwipeLightbox;
	gallery: HTMLElement;
}): void {
	const hideThumbs = () =>
		setThumbsVisibility({ gallery, visibility: "hidden" });
	const showThumbs = () => setThumbsVisibility({ gallery, visibility: "" });
	lightbox.on("openingAnimationStart", hideThumbs);
	lightbox.on("closingAnimationStart", hideThumbs);
	lightbox.on("closingAnimationEnd", showThumbs);
	lightbox.on("destroy", () => {
		showThumbs();
		const pswp = lightbox.pswp;
		if (pswp === undefined || !gallery.contains(document.activeElement))
			return;
		pswp.getItemData(pswp.currIndex).element?.focus();
	});
}

function scaleThumbSize({
	lightbox,
	thumbScale,
}: {
	lightbox: PhotoSwipeLightbox;
	thumbScale: number;
}) {
	lightbox.addFilter("itemData", (itemData) => ({
		...itemData,
		width: (itemData.width ?? 0) * thumbScale,
		height: (itemData.height ?? 0) * thumbScale,
	}));
}

function sizeFromFullImages(lightbox: PhotoSwipeLightbox) {
	lightbox.options.preloadFirstSlide = false;
	lightbox.options.openPromise = () => {
		const { src } = lightbox.getItemData(lightbox.options.index ?? 0);
		return src ? fullImageSizeInTime(src) : Promise.resolve(null);
	};
	lightbox.addFilter("itemData", (itemData) => {
		const size = itemData.src ? knownFullImageSize(itemData.src) : null;
		return size === null
			? itemData
			: { ...itemData, ...size, msrc: itemData.src, thumbCropped: true };
	});
	applyPhotoSwipeLoadedSize(lightbox);
}

function configure({
	lightbox,
	gallery,
	thumbScale,
	croppedThumbs,
}: {
	lightbox: PhotoSwipeLightbox;
	gallery: HTMLElement;
	thumbScale: number;
	croppedThumbs: boolean;
}) {
	applyPhotoSwipeErrorUi(lightbox);
	applyPhotoSwipeLabels(lightbox);
	applyPhotoSwipePanKeys(lightbox);
	if (croppedThumbs) {
		sizeFromFullImages(lightbox);
		applyPhotoSwipeRoundedCrops(lightbox);
	} else {
		applyPhotoSwipeThumbDimensions(lightbox);
		if (thumbScale !== 1) scaleThumbSize({ lightbox, thumbScale });
		applyPhotoSwipeThumbRadii(lightbox);
	}
	applyPhotoSwipeViewportSync(lightbox);
	applyPhotoSwipeBackGesture(lightbox);
	applyPhotoSwipeDownload(lightbox, {
		canDownload: (pswp) => {
			const src =
				pswp.currSlide?.data.src ??
				pswp.getItemData(pswp.currIndex)?.src ??
				pswp.currSlide?.data.element?.getAttribute("href");
			return extractSourceHttpsUrl(src) !== null;
		},
		onDownload: async (pswp) => {
			const src =
				pswp.currSlide?.data.src ??
				pswp.getItemData(pswp.currIndex)?.src ??
				pswp.currSlide?.data.element?.getAttribute("href");
			const res = await enqueueUnifiedMediaDownload({
				origin: "chat-image",
				rawUrl: src,
				index: pswp.currIndex,
			});
			if (res.status === "queued") {
				return { message: t("media.lightbox.downloadQueued") };
			}
			if (res.status === "duplicate") {
				return { message: t("media.lightbox.downloadAlreadyQueued") };
			}
			return { message: t("media.lightbox.downloadUnavailable") };
		},
	});
	applyThumbnailHandoff({ lightbox, gallery });
}

export function attachGalleryLightbox({
	gallery,
	thumbScale = 1,
	croppedThumbs = false,
}: {
	gallery: HTMLElement;
	thumbScale?: number;
	croppedThumbs?: boolean;
}): () => void {
	let disposed = false;
	let lightbox: PhotoSwipeLightbox | undefined;
	import("photoswipe/lightbox")
		.then(({ default: PhotoSwipeLightbox }) => {
			if (disposed) return;
			lightbox = new PhotoSwipeLightbox({
				gallery,
				children: "a[href]",
				pswpModule: () => import("photoswipe"),
				mainClass: "pswp--buttons-visible",
				showAnimationDuration: ZOOM_ANIMATION_MS,
				hideAnimationDuration: ZOOM_ANIMATION_MS,
				closeSVG: CLOSE_SVG,
				zoomSVG: ZOOM_SVG,
			});
			configure({ lightbox, gallery, thumbScale, croppedThumbs });
			lightbox.init();
		})
		.catch((error) => console.error(error));
	return () => {
		disposed = true;
		lightbox?.destroy();
	};
}
