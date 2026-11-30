import type { Metadata } from "next";
import { Cover } from "@/components/cover";
import { PageBand } from "@/components/page-band";
import { LINKEDIN_URL, X_HANDLE, X_URL } from "@/lib/model";
import { getPublications } from "@/lib/queries";

export const metadata: Metadata = { title: "Team" };

/** Nav label « Team », not « About » (Thierry 2026-11-12). Bio in his words, no career list (Thierry 2026-11-30). His name and photo live on this page only (Thierry 2026-11-09). Thierry's photo (LinkedIn portrait, extended to 4:5). */
function Portrait() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="portrait-img" src="/img/thierry.jpg" alt="Thierry Matin" width={1200} height={1489} />
  );
}

export default async function Team() {
  const posts = (await getPublications()).slice(0, 3);
  return (
    <div className="about-page">
      <PageBand label="Team" thread="team" />
      <section className="wrap">
        <article className="person">
          <div className="person-photo">
            <Portrait />
          </div>
          <div className="person-text">
            <h2>Thierry Matin</h2>
            <p className="role">Founder and Lead Analyst</p>
            <p>
              Thierry started Dualis Research because he wanted the opportunity to develop a unique investment process and the freedom to explore markets where most institutions&apos; IPS
              limited them. He holds experience across public equities, macroeconomic strategy/research, and private equity.
            </p>
            <p>Enjoys: Travelling, fitness, reading.</p>
            <p>
              Dislikes: Referring to himself in the 3<sup>rd</sup> person.
            </p>
            <p className="person-links">
              <a target="_blank" rel="noopener noreferrer" href={LINKEDIN_URL}>LinkedIn</a>
              <a target="_blank" rel="noopener noreferrer" href={X_URL}>X {X_HANDLE}</a>
            </p>
          </div>
        </article>
        <p className="team-note">Dualis Research is supported by a team of junior analysts and technologists.</p>
      </section>
      {posts.length > 0 && (
        <section className="wrap recent">
          <h2>Recently published</h2>
          <div className="recent-grid">
            {posts.map((p) => (
              <a target="_blank" rel="noopener noreferrer" key={p.id} href={p.url} className="recent-card">
                <Cover post={p} />
                <h3>{p.title}</h3>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
