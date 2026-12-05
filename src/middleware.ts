import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { isPublicLegalPath } from "@/lib/legal/supplier";

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Rotas de API validam autenticação/CSRF por conta própria e retornam JSON
  // (401/403/503), evitando round-trip duplicado de Auth no middleware.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // Páginas públicas institucionais e jurídicas não dependem de estado de sessão.
  if (
    pathname === "/bem-vindo" ||
    pathname.startsWith("/bem-vindo/") ||
    isPublicLegalPath(pathname)
  ) {
    return NextResponse.next();
  }

  const { response, supabase, user } = await updateSession(request);

  // Modo demo: nenhuma proteção (dados fictícios).
  if (!supabase) return response;

  const isAuthScreen =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/cadastro" ||
    pathname.startsWith("/cadastro/");

  const isPublicRoute =
    isAuthScreen ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/");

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

  if (
    user &&
    (pathname === "/login" || pathname === "/cadastro") &&
    !request.nextUrl.searchParams.has("auth_error")
  ) {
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
