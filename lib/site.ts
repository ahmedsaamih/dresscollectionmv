/**
 * Canonical absolute site URL — same env var/fallback convention already
 * used by lib/notify/templates.ts and lib/reviews.ts for building absolute
 * links. Shared here for the SEO surface (sitemap, robots, metadataBase).
 */
/**
 * Star ratings / customer reviews on the storefront (owner, Dec 2026: hidden, not removed — flip to true to bring
 * them back). Hides the product-page star row, the homepage testimonials and the /reviews page. The review
 * collection itself (/review links after an order, admin Reviews tab) keeps working.
 */
export const SHOW_RATINGS = false;

/**
 * Ordering through Instagram DMs (owner, Dec 2026): products get an "Order on Instagram" button that copies a
 * ready-made message (item, price, colour, size, post link) and opens the shop's Instagram chat; payment and slips are
 * handled there by hand. The cart, checkout and order-status links are hidden (not removed) — set to false to bring
 * the website checkout back.
 */
export const ORDER_VIA_INSTAGRAM = true;
export const INSTAGRAM_HANDLE = 'dresscollection_mv';
export const INSTAGRAM_DM_URL = `https://ig.me/m/${INSTAGRAM_HANDLE}`;
// iPhone Safari doesn't hand ig.me links to the Instagram app (owner tested, 10 Dec) — the app's own scheme does,
// but it can only open the profile (the customer then taps Message).
export const INSTAGRAM_APP_PROFILE_URL = `instagram://user?username=${INSTAGRAM_HANDLE}`;

export const SITE_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
