import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  const { response, supabase, user } = await updateSession(request);

  // Modo demo: nenhuma proteção (dados fictícios).
  if (!supabase) return response;

  const { pathname, search } = request.nextUrl;

  // Rotas de API validam autenticação/CSRF por conta própria e retornam JSON (401/403/503),
  // nunca redirecionamentos HTML para /login.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return response;
  }

  // Rotas públicas de autenticação e página institucional (/bem-vindo).
  const isPublicRoute =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/bem-vindo" ||
    pathname.startsWith("/bem-vindo/");

  if (!user && !isPublicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/" && pathname !== "/dashboard") {
      url.searchParams.set("next", `${pathname}${search}`);
    } else if (pathname === "/dashboard" && search) {
      url.searchParams.set("next", `${pathname}${search}`);
    }
    return NextResponse.redirect(url);
  }

  if (user && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
