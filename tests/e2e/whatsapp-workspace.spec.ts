import { expect, test } from "@playwright/test";

for (const width of [375, 768, 1024, 1280, 1440]) {
  test(`workspace navigation, composer and context fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("cc-theme", "dark"));
    await page.goto("/dashboard");
    const inbox = page.getByRole("complementary", { name: "Caixa de conversas" });
    await expect(inbox).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Conexão WhatsApp" })).toBeVisible();
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await inbox.locator("article").first().locator("button").nth(1).click();
    await expect(page.getByRole("textbox", { name: "Rascunho de mensagem" })).toBeVisible();
    if (width < 768) await expect(inbox).toBeHidden();
    else await expect(inbox).toBeVisible();
    await page.getByRole("button", { name: "Abrir respostas rápidas", exact: true }).click();
    const replies = page.getByRole("dialog", { name: "Respostas rápidas", exact: true });
    await expect(replies).toBeVisible();
    const box = await replies.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await replies.locator("button").first().click();
    await expect(page.getByRole("textbox", { name: "Rascunho de mensagem" })).not.toHaveValue("");
    await page.getByRole("button", { name: "Pesquisar na conversa", exact: true }).click();
    await page.getByRole("searchbox", { name: "Pesquisar no histórico carregado" }).fill("no-match-unique-1234");
    await expect(page.getByRole("status").filter({ hasText: "Nenhuma mensagem encontrada" })).toBeVisible();
    await page.getByRole("button", { name: "Fechar pesquisa na conversa" }).click();
    const header = page.locator("main section header");
    await header.locator('button[aria-controls="customer-info-drawer"]').click();
    const context = page.getByRole("heading", { name: "Mídia, links e documentos" });
    await expect(context.filter({ visible: true })).toBeVisible();
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    const panel = width >= 1440 ? page.locator("#customer-info-panel-desktop") : page.locator("#customer-info-drawer > div").last();
    await expect.poll(async () => { const rect = await panel.boundingBox(); return Math.round(rect!.x + rect!.width); }).toBe(width);
    await page.screenshot({ animations: "disabled", path: `test-results/workspace-${width}.png`, fullPage: true });
  });
}

test("board remains available and settings retain browser appearance", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Abrir quadro de atendimento" }).click();
  for (const lane of ["Em aberto", "Pendentes", "Concluídas"]) await expect(page.getByRole("heading", { name: lane, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Conversas", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Caixa de conversas" })).toBeVisible();
  await page.getByRole("button", { name: "Configurações", exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Configurações", exact: true });
  await settings.getByRole("tab", { name: "Notificações e aparência", exact: true }).click();
  await settings.getByRole("radio", { name: "Fundo liso" }).check();
  await expect(page.locator('[data-wallpaper="plain"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator('[data-wallpaper="plain"]')).toHaveCount(1);
});


test("split and dock remain usable at 1600px without clipping actions", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/dashboard");
  const inbox = page.getByRole("complementary", { name: "Caixa de conversas" });
  await inbox.locator("article").nth(0).locator("button").nth(1).click();
  await inbox.locator("article").nth(1).locator("button").nth(1).click();
  await page.getByRole("button", { name: "Dividir visualização", exact: true }).first().click();
  await expect(page.getByRole("textbox", { name: "Rascunho de mensagem" })).toHaveCount(2);
  for (const menu of await page.getByRole("button", { name: "Menu da conversa", exact: true }).all()) {
    const box = await menu.boundingBox(); expect(box!.x + box!.width).toBeLessThanOrEqual(1600);
  }
  await page.getByRole("button", { name: "Menu da conversa", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Recolher para o dock", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Rascunho de mensagem" })).toHaveCount(1);
  await expect(page.getByRole("tablist", { name: "Conversas abertas" }).getByRole("tab")).toHaveCount(3);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 1600);
});

for (const theme of ["light", "dark", "system"] as const) {
  test(`uses supplied wallpaper for ${theme} and honors plain background`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript((choice) => localStorage.setItem("cc-theme", choice), theme);
    await page.goto("/dashboard");
    const inbox = page.getByRole("complementary", { name: "Caixa de conversas" });
    await expect(inbox.getByRole("button", { name: "Localizar conversa para novo atendimento" })).toHaveCount(0);
    await inbox.locator("article").first().locator("button").nth(1).click();
    const canvas = page.locator(".wa-chat-canvas");
    const expected = theme === "light" ? "conversations-light.png" : "conversations-dark.png";
    await expect.poll(() => canvas.evaluate((node) => getComputedStyle(node, "::before").backgroundImage)).toContain(expected);
    expect((await page.request.get(`/wallpapers/${expected}`)).ok()).toBe(true);
    await expect(page.getByRole("textbox", { name: "Rascunho de mensagem" })).toBeVisible();
    await page.screenshot({ animations: "disabled", path: `test-results/wallpaper-${theme}.png` });
    await page.getByRole("button", { name: "Ver mídia e documentos", exact: true }).click();
    const info = page.locator("#customer-info-panel-desktop");
    await expect(info.getByRole("button", { name: /Bloquear|Excluir|Exportar/ })).toHaveCount(0);
    await info.getByRole("button", { name: "Fechar informações" }).click();
    await page.getByRole("button", { name: "Configurações", exact: true }).first().click();
    const settings = page.getByRole("dialog", { name: "Configurações", exact: true });
    await settings.getByRole("tab", { name: "Notificações e aparência", exact: true }).click();
    await settings.getByRole("radio", { name: "Fundo liso" }).check();
    await page.keyboard.press("Escape");
    await expect.poll(() => canvas.evaluate((node) => getComputedStyle(node, "::before").opacity)).toBe("0");
    await page.emulateMedia({ colorScheme: "light" });
    const afterSwitch = theme === "system" || theme === "light" ? "conversations-light.png" : "conversations-dark.png";
    await expect.poll(() => canvas.evaluate((node) => getComputedStyle(node, "::before").backgroundImage)).toContain(afterSwitch);
  });
}
