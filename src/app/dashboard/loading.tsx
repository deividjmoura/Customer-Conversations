import { LoaderCircle } from "lucide-react";

export default function DashboardLoading() {
  return (
    <main
      aria-busy="true"
      aria-live="polite"
      className="min-h-dvh bg-bg px-4 py-6 text-ink sm:px-8 sm:py-10"
    >
      <div className="mx-auto flex min-h-[70dvh] max-w-7xl flex-col">
        <div className="flex items-center justify-center gap-3 rounded-xl border border-primary-border bg-primary-tint px-4 py-4 text-sm font-medium text-primary">
          <LoaderCircle className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
          <span>Carregando conversas, mensagens e dados da sua conta...</span>
        </div>
        <div className="mt-8 grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(250px,0.34fr)_minmax(0,1fr)]">
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="h-10 animate-pulse rounded-lg bg-surface-2" />
            {Array.from({ length: 7 }, (_, index) => (
              <div key={index} className="flex items-center gap-3 rounded-lg p-2">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-2" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-surface-2" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-surface-2" />
                </div>
              </div>
            ))}
          </div>
          <div className="hidden space-y-4 rounded-xl border border-line bg-surface p-6 md:block">
            <div className="h-12 animate-pulse rounded-lg bg-surface-2" />
            <div className="flex h-[45%] items-start">
              <div className="h-16 w-1/2 animate-pulse rounded-xl bg-surface-2" />
            </div>
            <div className="flex justify-end">
              <div className="h-16 w-2/5 animate-pulse rounded-xl bg-surface-2" />
            </div>
            <div className="h-14 animate-pulse rounded-lg bg-surface-2" />
          </div>
        </div>
      </div>
    </main>
  );
}
