/**
 * Open Graph and Twitter card metadata, as one complete object.
 *
 * WHY THIS EXISTS. Next.js merges `metadata` shallowly: a page that exports
 * `openGraph` REPLACES the layout's `openGraph` outright rather than merging
 * into it. So this, in a page —
 *
 *     openGraph: { description }
 *
 * — silently discards the `type`, `url` and `siteName` that app/layout.tsx
 * sets, and the matching `twitter: { description }` discards `card`, which
 * then falls back to the small `summary` card even though a 1200x630 image is
 * still being advertised. Nothing warns; the page just loses its tags.
 *
 * That is not hypothetical. The homepage shipped with no `og:type`, no
 * `og:url`, no `og:site_name` and `twitter:card: summary`, while all 135 blog
 * posts had the full set — because the blog route happens to spell every field
 * out and the marketing routes do not. The most important page on the site had
 * the weakest card.
 *
 * These tags are what a link unfurl and an AI assistant's page summary read
 * first: `og:site_name` is the brand line, `og:url` is the identity a scraper
 * dedupes on, and `summary_large_image` is the difference between a banner and
 * a thumbnail. They are cheap and they are all-or-nothing, so they are built
 * here, once, instead of being spelled out per route and forgotten on the next
 * one.
 *
 * ZERO IMPORTS, like lib/seo-meta.ts next door: the return type is declared
 * structurally rather than as Next's `Metadata`, which keeps this unit-testable
 * under `node --test` with no build step, and still type-checks at every call
 * site because Next's own types are structural too. `url` is passed in as an
 * absolute URL rather than built from a constant in here, so the site origin
 * keeps exactly one definition (SITE, in lib/schema.tsx).
 */

/** An image entry, in either of the two shapes Next accepts. */
export type SocialImage = string | { url: string; alt?: string };

export type SocialMetaInput = {
  /** Title for the card. Pass the page's real title, not the brand template. */
  title: string;
  description: string;
  /** Absolute canonical URL for this page, e.g. `${SITE}/program`. */
  url: string;
  /** "article" for blog posts, "website" for everything else. */
  type?: "website" | "article";
  /**
   * Omit to inherit the route's own opengraph-image.tsx, which Next picks up
   * automatically. Pass images only to override that.
   */
  images?: SocialImage[];
  /** Shorter title for the Twitter card, where there is less room. */
  twitterTitle?: string;
  /** Shorter description for the Twitter card. */
  twitterDescription?: string;
};

export type SocialMeta = {
  openGraph: {
    title: string;
    description: string;
    url: string;
    siteName: "batch0";
    type: "website" | "article";
    images?: SocialImage[];
  };
  twitter: {
    card: "summary_large_image";
    title: string;
    description: string;
    images?: SocialImage[];
  };
};

/**
 * The complete pair, ready to spread into a page's `metadata` or the object
 * its `generateMetadata` returns:
 *
 *     return { title, description, alternates: { canonical: "/" },
 *              ...socialMeta({ title, description, url: SITE }) };
 *
 * The card always claims `summary_large_image`, because every route on this
 * site resolves to a 1200x630 opengraph image — either its own
 * `opengraph-image.tsx` or the root one. A route that genuinely has no wide
 * image should not be calling this.
 */
export function socialMeta(input: SocialMetaInput): SocialMeta {
  const images = input.images?.length ? input.images : undefined;
  return {
    openGraph: {
      title: input.title,
      description: input.description,
      url: input.url,
      siteName: "batch0",
      type: input.type ?? "website",
      ...(images ? { images } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: input.twitterTitle ?? input.title,
      description: input.twitterDescription ?? input.description,
      ...(images ? { images } : {}),
    },
  };
}
