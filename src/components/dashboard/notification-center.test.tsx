// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@/lib/notifications";
import { NotificationCenter } from "./notification-center";

describe("NotificationCenter", () => {
  it("permite abrir o painel e desativar ou ativar as notificações", async () => {
    const onChange = vi.fn();
    const onRequestPermission = vi.fn().mockResolvedValue("granted");
    const onTestNotification = vi.fn();

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <NotificationCenter
          preferences={DEFAULT_NOTIFICATION_PREFERENCES}
          permission="granted"
          onChange={onChange}
          onRequestPermission={onRequestPermission}
          onTestNotification={onTestNotification}
        />,
      );
    });

    const trigger = container.querySelector(
      'button[aria-label="Notificações ativas"]',
    ) as HTMLButtonElement;
    expect(trigger).toBeTruthy();

    await act(async () => {
      trigger.click();
    });

    const masterSwitch = document.getElementById("notif-master-switch") as HTMLButtonElement;
    expect(masterSwitch).toBeTruthy();
    expect(masterSwitch.getAttribute("aria-checked")).toBe("true");

    const notificationPanel = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(notificationPanel.className).toContain("max-md:fixed");
    expect(notificationPanel.className).toContain("max-md:right-2");
    expect(notificationPanel.className).toContain("max-md:top-[3.5rem]");
    expect(notificationPanel.className).toContain("max-md:w-[min(21.5rem,calc(100vw-1rem))]");
    expect(notificationPanel.className).toContain("max-md:max-h-[calc(100dvh-4rem)]");
    expect(notificationPanel.className).toContain("max-md:overflow-y-auto");

    // Desativa notificações
    await act(async () => {
      masterSwitch.click();
    });
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      enabled: false,
    });

    // Renderiza como desativado e reativa solicitando permissão quando "default"
    await act(async () => {
      root.render(
        <NotificationCenter
          preferences={{ ...DEFAULT_NOTIFICATION_PREFERENCES, enabled: false }}
          permission="default"
          onChange={onChange}
          onRequestPermission={onRequestPermission}
          onTestNotification={onTestNotification}
        />,
      );
    });

    const disabledTrigger = container.querySelector(
      'button[aria-label="Notificações desativadas"]',
    );
    expect(disabledTrigger).toBeTruthy();

    const masterSwitchOff = document.getElementById("notif-master-switch") as HTMLButtonElement;
    expect(masterSwitchOff.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      masterSwitchOff.click();
    });

    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      enabled: true,
    });
    expect(onRequestPermission).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
