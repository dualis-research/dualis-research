import { NextResponse } from "next/server";

// The site is public (Kevin 2026-11-30) but never indexed until Thierry gives his final go on the site.
// Lifting that = delete this file + public/robots.txt + public/_headers.
const NOINDEX = "noindex, nofollow, noarchive";

export function middleware() {
  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", NOINDEX);
  return res;
}

export const config = { matcher: "/:path*" };
