import { convertFileSrc } from "@tauri-apps/api/core";

import { demoMediaUrl } from "#lib/demo/index.ts";
import { fromBase64Url, toBase64Url } from "#lib/util/base64.ts";

const MEDIA_SCHEME = "ogmedia";

const CDN_VARIANTS = {
	thumb: "thumb/320x320",
	full: "profile/1024x1024",
} as const;

const FETCHER_TAG = { image: "i", video: "v" } as const;

type ProxyOptions = { as?: keyof typeof FETCHER_TAG };

export function proxyMediaUrl(url: string, options?: ProxyOptions): string;
export function proxyMediaUrl(
	url: string | null | undefined,
	options?: ProxyOptions,
): string | null;
export function proxyMediaUrl(
	url: string | null | undefined,
	{ as = "image" }: ProxyOptions = {},
): string | null {
	if (typeof url !== "string") return null;
	if (__DEMO__) return url;
	if (!url.startsWith("https://")) return url;
	const payload = toBase64Url(new TextEncoder().encode(url));
	return convertFileSrc(`${FETCHER_TAG[as]}${payload}`, MEDIA_SCHEME);
}

export function isProxiedMediaUrl(url: URL): boolean {
	return (
		url.protocol === `${MEDIA_SCHEME}:` ||
		url.hostname === `${MEDIA_SCHEME}.localhost`
	);
}

function hasControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

export function profileFullHttpsUrl(mediaHash: string): string {
	return `https://cdns.grindr.com/images/${CDN_VARIANTS.full}/${mediaHash}`;
}

/**
 * Extracts and validates the original HTTPS source URL from a proxied `ogmedia`
 * URL or direct HTTPS reference (memory only). Rejects display-only references
 * (`blob:`, `data:`, relative paths), malformed URLs, and non-HTTPS schemes.
 */
function isValidHttpsUrl(value: string): boolean {
	if (!value.startsWith("https://") || value.startsWith("https:///")) {
		return false;
	}
	if (hasControlChars(value)) return false;
	try {
		const parsed = new URL(value);
		return (
			parsed.protocol === "https:" &&
			!isProxiedMediaUrl(parsed) &&
			parsed.hostname.includes(".") &&
			!parsed.hostname.startsWith(".") &&
			!parsed.hostname.endsWith(".")
		);
	} catch {
		return false;
	}
}

export function extractSourceHttpsUrl(rawSrc: string | null | undefined): {
	url: string;
	isVideo: boolean;
} | null {
	if (!rawSrc) return null;
	const trimmed = rawSrc.trim();
	if (!trimmed || hasControlChars(trimmed)) return null;
	try {
		const parsed = new URL(trimmed);
		// Always check proxied ogmedia URLs FIRST — Tauri Android uses
		// `https://ogmedia.localhost/...`, which would otherwise match a naive
		// `startsWith("https://")` check before being decoded.
		if (isProxiedMediaUrl(parsed)) {
			const path = parsed.pathname.replace(/^\/+/u, "");
			if (path.length < 2) return null;
			const tag = path[0];
			if (tag !== "i" && tag !== "v") return null;
			const decoded = new TextDecoder().decode(
				fromBase64Url(path.slice(1)),
			);
			if (!isValidHttpsUrl(decoded)) return null;
			return { url: decoded, isVideo: tag === "v" };
		}
		if (!isValidHttpsUrl(trimmed)) return null;
		const isVideo = /\.(mp4|webm|mov)(\?|$)/iu.test(parsed.pathname);
		return { url: trimmed, isVideo };
	} catch {
		return null;
	}
}

export function profileMediaUrl({
	mediaHash,
	size,
}: {
	mediaHash: string;
	size: keyof typeof CDN_VARIANTS;
}): string {
	if (__DEMO__) return demoMediaUrl(mediaHash);
	return proxyMediaUrl(
		`https://cdns.grindr.com/images/${CDN_VARIANTS[size]}/${mediaHash}`,
	);
}

export function retryMediaSrc({
	src,
	attempt,
}: {
	src: string;
	attempt: number;
}): string {
	return `${src}${src.includes("?") ? "&" : "?"}retry=${attempt}`;
}

export function firstFrameSrc(src: string): string {
	return `${src}#t=0.001`;
}

export function releaseVideoOnDestroy(video: HTMLVideoElement): () => void {
	return () => {
		video.removeAttribute("src");
		video.load();
	};
}
