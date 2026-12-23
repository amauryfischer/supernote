import { test, expect, type Page } from "@playwright/test";
import { bootCloud, buildGmailBatchResponse, parseGmailBatchRequestBody } from "./helpers";

// Banc de captures jetable pour la refonte /mail : SHOTS=<dossier> pnpm exec playwright test zz-refonte
const SHOTS = process.env["SHOTS"];
const H = 3_600_000;
const NOW = Date.now();

interface Msg {
  from: string;
  ago: number;
  body: string;
  labels?: string[];
  to?: string;
}
interface Fil {
  id: string;
  subject: string;
  labels: string[];
  msgs: Msg[];
}

const MOI = "Moi <moi@exemple.fr>";
const FILS: Fil[] = [
  {
    id: "t01",
    subject: "PCS de Saint-Malo : validation du planning",
    labels: ["INBOX", "UNREAD"],
    msgs: [
      { from: MOI, ago: 30, body: "Bonjour Claire,\n\nCi-joint le planning proposé pour l'exercice.\n\nBien à vous" },
      {
        from: "Claire Morvan <claire.morvan@saint-malo.bzh>",
        ago: 26,
        body: "Bonjour,\n\nMerci, je regarde avec le DGS et je reviens vers vous.\n\nClaire",
      },
      { from: MOI, ago: 20, body: "Parfait, je reste disponible." },
      {
        from: "Claire Morvan <claire.morvan@saint-malo.bzh>",
        ago: 2,
        body: "Bonjour,\n\nLe DGS valide le planning, sous réserve de décaler l'exercice au 12 décembre.\nPouvez-vous confirmer votre disponibilité avant jeudi ?\n\nBien cordialement,\nClaire Morvan\nDirectrice des risques — Ville de Saint-Malo",
      },
    ],
  },
  {
    id: "t02",
    subject: "Devis licence 2027 — question sur le périmètre",
    labels: ["INBOX", "UNREAD"],
    msgs: [
      {
        from: "Julien Baret <j.baret@agglo-larochelle.fr>",
        ago: 5,
        body: "Bonjour,\n\nLe devis inclut-il les 28 communes ou seulement la ville centre ?\nNous passons en bureau communautaire lundi.\n\nJulien Baret",
      },
    ],
  },
  {
    id: "t03",
    subject: "Re: Atelier cartographie du 4 décembre",
    labels: ["INBOX", "Label_va"],
    msgs: [
      { from: MOI, ago: 80, body: "Bonjour Nadia, êtes-vous disponible le 4 ?" },
      {
        from: "Nadia Ferrand <nadia.ferrand@sdis35.fr>",
        ago: 52,
        body: "Bonjour,\n\nOui pour le 4, plutôt l'après-midi. Combien de participants attendez-vous ?\n\nNadia",
      },
    ],
  },
  {
    id: "t04",
    subject: "Convention de partenariat — version signée",
    labels: ["INBOX", "STARRED", "Label_codir"],
    msgs: [
      {
        from: "Étienne Roux <etienne.roux@cerema.fr>",
        ago: 28,
        body: "Bonjour,\n\nVous trouverez la convention signée en pièce jointe.\n\nÉtienne",
      },
    ],
  },
  {
    id: "t05",
    subject: "Relance facture F-2026-118",
    labels: ["INBOX", "STARRED", "UNREAD", "Label_va"],
    msgs: [
      {
        from: "Comptabilité Dinard <compta@ville-dinard.fr>",
        ago: 9,
        body: "Bonjour,\n\nLe mandat est parti ce matin, paiement sous 10 jours.\n\nService comptabilité",
      },
    ],
  },
  {
    id: "t06",
    subject: "Préparer le comité de pilotage SMACL",
    labels: ["INBOX", "Label_todo1", "Label_vp"],
    msgs: [
      {
        from: "Sophie Lemaire <sophie.lemaire@smacl.fr>",
        ago: 31,
        body: "Bonjour,\n\nPouvez-vous m'envoyer l'ordre du jour d'ici vendredi ?\n\nSophie",
      },
    ],
  },
  {
    id: "t07",
    subject: "Retour d'expérience tempête Ciarán",
    labels: ["INBOX", "Label_todo2", "Label_daily"],
    msgs: [
      {
        from: "Marc Le Goff <marc.legoff@finistere.fr>",
        ago: 70,
        body: "Bonjour,\n\nNous aimerions un retour d'expérience à trois mois. Quelles disponibilités ?\n\nMarc",
      },
    ],
  },
  {
    id: "t08",
    subject: "Votre facture Scalingo de novembre",
    labels: ["INBOX", "CATEGORY_UPDATES"],
    msgs: [
      { from: "Scalingo <billing@scalingo.com>", ago: 3, body: "Votre facture de novembre est disponible : 42,00 €." },
    ],
  },
  {
    id: "t09",
    subject: "[supernote] Build réussi sur main",
    labels: ["INBOX", "CATEGORY_UPDATES", "UNREAD"],
    msgs: [{ from: "GitHub <notifications@github.com>", ago: 4, body: "Run #812 : tous les contrôles sont passés." }],
  },
  {
    id: "t10",
    subject: "Point hebdo — ordre du jour",
    labels: ["INBOX", "Label_codir"],
    msgs: [
      { from: "Léa Martin <lea.martin@exemple.fr>", ago: 6, body: "Salut,\n\nL'ordre du jour est dans le doc partagé.\n\nLéa" },
    ],
  },
  {
    id: "t11",
    subject: "La lettre des risques majeurs — novembre",
    labels: ["INBOX", "CATEGORY_PROMOTIONS"],
    msgs: [
      { from: "Géorisques <lettre@georisques.gouv.fr>", ago: 7, body: "Au sommaire : crues, feux de forêt, séismes." },
    ],
  },
  {
    id: "t12",
    subject: "Invitation : Salon des maires 2026",
    labels: ["INBOX", "CATEGORY_PROMOTIONS"],
    msgs: [{ from: "Salon des Maires <contact@salondesmaires.com>", ago: 27, body: "Réservez votre badge visiteur." }],
  },
  {
    id: "t13",
    subject: "Compte rendu réunion de lancement",
    labels: ["INBOX", "Label_tm"],
    msgs: [
      {
        from: "Alice Dupont <alice.dupont@vannes.fr>",
        ago: 29,
        body: "Bonjour,\n\nVoici le compte rendu.\n- budget validé\n- planning décalé\n\nMerci !\nAlice",
      },
    ],
  },
  {
    id: "t14",
    subject: "Nouvelle connexion à votre compte",
    labels: ["INBOX", "CATEGORY_UPDATES"],
    msgs: [{ from: "Google <no-reply@accounts.google.com>", ago: 33, body: "Nouvelle connexion depuis Windows." }],
  },
  {
    id: "t15",
    subject: "Demande de démonstration — commune de Pornic",
    labels: ["INBOX", "UNREAD", "Label_dev"],
    msgs: [
      {
        from: "Hélène Garnier <h.garnier@pornic.fr>",
        ago: 100,
        body: "Bonjour,\n\nNous souhaiterions une démonstration de l'outil avant la fin du mois.\n\nHélène Garnier, DGS",
      },
    ],
  },
  {
    id: "t16",
    subject: "Appel d'offres : assistance PICS",
    labels: ["INBOX"],
    msgs: [
      { from: "BOAMP <alertes@boamp.fr>", ago: 120, body: "Un nouvel avis correspond à votre veille : PICS, Morbihan." },
    ],
  },
  {
    id: "t17",
    subject: "Re: Formation élus — support",
    labels: ["INBOX", "Label_we"],
    msgs: [
      { from: "Thomas Petit <thomas.petit@exemple.fr>", ago: 150, body: "Le support est à jour dans le Drive." },
    ],
  },
  {
    id: "t18",
    subject: "Votre billet Rennes → Paris",
    labels: ["INBOX", "CATEGORY_UPDATES"],
    msgs: [{ from: "SNCF Connect <billets@sncf-connect.com>", ago: 200, body: "Départ 07:05, voiture 6, place 42." }],
  },
  { id: "t30", subject: "Veille marchés — lot 1", labels: ["INBOX", "UNREAD"], msgs: [{ from: "Veille Marchés <noreply@veille-marches.example>", ago: 400, body: "3 nouveaux avis." }] },
  { id: "t31", subject: "Veille marchés — lot 2", labels: ["INBOX", "UNREAD"], msgs: [{ from: "Veille Marchés <noreply@veille-marches.example>", ago: 420, body: "5 nouveaux avis." }] },
  { id: "t19", subject: "TODO : fiche scénario inondation", labels: ["INBOX"], msgs: [{ from: MOI, ago: 90, body: "Penser à refaire la fiche." }] },
  { id: "t24", subject: "À voir avec Aurélia — budget formation 2027", labels: ["INBOX", "Label_va"], msgs: [{ from: MOI, ago: 120, body: "Lui demander l'enveloppe." }] },
  { id: "t25", subject: "À voir avec Aurélia — recrutement chef de projet", labels: ["INBOX", "Label_va"], msgs: [{ from: MOI, ago: 200, body: "Fiche de poste à valider." }] },
  { id: "t26", subject: "Re: Convention SDIS", labels: ["INBOX"], msgs: [{ from: "Nadia Ferrand <nadia.ferrand@sdis35.fr>", ago: 60, body: "Voici la convention." }, { from: MOI, ago: 50, body: "Merci, je la signe cette semaine." }] },
  { id: "t20", subject: "Idée : export PDF du tableau de bord", labels: ["INBOX"], msgs: [{ from: MOI, ago: 300, body: "À creuser." }] },
  { id: "t21", subject: "Matrice", labels: ["INBOX"], msgs: [{ from: "Lucie Quentin <lucie@partenaire.org>", ago: 50, body: "Voici ma matrice." }] },
  { id: "t22", subject: "Ma matrice savoir-faire", labels: ["INBOX"], msgs: [{ from: "Tristan Le Gall <tristan@partenaire.org>", ago: 60, body: "Ci-joint." }] },
  { id: "t23", subject: "Matrice complétée", labels: ["INBOX"], msgs: [{ from: "Yoan Cebe <yoan@partenaire.org>", ago: 75, body: "Bonne lecture." }] },
];

