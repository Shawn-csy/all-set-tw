<script lang="ts">
  import type { ApiClient } from "@/shared/api/client";

  let { api, href }: { api: Pick<ApiClient, "get">; href: string } = $props();
  let request = $state<Promise<string>>();
  let feedback = $state("");
  let output = $state<HTMLTextAreaElement>();

  function preview() {
    feedback = "";
    request = api
      .get<unknown>(href)
      .then((data) => JSON.stringify(data, null, 2));
  }

  async function copy(json: string) {
    const current = request;
    feedback = "";
    try {
      await navigator.clipboard.writeText(json);
      if (current === request) feedback = "已複製";
    } catch {
      if (current !== request || !output) return;
      output.focus();
      output.select();
      feedback = "無法自動複製，請手動複製已選取的內容。";
    }
  }
</script>

<div class="mt-3 flex flex-wrap items-center gap-3">
  {#if request}
    <button
      type="button"
      class="min-h-10 rounded-lg border border-border px-3 text-sm font-semibold text-steel hover:bg-paper"
      onclick={() => (request = undefined)}>關閉預覽</button
    >
  {:else}
    <button
      type="button"
      onclick={preview}
      class="min-h-10 rounded-lg border border-border px-3 text-sm font-semibold text-steel hover:bg-paper"
      >預覽 JSON</button
    >
  {/if}
  <p class="text-xs text-subtle">內容含財務資料，分享前請確認接收對象。</p>
</div>
{#if request}
  {#await request}
    <p role="status" class="mt-3 text-sm">正在產生 JSON…</p>
  {:then json}
    <div class="mt-3 rounded-lg border border-border">
      <div
        class="flex flex-wrap items-center gap-2 border-b border-border bg-paper px-3 py-2"
      >
        <h3 class="mr-auto text-sm font-semibold">JSON 預覽</h3>
        <span role="status" class="text-xs text-subtle">{feedback}</span>
        <button
          type="button"
          class="min-h-10 rounded-lg bg-steel px-3 text-sm font-semibold text-white hover:bg-steel/90"
          onclick={() => copy(json)}>複製 JSON</button
        >
      </div>
      <textarea
        aria-label="財務 JSON"
        readonly
        bind:this={output}
        value={json}
        class="block h-[45vh] w-full bg-transparent p-3 font-mono text-xs leading-5 text-ink"
      ></textarea>
    </div>
  {:catch}
    <p role="alert" class="mt-3 text-sm text-coral">
      無法產生預覽，請稍後再試。
    </p>
    <button
      type="button"
      class="min-h-10 text-sm font-semibold text-steel"
      onclick={preview}>重新載入</button
    >
  {/await}
{/if}
