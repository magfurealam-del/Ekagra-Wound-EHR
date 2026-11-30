import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (process.env.MESSAGING_ONLY_DEPLOYMENT === "true") {
    const allowed = pathname === "/app/messages"
      || pathname === "/auth/staff/login"
      || pathname === "/auth/staff/reset-password"
      || pathname === "/auth/staff/update-password"
      || pathname === "/auth/callback";
    if (!allowed) return NextResponse.redirect(new URL("/app/messages", request.url));
    return updateSession(request);
  }
  if (pathname === "/app" || pathname.startsWith("/app/") || pathname === "/auth/staff/login") return updateSession(request);
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