FILS.push({
  id: "t40",
  subject: "Matrice de compétences à remplir",
  labels: ["INBOX"],
  msgs: [
    { from: MOI, ago: 150, body: "Merci de me renvoyer votre matrice avant vendredi.", to: "Lucie Quentin <lucie@partenaire.org>, Tristan Le Gall <tristan@partenaire.org>, Yoan Cebe <yoan@partenaire.org>, Hugo Petit <hugo@partenaire.org>, Sami Roux <sami@partenaire.org>, Léa Morin <lea@partenaire.org>" },
    { from: "Lucie Quentin <lucie@partenaire.org>", ago: 120, body: "Voici la mienne." },
    { from: "Hugo Petit <hugo@partenaire.org>", ago: 30, body: "Ci-joint, la mienne." },
  ],
});

// Mail sans rapport d'un silencieux, après la demande : il ne doit pas passer pour une réponse.
FILS.push({
  id: "t42",
  subject: "Facture de novembre",
  labels: ["INBOX"],
  msgs: [{ from: "Sami Roux <sami@partenaire.org>", ago: 40, body: "Ci-joint la facture." }],
});

FILS.push({
  id: "t41",
  subject: "Dates du séminaire : vos disponibilités",
  labels: ["INBOX"],
  msgs: [
    { from: MOI, ago: 200, body: "Quelles dates vous conviennent ?", to: "Nora Blin <nora@partenaire.org>, Ugo Faure <ugo@partenaire.org>, Inès Morin <ines@partenaire.org>" },
  ],
});

