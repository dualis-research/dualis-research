import { auth } from "@clerk/nextjs/server";
import { connectorUser } from "@/connector/user";
import type { Person } from "./posts";

/** Thierry's console sign-in: the only one that likes, dislikes and approves (Thierry 2026-12-23: « i liked or disliked them… then i approve »). */
const APPROVER_EMAIL = "thierry@dualisresearch.com";

/** Who is signed in, or null. */
export async function currentPerson(): Promise<Person | null> {
  const { userId } = await auth();
  const user = userId ? await connectorUser(userId) : null;
  if (!userId || !user) return null;
  return { userId, name: user.name, approver: user.emails.some((e) => e.toLowerCase() === APPROVER_EMAIL) };
}
