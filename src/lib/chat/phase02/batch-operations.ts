export const MAX_BATCH_UPSTREAM_CONCURRENCY = 3;

export type BatchProgress = {
	completed: number;
	total: number;
	succeeded: number;
	failed: number;
};

export type BatchSummary<T> = BatchProgress & {
	failedItems: T[];
	cancelled: boolean;
};

/**
 * Runs upstream conversation batch operations with bounded concurrency (max 3),
 * cancellation for undispatched work, and accurate partial-failure tracking.
 */
export async function runBoundedBatch<T>({
	items,
	runItem,
	concurrency = MAX_BATCH_UPSTREAM_CONCURRENCY,
	signal,
	onProgress,
}: {
	items: readonly T[];
	runItem: (item: T) => Promise<void>;
	concurrency?: number;
	signal?: AbortSignal;
	onProgress?: (progress: BatchProgress) => void;
}): Promise<BatchSummary<T>> {
	const total = items.length;
	if (total === 0) {
		return {
			completed: 0,
			total: 0,
			succeeded: 0,
			failed: 0,
			failedItems: [],
			cancelled: false,
		};
	}

	const limit = Math.min(
		Math.max(1, concurrency),
		MAX_BATCH_UPSTREAM_CONCURRENCY,
	);
	let nextIndex = 0;
	let completed = 0;
	let succeeded = 0;
	const failedItems: T[] = [];
	let cancelled = false;

	async function worker(): Promise<void> {
		while (true) {
			if (signal?.aborted) {
				cancelled = true;
				return;
			}
			const idx = nextIndex;
			if (idx >= total) return;
			nextIndex += 1;
			const item = items[idx]!;
			try {
				await runItem(item);
				succeeded += 1;
			} catch {
				failedItems.push(item);
			} finally {
				completed += 1;
				onProgress?.({
					completed,
					total,
					succeeded,
					failed: failedItems.length,
				});
			}
		}
	}

	const workers = Array.from({ length: Math.min(limit, total) }, () =>
		worker(),
	);
	await Promise.all(workers);

	return {
		completed,
		total,
		succeeded,
		failed: failedItems.length,
		failedItems,
		cancelled,
	};
}
