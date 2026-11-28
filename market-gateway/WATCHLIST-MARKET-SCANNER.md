# Watchlist & Market Scanner
This workstream adds named, user-owned watchlist collections alongside the legacy four-list API to preserve compatibility. Every collection query is scoped by the authenticated Supabase user and reinforced by forced RLS. The scanner supports deterministic, explicitly labelled Demo fixtures and provider-quote-only Live results; it never labels fixtures as live or manufactures missing prices.

## API
- GET/POST /watchlist/collections
- PATCH/DELETE /watchlist/collections/:id
- GET /market-scanner/scan?mode=demo|live&exchange=ALL|NSE|BSE&minChangePct=&maxChangePct=&minVolume=&sort=changePercent|volume|lastPrice|symbol&direction=asc|desc

The live scanner requires the existing Upstox user connection and market-data rights gate. Demo is always deterministic and independent of broker authorization. Legacy `paper_watchlists` rows and routes are unchanged.
