import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "prepcrew_session";

const PROTECTED_PATHS = ["/dashboard", "/drill", "/interview", "/resume"];

/**
 * Bounce visitors who have no session cookie away from the app pages.
 *
 * This is a UX guard only: it checks that a session cookie *exists* so people
 * do not land on a broken dashboard. The real authorisation happens in the API
 * routes, where the cookie is HMAC-verified and every record is checked against
 * the caller's user id.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const isProtected = PROTECTED_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!isProtected) return NextResponse.next();

  if (req.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = "/";
  url.search = "";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/dashboard/:path*", "/drill/:path*", "/interview/:path*", "/resume/:path*"],
};
