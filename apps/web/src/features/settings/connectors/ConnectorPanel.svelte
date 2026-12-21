<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { toStore } from "svelte/store";
  import {
    createMutation,
    createQuery,
    useQueryClient,
  } from "@tanstack/svelte-query";
  import {
    CircleCheckBig,
    KeyRound,
    Mail,
    RefreshCw,
    Save,
    ShieldCheck,
    Smartphone,
  } from "@lucide/svelte";
  import BrowserBankConnectionHelp from "./BrowserBankConnectionHelp.svelte";
  import ConnectionProgress from "./ConnectionProgress.svelte";
  import Card from "@/shared/ui/Card.svelte";
  import Button from "@/shared/ui/Button.svelte";
  import Input from "@/shared/ui/Input.svelte";
  import Select from "@/shared/ui/Select.svelte";
  import TimePicker from "@/shared/ui/TimePicker.svelte";
  import type { ApiClient } from "@/shared/api/client";
  import { syncBank } from "@/data/connectors/manual-sync";
  import { ApiRequestError } from "@/shared/api/client";
  import { queryKeys } from "@/shared/api/query-keys";
  import {
    connectorSettingsQuery,
    syncJobsQuery,
    syncScheduleQuery,
  } from "@/data/connectors/queries";
  import type {
    ConnectorField,
    ConnectorId,
    QueuedSyncResponse,
    SyncTarget,
  } from "@/data/connectors/types";
  import { formatDateTime } from "@/shared/format/financial";
  import { browserCaptchaFailure } from "./browser-captcha";

  let {
    api,
    connectorId,
    demoMode,
    title,
    fields,
    embedded = false,
  }: {
    api: ApiClient;
    connectorId: ConnectorId;
    demoMode: boolean;
    title: string;
    fields: ConnectorField[];
    embedded?: boolean;
  } = $props();
  const qc = useQueryClient();
  const settings = createQuery(
    toStore(() => connectorSettingsQuery(() => api, connectorId)),
  );
  const jobs = createQuery(syncJobsQuery(() => api));
  const defaultSchedule = createQuery(syncScheduleQuery(() => api));
  let values = $state<Record<string, string>>({});
  let focusedCredentialKeys = $state<Record<string, boolean>>({});
  let error = $state("");
  type SyncNoticeTone = "info" | "success" | "error";
  let syncNotice = $state<{
    tone: SyncNoticeTone;
    message: string;
  } | null>(null);
  let otp = $state("");
  let tdccSetupStep = $state<"credentials" | "email" | "sms" | "complete">(
    "credentials",
  );
  let cathayVerificationStep = $state<
    "idle" | "choose" | "email" | "sms" | "complete"
  >("idle");
  let cathayOtpChannel = $state<"email" | "sms" | null>(null);
  let cathayVerificationExpiresAt = $state<string | null>(null);
  let cathayVerificationSecondsRemaining = $state<number | null>(null);
  let bankCaptchaImage = $state("");
  let bankCaptcha = $state("");
  let bankCaptchaDigitCount = $state(6);
  let bankCaptchaKind = $state<"numeric" | "alphanumeric">("numeric");
  let pendingSyncTarget = $state<SyncTarget>("default");
  let einvoiceSyncQueued = $state(false);
  let einvoiceSyncQueuedTimer: ReturnType<typeof setTimeout> | undefined;
  let einvoiceSyncPolling = $state<"awaiting-active" | "active" | null>(null);
  let einvoiceSyncPreviousLastRunAt = $state<string | null>(null);
  let einvoiceSyncPollingTimer: ReturnType<typeof setTimeout> | undefined;
  let tdccSyncQueued = $state(false);
  let tdccSyncQueuedTimer: ReturnType<typeof setTimeout> | undefined;
  let tdccSyncPolling = $state<"awaiting-active" | "active" | null>(null);
  let tdccSyncPreviousLastRunAt = $state<string | null>(null);
  let tdccSyncPollingTimer: ReturnType<typeof setTimeout> | undefined;
  let syncProgressStartedAt = $state<number | null>(null);
  let syncProgressClock = $state(Date.now());
  let syncProgressTimer: ReturnType<typeof setInterval> | undefined;
  let destroyed = false;
  const job = $derived(
    ($jobs.data ?? []).find(
      (j) => j.connectorId === connectorId && j.scope === "all",
    ),
  );
  const browserBank = $derived(
    connectorId === "sinopac" ||
      connectorId === "taishin" ||
      connectorId === "obank" ||
      connectorId === "firstbank" ||
      connectorId === "hncb",
  );
  const browserBankSessionAvailable = $derived(
    browserBank && Boolean($settings.data?.sessionAvailable),
  );
  const tdccConnectionReady = $derived(
    connectorId === "tdcc" && Boolean($settings.data?.sessionAvailable),
  );
  const tdccCredentialsComplete = $derived(
    connectorId === "tdcc" && Boolean($settings.data?.credentialsComplete),
  );
  const cathayConnectionReady = $derived(
    connectorId === "cathaybk" && Boolean($settings.data?.sessionAvailable),
  );
  const cathayVerificationExpired = $derived(
    cathayVerificationSecondsRemaining !== null &&
      cathayVerificationSecondsRemaining <= 0,
  );
  const cathayProgressStep = $derived(
    cathayConnectionReady || cathayVerificationStep === "complete"
      ? "complete"
      : cathayVerificationExpired
        ? "credentials"
        : cathayVerificationStep === "sms"
          ? "sms"
          : cathayVerificationStep === "choose" ||
              cathayVerificationStep === "email"
            ? "email"
            : "credentials",
  );
  const syncProgressActive = $derived(syncProgressStartedAt !== null);
  const syncProgressElapsedSeconds = $derived(
    syncProgressStartedAt === null
      ? 0
      : Math.max(
          0,
          Math.floor((syncProgressClock - syncProgressStartedAt) / 1_000),
        ),
  );
  const syncProgressDefinition = $derived(
    getSyncProgressDefinition(connectorId, browserBank),
  );
  const syncProgressStage = $derived(
    getSyncProgressStage(syncProgressDefinition, syncProgressElapsedSeconds),
  );
  const syncProgressRemainingSeconds = $derived(
    Math.max(
      0,
      syncProgressDefinition.estimatedSeconds - syncProgressElapsedSeconds,
    ),
  );
  const syncProgressPercent = $derived(
    Math.min(
      94,
      Math.max(
        8,
        Math.round(
          (syncProgressElapsedSeconds /
            syncProgressDefinition.estimatedSeconds) *
            100,
        ),
      ),
    ),
  );
  const intervalOptions = [
    { label: "每小時", minutes: 60 },
    { label: "每 6 小時", minutes: 360 },
    { label: "每 12 小時", minutes: 720 },
    { label: "每天", minutes: 1440 },
    { label: "每週", minutes: 10080 },
  ];
  const weekdayOptions = [
    "週日",
    "週一",
    "週二",
    "週三",
    "週四",
    "週五",
    "週六",
  ];

  onMount(() =>
    settings.subscribe((result) => {
      for (const [key, value] of Object.entries(
        result.data?.publicConfig ?? {},
      )) {
        if (values[key] === undefined) values[key] = String(value);
      }
      if (connectorId === "cathaybk" && result.data) {
        if (result.data.sessionAvailable) {
          cathayVerificationStep = "complete";
          cathayVerificationExpiresAt = null;
          cathayVerificationSecondsRemaining = null;
        } else if (result.data.verificationPending) {
          cathayOtpChannel = result.data.verificationChannel ?? null;
          cathayVerificationStep = cathayOtpChannel ?? "choose";
          cathayVerificationExpiresAt =
            result.data.verificationExpiresAt ?? null;
          updateCathayVerificationCountdown();
        } else if (result.data.verificationExpiresAt) {
          cathayOtpChannel = null;
          cathayVerificationStep = "choose";
          cathayVerificationExpiresAt = result.data.verificationExpiresAt;
          updateCathayVerificationCountdown();
        } else if (cathayVerificationStep === "complete") {
          cathayVerificationStep = "idle";
        }
      }
    }),
  );
  onMount(() => {
    const timer = setInterval(updateCathayVerificationCountdown, 1_000);
    return () => clearInterval(timer);
  });
  onDestroy(() => {
    destroyed = true;
    clearTimeout(einvoiceSyncQueuedTimer);
    stopEinvoiceSyncPolling();
    clearTimeout(tdccSyncQueuedTimer);
    stopTdccSyncPolling();
    stopSyncProgress();
  });

  const save = createMutation({
    mutationFn: (config: Record<string, unknown>) => {
      if (!Object.keys(config).length) throw new Error("請先填寫欄位再儲存。");
      return api.put(`/api/connectors/${connectorId}/settings`, { config });
    },
    onSuccess: () => {
      error = "";
      if (connectorId === "cathaybk") resetCathayVerification();
      for (const field of fields) {
        if (field.type === "text" || field.type === "password")
          values[field.key] = "";
      }
      qc.invalidateQueries({
        queryKey: queryKeys.connectorSettings(connectorId),
      });
      qc.invalidateQueries({ queryKey: queryKeys.syncJobs });
    },
    onError: (e) => (error = e instanceof Error ? e.message : "儲存失敗"),
  });
  const updateJob = createMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch(`/api/sync-jobs/${connectorId}/all`, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.syncJobs }),
  });
  const sync = createMutation({
    mutationFn: async (target: SyncTarget) => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      startSyncProgress();
      syncNotice = { tone: "info", message: "同步中…" };
      const path =
        connectorId === "tdcc" && target !== "default"
          ? `/api/connectors/${connectorId}/sync/${target}`
          : `/api/connectors/${connectorId}/sync`;
      pendingSyncTarget = target;
      const runSync = () =>
        connectorId === "einvoice" || connectorId === "tdcc"
          ? api.post<QueuedSyncResponse>(path, {})
          : connectorId === "cathaybk"
            ? api.post(path)
            : syncBank(api, qc, connectorId, path, () => {
                if (!destroyed)
                  syncNotice = {
                    tone: "info",
                    message: "已在背景同步，可切換到其他頁面。",
                  };
              });
      try {
        return await runSync();
      } catch (errorValue) {
        if (
          connectorId === "cathaybk" &&
          errorValue instanceof ApiRequestError &&
          errorValue.code === "CATHAY_OTP_SESSION_EXPIRED"
        ) {
          return runSync();
        }
        throw errorValue;
      }
    },
    onSuccess: () => {
      error = "";
      if (connectorId === "cathaybk") {
        resetCathayVerification();
        cathayVerificationStep = "complete";
        qc.invalidateQueries({
          queryKey: queryKeys.connectorSettings(connectorId),
        });
      }
      if (connectorId === "einvoice") {
        showEinvoiceSyncQueued();
        syncNotice = { tone: "info", message: "已送出，等待同步…" };
        startEinvoiceSyncPolling();
        return;
      }
      if (connectorId === "tdcc") {
        showTdccSyncQueued();
        syncNotice = { tone: "info", message: "已送出，等待同步…" };
        startTdccSyncPolling();
        tdccSetupStep = "complete";
        return;
      }
      stopSyncProgress();
      syncNotice = { tone: "success", message: "同步完成" };
      invalidateLatestSyncReport();
      qc.invalidateQueries({ queryKey: queryKeys.syncJobs });
      qc.invalidateQueries({ queryKey: queryKeys.summary });
      enableScheduleAfterSuccessfulSync();
      if (
        connectorId === "esun" ||
        connectorId === "cathaybk" ||
        connectorId === "ctbc"
      ) {
        qc.invalidateQueries({ queryKey: queryKeys.bank });
        if (connectorId !== "esun")
          qc.invalidateQueries({ queryKey: queryKeys.bills });
      } else if (browserBank) {
        qc.invalidateQueries({
          queryKey: queryKeys.connectorSettings(connectorId),
        });
        qc.invalidateQueries({ queryKey: queryKeys.bank });
        qc.invalidateQueries({ queryKey: queryKeys.bills });
      } else {
        if (
          pendingSyncTarget === "default" ||
          pendingSyncTarget === "investments"
        )
          qc.invalidateQueries({ queryKey: queryKeys.investments });
        if (pendingSyncTarget === "default" || pendingSyncTarget === "trades")
          qc.invalidateQueries({ queryKey: queryKeys.investmentTransactions });
        if (pendingSyncTarget === "default" || pendingSyncTarget === "bank")
          qc.invalidateQueries({ queryKey: queryKeys.bank });
      }
    },
    onError: (e) => {
      stopSyncProgress();
      if (handleTdccVerificationRequired(e)) return;
      if (handleCathayVerificationRequired(e)) return;
      error = e instanceof Error ? e.message : "同步失敗";
      syncNotice = { tone: "error", message: error };
      if (browserBank)
        qc.invalidateQueries({
          queryKey: queryKeys.connectorSettings(connectorId),
        });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.syncJobs }),
  });
  const connectTdcc = createMutation({
    mutationFn: async () => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      syncNotice = { tone: "info", message: "連線中…" };
      const config = buildConfig();
      if (
        !tdccCredentialsComplete &&
        (!String(config.userId ?? "").trim() ||
          !String(config.password ?? "").trim())
      ) {
        throw new Error("請輸入身分證字號與集保 App 密碼。");
      }
      if (Object.keys(config).length > 0) {
        await api.put("/api/connectors/tdcc/settings", { config });
      }
      return api.post("/api/connectors/tdcc/sync");
    },
    onSuccess: () => finishTdccConnection(),
    onError: (e) => {
      qc.invalidateQueries({
        queryKey: queryKeys.connectorSettings(connectorId),
      });
      if (handleTdccVerificationRequired(e)) return;
      error = e instanceof Error ? e.message : "集保連線失敗";
      syncNotice = { tone: "error", message: error };
    },
  });
  const prepareBrowserBank = createMutation({
    mutationFn: () => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      if (!browserBank) throw new Error("此資料來源不支援圖形驗證。");
      return api.post<{
        captchaImage: string;
        expiresAt: string;
        digitCount?: number;
        captchaLength?: number;
        captchaKind?: "numeric" | "alphanumeric";
      }>(`/api/connectors/${connectorId}/captcha`);
    },
    onSuccess: (data) => {
      error = "";
      bankCaptcha = "";
      bankCaptchaImage = data.captchaImage;
      bankCaptchaDigitCount = data.captchaLength ?? data.digitCount ?? 6;
      bankCaptchaKind = data.captchaKind ?? "numeric";
    },
    onError: (e) => (error = e instanceof Error ? e.message : "取得驗證碼失敗"),
  });
  const verifyBrowserBank = createMutation({
    mutationFn: () => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      startSyncProgress();
      syncNotice = { tone: "info", message: "驗證並同步中…" };
      const pattern =
        bankCaptchaKind === "alphanumeric"
          ? new RegExp(`^[A-Za-z0-9]{${bankCaptchaDigitCount}}$`)
          : new RegExp(`^\\d{${bankCaptchaDigitCount}}$`);
      if (!pattern.test(bankCaptcha.trim()))
        throw new Error(
          `請輸入圖片中的 ${bankCaptchaDigitCount} 位${bankCaptchaKind === "alphanumeric" ? "英數字" : "數字"}驗證碼。`,
        );
      return api.post(`/api/connectors/${connectorId}/sync`, {
        captcha: bankCaptcha.trim(),
      });
    },
    onSuccess: () => {
      stopSyncProgress();
      error = "";
      syncNotice = { tone: "success", message: "同步完成" };
      bankCaptcha = "";
      bankCaptchaImage = "";
      qc.invalidateQueries({
        queryKey: queryKeys.connectorSettings(connectorId),
      });
      qc.invalidateQueries({ queryKey: queryKeys.syncJobs });
      qc.invalidateQueries({ queryKey: queryKeys.summary });
      invalidateLatestSyncReport();
      qc.invalidateQueries({ queryKey: queryKeys.bank });
      qc.invalidateQueries({ queryKey: queryKeys.bills });
      enableScheduleAfterSuccessfulSync();
    },
    onError: (e) => {
      stopSyncProgress();
      const failure = browserCaptchaFailure(e);
      error = failure.message;
      syncNotice = { tone: "error", message: failure.message };
      if (failure.sessionInvalidated) {
        bankCaptcha = "";
        bankCaptchaImage = "";
        qc.invalidateQueries({
          queryKey: queryKeys.connectorSettings(connectorId),
        });
      }
    },
  });
  const verifyOtp = createMutation({
    mutationFn: () => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      startSyncProgress();
      syncNotice = { tone: "info", message: "驗證中…" };
      if (!otp.trim()) throw new Error("請先輸入驗證碼。");
      const path =
        connectorId === "tdcc" && pendingSyncTarget !== "default"
          ? `/api/connectors/${connectorId}/sync/${pendingSyncTarget}`
          : `/api/connectors/${connectorId}/sync`;
      return api.post(path, {
        otp: otp.trim(),
        otpChannel: tdccSetupStep === "sms" ? "sms" : "email",
      });
    },
    onSuccess: () => finishTdccConnection(),
    onError: (e) => {
      stopSyncProgress();
      if (handleTdccVerificationRequired(e)) {
        otp = "";
        return;
      }
      error = e instanceof Error ? e.message : "驗證失敗";
      syncNotice = { tone: "error", message: error };
    },
  });

  const requestCathayOtp = createMutation({
    mutationFn: (channel: "email" | "sms") => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      syncNotice = { tone: "info", message: "寄送驗證碼中…" };
      cathayOtpChannel = channel;
      return api.post(`/api/connectors/${connectorId}/sync`, {
        otpChannel: channel,
      });
    },
    onSuccess: () => {
      if (cathayOtpChannel) cathayVerificationStep = cathayOtpChannel;
      error = "";
      syncNotice = { tone: "info", message: "驗證碼已寄出" };
    },
    onError: (e) => {
      if (handleCathayVerificationRequired(e)) return;
      error = e instanceof Error ? e.message : "寄送驗證碼失敗";
      syncNotice = { tone: "error", message: error };
    },
  });

  const verifyCathayOtp = createMutation({
    mutationFn: () => {
      if (demoMode) throw new Error("Demo site 已停用連接器同步。");
      startSyncProgress();
      syncNotice = { tone: "info", message: "驗證並同步中…" };
      if (!otp.trim()) throw new Error("請先輸入驗證碼。");
      if (!cathayOtpChannel) throw new Error("請先選擇驗證方式。");
      return api.post(`/api/connectors/${connectorId}/sync`, {
        otp: otp.trim(),
        otpChannel: cathayOtpChannel,
      });
    },
    onSuccess: () => finishCathayVerification(),
    onError: (e) => {
      stopSyncProgress();
      if (handleCathayVerificationRequired(e)) {
        otp = "";
        return;
      }
      error = e instanceof Error ? e.message : "驗證失敗";
      syncNotice = { tone: "error", message: error };
    },
  });

  function handleTdccVerificationRequired(errorValue: unknown) {
    if (!(errorValue instanceof ApiRequestError)) return false;
    if (errorValue.code === "TDCC_EMAIL_OTP_REQUIRED") {
      error = "";
      syncNotice = { tone: "info", message: "請輸入 Email 驗證碼。" };
      otp = "";
      tdccSetupStep = "email";
      pendingSyncTarget = "default";
      return true;
    }
    if (errorValue.code === "TDCC_SMS_OTP_REQUIRED") {
      error = "";
      syncNotice = { tone: "info", message: "請輸入簡訊驗證碼。" };
      otp = "";
      tdccSetupStep = "sms";
      return true;
    }
    return false;
  }

  function handleCathayVerificationRequired(errorValue: unknown) {
    if (!(errorValue instanceof ApiRequestError)) return false;
    if (errorValue.code === "CATHAY_OTP_CHANNEL_REQUIRED") {
      error = "";
      syncNotice = { tone: "info", message: "請選擇驗證方式。" };
      otp = "";
      cathayOtpChannel = null;
      cathayVerificationStep = "choose";
      qc.invalidateQueries({
        queryKey: queryKeys.connectorSettings(connectorId),
      });
      return true;
    }
    if (
      errorValue.code === "CATHAY_EMAIL_OTP_REQUIRED" ||
      errorValue.code === "CATHAY_SMS_OTP_REQUIRED"
    ) {
      error = "";
      syncNotice = { tone: "info", message: "請輸入驗證碼。" };
      otp = "";
      cathayOtpChannel =
        errorValue.code === "CATHAY_SMS_OTP_REQUIRED" ? "sms" : "email";
      cathayVerificationStep = cathayOtpChannel;
      qc.invalidateQueries({
        queryKey: queryKeys.connectorSettings(connectorId),
      });
      return true;
    }
    if (errorValue.code === "CATHAY_OTP_SESSION_EXPIRED") {
      resetCathayVerification();
      error = errorValue.message;
      syncNotice = { tone: "error", message: error };
      return true;
    }
    if (errorValue.code === "CATHAY_OTP_INVALID") {
      otp = "";
      error = errorValue.message;
      syncNotice = { tone: "error", message: error };
      return true;
    }
    return false;
  }

  function resetCathayVerification() {
    if (connectorId !== "cathaybk") return;
    otp = "";
    cathayOtpChannel = null;
    cathayVerificationExpiresAt = null;
    cathayVerificationSecondsRemaining = null;
    cathayVerificationStep = "idle";
    $requestCathayOtp.reset();
    $verifyCathayOtp.reset();
  }

  function finishCathayVerification() {
    stopSyncProgress();
    error = "";
    syncNotice = { tone: "success", message: "同步完成" };
    resetCathayVerification();
    cathayVerificationStep = "complete";
    qc.invalidateQueries({
      queryKey: queryKeys.connectorSettings(connectorId),
    });
    qc.invalidateQueries({ queryKey: queryKeys.syncJobs });
    qc.invalidateQueries({ queryKey: queryKeys.summary });
    invalidateLatestSyncReport();
    qc.invalidateQueries({ queryKey: queryKeys.bank });
    qc.invalidateQueries({ queryKey: queryKeys.bills });
  }

  function updateCathayVerificationCountdown() {
    if (!cathayVerificationExpiresAt) {
      cathayVerificationSecondsRemaining = null;
      return;
    }
    const expiresAt = Date.parse(cathayVerificationExpiresAt);
    cathayVerificationSecondsRemaining = Number.isFinite(expiresAt)
      ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1_000))
      : 0;
  }

  function cathayCountdownLabel(seconds: number) {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function restartCathayVerification() {
    resetCathayVerification();
    error = "";
    $sync.mutate("default");
  }

  function enableScheduleAfterSuccessfulSync() {
    if (
      (connectorId === "sinopac" ||
        connectorId === "taishin" ||
        connectorId === "obank") &&
      job &&
      !job.enabled
    ) {
      $updateJob.mutate({ enabled: true });
    }
  }

  function finishTdccConnection() {
    stopSyncProgress();
    error = "";
    syncNotice = { tone: "info", message: "已送出，等待同步…" };
    otp = "";
    tdccSetupStep = "complete";
    $sync.reset();
    for (const field of fields) {
      if (field.type === "text" || field.type === "password")
        values[field.key] = "";
    }
    qc.invalidateQueries({
      queryKey: queryKeys.connectorSettings(connectorId),
    });
    qc.invalidateQueries({ queryKey: queryKeys.syncJobs });
    qc.invalidateQueries({ queryKey: queryKeys.summary });
    invalidateLatestSyncReport();
    qc.invalidateQueries({ queryKey: queryKeys.investments });
    qc.invalidateQueries({ queryKey: queryKeys.investmentTransactions });
    qc.invalidateQueries({ queryKey: queryKeys.bank });
    showTdccSyncQueued();
    startTdccSyncPolling();
  }

  function buildConfig() {
    const entries: Array<[string, string | number]> = [];
    for (const field of fields) {
      const raw = values[field.key];
      if (raw === undefined || raw === "") continue;
      if (field.type !== "number") {
        entries.push([field.key, raw]);
        continue;
      }
      const number = Number(raw);
      if (Number.isFinite(number)) entries.push([field.key, number]);
    }
    return Object.fromEntries(entries);
  }
  function startSyncProgress() {
    syncProgressStartedAt = Date.now();
    syncProgressClock = syncProgressStartedAt;
    clearInterval(syncProgressTimer);
    syncProgressTimer = setInterval(() => {
      syncProgressClock = Date.now();
    }, 1_000);
  }
  function stopSyncProgress() {
    clearInterval(syncProgressTimer);
    syncProgressTimer = undefined;
    syncProgressStartedAt = null;
  }
  function formatElapsedSeconds(seconds: number) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return minutes > 0
      ? `${minutes} 分 ${String(remainingSeconds).padStart(2, "0")} 秒`
      : `${remainingSeconds} 秒`;
  }
  function formatRemainingSeconds(seconds: number) {
    if (seconds <= 0) return "已超過一般預估，仍在處理";
    if (seconds < 60) return `約 ${seconds} 秒`;
    return `約 ${Math.ceil(seconds / 60)} 分鐘`;
  }
  function getSyncProgressDefinition(id: ConnectorId, isBrowserBank: boolean) {
    if (id === "einvoice") {
      return {
        estimatedSeconds: 180,
        stages: [
          {
            afterSeconds: 0,
            label: "準備電子發票連線",
            detail: "確認設定與同步工作。",
          },
          {
            afterSeconds: 8,
            label: "登入財政部電子發票平台",
            detail: "建立安全連線並取得發票清單。",
          },
          {
            afterSeconds: 60,
            label: "讀取發票與品項明細",
            detail: "逐筆整理發票資料，這個階段可能較久。",
          },
          {
            afterSeconds: 135,
            label: "寫入本地資料",
            detail: "去重並更新本地 D1 與同步紀錄。",
          },
        ],
      };
    }
    if (id === "tdcc") {
      return {
        estimatedSeconds: 180,
        stages: [
          {
            afterSeconds: 0,
            label: "準備集保連線",
            detail: "確認登入工作階段與同步範圍。",
          },
          {
            afterSeconds: 15,
            label: "登入集保 App 服務",
            detail: "建立安全連線並驗證裝置狀態。",
          },
          {
            afterSeconds: 70,
            label: "讀取投資與交易資料",
            detail: "依同步範圍分批取得資料。",
          },
          {
            afterSeconds: 140,
            label: "寫入本地資料",
            detail: "整理並更新本地 D1。",
          },
        ],
      };
    }
    if (id === "cathaybk") {
      return {
        estimatedSeconds: 120,
        stages: [
          {
            afterSeconds: 0,
            label: "準備國泰世華連線",
            detail: "確認登入工作階段與同步鎖。",
          },
          {
            afterSeconds: 12,
            label: "登入國泰世華網銀",
            detail: "建立瀏覽器工作階段並驗證登入狀態。",
          },
          {
            afterSeconds: 55,
            label: "讀取帳戶與交易資料",
            detail: "取得帳戶、餘額、交易與帳單資料。",
          },
          {
            afterSeconds: 95,
            label: "寫入本地資料",
            detail: "去重並更新本地 D1 與同步紀錄。",
          },
        ],
      };
    }
    return {
      estimatedSeconds: isBrowserBank ? 120 : 90,
      stages: [
        { afterSeconds: 0, label: "準備同步", detail: "確認設定與同步工作。" },
        {
          afterSeconds: 12,
          label: "登入資料來源",
          detail: "建立安全連線並確認登入狀態。",
        },
        {
          afterSeconds: isBrowserBank ? 55 : 40,
          label: "讀取最新資料",
          detail: "從資料來源取得帳戶、交易或帳單。",
        },
        {
          afterSeconds: isBrowserBank ? 95 : 70,
          label: "寫入本地資料",
          detail: "去重並更新本地 D1 與同步紀錄。",
        },
      ],
    };
  }
  function getSyncProgressStage(
    definition: ReturnType<typeof getSyncProgressDefinition>,
    elapsedSeconds: number,
  ) {
    return definition.stages.reduce(
      (current, stage) =>
        elapsedSeconds >= stage.afterSeconds ? stage : current,
      definition.stages[0],
    );
  }
  function showEinvoiceSyncQueued() {
    einvoiceSyncQueued = true;
    clearTimeout(einvoiceSyncQueuedTimer);
    einvoiceSyncQueuedTimer = setTimeout(() => {
      einvoiceSyncQueued = false;
    }, 5_000);
  }

  function showTdccSyncQueued() {
    tdccSyncQueued = true;
    clearTimeout(tdccSyncQueuedTimer);
    tdccSyncQueuedTimer = setTimeout(() => {
      tdccSyncQueued = false;
    }, 5_000);
  }
  function startEinvoiceSyncPolling() {
    syncNotice = { tone: "info", message: "等待同步開始…" };
    einvoiceSyncPolling = "awaiting-active";
    einvoiceSyncPreviousLastRunAt = job?.lastRunAt ?? null;
    clearTimeout(einvoiceSyncPollingTimer);
    void pollEinvoiceSyncJob();
  }
  function stopEinvoiceSyncPolling() {
    einvoiceSyncPolling = null;
    clearTimeout(einvoiceSyncPollingTimer);
    einvoiceSyncPollingTimer = undefined;
  }
  async function pollEinvoiceSyncJob() {
    const syncJobs = await qc
      .fetchQuery({ ...syncJobsQuery(() => api), staleTime: 0 })
      .catch(() => undefined);
    if (!einvoiceSyncPolling || destroyed) return;
    const einvoiceJob = syncJobs?.find(
      (syncJob) =>
        syncJob.connectorId === "einvoice" && syncJob.scope === "all",
    );
    if (einvoiceJob?.running) {
      einvoiceSyncPolling = "active";
      syncNotice = { tone: "info", message: "同步中…" };
    } else if (
      einvoiceSyncPolling === "active" ||
      einvoiceJob?.lastRunAt !== einvoiceSyncPreviousLastRunAt
    ) {
      const completedSuccessfully = einvoiceJob?.lastStatus === "success";
      stopEinvoiceSyncPolling();
      stopSyncProgress();
      if (completedSuccessfully) {
        syncNotice = { tone: "success", message: "同步完成" };
        invalidateLatestSyncReport();
        qc.invalidateQueries({ queryKey: queryKeys.summary });
        qc.invalidateQueries({ queryKey: queryKeys.invoices });
      } else {
        error = einvoiceJob?.lastError ?? "電子發票同步失敗，請重試。";
        syncNotice = { tone: "error", message: error };
      }
      return;
    }
    einvoiceSyncPollingTimer = setTimeout(() => {
      void pollEinvoiceSyncJob();
    }, 2_000);
  }
  function startTdccSyncPolling() {
    syncNotice = { tone: "info", message: "等待同步開始…" };
    tdccSyncPolling = "awaiting-active";
    tdccSyncPreviousLastRunAt = job?.lastRunAt ?? null;
    clearTimeout(tdccSyncPollingTimer);
    void pollTdccSyncJob();
  }
  function stopTdccSyncPolling() {
    tdccSyncPolling = null;
    clearTimeout(tdccSyncPollingTimer);
    tdccSyncPollingTimer = undefined;
  }
  async function pollTdccSyncJob() {
    const syncJobs = await qc
      .fetchQuery({ ...syncJobsQuery(() => api), staleTime: 0 })
      .catch(() => undefined);
    if (!tdccSyncPolling || destroyed) return;
    const tdccJob = syncJobs?.find(
      (syncJob) => syncJob.connectorId === "tdcc" && syncJob.scope === "all",
    );
    if (tdccJob?.running) {
      tdccSyncPolling = "active";
      syncNotice = { tone: "info", message: "同步中…" };
    } else if (
      tdccJob &&
      (tdccSyncPolling === "active" ||
        tdccJob.lastRunAt !== tdccSyncPreviousLastRunAt)
    ) {
      const status = tdccJob?.lastStatus;
      stopTdccSyncPolling();
      stopSyncProgress();
      if (status === "success") {
        syncNotice = { tone: "success", message: "同步完成" };
        invalidateLatestSyncReport();
        qc.invalidateQueries({ queryKey: queryKeys.summary });
        qc.invalidateQueries({ queryKey: queryKeys.connectorSettings("tdcc") });
        qc.invalidateQueries({ queryKey: queryKeys.investments });
        qc.invalidateQueries({ queryKey: queryKeys.investmentTransactions });
        qc.invalidateQueries({ queryKey: queryKeys.bank });
      } else if (status === "failed" || status === "needs_user_action") {
        error = tdccJob?.lastError ?? "集保同步失敗，請重新驗證。";
        syncNotice = { tone: "error", message: error };
      }
      return;
    }
    tdccSyncPollingTimer = setTimeout(() => {
      void pollTdccSyncJob();
    }, 2_000);
  }
  function invalidateLatestSyncReport() {
    qc.invalidateQueries({ queryKey: queryKeys.latestSyncReport });
  }
  function intervalLabel(minutes: number) {
    return (
      intervalOptions.find((option) => option.minutes === minutes)?.label ??
      `${minutes} 分鐘`
    );
  }
