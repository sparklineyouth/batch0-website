import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { passHolderUserIds } from "@/lib/founder-pass";
import { isTeamSlug } from "@/lib/team";
import { Card } from "@/components/ui/card";
import { Button, ButtonLink } from "@/components/ui/button";
import { FounderPassBadge } from "@/components/founder-pass-badge";
import { socialMeta } from "@/lib/social-meta";
import { SITE } from "@/lib/schema";

type Props = { params: Promise<{ slug: string }> };

// One lookup shared by generateMetadata and the page body — React cache()
// dedupes it within the request, so a view costs one round trip instead of
// two. Selects the union of the columns both callers read.
const getTeamBySlug = cache(async (slug: string) => {
  // Wildcards in the URL would make ilike match other teams (lib/team.ts).
  if (!isTeamSlug(slug)) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("teams")
    .select(
      "id, name, slug, tagline, description, public_blurb, demo_video_url, pitch_video_url, website_url, logo_url, logo_status, is_public, demo_day_recap, raised_cents, post_money_cents, lead_investor, round_kind, cohort:cohorts(name, slug)",
    )
    .ilike("slug", slug)
    .maybeSingle();
  return data;
});

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  const team = await getTeamBySlug(params.slug);
  if (!team || !team.is_public) return { title: "Team · batch0" };
  const desc =
    team.tagline ??
    team.public_blurb?.slice(0, 160) ??
    "A batch0 team building in public.";
  return {
    title: `${team.name} · batch0`,
    description: desc,
    ...socialMeta({
      title: team.name,
      description: desc,
      url: `${SITE}/teams/${team.slug}`,
      // An unapproved or absent logo falls through to the route's own
      // opengraph image rather than shipping an empty `images: []`, which
      // suppresses the card picture altogether.
      images:
        team.logo_url && team.logo_status === "approved" ? [team.logo_url] : undefined,
    }),
  };
}

export default async function PublicTeamPage(props: Props) {
  const params = await props.params;
  const team = await getTeamBySlug(params.slug);
  if (!team || !team.is_public) notFound();

  const admin = createAdminClient();
  const [{ data: members }, { count: backers }, passHolders] = await Promise.all([
    admin
      .from("team_members")
      .select(
        "role, user_id, profile:profiles(full_name, mentor_bio)",
      )
      .eq("team_id", team.id),
    admin
      .from("investor_interests")
      .select("id", { count: "exact", head: true })
      .eq("team_id", team.id)
      .in("level", ["interested", "committed"]),
    passHolderUserIds(admin),
  ]);

  const cohort = Array.isArray(team.cohort) ? team.cohort[0] : team.cohort;
  const showApprovedLogo =
    team.logo_status === "approved" && team.logo_url;
  const videoUrl =
    (team as any).demo_video_url ?? (team as any).pitch_video_url ?? null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <Link
        href="/"
        className="text-sm text-white/55 transition hover:text-white"
      >
        ← batch0
      </Link>

      <header className="mt-6 flex items-start gap-5">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
          {showApprovedLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={team.logo_url ?? ""}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="text-3xl font-bold text-phosphor">
              {team.name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            {team.name}
          </h1>
          {team.tagline && (
            <p className="mt-1 text-base text-white/70">{team.tagline}</p>
          )}
          <p className="mt-2 text-xs text-white/45">
            {cohort?.name ? `${cohort.name} · ` : ""}
            Built at batch0
          </p>
        </div>
      </header>

      <Card className="mt-8">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-white/55">
          The idea
        </h2>
        <p className="mt-3 whitespace-pre-wrap text-sm text-white/85">
          {team.public_blurb ?? team.description ?? "No description yet."}
        </p>
      </Card>

      {videoUrl && (
        <Card className="mt-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-white/55">
            Demo
          </h2>
          <div className="mt-3 overflow-hidden rounded-xl border border-white/10">
            {/* iframe-friendly for YouTube/Loom; otherwise we fall back
                to a plain link so we don't trigger CSP issues. */}
            {/youtube\.com|youtu\.be|loom\.com/.test(videoUrl) ? (
              <div className="relative pb-[56.25%]">
                <iframe
                  src={toEmbedUrl(videoUrl)}
                  className="absolute inset-0 h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  title={`${team.name} demo video`}
                />
              </div>
            ) : (
              <a
                href={videoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 text-sm text-phosphor hover:underline"
              >
                Watch demo video →
              </a>
            )}
          </div>
        </Card>
      )}

      <Card className="mt-6">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-white/55">
          Founders
        </h2>
        <ul className="mt-3 space-y-3">
          {(members ?? []).map((m: any, i: number) => {
            const p = Array.isArray(m.profile) ? m.profile[0] : m.profile;
            return (
              <li key={i}>
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-white">
                  {p?.full_name ?? "Founder"}
                  {passHolders.has(m.user_id) && <FounderPassBadge />}
                </p>
                {p?.mentor_bio && (
                  <p className="mt-0.5 text-xs text-white/60">
                    {p.mentor_bio}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {(team as any).demo_day_recap && (
        <Card className="mt-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-white/55">
            Demo Day recap
          </h2>
          <p className="mt-3 whitespace-pre-wrap text-sm text-white/75">
            {(team as any).demo_day_recap}
          </p>
        </Card>
      )}

      <Card className="mt-6 border-phosphor/30 bg-phosphor/[0.04]">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-phosphor">
          Back this team
        </h2>
        <p className="mt-2 text-sm text-white/80">
          {backers != null && backers > 0
            ? `${backers} investor${backers === 1 ? "" : "s"} already watching.`
            : "Be the first to back them."}{" "}
          Investors get a private profile, scorecards, and a direct line to
          the team through batch0.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <ButtonLink href={`/investor?team=${team.slug}`}>
            Join as investor →
          </ButtonLink>
          {team.website_url && (
            <a
              href={team.website_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="secondary">Visit their site</Button>
            </a>
          )}
        </div>
      </Card>
    </div>
  );
}

function toEmbedUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) {
      return `https://www.youtube.com/embed/${u.pathname.replace(/^\//, "")}`;
    }
    if (u.hostname.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v) return `https://www.youtube.com/embed/${v}`;
    }
    if (u.hostname.includes("loom.com")) {
      // Loom share URL → embed URL by replacing /share/ with /embed/
      return url.replace("/share/", "/embed/");
    }
  } catch {
    // fall through
  }
  return url;
}
