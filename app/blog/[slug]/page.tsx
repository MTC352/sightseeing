import { notFound } from "next/navigation"
import { AppImage } from "@/components/app-image"
import { Link } from "@/components/i18n/link"
import { Navbar } from "@/components/site-navbar"
import { SiteFooter } from "@/components/site-footer"
import { Clock, User, ArrowLeft, Calendar, Eye } from "lucide-react"
import { dbGetPostBySlugAny, dbListTrips } from "@/lib/db/queries"
import { getSession } from "@/lib/auth"
import { sanitizeRichText } from "@/lib/sanitize-html"
import { markdownToHtml, looksLikeHtml } from "@/lib/markdown"
import { demoteH1 } from "@/lib/seo/score"
import { buildTripSlugMap, rewriteTripLinksToSlugs, type TripSlugRef } from "@/lib/blog-trip-links"
import type { Metadata } from "next"
import { getRequestLocale } from "@/lib/i18n/server-locale"
import { translateMeta } from "@/lib/i18n/metadata"
import { buildAlternates, addLocale, LOCALE_OG } from "@/lib/i18n/routing"

export const dynamic = "force-dynamic"

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sightseeing.lu"

interface Props {
  params: Promise<{ slug: string }>
}

type PostRow = {
  id: string
  title: string
  slug: string
  excerpt: string
  body: string
  image: string | null
  author: string
  publishedAt: string | null
  category: string
  readTime: string | null
  tags: string[] | null
  status: string
  seoTitle?: string | null
  seoDescription?: string | null
  created_at?: string | Date | null
  updated_at?: string | Date | null
}

/**
 * A post is publicly live only when it is published AND its scheduled publish
 * time has been reached. Mirrors the SQL gate in lib/db/queries.ts. Drafts and
 * future-scheduled posts are not live (only an authenticated admin may preview).
 */
function isPostLive(post: PostRow): boolean {
  if (post.status !== "published") return false
  if (!post.publishedAt) return true
  return new Date(post.publishedAt).getTime() <= Date.now()
}

function ogImageFor(post: PostRow) {
  const params = new URLSearchParams({
    eyebrow: post.category || "Blog",
    title: post.title,
    subtitle: (post.excerpt || "").slice(0, 140),
  })
  return `${BASE}/api/og?${params.toString()}`
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const post = (await dbGetPostBySlugAny(slug)) as PostRow | null

  // Hide non-live posts from anyone without an admin session — return the same
  // generic "not found" metadata a public visitor would see for a missing post.
  if (!post) return { title: "Post Not Found | sightseeing.lu" }
  if (!isPostLive(post)) {
    const isAdmin = !!(await getSession())
    if (!isAdmin) return { title: "Post Not Found | sightseeing.lu" }
    // Admin preview: never let drafts/scheduled posts be indexed.
    return {
      title: `[Preview] ${post.title} | sightseeing.lu`,
      robots: { index: false, follow: false },
    }
  }

  const title = post.seoTitle || `${post.title} | sightseeing.lu`
  const description = post.seoDescription || post.excerpt
  const ogImage = ogImageFor(post)

  const locale = await getRequestLocale()
  const routePath = `/blog/${post.slug}`
  const tr = await translateMeta(locale, { title, description })

  return {
    title: tr.title ?? title,
    description: tr.description ?? description,
    alternates: buildAlternates(routePath, locale, BASE),
    openGraph: {
      type: "article",
      title: tr.title ?? post.title,
      description: tr.description ?? description,
      url: `${BASE}${addLocale(routePath, locale)}`,
      locale: LOCALE_OG[locale],
      images: [{ url: ogImage, width: 1200, height: 630, alt: post.title }],
      publishedTime: post.publishedAt ?? undefined,
      modifiedTime: post.updated_at ? new Date(post.updated_at).toISOString() : undefined,
      authors: post.author ? [post.author] : undefined,
      tags: post.tags ?? undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: tr.title ?? post.title,
      description: tr.description ?? description,
      images: [ogImage],
    },
  }
}

