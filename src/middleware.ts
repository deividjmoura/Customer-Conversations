import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { isPublicLegalPath } from "@/lib/legal/supplier";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Cada Route Handler valida sua própria sessão/CSRF. Não execute getUser()
  // novamente no middleware: duas renovações concorrentes com o mesmo cookie
  // podem disputar a rotação do refresh token.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.next({ request });
  }

  const { response, supabase, user } = await updateSession(request);

  // Modo demo: nenhuma proteção (dados fictícios).
  if (!supabase) return response;

  const { search } = request.nextUrl;

  const isAuthScreen =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/cadastro" ||
    pathname.startsWith("/cadastro/");

  // Rotas públicas de autenticação, páginas jurídicas estáveis e apresentação (/bem-vindo).
  const isPublicRoute =
    isAuthScreen ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/bem-vindo" ||
    pathname.startsWith("/bem-vindo/") ||
    isPublicLegalPath(pathname);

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
