import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Guards the metadata-merge trap across every route.
 *
 * Next.js merges `metadata` shallowly: a page exporting `openGraph` REPLACES
 * the layout's, it does not extend it. So `openGraph: { description }` in a
 * page drops `type`, `url` and `siteName`, and `twitter: { description }`
 * drops `card` down to the small `summary` layout. Nothing warns. The
 * homepage, /start, /blog, /apply and four dynamic routes all shipped with
 * missing tags this way while the blog posts had the full set.
 *
 * A unit test of lib/social-meta.ts proves the helper is complete; it cannot
 * prove a route USES it. This walks the route tree instead, so a new page that
 * hand-rolls a partial `openGraph` fails here rather than quietly losing its
 * card in production.
 *
 * The rule is deliberately "either, not both": spread `socialMeta(...)`, or
 * write the fields out in full. Writing them out is still correct, which is
 * why app/layout.tsx and the blog routes pass unchanged.
 */

const APP_DIR = new URL("../app/", import.meta.url).pathname;

async function routeFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await routeFiles(full)));
    } else if (/^(page|layout)\.tsx$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = await routeFiles(APP_DIR);
// Read once, at module scope, so each test below stays synchronous.
const sources = new Map<string, string>(
  await Promise.all(
    files.map(async (f) => [f, await readFile(f, "utf8")] as [string, string]),
  ),
);
const sourceOf = (file: string): string => {
  const src = sources.get(file);
  assert.ok(src !== undefined, `no source read for ${file}`);
  return src;
};

/**
 * The text of a `key: { ... }` literal, brace-matched.
 *
 * Checked against the block rather than the whole file on purpose: searching
 * the file for "url" matched `${SITE}/apply` elsewhere in app/page.tsx and let
 * the original bug through a coarser version of this guard.
 */
function objectLiteral(src: string, key: string): string | null {
  const open = src.search(new RegExp(`^\\s*${key}:\\s*\\{`, "m"));
  if (open === -1) return null;
  const start = src.indexOf("{", open);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  return src.slice(start);
}

test("the route tree is actually being walked", () => {
  // A broken glob would make every assertion below vacuously pass.
  assert.ok(files.length > 20, `only found ${files.length} route files`);
  assert.ok(files.some((f) => f.endsWith("app/page.tsx")), "homepage not found");
});

test("a hand-written openGraph names siteName, type and url, or uses socialMeta", () => {
  const offenders: string[] = [];
  for (const file of files) {
    const block = objectLiteral(sourceOf(file), "openGraph");
    if (block === null) continue; // uses the helper, or sets nothing
    const missing = (["siteName", "type:", "url"] as const).filter(
      (field) => !block.includes(field),
    );
    if (missing.length) {
      offenders.push(`${path.relative(APP_DIR, file)} — missing ${missing.join(", ")}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "These routes declare their own openGraph and so replace the layout's.\n" +
      "Spread socialMeta({ title, description, url }) from lib/social-meta.ts,\n" +
      "or name every field explicitly:\n  " +
      offenders.join("\n  "),
  );
});

test("a hand-written twitter block names its card", () => {
  // Without `card`, Next emits `summary` — a square thumbnail — while the
  // page goes on advertising a 1200x630 image.
  const offenders: string[] = [];
  for (const file of files) {
    const block = objectLiteral(sourceOf(file), "twitter");
    if (block === null) continue;
    if (!block.includes("card:")) offenders.push(path.relative(APP_DIR, file));
  }
  assert.deepEqual(offenders, [], `twitter block without a card: ${offenders.join(", ")}`);
});

test("public marketing routes declare a canonical URL", () => {
  // Two hosts redirect here, and the promo adds query strings; without
  // `alternates.canonical` a crawler is free to pick its own identity for the
  // page, which splits the brand's own ranking signals across duplicates.
  const REQUIRE_CANONICAL = [
    "page.tsx",
    "program/page.tsx",
    "blog/page.tsx",
    "start/page.tsx",
    "sponsors/page.tsx",
  ];
  for (const rel of REQUIRE_CANONICAL) {
    const src = sourceOf(path.join(APP_DIR, rel));
    assert.match(src, /alternates:\s*\{\s*canonical/, `${rel} has no canonical`);
  }
});
