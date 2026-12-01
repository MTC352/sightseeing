import { requirePermission } from "@/lib/auth-server"
import { loadSiteKeyphrases } from "@/lib/seo/site-keyphrases"

export const dynamic = "force-dynamic"

/**
 * GET /api/admin/seo-keyphrases?tripId=…
 *
 * Search targets already claimed by OTHER published trips, categories and blog
 * posts — feeds the trip optimizer's "previously used keyphrase" check so the
 * widget scores exactly like the server does.
 */
export async function GET(request: Request) {
  try {
    await requirePermission("trips")
    const tripId = new URL(request.url).searchParams.get("tripId") ?? undefined
    const siteKeyphrases = await loadSiteKeyphrases({ excludeTripId: tripId })
    if (!siteKeyphrases) return Response.json({ error: "Failed to load keyphrases." }, { status: 500 })
    return Response.json({ siteKeyphrases })
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status === 401 || status === 403) {
      return Response.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status })
    }
    console.error("[seo-keyphrases] error:", err)
    return Response.json({ error: "Failed to load keyphrases." }, { status: 500 })
  }
}
