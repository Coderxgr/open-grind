import { beforeEach, describe, expect, it } from "vitest";

import {
	authTransactionPhase,
	beginAuthTransaction,
	cancelActiveAuthTransaction,
	claimAuthTransactionCompletion,
	finishAuthTransaction,
	isAuthTransactionActive,
	isAuthTransactionCancelled,
	resetAuthTransactionStateForTests,
	setAuthTransactionPhase,
} from "./auth-transaction.ts";

describe("Task 021 auth-transaction cancellation lifecycle", () => {
	beforeEach(() => resetAuthTransactionStateForTests());

	it("cancels active sign-in idempotently and rejects late completion", () => {
		const tx1 = beginAuthTransaction("SIGNING_IN");
		expect(isAuthTransactionActive(tx1)).toBe(true);
		expect(setAuthTransactionPhase(tx1, "WAITING_FOR_SERVER")).toBe(true);
		expect(authTransactionPhase()).toBe("WAITING_FOR_SERVER");

		expect(cancelActiveAuthTransaction()).toBe(tx1);
		expect(cancelActiveAuthTransaction()).toBeNull();
		expect(isAuthTransactionCancelled(tx1)).toBe(true);
		expect(claimAuthTransactionCompletion(tx1)).toBe(false);
		expect(authTransactionPhase()).toBe("CANCELLED");
	});

	it("allows immediate retry with a fresh transaction while keeping old tx dead", () => {
		const oldTx = beginAuthTransaction("WAITING_FOR_EXTERNAL_AUTH");
		cancelActiveAuthTransaction();

		const retryTx = beginAuthTransaction("SIGNING_IN");
		expect(retryTx).not.toBe(oldTx);
		expect(isAuthTransactionCancelled(oldTx)).toBe(true);
		expect(isAuthTransactionActive(retryTx)).toBe(true);
		expect(claimAuthTransactionCompletion(oldTx)).toBe(false);
		expect(claimAuthTransactionCompletion(retryTx)).toBe(true);
		finishAuthTransaction(retryTx, "SUCCESS");
		expect(authTransactionPhase()).toBe("SUCCESS");
	});

	it("supersedes previous transaction when a new sign-in begins", () => {
		const tx1 = beginAuthTransaction("SIGNING_IN");
		const tx2 = beginAuthTransaction("SIGNING_IN");
		expect(isAuthTransactionCancelled(tx1)).toBe(true);
		expect(isAuthTransactionActive(tx2)).toBe(true);
	});
});