// GROS=1 : boîte à la forme mesurée sur la vraie (≈150 fils, un tiers de notes à soi, la plupart de plus de 14 jours, gros labels « voir avec X »).
if (process.env.GROS) {
  const gens = ["Paul Renard <paul@exemple.fr>", "Aurélia Costa <aurelia@exemple.fr>", "Frédéric Aubin <fred@client.org>", "Hadrien Morel <hadrien@mairie.example>"];
  for (let n = 0; n < 124; n++) {
    const ago = 24 * (3 + ((n * 7) % 90));
    const note = n % 3 === 0;
    const labels = ["INBOX", ...(n % 5 === 1 ? ["Label_va"] : n % 5 === 2 ? ["Label_vp"] : n % 11 === 3 ? ["Label_codir"] : [])];
    FILS.push({
      id: `g${String(n).padStart(3, "0")}`,
      subject: note ? `TODO point ${n} à traiter` : `Dossier ${n} — suite à donner`,
      labels,
      msgs: [{ from: note ? MOI : gens[n % gens.length]!, ago, body: `Contenu fictif du fil ${n}.` }],
    });
  }
}

const LABELS = [
  { id: "Label_va", name: "voir avec aurelia", type: "user" },
  { id: "Label_vp", name: "voir avec paul", type: "user" },
  { id: "Label_codir", name: "codir", type: "user" },
  { id: "Label_daily", name: "daily", type: "user" },
  { id: "Label_tm", name: "todo melvin", type: "user" },
  { id: "Label_dev", name: "developpement Urgent", type: "user" },
  { id: "Label_we", name: "ce weekend", type: "user" },
  { id: "INBOX", name: "INBOX", type: "system" },
  { id: "STARRED", name: "STARRED", type: "system" },
  { id: "Label_todo1", name: "Todo/1 Urgent important", type: "user" },
  { id: "Label_todo2", name: "Todo/2 Important", type: "user" },
  { id: "Label_todo3", name: "Todo/3 Urgent", type: "user" },
  { id: "Label_todo4", name: "Todo/4 Plus tard", type: "user" },
];

