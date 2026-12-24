import { expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), clerkClient: vi.fn() }));
import { isApprover } from "./person";

it("Thierry approves from either of his addresses; nobody else does, whatever account is connected", () => {
  expect(isApprover(["Thierry@dualisresearch.com"], null)).toBe(true);
  expect(isApprover(["Antoine@dualisresearch.com"], null)).toBe(true);
  expect(isApprover(["thierry@fund.example"], "Thierry@fund.example")).toBe(true);
  expect(isApprover(["thierry@fund.example"], null)).toBe(false);
  expect(isApprover(["writer@fund.example"], "thierry@fund.example")).toBe(false);
  expect(isApprover(["writer@fund.example"], "writer@fund.example")).toBe(false);
});
