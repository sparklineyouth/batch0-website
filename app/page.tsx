import type { Metadata } from "next";
import { connection } from "next/server";
import Navbar from "@/components/navbar";
import Hero from "@/components/hero";
import HowItWorks from "@/components/how-it-works";
import Deliverables from "@/components/deliverables";
import Curriculum from "@/components/curriculum";
import Founder from "@/components/founder";
import Pricing from "@/components/pricing";
import FAQ from "@/components/faq";
import CTA from "@/components/cta";
import Footer from "@/components/footer";
import StickyMobileCta from "@/components/sticky-mobile-cta";
import { ChallengeMarquee } from "@/components/challenge-marquee";
import { ChallengeWinners } from "@/components/challenge-winners";
import { FeaturedGuides } from "@/components/featured-guides";
import {
  getPublicSiteConfig,
  metaDescription,
  FALLBACK_COHORT,
} from "@/lib/site-config";
import {
  activePromo,
  promoTitle,
  promoMetaDescription,
  listPriceCents,
  promoPriceCents,
  saleOfferFields,
  PROMO_SCOPE,
} from "@/lib/promo";
import { SITE, ORG_ID, JsonLd, HOME_TITLE } from "@/lib/schema";
import { socialMeta } from "@/lib/social-meta";
import { getFeaturedPosts, getAllPostsMeta } from "@/lib/blog";
import {
  getActiveChallenge,
  getPublicWinners,
  prizeHeadline,
  KIND_LABELS,
} from "@/lib/challenges";
import { RegionalPrice } from "@/components/regional-price";

// The homepage snippet is the single highest-leverage string on the site: it
// is what a student sees on Google before they ever reach us, and for most of
// them it is the only thing they will read. So it is generated per request
// from the live cohort record rather than hardcoded at build time.
//
// This costs nothing, and it must be the *public* read: `getSiteConfig` goes
// through the no-store admin client, which throws DynamicServerError during
// prerendering — postgrest swallows it, the snippet silently falls back to
// FALLBACK_COHORT, and the whole page drops off the static path. The cached
// read is shared with the page component below, so metadata and body come
// from one query and can never disagree.
//
// Title inherits from the root layout. The canonical is set here, not in the
// layout, so child routes don't all inherit "/".
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const config = await getPublicSiteConfig({
    // Deliberately region-agnostic: crawlers hit us from arbitrary IPs, and a
    // snippet quoting a regional discount to everyone would misprice the
    // program for most searchers. The page body still localises.
    countryCode: null,
  });
  // Resolve the promotion at request time, alongside the current admission
  // window, so expired prices and cohort dates do not linger in metadata.
  const promo = activePromo(new Date(), config.settings.promo);
  const description = promo
    ? promoMetaDescription(
        promo,
        config.derived.priceLabel,
        config.derived.listPriceLabel,
      )
    : metaDescription(config);
  // The card title tracks the promotion: while a sale runs, the unfurl and
  // the title tag say the same thing, and outside one they both fall back to
  // HOME_TITLE rather than to whatever Next would infer.
  const title = promo ? promoTitle(promo) : HOME_TITLE;
  return {
    ...(promo ? { title } : {}),
    description,
    alternates: { canonical: "/" },
    ...socialMeta({ title, description, url: SITE }),
  };
}

// Admissions change at an exact Eastern deadline. Render on the request,
// while getPublicSiteConfig caches the underlying cohort/settings facts.
// Regional labels still use the same client-side localization as before.

