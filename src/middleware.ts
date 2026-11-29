import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isProtectedPath } from "@/lib/auth-paths";

/**
 * A convenience redirect only: it checks that a session cookie exists, nothing more. The real
 * check (session in Redis, user status, permission matrix) runs on the server in the guards,
 * for every API route and every data load.
 */
export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (!isProtectedPath(pathname)) return NextResponse.next();

  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (session !== undefined && session !== "") return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};