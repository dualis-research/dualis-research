// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("./thesis-actions", () => ({ saveThesisAction: save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ThesisSection, type ShownThesis } from "./thesis-section";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  save.mockReset();
  refresh.mockReset();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});

const show = (thesis: ShownThesis) => act(async () => root.render(createElement(ThesisSection, { symbol: "MNRO", thesis })));
const button = (label: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = (label: string) => act(async () => button(label)!.click());
const type = (text: string) =>
  act(async () => {
    const area = box.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("Edit opens the text, Save sends it with the version it started from, then the section reads again", async () => {
  save.mockResolvedValue({ ok: true, thesis: { id: "v2", text: "Long: margins doubled.", day: "23 Dec 2026" } });
  await show({ id: "v1", text: "Long: margins recover.", day: "22 Dec 2026" });
  expect(box.querySelector("textarea")).toBeNull();
  await click("Edit");
  expect(box.querySelector("textarea")!.value).toBe("Long: margins recover.");
  await type("Long: margins doubled.");
  await click("Save");
  expect(save).toHaveBeenCalledWith("MNRO", "Long: margins doubled.", "v1");
  expect(refresh).toHaveBeenCalled();
  expect(box.querySelector("textarea")).toBeNull();
  // The saved text shows at once, before the page renders again; the next edit starts from it.
  expect(box.textContent).toContain("Long: margins doubled.");
  await click("Edit");
  await click("Save");
  expect(save).toHaveBeenLastCalledWith("MNRO", "Long: margins doubled.", "v2");
  // A newer version from the server wins over it.
  await show({ id: "v3", text: "Short now.", day: "24 Dec 2026" });
  expect(box.textContent).toContain("Short now.");
});

it("a refused save keeps the typed text and says why; Cancel drops it", async () => {
  save.mockResolvedValue({ ok: false, error: "Changed somewhere else." });
  await show(null);
  expect(box.textContent).toContain("No thesis yet");
  await click("Edit");
  await type("Short.");
  await click("Save");
  expect(save).toHaveBeenCalledWith("MNRO", "Short.", null);
  expect(box.querySelector("textarea")!.value).toBe("Short.");
  expect(box.querySelector('[role="alert"]')!.textContent).toBe("Changed somewhere else.");
  await click("Cancel");
  expect(box.textContent).toContain("No thesis yet");
});
