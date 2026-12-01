import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function HomePage() {
  // Em modo "demo" o dashboard é público (dados fictícios).
  // Com Supabase, exigimos login.
  if (isSupabaseConfigured()) {
    redirect("/login");
  }
  redirect("/dashboard");
}
