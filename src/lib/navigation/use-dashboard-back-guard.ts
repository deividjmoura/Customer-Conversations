"use client";

import { useEffect, useRef } from "react";

/**
 * Protege a tela principal do dashboard: o histórico interno do App Router
 * continua navegando normalmente; sair do dashboard pelo Voltar pede logout.
 */
export function useDashboardBackGuard(onExit: () => void) {
  const onExitRef = useRef(onExit);
  const dashboardUrlRef = useRef<string | null>(null);
  onExitRef.current = onExit;

  useEffect(() => {
    dashboardUrlRef.current = window.location.href;
    const handlePopState = () => {
      if (window.location.pathname === "/dashboard") {
        dashboardUrlRef.current = window.location.href;
        return;
      }

      const returnUrl = dashboardUrlRef.current ?? `${window.location.origin}/dashboard`;
      const currentState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      window.history.pushState(
        { ...currentState, __ccDashboardExitGuard: true },
        "",
        returnUrl,
      );
      onExitRef.current();
    };

    window.addEventListener("popstate", handlePopState, true);
    return () => window.removeEventListener("popstate", handlePopState, true);
  }, []);
}
