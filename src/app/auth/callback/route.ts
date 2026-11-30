import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function safeNextPath(path: string | null) {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return "/app/messages";
  return path;
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const type = requestUrl.searchParams.get("type");
  const next = safeNextPath(requestUrl.searchParams.get("next"));
  const supabase = await createServerSupabaseClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(new URL("/auth/staff/login?link=expired", requestUrl.origin));
  } else if (tokenHash && (type === "invite" || type === "recovery" || type === "email")) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return NextResponse.redirect(new URL("/auth/staff/login?link=expired", requestUrl.origin));
  } else {
    return NextResponse.redirect(new URL("/auth/staff/login?link=invalid", requestUrl.origin));
  }

  const destination = type === "invite" || type === "recovery" ? "/auth/staff/update-password" : next;
  return NextResponse.redirect(new URL(destination, requestUrl.origin));
}
