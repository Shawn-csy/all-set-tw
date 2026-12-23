<script lang="ts">
  import { createQuery } from "@tanstack/svelte-query";
  import JsonPreview from "./JsonPreview.svelte";
  import type { ApiClient } from "@/shared/api/client";
  import type { MobileSettingsView, View } from "@/app/types";
  import { exchangeRatesQuery } from "@/data/assets/queries";
  import { bankQuery } from "@/data/bank/queries";
  import { classificationRulesQuery } from "@/data/classification/queries";
  import {
    connectorDefinitions,
    connectorFields,
  } from "@/data/connectors/definitions";
  import { syncJobsQuery } from "@/data/connectors/queries";
  import {
    getActionableSyncJobs,
    getConfiguredSyncJobs,
    getHealthySyncJobs,
    getPendingSyncJobs,
  } from "@/data/connectors/sync-status";
  import { notificationConfigQuery } from "@/data/notifications/queries";
  import type { ConnectorId } from "@/data/connectors/types";
  import { formatDateTime } from "@/shared/format/financial";
  import ClassificationRulesPanel from "./components/ClassificationRulesPanel.svelte";
  import MerchantClassificationPanel from "./components/MerchantClassificationPanel.svelte";
  import DefaultSchedulePanel from "./components/DefaultSchedulePanel.svelte";
  import ExchangeRatesPanel from "./components/ExchangeRatesPanel.svelte";
  import MobileMore from "./components/MobileMore.svelte";
  import NotificationPanel from "./components/NotificationPanel.svelte";
  import SourceCard from "./components/SourceCard.svelte";
  import ConnectorPanel from "./connectors/ConnectorPanel.svelte";
  let {
    api,
    demoMode,
    connectorTarget,
    mobileView,
    navigate,
  }: {
    api: ApiClient;
    demoMode: boolean;
    connectorTarget?: ConnectorId | null;
    mobileView?: MobileSettingsView | "more";
    navigate: (view: View) => void;
  } = $props();
  const sources = connectorDefinitions;
  const weekdayLabels = [
    "週日",
    "週一",
    "週二",
    "週三",
    "週四",
    "週五",
    "週六",
  ];
  const jobs = createQuery(syncJobsQuery(() => api));
  const rules = createQuery(classificationRulesQuery(() => api));
  const bank = createQuery(bankQuery(() => api));
  const rates = createQuery(exchangeRatesQuery(() => api));
  const notifications = createQuery(notificationConfigQuery(() => api));
  let selectedConnector = $state<ConnectorId | null | undefined>(undefined);
  let classificationSection = $state<"rules" | "merchants">("rules");
  const activeConnector = $derived(
    selectedConnector === undefined
      ? (connectorTarget ?? null)
      : selectedConnector,
  );
  const syncJobsState = $derived(
    $jobs.isPending ? "loading" : $jobs.isError ? "error" : "ready",
  );
  const syncJobRows = $derived($jobs.data ?? []);
  const needsActionJobs = $derived(getActionableSyncJobs(syncJobRows));
  const pendingSyncJobs = $derived(getPendingSyncJobs(syncJobRows));
  const configuredSources = $derived(getConfiguredSyncJobs(syncJobRows));
  const configuredSourceIds = $derived(
    new Set(configuredSources.map((job) => job.connectorId)),
  );
  const healthySources = $derived(getHealthySyncJobs(syncJobRows));
  const needsAction = $derived(needsActionJobs.length);
  const pendingSources = $derived(pendingSyncJobs.length);
  const actionJob = $derived(needsActionJobs.at(0));
  const actionSource = $derived(
    sources.find((source) => source.id === actionJob?.connectorId),
  );
  const latestSuccessAt = $derived(
    ($jobs.data ?? []).reduce<string | undefined>((latest, job) => {
      if (!job.lastSuccessAt) return latest;
      return !latest || job.lastSuccessAt > latest ? job.lastSuccessAt : latest;
    }, undefined),
  );
  const inheritedJob = $derived(
    configuredSources.find(
      (job) => job.enabled && job.scheduleMode === "inherit",
    ),
  );
  const inheritedJobCount = $derived(
    configuredSources.filter(
      (job) => job.enabled && job.scheduleMode === "inherit",
    ).length,
  );
  const scheduleSummary = $derived(
    !inheritedJob
      ? "尚未設定"
      : inheritedJob.intervalMinutes === 1440
        ? `每天 ${inheritedJob.preferredTime}`
        : inheritedJob.intervalMinutes === 10080
          ? `每${weekdayLabels[inheritedJob.preferredWeekday] ?? "週一"} ${inheritedJob.preferredTime}`
          : `每 ${inheritedJob.intervalMinutes / 60} 小時`,
  );
  const ratesSummary = $derived(
    ($rates.data ?? [])
      .map((rate) => `${rate.currency} ${rate.rateTwd.toFixed(2)}`)
      .join(" · ") || "尚未設定",
  );
  const notificationSummary = $derived(
    $notifications.isPending
      ? "載入中…"
      : $notifications.data?.enabled
        ? "已開啟"
        : "未啟用",
  );
  const notificationDescription = $derived(
    $notifications.data?.enabled
      ? "失敗與重新驗證時通知"
      : "前往同步與通知開啟",
  );
  const customRuleCount = $derived(
    ($rules.data ?? []).filter((rule) => !rule.isSystem).length,
  );
  const rulesSummary = $derived(
    $rules.isPending
      ? "載入中…"
      : `${customRuleCount} 條自訂規則 · 銀行與發票品項`,
  );
  const recentJobs = $derived(getConfiguredSyncJobs(syncJobRows));
  const recentSuccessCount = $derived(
    recentJobs.filter((job) => job.lastStatus === "success").length,
  );
  const nextRunAt = $derived(
    recentJobs.reduce<string | undefined>((next, job) => {
      if (!job.nextRunAt) return next;
      return !next || job.nextRunAt < next ? job.nextRunAt : next;
    }, undefined),
  );
  function selectConnector(id: ConnectorId) {
    selectedConnector = activeConnector === id ? null : id;
  }

  function openConnector(id: ConnectorId) {
    selectedConnector = id;
    navigate("data-sources");
  }

  function formatDateInput(date: Date) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  }

  function daysBetween(from: string, to: string) {
    return Math.round(
      (Date.parse(`${to}T00:00:00.000Z`) -
        Date.parse(`${from}T00:00:00.000Z`)) /
        86_400_000,
    );
  }

  const today = new Date();
  const oneYearAgo = new Date(today);
  oneYearAgo.setFullYear(today.getFullYear() - 1);
  let exportFrom = $state(formatDateInput(oneYearAgo));
  let exportTo = $state(formatDateInput(today));
  const exportRangeError = $derived.by(() => {
    if (!exportFrom || !exportTo) return "請選擇起訖日期。";
    const days = daysBetween(exportFrom, exportTo);
    if (days < 0) return "開始日期不可晚於結束日期。";
    if (days > 366) return "下載區間不可超過 367 天。";
    return "";
  });
  const financialContextHref = $derived(
    `/api/ai/financial-context?from=${exportFrom}&to=${exportTo}`,
  );

  function scrollSelectedConnector(node: HTMLElement, selected: boolean) {
    let firstFrame: number | undefined;
    let secondFrame: number | undefined;

    function cancelScheduledScroll() {
      if (firstFrame !== undefined) cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
      firstFrame = undefined;
      secondFrame = undefined;
    }

    function scheduleScroll(active: boolean) {
      cancelScheduledScroll();
      if (!active) return;
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          node.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
    }

    scheduleScroll(selected);
    return {
      update: scheduleScroll,
      destroy: cancelScheduledScroll,
    };
  }
