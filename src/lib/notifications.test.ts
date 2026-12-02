import { describe, expect, it } from "vitest";
import {
  BASE_DOCUMENT_TITLE,
  DEFAULT_NOTIFICATION_PREFERENCES,
  createSeenMessageTracker,
  evaluateInboundNotification,
  formatDocumentTitleWithUnread,
  formatNotificationBody,
  parseNotificationPreferences,
} from "./notifications";

describe("notifications", () => {
  describe("parseNotificationPreferences", () => {
    it("retorna padrões seguros quando vazio ou JSON inválido", () => {
      expect(parseNotificationPreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
      expect(parseNotificationPreferences("")).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
      expect(parseNotificationPreferences("{quebrado")).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    });

    it("preserva escolhas salvas de ativar/desativar e opções granulares", () => {
      const raw = JSON.stringify({
        enabled: false,
        desktop: true,
        sound: false,
        showPreview: false,
      });
      expect(parseNotificationPreferences(raw)).toEqual({
        enabled: false,
        desktop: true,
        sound: false,
        showPreview: false,
      });
    });
  });

  describe("evaluateInboundNotification", () => {
    it("dispara alerta desktop e som quando o usuário está fora da tela e tudo está ativo", () => {
      const result = evaluateInboundNotification({
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
        permission: "granted",
        message: { direction: "inbound", source: "live", conversation_id: "conv-1" },
        isOutOfScreen: true,
        visibleConversationIds: ["conv-1"],
      });
      expect(result).toEqual({ shouldShowDesktop: true, shouldPlaySound: true });
    });

    it("não dispara nada quando as notificações estão desativadas pelo usuário", () => {
      const result = evaluateInboundNotification({
        preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES, enabled: false },
        permission: "granted",
        message: { direction: "inbound", source: "live", conversation_id: "conv-1" },
        isOutOfScreen: true,
        visibleConversationIds: [],
      });
      expect(result).toEqual({ shouldShowDesktop: false, shouldPlaySound: false });
    });

    it("ignora mensagens enviadas pela própria equipe (outbound) e sincronização de histórico", () => {
      expect(
        evaluateInboundNotification({
          preferences: DEFAULT_NOTIFICATION_PREFERENCES,
          permission: "granted",
          message: { direction: "outbound", source: "live", conversation_id: "conv-1" },
          isOutOfScreen: true,
          visibleConversationIds: [],
        }),
      ).toEqual({ shouldShowDesktop: false, shouldPlaySound: false });

      expect(
        evaluateInboundNotification({
          preferences: DEFAULT_NOTIFICATION_PREFERENCES,
          permission: "granted",
          message: { direction: "inbound", source: "history", conversation_id: "conv-1" },
          isOutOfScreen: true,
          visibleConversationIds: [],
        }),
      ).toEqual({ shouldShowDesktop: false, shouldPlaySound: false });
    });

    it("quando na tela olhando outra conversa, toca som sem abrir popup do SO", () => {
      const result = evaluateInboundNotification({
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
        permission: "granted",
        message: { direction: "inbound", source: "live", conversation_id: "conv-2" },
        isOutOfScreen: false,
        visibleConversationIds: ["conv-1"],
      });
      expect(result).toEqual({ shouldShowDesktop: false, shouldPlaySound: true });
    });

    it("quando na tela olhando a própria conversa aberta, não interrompe com som nem popup", () => {
      const result = evaluateInboundNotification({
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
        permission: "granted",
        message: { direction: "inbound", source: "live", conversation_id: "conv-1" },
        isOutOfScreen: false,
        visibleConversationIds: ["conv-1"],
      });
      expect(result).toEqual({ shouldShowDesktop: false, shouldPlaySound: false });
    });
  });

  describe("formatNotificationBody", () => {
    it("oculta o texto quando showPreview está desativado", () => {
      expect(
        formatNotificationBody({
          content: " Segredo comercial ",
          messageType: "text",
          showPreview: false,
        }),
      ).toBe("Nova mensagem recebida");
    });

    it("formata anexos de áudio, imagem e texto longo com clareza", () => {
      expect(
        formatNotificationBody({
          content: null,
          messageType: "audio",
          showPreview: true,
        }),
      ).toBe("Áudio recebido");

      expect(
        formatNotificationBody({
          content: "Comprovante em anexo",
          messageType: "image",
          showPreview: true,
        }),
      ).toBe("Imagem: Comprovante em anexo");
    });
  });

  describe("formatDocumentTitleWithUnread", () => {
    it("adiciona contador estilo WhatsApp Web no título da aba somente quando ativo", () => {
      expect(formatDocumentTitleWithUnread(0, true)).toBe(BASE_DOCUMENT_TITLE);
      expect(formatDocumentTitleWithUnread(4, true)).toBe(`(4) ${BASE_DOCUMENT_TITLE}`);
      expect(formatDocumentTitleWithUnread(120, true)).toBe(`(99+) ${BASE_DOCUMENT_TITLE}`);
      expect(formatDocumentTitleWithUnread(4, false)).toBe(BASE_DOCUMENT_TITLE);
    });
  });

  describe("createSeenMessageTracker", () => {
    it("deduplica IDs repetidos e descarta os mais antigos acima do limite", () => {
      const tracker = createSeenMessageTracker(2);
      expect(tracker.markIfNew("m1")).toBe(true);
      expect(tracker.markIfNew("m1")).toBe(false);
      expect(tracker.markIfNew("m2")).toBe(true);
      expect(tracker.markIfNew("m3")).toBe(true);
      expect(tracker.has("m1")).toBe(false);
      expect(tracker.has("m3")).toBe(true);
    });
  });
});