export default async function Home() {
  await connection();
  const [config, regionalConfig, activeChallenge, winners, featured, allPosts] =
    await Promise.all([
      getPublicSiteConfig({ countryCode: null }),
      // The same cached data derived as an Indian visitor sees it — this is
      // where <RegionalPrice>'s swap target comes from, so the label always
      // matches what derive() would have produced server-side.
      getPublicSiteConfig({ countryCode: "IN" }),
      getActiveChallenge(),
      getPublicWinners(),
      // Per-request page: a failed DB-posts read shows the committed posts
      // for this one request instead of failing the homepage (lib/blog.ts).
      getFeaturedPosts(6, "files-only"),
      getAllPostsMeta("files-only"),
    ]);

  // ---------- The sale, as structured data ----------
  // The homepage had no Offer node at all: the only tuition Offer on this page
  // came from the root layout's organization node, which is built at module
  // scope in a statically generated layout and therefore has to state LIST
  // price forever (see the comment there). So for the entire previous run of
  // this promo, the one page that ranks for "batch0" told Google nothing about
  // the discount in markup — only in the title and description, which are
  // prose and carry no price semantics at all.
  //
  // This node is emitted per request behind the ISR window below, so it can
  // state the sale safely: it appears when the promo is live and is simply
  // absent when it is not, exactly like the title. It does not contradict the
  // layout's list-price Offer — the ListPrice specification inside it asserts
  // the same $129.99, which is what makes the pair coherent rather than two
  // offers disagreeing about one product.
  //
  // Non-regional on purpose, for the same reason as `generateMetadata`:
  // crawlers arrive from arbitrary IPs and this markup is cached and shared.
  const promoForOffer = activePromo(new Date(), config.settings.promo);
  const listCents = listPriceCents(
    (config.cohort ?? FALLBACK_COHORT).priceCents,
  );
  const saleOfferJsonLd = promoForOffer
    ? {
        "@context": "https://schema.org",
        "@type": "Offer",
        "@id": `${SITE}/#tuition-sale`,
        name: `${promoForOffer.percent}% off batch0 tuition — ${PROMO_SCOPE}`,
        // Points at the Course node /program defines rather than redeclaring
        // the course here, so there is one course entity on the site and this
        // is unambiguously an offer ON it.
        itemOffered: { "@id": `${SITE}/program#course` },
        offeredBy: { "@id": ORG_ID },
        category: "Tuition",
        url: `${SITE}/apply`,
        availability: "https://schema.org/LimitedAvailability",
        ...saleOfferFields(
          promoForOffer,
          listCents,
          promoPriceCents(listCents, new Date(), config.settings.promo),
        ),
        description:
          `Site-wide ${promoForOffer.percent}% discount on batch0 tuition for the ` +
          `${PROMO_SCOPE}. Applied automatically with no code; charged only if ` +
          `accepted, and applying is free.`,
      }
    : null;

  return (
    // The outer element is a plain <div>, not <main>. A <main> that contains
    // the navbar and the footer swallows their `banner` and `contentinfo`
    // landmarks, and it makes the "Skip to content" link land above the very
    // nav it is supposed to skip. <main> now wraps only the content, and
    // carries no layout classes of its own so nothing moves.
    <div className="min-h-screen bg-paper">
      <Navbar cohortLabel={config.derived.cohortLabel || "the next cohort"} applicationLabel={config.derived.applicationLabel} />
      {activeChallenge && (
        <ChallengeMarquee
          challenge={{
            slug: activeChallenge.slug,
            kindLabel: KIND_LABELS[activeChallenge.kind],
            title: activeChallenge.title,
            marqueeText: activeChallenge.marqueeText,
            prizeLabel: prizeHeadline(activeChallenge),
            ctaLabel: activeChallenge.ctaLabel,
            ctaHref: activeChallenge.ctaHref,
          }}
        />
      )}
      <main id="main-content" tabIndex={-1}>
        <Hero config={config} />
        <HowItWorks config={config} />
        <Deliverables />
        <Founder contactEmail={config.settings.contactEmail} />
        <ChallengeWinners winners={winners} />
        {/* Placed before pricing on purpose: someone weighing $130 should see
            proof the teaching is good before they see the number. It also gives
            the blog its only link from the site's strongest page. */}
        <FeaturedGuides posts={featured} total={allPosts.length} />
        <section className="border-y border-line bg-wash px-5 py-10 sm:px-6" aria-labelledby="starter-kit-title">
          <div className="mx-auto flex max-w-[1100px] flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="starter-kit-title" className="text-xl font-semibold">Try your first founder exercise.</h2>
              <p className="mt-2 max-w-xl text-sm text-ink-soft">Choose a problem, plan a customer interview, and decide what to test. Our free starter kit gives you a worksheet and a guided reading path.</p>
            </div>
            <a href="/start?utm_source=homepage&utm_medium=owned&utm_campaign=founder_starter_kit" className="inline-flex shrink-0 items-center justify-center rounded-lg bg-phosphor px-5 py-3 text-sm font-semibold text-black hover:opacity-90">Get the free starter kit →</a>
          </div>
        </section>
        <Pricing config={config} />
        <FAQ config={config} />
        <CTA config={config} />
      </main>
      <Footer config={config} />
      <StickyMobileCta config={config} />
      <RegionalPrice
        base={config.derived.priceLabel}
        regional={regionalConfig.derived.priceLabel}
      />
      {saleOfferJsonLd && <JsonLd data={saleOfferJsonLd} />}
    </div>
  );
}
