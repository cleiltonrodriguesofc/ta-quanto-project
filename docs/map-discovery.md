# Supermarket discovery

The mobile Supermarkets tab provides an explicit municipality-scoped search using OpenStreetMap/Overpass. No user coordinates are sent. Users confirm one candidate at a time; existing or unclassified names are treated conservatively as potential duplicates. Imported records are not rewarded with XP.

The public Overpass endpoint is best-effort for a small pilot, with a six-hour bounded process cache and a global cooldown. Before a public rollout use a suitable hosted or self-hosted service and shared quotas. Missing municipal boundaries, incomplete data or provider downtime may prevent discovery; manual registration remains available.

Map data is attributed to © OpenStreetMap contributors and provided under ODbL 1.0 (https://www.openstreetmap.org/copyright). The original imported data is preserved separately from independent community records and is publicly downloadable as JSON at GET /api/v1/supermarkets/map/export?municipality_code=2102325 (continue using next_after as the after query parameter). The extract excludes accounts, prices and internal IDs. Reusers must comply with ODbL. Review licensing and service capacity before a larger launch.

Google Maps is only opened externally for the selected public business coordinates. No Google Places API is used and no Google map content is imported.

To repair old Buriticupu records, inspect and run backend/scripts/link_buriticupu.sql in Supabase SQL Editor after verifying the listed businesses. It intentionally skips ambiguous names, already assigned cities, and unrelated stores. Legacy price records without store IDs require separate administrator review.
