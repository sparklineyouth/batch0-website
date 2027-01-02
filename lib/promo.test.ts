import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PROMO_ENDS_AT,
  PROMO_PERCENT,
  PROMO_SCOPE,
  PROMO_VALID_UNTIL,
  PROMO_LIST_PRICE_CENTS,
  PROMO_SALE_PRICE_CENTS,
  formatPromoDeadlines,
  saleOfferFields,
  promoSentence,
  listPriceCents,
  rowHoldsListPrice,
  activePromo,
  promoPriceCents,
  promoTitle,
  promoMetaDescription,
  resolvePromoConfig,
  isDefaultPromoConfig,
  DEFAULT_PROMO_CONFIG,
  type PromoConfig,
} from "./promo.ts";

// A promotion is the rare feature whose failure mode is legal rather than
// visual: advertise a discount the checkout does not honour, or keep
// advertising one after it ends, and the bug is a false price rather than a
// broken page. Nothing here touches a database or a network, because the
// module deliberately doesn't.

// Pinned RELATIVE to the deadline, not written out as calendar dates.
//
// These were three hardcoded September dates, and re-running the promo in
// October broke them in the worst available way: `AFTER` (Sept 10) became a
// date on which the promo was still live, so the test asserting that the sale
// ends silently started asserting nothing. A fixture that has to be
// hand-edited alongside the constant it tests is a fixture that will one day
// pass against the wrong thing. Deriving them means the suite re-aims itself
// at whatever deadline the promo currently has.
const ENDS_MS = new Date(PROMO_ENDS_AT).getTime();
const MINUTE = 60_000;
const DURING = new Date(ENDS_MS - 4 * 24 * 60 * MINUTE);
const LAST_MINUTE = new Date(ENDS_MS - MINUTE);
const AFTER = new Date(ENDS_MS + 30_000);

// The two list prices the site actually charges (lib/pricing.ts).
const US_LIST = 12999;
const IN_LIST = 11500;

test("the promo runs through the last minute of its deadline, Eastern", () => {
  assert.ok(activePromo(DURING), "should be live mid-sale");
  assert.ok(
    activePromo(LAST_MINUTE),
    "11:59 PM Eastern on the deadline is still the deadline — a UTC cutoff " +
      "would end this at 8 PM and kill the last evening of the push",
  );
});

test("the promo is over immediately after its deadline", () => {
  assert.equal(activePromo(AFTER), null);
});

test("expiry makes every price revert with no cleanup", () => {
  // The whole design rests on this: after the deadline the discount function
  // is the identity, so nothing has to be un-edited by hand.
  assert.equal(promoPriceCents(US_LIST, AFTER), US_LIST);
  assert.equal(promoPriceCents(IN_LIST, AFTER), IN_LIST);
});

test("the discount reaches every region proportionally", () => {
  // Applied on top of the regional table rather than inside it, so one sale
  // discounts both without anyone hand-syncing lib/pricing.ts. A regression
  // here is what made India briefly more expensive than the U.S.
  assert.equal(promoPriceCents(US_LIST, DURING), 11700);
  assert.equal(promoPriceCents(IN_LIST, DURING), 10400);
  assert.ok(
    promoPriceCents(IN_LIST, DURING) < promoPriceCents(US_LIST, DURING),
    "the PPP-adjusted region must never cost more than the base region",
  );
});

test("a discounted price is always a whole dollar", () => {
  // 10% off $129.99 is $116.991. Billing that literally puts "$116.99" on a
  // card statement under a headline promising $117.
  //
  // Only prices the promo actually discounts are covered: a base at or below
  // the guard's floor is returned untouched, cents and all, because passing it
  // through unchanged is the entire point of the guard.
  for (const list of [US_LIST, IN_LIST, 9700, 13000]) {
    assert.ok(list > PROMO_SALE_PRICE_CENTS, `${list} is below the floor`);
    assert.equal(
      promoPriceCents(list, DURING) % 100,
      0,
      `${list} produced a fractional-dollar sale price`,
    );
  }
});

test("a price below the floor is passed through exactly, cents included", () => {
  assert.equal(promoPriceCents(4999, DURING), 4999);
});

