# Instagram → website (Dec 2026)

Jummi only manages Instagram. The owner's home server ("Jarvis", repo `ahmedsaamih/jarvis-media-server`, file `igshop.js`)
reads the shop's Instagram posts and keeps this site's products in step. Customers order in Instagram DMs, not
through a checkout.

## Switches — `lib/site.ts` (hidden, never deleted)
| Constant | Now | Effect |
|---|---|---|
| `SHOW_RATINGS` | `false` | Hides product-page stars, homepage testimonials, `/reviews` (404) and its sitemap entry |
| `ORDER_VIA_INSTAGRAM` | `true` | Shows "Order on Instagram" instead of Add to cart; hides the cart icon and the Order-status links |
| `INSTAGRAM_HANDLE` | `dresscollection_mv` | Used for the DM link `ig.me/m/…` and the app link `instagram://user?username=…` |

**Order on Instagram (product page):**
1. The first tap copies a ready message (item · price · colour · sizes · Instagram post link) and opens a panel:
   "✓ Order message copied", the message, the steps, then **Open Instagram** and **Copy again**.
2. **Open Instagram** is a real tapped link:
   - iPhone Safari/Chrome → `instagram://user?username=…`. This opens the app on the profile; the customer taps
     Message. If the app is missing, it falls back to ig.me after 2.5 s. A plain ig.me link, or a JS redirect, opened
     the instagram.com login page instead.
   - Android, desktop and Instagram's in-app browser → `https://ig.me/m/…` (straight to the chat).

## Sections
The shop has 4 collections: **tops, pants, shoes, bags**. Each has one category with the same name. These are database
rows, set on 10 Dec 2026; the old ready/occasion/casual/accessories collections were deleted.
- `/ready-made`, `/casual-wear` → `/tops` and `/accessories` → `/shoes` are permanent redirects.
- Homepage:
  - "Just in" = the newest products (Instagram media ids grow over time).
  - The strip = shoes + bags, hidden when empty.
  - Section tiles = the newest product photo of each section.
  - The hero button jumps to `#just-in`.
- Wording is in `Setting.storefrontCopy` (admin-editable).

## Sync endpoint — `app/api/sync/instagram/route.ts`
- Auth: `Authorization: Bearer $SYNC_SECRET` (Vercel env). The endpoint is off when the secret is unset or short.
- It's outside `/api/admin`, so `proxy.ts` doesn't apply; the secret is the only guard.
- It only touches products whose id starts with `ig-`. The product id is `ig-<instagram media id>`.

| Call | Does |
|---|---|
| `GET` | Lists `ig-*` products (id, igId, name, price, status, stock, category, collection, img) |
| `POST {action:'upsert', igId, name, collection, category, price, …, imageUrl?, status?, qtyPerVariant}` | Creates or updates one product per post. The photo is fetched only from Instagram CDNs and stored in R2 `product/`; a replaced photo is deleted. New colour×size combos get `qtyPerVariant` stock; existing stock and an omitted status are never reset |
| `POST {action:'status', igId, status}` | Sets `active`, `soldout` or `draft` (hidden). The storefront shows `active` only |
| `POST {action:'patch', igId, price?, name?, category?, collection?}` | The owner's quick edits from Telegram `/web` |
| `POST {action:'siteImage', slot:'workshop', igId, imageUrl}` | Homepage "studio" (brand story) photo from an Instagram group shot; the previous one is deleted |
| `POST {action:'cleanup', dryRun=true, minAgeHours=24}` | Deletes R2 `product/` + `site/` objects that no product, order line or setting uses. `receipt/` and `pdf/` are never touched. Jarvis runs it weekly |

## Vercel Hobby plan: max 12 functions
`lib/storage.ts` builds its local folder from `process.cwd()`, so Next's tracer pulled the whole project into every route
that imports storage, including `.next/cache` and `.git`. Each of those routes became its own function (14 → error).
`outputFileTracingExcludes` in `next.config.mjs` fixes this: **6 functions**.

To check locally before pushing a big change:
1. Create `.vercel/project.json` (gitignored) with `{projectId, orgId, settings:{framework:"nextjs", buildCommand:"next build --webpack"}}`.
2. Run `npx vercel@<cloud CLI version> build` (the cloud used 68.9.0).
3. Count the distinct real paths of the `*.func` folders in `.vercel/output/functions`.

## Planned, not built
Jarvis reads the shop's Instagram DMs:
- Jummi's "Will deliver today/tomorrow. Thank you for shopping with us." marks a confirmed order, which goes to the HA
  Shop tab.
- Jummi's "sold out" replies → Jarvis asks whether to mark the product sold out.

Details are in the Jarvis repo, `docs/HANDOFF.md`, "10 Dec — website from Instagram".
