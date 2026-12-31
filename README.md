# TáQuanto? 🛒

**A community-powered supermarket price comparison and sharing app.**

TáQuanto? helps people make more informed grocery-shopping decisions by turning individual price observations into shared, reusable information. Instead of relying exclusively on static catalogs or retailer promotions, shoppers can look up a product, compare prices reported at different supermarkets, and contribute a new observation when a price changes.

**The central idea is collaborative price freshness:** prices change frequently, so other shoppers should be able to confirm or update a previously reported price. The long-term goal is a living, community-maintained price network—not just a product catalog.

> **Project status — MVP preparing for a controlled Android field pilot.** The active implementation lives on [`development`](https://github.com/cleiltonrodriguesofc/ta-quanto-project/tree/development). The backend is hosted on Render; field usability, real-world latency and APK installation still need validation. [Pilot stabilization PR #20](https://github.com/cleiltonrodriguesofc/ta-quanto-project/pull/20) is merged into development. Code integration does not establish that the Render deployment or device pilot has been validated.

## Why TáQuanto?

Grocery budgets are affected not only by the prices of individual products but also by how much time and effort consumers spend comparing stores. Price information is often fragmented, may become outdated quickly, and is not always available for the exact store where someone is shopping.

TáQuanto? explores a practical question: **can a collaborative network of shoppers reduce the effort required to compare supermarket prices and improve purchasing decisions?**

The project combines three complementary ideas:

1. **Useful information at the point of purchase.** Scan a barcode or search for a product to view price observations across supermarkets.
2. **Community contribution.** Add a missing price or confirm/update information submitted by someone else.
3. **A growing shared data set.** Repeated contributions may make product coverage and price freshness more useful over time.

The app does **not** assume that crowdsourced prices are always correct or current. Timestamps, confirmation flows and future trust/freshness rules are important parts of the proposed model.

## Main user journey

1. Select a supermarket or open the app's shopping flow.
2. Scan a product barcode or browse/search the product catalog.
3. Retrieve product details and any available community-reported supermarket prices.
4. Compare the available observations, including the store and the time of the report.
5. After lookup finishes, register a missing price for a known product, confirm or correct an existing price, or register both the product and its price when no source identifies it. The barcode is carried into the form automatically. An optional packaging photo can help suggest the name and brand using OCR.
6. Optionally add items to a shopping basket, adjust quantities and save lists for later use.

**Important distinction:** public product databases supply **product metadata** (such as names, brands and images). They do not automatically establish the price currently charged by a particular supermarket. Store-specific prices come from app records and user contributions.

## Features and implementation status

| Area | What is available on development | Status / limitations |
| --- | --- | --- |
| Barcode scanning | Camera-based scanning, product details and automatic barcode transfer to registration | Implemented |
| Product lookup | Device cache, shared PostgreSQL catalog and external metadata providers | Implemented; coverage and response times vary |
| Assisted registration | Optional packaging photo and server-side Portuguese OCR to suggest product name and brand | Implemented using Tesseract; suggestions need user review |
| Price registration | Authenticated user contributions, Brazilian currency input, optional photo and local-first saving | Implemented; pending writes synchronize when connectivity permits |
| Confirmation and correction | One report per account, barcode and supermarket per day (UTC−03:00); identical retries are idempotent, changed prices update the existing report | Implemented; prevents repeated contribution rewards for the same daily report |
| Price comparison | Latest available reports by supermarket; minimum and average on product details | Implemented; observations may be stale |
| Home indicators | Count of all stored price records and potential savings based on each product's latest price per supermarket | Implemented by the backend |
| Recent activity | Global recent products, with duplicate products suppressed | Implemented; field validation pending |
| Community browsing | Search, sorting, contribution filters and timestamps | Implemented; backend integration is evolving |
| Shopping mode | Supermarket selection, products, basket management, quantities and totals | Implemented |
| Saved shopping lists | Backend CRUD for saved baskets | Implemented; field validation pending |
| User accounts and profiles | FastAPI registration, login, refresh, logout, profile and contribution statistics; automatic sign-in after signup | Implemented; optional Google login and password recovery require external configuration; WhatsApp planned |
| Local/offline data | AsyncStorage repositories, pending price queue and remote/local fallback paths | Implemented; connectivity recovery needs real-device validation |
| Product images | External image URLs and compressed shared upload via FastAPI to Supabase Storage | Implemented; live bucket configuration and validation pending |
| Localization | Brazilian Portuguese interface and BRL price/number formatting; translation resources | Implemented; field review for remaining text is planned |
| Social feed | Prototype UI with mock posts | Not a live social network |

### Price and savings rules

- A product is identified by its barcode and its canonical metadata lives in the national product catalog. Each supermarket branch has its own UUID and municipality. New price reports require a registered branch; older clients may resolve a unique city-scoped name to that UUID. Price reports never overwrite existing product names or brands. Unresolved historical records are retained separately from public price comparisons.
- A user's repeated submission for the same barcode, supermarket and day does not create another identical price report. A correction updates the day's existing report.
- The home price count represents **all stored price records**, not just the signed-in user's contributions.
- Potential savings are the sum, across products within each municipality, of the difference between the highest and lowest **latest reported** store prices. Historical highs and lows are not used. This is a theoretical comparison, not a guaranteed shopping saving or a calculation of travel costs.

The staged SQL in `backend/scripts/price_relational_integrity.sql` documents how to validate the product foreign key and eventually require non-null references after legacy records have been reviewed. Snapshot columns are intentionally retained for backward compatibility.

### Catalog growth and hosting constraints

The FastAPI background catalog importer is deliberately bounded for free-tier infrastructure: the example configuration uses a six-hour interval, 25 items per page, a monthly limit of 3,000 rows and a database size threshold of 300 MB. These are application-side safeguards, not guarantees about hosting quotas. The scheduled task runs while the backend process is active.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Mobile | React Native 0.88, Expo SDK 58, TypeScript, Expo Router |
| UI and device APIs | Expo Camera, Expo Image Picker, Expo Image Manipulator, Expo Location, Lucide React Native |
| Local persistence | AsyncStorage |
| API | Python, FastAPI, Pydantic, Uvicorn |
| Data access | SQLAlchemy (async), asyncpg, Alembic |
| Database | PostgreSQL hosted on Supabase |
| Authentication | Application-managed JWT access and refresh tokens, native SecureStore, password validation and rate limits |
| Hosting / packaging | Render (FastAPI), Docker, Expo EAS (Android preview / production profiles) |
| Packaging OCR | Tesseract with Portuguese language data, Pillow |
| API communication | Axios and HTTPX |
| Tests and tooling | Jest, React Native Testing Library, pytest, ESLint, TypeScript, Docker |

**Supabase clarification:** PostgreSQL may be hosted on Supabase, but the new FastAPI authentication flow uses its **own JWT implementation**, rather than Supabase Auth. Legacy Supabase-based code is still present while the migration continues.

### Product-information integrations

The backend looks up its own catalog first, then queries configured external sources, including the Open Food Facts family (food, beauty, pet and other products), ProdBR, OSCBR and SI5. Optional Cosmos and Go-UPC credentials are supported by the configuration but are not required for the pilot. The mobile lookup also has keyless Open Beauty Facts and UPCitemdb fallbacks. Provider availability, rate limits, licensing and account requirements vary; do not rely on paid providers for the pilot. A provider failure is not proof that a product does not exist.

External catalog data enriches product identification; user-generated observations remain the basis of supermarket-specific price comparisons.

## Architecture

The active development branch is organized as a mobile client and a separate API:

```text
ta-quanto-project/
├── mobile/
│   ├── app/                    # Expo Router screens and navigation
│   ├── src/
│   │   ├── domain/             # Entities and repository contracts
│   │   ├── application/        # Use cases
│   │   └── infrastructure/     # API, storage and external integrations
│   ├── components/             # Shared UI components
│   ├── context/                # Authentication and shopping-session state
│   └── locales/                # pt-BR and en-US translations
├── backend/
│   ├── app/
│   │   ├── core/
│   │   │   ├── domain/         # Entities and abstractions
│   │   │   ├── application/    # Use-case organization
│   │   │   ├── infrastructure/ # Database and authentication
│   │   │   └── presentation/   # FastAPI routers
│   │   └── main.py             # API setup and health endpoints
│   ├── tests/                  # Unit and integration tests
│   └── requirements.txt
├── docker-compose.yml         # Backend service (external DB required)
└── start.sh                   # Linux local/LAN/tunnel development launcher
```

The architectural goal is to keep domain rules separate from presentation, persistence and external services. This transition is ongoing; some legacy modules have not yet been fully migrated.

### API overview

The FastAPI service currently exposes routes under `/api/v1`, including:

- `/auth` — registration, login, token refresh and logout
- `/products/{barcode}` — product lookup
- `/products/catalog` — shared catalog
- `/products/recognize` — authenticated packaging OCR
- `/prices` and `/prices/barcode/{barcode}` — price registration and lookup
- `/prices/stats` — database-wide price count and potential savings
- `/supermarkets` — supermarket listing and registration
- `/saved-baskets` — saved shopping-list operations
- `/users/me` — authenticated user profile

The service also exposes `/health`, interactive OpenAPI docs at `/docs` and ReDoc at `/redoc`.

## Getting started

These instructions apply to the **`development` branch**. A PostgreSQL database must already be available, either locally or from an external provider.

### Requirements

- Node.js 22 (the version used by CI)
- npm
- Python 3.12 (the version used by CI)
- PostgreSQL connection string
- Tesseract OCR with Portuguese language data for local packaging recognition (included in the backend Docker image)
- Expo Go or an Android/iOS development environment
- Optional: Docker and Docker Compose

### 1. Clone the project

```bash
git clone https://github.com/cleiltonrodriguesofc/ta-quanto-project.git
cd ta-quanto-project
git checkout development
```

### 2. Configure and start the backend

```bash
cd backend
python -m venv venv
source venv/bin/activate        # On Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` with a valid `DATABASE_URL` using the `postgresql+asyncpg://` format and a strong `JWT_SECRET_KEY`. Then start the API:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

API documentation: [http://localhost:8000/docs](http://localhost:8000/docs). Hosted endpoints: [API docs](https://taquanto-jv0e.onrender.com/docs) and [health](https://taquanto-jv0e.onrender.com/health).

### 3. Configure and start the mobile app

In a second terminal:

```bash
cd mobile
npm ci
```

Create `mobile/.env` and set the API base URL:

```dotenv
EXPO_PUBLIC_API_URL=http://YOUR_COMPUTER_LAN_IP:8000
```

For Expo Go on a physical phone, use the computer's reachable LAN IP—not `localhost`. All privileged provider credentials belong in the backend environment, not in `EXPO_PUBLIC_*` variables. To test against the hosted development API instead, set:

```dotenv
EXPO_PUBLIC_API_URL=https://taquanto-jv0e.onrender.com
```

The Render free instance may take longer to respond following inactivity. The app displays backend connection feedback; cold-start latency should be measured during the pilot.

```bash
npm run dev
```

Open the Expo development session on a simulator or with Expo Go.

### Alternative: Docker backend

From the repository root, create a **root-level** `.env` file containing `DATABASE_URL` and `JWT_SECRET_KEY`, then run:

```bash
docker compose up --build backend
```

The active Compose configuration starts the **backend only**. It does not start PostgreSQL or the Expo mobile app automatically.

On Linux, `./start.sh` offers additional local-network and tunnel launch modes. It expects local prerequisites, including a configured Python environment, to be installed first.

## Testing

Mobile checks:

```bash
cd mobile
npm run ci:local
```

Backend tests:

```bash
cd backend
pytest
```

The [GitHub Actions CI](https://github.com/cleiltonrodriguesofc/ta-quanto-project/actions) installs dependencies, runs mobile lint, TypeScript checking and Jest, runs backend pytest, and checks OCR/API imports in the deployment image.

Verified on December 19, 2026:

| Scope | Mobile tests | Backend tests | CI |
| --- | ---: | ---: | --- |
| Development code at `d5f0d53` | 120 passed | 67 passed | [Passed](https://github.com/cleiltonrodriguesofc/ta-quanto-project/actions/runs/50442972650) |
| Pilot stabilization PR #20 at `315a81f` | 122 passed | 70 passed | [Passed](https://github.com/cleiltonrodriguesofc/ta-quanto-project/actions/runs/50445401464) |
| Auth pilot PR #21 at `fa66b8a` (before rebase onto development) | 123 passed | 76 passed | [Passed](https://github.com/cleiltonrodriguesofc/ta-quanto-project/actions/runs/50499235848) |

Passing automated tests does not replace APK installation, live storage integration and real-supermarket testing. Some lint and backend warnings remain.

## Account setup for the pilot

Registration requires name, email and password, and signs the user in immediately. Keep `AUTH_REQUIRE_EMAIL_VERIFICATION=false`. The Gmail API is reserved for password recovery after configuration; Google user sign-in is optional and disabled until configured. See [account setup](docs/auth-pilot.md). Terms and privacy notice remain preliminary; review before broad distribution.

## Android pilot stabilization

[PR #20](https://github.com/cleiltonrodriguesofc/ta-quanto-project/pull/20), branch `fix/preparacao-piloto-apk`, was integrated into development with the following tested changes:

- Expo SecureStore for native authentication tokens, with legacy token migration and coalesced refresh requests.
- User photo upload through FastAPI to Supabase Storage; an independent durable photo queue keeps price synchronization responsive.
- JPEG compression preserving aspect ratio, up to 1,600 pixels on the longest side and 1 MB per stored image; metadata is stripped and identical encoded images use content-based object keys.
- Product image fallbacks, global recent products, paginated current-price listing (40 items per page) and grouped parallel free-provider lookup.
- Android EAS preview configuration targeting the Render API.

Configure the Render backend with:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_SECRET_KEY=YOUR_SERVER_ONLY_SECRET
SUPABASE_PRODUCT_PHOTO_BUCKET=product-photos
```

The backend provisions the configured dedicated `product-photos` bucket if it is absent (public read, JPEG, maximum 1 MB), using only its server-side secret. It never converts an existing private bucket to public. Keep the secret on the backend; never embed it in the APK. A photo is acknowledged only after an anonymous read check succeeds. Verify the real Supabase bucket before release.

Contributions are journaled locally before any network request, then uploaded immediately after save and retried after authentication, app foregrounding and every 30 seconds while active. A confirmed price is removed from persistent device storage; only a bounded read cache is kept in memory. Pending photos have a separate durable queue and their owned capture files are removed after confirmed publication. Catalogue metadata is bounded separately. Do not uninstall or clear app data while pending contributions remain.

The server stores private contribution events (owner, action, barcode, store, amount and server timestamp); client submission identifiers prevent duplicate writes on retry. The new table is created at startup and protected by RLS on PostgreSQL, and its rows are removed during account deletion. Public city-scoped price/photo responses do not disclose other contributors' identities. Older untracked device rows are reconciled only against a verified contribution from the same account/store/price, never assigned to a city or account by guesswork.

Once the API changes are deployed, the internal Android APK can be built from `mobile/` using the preview profile:

```bash
npm run build:apk
```

The command requires Node.js, curl, the EAS CLI on PATH, an authenticated Expo/EAS account, and existing Android signing credentials. It uses the cloud preview profile and downloads the completed APK to `mobile/dist/apk/taquanto_vMAJOR.MINOR.PATCH.apk` (for example, `taquanto_v1.0.1.apk`). The filename is derived from `expo.version` in `mobile/app.json`; bump that value for each release. EAS increments the Android build code remotely. The Expo-hosted artifact URL still uses its generated filename. For interactive credential setup or a build without the local download, use `eas build --platform android --profile preview`. Physical-device validation is still required for each release.

### Field-pilot performance targets (not measured results)

| Interaction | Target |
| --- | --- |
| Barcode recognition | Within 1 second |
| Local product lookup | Within 500 ms |
| Warm backend lookup | Within 2 seconds |
| Local price save | Within 500 ms |
| Photo upload | Non-blocking |

Validate these targets on an Android device in a real supermarket, with mobile connectivity, cold starts, offline registration and later synchronization. Monitor storage, database and bandwidth usage on the free-tier services.

## Research and product validation

TáQuanto? is also an applied research project. Its motivating hypotheses should be **tested**, not presented as proven:

- How important is price when consumers choose groceries?
- How do people currently compare supermarket prices, and what effort or difficulties does that involve?
- Would accessible, recently reported prices help with a real shopping decision?
- Would consumers contribute, confirm or correct prices for the benefit of others? Under what conditions or incentives?

An initial controlled supermarket field study and prototype evaluation are planned to investigate these questions. Research outcomes can inform data freshness, moderation, incentives, usability and the decision to expand the service.

## Roadmap

Priorities being investigated or developed include:

- **Price freshness and trust:** timestamps, confirmation/correction history, duplicate handling and mechanisms to flag stale or inconsistent reports.
- **Reliable synchronization:** validate local/remote consistency, the existing offline submission queue and recovery after connectivity loss.
- **Community network:** real contributions, social connections and user interaction around shared prices; the current social feed is mock-based.
- **Product coverage:** enrichment from multiple metadata sources and a practical approach for products without barcodes.
- **Shopping decisions:** better basket comparisons, savings estimates and potentially price alerts.
- **Quality and release readiness:** validate deployment and real-device APK testing, security and data privacy review, and user research.
- **Future login methods:** validate Google sign-in after configuration; phone/WhatsApp via the project's own backend remains planned.
- **Receipt import:** investigate NFC-e QR-code ingestion; not implemented.

These items are goals, not promises of current availability.

## Contributing

Contributions, bug reports and feature proposals are welcome. Please open an issue first for significant changes, work on a focused feature branch and submit a pull request with a description of the behavior and testing performed. The active integration branch is `development`.

## Important note about price information

Prices shown by TáQuanto? are observations supplied by users or previously recorded by the system. They may be incomplete, inaccurate or out of date, and may differ at checkout. The app aims to improve access to information—not to guarantee a price or a discount.

---

**TáQuanto? — Better grocery decisions through shared, continually updated price information.**

### Municipality selection

The app uses a two-step UF/municipality selector (all 27 Brazilian UFs), with optional accent-insensitive search and official IBGE codes. Supermarket registration defaults to the active municipality and can select another official municipality without changing the active shopping city. The existing municipality API persists official lists per UF in PostgreSQL, reuses them after a restart, and falls back to the last successful list when IBGE is unavailable. Mobile lists are cached per UF in AsyncStorage. New states are loaded on demand; selecting an uncached state requires an initial connection.
