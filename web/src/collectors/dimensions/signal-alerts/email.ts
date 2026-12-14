import { CONSOLE_URL } from "@/console-url";
import { PRICED_WORD, signalWords, tagWord } from "@/content/signal-words";
import { companyRow, esc, FONT, footerBand, headerBand, INDIGO, INK, MUTED, noDash, page, plain } from "../daily-email/render";
import type { AlertInput } from "./data";

/**
 * The strong-signal email (Kevin 2026-12-13: WhatsApp is gone, the alert moves to email), in the morning email's look:
 * the signal and what it was, what the market believes, the reported figure that breaks it, the Update Note, each Price
 * Driver with its reversal, a link to the ticker's page. Never a fair value, a gap or a price target (Thierry 2026-11-16).
 * Pure: the alert's input in, subject + plain text + HTML out. Same phone rules: nothing wider than a 280 px screen.
 */
export const SIGNAL_FOOTER = "Not investment advice. A signal on your watchlist, for information only.";

const INDIGO_TINT = "#ECEAF6";
const label = (s: string) => `<div style="font-size:11px;font-weight:600;letter-spacing:0.06em;color:${MUTED};margin:18px 0 4px;">${esc(s)}</div>`;
const para = (s: string) => `<p style="font-size:15px;line-height:1.5;color:${INK};margin:0;overflow-wrap:anywhere;word-break:break-word;">${esc(plain(s))}</p>`;

export function renderSignalAlert(day: string, input: AlertInput, opts: { updateNote: string | null; logo: string | null; assets: string }): { subject: string; text: string; html: string } {
  const signal = signalWords(input.toSignal, input.toStrength);
  const was = signalWords(input.fromSignal, input.fromStrength);
  const company = input.name ?? input.symbol;
  const figure = input.breaks[0]?.headline ?? null;
  const note = opts.updateNote?.trim() || null;
  const why = `${CONSOLE_URL}/tickers/${encodeURIComponent(input.symbol)}`;
  const drivers = input.drivers.map((d) => ({
    title: d.title,
    belief: d.summary,
    tag: d.state ? tagWord(d.state.effect, d.state.strength, input.side) : null,
    headline: d.state?.headline ?? null,
    priced: d.state?.pricedIn ? (PRICED_WORD[d.state.pricedIn] ?? null) : null,
    turning: d.state?.effect === "reversal",
  }));

  const subject = `${signal}: ${company} (${input.symbol})`;
  const text = [
    `Dualis Research. ${signal}`,
    "",
    `${company} (${input.symbol}): ${signal}, was ${was}.`,
    ...(input.narrative ? ["", `The market believes: ${plain(input.narrative)}`] : []),
    ...(figure ? ["", `The reported figure: ${plain(figure)}`] : []),
    ...(note ? ["", plain(note)] : []),
    ...(drivers.length ? ["", "Price Drivers:", ...drivers.map((d) => `  • ${[d.title, d.tag, d.headline ? plain(d.headline) : null, d.priced].filter(Boolean).join(". ")}`)] : []),
    "",
    `See why: ${why}`,
    "",
    SIGNAL_FOOTER,
  ].join("\n");

  const body = `<tr><td style="padding:22px 16px 18px;font-family:${FONT};color:${INK};overflow-wrap:anywhere;word-break:break-word;">
<span style="display:inline-block;background:${INDIGO_TINT};color:${INDIGO};font-size:11px;font-weight:700;letter-spacing:0.08em;line-height:1;padding:6px 9px;border-radius:4px;">${esc(signal.toUpperCase())}</span>
<span style="display:inline-block;font-size:12px;color:${MUTED};margin-left:6px;">was ${esc(was)}</span>
${companyRow({ symbol: input.symbol, company, logo: opts.logo }, "16px 0 0")}
${input.narrative ? label("THE MARKET BELIEVES") + para(input.narrative) : ""}
${figure ? label("THE REPORTED FIGURE") + `<p style="font-size:15px;line-height:1.5;color:${INK};font-weight:600;margin:0;overflow-wrap:anywhere;word-break:break-word;">${esc(plain(figure))}</p>` : ""}
${note ? `<p style="font-size:14px;line-height:1.5;color:${MUTED};margin:14px 0 0;overflow-wrap:anywhere;word-break:break-word;">${esc(plain(note))}</p>` : ""}
${
  drivers.length
    ? label("PRICE DRIVERS") +
      drivers
        .map(
          (d) => `<div style="font-size:14px;line-height:1.5;margin:0 0 10px;overflow-wrap:anywhere;word-break:break-word;"><strong>${esc(d.title)}</strong>${
            d.tag ? ` <strong style="color:${d.turning ? INDIGO : MUTED};">${esc(d.tag)}</strong>` : ""
          }${d.belief ? `<br><span style="color:${MUTED};">${esc(plain(d.belief))}</span>` : ""}${d.headline ? `<br>${esc(plain(d.headline))}` : ""}${d.priced ? `<br><span style="color:${MUTED};font-size:12px;">${esc(d.priced)}</span>` : ""}</div>`,
        )
        .join("\n")
    : ""
}
<p style="margin:18px 0 0;"><a href="${esc(why)}" style="color:${INDIGO};font-size:14px;font-weight:600;text-decoration:none;">See why &#8599;</a></p>
</td></tr>`;

  return { subject: noDash(subject), text, html: page([headerBand(opts.assets, day), body, footerBand(opts.assets, SIGNAL_FOOTER)]) };
}
