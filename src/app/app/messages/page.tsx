import { redirect } from "next/navigation";
import { AppShell } from "@/app/app-shell";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MessagingWorkspace } from "./messaging-workspace";

export default async function MessagesPage() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/staff/login");

  const { data: profile } = await supabase
    .schema("identity")
    .from("staff_profiles")
    .select("id, role, status")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.status !== "active" || profile.role === "patient") {
    redirect("/auth/staff/login");
  }

  return (
    <AppShell active="Messages">
      <MessagingWorkspace currentUserId={user.id} />
    </AppShell>
  );
}

