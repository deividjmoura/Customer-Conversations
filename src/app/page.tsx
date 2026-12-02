import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { LandingView } from "@/components/marketing/landing-view";

export default async function HomePage() {
  const configured = isSupabaseConfigured();

  // Com Supabase configurado: usuários já autenticados vão direto ao painel;
  // visitantes não autenticados são encaminhados pelo middleware para /login
  // (ou veem a landing caso a rota pública seja liberada).
  if (configured) {
    const supabase = await createClient();
    const {
      data: { user },
    } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

    if (user) {
      redirect("/dashboard");
    }
  }

  return <LandingView demoMode={!configured} />;
}