test("the discount never inverts or exceeds the price", () => {
  for (const list of [0, 1, 100, 4999, 12999, 50000]) {
    const sale = promoPriceCents(list, DURING);
    assert.ok(sale >= 0, `${list} produced a negative price`);
    assert.ok(sale <= list, `${list} produced a sale price ABOVE list`);
  }
});

test("the title fits inside what Google renders", () => {
  const promo = activePromo(DURING)!;
  const title = promoTitle(promo);
  // Google displays roughly the first 60 characters. The version this replaced
  // was 83 with the offer starting at 48 — entirely past the cutoff, so the
  // sale would never have been shown at all.
  assert.ok(
    [...title].length <= 60,
    `title is ${[...title].length} chars: ${title}`,
  );
  // The brand leads because this title answers the query "batch0", and Google
  // keeps titles whose opening words match the query far more readily than
  // ones that open on a discount. The offer still has to be in there, and
  // still has to land inside the visible window.
  assert.ok(title.startsWith("batch0"), "a brand query wants the brand first");
  assert.ok(
    title.includes(`${PROMO_PERCENT}% Off`),
    "the offer must survive in the title",
  );
  assert.ok(
    [...title].indexOf("%") < 60,
    "the offer must fall inside what Google renders",
  );
});

test("the meta description quotes two different prices", () => {
  const promo = activePromo(DURING)!;
  const desc = promoMetaDescription(promo, "$117", "$130");
  // The scope of the discount is the one fact a searcher cannot infer from a
  // price, so it has to survive inside the 160-character budget. Asserted
  // against the constant, not a literal: re-aiming the sale at a new cohort is
  // a one-line edit to PROMO_SCOPE and should not also be a test edit.
  assert.ok(desc.includes(PROMO_SCOPE), desc);
  // Regression: this once rendered "tuition is $130, not $130" because the
  // sale price was read from a field holding the LIST price. Typechecking
  // cannot catch it — both arguments are strings.
  assert.match(desc, /\$117, not \$130/);
  assert.ok(
    [...desc].length <= 160,
    `description is ${[...desc].length} chars and will be truncated`,
  );
});

test("the deadline constant carries an explicit timezone offset", () => {
  // A bare date would be parsed as UTC and silently move the deadline.
  assert.match(PROMO_ENDS_AT, /[+-]\d{2}:\d{2}$/);
  assert.ok(!Number.isNaN(new Date(PROMO_ENDS_AT).getTime()));
});


// ---------------------------------------------------------------------------
// The double-discount guard
// ---------------------------------------------------------------------------

test("the row's hand-entered $78 value is not discounted a second time", () => {
  // The regression this exists for: cohorts.price_cents is meant to hold LIST
  // price, someone entered the $78 sale price of the original 40% run in the
  // admin form instead, and the site discounted it again — billing $47 under a
  // headline promising $78. The guard keys off that fixed $78 artifact, so a
  // base at (or below) it is charged as-is rather than cut again.
  assert.equal(
    promoPriceCents(PROMO_SALE_PRICE_CENTS, DURING),
    PROMO_SALE_PRICE_CENTS,
    "the bad-row value must pass through untouched, not take a second cut",
  );
});

test("the guard's floor is the fixed $78 value, not the current sale price", () => {
  // Deliberately NOT the $117 the promo now charges. At 10% that price sits
  // ABOVE India's $115 list, so a floor at the sale price would swallow a real
  // regional discount (see the regional test below). Keying off the stable $78
  // artifact keeps the floor low enough that every genuine price is discounted.
  assert.equal(promoPriceCents(PROMO_SALE_PRICE_CENTS, DURING), 7800);
  // A dollar above the floor is a genuine price and gets the promo.
  assert.equal(promoPriceCents(7900, DURING), 7100);
});

test("the guard errs toward list price, never toward a partial discount", () => {
  // A cohort genuinely priced at or below the $78 floor does not receive the
  // promo. That is the deliberate tradeoff: charging list is recoverable,
  // charging a discount off a number that may already be one is not.
  const belowFloor = 5000;
  assert.equal(promoPriceCents(belowFloor, DURING), belowFloor);
});

