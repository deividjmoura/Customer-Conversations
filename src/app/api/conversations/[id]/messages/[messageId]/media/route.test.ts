import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const mockCreateClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => mockCreateClient(),
}));

import { GET } from "./route";

const CONV_ID = "11111111-1111-4111-8111-111111111111";
const MSG_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "33333333-3333-4333-8333-333333333333";

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new Request(`http://localhost/api/conversations/${CONV_ID}/messages/${MSG_ID}/media`, {
    method: "GET",
    headers,
  }) as unknown as NextRequest;
}

describe("GET /api/conversations/[id]/messages/[messageId]/media", () => {
  beforeEach(() => {
    mockCreateClient.mockReset();
  });

  it("emite URL assinada temporária para mídia autorizada com cache-control: no-store", async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: "https://example.supabase.co/storage/v1/object/sign/whatsapp-media/signed" },
      error: null,
    });
    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  media_storage_path: `${ORG_ID}/${CONV_ID}/${MSG_ID}.webp`,
                  media_mime_type: "image/webp",
                  media_filename: "sticker.webp",
                  media_download_status: "ready",
                  media_is_gif: false,
                  revoked_at: null,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      storage: { from: vi.fn().mockReturnValue({ createSignedUrl }) },
    });

    const res = await GET(makeRequest({ "x-request-id": "req-media-ok" }), {
      params: Promise.resolve({ id: CONV_ID, messageId: MSG_ID }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBe("req-media-ok");
    const body = await res.json();
    expect(body.mimeType).toBe("image/webp");
    expect(body.expiresInSeconds).toBe(900);
  });

  it("bloqueia emissão de URL assinada (410) quando a mensagem foi apagada/revogada", async () => {
    const createSignedUrl = vi.fn();
    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  media_storage_path: `${ORG_ID}/${CONV_ID}/${MSG_ID}.jpg`,
                  media_mime_type: "image/jpeg",
                  media_filename: "photo.jpg",
                  media_download_status: "ready",
                  media_is_gif: false,
                  revoked_at: "2026-12-04T12:00:00.000Z",
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      storage: { from: vi.fn().mockReturnValue({ createSignedUrl }) },
    });

    const res = await GET(makeRequest(), {
      params: Promise.resolve({ id: CONV_ID, messageId: MSG_ID }),
    });
    expect(res.status).toBe(410);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("rejeita caminhos de storage malformados ou com path traversal (410)", async () => {
    const createSignedUrl = vi.fn();
    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  media_storage_path: `${ORG_ID}/../other-org/secret.pdf`,
                  media_mime_type: "application/pdf",
                  media_filename: "secret.pdf",
                  media_download_status: "ready",
                  media_is_gif: false,
                  revoked_at: null,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      storage: { from: vi.fn().mockReturnValue({ createSignedUrl }) },
    });

    const res = await GET(makeRequest(), {
      params: Promise.resolve({ id: CONV_ID, messageId: MSG_ID }),
    });
    expect(res.status).toBe(410);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });
});