export default async function BlogPostPage({ params }: Props) {
  const { slug } = await params
  const post = (await dbGetPostBySlugAny(slug)) as PostRow | null

  if (!post) notFound()

  // Gate: drafts and future-scheduled posts are hidden from the public. Only a
  // logged-in admin may preview them via the direct URL.
  const live = isPostLive(post)
  const isAdmin = live ? false : !!(await getSession())
  if (!live && !isAdmin) notFound()

  const scheduled = post.status === "published" && !live
  const previewLabel = scheduled
    ? `Scheduled — goes live ${post.publishedAt ? new Date(post.publishedAt).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "soon"}`
    : "Draft — not visible to the public"

  // Body is stored as rich-text HTML (Tiptap RichTextEditor, same as trip
  // descriptions). Legacy posts and AI output may still be Markdown, so convert
  // those on the fly. Always sanitize before injecting — admin-authored content
  // is trusted-ish but the sanitizer also turns AI Markdown links into real,
  // safe <a> tags (relative /trip/<id> links allowed).
  let rawHtml = looksLikeHtml(post.body) ? post.body : markdownToHtml(post.body)
  // Normalize in-body trip links to the trip's canonical slug URL
  // (/trip/<slug>) instead of the raw Palisis id (/trip/tcms_5), and repair any
  // hrefs mangled by the legacy Markdown converter. Run this BEFORE sanitize so
  // a malformed href (e.g. /trip/tcms<em>5) is still recoverable — sanitize then
  // runs as the final XSS gate and re-validates the rewritten /trip/<slug> href.
  // Cheap (~18 published trips); fail-soft so a DB hiccup never breaks the article.
  if (rawHtml.includes("/trip/")) {
    try {
      const tripRows = (await dbListTrips({ publicOnly: true })) as unknown as TripSlugRef[]
      rawHtml = rewriteTripLinksToSlugs(rawHtml, buildTripSlugMap(tripRows))
    } catch (e) {
      console.error(`[blog/${slug}] trip-link slug normalization failed:`, e)
    }
  }
  // The post title is the page's only H1; a body H1 (legacy/AI content) would
  // otherwise be stripped to unstyled text by the sanitizer — keep it as an H2.
  const bodyHtml = sanitizeRichText(demoteH1(rawHtml))

  const canonical = `${BASE}/blog/${post.slug}`
  const datePublished = post.publishedAt ?? (post.created_at ? new Date(post.created_at).toISOString() : null)
  const dateModified = post.updated_at ? new Date(post.updated_at).toISOString() : datePublished
  const imageUrl = post.image
    ? post.image.startsWith("/") ? `${BASE}${post.image}` : post.image
    : `${BASE}/images/hero-luxembourg.jpg`
  const ogImage = ogImageFor(post)

  // Article + BreadcrumbList JSON-LD. Author is modelled as a Person; if you
  // later add real author profiles in the admin, swap to a stable @id linking
  // to a Person page.
  const articleLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.excerpt,
    image: [ogImage, imageUrl],
    datePublished: datePublished ?? undefined,
    dateModified: dateModified ?? undefined,
    author: {
      "@type": "Person",
      name: post.author || "sightseeing.lu Editorial",
    },
    publisher: {
      "@type": "Organization",
      name: "sightseeing.lu",
      logo: { "@type": "ImageObject", url: `${BASE}/icon.png` },
    },
    mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
    articleSection: post.category,
    keywords: (post.tags ?? []).join(", "),
    inLanguage: "en",
    url: canonical,
  }

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: BASE },
      { "@type": "ListItem", position: 2, name: "Blog", item: `${BASE}/blog` },
      { "@type": "ListItem", position: 3, name: post.title, item: canonical },
    ],
  }

  const safeJsonLd = JSON.stringify([articleLd, breadcrumbLd])
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")

  return (
    <div className="min-h-screen bg-background">
      {live && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd }} />}
      <Navbar />

      {!live && isAdmin && (
        <div className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-amber-500 px-4 py-2 text-center text-xs font-semibold text-amber-950 shadow-md">
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span>Admin preview · {previewLabel}</span>
        </div>
      )}

      <section className="relative">
        <div className="absolute inset-0 h-72 lg:h-96">
          <AppImage
            src={post.image || "/images/hero-luxembourg.jpg"}
            alt={`${post.title} — ${post.category} article on sightseeing.lu`}
            fill
            className="object-cover"
            priority
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/40 to-background" />
        </div>
        <div data-no-edit className="relative mx-auto max-w-3xl px-4 pb-10 pt-32 lg:pt-44 lg:pb-14">
          <Link
            href="/blog"
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition-colors hover:bg-white/20"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to blog
          </Link>
          <span className="mt-4 inline-block rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">
            {post.category}
          </span>
          <h1 className="mt-3 text-2xl font-bold text-white lg:text-4xl leading-tight">{post.title}</h1>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-white/80">
            <span className="flex items-center gap-1.5"><User className="h-4 w-4" />{post.author}</span>
            {post.publishedAt && (
              <span className="flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                <time dateTime={post.publishedAt}>
                  {new Date(post.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
                </time>
              </span>
            )}
            <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" />{post.readTime || "5 min read"}</span>
          </div>
        </div>
      </section>

      <article className="mx-auto max-w-3xl px-4 py-10 lg:py-14">
        <p data-no-edit className="mb-6 text-lg leading-relaxed text-foreground font-medium">{post.excerpt}</p>
        <div
          data-no-edit
          className="prose prose-neutral max-w-none prose-a:text-primary prose-a:underline"
          dangerouslySetInnerHTML={{ __html: bodyHtml }}
        />

        {post.tags && post.tags.length > 0 && (
          <div data-no-edit className="mt-10 border-t border-border pt-6">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-3">Tags</p>
            <div className="flex flex-wrap gap-2">
              {post.tags.map((tag) => (
                <span key={tag} className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">{tag}</span>
              ))}
            </div>
          </div>
        )}

        <div className="mt-10 rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center">
          <h3 className="text-lg font-bold text-foreground">Ready to explore Luxembourg?</h3>
          <p className="mt-2 text-sm text-muted-foreground">Discover guided tours, local experiences, and hidden gems.</p>
          <Link href="/explore" className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90">
            Browse Experiences
          </Link>
        </div>
      </article>

      <SiteFooter />
    </div>
  )
}
