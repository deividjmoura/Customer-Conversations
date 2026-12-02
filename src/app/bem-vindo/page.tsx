import { isSupabaseConfigured } from "@/lib/supabase/config";
import { LandingView } from "@/components/marketing/landing-view";

export default function WelcomePage() {
  return <LandingView demoMode={!isSupabaseConfigured()} />;
}
