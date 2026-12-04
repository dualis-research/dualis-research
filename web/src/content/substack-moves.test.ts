import { describe, expect, it } from "vitest";
import { urlKey } from "@/collectors/dimensions/content-posts/parse";
import { parseAccounts } from "@/collectors/dimensions/content-accounts";
import { movedHandle, movedHost, movedText, movedUrl } from "./substack-moves";

describe("Thierry's Substack moved to dualisresearch.substack.com", () => {
  it("rewrites hosts, handles, URLs and texts; leaves others alone", () => {
    expect(movedHost("analysisparalysis888.substack.com")).toBe("dualisresearch.substack.com");
    expect(movedHost("www.citriniresearch.com")).toBe("www.citriniresearch.com");
    expect(movedHandle("@analysisparalysis888")).toBe("dualisresearch");
    expect(movedHandle("quantum_macro")).toBe("quantum_macro");
    expect(movedUrl("https://analysisparalysis888.substack.com/p/quantum-qmco-the-tape-runs-out")).toBe("https://dualisresearch.substack.com/p/quantum-qmco-the-tape-runs-out");
    expect(movedText("Read me at analysisparalysis888.substack.com or https://substack.com/@analysisparalysis888")).toBe(
      "Read me at dualisresearch.substack.com or https://substack.com/@dualisresearch",
    );
  });

  it("an old post address keys to the same post as the new one, and a stale accounts file reads at the new address", () => {
    expect(urlKey("https://analysisparalysis888.substack.com/p/a/")).toBe(urlKey("https://dualisresearch.substack.com/p/a"));
    const [a] = parseAccounts({ accounts: [{ channel: "substack", owner: "thierry", name: "Analysis Paralysis", url: "https://analysisparalysis888.substack.com", handle: "analysisparalysis888" }] });
    expect(a).toMatchObject({ url: "https://dualisresearch.substack.com", handle: "dualisresearch" });
  });
});
