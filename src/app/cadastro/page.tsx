import type { Metadata } from "next";
import { EmailAuthScreen } from "@/components/auth/email-auth-screen";

export const metadata: Metadata = {
  title: "Criar conta",
  description:
    "Crie sua conta e organização no Customer Conversations usando apenas seu endereço de e-mail.",
};

export default function CadastroPage() {
  return <EmailAuthScreen mode="signup" />;
}
