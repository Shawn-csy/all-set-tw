import type { QueryClient } from "@tanstack/svelte-query";
import type { ApiClient } from "@/shared/api/client";
import { queryKeys } from "@/shared/api/query-keys";
import { syncJobsQuery } from "./queries";
import type { ConnectorId, SyncJobRow } from "./types";

interface Receipt {
  accepted: true;
  runId: string;
  startedAt: string;
  connectorId: ConnectorId;
}
export function checkManualSync(receipt: Receipt, job: SyncJobRow | undefined) {
  if (!job) return false;
  if (job.lockedBy && job.lockedBy !== receipt.runId)
    throw new Error("已有另一筆同步作業，請查看最新狀態。");
  if (job.running) return false;
  if (
    !job.lastRunAt ||
    Date.parse(job.lastRunAt) < Date.parse(receipt.startedAt)
  )
    return false;
  if (job.lastStatus === "success") return true;
  if (job.lastStatus === "failed" || job.lastStatus === "needs_user_action")
    throw new Error(job.lastError || "同步未完成，請檢查連接器設定。");
  return false;
}

// The mutation can outlive its panel. Keep refreshing through the shared
// query client even after navigating to the overview.
export async function syncBank(
  api: ApiClient,
  qc: QueryClient,
  connectorId: ConnectorId,
  path: string,
  onAccepted: () => void,
) {
  const receipt = await api.post<Receipt | undefined>(path + "?background=1");
  if (!receipt?.accepted) return receipt;
  if (
    receipt.connectorId !== connectorId ||
    !receipt.runId ||
    !Number.isFinite(Date.parse(receipt.startedAt))
  )
    throw new Error("無法辨識同步工作，請查看最新狀態。");
  onAccepted();
  const deadline = Date.now() + 30 * 60_000;
  let failures = 0;
  try {
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      let jobs: SyncJobRow[];
      try {
        jobs = await qc.fetchQuery({
          ...syncJobsQuery(() => api),
          staleTime: 0,
          retry: false,
        });
        failures = 0;
      } catch {
        if (++failures >= 3)
          throw new Error("暫時無法確認背景同步結果，請稍後查看同步狀態。");
        continue;
      }
      if (
        checkManualSync(
          receipt,
          jobs.find((j) => j.connectorId === connectorId && j.scope === "all"),
        )
      )
        return receipt;
    }
    throw new Error("尚未確認同步結果，請稍後查看同步狀態。");
  } finally {
    for (const queryKey of [
      queryKeys.syncJobs,
      queryKeys.latestSyncReport,
      queryKeys.summary,
      queryKeys.bank,
      queryKeys.bills,
      queryKeys.netWorthHistory,
      queryKeys.connectorSettings(connectorId),
      ["activity"],
    ])
      void qc.invalidateQueries({ queryKey });
  }
}
