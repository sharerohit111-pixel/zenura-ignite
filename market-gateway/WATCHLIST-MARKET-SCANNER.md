# Watchlist & Market Scanner
This workstream adds named, user-owned watchlist collections alongside the legacy four-list API to preserve compatibility. Every collection query is scoped by the authenticated Supabase user and reinforced by forced RLS. The scanner supports deterministic, explicitly labelled Demo fixtures and provider-quote-only Live results; it never labels fixtures as live or manufactures missing prices.

## API
- GET/POST /watchlist-scanner/collections
- PATCH/DELETE /watchlist-scanner/collections/:id
- GET /watchlist-scanner/scan?mode=demo|live&exchange=ALL|NSE|BSE&minChangePct=&maxChangePct=&minVolume=&sort=changePercent|volume|lastPrice|symbol&direction=asc|desc

The live scanner requires the existing Upstox user connection and market-data rights gate. Demo is always deterministic and independent of broker authorization. Legacy `paper_watchlists` rows and routes are unchanged.


## Per-list scanner preferences
Each collection can save its exchange, minimum percentage move, minimum volume, and sort preference. The mobile UI restores these settings when switching lists and sends them through the authenticated owner-scoped PATCH API.

## CRUD consistency
Default selection and deletion use owner-scoped, transaction-serialized RPCs. The first default is created only for an empty account; deleting the default restores the oldest remaining list. Duplicate names are rejected case-insensitively. Instrument keys are de-duplicated and limited to 100 per list.

## Alert rules
A separate `paper_watchlist_alert_rules` table stores owner-scoped alert definitions for price, percentage-change and volume thresholds. Rules reference both the collection ID and owner ID, cascade when a collection is deleted, enforce a bounded cooldown, and use forced RLS. Notification delivery / scheduled evaluation is intentionally not enabled in this draft; it requires explicit provider display rights, notification consent, and a separately reviewed worker.
