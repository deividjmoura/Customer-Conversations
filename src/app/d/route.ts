import { NextResponse, type NextRequest } from "next/server";

/**
 * Compatibility alias for old dashboard bookmarks. The middleware still
 * enforces authentication before this route can redirect an authenticated
 * visitor to the current canonical dashboard path.
 */
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/dashboard", request.url), 307);
}
