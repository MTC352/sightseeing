import type { Metadata } from "next"
import { localizedAlternates } from "@/lib/i18n/metadata"
import { Navbar } from "@/components/site-navbar"
import { SiteFooter } from "@/components/site-footer"
import { Radio } from "lucide-react"
import { LiveTrackingMaps } from "@/components/live-tracking-maps"
import { dbGetPageBySlug } from "@/lib/db/queries"
import { EditableBox } from "@/components/editable-layout"

// DB-backed static route — must stay dynamic or the deploy build tries to
// prerender it without a reachable database.
export const dynamic = "force-dynamic"

const metadata: Metadata = {
  title: "Live Tracking | sightseeing.lu",
  description:
    "Track our Luxembourg sightseeing bus and train tours in real time. Follow the live position of each tour on the map as it travels its route.",
}

export async function generateMetadata(): Promise<Metadata> {
  return { ...metadata, alternates: await localizedAlternates("/live-tracking") }
}

export default async function LiveTrackingPage() {
  // Admin-editable map embeds — managed at /admin/pages/live-tracking.
  let busEmbed: string | undefined
  let trainEmbed: string | undefined
  try {
    const page = (await dbGetPageBySlug("live-tracking")) as {
      content?: { busEmbed?: string; trainEmbed?: string }
    } | null
    busEmbed = page?.content?.busEmbed
    trainEmbed = page?.content?.trainEmbed
  } catch {
    /* fall back to the built-in default embeds */
  }
  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Hero */}
      <EditableBox boxId="live-tracking/hero" label="Hero" as="section" className="border-b border-border bg-card">
        <div className="mx-auto max-w-7xl px-4 py-12 lg:px-8 lg:py-16">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-primary" />
            <p className="text-sm font-semibold text-primary">Live Tracking</p>
          </div>
          <h1 className="mt-2 text-3xl font-bold text-foreground lg:text-4xl">
            Track our tours in real time
          </h1>
          <p className="mt-3 max-w-2xl text-sm text-muted-foreground lg:text-base">
            Follow the live position of our sightseeing bus and train tours as they travel their
            routes around Luxembourg on the interactive maps below.
          </p>
        </div>
      </EditableBox>

      {/* Maps */}
      <main className="mx-auto max-w-7xl px-4 py-12 lg:px-8">
        <LiveTrackingMaps busEmbed={busEmbed} trainEmbed={trainEmbed} />
      </main>

      <SiteFooter />
    </div>
  )
}
