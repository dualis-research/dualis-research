import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currentSubstackUrl } from "./substack";

const OLD = ["analysisparalysis", "888"].join("");

describe("Thierry's Substack moved to dualisresearch.substack.com", () => {
  it("rewrites a stored old address to the new one, slug kept", () => {
    expect(currentSubstackUrl(`https://${OLD}.substack.com/p/quantum-qmco-the-tape-runs-out`)).toBe("https://dualisresearch.substack.com/p/quantum-qmco-the-tape-runs-out");
    expect(currentSubstackUrl(`https://${OLD}.substack.com`)).toBe("https://dualisresearch.substack.com");
    expect(currentSubstackUrl(`https://substack.com/@${OLD}`)).toBe("https://substack.com/@dualisresearch");
    expect(currentSubstackUrl("https://www.citriniresearch.com/p/x")).toBe("https://www.citriniresearch.com/p/x");
    expect(currentSubstackUrl(null)).toBeNull();
  });

  it("no old Substack URL is written anywhere in site/src", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : [path];
      });
    const offenders = files(join(__dirname, "..")).filter((f) => readFileSync(f, "utf8").includes(OLD));
    expect(offenders).toEqual([]);
  });
});
