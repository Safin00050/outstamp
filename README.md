<p align="center">
  <img src="./docs/outstamp-banner.svg" alt="Outstamp Primus zkTLS Outage and SLA Proof Ledger" width="100%" />
</p>

<p align="center">
  <a href="https://outstamp.vercel.app"><img src="https://img.shields.io/badge/Live_Demo-outstamp.vercel.app-F54B00?style=for-the-badge" alt="Live Demo" /></a>
  <a href="https://primuslabs.xyz"><img src="https://img.shields.io/badge/Powered_by-Primus_Labs_zkTLS-0E6B4F?style=for-the-badge" alt="Powered by Primus Labs" /></a>
  <img src="https://img.shields.io/badge/SDK-@primuslabs/zktls--core--sdk_v0.3.9-171B20?style=for-the-badge" alt="Primus SDK" />
</p>

## Why Outstamp Exists

When a cloud platform, AI API, or crypto exchange goes down, its public status page is frequently edited or cleared after recovery. Screenshots are easy to fake, leaving engineering teams without verifiable proof when filing enterprise SLA credit claims.

**Outstamp** solves this with **Primus Labs zkTLS** (`@primuslabs/zktls-core-sdk` v0.3.9). In three simple steps, anyone can pick a service, capture its official Statuspage v2 JSON endpoint over HTTPS inside a Primus `proxytls` attestation, seal the UTC timestamp and health state into a tamper-evident SHA-256 receipt, and compute exact 30-day SLA service credits.

<p align="center">
  <img src="./docs/outstamp-flow.svg" alt="Outstamp 4-Stage zkTLS Verification Pipeline" width="100%" />
</p>

## Key Features

- **8 Curated Live Providers + Custom Statuspage Support:** Monitor and stamp `GitHub`, `Cloudflare`, `OpenAI`, `Claude (Anthropic)`, `Vercel`, `Coinbase`, `Supabase`, and `Figma`, or check any public Statuspage v2 domain (such as `status.dropbox.com` or `status.atlassian.com`) with strict SSRF host sanitization.
- **Real Primus zkTLS ECDSA Verification (`11-Point Check`):** Every live attestation recovers the ECDSA signer against Primus `PADO_ADDRESS` (`0x5Ed3176045F68617B0958a61ac1868875C98C14d`), verifies URL, HTTP method, 4 JSONPath response resolvers (`$.page.name`, `$.page.updated_at`, `$.status.indicator`, `$.status.description`), freshness timestamp, recipient address, and `additionParams.stampHash` binding.
- **Durable Proof Persistence & Quota Guards:** Signed receipts persist in Private Vercel Blob storage with single-use anti-replay locks (`HTTP 409`), browser SHA-256 Proof-of-Work challenges for guest traffic, per-IP cooldowns, and daily caps so public visitors cannot exhaust developer quota.
- **Sub-Service & Active Incident Breakdown:** Inspect granular component health (`/api/v2/summary.json`) alongside live incident alerts without spending Primus attestation quota.
- **30-Day Enterprise SLA Refund Calculator:** Convert stamped downtime windows against `99.5%`, `99.9%`, `99.95%`, and `99.99%` monthly uptime guarantees into exact allowed downtime budgets, actual uptime percentages, and `10% / 25% / 100%` credit amounts.
- **Flexible Identity Binding:** Connect via EIP-6963 browser wallets (`Bitget Wallet`, `MetaMask`, `Rabby Wallet` with `personal_sign`), Google / X / Discord account binding, or quick Demo Name sessions.

## Project Structure

```text
outstamp/
  api/index.mjs          # Vercel serverless API entry point
  server.mjs             # Local HTTP server (port 4322) + static handler
  lib/
    app.mjs              # REST API routes, sessions, OAuth & stamping pipeline
    proof.mjs            # Primus Core SDK (v0.3.9) proxytls WASM attestor + ECDSA verification
    providers.mjs        # 8 curated providers, SSRF host sanitizer, sub-component inspector
    sla.mjs              # Outage/recovery verdict classifier & 30-day SLA credit calculator
    stamps.mjs           # v2 SHA-256 receipt sealer, replay blocker & independent verifier
    quota.mjs            # Single-use PoW guard, IP cooldowns & daily quota budgets
    store.mjs            # Upstash Redis -> Private Vercel Blob -> Local Disk persistence
  public/
    index.html           # 3-step Primus Bento-Pill interface
    styles.css           # Tactile multi-color daylight layout & responsive styling
    app.js               # Interactive watchboard, SVG timeline, SLA calculator & cursor FX
    outstamp-logo.png    # Rounded-square emerald-framed Outstamp seal logo
  scripts/
    test.mjs             # 8 automated unit and cryptographic security test suites
    verify.mjs           # Live endpoint health verification script
```

## Local Development

```bash
npm install --ignore-scripts
cp .env.example .env
# Add dedicated PRIMUS_APP_ID and PRIMUS_APP_SECRET in .env
npm start
```

Open `http://127.0.0.1:4322` in your browser. Run the automated test suite with:

```bash
node scripts/test.mjs
```

## Official Primus Labs Resources

- Website: https://primuslabs.xyz
- Developer Hub: https://dev.primuslabs.xyz
- Documentation: https://docs.primuslabs.xyz
- GitHub: https://github.com/primus-labs
- X: https://x.com/primus_labs
- Discord: https://discord.com/invite/pdrNxRrApX
