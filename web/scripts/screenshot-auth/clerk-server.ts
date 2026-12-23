// Screenshot-only stand-in for @clerk/nextjs/server. See clerk-nextjs.tsx.
import { NextResponse } from "next/server";

export const auth = Object.assign(async () => ({ userId: "screenshot" }), { protect: async () => ({ userId: "screenshot" }) });
export function clerkMiddleware() {
  return () => NextResponse.next();
}
// SCREENSHOT_AUTH_EMAIL = who is signed in, for a page that differs per person (Substack posts: only Thierry approves).
export const clerkClient = async () => ({
  users: { getUser: async () => ({ firstName: "Screenshot", emailAddresses: [{ emailAddress: process.env.SCREENSHOT_AUTH_EMAIL ?? "", verification: { status: "verified" } }] }) },
});
