// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDashboardBackGuard } from "./use-dashboard-back-guard";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

function Harness({ onExit }: { onExit: () => void }) {
  useDashboardBackGuard(onExit);
  return <div>Dashboard</div>;
}

describe("useDashboardBackGuard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.history.replaceState({}, "", "/login");
    window.history.pushState({}, "", "/dashboard?conversation=two");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState({}, "", "/");
    vi.restoreAllMocks();
  });

  it("preserva Voltar/Avançar nas rotas internas do dashboard", () => {
    const onExit = vi.fn();
    act(() => root.render(<Harness onExit={onExit} />));

    window.history.pushState({}, "", "/dashboard?conversation=one");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: {} })));
    expect(onExit).not.toHaveBeenCalled();

    window.history.pushState({}, "", "/dashboard?conversation=two");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: {} })));
    expect(onExit).not.toHaveBeenCalled();
  });

  it("pede confirmação quando Voltar sair do dashboard e restaura a URL principal", () => {
    const onExit = vi.fn();
    act(() => root.render(<Harness onExit={onExit} />));

    window.history.pushState({}, "", "/login");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: {} })));

    expect(onExit).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/dashboard");
    expect(window.location.search).toBe("?conversation=two");
    expect(window.history.state.__ccDashboardExitGuard).toBe(true);
  });

  it("não intercepta cliques em links externos", () => {
    const onExit = vi.fn();
    act(() => root.render(<Harness onExit={onExit} />));
    const link = document.createElement("a");
    link.href = "https://example.com";
    document.body.append(link);
    act(() => link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(onExit).not.toHaveBeenCalled();
    link.remove();
  });
});
