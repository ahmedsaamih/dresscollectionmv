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

export const SITE_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