function message(fil: Fil, i: number) {
  const m = fil.msgs[i]!;
  const last = i === fil.msgs.length - 1;
  return {
    id: `${fil.id}m${i}`,
    threadId: fil.id,
    labelIds: last ? fil.labels : fil.labels.filter((l) => l !== "UNREAD"),
    snippet: m.body.replace(/\s+/g, " ").slice(0, 120),
    internalDate: String(NOW - m.ago * H),
    historyId: "10",
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: m.from },
        { name: "To", value: m.to ?? (m.from === MOI ? "contact@exemple.org" : "moi@exemple.fr") },
        { name: "Subject", value: fil.subject },
        { name: "Date", value: new Date(NOW - m.ago * H).toUTCString() },
        { name: "Message-ID", value: `<${fil.id}m${i}@exemple.fr>` },
      ],
      body: { size: m.body.length, data: Buffer.from(m.body, "utf8").toString("base64url") },
    },
  };
}

function resolve(path: string): unknown {
  const bare = path.split("?")[0]!;
  if (bare === "/threads") {
    const q = decodeURIComponent(path);
    const selfOnly = q.includes("from:me to:me");
    // Comme Gmail : filtre par id de label, sans dépendre d'une normalisation du nom.
    const labelId = /[?&]labelIds=([^&]+)/.exec(q)?.[1];
    const kept = labelId
      ? FILS.filter((f) => f.labels.includes(labelId))
      : FILS.filter((f) => f.labels.includes("INBOX") && (!selfOnly || f.msgs.every((m) => m.from === MOI)));
    return { threads: kept.map((f) => ({ id: f.id, snippet: "" })) };
  }
  if (bare.startsWith("/threads/")) {
    const fil = FILS.find((f) => f.id === bare.slice("/threads/".length)) ?? FILS[0]!;
    return { id: fil.id, historyId: "10", messages: fil.msgs.map((_, i) => message(fil, i)) };
  }
  if (bare.startsWith("/messages/")) return message(FILS[0]!, 0);
  if (bare === "/profile") return { emailAddress: "moi@exemple.fr", historyId: "10" };
  if (bare === "/labels") return { labels: LABELS };
  if (bare.startsWith("/labels/")) {
    const id = bare.slice("/labels/".length);
    return { ...(LABELS.find((l) => l.id === id) ?? { id }), threadsTotal: FILS.length, threadsUnread: 5 };
  }
  return {};
}

async function boite(page: Page): Promise<void> {
  await bootCloud(page, { googleAccount: "moi@exemple.fr" });
  await page.route("https://gmail.googleapis.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/batch/gmail/v1") {
      const { contentType, body } = buildGmailBatchResponse(
        parseGmailBatchRequestBody(route.request().postData() ?? ""),
        resolve,
      );
      return route.fulfill({ status: 200, contentType, body });
    }
    const bare = url.pathname.replace("/gmail/v1/users/me", "");
    if (route.request().method() === "POST") {
      const body = JSON.parse(route.request().postData() || "{}") as { name?: string; addLabelIds?: string[]; removeLabelIds?: string[] };
      if (bare === "/labels" && body.name) {
        const label = { id: `Label_n${LABELS.length}`, name: body.name, type: "user" };
        LABELS.push(label);
        return route.fulfill({ json: label });
      }
      const fil = /^\/threads\/([^/]+)\/modify$/.exec(bare)?.[1];
      const target = FILS.find((f) => f.id === fil);
      if (target) {
        target.labels = [...target.labels.filter((l) => !body.removeLabelIds?.includes(l)), ...(body.addLabelIds ?? []).filter((l) => !target.labels.includes(l))];
        return route.fulfill({ json: { id: target.id } });
      }
    }
    return route.fulfill({ json: resolve(bare + url.search) });
  });
  if (process.env.AGENDA) await page.addInitScript(() => localStorage.setItem("supernote.calendar.connected", "1"));
  const ev = (id: string, summary: string, inHours: number, attendees: Array<{ email: string; displayName?: string; self?: boolean }>) => ({
    id,
    status: "confirmed",
    summary,
    etag: '"1"',
    start: { dateTime: new Date(Date.now() + inHours * H).toISOString() },
    end: { dateTime: new Date(Date.now() + (inHours + 1) * H).toISOString() },
    attendees: [{ email: "moi@exemple.fr", self: true, responseStatus: "accepted", organizer: true }, ...attendees.map((a) => ({ ...a, responseStatus: "accepted" }))],
  });
  const EVENTS = [
    ev("ev-codir", "CODIR hebdo", 2, [{ email: "paul@exemple.fr", displayName: "Paul Renard" }, { email: "aurelia@exemple.fr", displayName: "Aurélia Costa" }]),
    ev("ev-paul", "Point hebdomadaire", 44, [{ email: "paul@exemple.fr", displayName: "Paul Renard" }]),
    ev("ev-budget", "Atelier budget", 30, [{ email: "fred@client.org", displayName: "Frédéric Aubin" }, { email: "x@client.org" }]),
  ];
  await page.route("https://www.googleapis.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!process.env.AGENDA) return route.fulfill({ json: { items: [] } });
    if (process.env.DEBUG_AGENDA) console.log("GAPI", path);
    if (path.endsWith("/users/me/calendarList")) {
      return route.fulfill({ json: { items: [{ id: "primary", summary: "moi@exemple.fr", backgroundColor: "#4f7cff", foregroundColor: "#fff", selected: true, primary: true, accessRole: "owner" }] } });
    }
    return route.fulfill({ json: { items: path.includes("/calendars/primary/") && path.includes("/events") ? EVENTS : [] } });
  });
}