</script>

<div class="grid min-w-0 gap-4">
  {#if mobileView === "more"}
    <MobileMore
      {demoMode}
      jobs={$jobs.data ?? []}
      jobsLoading={$jobs.isPending}
      jobsError={$jobs.isError}
      rules={$rules.data ?? []}
      bank={$bank.data ?? { accounts: [], transactions: [] }}
      {navigate}
      {api}
      {openConnector}
    />
  {:else if mobileView === "data-sources"}
    <div class="grid min-w-0 gap-4">
      <section aria-label="資料來源頁標題" class="hidden min-w-0 md:block">
        <div>
          <h2 class="text-2xl font-bold tracking-tight">資料來源與連接器</h2>
          <p class="mt-1 text-sm text-muted-foreground">管理連線與同步。</p>
        </div>
      </section>

      <div
        class="hidden gap-4 md:grid lg:grid-cols-[minmax(0,620px)_minmax(0,1fr)]"
      >
        <section
          aria-label="資料來源清單"
          class="grid min-w-0 content-start gap-3"
        >
          {#each sources as source (source.id)}
            <SourceCard
              {api}
              {...source}
              id={source.id}
              jobs={$jobs.data ?? []}
              compact
              compactCard
              selected={activeConnector === source.id}
              onConfigure={() => selectConnector(source.id)}
            />
          {/each}
        </section>

        <section
          aria-label="連接器詳情"
          class="min-h-[420px] min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs"
        >
          {#if activeConnector}
            {@const selectedSource = sources.find(
              (source) => source.id === activeConnector,
            )}
            <div class="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 class="text-lg font-bold">{selectedSource?.title}</h2>
                <p class="mt-1 text-sm text-muted-foreground">
                  {selectedSource?.description}
                </p>
              </div>
              <button
                class="text-sm font-semibold text-muted-foreground hover:text-foreground"
                onclick={() => (selectedConnector = null)}>關閉</button
              >
            </div>
            {#key activeConnector}<ConnectorPanel
                {api}
                connectorId={activeConnector}
                {demoMode}
                title={selectedSource?.title ?? "連接器"}
                fields={connectorFields[activeConnector]}
                embedded
              />{/key}
          {:else}
            <div class="grid min-h-[480px] place-items-center text-center">
              <div>
                <p class="text-base font-semibold">選擇一個連接器</p>
                <p class="mt-1 text-sm text-muted-foreground">
                  查看連線與同步設定。
                </p>
              </div>
            </div>
          {/if}
        </section>
      </div>

      <section
        aria-label="資料來源與連接器"
        class="grid min-w-0 gap-3 sm:grid-cols-2 md:hidden"
      >
        {#each sources as source (source.id)}
          <div
            class={`min-w-0 scroll-mt-24 ${activeConnector === source.id ? "sm:col-span-2" : ""}`}
            data-connector-settings={source.id}
            use:scrollSelectedConnector={activeConnector === source.id}
          >
            <SourceCard
              {api}
              {...source}
              id={source.id}
              jobs={$jobs.data ?? []}
              selected={activeConnector === source.id}
              onConfigure={() => selectConnector(source.id)}
            >
              {#if activeConnector === source.id}
                {#key source.id}<ConnectorPanel
                    {api}
                    connectorId={source.id}
                    {demoMode}
                    title={source.title}
                    fields={connectorFields[source.id]}
                    embedded
                  />{/key}
              {/if}
            </SourceCard>
          </div>
        {/each}
      </section>
    </div>
  {:else if mobileView === "sync-notifications"}
    <div class="grid min-w-0 gap-4">
      <section aria-label="同步通知頁標題" class="hidden min-w-0 md:block">
        <h2 class="text-2xl font-bold tracking-tight">同步與通知</h2>
        <p class="mt-1 text-sm text-muted-foreground">排程與通知。</p>
      </section>

      <div
        class="hidden gap-4 md:grid lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]"
      >
        <DefaultSchedulePanel
          {api}
          {demoMode}
          jobs={$jobs.data ?? []}
          variant="desktop"
        />
        <NotificationPanel {api} {demoMode} variant="desktop" />
      </div>

      <section
        aria-label="最近排程"
        class="hidden min-w-0 rounded-xl border border-border bg-card p-[18px] shadow-xs md:block"
      >
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-base font-bold">最近一次排程</h2>
          <span class="text-sm text-muted-foreground">
            {latestSuccessAt ? formatDateTime(latestSuccessAt) : "尚無紀錄"}
          </span>
        </div>
        <div class="mt-3 grid gap-3 sm:grid-cols-3">
          <div class="rounded-lg bg-muted px-3 py-2.5">
            <p class="text-sm font-bold text-moss">
              {recentSuccessCount} 個成功
            </p>
          </div>
          <div class="rounded-lg bg-coral/5 px-3 py-2.5">
            <p class="text-sm font-bold text-coral">{needsAction} 個需要處理</p>
          </div>
          <div class="rounded-lg bg-muted px-3 py-2.5">
            <p class="text-sm font-semibold">
              下次：{nextRunAt ? formatDateTime(nextRunAt) : "尚未排程"}
            </p>
          </div>
        </div>
      </section>

      <div class="grid min-w-0 gap-4 md:hidden">
        <DefaultSchedulePanel {api} {demoMode} jobs={$jobs.data ?? []} />
        <NotificationPanel {api} {demoMode} />
      </div>
    </div>
  {:else if mobileView === "exchange-rates"}
    <div class="grid min-w-0 gap-4">
      <div class="hidden items-center justify-between gap-4 md:flex">
        <div>
          <h2 class="text-2xl font-bold tracking-tight">匯率</h2>
          <p class="mt-1 text-sm text-muted-foreground">
            管理資產與活動使用的匯率。
          </p>
        </div>
      </div>

      <section
        aria-label="匯率摘要"
        class="hidden min-w-0 gap-3 md:grid md:grid-cols-3"
      >
        <div class="rounded-xl border border-border bg-card p-4 shadow-xs">
          <p class="text-sm font-semibold text-muted-foreground">基準幣別</p>
          <p class="mt-2 text-lg font-bold">TWD</p>
          <p class="mt-1 text-sm text-muted-foreground">新台幣</p>
        </div>
        <div class="rounded-xl border border-border bg-card p-4 shadow-xs">
          <p class="text-sm font-semibold text-muted-foreground">資料來源</p>
          <p class="mt-2 text-lg font-bold">ExchangeRate-API</p>
          <p class="mt-1 text-sm text-muted-foreground">手動點擊更新</p>
        </div>
        <div class="rounded-xl bg-muted p-4">
          <p class="text-sm font-semibold text-muted-foreground">支援幣別</p>
          <p class="mt-2 text-lg font-bold">{$rates.data?.length ?? 0} 筆</p>
          <p class="mt-1 text-sm font-semibold text-steel">USD · JPY · EUR</p>
        </div>
      </section>

      <div class="hidden md:block">
        <ExchangeRatesPanel {api} {demoMode} variant="desktop" />
      </div>
      <aside
        class="hidden rounded-lg bg-muted p-3 text-sm text-muted-foreground md:block"
      >
        匯率僅用於資產總覽與統計換算，不會變更原始交易幣別或金額。
      </aside>
      <div class="md:hidden">
        <ExchangeRatesPanel {api} {demoMode} />
      </div>
    </div>
  {:else if mobileView === "classification-rules"}
    <div class="grid min-w-0 gap-4">
      <div class="flex flex-wrap gap-2" role="group" aria-label="分類設定區域">
        <button
          type="button"
          class={`min-h-10 rounded-lg px-3 text-sm font-semibold ${classificationSection === "rules" ? "bg-steel text-white" : "bg-card text-steel"}`}
          aria-pressed={classificationSection === "rules"}
          onclick={() => (classificationSection = "rules")}
          >一般規則與分類</button
        >
        <button
          type="button"
          class={`min-h-10 rounded-lg px-3 text-sm font-semibold ${classificationSection === "merchants" ? "bg-steel text-white" : "bg-card text-steel"}`}
          aria-pressed={classificationSection === "merchants"}
          onclick={() => (classificationSection = "merchants")}
          >商家與產品規則</button
        >
      </div>
      {#if classificationSection === "rules"}
        <ClassificationRulesPanel {api} />
      {:else}
        <MerchantClassificationPanel {api} />
      {/if}
    </div>
  {:else if mobileView === "ai-export"}
    <div class="grid min-w-0 gap-4">
      <section
        aria-label="AI 財務 JSON 匯出"
        class="min-w-0 rounded-xl border border-border bg-card p-[18px] shadow-xs"
      >
        <div
          class="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end"
        >
          <label class="grid gap-1.5 text-sm font-semibold text-ink">
            開始日期
            <input
              type="date"
              bind:value={exportFrom}
              max={exportTo}
              class="min-h-10 rounded-lg border border-border bg-paper px-3 font-normal text-ink outline-none transition focus:border-steel focus:ring-2 focus:ring-steel/20"
            />
          </label>
          <label class="grid gap-1.5 text-sm font-semibold text-ink">
            結束日期
            <input
              type="date"
              bind:value={exportTo}
              min={exportFrom}
              class="min-h-10 rounded-lg border border-border bg-paper px-3 font-normal text-ink outline-none transition focus:border-steel focus:ring-2 focus:ring-steel/20"
            />
          </label>
          <a
            href={financialContextHref}
            download
            aria-disabled={exportRangeError ? "true" : undefined}
            tabindex={exportRangeError ? -1 : undefined}
            class={`inline-flex min-h-10 items-center justify-center rounded-lg px-3.5 py-2 text-sm font-semibold text-white transition ${exportRangeError ? "pointer-events-none bg-muted text-muted-foreground" : "bg-steel hover:bg-steel/90"}`}
            onclick={(event) => {
              if (exportRangeError) event.preventDefault();
            }}>下載 JSON</a
          >
        </div>
        {#if exportRangeError}
          <p class="mt-3 text-sm font-semibold text-coral" role="alert">
            {exportRangeError}
          </p>
        {:else}
          {#key financialContextHref}
            <JsonPreview {api} href={financialContextHref} />
          {/key}
        {/if}
      </section>
    </div>
  {:else}
    <div class="grid min-w-0 gap-4">
      <section
        aria-label="設定總覽介紹"
        class="flex min-w-0 flex-wrap items-center justify-between gap-3"
      >
        <div>
          <h2 class="text-2xl font-bold tracking-tight">設定總覽</h2>
          <p class="mt-1 text-sm text-muted-foreground">查看資料狀態與偏好。</p>
        </div>
        <p class="text-sm text-muted-foreground">
          狀態更新：{latestSuccessAt
            ? formatDateTime(latestSuccessAt)
            : "尚無同步紀錄"}
        </p>
      </section>

      <section aria-label="資料狀態" class="grid min-w-0 gap-4">
        <div
          aria-label="資料健康度"
          class={`min-w-0 rounded-xl border bg-card p-4 shadow-xs ${needsAction ? "border-coral/70 border-l-4" : pendingSources ? "border-amber-200 border-l-4" : "border-border"}`}
        >
          <div class="flex items-center justify-between gap-3">
            <p
              class={`text-sm font-semibold ${needsAction ? "text-coral" : pendingSources ? "text-amber-700" : syncJobsState === "error" ? "text-coral" : "text-muted-foreground"}`}
            >
              {#if syncJobsState === "loading"}
                同步狀態載入中
              {:else if syncJobsState === "error"}
                同步狀態暫時無法取得
              {:else if needsAction}
                需要處理 · {needsAction}
              {:else if pendingSources}
                等待首次同步 · {pendingSources}
              {:else if configuredSources.length === 0}
                尚未設定資料來源
              {:else}
                資料同步狀態
              {/if}
            </p>
            <span
              class={`text-sm font-semibold ${needsAction || syncJobsState === "error" ? "text-coral" : pendingSources ? "text-amber-700" : "text-muted-foreground"}`}
            >
              {#if syncJobsState === "loading"}
                載入中…
              {:else if syncJobsState === "error"}
                無法載入
              {:else if needsAction}
                影響資料更新
              {:else if pendingSources}
                等待同步
              {:else if configuredSources.length === 0}
                尚未設定
              {:else}
                目前正常
              {/if}
            </span>
          </div>
          <h2 class="mt-2 text-xl font-bold">
            {#if syncJobsState === "loading"}
              正在載入同步狀態…
            {:else if syncJobsState === "error"}
              無法載入同步狀態
            {:else if needsAction}
              {actionSource?.title ?? "資料來源需要處理"}
            {:else if pendingSources}
              {pendingSources} 個資料來源等待首次同步
            {:else if configuredSources.length}
              {healthySources.length} / {configuredSources.length} 已設定來源正常
            {:else}
              尚未設定資料來源
            {/if}
          </h2>
          <p class="mt-1 text-sm text-muted-foreground">
            {#if syncJobsState === "loading"}
              載入中。
            {:else if syncJobsState === "error"}
              請稍後再試。
            {:else if needsAction}
              查看錯誤並重試同步。
            {:else if pendingSources}
              完成首次同步後會列入正常來源。
            {:else if configuredSources.length}
              所有已設定來源正常。
            {:else}
              先設定資料來源。
            {/if}
          </p>
          {#if syncJobsState === "ready"}
            <button
              class="mt-4 rounded-lg bg-steel px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-steel/90"
              onclick={() => navigate("data-sources")}
              >{needsAction ? "查看連接器" : "管理資料來源"}</button
            >
          {/if}
        </div>
      </section>

      <section
        aria-label="資料來源與自動化"
        class="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"
      >
        <div
          class="min-w-0 rounded-xl border border-border bg-card p-[18px] shadow-xs"
        >
          <div class="flex items-center justify-between gap-3">
            <h2 class="text-lg font-bold">資料來源與連接器</h2>
            <button
              class="text-sm font-semibold text-steel transition hover:text-steel/80"
              onclick={() => navigate("data-sources")}>管理全部 →</button
            >
          </div>
          <div class="mt-2">
            {#each sources.filter( (source) => configuredSourceIds.has(source.id) ) as source (source.id)}
              <SourceCard
                {api}
                {...source}
                id={source.id}
                jobs={$jobs.data ?? []}
                compact
                selected={false}
                onConfigure={() => openConnector(source.id)}
              />
            {:else}
              <p class="py-3 text-sm text-muted-foreground">
                尚未連接資料來源。從「管理全部」新增。
              </p>
            {/each}
          </div>
        </div>

        <div class="grid min-w-0 gap-3">
          <button
            type="button"
            class="min-w-0 rounded-xl border border-border bg-card p-[17px] text-left shadow-xs transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-sm"
            onclick={() => navigate("sync-notifications")}
          >
            <h2 class="text-base font-bold">預設同步排程</h2>
            <p class="mt-1 text-xl font-bold">{scheduleSummary}</p>
            <p class="mt-1 text-sm text-muted-foreground">
              {inheritedJobCount} 個連接器套用
            </p>
            <span class="mt-3 block text-sm font-semibold text-steel"
              >管理 →</span
            >
          </button>
          <button
            type="button"
            class="min-w-0 rounded-xl border border-border bg-card p-[17px] text-left shadow-xs transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-sm"
            onclick={() => navigate("sync-notifications")}
          >
            <h2 class="text-base font-bold">通知設定</h2>
            <p class="mt-1 text-xl font-bold">{notificationSummary}</p>
            <p class="mt-1 text-sm text-muted-foreground">
              {notificationDescription}
            </p>
            <span class="mt-3 block text-sm font-semibold text-steel"
              >管理 →</span
            >
          </button>
        </div>
      </section>

      <section aria-label="其他設定" class="grid min-w-0 gap-4 md:grid-cols-2">
        <button
          type="button"
          class="min-w-0 rounded-xl border border-border bg-card p-[18px] text-left shadow-xs transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-sm"
          onclick={() => navigate("exchange-rates")}
        >
          <h2 class="text-base font-bold">匯率</h2>
          <p
            class="mt-2 break-words text-sm leading-relaxed text-muted-foreground"
          >
            {ratesSummary}
          </p>
          <span class="mt-4 block text-sm font-semibold text-steel"
            >查看匯率 →</span
          >
        </button>
        <button
          type="button"
          class="min-w-0 rounded-xl border border-border bg-card p-[15px] text-left shadow-xs transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-sm"
          onclick={() => navigate("classification-rules")}
        >
          <h2 class="text-base font-bold">分類規則</h2>
          <p class="mt-1 text-sm text-muted-foreground">{rulesSummary}</p>
          <span class="mt-3 block text-sm font-semibold text-steel"
            >開啟設定 →</span
          >
        </button>
      </section>
    </div>
  {/if}
</div>