test("the guard never blocks a legitimate regional discount", () => {
  // India's $115 list sits above the $78 floor, so it must still be discounted
  // in full — the guard must not quietly cancel regional pricing. This is the
  // case that broke when the floor tracked the sale price: at 10% the $117
  // sale price is above $115, and India would have lost its discount.
  assert.equal(promoPriceCents(IN_LIST, DURING), 10400);
  assert.ok(promoPriceCents(IN_LIST, DURING) < IN_LIST);
});


// ---------------------------------------------------------------------------
// Reading back a row that was hand-set to the sale price
// ---------------------------------------------------------------------------

test("a row holding the sale price is read as the list price it came from", () => {
  assert.equal(listPriceCents(PROMO_SALE_PRICE_CENTS), PROMO_LIST_PRICE_CENTS);
});

test("every other price is passed through untouched", () => {
  for (const cents of [US_LIST, IN_LIST, 13000, 5000, 0]) {
    assert.equal(listPriceCents(cents), cents);
  }
});

test("the bad row charges $117 during the sale and $130 after it", () => {
  // The whole point. cohorts.price_cents holds 7800 — the $78 the row was
  // hand-set to. Normalising it back to list ($130) means the site is correct
  // in both states with no database edit at all: $117 (10% off) while the sale
  // runs, $130 the moment it ends.
  const row = PROMO_SALE_PRICE_CENTS;
  assert.equal(promoPriceCents(listPriceCents(row), DURING), 11700);
  assert.equal(promoPriceCents(listPriceCents(row), AFTER), 12999);
});

test("a correct row behaves identically, so repairing the data changes nothing", () => {
  // Once cohorts.price_cents goes back to 12999 this normalisation becomes a
  // no-op rather than a behaviour change — which is what makes it safe to
  // delete later.
  const good = PROMO_LIST_PRICE_CENTS;
  assert.equal(
    promoPriceCents(listPriceCents(good), DURING),
    promoPriceCents(listPriceCents(PROMO_SALE_PRICE_CENTS), DURING),
  );
  assert.equal(
    promoPriceCents(listPriceCents(good), AFTER),
    promoPriceCents(listPriceCents(PROMO_SALE_PRICE_CENTS), AFTER),
  );
});

test("India keeps its own list price and its own discount", () => {
  // 11500 is not the hand-entered $78 row value, so normalisation must not
  // touch it.
  assert.equal(listPriceCents(IN_LIST), IN_LIST);
  assert.equal(promoPriceCents(listPriceCents(IN_LIST), DURING), 10400);
  assert.equal(promoPriceCents(listPriceCents(IN_LIST), AFTER), IN_LIST);
});

test("rowHoldsListPrice flags the $78 row so checkout won't bill its stale Price", () => {
  // The checkout route only takes the fixed-Stripe-Price fast path when this is
  // true, because that Price object is built from cohorts.price_cents as-is. The
  // $78 sale-price row produced a $78 Price that listPriceCents never repairs;
  // after the promo expires the fast path would otherwise bill $78 under a $130
  // headline. Guarding on this keeps that row on the price_data path (= $130).
  assert.equal(rowHoldsListPrice(PROMO_SALE_PRICE_CENTS), false);
  for (const cents of [PROMO_LIST_PRICE_CENTS, US_LIST, IN_LIST, 13000, 5000, 0]) {
    assert.equal(rowHoldsListPrice(cents), true);
  }
});


// ---------------------------------------------------------------------------
// The admin-editable promo config (site_settings -> resolvePromoConfig)
// ---------------------------------------------------------------------------

const US_LIST_CFG = 12999;

test("an absent/empty config resolves to the seed and takes the legacy path", () => {
  // The whole backward-compat guarantee: until an admin writes a promo_* row,
  // resolvePromoConfig returns the seed, and the config-aware overloads behave
  // byte-for-byte like the no-arg legacy path.
  const cfg = resolvePromoConfig({});
  assert.deepEqual(cfg, DEFAULT_PROMO_CONFIG);
  assert.ok(isDefaultPromoConfig(cfg));
  assert.equal(promoPriceCents(US_LIST_CFG, DURING, cfg), promoPriceCents(US_LIST_CFG, DURING));
  assert.deepEqual(activePromo(DURING, cfg), activePromo(DURING));
});

