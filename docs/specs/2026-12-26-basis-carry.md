# Basis carry v0.1.0

## Goal

Provide a Node 20+ TypeScript ESM library and CLI to scan ten venues, plan a hedged position, simulate by default, and explicitly submit bounded orders.

## Decisions

Use the published exchange SDKs for all requests, preserving attribution. Match spot and linear perpetual instruments on each venue using public metadata. Use decimal arithmetic, positive short quantities and USD-equivalent quotes. Treat unavailable instruments or missing safety data as unavailable. Require explicit caps and consent for trading. Persist intent before submitting orders, reconcile fills before fallback, and block duplicate submissions after uncertain results. Keep credentials confined to SDK creation and suppress sensitive diagnostics.

## Acceptance

Show quotes, funding and estimated net carry, position risk and rounded legs. Enforce limits before submission. Only cancel returned order IDs belonging to this run. Recover incomplete journal writes and report unresolved orders. Document assumptions, commands, attribution, Hyperliquid fees and operational limits.

## Test plan

Exercise real SDKs against local HTTP fixtures including attribution, order handling, gates, arithmetic and crash recovery. Run typecheck, build, Prettier, offline tests and packed installation checks. Check the live data suite refuses to run without its environment flag. No production API calls during development.
