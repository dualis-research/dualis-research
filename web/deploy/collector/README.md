# The collector on the Dualis server

The analysis (`pnpm collect`) runs on Thierry's own server (the Hetzner machine that already holds the database and
the console), on HIS Claude subscription, started by the server's own clock. Nothing goes through Kevin's laptop,
GitHub Actions' schedule or Kevin's Claude account.

| Piece | Where | What it does |
|---|---|---|
| `dualis-collector` image | `Dockerfile` here, built on the server in `/srv/collector/build` | Node 24, pnpm, Chrome, ffmpeg; Python + LibreOffice for desk builds |
| `dualis-collect <dimensions> [schedule\|manual] [lock]` | `/usr/local/bin` | pulls `main`, installs, runs the dimensions; one run per lock at a time |
| `collector.env` | `/srv/console/current/collector.env`, written by every console deploy (`deploy.yml`) | the data keys, mail, X secrets; the database on `127.0.0.1` |
| `claude.env` | `/srv/collector/claude.env`, made by `dualis-claude-login`, server only | the Claude subscription login; wins over the token in `collector.env` |
| `dualis-collect-retry` (+ `dualis-limit-reset`) | `/usr/local/bin` | every 5 min: a run the Claude limit stopped starts again 2 min after the reset Claude announced (3 retries at most) |
| timers | `/etc/systemd/system/dualis-*.timer` | 02:00 UTC the morning email first (`news,filings,translate,daily-email`, lock `email`), then `all`; 00/06/12/18:40 UTC critical news; hourly 03:10-16:10 UTC X posting; every 5 min the retries |

## Compute freeze (since 2026-12-19)

Thierry froze every run but the watchlist news email (`web/src/collectors/freeze.ts`): the timers still fire, but X
posting and any other run exit at once (« compute frozen » in the log); the 02:00 UTC email run and the 6-hourly
urgent check run as before. Since his word of 2026-12-21 the website's content sync runs too: of the 02:00 UTC `all`
run, `content-posts`, `cover-photos` and `research-summary` go through (his new Substack posts reach the site), the
rest is skipped; the log names both lists. Lifted or widened only on his word, in a PR.

## Desk builds: « Build model & IC report » (Antoine 2026-12-21; Thierry approved usage of this feature only, relayed by Antoine 2026-12-21: builds run during the freeze)

The Analysis page's button queues a row in `app.build_requests`; `dualis-desk` (every 10 min, `dualis-desk.timer`) runs
`pnpm desk` (`web/src/desk/`), which then watches the queue until the next poll (`wait.ts`) so a build starts within seconds of the ask: the oldest queued request, the Excel model then the initiating coverage report, both saved
into the company's OneDrive folder (« Model », « Report »). One build at a time, 1-3 hours each, on the same Claude
subscription as the collector (`/srv/collector/claude.env`). **It builds nothing until `BUILDS_ENABLED` is true in
`web/src/collectors/freeze.ts` AND the compute freeze is lifted (or Thierry allows builds: `BUILDS_ALLOWED_WHILE_FROZEN`),
each a PR on his word.**

**Model updates after results (Thierry 2026-12-22)** go through the same queue and timer (`kind = update`, `src/desk/update.ts`),
queued by `earnings-saves` in the 02:00 UTC email run and the 6-hourly news check. Off until `EARNINGS_SAVES_ON` and
`MODEL_UPDATES_ON` in `freeze.ts` (`EARNINGS_TRIAL` there = one ticker's last results saved and its model updated, once). Nothing to install: same image, same script. Outputs in `/srv/desk/work/<date>-<ticker>-update-<id>/`.
The « Latest update » document of the same results (`kind = results`, `src/desk/results.ts`, Thierry 2026-12-23) follows the same switch
(its one try: `DOCUMENT_TRIAL`); outputs in `/srv/desk/work/<date>-<ticker>-results-<id>/`.

Before the first build, on the server (root):
1. `/srv/desk/docs` = Thierry's private documents, NEVER in git (copy them by `scp` from his OneDrive or Antoine's Mac):
   `Model Builder.docx`, `IC.docx`, `Dualis Reserach Process - Longs.docx` (names exact) and his model template
   `Dualis Model Template ... .xlsx` (any file starting with that). Optional: `example/` = a worked model that passed
   review (`xbrl_extract.py`, `build_model.py`, `verify_model.py`), which the builder copies the approach of.
2. `mkdir -p /srv/desk/work /srv/desk/home && chown -R deploy:deploy /srv/desk` (same owner as `/srv/collector/home`).
3. Rebuild the image (Python + LibreOffice + fonts were added): copy `Dockerfile` to `/srv/collector/build`, then
   `docker build -t dualis-collector /srv/collector/build`.
4. `cp dualis-desk /usr/local/bin/ && cp dualis-desk.service dualis-desk.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now dualis-desk.timer`
   (safe to enable early: while builds are off each poll prints « builds are off » and exits).
5. OneDrive connected with a research root picked (Settings > OneDrive); not connected = the request fails with that note.

Outputs and logs (every Claude message, `builder.jsonl`, `checker.jsonl`, `check.md`) stay in `/srv/desk/work/<date>-<ticker>-<id>/`
for a look when a build « needs review ». Logs: `journalctl -u dualis-desk -n 200`.

## Sign in to a Claude subscription (once per account)

On the server: `dualis-claude-login`. It prints a link; the account's owner opens it, signs in to Claude, and pastes
the code shown back into the terminal. The token is saved on the server only.

## Switch the schedule to the server

1. `systemctl enable --now dualis-collect.timer dualis-news-alert.timer dualis-x-publish.timer dualis-collect-retry.timer`
2. `gh variable set COLLECT_ON_SERVER -b true -R dualis-research/dualis-research`: `x-publish.yml` then does nothing (two
   X posters would rotate one token). The timers are the only clock since 2026-12-14: the `dualis-cron` Worker that
   started the GitHub workflows is deleted; `collect.yml` and `news-alert.yml` still run when started by hand.

## By hand

`sudo -u deploy dualis-collect core` (or `COLLECT_ONLY=1161.HK sudo -u deploy --preserve-env=COLLECT_ONLY dualis-collect kpi-drivers,analysis`).
Logs: `journalctl -u dualis-collect -n 200`. Run health: the console's Data page, as before.

## « Is the run finished? What uses my Claude plan? » (asked 2026-12-19)

Any Claude with the server key answers it, no one else needed (`ssh root@46.225.102.182`, DB user / name from `docker exec dualis-pg printenv POSTGRES_USER POSTGRES_DB`):
1. Finished? `systemctl status dualis-collect --no-pager` (inactive + `status=0/SUCCESS` = done; the line « since » = when) and `systemctl list-timers | grep dualis` (next runs).
2. What ran, what failed and why: `ops.runs` (dimension, status, started_at, finished_at, trigger) joined to `ops.run_sources.errors` (one message per failed subject).
3. Coverage: `gold.tickers.analysed` vs tickers with a row in `gold.narratives`, `gold.signals`, `gold.stock_story`. No narrative with no strong / weak Price Driver is by design.
4. What uses the plan: `silver.judgments` per `split_part(question_key, ':', 1)` and day: the biggest keys are the cost. A backlog left = rows still to judge (e.g. `gold.driver_events` vs `gold.event_readings` for the event summaries).
Then lay out the figures and the options (keep, slow down, limit) and let the owner choose.

A change to a file of this folder is copied to the server by hand (`scp`, then `docker build -t dualis-collector /srv/collector/build`
for the Dockerfile, `systemctl daemon-reload` for a unit): the deploy key can only ship the console.