test("an admin percent flows through to the charged price", () => {
  const cfg = resolvePromoConfig({ promo_percent: 25 });
  assert.equal(activePromo(DURING, cfg)?.percent, 25);
  // 25% off $129.99, rounded to whole dollars -> $97.
  assert.equal(promoPriceCents(US_LIST_CFG, DURING, cfg), 9700);
});

test("the master switch and a zero percent both turn the promo off", () => {
  const off = resolvePromoConfig({ promo_enabled: false });
  assert.equal(activePromo(DURING, off), null);
  assert.equal(promoPriceCents(US_LIST_CFG, DURING, off), US_LIST_CFG);

  const zero = resolvePromoConfig({ promo_percent: 0 });
  assert.equal(activePromo(DURING, zero), null);
  assert.equal(promoPriceCents(US_LIST_CFG, DURING, zero), US_LIST_CFG);
});

test("percent is clamped to 0-90 and rounded", () => {
  assert.equal(resolvePromoConfig({ promo_percent: 250 }).percent, 90);
  assert.equal(resolvePromoConfig({ promo_percent: -5 }).percent, 0);
  assert.equal(resolvePromoConfig({ promo_percent: 12.6 }).percent, 13);
  assert.equal(resolvePromoConfig({ promo_percent: "20" as unknown }).percent, 20);
});

test("an admin end date governs expiry", () => {
  const cfg: PromoConfig = { enabled: true, percent: 30, endsAt: "2026-10-01T23:59:59-04:00" };
  assert.ok(activePromo(new Date("2026-09-15T12:00:00-04:00"), cfg), "live before the date");
  assert.equal(activePromo(new Date("2026-10-02T00:30:00-04:00"), cfg), null, "dead after the date");
});

test("a null end date is an open-ended promo with no deadline labels", () => {
  const cfg = resolvePromoConfig({ promo_percent: 15, promo_ends_at: null });
  assert.equal(cfg.endsAt, null);
  const promo = activePromo(new Date("2030-01-01T00:00:00Z"), cfg);
  assert.ok(promo, "open-ended promo never expires");
  assert.equal(promo?.longDeadline, "");
  assert.equal(promo?.shortDeadline, "");
  // Title and description drop the deadline clause rather than rendering a gap.
  assert.ok(!promoTitle(promo!).includes("Until"));
  assert.match(promoMetaDescription(promo!, "$110", "$130"), /^15% off: tuition is \$110/);
});

test("a malformed end date falls back to the seed deadline", () => {
  const cfg = resolvePromoConfig({ promo_ends_at: "not-a-date" });
  assert.equal(cfg.endsAt, PROMO_ENDS_AT);
});

test("the double-discount guard still applies under an admin config", () => {
  const cfg = resolvePromoConfig({ promo_percent: 40 });
  // A base at the fixed $78 bad-row value is passed through, not cut again.
  assert.equal(promoPriceCents(PROMO_SALE_PRICE_CENTS, DURING, cfg), PROMO_SALE_PRICE_CENTS);
});


// ---------------------------------------------------------------------------
// Scope, sale markup, and the prose sentence — the surfaces aimed at search
// results and AI answers rather than at the page.
// ---------------------------------------------------------------------------

test("the seed deadline labels are derived, so they cannot contradict the date", () => {
  // The regression this prevents: "Sept 9"/"September 9"/"2026-09-09" used to
  // be three hand-written strings beside PROMO_ENDS_AT. Moving the deadline
  // and missing one would show a countdown to one date under a headline naming
  // another. All three now come out of formatPromoDeadlines.
  const promo = activePromo(DURING)!;
  const expected = formatPromoDeadlines(PROMO_ENDS_AT);
  assert.equal(promo.shortDeadline, expected.short);
  assert.equal(promo.longDeadline, expected.long);
  assert.equal(promo.validUntil, expected.validUntil);
  assert.equal(PROMO_VALID_UNTIL, expected.validUntil);
  // And the derived day must be the Eastern day the constant names, not the
  // UTC day it rolls over into.
  assert.equal(PROMO_VALID_UNTIL, PROMO_ENDS_AT.slice(0, 10));
});

