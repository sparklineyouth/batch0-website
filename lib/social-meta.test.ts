import test from "node:test";
import assert from "node:assert/strict";
import { socialMeta } from "./social-meta.ts";

const base = {
  title: "Startup Accelerator for High Schoolers — batch0",
  description: "A live, online startup program for high schoolers.",
  url: "https://batch0.org",
};

test("every call produces the four tags a page loses by overriding openGraph", () => {
  // These are exactly the fields app/layout.tsx sets and that Next.js drops
  // when a page exports its own `openGraph`/`twitter`. The homepage shipped
  // without all four; this asserts the helper cannot.
  const { openGraph, twitter } = socialMeta(base);
  assert.equal(openGraph.type, "website");
  assert.equal(openGraph.url, "https://batch0.org");
  assert.equal(openGraph.siteName, "batch0");
  assert.equal(twitter.card, "summary_large_image");
});

test("the card never silently downgrades to the small summary layout", () => {
  // Nothing in the input can change this: a `summary` card renders a square
  // thumbnail while the page still advertises a 1200x630 image, which is the
  // bug this module exists to make unrepresentable.
  for (const input of [
    base,
    { ...base, type: "article" as const },
    { ...base, images: ["https://batch0.org/x.png"] },
    { ...base, twitterTitle: "short", twitterDescription: "shorter" },
  ]) {
    assert.equal(socialMeta(input).twitter.card, "summary_large_image");
  }
});

test("titles and descriptions carry over, and the Twitter overrides win", () => {
  const plain = socialMeta(base);
  assert.equal(plain.openGraph.title, base.title);
  assert.equal(plain.twitter.title, base.title, "falls back to the OG title");
  assert.equal(plain.twitter.description, base.description);

  const narrowed = socialMeta({
    ...base,
    twitterTitle: "Free founder starter kit · batch0",
    twitterDescription: "Five exercises to turn an idea into a test.",
  });
  assert.equal(narrowed.openGraph.title, base.title, "OG keeps the long title");
  assert.equal(narrowed.twitter.title, "Free founder starter kit · batch0");
  assert.equal(
    narrowed.twitter.description,
    "Five exercises to turn an idea into a test.",
  );
});

test("article type is opt-in; everything else is a website", () => {
  assert.equal(socialMeta(base).openGraph.type, "website");
  assert.equal(
    socialMeta({ ...base, type: "article" }).openGraph.type,
    "article",
  );
});

test("an empty image list is omitted, not emitted", () => {
  // `images: []` suppresses the card picture entirely instead of falling
  // through to the route's own opengraph-image.tsx — which is what
  // app/teams/[slug] did for every team without an approved logo.
  for (const images of [undefined, []]) {
    const { openGraph, twitter } = socialMeta({ ...base, images });
    assert.ok(
      !("images" in openGraph),
      `openGraph.images should be absent for ${JSON.stringify(images)}`,
    );
    assert.ok(!("images" in twitter));
  }

  const withImage = socialMeta({ ...base, images: ["https://batch0.org/a.png"] });
  assert.deepEqual(withImage.openGraph.images, ["https://batch0.org/a.png"]);
  assert.deepEqual(withImage.twitter.images, ["https://batch0.org/a.png"]);
});
