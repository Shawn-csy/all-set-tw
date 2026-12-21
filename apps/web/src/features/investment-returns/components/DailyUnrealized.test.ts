import { fireEvent, render } from "@testing-library/svelte";
import { QueryClient, QueryClientProvider } from "@tanstack/svelte-query";
import { expect, it, vi } from "vitest";
import type { ApiClient } from "@/shared/api/client";
import DailyUnrealized from "./DailyUnrealized.svelte";
it("filters by period and category and leaves gaps in the line", async () => {
  const client = new QueryClient();
  const rows = ["2026-02-01", "2026-03-01", "2026-03-02", "2026-03-04"].map(
    (date, i) => ({
      date,
      category: "stock",
      costBasis: i === 2 ? null : 100,
      marketValue: 120,
      profitLoss: i === 2 ? null : 20,
    }),
  );
  const api = {
    get: vi
      .fn()
      .mockResolvedValue([
        ...rows,
        { ...rows[0], date: "2026-03-05", category: "fund" },
      ]),
  } as unknown as ApiClient;
  const view = render(
    DailyUnrealized,
    { props: { api, range: { from: "2026-03", to: "2026-03" } } },
    { wrapper: QueryClientProvider, wrapperProps: { client } },
  );
  try {
    await view.findByRole("img");
    expect(view.queryByText("2026-02-01")).toBeNull();
    expect(view.container.querySelectorAll("circle")).toHaveLength(2);
    expect(view.container.querySelectorAll("line")).toHaveLength(1);
    await fireEvent.change(view.getByLabelText("持倉類別"), {
      target: { value: "fund" },
    });
    expect(view.container.querySelectorAll("circle")).toHaveLength(1);
    expect(view.queryByText("2026-03-02")).toBeNull();
  } finally {
    client.clear();
  }
});
