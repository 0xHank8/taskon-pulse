# Taskon Pulse

Taskon Pulse is a single-operator campaign delivery monitor for Taskon quests. It keeps Taskon participation and actual social growth separate, then uses both signals to estimate delivery risk.

Current version: **0.1.2**. See [CHANGELOG.md](CHANGELOG.md) for release details.

> 中文项目说明。This repository is not affiliated with or endorsed by TaskOn, X, Telegram, Discord, Cloudflare, Firebase, or OpenAI.

## Features

- Parse a Taskon quest and synchronize task changes on every refresh.
- Set an independent hard target for every social task when creating a monitor, then edit it while the campaign is active or paused.
- Keep newly synchronized social tasks collecting data while excluding them from forecasts and delivery risk until their target is configured.
- Track Taskon qualified participants as a traffic signal.
- Track X, Telegram, and Discord net growth against an auditable baseline.
- Support automatic, estimated, and manually corrected baselines with version history.
- Show hard targets, operating targets, gaps, remaining time, forecast ranges, and risk.
- Compare every active social task on the main chart and focus one task for its forecast range and target lines.
- Display complete Taskon campaign titles without removing generic prefixes or text after hyphens.
- Store hourly snapshots, alerts, interventions, and model versions in D1.
- Store social baseline/final evidence and offline archives in R2.
- Run a controllable screenshot queue with retries, leases, concurrency, and quota protection.
- Export Excel workbooks, evidence images, manifests, and SHA-256 checksums.
- Provide an optional Firebase-protected, single-user Cloudflare Gateway.

## Release notes

- **0.1.2:** fixed campaign title truncation for names containing multiple hyphens or numeric suffixes.
- **0.1.1:** added per-task target configuration and editing, unconfigured-task handling, and multi-series delivery charts.

Full details and compatibility notes are in [CHANGELOG.md](CHANGELOG.md).

## Data model

```text
social net growth = latest social value - campaign-start baseline
delivery conversion = social net growth / Taskon qualified participants
forecast growth = current net growth + future participation × expected retention
```

Taskon participation is a leading indicator. Delivery risk is always calculated from predicted social net growth. Negative growth is preserved.

## Repository privacy

This public distribution contains:

- no production tokens or encrypted secrets;
- no private Sites project ID;
- no administrator email;
- no production backend or Gateway URL;
- no customer campaign IDs, social handles, screenshots, or database exports;
- synthetic similarity samples only.

A new installation starts without monitored campaigns. Add quest links through the product UI.

## Stack

- React 19, Next.js-compatible App Router, vinext, Vite
- Cloudflare Workers, D1, R2, Browser Rendering
- Drizzle ORM
- Optional OpenAI screenshot extraction
- Optional Firebase Authentication Gateway

## Local development

Requirements:

- Node.js 22.13 or newer
- npm

```bash
npm install
cp .openai/hosting.example.json .openai/hosting.json
npm run dev
```

Useful checks:

```bash
npm run lint
npm run db:generate
npm test
```

Copy `.env.example` only when you need optional screenshot, AI extraction, or scheduler integrations. Never commit populated environment files.

## Main application configuration

Copy `.openai/hosting.example.json` to the ignored `.openai/hosting.json`. The app declares these logical D1 and R2 bindings:

- `DB`
- `EVIDENCE`

The example intentionally contains no `project_id`. Your hosting platform must create and bind its own resources. The generated `.openai/hosting.json` is ignored so a private project ID is not accidentally committed.

Optional runtime values:

| Name | Purpose |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Browser Rendering account |
| `BROWSER_RUN_TOKEN` | Browser Rendering token |
| `BROWSER_RUN_ENDPOINT` | Optional screenshot endpoint override |
| `BROWSER_RUN_JSON_ENDPOINT` | Optional structured extraction endpoint override |
| `OPENAI_API_KEY` | Optional screenshot value extraction |
| `AI_EXTRACT_MODEL` | Extraction model |
| `SCHEDULER_SECRET` | Authenticates the external scheduler |

Store production credentials as encrypted platform secrets, not regular source variables.

## Single-user Gateway

`cloudflare-gateway/` provides an optional independent login page and proxies the private monitoring backend without exposing its access token to the browser.

1. Create a Firebase project and enable Email/Password authentication.
2. Create one verified administrator user.
3. Copy `cloudflare-gateway/.dev.vars.example` to `.dev.vars` for local testing.
4. Store all production values with Cloudflare Worker secrets.
5. Deploy with:

```bash
npm run gateway:deploy
```

The Gateway validates both the configured email and Firebase UID. It uses an encrypted `HttpOnly`, `Secure`, `SameSite=Strict` session.

## Scheduler

`cloudflare-scheduler/` invokes the protected collection and maintenance routes every five minutes. Configure `SITE_URL` in its Worker settings and store these as secrets:

- `SCHEDULER_SECRET`
- `SITE_BYPASS_TOKEN`

```bash
npm run scheduler:deploy
```

The main hourly update runs at minute 5. Screenshot recovery runs every five minutes. The dashboard does not need to stay open.

## Screenshot and AI extraction

Automatic evidence is limited to X, Telegram, and Discord baseline/final screenshots. Taskon participation does not require screenshot proof.

OpenAI extraction is optional:

- confidence `>= 0.90`: automatically accepted;
- confidence `0.70–0.89`: requires review;
- confidence `< 0.70`: rejected.

Raw model output, model name, confidence, and review state are retained for auditability.

## Security

See [SECURITY.md](SECURITY.md). Before making a fork public, scan both the working tree and Git history. Replacing a secret in the latest commit does not remove it from earlier commits.

## License

No open-source license is included. Publication of the source code does not by itself grant permission to copy, modify, or redistribute it. Add an appropriate license before accepting external reuse or contributions.
