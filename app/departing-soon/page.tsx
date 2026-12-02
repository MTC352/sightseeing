import { Navbar } from "@/components/site-navbar"
import { SiteFooter } from "@/components/site-footer"
import { DepartingSoonPageClient } from "./departing-soon-client"
import type { Metadata } from "next"
import { localizedAlternates } from "@/lib/i18n/metadata"

export const dynamic = "force-dynamic"

const metadata: Metadata = {
  title: "Departing Soon | sightseeing.lu",
  description:
    "Experiences departing today across Luxembourg — book your spot on the next available departure before it fills up.",
}

export async function generateMetadata(): Promise<Metadata> {
  return { ...metadata, alternates: await localizedAlternates("/departing-soon") }
}

export default function DepartingSoonPage() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <DepartingSoonPageClient />
      <SiteFooter />
    </div>
  )
}
