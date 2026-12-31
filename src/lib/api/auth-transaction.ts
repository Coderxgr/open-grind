export type AuthTransactionPhase =
	| "IDLE"
	| "VALIDATING"
	| "SIGNING_IN"
	| "WAITING_FOR_EXTERNAL_AUTH"
	| "WAITING_FOR_SERVER"
	| "FINALIZING"
	| "SUCCESS"
	| "ERROR"
	| "CANCELLING"
	| "CANCELLED";

let nextTxId = 1;
let activeTxId: number | null = null;
let currentPhase: AuthTransactionPhase = "IDLE";
const cancelledTxIds = new Set<number>();

export function beginAuthTransaction(
	initialPhase: AuthTransactionPhase = "SIGNING_IN",
): number {
	if (activeTxId !== null) {
		cancelledTxIds.add(activeTxId);
	}
	const txId = nextTxId++;
	activeTxId = txId;
	currentPhase = initialPhase;
	return txId;
}

export function authTransactionPhase(): AuthTransactionPhase {
	return currentPhase;
}

export function setAuthTransactionPhase(
	txId: number,
	phase: AuthTransactionPhase,
): boolean {
	if (activeTxId !== txId || cancelledTxIds.has(txId)) return false;
	currentPhase = phase;
	return true;
}

export function isAuthTransactionActive(txId: number): boolean {
	return activeTxId === txId && !cancelledTxIds.has(txId);
}

export function isAuthTransactionCancelled(txId: number): boolean {
	return cancelledTxIds.has(txId) || activeTxId !== txId;
}

/** Idempotent cancellation: marks active transaction cancelled so late responses are ignored. */
export function cancelActiveAuthTransaction(): number | null {
	if (activeTxId === null) {
		currentPhase = "CANCELLED";
		return null;
	}
	const txId = activeTxId;
	cancelledTxIds.add(txId);
	activeTxId = null;
	currentPhase = "CANCELLED";
	return txId;
}

/** Returns true ONLY if `txId` is still the live non-cancelled transaction. */
export function claimAuthTransactionCompletion(txId: number): boolean {
	if (activeTxId !== txId || cancelledTxIds.has(txId)) return false;
	currentPhase = "FINALIZING";
	return true;
}

export function finishAuthTransaction(
	txId: number,
	outcome: "SUCCESS" | "ERROR" | "CANCELLED",
): void {
	if (activeTxId === txId) {
		activeTxId = null;
		currentPhase = outcome;
	}
	if (outcome === "CANCELLED") {
		cancelledTxIds.add(txId);
	}
	if (cancelledTxIds.size > 64) {
		const oldest = cancelledTxIds.values().next().value;
		if (oldest !== undefined) cancelledTxIds.delete(oldest);
	}
}

export function resetAuthTransactionStateForTests(): void {
	activeTxId = null;
	currentPhase = "IDLE";
	cancelledTxIds.clear();
}