</script>

<Card
  as="article"
  class={embedded
    ? "rounded-none border-0 bg-transparent p-0 shadow-none"
    : "p-4"}
>
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h2 class="text-lg font-semibold">
        {embedded ? "連線與同步" : title}
      </h2>
      <p class="text-sm text-ink/65">
        {connectorId === "tdcc" && tdccConnectionReady
          ? "已連線，可開始同步。"
          : connectorId === "tdcc" &&
              $settings.data?.configured &&
              !tdccCredentialsComplete
            ? "請補填身分證字號與 App 密碼。"
            : $settings.data?.configured
              ? `已設定於 ${formatDateTime($settings.data.updatedAt)}`
              : "尚未設定"}
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      {#if connectorId === "tdcc" && tdccConnectionReady}
        <Button
          size="sm"
          disabled={demoMode ||
            $sync.isPending ||
            $verifyOtp.isPending ||
            tdccSyncPolling !== null}
          onclick={() => $sync.mutate("default")}
          ><RefreshCw
            class={$sync.isPending ? "size-4 animate-spin" : "size-4"}
          />{$sync.isPending
            ? "同步中…"
            : tdccSyncQueued
              ? "已排入同步"
              : tdccSyncPolling
                ? "同步中…"
                : "同步"}</Button
        >
      {:else if connectorId === "tdcc"}
        <span
          class="inline-flex items-center gap-1.5 rounded-full border border-steel/20 bg-steel/[0.06] px-3 py-1.5 text-sm font-semibold text-steel"
        >
          <ShieldCheck class="size-3.5" />等待完成身分驗證
        </span>
      {:else if browserBank}
        {#if browserBankSessionAvailable}
          <Button
            size="sm"
            disabled={demoMode ||
              $sync.isPending ||
              $verifyBrowserBank.isPending}
            onclick={() => {
              error = "";
              $sync.mutate("default");
            }}
            ><RefreshCw class="size-4" />{$sync.isPending
              ? "同步中…"
              : "同步"}</Button
          >
          <Button
            size="sm"
            variant="outline"
            disabled={demoMode ||
              $prepareBrowserBank.isPending ||
              $verifyBrowserBank.isPending}
            onclick={() => {
              error = "";
              $prepareBrowserBank.mutate();
            }}
            ><KeyRound class="size-4" />{$prepareBrowserBank.isPending
              ? "取得中…"
              : "人工重新驗證"}</Button
          >
        {:else}
          <Button
            size="sm"
            disabled={demoMode ||
              $sync.isPending ||
              $prepareBrowserBank.isPending ||
              $verifyBrowserBank.isPending}
            onclick={() => {
              error = "";
              $sync.mutate("default");
            }}
            ><RefreshCw
              class={$sync.isPending ? "size-4 animate-spin" : "size-4"}
            />{$sync.isPending ? "自動驗證中…" : "自動驗證並同步"}</Button
          >
          <Button
            size="sm"
            variant="outline"
            disabled={demoMode ||
              $sync.isPending ||
              $prepareBrowserBank.isPending ||
              $verifyBrowserBank.isPending}
            onclick={() => {
              error = "";
              $prepareBrowserBank.mutate();
            }}
            ><KeyRound class="size-4" />{$prepareBrowserBank.isPending
              ? "取得中…"
              : "人工輸入驗證碼"}</Button
          >
        {/if}
      {:else}
        <Button
          size="sm"
          disabled={demoMode ||
            $sync.isPending ||
            (connectorId === "einvoice" && einvoiceSyncPolling !== null) ||
            (connectorId === "cathaybk" &&
              !cathayVerificationExpired &&
              (cathayVerificationStep === "choose" ||
                cathayVerificationStep === "email" ||
                cathayVerificationStep === "sms"))}
          onclick={() => {
            error = "";
            $sync.mutate("default");
          }}
          ><RefreshCw
            class={$sync.isPending ? "size-4 animate-spin" : "size-4"}
          />{$sync.isPending
            ? "同步中…"
            : connectorId === "einvoice" && einvoiceSyncQueued
              ? "已排入同步"
              : connectorId === "einvoice" && einvoiceSyncPolling
                ? "同步中…"
                : "同步"}</Button
        >
      {/if}
    </div>
  </div>
  {#if syncNotice && syncNotice.tone !== "error" && (!syncProgressActive || syncNotice.tone === "success")}
    <div
      class={`mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${syncNotice.tone === "success" ? "bg-moss/10 text-moss" : "bg-steel/10 text-steel"}`}
      role="status"
      aria-live="polite"
    >
      {#if syncNotice.tone === "success"}
        <CircleCheckBig class="size-4 shrink-0" />
      {:else}
        <RefreshCw class="size-4 shrink-0 animate-spin" />
      {/if}
      <span>{syncNotice.message}</span>
    </div>
  {/if}
  {#if syncProgressActive}
    <div
      class="mt-3 overflow-hidden rounded-xl border border-steel/20 bg-steel/[0.055]"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div class="flex items-start gap-3 px-4 py-3">
        <span
          class="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-steel/10 text-steel"
        >
          <RefreshCw class="size-4 animate-spin" />
        </span>
        <div class="min-w-0 flex-1">
          <div
            class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
          >
            <p class="text-sm font-semibold text-ink">
              同步中：{syncProgressStage.label}
            </p>
            <p class="text-xs font-semibold tabular-nums text-steel">
              已耗時 {formatElapsedSeconds(syncProgressElapsedSeconds)}
            </p>
          </div>
          <p class="mt-1 text-sm leading-relaxed text-ink/65">
            {syncProgressStage.detail}
          </p>
          <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-steel/15">
            <div
              class="h-full rounded-full bg-steel transition-[width] duration-700"
              style={`width: ${syncProgressPercent}%`}
            ></div>
          </div>
          <p class="mt-2 text-xs text-ink/55">
            預估還有：{formatRemainingSeconds(
              syncProgressRemainingSeconds,
            )}（依一般流程估算）
          </p>
        </div>
      </div>
    </div>
  {/if}
  {#if demoMode}<p
      class="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
    >
      Demo site 已停用同步；你仍可查看示範資料與介面互動。
    </p>{/if}
  {#if connectorId === "tdcc"}
    <ConnectionProgress
      step={tdccSetupStep}
      connectionReady={tdccConnectionReady}
      source="tdcc"
    />
  {:else if connectorId === "cathaybk"}
    <ConnectionProgress
      step={cathayProgressStep}
      connectionReady={cathayConnectionReady}
      source="cathaybk"
    />
  {:else if browserBank}
    <BrowserBankConnectionHelp
      bankName={connectorId === "taishin"
        ? "台新"
        : connectorId === "obank"
          ? "王道"
          : connectorId === "hncb"
            ? "華南"
            : connectorId === "firstbank"
              ? "第一銀行"
              : "永豐"}
      bind:captcha={bankCaptcha}
      captchaImage={bankCaptchaImage}
      digitCount={bankCaptchaDigitCount}
      captchaKind={bankCaptchaKind}
      preparing={$prepareBrowserBank.isPending}
      verifying={$verifyBrowserBank.isPending}
      syncing={$sync.isPending}
      onVerify={() => {
        error = "";
        $verifyBrowserBank.mutate();
      }}
      onRefresh={() => $prepareBrowserBank.mutate()}
    />
  {/if}
  <div
    class={`mt-3 rounded-xl border border-ink/10 bg-paper p-3 text-sm ${(connectorId === "tdcc" && !tdccConnectionReady) || (connectorId === "cathaybk" && !cathayConnectionReady && cathayVerificationStep !== "complete") ? "hidden" : ""}`}
  >
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink/70">
          <span class="font-semibold text-ink">
            自動同步：{job?.enabled ? "開" : "關"}
          </span>
          {#if browserBank}<span
              >登入：{browserBankSessionAvailable
                ? "session 可自動續用"
                : "下次同步會自動驗證"}</span
            >{/if}
          {#if job}<span
              >狀態：{job.running
                ? "同步中"
                : job.lastStatus === "success"
                  ? "正常"
                  : job.lastStatus === "failed"
                    ? "失敗"
                    : job.lastStatus === "needs_user_action"
                      ? "需要處理"
                      : "尚未同步"}</span
            >{/if}
        </div>
        {#if job?.lastRunAt}
          <p class="mt-1 text-sm text-muted-foreground">
            上次同步：{formatDateTime(job.lastRunAt)}
          </p>
        {/if}
      </div>
      {#if job}<Button
          size="sm"
          variant="outline"
          disabled={demoMode || $updateJob.isPending}
          onclick={() => $updateJob.mutate({ enabled: !job.enabled })}
          >{job.enabled ? "關閉" : "開啟"}</Button
        >{/if}
    </div>

    {#if job?.enabled}
      <div class="mt-3 grid gap-3 border-t border-ink/10 pt-3 md:grid-cols-4">
        <label class="grid gap-1 text-sm font-semibold text-ink/70">
          排程方式
          <Select
            value={job.scheduleMode ?? "custom"}
            disabled={demoMode || $updateJob.isPending}
            onchange={(event: Event) =>
              $updateJob.mutate({
                scheduleMode: (event.currentTarget as HTMLSelectElement).value,
              })}
          >
            <option value="inherit">跟隨預設</option>
            <option value="custom">自訂排程</option>
          </Select>
        </label>

        {#if job.scheduleMode === "inherit"}
          <div
            class="flex items-center rounded-lg border border-moss/15 bg-moss/5 px-3 py-2 text-sm text-moss md:col-span-3"
          >
            <span class="font-semibold">跟隨預設：</span>
            {#if $defaultSchedule.data}
              {#if $defaultSchedule.data.intervalMinutes === 10080}
                每{weekdayOptions[$defaultSchedule.data.preferredWeekday] ??
                  "週一"}
                {$defaultSchedule.data.preferredTime} 起
              {:else}
                {intervalLabel(
                  $defaultSchedule.data.intervalMinutes,
                )}{#if $defaultSchedule.data.intervalMinutes >= 1440}
                  {$defaultSchedule.data.preferredTime} 起{/if}
              {/if}
            {:else}
              讀取中…
            {/if}
          </div>
        {:else}
          <label class="grid gap-1 text-sm font-semibold text-ink/70">
            同步頻率
            <Select
              value={job.intervalMinutes}
              disabled={demoMode || $updateJob.isPending}
              onchange={(event: Event) =>
                $updateJob.mutate({
                  intervalMinutes: Number(
                    (event.currentTarget as HTMLSelectElement).value,
                  ),
                })}
            >
              {#each intervalOptions as option (option.minutes)}
                <option value={option.minutes}>{option.label}</option>
              {/each}
            </Select>
          </label>
          {#if job.intervalMinutes === 10080}
            <label class="grid gap-1 text-sm font-semibold text-ink/70">
              執行日
              <Select
                value={job.preferredWeekday}
                disabled={demoMode || $updateJob.isPending}
                onchange={(event: Event) =>
                  $updateJob.mutate({
                    preferredWeekday: Number(
                      (event.currentTarget as HTMLSelectElement).value,
                    ),
                  })}
              >
                {#each weekdayOptions as weekday, index (weekday)}
                  <option value={index}>{weekday}</option>
                {/each}
              </Select>
            </label>
          {/if}
          {#if job.intervalMinutes >= 1440}
            <label class="grid gap-1 text-sm font-semibold text-ink/70">
              開始時間
              <TimePicker
                value={job.preferredTime}
                onchange={(preferredTime) =>
                  !demoMode && $updateJob.mutate({ preferredTime })}
              />
            </label>
          {:else}
            <div
              class="flex items-end pb-2 text-sm leading-relaxed text-muted-foreground"
            >
              完成後重新計時。
            </div>
          {/if}
        {/if}
      </div>
    {/if}
    {#if (error || ((job?.lastStatus === "failed" || job?.lastStatus === "needs_user_action") && !bankCaptchaImage)) && (!syncNotice || syncNotice.tone === "error")}<p
        class="mt-2 text-sm text-coral"
        role="alert"
      >
        {error
          ? `本次同步：${error}`
          : job?.lastError?.trim()
            ? `上次同步：${job.lastError}`
            : "上次同步失敗，但未取得錯誤原因。"}
      </p>{/if}
  </div>
  <section class="mt-4 overflow-hidden rounded-xl border border-border">
    <div
      class="flex flex-wrap items-start justify-between gap-2 border-b border-border bg-muted/45 px-4 py-3"
    >
      <div>
        <h3 class="text-sm font-semibold">
          {connectorId === "tdcc" ? "集保 App 身分驗證" : "連線憑證"}
        </h3>
        <p class="mt-0.5 text-sm text-muted-foreground">
          {connectorId === "tdcc"
            ? "使用集保 e 存摺 App 登入資料。"
            : "留白欄位會保留原值。"}
        </p>
      </div>
      {#if $save.isSuccess}<span
          class="rounded-full bg-moss/10 px-2.5 py-1 text-sm font-semibold text-moss"
          >已安全儲存</span
        >{/if}
    </div>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="grid gap-3 p-4">
        {#each fields as field (field.key)}
          {@const storedCredential = Boolean(
            $settings.data?.configured &&
            (connectorId !== "tdcc" || tdccCredentialsComplete) &&
            (field.type === "text" || field.type === "password"),
          )}
          {@const hasReplacement = Boolean(String(values[field.key] ?? ""))}
          <label class="grid gap-1.5 text-sm font-medium">
            <span class="flex flex-wrap items-center gap-2">
              <span>{field.label}</span>
              {#if storedCredential}
                <span
                  class={`rounded-full px-2 py-0.5 text-sm font-semibold ${hasReplacement ? "bg-steel/10 text-steel" : "bg-moss/10 text-moss"}`}
                >
                  {hasReplacement ? "將更新" : "已儲存"}
                </span>
              {/if}
            </span>
            <Input
              class={storedCredential && !hasReplacement
                ? "bg-moss/[0.035] placeholder:text-ink/55"
                : ""}
              type={field.type}
              name={`tfh-${connectorId}-${field.key}`}
              autocomplete={field.type === "password" ? "new-password" : "off"}
              autocapitalize="none"
              spellcheck={false}
              readonly={!focusedCredentialKeys[field.key]}
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              placeholder={storedCredential && !hasReplacement
                ? "••••••••　已安全儲存"
                : field.placeholder}
              value={String(values[field.key] ?? "")}
              onfocus={() => (focusedCredentialKeys[field.key] = true)}
              oninput={(e: Event) =>
                (values[field.key] = (
                  e.currentTarget as HTMLInputElement
                ).value)}
            />
          </label>
        {/each}
      </div>
      <div
        class="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-paper/70 px-4 py-3"
      >
        <p class="text-sm text-muted-foreground">
          {connectorId === "tdcc"
            ? tdccConnectionReady
              ? "重新填寫任一欄位會清除舊的登入狀態並重新驗證。"
              : "按下後會先登入集保；只有集保要求裝置驗證時才會寄信。"
            : "儲存後按同步測試。"}
        </p>
        {#if connectorId === "tdcc"}
          <Button
            size="sm"
            disabled={$connectTdcc.isPending ||
              $verifyOtp.isPending ||
              demoMode}
            onclick={() => {
              error = "";
              tdccSetupStep = "credentials";
              $connectTdcc.mutate();
            }}
            ><ShieldCheck class="size-4" />{$connectTdcc.isPending
              ? "正在連線…"
              : tdccConnectionReady
                ? "更新並重新連線"
                : "連線並取得驗證碼"}</Button
          >
        {:else}
          <Button
            size="sm"
            disabled={$save.isPending}
            onclick={() => {
              error = "";
              $save.reset();
              $save.mutate(buildConfig());
            }}
            ><Save class="size-4" />{$save.isPending
              ? "儲存中…"
              : "儲存憑證"}</Button
          >
        {/if}
      </div>
    </form>
  </section>
  {#if $save.isError}<p class="mt-2 text-sm font-medium text-coral">
      儲存失敗：{error}
    </p>{/if}
  {#if connectorId === "tdcc" && (tdccSetupStep === "email" || tdccSetupStep === "sms")}<div
      class="mt-3 overflow-hidden rounded-xl border border-steel/20 bg-steel/[0.055]"
    >
      <div class="flex items-start gap-3 border-b border-steel/15 px-4 py-3">
        <span
          class="grid size-9 shrink-0 place-items-center rounded-full bg-steel/10 text-steel"
        >
          {#if tdccSetupStep === "sms"}<Smartphone
              class="size-4.5"
            />{:else}<Mail class="size-4.5" />{/if}
        </span>
        <div>
          <p class="text-sm font-semibold text-ink">
            {tdccSetupStep === "sms"
              ? "簡訊驗證碼已寄出"
              : "Email 驗證碼已寄出"}
          </p>
          <p class="mt-0.5 text-sm leading-relaxed text-ink/60">
            {tdccSetupStep === "sms"
              ? "Email 驗證已通過；請輸入集保寄到手機的驗證碼。"
              : "請查看集保帳號登記的電子信箱，也別忘了檢查垃圾郵件匣。"}
          </p>
        </div>
      </div>
      <div class="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label class="grid gap-1.5 text-sm font-medium">
          一次性驗證碼
          <Input
            class="bg-white/80 tracking-[0.2em]"
            inputmode="numeric"
            autocomplete="one-time-code"
            placeholder="輸入驗證碼"
            bind:value={otp}
          />
        </label>
        <Button
          class="self-end"
          size="sm"
          disabled={$verifyOtp.isPending || !otp.trim()}
          onclick={() => {
            error = "";
            $verifyOtp.mutate();
          }}
          ><ShieldCheck class="size-4" />{$verifyOtp.isPending
            ? "驗證與同步中…"
            : "驗證並完成首次同步"}</Button
        >
      </div>
      <div
        class="flex flex-wrap items-center justify-between gap-2 border-t border-steel/15 px-4 py-2.5"
      >
        <button
          type="button"
          class="text-sm font-semibold text-ink/55 underline-offset-4 hover:text-ink hover:underline"
          onclick={() => {
            otp = "";
            tdccSetupStep = "credentials";
          }}>返回修改帳密</button
        >
        {#if tdccSetupStep === "email"}<Button
            size="sm"
            variant="outline"
            disabled={$sync.isPending}
            onclick={() => {
              error = "";
              $sync.mutate("default");
            }}
            ><RefreshCw class="size-4" />{$sync.isPending
              ? "重新寄送中…"
              : "重新寄送 Email"}</Button
          >{/if}
      </div>
    </div>{/if}
  {#if connectorId === "cathaybk" && (cathayVerificationStep === "choose" || cathayVerificationStep === "email" || cathayVerificationStep === "sms")}
    <div
      class="mt-3 overflow-hidden rounded-xl border border-steel/20 bg-steel/[0.055]"
    >
      <div class="flex items-start gap-3 border-b border-steel/15 px-4 py-3">
        <span
          class="grid size-9 shrink-0 place-items-center rounded-full bg-steel/10 text-steel"
        >
          {#if cathayVerificationStep === "sms"}<Smartphone
              class="size-4.5"
            />{:else}<Mail class="size-4.5" />{/if}
        </span>
        <div>
          <p class="text-sm font-semibold text-ink">
            {cathayVerificationExpired
              ? "驗證工作階段已逾時"
              : cathayVerificationStep === "choose"
                ? "需要額外驗證"
                : cathayVerificationStep === "sms"
                  ? "簡訊驗證碼已寄出"
                  : "Email 驗證碼已寄出"}
          </p>
          <p class="mt-0.5 text-sm leading-relaxed text-ink/60">
            {cathayVerificationExpired
              ? "為避免持續占用 Browser Run，驗證工作階段已關閉，請重新同步。"
              : cathayVerificationStep === "choose"
                ? "國泰世華要求額外驗證，請選擇驗證碼寄送方式。"
                : cathayVerificationStep === "sms"
                  ? "請輸入國泰世華寄到手機的驗證碼。"
                  : "請查看國泰世華帳號登記的電子信箱，也別忘了檢查垃圾郵件匣。"}
          </p>
          {#if !cathayVerificationExpired && cathayVerificationSecondsRemaining !== null}
            <p class="mt-1 text-xs font-semibold text-steel" aria-live="polite">
              請於 {cathayCountdownLabel(cathayVerificationSecondsRemaining)}
              內完成驗證
            </p>
          {/if}
        </div>
      </div>
      {#if cathayVerificationExpired}
        <div class="p-4">
          <Button
            size="sm"
            disabled={$sync.isPending}
            onclick={restartCathayVerification}
            ><RefreshCw
              class={$sync.isPending ? "size-4 animate-spin" : "size-4"}
            />{$sync.isPending ? "重新連線中…" : "重新開始驗證"}</Button
          >
        </div>
      {:else if cathayVerificationStep === "choose"}
        <div class="flex flex-wrap gap-2 p-4">
          <Button
            size="sm"
            disabled={$requestCathayOtp.isPending || $verifyCathayOtp.isPending}
            onclick={() => {
              error = "";
              $requestCathayOtp.mutate("email");
            }}
            ><Mail class="size-4" />{$requestCathayOtp.isPending &&
            cathayOtpChannel === "email"
              ? "寄送中…"
              : "使用 Email"}</Button
          >
          <Button
            size="sm"
            variant="outline"
            disabled={$requestCathayOtp.isPending || $verifyCathayOtp.isPending}
            onclick={() => {
              error = "";
              $requestCathayOtp.mutate("sms");
            }}
            ><Smartphone class="size-4" />{$requestCathayOtp.isPending &&
            cathayOtpChannel === "sms"
              ? "寄送中…"
              : "使用簡訊"}</Button
          >
        </div>
      {:else}
        <div class="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label class="grid gap-1.5 text-sm font-medium">
            驗證碼後 6 位數字
            <Input
              class="bg-white/80 tracking-[0.2em]"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="例如 310307（不含英文前綴）"
              bind:value={otp}
            />
          </label>
          <Button
            class="self-end"
            size="sm"
            disabled={$verifyCathayOtp.isPending || !otp.trim()}
            onclick={() => {
              error = "";
              $verifyCathayOtp.mutate();
            }}
            ><ShieldCheck class="size-4" />{$verifyCathayOtp.isPending
              ? "驗證與同步中…"
              : "驗證並完成首次同步"}</Button
          >
        </div>
        <div
          class="flex flex-wrap items-center justify-between gap-2 border-t border-steel/15 px-4 py-2.5"
        >
          <button
            type="button"
            class="text-sm font-semibold text-ink/55 underline-offset-4 hover:text-ink hover:underline"
            onclick={() => {
              otp = "";
              cathayOtpChannel = null;
              cathayVerificationStep = "choose";
              $requestCathayOtp.reset();
            }}>返回選擇驗證方式</button
          >
          <Button
            size="sm"
            variant="outline"
            disabled={$requestCathayOtp.isPending || !cathayOtpChannel}
            onclick={() => {
              error = "";
              $requestCathayOtp.mutate(cathayOtpChannel!);
            }}
            ><RefreshCw class="size-4" />{$requestCathayOtp.isPending
              ? "重新寄送中…"
              : cathayOtpChannel === "sms"
                ? "重新寄送簡訊"
                : "重新寄送 Email"}</Button
          >
        </div>
      {/if}
    </div>
  {/if}
  {#if (connectorId === "tdcc" || connectorId === "cathaybk") && error}<p
      class="mt-3 rounded-lg border border-coral/20 bg-coral/[0.06] px-3 py-2 text-sm font-medium text-coral"
    >
      {error}
    </p>{/if}
  <p class="mt-3 text-sm text-ink/50">
    {connectorId === "sinopac"
      ? "永豐 session 失效時會由 Gemma 4 自動辨識並登入，連續三次失敗後才需人工驗證。"
      : connectorId === "obank"
        ? "王道手動與排程同步都會在必要時接管其他登入中的裝置；同步會直接使用 App API，並由 Gemma 4 自動辨識四位英數驗證碼。"
        : connectorId === "firstbank"
          ? "第一銀行網銀 session 失效時會自動辨識圖形驗證碼並登入；也可改用人工輸入。"
          : connectorId === "tdcc"
            ? "排程同步不會在背景寄送驗證碼；登入失效時會標記為需要重新驗證。"
            : connectorId === "cathaybk"
              ? "首次驗證會加入信任裝置；信任失效時需在手動同步中重新取得驗證碼。"
              : "先儲存設定，再同步。"}
  </p>
</Card>
