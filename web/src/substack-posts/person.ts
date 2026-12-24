import { auth } from "@clerk/nextjs/server";
import { isOwner } from "@/connector/document-tools";
import { connectorUser } from "@/connector/user";
import { getDb } from "@/db/client";
import { getConnection } from "@/onedrive/auth";
import type { Person } from "./posts";

/** Thierry's console sign-in: the only one that approves (Thierry 2026-12-23: « i liked or disliked them… then i approve »; like and dislike open to all since Antoine 2026-12-24). */
const APPROVER_EMAIL = "thierry@dualisresearch.com";
/** Antoine runs the Substack posts with him: he schedules too (Antoine 2026-12-24, « i dont see the approve button nor schedule button »). */
const OTHER_APPROVERS = ["antoine@dualisresearch.com"];

/** He also signs in with his fund's address, the Microsoft account connected in Settings. */
export function isApprover(emails: string[], account: string | null): boolean {
  const mine = [APPROVER_EMAIL, ...OTHER_APPROVERS, ...(account && isOwner([APPROVER_EMAIL], account) ? [account.toLowerCase()] : [])];
  return emails.some((e) => mine.includes(e.toLowerCase()));
}

/** Who is signed in, or null. */
export async function currentPerson(): Promise<Person | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const [user, onedrive] = await Promise.all([connectorUser(userId), getConnection(getDb())]);
  if (!user) return null;
  return { userId, name: user.name, approver: isApprover(user.emails, onedrive?.account ?? null) };
}
