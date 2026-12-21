import { expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/svelte-query";
import type { ApiClient } from "@/shared/api/client";
import type { SyncJobRow } from "./types";
import { checkManualSync, syncBank } from "./manual-sync";
const receipt = {
  accepted: true,
  connectorId: "taishin",
  runId: "r1",
  startedAt: "2026-09-01T10:00:00Z",
} as const;
const done = {
  connectorId: "taishin",
  scope: "all",
  running: false,
  lockedBy: null,
  lastStatus: "success",
  lastRunAt: "2026-09-01T10:01:00Z",
} as SyncJobRow;
it("does not accept stale, running or superseded jobs as success", () => {
  expect(
    checkManualSync(receipt, { ...done, lastRunAt: "2026-08-31T00:00:00Z" }),
  ).toBe(false);
  expect(
    checkManualSync(receipt, { ...done, running: true, lockedBy: "r1" }),
  ).toBe(false);
  expect(() =>
    checkManualSync(receipt, { ...done, running: true, lockedBy: "another" }),
  ).toThrow();
  expect(() =>
    checkManualSync(receipt, {
      ...done,
      lastStatus: "needs_user_action",
      lastError: "請重新驗證",
    }),
  ).toThrow("請重新驗證");
});
it("polls until completion and refreshes cached balances", async () => {
  vi.useFakeTimers();
  const qc = new QueryClient();
  try {
    qc.setQueryData(["bank"], []);
    const get = vi
      .fn()
      .mockResolvedValueOnce([{ ...done, lockedBy: "r1", running: true }])
      .mockResolvedValueOnce([done]);
    const api = {
      post: vi.fn().mockResolvedValue(receipt),
      get,
    } as unknown as ApiClient;
    const accept = vi.fn();
    const result = syncBank(
      api,
      qc,
      "taishin",
      "/api/connectors/taishin/sync",
      accept,
    );
    await vi.advanceTimersByTimeAsync(6100);
    expect(await result).toEqual(receipt);
    expect(accept).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledTimes(2);
    expect(qc.getQueryState(["bank"])?.isInvalidated).toBe(true);
  } finally {
    qc.clear();
    vi.useRealTimers();
  }
});
