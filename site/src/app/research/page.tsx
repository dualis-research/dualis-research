import type { Metadata } from "next";
import { CoverStrip, CtaBand, Faq, Formats, Proof } from "@/components/blocks";
import { PageBand } from "@/components/page-band";
import { Portal } from "@/components/portal";
import { subscribeHref } from "@/lib/model";
import { getPublications, getSubstackUrl } from "@/lib/queries";

export const metadata: Metadata = { title: "Research" };

/**
 * Research: the latest research on black (the cover strip), the kinds of research, the published record, the portal,
 * then questions (Thierry 2026-11-30: no rows of the newest three, no disclaimer line under the portal: the footer
 * carries it and links the Disclaimer page).
 * Blocks taken from the competitors' best (Altas's list, Pernas's proof and FAQ), never Aurelion's sequence
 * (Kevin 2026-11-06).
 */
export default async function Research() {
  const [substackUrl, posts] = await Promise.all([getSubstackUrl(), getPublications()]);
  const subscribe = subscribeHref(substackUrl);
  return (
    <>
      <PageBand label="Research" line="Investment research for buy-side investors, with aligned incentives." />

      {posts.length > 0 && (
        <section className="cover-band">
          <div className="wrap cover-band-head">
            <h2>Latest research</h2>
            <p>Point at a cover. Click to read it on Substack.</p>
          </div>
          <div className="wrap">
            <CoverStrip posts={posts} />
          </div>
        </section>
      )}

      <section className="section">
        <div className="wrap">
          <h2 className="h-light">The research we publish</h2>
          <Formats />
        </div>
      </section>

      <Proof />

      <section className="section portal-section" id="portal">
        <div className="wrap">
          <h2 className="h-light">The research portal</h2>
          <p className="sub">Everything published, newest first. Point at a report to see it.</p>
          <Portal posts={posts} />
        </div>
      </section>

      <section className="section" id="faq">
        <div className="wrap narrow">
          <h2 className="h-light">Frequently asked questions</h2>
          <Faq />
        </div>
      </section>

      {subscribe && <CtaBand title="Get every report by email" body="New research lands in your inbox the day it is published. Start free." href={subscribe} cta="Subscribe free" />}
    </>
  );
}
