import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { withWriteDb } from "@/db/write";
import { modelLink } from "@/desk/model";
import { accessToken } from "@/onedrive/auth";
import { Drive } from "@/onedrive/graph";

/**
 * The « Model » link of the Analysis page: the company's one model at its latest version, found in Thierry's OneDrive when
 * clicked, since he saves new versions himself. Signed-in only; it only reads names there (no Claude call), and
 * Microsoft asks for its own sign-in to open the file.
 */
export async function GET(_: Request, { params }: { params: Promise<{ symbol: string }> }) {
  await auth.protect();
  const symbol = decodeURIComponent((await params).symbol);
  const url = await withWriteDb(async (db) => modelLink(db, new Drive(await accessToken(db, process.env, fetch), fetch), symbol)).catch((err) => {
    console.error("[model link]", symbol, err);
    return undefined;
  });
  if (url) return NextResponse.redirect(url);
  return new Response(url === null ? "No clear main model in this company's OneDrive folder." : "OneDrive did not answer. Try again in a minute.", { status: url === null ? 404 : 502 });
}
