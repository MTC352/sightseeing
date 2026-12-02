import type { Metadata } from "next"
import { localizedAlternates } from "@/lib/i18n/metadata"

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sightseeing.lu"

const metadata: Metadata = {
  title: "AI Trip Planner",
  description: "Let our AI plan your perfect Luxembourg day. Get personalised recommendations for tours, activities, and experiences based on your preferences and the weather.",
  openGraph: {
    title: "AI Trip Planner | sightseeing.lu",
    description: "Let our AI plan your perfect Luxembourg day with personalised recommendations.",
    url: `${BASE}/planner`,
  },
}

export async function generateMetadata(): Promise<Metadata> {
  return { ...metadata, alternates: await localizedAlternates("/planner") }
}

export default function PlannerLayout({ children }: { children: React.ReactNode }) {
  return children
}