async function ouvrir(page: Page): Promise<void> {
  await boite(page);
  await page.goto("/mail");
  await expect(page.getByText("PCS de Saint-Malo").first()).toBeVisible({ timeout: 30_000 });
  // Le calcul de fond marque la ligne suivie sans recomposer les sections.
  await expect(page.locator("[data-mail-row-index]", { hasText: "Dates du séminaire" }).first()).toContainText("Nora · Ugo +1", { timeout: 30_000 });
  await page.waitForTimeout(500);
}

const shot = (page: Page, nom: string) => page.screenshot({ path: `${SHOTS}/${nom}.png` });

test.describe("zz — captures refonte mail", () => {
  // Le banc complet charge la machine : 60 s ne suffisent pas toujours aux scénarios mobiles de fin de file.
  test.setTimeout(150_000);
  // Le mock garde rangements et labels : chaque scénario repart de la boîte d'origine.
  const LABELS_FILS = FILS.map((f) => [...f.labels]);
  const N_LABELS = LABELS.length;
  test.beforeEach(() => {
    FILS.forEach((f, k) => (f.labels = [...(LABELS_FILS[k] ?? f.labels)]));
    LABELS.length = N_LABELS;
  });
  test.skip(!SHOTS, "banc de captures : poser SHOTS=<dossier>");

  for (const theme of ["light", "dark"] as const) {
    test(`desktop ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => localStorage.setItem("supernote-theme", t), theme);
      await ouvrir(page);
      await shot(page, `desktop-${theme}-liste`);
      await page.keyboard.press("j");
      await page.keyboard.press("j");
      await page.waitForTimeout(400);
      await shot(page, `desktop-${theme}-selection`);
      await expect(page.getByText("Aiguillage")).toHaveCount(0);
      await expect(page.getByText("Note à moi").first()).toBeVisible();
      await page.getByText("PCS de Saint-Malo").first().click();
      await page.waitForTimeout(1500);
      await shot(page, `desktop-${theme}-fil`);
    });
  }

  test("tout marquer lu d'un groupe", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    const nonLus = async () => Number((await page.getByText(/^non lus?$/i).first().locator("..").innerText()).replace(/\D/g, ""));
    const avant = await nonLus();
    await page.getByText("Veille Marchés").first().click();
    await page.getByRole("button", { name: "Tout marquer comme lu" }).click();
    await expect.poll(nonLus, { timeout: 8000 }).toBe(avant - 2);
  });

  test("raccourci p : en tâche puis ranger, annulable", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    await page.keyboard.press("p");
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Devis licence 2027")).toHaveCount(0);
    await page.keyboard.press("z");
    await expect(page.getByText("Devis licence 2027").first()).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("?");
    await expect(page.getByText("En tâche, puis ranger").first()).toBeVisible();
  });

  test("raccourci p sur un fil ouvert", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("Devis licence 2027").first().click();
    await page.waitForTimeout(1500);
    await page.keyboard.press("p");
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await shot(page, "desktop-light-p-fil-ouvert");
    await page.goto("/todos");
    await expect(page.getByText("Devis licence 2027").first()).toBeVisible({ timeout: 15_000 });
  });

  test("en tâche au survol d'une ligne", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("Devis licence 2027").first().hover();
    await page.waitForTimeout(400);
    await shot(page, "desktop-light-survol");
    await page.getByRole("button", { name: "En tâche, puis ranger (p)" }).nth(2).click();
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Devis licence 2027")).toHaveCount(0);
  });

  test("p sur un fil ouvert hors de la liste chargée", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("TODO : fiche scénario inondation").first().click();
    await page.waitForTimeout(1200);
    await page.keyboard.press("p");
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await page.goto("/mail?thread=t19");
    await expect(page.getByText("Penser à refaire la fiche.").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("TODO : fiche scénario inondation", { exact: true })).toHaveCount(1);
    await page.keyboard.press("p");
    await expect(page.getByText("Penser à refaire la fiche.")).toHaveCount(0, { timeout: 10_000 });
    await page.goto("/todos");
    await expect(page.getByText("fiche scénario inondation").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    // Le lien est rendu deux fois par tâche : 2 = une seule tâche malgré deux « p ».
    expect(await page.locator('a[href="/mail?thread=t19"]').count()).toBe(2);
  });

  test("grosse boîte", async ({ page }) => {
    test.skip(!process.env.GROS, "poser GROS=1");
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await shot(page, "gros-liste");
    await page.mouse.move(400, 500);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(600);
    await shot(page, "gros-liste-2");
    await page.mouse.wheel(0, 2500);
    await page.waitForTimeout(600);
    await shot(page, "gros-liste-3");
  });

  test("p deux fois de suite", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.keyboard.press("p");
    await page.keyboard.press("p");
    await page.waitForTimeout(3000);
    console.log("RESTE:", await page.getByText("PCS de Saint-Malo").count(), await page.getByText("Devis licence 2027").count());
  });

  test("tour de table : 2 sur 6, relance des silencieux", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("Matrice de compétences à remplir").first().click();
    await expect(page.getByText("Tour de table")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("2/6").first()).toBeVisible();
    await expect(page.getByLabel("Réponses à ta demande").locator("li", { hasText: "n'a pas répondu" })).toHaveText([/Sami/, /Léa/]);
    await shot(page, "tour-fil");
    await page.getByRole("button", { name: "Relancer les 2" }).click();
    await page.waitForTimeout(600);
    await expect(page.getByText(/À : sami@partenaire\.org, lea@partenaire\.org/)).toBeVisible();
    await shot(page, "tour-relance");
    // Fil quitté puis retrouvé : la relance garde ses destinataires.
    await page.waitForTimeout(900);
    await page.reload();
    await expect(page.getByText(/À : sami@partenaire/)).toBeHidden({ timeout: 5_000 });
    await page.getByText("Matrice de compétences à remplir", { exact: true }).first().click();
    await expect(page.getByText(/À : sami@partenaire\.org, lea@partenaire\.org/)).toBeVisible({ timeout: 10_000 });
  });

  test("ordre du jour : labels rapprochés des réunions", async ({ page }) => {
    test.skip(!process.env.AGENDA || !process.env.GROS, "poser AGENDA=1 GROS=1");
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    // Le jeton d'agenda ne s'obtient que sur un geste : passage par /agenda sans recharger.
    await page.getByRole("button", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Reprendre|Connecter Google Agenda/ }).first().click({ timeout: 45_000 });
    await expect(page.getByText("CODIR hebdo").first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Mail", exact: true }).click();
    const strip = page.getByLabel("Ordres du jour à venir");
    await expect(strip.getByText("CODIR hebdo")).toBeVisible({ timeout: 20_000 });
    await expect(strip.getByText("Point hebdomadaire")).toBeVisible();
    await expect(strip.getByText("Atelier budget")).toHaveCount(0);
    await shot(page, "agenda-liste");
    await strip.getByText("Point hebdomadaire").click();
    await expect(page.getByText(/Point hebdomadaire · /).first()).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "agenda-groupe");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    await shot(page, "agenda-mobile");
  });

  test("sujet à plusieurs fils : réunir, compter, ranger une réponse", async ({ page }) => {
    const avant = FILS.map((f) => [...f.labels]);
    const nLabels = LABELS.length;
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await ouvrir(page);
      for (const objet of ["Matrice de compétences à remplir", "Ma matrice savoir-faire", "Matrice complétée"]) {
        await page.evaluate((texte) => {
          const cible = [...document.querySelectorAll("span, p")].find((e) => e.textContent?.trim() === texte);
          let n: Element | null | undefined = cible;
          while (n && !n.querySelector('[aria-label="Sélectionner cette ligne"]')) n = n.parentElement;
          const boite = n?.querySelector<HTMLElement>('[aria-label="Sélectionner cette ligne"]');
          (boite?.querySelector<HTMLElement>("input") ?? boite)?.click();
        }, objet);
        await page.waitForTimeout(200);
      }
      await page.getByRole("button", { name: "Réunir en un sujet" }).click();
      const groupe = page.locator("[data-mail-row-index]", { hasText: "×3" }).filter({ hasText: /Matrice/ }).first();
      await expect(groupe).toBeVisible({ timeout: 10_000 });
      await shot(page, "sujet-liste");
      await groupe.click();
      // Lucie et Hugo ont répondu dans le fil de la demande, Tristan et Yoan dans le leur.
      await expect(page.getByText("4/6")).toBeVisible({ timeout: 20_000 });
      const manquants = page.getByLabel("Réponses à ta demande").locator("li", { hasText: "n'a pas répondu" });
      await expect(manquants).toHaveText([/Sami/, /Léa/]);
      await shot(page, "sujet-volet");
      // Ranger la réponse de Tristan : il a toujours répondu.
      const tristan = page.locator("[data-mail-row-index]", { hasText: "Ma matrice savoir-faire" }).last();
      await tristan.click();
      await page.waitForTimeout(800);
      await page.keyboard.press("e");
      await page.waitForTimeout(2500);
      await expect(page.getByText("4/6").first()).toBeVisible({ timeout: 20_000 });
      await expect(manquants).toHaveText([/Sami/, /Léa/]);
      await page.getByRole("button", { name: "Relancer les 2" }).first().click();
      await expect(page.getByText(/sami@partenaire\.org.*lea@partenaire\.org/)).toBeVisible({ timeout: 10_000 });
      await shot(page, "sujet-relance");
    } finally {
      FILS.forEach((f, i) => (f.labels = avant[i] ?? f.labels));
      LABELS.length = nLabels;
    }
  });

  test("au repos : une demande restée sans réponse affiche son décompte", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boite(page);
    await page.goto("/mail");
    const premiere = page.locator("[data-mail-row-index]", { hasText: "PCS de Saint-Malo" }).first();
    await expect(premiere).toBeVisible({ timeout: 30_000 });
    const avant = (await premiere.boundingBox())?.y;
    const ligne = page.locator("[data-mail-row-index]", { hasText: "Dates du séminaire" }).first();
    await expect(ligne).toContainText("Nora · Ugo +1", { timeout: 30_000 });
    await page.waitForTimeout(500);
    // Une demande détectée en fond ne déplace aucune ligne sous le doigt.
    expect((await premiere.boundingBox())?.y).toBe(avant);
    // Connue de l'appareil, elle est en tête dès le premier rendu suivant.
    await page.reload();
    await expect(page.getByText("On attend", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.mouse.wheel(0, -5000);
    await page.waitForTimeout(400);
    await shot(page, "repos-liste");
    // Repliée, la section garde son en-tête et son nombre.
    await page.getByRole("button", { name: /On attend/ }).first().click();
    await expect(ligne).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText("On attend", { exact: true })).toBeVisible();
    await shot(page, "repos-section");
  });

  test("relance depuis la ligne, fil jamais ouvert", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    const ligne = page.locator("[data-mail-row-index]", { hasText: "Dates du séminaire" }).first();
    await expect(ligne).toContainText("Nora · Ugo +1", { timeout: 20_000 });
    await ligne.scrollIntoViewIfNeeded();
    await ligne.hover();
    await page.waitForTimeout(500);
    await shot(page, "relance-survol");
    await page.getByRole("button", { name: /Relancer Nora/ }).first().click();
    await expect(page.getByText(/À : nora@partenaire\.org, ugo@partenaire\.org, ines@partenaire\.org/)).toBeVisible({ timeout: 15_000 });
    await shot(page, "relance-ligne");
  });

  test("relance depuis la ligne alors qu'un autre fil a déjà une relance préparée", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("Matrice de compétences à remplir", { exact: true }).first().click();
    await page.getByRole("button", { name: "Relancer les 2" }).click();
    await expect(page.getByText(/À : sami@partenaire\.org, lea@partenaire\.org/)).toBeVisible({ timeout: 15_000 });
    const ligne = page.locator("[data-mail-row-index]", { hasText: "Dates du séminaire" }).first();
    await ligne.scrollIntoViewIfNeeded();
    // Les actions de ligne n'apparaissent qu'au survol : on déclenche le bouton sans dépendre de la souris.
    await page.getByRole("button", { name: /Relancer Nora/ }).first().dispatchEvent("click");
    const a = page.getByText(/^À : /).first();
    await expect(a).toHaveText("À : nora@partenaire.org, ugo@partenaire.org, ines@partenaire.org", { timeout: 15_000 });
    await shot(page, "relance-croisee");
  });

  test("pont : réponses dans d'autres fils, réunies depuis le fil", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ouvrir(page);
    await page.getByText("Matrice de compétences à remplir", { exact: true }).first().click();
    await expect(page.getByText("2/6").first()).toBeVisible({ timeout: 20_000 });
    await shot(page, "pont-avant");
    await expect(page.locator("[data-mail-row-index]", { hasText: "Sami · Léa" }).first()).toBeVisible();
    await page.getByRole("button", { name: /Réunir 2 réponses/ }).click();
    await expect(page.getByText("4/6").first()).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    await shot(page, "pont-apres");
    await expect(page.locator("[data-mail-row-index]", { hasText: "Sami · Léa" }).first()).toBeVisible({ timeout: 10_000 });
  });

  test("mobile : la relance part aux silencieux", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await ouvrir(page);
    await page.getByText("Matrice de compétences à remplir", { exact: true }).first().click();
    await page.getByRole("button", { name: "Relancer les 2" }).click();
    await page.waitForTimeout(800);
    await shot(page, "mobile-relance");
    await expect(page.getByText(/À : sami@partenaire\.org, lea@partenaire\.org/)).toBeVisible({ timeout: 10_000 });
    await ctx.close();
  });

  test("mobile : relance par appui long, fil jamais ouvert", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await ouvrir(page);
    const cible = page.getByText("Dates du séminaire : vos disponibilités", { exact: true }).first();
    await expect(page.getByText("Nora · Ugo +1").first()).toBeVisible({ timeout: 20_000 });
    await cible.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
    const box = await cible.boundingBox();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(box!.x + 20), y: Math.round(box!.y + 5) }] });
    await page.waitForTimeout(900);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    await shot(page, "mobile-relance-feuille");
    await page.getByRole("button", { name: /Relancer Nora/ }).click({ timeout: 10_000 });
    await expect(page.getByText(/À : nora@partenaire\.org, ugo@partenaire\.org, ines@partenaire\.org/)).toBeVisible({ timeout: 15_000 });
    await shot(page, "mobile-relance-ligne");
    await ctx.close();
  });

  test("mobile : sujet par appui long", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await ouvrir(page);
    const appuiLong = async (objet: string) => {
      const cible = page.getByText(objet, { exact: true }).first();
      await cible.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(1200);
      const box = await cible.boundingBox();
      const cdp = await ctx.newCDPSession(page);
      const pt = [{ x: Math.round(box!.x + 20), y: Math.round(box!.y + 5) }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt });
      await page.waitForTimeout(900);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(400);
    };
    await appuiLong("Matrice de compétences à remplir");
    await shot(page, "mobile-feuille");
    await page.getByRole("button", { name: "Suivre comme sujet" }).click();
    await page.waitForTimeout(1500);
    await appuiLong("Ma matrice savoir-faire");
    await page.getByRole("button", { name: /Ajouter au sujet « Matrice de compétences/ }).click();
    const groupe = page.locator("[data-mail-row-index]", { hasText: "×2" }).filter({ hasText: /Matrice/ }).first();
    await expect(groupe).toBeVisible({ timeout: 10_000 });
    await groupe.click();
    await expect(page.getByText("3/6")).toBeVisible({ timeout: 20_000 });
    await shot(page, "mobile-sujet");
    await ctx.close();
  });

  test("mobile", async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await ouvrir(page);
    await shot(page, "mobile-liste");
    await page.getByRole("button", { name: "Plus d'actions" }).first().click();
    await page.getByText("Aujourd'hui", { exact: true }).last().click();
    await page.waitForTimeout(800);
    await shot(page, "mobile-aujourdhui");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await page.getByText("PCS de Saint-Malo").first().click();
    await page.waitForTimeout(1500);
    await shot(page, "mobile-fil");
    await page.getByRole("button", { name: "Plus d'actions" }).last().click();
    await page.waitForTimeout(500);
    await shot(page, "mobile-fil-menu");
    await page.getByRole("button", { name: "En tâche, puis ranger" }).click();
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("PCS de Saint-Malo")).toHaveCount(0);
    await page.goto("/mail");
    await expect(page.getByText("Devis licence 2027").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    const ligne = page.getByText("Devis licence 2027").first();
    const box = (await ligne.boundingBox())!;
    const cdp = await ctx.newCDPSession(page);
    const pt = { x: box.x + 20, y: box.y + 8 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.getByRole("button", { name: "En tâche, puis ranger" }).click();
    await expect(page.getByText("1 tâche créée, fil rangé").first()).toBeVisible({ timeout: 10_000 });
    await shot(page, "mobile-tache");
    await ctx.close();
  });
});
