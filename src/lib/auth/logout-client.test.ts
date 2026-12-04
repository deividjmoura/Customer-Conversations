import { describe, expect, it, vi } from "vitest";
import { requestServerLogout } from "./logout-client";

describe("requestServerLogout", () => {
  it("confirma logout somente após resposta HTTP bem-sucedida", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));

    await expect(requestServerLogout(fetcher)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledWith("/api/auth/logout", {
      method: "POST",
      cache: "no-store",
    });
  });

  it("não trata resposta HTTP de falha como logout concluído", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));

    await expect(requestServerLogout(fetcher)).rejects.toThrow("logout_failed");
  });

  it("propaga falha de rede para a interface manter a sessão", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network unavailable"));

    await expect(requestServerLogout(fetcher)).rejects.toThrow("network unavailable");
  });
});