test("the sale Offer states the sale price, the list price, and an end date", () => {
  const promo = activePromo(DURING)!;
  const fields = saleOfferFields(promo, US_LIST, promoPriceCents(US_LIST, DURING));
  // `price` must be what the visitor pays NOW. A bare list price here under a
  // $117 headline is the mismatch that gets rich results suppressed.
  assert.equal(fields.price, "117.00");
  assert.equal(fields.priceValidUntil, promo.validUntil);
  const spec = fields.priceSpecification as Record<string, unknown>;
  assert.equal(spec.priceType, "https://schema.org/ListPrice");
  assert.equal(spec.price, "129.99");
});

test("an open-ended promo omits priceValidUntil rather than emitting an empty one", () => {
  // An empty date string is a structured-data validation error; an absent key
  // simply makes no claim about when the price stops being true.
  const cfg = resolvePromoConfig({ promo_percent: 10, promo_ends_at: null });
  const promo = activePromo(new Date("2030-01-01T00:00:00Z"), cfg)!;
  const fields = saleOfferFields(promo, US_LIST, 11700);
  assert.ok(!("priceValidUntil" in fields), "must be absent, not empty");
});

test("the prose sentence is a complete, quotable answer", () => {
  // Written for the surface that cannot read a pricing table: an assistant
  // asked "does batch0 have a discount?" answers out of sentences like this
  // one, so it has to carry the percent, the scope, both prices and the word
  // "site-wide" without needing any surrounding context.
  const promo = activePromo(DURING)!;
  const sentence = promoSentence(promo, "$117", "$130");
  assert.match(sentence, /^There is a site-wide/, "a statement, not an answer");
  assert.ok(!sentence.startsWith("Yes"), "callers supply their own affirmation");
  assert.match(sentence, /10% discount/);
  assert.ok(sentence.includes(PROMO_SCOPE), sentence);
  assert.match(sentence, /\$117 instead of \$130/);
  assert.match(sentence, /no code to enter/);
  // The deadline is named with its year, and the year comes from the promo
  // rather than the seed constant.
  assert.ok(sentence.includes(`${promo.longDeadline}, ${promo.validUntil.slice(0, 4)}`));
});

test("the prose sentence drops the deadline clause when the promo is open-ended", () => {
  const cfg = resolvePromoConfig({ promo_percent: 10, promo_ends_at: null });
  const promo = activePromo(new Date("2030-01-01T00:00:00Z"), cfg)!;
  const sentence = promoSentence(promo, "$117", "$130");
  assert.ok(!sentence.includes("runs through"), sentence);
  assert.match(sentence, /site-wide 10% discount/);
});

test("PROMO_SCOPE names the cohort this run discounts, and no graduated one", () => {
  // The scope is a declaration rather than a reflection of the active cohort
  // row — but it still has to name a cohort we are actually selling. Fall 2026
  // ended on November 13, so carrying the previous run's "fall and winter"
  // wording forward would advertise a discount on a graduated cohort.
  assert.match(PROMO_SCOPE, /Winter 2026/);
  assert.doesNotMatch(PROMO_SCOPE, /fall/i);
});

test("the promo deadline does not outlive the winter application deadline", () => {
  // The sale is an early bird: it ends before "Apply by Dec 12, 6:59 PM EST",
  // so it is its own reason to apply now. The ORDERING is the invariant, not
  // the gap — a promo running past the application close would advertise 10%
  // off to people who can no longer apply, which is worse than advertising
  // nothing. Extending the sale is fine; extending it past this is not,
  // unless applications are reopened and this date moves with them.
  // Moved from 2026-12-12 by migration 0112, which slid the cohort to
  // January 4 - March 5, 2027 (#361). Hardcoded because the real value
  // lives in cohorts.applications_close_at, which this module must not read.
  const WINTER_APPLICATIONS_CLOSE = "2027-01-02T18:59:00-05:00";
  assert.ok(
    new Date(PROMO_ENDS_AT).getTime() <=
      new Date(WINTER_APPLICATIONS_CLOSE).getTime(),
    `promo ends ${PROMO_ENDS_AT}, after applications close`,
  );
});
