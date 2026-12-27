import { test, expect } from "@playwright/test";
import { withInbox, withUndoSend, MESSAGE } from "./helpers";

const NEWSLETTER = `<html><head><style>.titre{font-size:40px;font-weight:700}</style></head>
<body bgcolor="#0f1420"><table width="600" cellpadding="0" cellspacing="0" style="background-color:#0f1420">
<tr><td style="color:#fff;padding:24px">Pour visualiser correctement cette lettre d'information, cliquez ici</td></tr>
<tr><td><img src="https://img.exemple.fr/la-rochelle.jpg" width="600" height="300" alt="La Rochelle"></td></tr>
<tr><td class="titre" style="color:#fff;padding:24px">Mon carnet de voyage</td></tr>
</table></body></html>`;

const NEWSLETTER_MESSAGE = {
  ...MESSAGE,
  payload: {
    ...MESSAGE.payload,
    mimeType: "text/html",
    body: { size: NEWSLETTER.length, data: Buffer.from(NEWSLETTER, "utf8").toString("base64url") },
  },
};

test.describe("06 — mail", () => {
  test("composeur plein écran, erreur inline sans destinataire", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });

    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "Nouveau message" });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    const viewport = page.viewportSize();
    expect(box?.width).toBe(viewport?.width);
    expect(box?.height).toBe(viewport?.height);

    await page.getByLabel("Objet").fill("Point");
    // Sans destinataire le bouton est inerte ; le raccourci, lui, explique pourquoi rien ne part.
    await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeDisabled();
    await page.keyboard.press("Control+Enter");
    await expect(dialog.getByRole("alert")).toContainText("destinataire");
    await expect(page.getByLabel("À", { exact: true })).toBeFocused();
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/compose-alert.png` });
  });

  test("destinataire : autocomplétion par nom et par ma propre adresse, Ctrl+Entrée envoie", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "Nouveau message" });

    await page.getByLabel("Objet").fill("Point");
    await page.keyboard.press("Control+Enter");
    await expect(dialog.getByRole("alert")).toContainText("destinataire");

    const to = page.getByLabel("À", { exact: true });
    await to.fill("alic");
    await expect(page.getByRole("option", { name: /Alice Dupont/ })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "Retirer alice@exemple.fr" })).toBeVisible();
    await expect(to).toHaveValue("");

    await to.fill("moi@");
    await page.getByRole("option", { name: /moi@exemple\.fr/ }).click();
    await expect(dialog.getByRole("button", { name: "Retirer moi@exemple.fr" })).toBeVisible();
    await expect(page.getByRole("listbox", { name: "Suggestions de destinataires" })).toHaveCount(0);
  });

  test("archiver un fil (e) affiche la pastille Annuler, cliquer dessus le restaure", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });

    await page.keyboard.press("j");
    await page.keyboard.press("e");

    const undoButton = page.getByRole("button", { name: /Annuler/ });
    await expect(undoButton).toBeVisible();
    await expect(page.getByText("Compte rendu réunion")).toHaveCount(0);

    await undoButton.click();
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible();
  });

  test("la pastille Annuler reste tant qu'on la survole", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("j");
    await page.keyboard.press("e");
    const undoButton = page.getByRole("button", { name: /Annuler : / });
    await undoButton.hover();
    await page.waitForTimeout(7_000);
    await expect(undoButton).toBeVisible();
  });

  test("Cc/Cci autocomplétés ; annuler l'envoi rouvre le composeur avec pièces jointes, l'envoi porte l'en-tête Bcc", async ({ page }) => {
    await withInbox(page);
    await withUndoSend(page);
    let raw = "";
    await page.route("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", async (route) => {
      raw = Buffer.from((route.request().postDataJSON() as { raw: string }).raw, "base64url").toString("utf8");
      await route.fulfill({ json: { id: "sent1", threadId: "t9" } });
    });
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "Nouveau message" });
    await page.getByLabel("À", { exact: true }).fill("bob@exemple.fr");
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Cc Cci" }).click();
    await page.getByLabel("Cc", { exact: true }).fill("alic");
    await page.getByRole("option", { name: /Alice Dupont/ }).click();
    await expect(dialog.getByRole("button", { name: "Retirer alice@exemple.fr" })).toBeVisible();
    await page.getByLabel("Cci", { exact: true }).fill("carol@exemple.fr");
    await page.getByLabel("Objet").fill("Point budget");
    await dialog.locator('input[type="file"]:not([accept])').setInputFiles({
      name: "budget.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 budget"),
    });
    await expect(dialog.getByText("budget.pdf")).toBeVisible();
    await dialog.getByRole("button", { name: "Envoyer", exact: true }).click();

    await page.getByRole("button", { name: "Annuler l'envoi" }).click();
    await expect(dialog).toBeVisible();
    await expect(page.getByLabel("Objet")).toHaveValue("Point budget");
    await expect(dialog.getByRole("button", { name: "Retirer carol@exemple.fr" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Retirer alice@exemple.fr" })).toBeVisible();
    await expect(dialog.getByText("budget.pdf")).toBeVisible();

    await dialog.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect.poll(() => raw, { timeout: 30_000 }).toContain("Bcc: carol@exemple.fr");
    expect(raw).toContain("Cc: alice@exemple.fr");
    expect(raw).toContain("budget.pdf");
  });

  test("réponse : Cc ajouté en pastille, rendu après « Annuler l'envoi », porté par l'en-tête Cc", async ({ page }) => {
    await withInbox(page);
    await withUndoSend(page);
    let raw = "";
    await page.route("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", async (route) => {
      raw = Buffer.from((route.request().postDataJSON() as { raw: string }).raw, "base64url").toString("utf8");
      await route.fulfill({ json: { id: "sent1", threadId: "t1" } });
    });
    await page.goto("/mail");
    await page.getByText("Compte rendu réunion").first().click();
    // Bureau : le composeur de réponse est replié en barre d'actions tant qu'on n'a rien écrit.
    await page.getByRole("toolbar", { name: "Répondre au fil" }).getByRole("button", { name: /^Répondre/ }).first().click();
    const reply = page.getByPlaceholder(/Répondre à/);
    await reply.fill("Merci, je transmets.");
    // La ligne « À : … » déplie De / À / Cc ; le focus part sur À.
    await page.getByRole("button", { name: "Modifier l'expéditeur et les destinataires" }).click();
    const cc = page.getByLabel("Cc", { exact: true });
    await cc.fill("carol@exemple.fr");
    await page.keyboard.press("Enter");
    const pill = page.getByRole("button", { name: "Retirer carol@exemple.fr" });
    await expect(pill).toBeVisible();
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/reply-cc.png` });
    await page.getByRole("button", { name: "Envoyer", exact: true }).click();

    await page.getByRole("button", { name: "Annuler l'envoi" }).click();
    await expect(pill).toBeVisible();
    await expect(reply).toHaveValue("Merci, je transmets.");

    await page.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect.poll(() => raw, { timeout: 30_000 }).toContain("Cc: carol@exemple.fr");
    await expect(pill).toHaveCount(0);
  });

  test("en-tête du fil réduit à Todo · Étoile · Fait · Reporter · Supprimer · Plus ; d archive comme e", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await page.getByText("Compte rendu réunion").first().click();

    const triage = page.getByRole("group", { name: "Triage du fil" });
    await expect(triage.getByRole("button", { name: "Fait" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Plus d'actions" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Marquer comme fait" })).toHaveCount(0);
    await expect(triage.getByRole("button", { name: "Supprimer (corbeille)" })).toBeVisible();
    await page.locator('button[aria-label="Mettre une étoile"][aria-pressed="false"]').click();
    const unstar = page.locator('button[aria-label="Retirer l\'étoile"][aria-pressed="true"]');
    await expect(unstar).toBeVisible();
    // Un fil étoilé se range dans le groupe replié « Étoilés » : on retire l'étoile pour que j l'atteigne.
    await unstar.click();
    await expect(unstar).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(triage).toHaveCount(0);
    await page.keyboard.press("j");
    await page.keyboard.press("d");
    await expect(page.getByRole("button", { name: /Annuler/ })).toBeVisible();
    await expect(page.getByText("Compte rendu réunion")).toHaveCount(0);
  });

  test("un label créé depuis le fil regroupe la liste sans rechargement", async ({ page }) => {
    await withInbox(page);
    await page.route("https://gmail.googleapis.com/gmail/v1/users/me/labels", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ json: { id: "Label_pt", name: "Portugal", type: "user" } })
        : route.fallback(),
    );
    await page.goto("/mail");
    await page.getByText("Compte rendu réunion").first().click();

    await page.getByRole("button", { name: "Ajouter un label (touche l)" }).click();
    await page.getByRole("dialog", { name: "Ajouter un label" }).getByRole("textbox").fill("Portugal");
    await page.keyboard.press("Enter");

    await expect(page.getByRole("listbox", { name: "Boîte mail" }).getByText("Portugal")).toBeVisible();
  });

  test("hiérarchie calme : / focalise la recherche, capture dans le menu Plus", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });

    await page.keyboard.press("/");
    await expect(page.getByLabel("Rechercher dans les emails")).toBeFocused();
    await page.keyboard.press("Escape");

    await page.getByRole("banner").getByRole("button", { name: "Nouveau message" }).click();
    await expect(page.getByRole("dialog", { name: "Nouveau message" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Nouveau message" })).toHaveCount(0);

    await page.getByText("Compte rendu réunion").first().click();
    await expect(page.getByText("Capturer :")).toHaveCount(0);
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await expect(page.getByRole("button", { name: "Capturer en note" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Capturer dans une base" })).toBeVisible();
    const more = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Capturer en note" }) });
    await more.getByRole("button", { name: "Capturer en note" }).focus();
    await page.keyboard.press("Home");
    await expect(more.getByRole("button", { name: "Marquer comme non lu" })).toBeFocused();
  });

  test("clavier : . ouvre le menu de la ligne, flèches + Entrée, heures sans AM/PM", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("listbox", { name: "Boîte mail" })).not.toContainText(/\b(AM|PM)\b/);

    await page.keyboard.press("j");
    await page.keyboard.press(".");
    const menu = page.getByRole("menu", { name: "Actions de l'email" });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByRole("menuitem", { name: "Supprimer" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await page.keyboard.press(".");
    await menu.getByRole("menuitem", { name: "Fait" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /Annuler/ })).toBeVisible();
    await expect(page.getByText("Compte rendu réunion")).toHaveCount(0);
  });

  test("onglets Inbox / Todo : sémantique tab, flèches pour changer de vue", async ({ page }) => {
    await withInbox(page);
    await page.goto("/mail");
    await expect(page.getByText("Compte rendu réunion").first()).toBeVisible({ timeout: 20_000 });
    const inbox = page.getByRole("tab", { name: /Inbox/ });
    await expect(inbox).toHaveAttribute("aria-selected", "true");
    await inbox.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /Todo/ })).toHaveAttribute("aria-selected", "true");
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/tabs.png` });
  });

  test("le message se copie depuis sa bulle", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await withInbox(page);
    await page.goto("/mail");
    await page.getByText("Compte rendu réunion").first().click();
    await page.getByRole("button", { name: "Copier le message" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Voici le compte rendu");
  });

  test.describe("mobile", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("le FAB ouvre le composeur, sans débordement horizontal", async ({ page }) => {
      await withInbox(page);
      await page.goto("/mail");
      await page.getByRole("button", { name: "Nouveau message" }).last().click();
      await expect(page.getByRole("dialog", { name: "Nouveau message" })).toBeVisible();
      await page.getByLabel("À", { exact: true }).fill("bob@exemple.fr");
      await page.keyboard.press("Enter");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/compose-mobile.png` });
    });

    test("un gabarit newsletter tient dans la largeur, images affichées par défaut", async ({ page }) => {
      await withInbox(page, [NEWSLETTER_MESSAGE]);
      const imageLoads: string[] = [];
      await page.route("https://img.exemple.fr/**", (route) => {
        imageLoads.push(route.request().url());
        return route.fulfill({ status: 404, body: "" });
      });
      await page.goto("/mail");
      await page.getByText("Compte rendu réunion").first().click();

      const frameEl = page.locator('iframe[title="Contenu du message"]');
      await expect(frameEl).toBeVisible();
      const frame = page.frameLocator('iframe[title="Contenu du message"]');
      await expect(frame.getByText("Mon carnet de voyage")).toBeVisible();
      await expect(frame.locator(".titre")).toHaveCSS("font-size", "40px");

      const box = await frameEl.boundingBox();
      const viewport = page.viewportSize();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width);
      const scale = await frameEl.evaluate((el) => {
        const root = (el as HTMLIFrameElement).contentDocument!.getElementById("sn-root")!;
        return root.getBoundingClientRect().width / (el as HTMLIFrameElement).clientWidth;
      });
      expect(scale).toBeLessThanOrEqual(1.01);
      expect(box!.height).toBeGreaterThan(100);
      await expect.poll(() => imageLoads.length).toBeGreaterThan(0);
      await expect(page.getByText("Images masquées")).toHaveCount(0);
      if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/newsletter-mobile.png` });
    });

    test("fil ouvert : actions au pouce à la place de la nav, sujet en titre", async ({ page }) => {
      await withInbox(page);
      await page.goto("/mail");
      const nav = page.getByRole("navigation", { name: "Navigation principale" });
      await expect(nav).toBeVisible();

      // Liste tactile : pas d'actions au survol (glissement et appui long à la place).
      await expect(page.getByRole("button", { name: "Mettre une étoile" })).toHaveCount(0);

      await page.getByText("Compte rendu réunion").first().click();
      const triage = page.getByRole("group", { name: "Triage du fil" });
      await expect(triage.getByRole("button", { name: "Fait" })).toBeVisible();
      await expect(nav).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Répondre", exact: true })).toBeVisible();

      const box = await triage.getByRole("button", { name: "Fait" }).boundingBox();
      expect(box!.y).toBeGreaterThan(page.viewportSize()!.height / 2);
      await expect(page.getByRole("button", { name: "Plus d'actions" })).toHaveCount(1);
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await expect(page.getByRole("button", { name: "Capturer en note" })).toBeVisible();
      await page.keyboard.press("Escape");
      if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/thread-mobile.png` });
      await expect(page.getByRole("banner").getByText("Compte rendu réunion")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      await page.getByRole("button", { name: "Retour" }).click();
      await expect(nav).toBeVisible();
    });

    test("mail à soi-même : actions au pouce, Cc en réponse sans débordement", async ({ page }) => {
      await withInbox(page, [
        {
          ...MESSAGE,
          labelIds: ["INBOX", "SENT"],
          payload: {
            ...MESSAGE.payload,
            headers: MESSAGE.payload.headers.map((h) =>
              h.name === "From" ? { name: "From", value: "moi@exemple.fr" } : h,
            ),
          },
        },
      ]);
      await page.goto("/mail");
      await page.getByText("Compte rendu réunion").first().click();
      const triage = page.getByRole("group", { name: "Triage du fil" });
      await expect(triage.getByRole("button", { name: "Fait" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Répondre", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Plus d'actions" })).toHaveCount(1);

      await page.getByPlaceholder(/Répondre à/).tap();
      const ccButton = page.getByRole("button", { name: "Modifier l'expéditeur et les destinataires" });
      const box = await ccButton.boundingBox();
      expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(32);
      await ccButton.tap();
      await expect(page.getByLabel("Cc", { exact: true })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/reply-cc-mobile.png` });
    });

    test("le retour système ferme le fil au lieu de quitter /mail", async ({ page }) => {
      await withInbox(page);
      await page.goto("/notes");
      await page.goto("/mail");
      const copy = page.getByRole("button", { name: "Copier le message" });

      await page.getByText("Compte rendu réunion").first().click();
      await expect(copy).toBeVisible();
      await page.goBack();
      await expect(copy).toBeHidden();
      await expect(page).toHaveURL(/\/mail$/);

      await page.getByText("Compte rendu réunion").first().click();
      await expect(copy).toBeVisible();
      await page.getByRole("button", { name: "Retour" }).click();
      await expect(copy).toBeHidden();
      // La flèche du haut retire l'entrée : le retour suivant quitte bien /mail.
      await page.goBack();
      await expect(page).toHaveURL(/\/notes/);
    });
  });
});
