<script lang="ts">
  import { createQuery } from "@tanstack/svelte-query";
  import { dailyUnrealizedQuery } from "@/data/investments/queries";
  import type { ApiClient } from "@/shared/api/client";
  import type { MonthRange } from "@/shared/date-range";
  import { formatCurrency } from "@/shared/format/financial";
  let { api, range }: { api: ApiClient; range: MonthRange } = $props();
  const daily = createQuery(dailyUnrealizedQuery(() => api));
  let category = $state<"stock" | "fund">("stock");
  const days = $derived(
    ($daily.data ?? []).filter(
      (d) =>
        d.category === category &&
        d.date.slice(0, 7) >= range.from &&
        d.date.slice(0, 7) <= range.to,
    ),
  );
  const values = $derived(
    days.flatMap((d) => (d.profitLoss == null ? [] : [d.profitLoss])),
  );
  const low = $derived(Math.min(0, ...values)),
    high = $derived(Math.max(0, ...values));
  const y = (value: number) => 146 - (132 * (value - low)) / (high - low || 1);
  const x = (date: string) => {
    const start = Date.parse(days[0]!.date);
    const span = Date.parse(days[days.length - 1]!.date) - start;
    return span ? 20 + (560 * (Date.parse(date) - start)) / span : 300;
  };
  const label = (v: number | null) => (v == null ? "—" : formatCurrency(v));
</script>

<section
  class="grid min-w-0 gap-3 rounded-xl bg-ink/[0.025] p-3 sm:p-4"
  aria-label="集保每日未實現損益"
>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h3 class="text-sm font-semibold">集保每日未實現損益估算</h3>
    <select
      class="rounded-md border border-ink/10 bg-transparent p-2 text-sm"
      aria-label="持倉類別"
      bind:value={category}
    >
      <option value="stock">股票與 ETF</option><option value="fund">基金</option
      ></select
    >
  </div>
  <p class="text-caption text-subtle">
    僅列集保台幣持倉快照。當日市值減去當日數量乘以目前設定的單位成本。修改成本會改變歷史估算。缺少成本、數量或市值時不計算。
  </p>
  {#if $daily.isPending}<p>讀取持倉快照中…</p>
  {:else if $daily.isError}<button
      type="button"
      onclick={() => void $daily.refetch()}>讀取失敗，重新載入</button
    >
  {:else if !days.length}<p>這段期間沒有此類持倉快照。</p>
  {:else}
    {#if values.length}
      <svg
        viewBox="0 0 600 170"
        role="img"
        aria-label="每日未實現損益折線圖，金額詳見下表"
        class="w-full"
      >
        <line
          x1="20"
          x2="580"
          y1={y(0)}
          y2={y(0)}
          stroke="currentColor"
          stroke-opacity=".3"
          stroke-dasharray="4 4"
        />
        {#each days as d, i (d.date)}
          {@const prev = days[i - 1]}
          {#if d.profitLoss != null}
            {#if prev && prev.profitLoss != null}<line
                x1={x(prev.date)}
                y1={y(prev.profitLoss)}
                x2={x(d.date)}
                y2={y(d.profitLoss)}
                stroke="#6574cd"
                stroke-width="2"
              />{/if}
            <circle
              cx={x(d.date)}
              cy={y(d.profitLoss)}
              r="4"
              fill={d.profitLoss >= 0 ? "#248365" : "#ce5745"}
              ><title>{d.date} · {label(d.profitLoss)}</title></circle
            >
          {/if}
        {/each}
      </svg>
      <div class="flex justify-between text-caption text-subtle">
        <span>{days[0]?.date}</span><span>{days.at(-1)?.date}</span>
      </div>
    {:else}<p>資料不足，請先確認持倉成本與市值。</p>{/if}
    <div class="max-h-72 overflow-auto">
      <table class="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead
          ><tr
            >{#each ["日期", "市值", "估算成本", "未實現損益"] as heading}<th
                class="p-2">{heading}</th
              >{/each}</tr
          ></thead
        >
        <tbody
          >{#each [...days].reverse() as d (d.date)}<tr
              class="border-t border-ink/10"
              ><td class="p-2">{d.date}</td><td class="p-2"
                >{label(d.marketValue)}</td
              ><td class="p-2">{label(d.costBasis)}</td><td
                class="p-2 font-semibold">{label(d.profitLoss)}</td
              ></tr
            >{/each}</tbody
        >
      </table>
    </div>
  {/if}
</section>
