import { fireEvent, render } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import JsonPreview from "./JsonPreview.svelte";

afterEach(() => vi.unstubAllGlobals());

const href = "/api/ai/financial-context?from=2026-01-01&to=2026-01-31";
const sample = { amount: 123 };
function setup() {
  const get = vi.fn().mockResolvedValue(sample);
  const view = render(JsonPreview, { props: { api: { get }, href } });
  return { get, ...view };
}
it("只在要求時預覽並複製相同的 JSON，關閉後移除內容", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const v = setup();
  expect(v.get).not.toHaveBeenCalled();
  await fireEvent.click(v.getByText("預覽 JSON"));
  expect(v.get).toHaveBeenCalledWith(href);
  const field = (await v.findByRole("textbox")) as HTMLTextAreaElement;
  expect(JSON.parse(field.value)).toEqual(sample);
  await fireEvent.click(v.getByText("複製 JSON"));
  expect(writeText).toHaveBeenCalledWith(field.value);
  await v.findByText("已複製");
  await fireEvent.click(v.getByText("關閉預覽"));
  expect(v.queryByRole("textbox")).toBeNull();
});
it("載入失敗可重試，剪貼簿拒絕時選取全文", async () => {
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) },
  });
  const v = setup();
  v.get.mockRejectedValueOnce(new Error());
  await fireEvent.click(v.getByText("預覽 JSON"));
  await fireEvent.click(await v.findByText("重新載入"));
  const field = (await v.findByRole("textbox")) as HTMLTextAreaElement;
  await fireEvent.click(v.getByText("複製 JSON"));
  await v.findByText(/請手動複製/);
  expect([field.selectionStart, field.selectionEnd]).toEqual([
    0,
    field.value.length,
  ]);
});
it("關閉後忽略延遲回應", async () => {
  const v = setup();
  let resolve!: (value: unknown) => void;
  const pending = new Promise<unknown>((done) => {
    resolve = done;
  });
  v.get.mockReturnValueOnce(pending);
  await fireEvent.click(v.getByText("預覽 JSON"));
  await fireEvent.click(v.getByText("關閉預覽"));
  resolve(sample);
  await pending;
  expect(v.queryByRole("textbox")).toBeNull();
});
