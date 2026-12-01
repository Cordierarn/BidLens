/**
 * Recette automatisée contre un VRAI projet Supabase (comptes, isolation, stockage, analyse).
 *
 * Usage :
 *   1. démarrer l'application :  npm run dev
 *   2. lancer la recette :       npm run recette:supabase
 *
 * Ce script crée des comptes de test (adresses en @bidlens-recette.test), exerce l'application
 * dans un navigateur et l'API Supabase avec de vrais jetons, puis SUPPRIME tout ce qu'il a créé.
 * Les liens de confirmation sont obtenus par l'API d'administration : aucun email n'est envoyé
 * par le script, sauf l'unique essai d'inscription par le formulaire (étape « SMTP »).
 *
 * Requiert .env.local complet (dont SUPABASE_SECRET_KEY) et Playwright.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLIC_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const SITE = process.env.NEXT_PUBLIC_SITE_URL;
if (!URL_ || !PUBLIC_KEY || !SECRET_KEY || !SITE) {
  console.error("Variables manquantes : lancez avec `node --env-file=.env.local`.");
  process.exit(2);
}

const BUCKET = "documents";
const run = randomBytes(4).toString("hex");
const email = (label) => `recette-${label}-${run}@bidlens-recette.test`;
const PASSWORD = `Recette-${randomBytes(9).toString("base64url")}-1a`;
const NEW_PASSWORD = `Nouveau-${randomBytes(9).toString("base64url")}-2b`;

const admin = createClient(URL_, SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anonClient = () =>
  createClient(URL_, PUBLIC_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const results = [];
function check(section, name, ok, detail = "") {
  results.push({ section, name, ok: Boolean(ok), detail });
  console.log(
    `${ok ? "OK  " : "FAIL"} [${section}] ${name}${ok || !detail ? "" : ` :: ${detail}`}`,
  );
}
const note = (section, text) => console.log(`INFO [${section}] ${text}`);

const createdUserIds = new Set();
const createdObjects = new Set();

async function generateLink(type, address, extra = {}) {
  const { data, error } = await admin.auth.admin.generateLink({ type, email: address, ...extra });
  if (error) throw new Error(`generateLink(${type}) : ${error.code ?? error.message}`);
  if (data.user?.id) createdUserIds.add(data.user.id);
  return {
    tokenHash: data.properties.hashed_token,
    actionLink: data.properties.action_link,
    user: data.user,
  };
}

async function signIn(address, password) {
  const client = anonClient();
  const { data, error } = await client.auth.signInWithPassword({ email: address, password });
  if (error) throw new Error(`connexion ${address} : ${error.code}`);
  // Client agissant comme le navigateur de cet utilisateur (clé publique + son jeton).
  return createClient(URL_, PUBLIC_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

async function accounts(browser) {
  const S = "Comptes";
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const address = email("a");
  const alert = () => page.locator("main [role=alert]");

  // Compte créé sans envoi d'email ; le lien contient un vrai jeton à usage unique.
  const signup = await generateLink("signup", address, {
    password: PASSWORD,
    options: { data: { company_name: "Atelier Fictif de Recette" } },
  });

  await page.goto(`${SITE}/dashboard`);
  check(
    S,
    "route privée sans session -> connexion",
    page.url().startsWith(`${SITE}/login`),
    page.url(),
  );

  await page.fill("#email", address);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await alert().waitFor();
  check(
    S,
    "connexion avant confirmation : message dédié",
    (await alert().innerText()).includes("pas encore confirmée"),
  );

  await page.goto(`${SITE}/auth/confirm?token_hash=${signup.tokenHash}&type=email`);
  check(
    S,
    "lien de confirmation : page avec bouton",
    (await page.innerText("h1")).includes("Confirmer votre adresse"),
  );
  await page.click("button[type=submit]");
  await page.waitForURL(`${SITE}/dashboard`);
  check(
    S,
    "confirmation -> tableau de bord, session ouverte",
    (await page.innerText("main")).includes(address),
  );

  const { data: profile } = await admin
    .from("profiles")
    .select("email, company_name")
    .eq("id", signup.user.id)
    .single();
  check(
    S,
    "profil créé par le trigger (email + société)",
    profile?.email === address && profile?.company_name === "Atelier Fictif de Recette",
    JSON.stringify(profile),
  );

  const cookies = await context.cookies();
  const sessionCookie = cookies.find(
    (c) => c.name.startsWith("sb-") && c.name.includes("auth-token"),
  );
  check(
    S,
    "cookie de session SameSite=Lax",
    sessionCookie?.sameSite === "Lax",
    sessionCookie?.name,
  );

  await page.goto(`${SITE}/login`);
  check(
    S,
    "déjà connecté : /login -> tableau de bord",
    page.url() === `${SITE}/dashboard`,
    page.url(),
  );

  await page.click('button:has-text("Se déconnecter")');
  await page.waitForURL(`${SITE}/`);
  await page.goto(`${SITE}/dashboard`);
  check(
    S,
    "après déconnexion : route privée refusée",
    page.url().startsWith(`${SITE}/login`),
    page.url(),
  );

  // Un lien à usage unique ne peut pas être rejoué.
  await page.goto(`${SITE}/auth/confirm?token_hash=${signup.tokenHash}&type=email`);
  await page.click("button[type=submit]");
  await page.waitForURL(/error=auth_link_invalid/);
  await alert().waitFor();
  check(
    S,
    "lien déjà utilisé : refusé",
    (await alert().innerText()).includes("invalide ou a expiré"),
  );
  await page.goto(`${SITE}/login`);

  await page.fill("#email", address);
  await page.fill("#password", "mauvais-mot-de-passe-xyz");
  await page.click("button[type=submit]");
  await page.getByText("Adresse email ou mot de passe incorrect").waitFor();
  check(S, "mauvais mot de passe : message générique", true);

  await page.goto(`${SITE}/login?next=https://malveillant.test/`);
  await page.fill("#email", address);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(`${SITE}/dashboard`);
  check(
    S,
    "connexion réelle, redirection externe neutralisée",
    page.url() === `${SITE}/dashboard`,
    page.url(),
  );
  await page.click('button:has-text("Se déconnecter")');
  await page.waitForURL(`${SITE}/`);

  // Réinitialisation : jeton réel obtenu par l'API d'administration.
  const recovery = await generateLink("recovery", address);
  await page.goto(`${SITE}/auth/confirm?token_hash=${recovery.tokenHash}&type=recovery`);
  check(
    S,
    "lien de réinitialisation : page dédiée",
    (await page.innerText("h1")).includes("Réinitialiser"),
  );
  await page.click("button[type=submit]");
  await page.waitForURL(`${SITE}/reset-password`);
  await page.fill("#password", "tropcourt");
  await page.fill("#passwordConfirm", "tropcourt");
  await page.click("button[type=submit]");
  await page.locator("#password-error").waitFor();
  check(
    S,
    "nouveau mot de passe trop court : refusé",
    (await page.innerText("#password-error")).includes("12 caractères"),
  );
  await page.fill("#password", NEW_PASSWORD);
  await page.fill("#passwordConfirm", NEW_PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(`${SITE}/dashboard?notice=password_updated`);
  check(
    S,
    "mot de passe modifié",
    (await page.innerText("main")).includes("mot de passe a été mis à jour"),
  );
  await page.click('button:has-text("Se déconnecter")');
  await page.waitForURL(`${SITE}/`);

  const oldAttempt = await anonClient().auth.signInWithPassword({
    email: address,
    password: PASSWORD,
  });
  check(
    S,
    "ancien mot de passe refusé",
    oldAttempt.error?.code === "invalid_credentials",
    oldAttempt.error?.code,
  );
  const newAttempt = await anonClient().auth.signInWithPassword({
    email: address,
    password: NEW_PASSWORD,
  });
  check(S, "nouveau mot de passe accepté", !newAttempt.error && Boolean(newAttempt.data.session));

  // Règle serveur : mot de passe de moins de 12 caractères refusé par Supabase lui-même.
  const weak = await admin.auth.admin.generateLink({
    type: "signup",
    email: email("faible"),
    password: "court-123",
  });
  if (weak.data?.user?.id) createdUserIds.add(weak.data.user.id);
  check(
    S,
    "Supabase refuse un mot de passe de moins de 12 caractères",
    weak.error?.code === "weak_password",
    weak.error?.code ?? "accepté",
  );

  await context.close();
  return { address };
}

async function smtp(browser) {
  const S = "SMTP";
  // Inscription par le vrai formulaire : montre le comportement du fournisseur d'emails intégré.
  const context = await browser.newContext();
  const page = await context.newPage();
  const address = email("formulaire");
  await page.goto(`${SITE}/signup`);
  await page.fill("#email", address);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.locator("main [role=status], main [role=alert]").first().waitFor();
  const message = await page.locator("main [role=status], main [role=alert]").first().innerText();
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const created = data?.users.find((u) => u.email === address);
  if (created) createdUserIds.add(created.id);
  note(
    S,
    `inscription par formulaire -> « ${message.slice(0, 110)} » | compte créé : ${Boolean(created)}`,
  );
  check(
    S,
    "le formulaire d'inscription répond sans erreur technique affichée",
    !/unexpected|Error|undefined/.test(message),
    message,
  );
  await context.close();
}

async function confirmedUser(label) {
  const address = email(label);
  const { data, error } = await admin.auth.admin.createUser({
    email: address,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw new Error(`création ${label} : ${error.message}`);
  createdUserIds.add(data.user.id);
  return { id: data.user.id, address };
}

async function loginInBrowser(context, address) {
  const page = await context.newPage();
  await page.goto(`${SITE}/login`);
  await page.fill("#email", address);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(`${SITE}/dashboard`);
  return page;
}

async function removeUserFiles(userId) {
  const { data: folders } = await admin.storage.from(BUCKET).list(userId, { limit: 1000 });
  for (const folder of folders ?? []) {
    const prefix = `${userId}/${folder.name}`;
    const { data: files } = await admin.storage.from(BUCKET).list(prefix);
    const paths = (files ?? []).map((file) => `${prefix}/${file.name}`);
    if (paths.length > 0) await admin.storage.from(BUCKET).remove(paths);
  }
}

/** Parcours documentaire complet dans le navigateur, contre le vrai stockage Supabase. */
async function documents(browser) {
  const S = "Documents";
  const FIXTURES = path.resolve(import.meta.dirname, "../tests/fixtures/documents");
  const shots = process.env.RECETTE_SHOTS;
  const owner = await confirmedUser("doc-a");
  const intruder = await confirmedUser("doc-b");

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const requests = [];
  const appBodies = [];
  context.on("request", (request) => {
    requests.push({
      method: request.method(),
      url: request.url(),
      bodyBytes: request.postDataBuffer()?.length ?? 0,
    });
  });
  context.on("response", async (response) => {
    if (!response.url().startsWith(SITE)) return;
    try {
      appBodies.push(await response.text());
    } catch {
      // Réponses sans corps (redirections) : rien à inspecter.
    }
  });
  const page = await loginInBrowser(context, owner.address);
  const alert = () => page.locator("main [role=alert]");

  await page.click(`a:has-text("Nouvelle analyse")`);
  await page.waitForURL(`${SITE}/analyses/new`);
  check(
    S,
    "quota affiché : 3 analyses restantes",
    (await page.innerText("main")).includes("3 / 3"),
  );
  check(
    S,
    "formats et limite affichés",
    /PDF texte ou DOCX/.test(await page.innerText("main")) &&
      /20 Mo maximum/.test(await page.innerText("main")),
  );

  // Contrôles du navigateur : aucune requête n'est émise pour un fichier manifestement invalide.
  const before = requests.length;
  await page.setInputFiles("#document", {
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("texte"),
  });
  check(
    S,
    "extension refusée avant l'envoi",
    (await alert().innerText()).includes(".pdf et .docx"),
  );
  await page.click('button:has-text("Recommencer")');
  await page.setInputFiles("#document", {
    name: "vide.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(0),
  });
  check(S, "fichier vide refusé avant l'envoi", (await alert().innerText()).includes("vide"));
  await page.click('button:has-text("Recommencer")');
  await page.setInputFiles("#document", {
    name: "enorme.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(21 * 1024 * 1024, 1),
  });
  check(
    S,
    "fichier de plus de 20 Mo refusé avant l'envoi",
    (await alert().innerText()).includes("taille maximale"),
  );
  await page.click('button:has-text("Recommencer")');
  check(
    S,
    "aucun appel réseau pour ces refus",
    requests
      .slice(before)
      .every((r) => !r.url.includes("/api/analyses") && !r.url.startsWith(URL_)),
  );

  // PDF valide : sélection -> envoi -> progression -> confirmation -> extraction -> aperçu.
  const pdfStart = requests.length;
  await page.setInputFiles("#document", path.join(FIXTURES, "pdf-nombreuses-pages.pdf"));
  const selected = await page.innerText("main");
  check(
    S,
    "nom et taille du fichier affichés",
    selected.includes("pdf-nombreuses-pages.pdf") && /\d+ Ko/.test(selected),
  );
  if (shots) await page.screenshot({ path: `${shots}/doc-selection.png`, fullPage: true });
  await page.click('button:has-text("Envoyer le document")');
  await page.locator("ol li[data-step]").first().waitFor();
  const seenSteps = new Set();
  const watcher = setInterval(async () => {
    try {
      for (const step of await page
        .locator('ol li[data-state="active"]')
        .evaluateAll((items) => items.map((i) => i.dataset.step)))
        seenSteps.add(step);
    } catch {
      // La page a changé : fin de l'observation.
    }
  }, 60);
  await page.waitForURL(/\/analyses\/[0-9a-f-]{36}$/, { timeout: 120_000 });
  clearInterval(watcher);
  const pdfId = page.url().split("/").pop();
  check(
    S,
    "étapes d'envoi, de vérification ou d'extraction affichées",
    seenSteps.size >= 1,
    [...seenSteps].join(","),
  );

  const flow = requests.slice(pdfStart);
  const put = flow.find(
    (r) =>
      r.method === "PUT" &&
      r.url.startsWith(`${URL_}/storage/v1/object/upload/sign/${BUCKET}/${owner.id}/${pdfId}/`),
  );
  check(
    S,
    "le fichier part directement vers le bucket privé, au chemin imposé",
    Boolean(put),
    flow
      .filter((r) => r.method === "PUT")
      .map((r) => r.url.slice(0, 120))
      .join(" | "),
  );
  const appPosts = flow.filter((r) => r.url.startsWith(SITE) && r.method !== "GET");
  check(
    S,
    "aucun fichier ne transite par l'application (corps < 1 Ko)",
    appPosts.length >= 2 && appPosts.every((r) => r.bodyBytes < 1024),
    JSON.stringify(appPosts.map((r) => [r.url.replace(SITE, ""), r.bodyBytes])),
  );

  const technical = await page.innerText("main");
  check(
    S,
    "écran technique : nom, format, taille",
    technical.includes("pdf-nombreuses-pages.pdf") &&
      technical.includes("PDF") &&
      /\d+ Ko/.test(technical),
  );
  check(
    S,
    "écran technique : 120 pages, qualité bonne",
    /Pages\s+120/.test(technical) && technical.includes("Bonne"),
  );
  check(
    S,
    "aperçu des premiers segments, repère « Page »",
    technical.includes("Page 1") &&
      technical.includes("Dossier fictif — page 1") &&
      technical.includes("Repère de contrôle 2"),
  );
  check(
    S,
    "document prêt : lancement proposé, aucun verdict avant analyse",
    technical.includes("Document prêt pour l'analyse") &&
      (await page.locator("[data-action=analyze]").count()) === 1 &&
      (await page.locator("[data-verdict]").count()) === 0,
  );

  if (shots) await page.screenshot({ path: `${shots}/doc-technique-pdf.png`, fullPage: true });

  const row = (
    await admin
      .from("analyses")
      .select("status, storage_path, page_count, file_size_bytes")
      .eq("id", pdfId)
      .single()
  ).data;
  const pagesInDb = (
    await admin
      .from("document_pages")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", pdfId)
  ).count;
  check(
    S,
    "base réelle : extracted, 120 pages persistées",
    row?.status === "extracted" && row.page_count === 120 && pagesInDb === 120,
    JSON.stringify(row),
  );

  // Confirmation répétée depuis le navigateur : idempotente.
  const repeated = await page.evaluate(async (id) => {
    const responses = await Promise.all(
      [1, 2, 3].map(() =>
        fetch(`/api/analyses/${id}/confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    return Promise.all(responses.map(async (r) => [r.status, (await r.json()).analysis?.status]));
  }, pdfId);
  const pagesAfter = (
    await admin
      .from("document_pages")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", pdfId)
  ).count;
  check(
    S,
    "confirmation répétée : même état, pas de page en double",
    repeated.every(([status, state]) => status === 200 && state === "extracted") &&
      pagesAfter === 120,
    JSON.stringify(repeated),
  );

  await page.reload();
  check(
    S,
    "rechargement de la page : état conservé",
    (await page.innerText("main")).includes("Document prêt"),
  );

  // DOCX valide.
  await page.goto(`${SITE}/analyses/new`);
  check(
    S,
    "quota mis à jour : 2 analyses restantes",
    (await page.innerText("main")).includes("2 / 3"),
  );
  await page.setInputFiles("#document", path.join(FIXTURES, "docx-titres-listes.docx"));
  await page.click('button:has-text("Envoyer le document")');
  await page.waitForURL(/\/analyses\/[0-9a-f-]{36}$/, { timeout: 120_000 });
  const docxId = page.url().split("/").pop();
  const docx = await page.innerText("main");
  check(
    S,
    "DOCX : 4 sections, repère « Section », sans prétendre connaître les pages",
    /Sections\s+4/.test(docx) &&
      docx.includes("Section 1") &&
      docx.includes("pas de pagination fixe") &&
      !/Pages\s+\d/.test(docx),
  );
  check(S, "DOCX : listes restituées", docx.includes("- Automates programmables"));
  if (shots) await page.screenshot({ path: `${shots}/doc-technique-docx.png`, fullPage: true });

  // Documents refusés : message clair, possibilité de recommencer, rien ne reste dans le stockage.
  for (const [file, expected] of [
    ["pdf-faux.pdf", "n'est pas un PDF ou un DOCX valide"],
    ["pdf-scan-simule.pdf", "L'OCR n'est pas encore disponible"],
    ["docx-archive-non-docx.docx", "n'est pas un PDF ou un DOCX valide"],
    ["pdf-corrompu.pdf", "corrompu ou illisible"],
  ]) {
    await page.goto(`${SITE}/analyses/new`);
    await page.setInputFiles("#document", path.join(FIXTURES, file));
    await page.click('button:has-text("Envoyer le document")');
    await alert().waitFor({ timeout: 120_000 });
    const message = await alert().innerText();
    check(
      S,
      `${file} : refusé avec un message compréhensible`,
      message.includes(expected) &&
        (await page.locator('button:has-text("Recommencer")').count()) === 1,
      message,
    );
  }
  if (shots) await page.screenshot({ path: `${shots}/doc-refus.png`, fullPage: true });
  const stored = [];
  for (const folder of (await admin.storage.from(BUCKET).list(owner.id, { limit: 100 })).data ??
    []) {
    for (const file of (await admin.storage.from(BUCKET).list(`${owner.id}/${folder.name}`)).data ??
      [])
      stored.push(`${folder.name}/${file.name}`);
  }
  check(
    S,
    "stockage réel : seuls les 2 documents valides subsistent",
    stored.length === 2 &&
      stored.some((p) => p.startsWith(pdfId)) &&
      stored.some((p) => p.startsWith(docxId)),
    stored.join(" | "),
  );
  await page.goto(`${SITE}/analyses/new`);
  check(
    S,
    "les fichiers refusés n'ont pas consommé de quota (1 restante)",
    (await page.innerText("main")).includes("1 / 3"),
  );

  await page.goto(`${SITE}/dashboard`);
  const list = await page.innerText("main");
  check(
    S,
    "tableau de bord : documents listés avec leur état",
    list.includes("pdf-nombreuses-pages") &&
      list.includes("Document prêt") &&
      list.includes("Analyse échouée"),
  );

  // Second utilisateur : aucune visibilité, aucune action possible.
  const otherContext = await browser.newContext();
  const other = await loginInBrowser(otherContext, intruder.address);
  check(
    S,
    "autre compte : aucun document dans son tableau de bord",
    (await other.innerText("main")).includes("Aucun document"),
  );
  const foreignPage = await other.goto(`${SITE}/analyses/${pdfId}`);
  check(
    S,
    "autre compte : page de l'analyse introuvable (404)",
    foreignPage.status() === 404,
    String(foreignPage.status()),
  );
  const foreignApi = await other.evaluate(async (id) => {
    const call = async (path, method) =>
      (await fetch(path, { method, headers: { "Content-Type": "application/json" } })).status;
    return [
      await call(`/api/analyses/${id}`, "GET"),
      await call(`/api/analyses/${id}/confirm`, "POST"),
      await call(`/api/analyses/${id}/retry`, "POST"),
      await call(`/api/analyses/${id}`, "DELETE"),
    ];
  }, pdfId);
  check(
    S,
    "autre compte : API en 404 (lecture, confirmation, relance, suppression)",
    foreignApi.every((status) => status === 404),
    JSON.stringify(foreignApi),
  );
  check(
    S,
    "le document du propriétaire est intact",
    (await admin.from("analyses").select("status").eq("id", pdfId).single()).data?.status ===
      "extracted",
  );
  await otherContext.close();

  // Requêtes sans session ou d'une autre origine.
  const noSession = await fetch(`${SITE}/api/analyses/${pdfId}`);
  check(S, "API sans session : 401", noSession.status === 401, String(noSession.status));
  const foreignOrigin = await fetch(`${SITE}/api/analyses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://malveillant.test" },
    body: JSON.stringify({ filename: "a.pdf", sizeBytes: 10 }),
  });
  check(
    S,
    "requête modifiante d'une autre origine : 403",
    foreignOrigin.status === 403,
    String(foreignOrigin.status),
  );

  // Aucun secret serveur dans ce que reçoit le navigateur : ni la vraie clé, ni rien qui ait la
  // forme d'une clé secrète. (Le simple préfixe « sb_secret_ » figure dans le code de validation
  // des variables d'environnement et n'est pas un secret.)
  const leaked = appBodies.some(
    (body) => body.includes(SECRET_KEY) || /sb_secret_[A-Za-z0-9_-]{16,}/.test(body),
  );
  check(
    S,
    `aucune clé secrète dans ${appBodies.length} réponses de l'application`,
    appBodies.length > 20 && !leaked,
  );
  check(
    S,
    "les réponses de création ne contiennent pas de chemin d'un autre compte",
    appBodies.every((body) => !body.includes(intruder.id)),
  );

  // Suppression complète depuis l'interface.
  const storagePath = row.storage_path;
  await page.goto(`${SITE}/analyses/${pdfId}`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.click('button:has-text("Supprimer définitivement")');
  await page.waitForURL(`${SITE}/dashboard`);
  check(
    S,
    "suppression : retour au tableau de bord, document absent",
    !(await page.innerText("main")).includes("pdf-nombreuses-pages"),
  );
  const gone = (await admin.from("analyses").select("id").eq("id", pdfId).maybeSingle()).data;
  const pagesLeft = (
    await admin
      .from("document_pages")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", pdfId)
  ).count;
  const objectLeft =
    (await admin.storage.from(BUCKET).list(storagePath.slice(0, storagePath.lastIndexOf("/"))))
      .data ?? [];
  const usageLeft = (
    await admin
      .from("usage_events")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", pdfId)
  ).count;
  check(
    S,
    "base et stockage réels : analyse, pages et fichier supprimés",
    gone === null && pagesLeft === 0 && objectLeft.length === 0,
    JSON.stringify({ gone, pagesLeft, objects: objectLeft.length }),
  );
  check(S, "événement d'usage conservé ; le quota n'est pas rendu", usageLeft === 1);
  const afterDelete = await page.goto(`${SITE}/analyses/${pdfId}`);
  check(S, "page de l'analyse supprimée : 404", afterDelete.status() === 404);
  await page.goto(`${SITE}/analyses/new`);
  check(
    S,
    "après suppression : toujours 1 analyse restante",
    (await page.innerText("main")).includes("1 / 3"),
  );

  // Affichage mobile.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await loginInBrowser(mobile, owner.address);
  await phone.goto(`${SITE}/analyses/${docxId}`);
  const overflow = await phone.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  check(S, "écran technique sur mobile : pas de défilement horizontal", !overflow);
  if (shots) await phone.screenshot({ path: `${shots}/doc-technique-mobile.png`, fullPage: true });
  await phone.goto(`${SITE}/analyses/new`);
  if (shots) await phone.screenshot({ path: `${shots}/doc-nouvelle-mobile.png`, fullPage: true });
  await mobile.close();

  await context.close();
  await removeUserFiles(owner.id);
}

async function isolation(addressA) {
  const S = "Isolation";
  const addressB = email("b");
  const b = await generateLink("signup", addressB, { password: PASSWORD });
  const confirmB = await anonClient().auth.verifyOtp({ type: "email", token_hash: b.tokenHash });
  check(S, "second compte confirmé", !confirmB.error, confirmB.error?.code);

  const { data: userA } = await admin.from("profiles").select("id").eq("email", addressA).single();
  const idA = userA.id;
  const idB = b.user.id;

  // Données créées par le serveur pour chaque compte.
  const analysisOf = {};
  for (const [label, userId] of [
    ["a", idA],
    ["b", idB],
  ]) {
    const id = randomUUID();
    const { error } = await admin.from("analyses").insert({
      id,
      user_id: userId,
      title: `Dossier fictif ${label.toUpperCase()}`,
      original_filename: "dossier-fictif.pdf",
      storage_path: `${userId}/${id}/dossier-fictif.pdf`,
    });
    check(
      S,
      `serveur : création d'une analyse pour ${label.toUpperCase()}`,
      !error,
      error?.message,
    );
    analysisOf[label] = id;
    await admin
      .from("usage_events")
      .insert({ user_id: userId, analysis_id: id, event_type: "analysis_created" });
  }

  const asA = await signIn(addressA, NEW_PASSWORD);
  const asB = await signIn(addressB, PASSWORD);

  const own = await asA.from("analyses").select("id");
  check(
    S,
    "A ne voit que ses analyses",
    own.data?.length === 1 && own.data[0].id === analysisOf.a,
    JSON.stringify(own.data ?? own.error),
  );
  const direct = await asA.from("analyses").select("id").eq("id", analysisOf.b);
  check(
    S,
    "A : accès direct à l'analyse de B -> aucun résultat",
    direct.data?.length === 0,
    JSON.stringify(direct.data ?? direct.error),
  );
  const profiles = await asA.from("profiles").select("id");
  check(S, "A ne voit que son profil", profiles.data?.length === 1 && profiles.data[0].id === idA);
  const usage = await asA.from("usage_events").select("user_id");
  check(
    S,
    "A ne voit que ses événements d'usage",
    usage.data?.length === 1 && usage.data[0].user_id === idA,
  );

  const insert = await asA.from("analyses").insert({
    id: randomUUID(),
    user_id: idA,
    title: "x",
    original_filename: "x.pdf",
    storage_path: `${idA}/x/x.pdf`,
  });
  check(
    S,
    "A ne peut pas créer d'analyse depuis le navigateur",
    insert.error?.code === "42501",
    insert.error?.code,
  );
  const update = await asA
    .from("analyses")
    .update({ title: "modifié" })
    .eq("id", analysisOf.a)
    .select();
  check(
    S,
    "A ne peut pas modifier son analyse depuis le navigateur",
    update.error?.code === "42501",
    update.error?.code ?? JSON.stringify(update.data),
  );
  const del = await asA.from("analyses").delete().eq("id", analysisOf.a).select();
  check(
    S,
    "A ne peut pas supprimer son analyse depuis le navigateur",
    del.error?.code === "42501",
    del.error?.code ?? JSON.stringify(del.data),
  );
  const delUsage = await asA.from("usage_events").delete().eq("user_id", idA).select();
  check(
    S,
    "A ne peut pas effacer ses événements d'usage (quota)",
    delUsage.error?.code === "42501",
    delUsage.error?.code,
  );

  const criteriaA = await asA
    .from("company_criteria")
    .insert({ user_id: idA, expertise: ["Automatisme"] })
    .select();
  check(
    S,
    "A enregistre ses propres critères",
    !criteriaA.error && criteriaA.data?.length === 1,
    criteriaA.error?.message,
  );
  const criteriaForB = await asA.from("company_criteria").insert({ user_id: idB }).select();
  check(
    S,
    "A ne peut pas créer de critères pour B",
    criteriaForB.error?.code === "42501",
    criteriaForB.error?.code,
  );
  const readByB = await asB.from("company_criteria").select("user_id");
  check(
    S,
    "B ne voit pas les critères de A",
    readByB.data?.length === 0,
    JSON.stringify(readByB.data),
  );
  const tamper = await asB
    .from("company_criteria")
    .update({ capacity_notes: "modifié par B" })
    .eq("user_id", idA)
    .select();
  check(S, "B ne peut pas modifier les critères de A", (tamper.data?.length ?? 0) === 0);

  const emailChange = await asA
    .from("profiles")
    .update({ email: "autre@bidlens-recette.test" })
    .eq("id", idA)
    .select();
  check(
    S,
    "A ne peut pas modifier son email dans profiles",
    emailChange.error?.code === "42501",
    emailChange.error?.code,
  );
  const company = await asA
    .from("profiles")
    .update({ company_name: "Nouveau nom fictif" })
    .eq("id", idA)
    .select();
  check(
    S,
    "A peut modifier le nom de sa société",
    company.data?.length === 1,
    company.error?.message,
  );

  const rpc = await asA.rpc("fail_stalled_analyses");
  check(
    S,
    "fonction de maintenance interdite au navigateur",
    rpc.error?.code === "42501",
    rpc.error?.code,
  );

  const transition = await admin
    .from("analyses")
    .update({ status: "completed", verdict: "GO", score: 80, confidence: "high" })
    .eq("id", analysisOf.a)
    .select();
  check(
    S,
    "serveur : transition interdite refusée par la base",
    transition.error?.code === "23514",
    transition.error?.code ?? "acceptée",
  );

  return { idA, idB, asA, analysisOf };
}

async function storage({ idA, idB, asA, analysisOf }) {
  const S = "Stockage";
  const pdf = new Blob([`%PDF-1.4\n% document fictif de recette ${run}\n%%EOF\n`], {
    type: "application/pdf",
  });
  const objectPath = `${idA}/${analysisOf.a}/dossier-fictif.pdf`;
  createdObjects.add(objectPath);

  const publicUrl = await fetch(`${URL_}/storage/v1/object/public/${BUCKET}/${objectPath}`);
  check(S, "aucune URL publique (bucket privé)", publicUrl.status >= 400, String(publicUrl.status));

  const directUpload = await asA.storage.from(BUCKET).upload(`${idA}/libre.pdf`, pdf);
  check(
    S,
    "utilisateur connecté : téléversement direct refusé",
    Boolean(directUpload.error),
    "accepté",
  );
  createdObjects.add(`${idA}/libre.pdf`);

  // Mécanisme prévu en Phase 2 : URL d'envoi signée créée par le serveur pour un chemin imposé.
  const signed = await admin.storage.from(BUCKET).createSignedUploadUrl(objectPath);
  check(
    S,
    "serveur : URL d'envoi signée créée",
    !signed.error && Boolean(signed.data?.token),
    signed.error?.message,
  );

  const otherPath = `${idB}/${analysisOf.b}/detourne.pdf`;
  createdObjects.add(otherPath);
  const hijack = await anonClient()
    .storage.from(BUCKET)
    .uploadToSignedUrl(otherPath, signed.data.token, pdf);
  check(S, "le jeton d'envoi ne vaut pas pour un autre chemin", Boolean(hijack.error), "accepté");

  const upload = await anonClient()
    .storage.from(BUCKET)
    .uploadToSignedUrl(objectPath, signed.data.token, pdf, { contentType: "application/pdf" });
  check(
    S,
    "navigateur : envoi direct vers le bucket avec le jeton",
    !upload.error,
    upload.error?.message,
  );

  const replay = await anonClient()
    .storage.from(BUCKET)
    .uploadToSignedUrl(objectPath, signed.data.token, pdf);
  check(S, "le jeton d'envoi ne peut pas servir deux fois", Boolean(replay.error), "accepté");

  const wrongType = await admin.storage
    .from(BUCKET)
    .createSignedUploadUrl(`${idA}/${analysisOf.a}/image.png`);
  createdObjects.add(`${idA}/${analysisOf.a}/image.png`);
  const png = await anonClient()
    .storage.from(BUCKET)
    .uploadToSignedUrl(
      `${idA}/${analysisOf.a}/image.png`,
      wrongType.data.token,
      new Blob(["x"], { type: "image/png" }),
      { contentType: "image/png" },
    );
  check(S, "type déclaré non autorisé refusé par le bucket", Boolean(png.error), "accepté");

  const ownerDownload = await asA.storage.from(BUCKET).download(objectPath);
  check(
    S,
    "propriétaire connecté : lecture directe refusée",
    Boolean(ownerDownload.error),
    "acceptée",
  );
  const ownerList = await asA.storage.from(BUCKET).list(idA);
  check(
    S,
    "propriétaire connecté : liste vide",
    (ownerList.data?.length ?? 0) === 0,
    JSON.stringify(ownerList.data),
  );

  const serverDownload = await admin.storage.from(BUCKET).download(objectPath);
  const content = serverDownload.data ? await serverDownload.data.text() : "";
  check(
    S,
    "serveur : lecture du fichier, contenu intact",
    content.includes(`recette ${run}`),
    serverDownload.error?.message,
  );

  const info = await admin.storage.from(BUCKET).list(`${idA}/${analysisOf.a}`);
  const listed = info.data?.find((o) => o.name === "dossier-fictif.pdf");
  check(
    S,
    "serveur : taille réelle disponible",
    listed?.metadata?.size === pdf.size,
    JSON.stringify(listed?.metadata),
  );

  const removed = await admin.storage.from(BUCKET).remove([objectPath]);
  check(
    S,
    "serveur : suppression de l'objet",
    !removed.error && removed.data?.length === 1,
    removed.error?.message,
  );
  const again = await admin.storage.from(BUCKET).remove([objectPath]);
  check(
    S,
    "suppression répétée : sans erreur, rien à supprimer",
    !again.error && again.data?.length === 0,
    again.error?.message,
  );
  const gone = await admin.storage.from(BUCKET).download(objectPath);
  check(S, "objet réellement absent après suppression", Boolean(gone.error), "toujours présent");
}

async function deletion({ idA, idB }) {
  const S = "Suppression";
  const count = async (table, column, value) =>
    (await admin.from(table).select("*", { count: "exact", head: true }).eq(column, value)).count;

  const before = await count("usage_events", "user_id", idA);
  const { data: analysis } = await admin.from("analyses").select("id").eq("user_id", idA).single();
  await admin.from("analyses").delete().eq("id", analysis.id);
  check(
    S,
    "analyse supprimée, événements d'usage conservés",
    (await count("analyses", "user_id", idA)) === 0 &&
      (await count("usage_events", "user_id", idA)) === before,
  );

  for (const id of [idA, idB]) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (!error) createdUserIds.delete(id);
  }
  const leftovers = await Promise.all(
    ["profiles", "company_criteria", "analyses", "usage_events"].map((t) =>
      count(t, t === "profiles" ? "id" : "user_id", idA),
    ),
  );
  check(
    S,
    "suppression du compte : cascade complète",
    leftovers.every((n) => n === 0),
    JSON.stringify(leftovers),
  );
}

/**
 * Parcours d'analyse complet dans le navigateur : critères, lancement, fermeture de la page,
 * traitement côté serveur, retour, rapport, citations, détails du scoring, suppression.
 *
 * Le moteur utilisé est celui du serveur de développement. S'il tourne en mode simulé
 * (BIDLENS_AI_MODE=simulated), cette section valide la mécanique et l'interface, pas la
 * qualité d'analyse : la recette le signale explicitement.
 */
async function analysis(browser) {
  const S = "Analyse IA";
  const shots = process.env.RECETTE_SHOTS;
  const DOSSIER = path.resolve(import.meta.dirname, "../tests/fixtures/benchmark/dossier-a.pdf");
  const WORKER_SECRET = process.env.WORKER_SECRET;
  const owner = await confirmedUser("ia-a");
  const intruder = await confirmedUser("ia-b");
  const poll = async (read, until, timeoutMs = 120_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (until(value) || Date.now() > deadline) return value;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };
  const statusOf = async (id) =>
    (
      await admin
        .from("analyses")
        .select("status, verdict, score, error_code")
        .eq("id", id)
        .single()
    ).data;

  // --- Route interne : protégée par un secret, sans session -------------------------------
  const noSecret = await fetch(`${SITE}/api/internal/worker`, { method: "POST" });
  const badSecret = await fetch(`${SITE}/api/internal/worker`, {
    method: "POST",
    headers: { Authorization: `Bearer ${"x".repeat(48)}` },
  });
  check(
    S,
    "route interne de traitement refusée sans secret ou avec un mauvais secret",
    noSecret.status === 401 && badSecret.status === 401,
    `${noSecret.status}/${badSecret.status}`,
  );
  const anonymous = await fetch(`${SITE}/api/analyses/${randomUUID()}/analyze`, {
    method: "POST",
    headers: { Origin: SITE },
  });
  check(S, "lancement refusé sans session", anonymous.status === 401, String(anonymous.status));

  // --- Critères de l'entreprise ----------------------------------------------------------
  let context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const bodies = [];
  const watch = (ctx) =>
    ctx.on("response", async (response) => {
      if (!response.url().startsWith(SITE)) return;
      try {
        bodies.push(await response.text());
      } catch {
        // Réponse sans corps.
      }
    });
  watch(context);
  let page = await loginInBrowser(context, owner.address);
  await page.click('nav a:has-text("Critères")');
  await page.waitForURL(`${SITE}/settings/criteria`);
  await page.fill("#expertise", "Automatisme industriel\nSupervision SCADA");
  await page.fill("#certifications", "ISO 9001\nISO 14001");
  await page.fill("#technologies", "Siemens TIA Portal\nOPC UA");
  await page.fill("#excluded_sectors", "Armement");
  await page.fill("#geographic_scope", "France métropolitaine");
  await page.fill("#minimum_budget", "600 000");
  await page.fill("#maximum_budget", "30000");
  await page.fill("#minimum_lead_time_days", "15");
  await page.click("main button[type=submit]");
  await page.locator("#maximum_budget-error").waitFor();
  check(
    S,
    "critères : budget incohérent refusé, saisie conservée",
    (await page.inputValue("#expertise")).includes("Supervision SCADA") &&
      (await page.inputValue("#minimum_budget")) === "600 000",
  );
  await page.fill("#minimum_budget", "30 000");
  await page.fill("#maximum_budget", "600000");
  await page.click("main button[type=submit]");
  await page.getByText("Vos critères sont enregistrés").waitFor();
  const { data: stored } = await admin
    .from("company_criteria")
    .select("*")
    .eq("user_id", owner.id)
    .single();
  check(
    S,
    "critères enregistrés pour ce seul compte",
    stored?.certifications?.join("|") === "ISO 9001|ISO 14001" &&
      Number(stored?.minimum_budget) === 30000 &&
      Number(stored?.maximum_budget) === 600000 &&
      stored?.minimum_lead_time_days === 15,
    JSON.stringify(stored),
  );
  if (shots) await page.screenshot({ path: `${shots}/ia-criteres.png`, fullPage: true });

  // --- Envoi et extraction du dossier fictif A --------------------------------------------
  await page.goto(`${SITE}/analyses/new`);
  await page.setInputFiles("#document", DOSSIER);
  await page.click('button:has-text("Envoyer le document")');
  await page.waitForURL(/\/analyses\/[0-9a-f-]{36}$/, { timeout: 120_000 });
  const id = page.url().split("/").pop();
  await page.locator("[data-action=analyze]").waitFor();
  const ready = await page.innerText("main");
  const simulated = ready.includes("client SIMULÉ");
  note(
    S,
    simulated
      ? "MOTEUR SIMULÉ (BIDLENS_AI_MODE=simulated) : mécanique et interface validées, aucune mesure de qualité."
      : "moteur réel : le modèle configuré par ANTHROPIC_MODEL est appelé.",
  );
  check(S, "document prêt : bouton de lancement", ready.includes("Document prêt pour l'analyse"));
  if (shots) await page.screenshot({ path: `${shots}/ia-pret.png`, fullPage: true });

  const foreign = await (async () => {
    const other = await browser.newContext();
    const otherPage = await loginInBrowser(other, intruder.address);
    const response = await otherPage.request.post(`${SITE}/api/analyses/${id}/analyze`, {
      headers: { Origin: SITE },
    });
    const view = await otherPage.goto(`${SITE}/analyses/${id}`);
    await other.close();
    return { api: response.status(), page: view?.status() };
  })();
  check(
    S,
    "un autre compte ne peut ni lancer ni voir cette analyse",
    foreign.api === 404 && foreign.page === 404,
    JSON.stringify(foreign),
  );
  check(S, "toujours prête après la tentative", (await statusOf(id)).status === "extracted");

  // --- Lancement, puis fermeture immédiate du navigateur ----------------------------------
  const launched = page.waitForResponse((response) =>
    response.url().endsWith(`/api/analyses/${id}/analyze`),
  );
  await page.click("[data-action=analyze]");
  const launchResponse = await launched;
  await context.close();
  check(
    S,
    "lancement accepté immédiatement (202), page fermée aussitôt",
    launchResponse.status() === 202,
    String(launchResponse.status()),
  );
  const startedAt = Date.now();
  const done = await poll(
    () => statusOf(id),
    (row) => row.status === "completed" || row.status === "failed",
    simulated ? 60_000 : 600_000,
  );
  check(
    S,
    "l'analyse se termine côté serveur, navigateur fermé",
    done.status === "completed",
    JSON.stringify(done),
  );
  note(
    S,
    `terminée ${Math.round((Date.now() - startedAt) / 1000)} s après la fermeture de la page`,
  );
  const { data: job } = await admin
    .from("analysis_jobs")
    .select("status, stage, run_number, lease_owner")
    .eq("analysis_id", id)
    .single();
  check(
    S,
    "traitement enregistré comme réussi, bail libéré",
    job?.status === "succeeded" && job?.lease_owner === null,
    JSON.stringify(job),
  );

  // --- Retour : nouvelle session de navigateur --------------------------------------------
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  watch(context);
  page = await loginInBrowser(context, owner.address);
  const dashboard = await page.innerText("main");
  check(
    S,
    "tableau de bord : verdict et score de l'analyse terminée",
    (await page.locator("[data-verdict]").count()) === 1 && /\d+\/100/.test(dashboard),
  );
  await page.click(`a:has-text("Ouvrir")`);
  await page.waitForURL(`${SITE}/analyses/${id}`);
  await page.locator("[data-report]").waitFor();
  const report = await page.innerText("main");
  const verdict = await page.locator("[data-report] [data-verdict]").getAttribute("data-verdict");
  const score = await page.locator("[data-score]").getAttribute("data-score");
  const coverage = await page.locator("[data-coverage]").getAttribute("data-coverage");
  check(
    S,
    "en-tête : verdict, score, couverture, confiance, raisons du verdict",
    ["GO", "CLARIFY", "NO_GO"].includes(verdict) &&
      String(done.score) === score &&
      Number(coverage) >= 0 &&
      /Confiance (faible|moyenne|élevée)/.test(report) &&
      (await page.locator("[data-verdict-reasons] li").count()) >= 1,
    `${verdict}/${score}/${coverage}`,
  );
  check(
    S,
    "verdict affiché = verdict calculé et enregistré en base",
    verdict === done.verdict,
    `${verdict} / ${done.verdict}`,
  );
  const sections = [
    "blockers",
    "strengths",
    "clarify",
    "dates",
    "requirements",
    "deliverables",
    "documents",
    "risks",
    "contradictions",
    "questions",
    "plan",
    "scoring",
  ];
  const present = await Promise.all(sections.map((key) => page.locator(`section#${key}`).count()));
  check(
    S,
    "les douze rubriques du rapport sont présentes",
    present.every((n) => n === 1),
    present.join(""),
  );
  check(
    S,
    "résultat simulé signalé comme tel (ou absent avec le vrai modèle)",
    report.includes("Résultat SIMULÉ") === simulated,
  );
  check(
    S,
    "avertissement IA responsable affiché",
    (await page.innerText("body")).includes("analyse préparatoire assistée par IA"),
  );

  // --- Citations ----------------------------------------------------------------------------
  const sources = await page.$$eval("[data-source-status]", (items) =>
    items.map((item) => ({
      status: item.getAttribute("data-source-status"),
      text: item.innerText,
    })),
  );
  const verifiedSources = sources.filter((source) => source.status?.startsWith("VERIFIED"));
  check(
    S,
    "citations : repère « Page N », extrait entre guillemets et statut de vérification",
    verifiedSources.length >= 3 &&
      verifiedSources.every(
        (source) => /Page \d+/.test(source.text) && /« .+ »/s.test(source.text),
      ),
    `${verifiedSources.length}/${sources.length}`,
  );
  const { data: pages } = await admin
    .from("document_pages")
    .select("page_number, extracted_text")
    .eq("analysis_id", id);
  const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
  const allText = normalize((pages ?? []).map((p) => p.extracted_text).join(" "));
  const quotes = await page.$$eval('[data-source-status^="VERIFIED"] blockquote', (items) =>
    items.map((item) => item.innerText.replace(/^«\s*/, "").replace(/\s*»$/, "")),
  );
  const missing = quotes.filter((quote) => !allText.includes(normalize(quote)));
  check(
    S,
    "chaque extrait affiché comme vérifié figure mot pour mot dans le texte extrait",
    quotes.length >= 3 && missing.length === 0,
    `${quotes.length} extraits, ${missing.length} introuvables : ${missing.slice(0, 2).join(" | ")}`,
  );
  const unverifiedShown = sources.filter((source) => source.status === "UNVERIFIED");
  check(
    S,
    "un extrait non vérifié n'est jamais présenté comme une preuve",
    unverifiedShown.every((source) => source.text.includes("Non vérifié")) &&
      (await page.locator('[data-group="unverified"] [data-evidence="verified"]').count()) === 0,
    String(unverifiedShown.length),
  );
  check(
    S,
    "informations absentes affichées comme « non trouvées », distinctes des preuves",
    (await page.locator('[data-summary="not_found"]').count()) ===
      (await page.locator('[data-summary="not_found"] [data-evidence="missing"]').count()) &&
      (await page.locator('[data-summary="not_found"] [data-source-status]').count()) === 0,
  );

  // --- Détails du scoring -----------------------------------------------------------------
  const dimensions = await page.$$eval("section#scoring [data-dimension]", (items) =>
    items.map((item) => ({ key: item.getAttribute("data-dimension"), text: item.innerText })),
  );
  const weights = dimensions.map((d) => Number(/Pondération (\d+) %/.exec(d.text)?.[1] ?? 0));
  check(
    S,
    "détails du scoring : sept dimensions, pondérations totalisant 100 %",
    dimensions.length === 7 && weights.reduce((a, b) => a + b, 0) === 100,
    weights.join("+"),
  );
  check(
    S,
    "une dimension non évaluable n'affiche aucune note",
    dimensions
      .filter((d) => d.text.includes("Non évaluable"))
      .every((d) => !/\d+ \/ 100/.test(d.text)),
  );
  check(
    S,
    "statistiques de citations affichées",
    /Citations : \d+ retrouvées dans le document sur \d+ produites/.test(report),
  );
  const { data: resultRow } = await admin
    .from("analysis_results")
    .select("model_name, schema_version, prompt_version, scoring_version, coverage, metrics")
    .eq("analysis_id", id)
    .single();
  check(
    S,
    "résultat enregistré avec modèle exact et versions",
    Boolean(resultRow?.model_name) &&
      resultRow?.schema_version === "result-1" &&
      Boolean(resultRow?.prompt_version) &&
      Boolean(resultRow?.scoring_version) &&
      String(resultRow?.coverage) === coverage,
    JSON.stringify({ ...resultRow, metrics: undefined }),
  );
  note(
    S,
    `modèle enregistré : ${resultRow?.model_name} ; appels : ${resultRow?.metrics?.api_calls} ; tokens ${resultRow?.metrics?.usage?.inputTokens}/${resultRow?.metrics?.usage?.outputTokens} ; coût estimé : ${resultRow?.metrics?.estimated_cost_usd ?? "non calculable"}`,
  );
  if (shots) await page.screenshot({ path: `${shots}/ia-rapport.png`, fullPage: true });

  // --- Aucun secret, aucun coût dans ce que reçoit le navigateur ---------------------------
  const received = bodies.join("\n");
  check(
    S,
    "aucun secret dans les réponses reçues par le navigateur",
    !received.includes(SECRET_KEY) &&
      !(WORKER_SECRET && received.includes(WORKER_SECRET)) &&
      !/sk-ant-[A-Za-z0-9_-]{8,}/.test(received),
  );
  const api = await page.request.get(`${SITE}/api/analyses/${id}`);
  const apiBody = await api.text();
  check(
    S,
    "l'API ne renvoie ni chemin de stockage, ni coût, ni tokens",
    api.status() === 200 && !/storage_path|estimated_cost|input_tokens|inputTokens/.test(apiBody),
  );

  // --- Progression réelle, reprise par la route interne, sans rechargement manuel -----------
  await page.goto(`${SITE}/analyses/new`);
  await page.setInputFiles("#document", {
    name: "dossier-a-progression.pdf",
    mimeType: "application/pdf",
    buffer: (await import("node:fs")).readFileSync(DOSSIER),
  });
  await page.click('button:has-text("Envoyer le document")');
  await page.waitForURL(/\/analyses\/[0-9a-f-]{36}$/, { timeout: 120_000 });
  const second = page.url().split("/").pop();
  await page.locator("[data-action=analyze]").waitFor();
  // Mise en file directe : aucun exécutant n'est déclenché, l'analyse reste en attente.
  const { data: enqueued, error: enqueueError } = await admin.rpc("enqueue_analysis_job", {
    p_analysis_id: second,
    p_user_id: owner.id,
    p_criteria_snapshot: null,
    p_max_runs: 3,
  });
  check(
    S,
    "mise en file directe acceptée",
    enqueued?.outcome === "enqueued",
    enqueueError?.message,
  );
  await page.reload();
  await page.locator('[data-step="prepare"][data-state="active"]').waitFor();
  const progress = await page
    .locator("[role=status]")
    .filter({ hasText: "Analyse en cours" })
    .innerText();
  check(
    S,
    "progression : sept états métier, étape réelle active, aucun pourcentage",
    (await page.locator("[data-step]").count()) === 7 &&
      progress.includes("Extraction des exigences") &&
      progress.includes("Vérification des sources") &&
      progress.includes("Calcul du score") &&
      !/%/.test(progress),
  );
  check(
    S,
    "pendant l'analyse : fermeture de page possible annoncée, pas de bouton de lancement",
    progress.includes("Vous pouvez fermer cette page") &&
      (await page.locator("[data-action=analyze]").count()) === 0,
  );
  if (shots) await page.screenshot({ path: `${shots}/ia-progression.png`, fullPage: true });
  await admin.from("analysis_jobs").update({ stage: "verify_citations" }).eq("id", enqueued.job_id);
  await page
    .locator('[data-step="verify_citations"][data-state="active"]')
    .waitFor({ timeout: 15_000 });
  check(
    S,
    "la progression suit l'état enregistré en base, sans action de l'utilisateur",
    (await page.locator('[data-step="extract_facts"][data-state="done"]').count()) === 1,
  );
  if (WORKER_SECRET) {
    const kick = await fetch(`${SITE}/api/internal/worker`, {
      method: "POST",
      headers: { Authorization: `Bearer ${WORKER_SECRET}` },
    });
    check(
      S,
      "route interne acceptée avec le secret (202)",
      kick.status === 202,
      String(kick.status),
    );
    await page.locator("[data-report]").waitFor({ timeout: simulated ? 60_000 : 600_000 });
    check(
      S,
      "l'analyse en attente est reprise par la route interne ; le rapport s'affiche seul",
      (await statusOf(second)).status === "completed",
    );
    const { data: snapshot } = await admin
      .from("analysis_results")
      .select("structured_result")
      .eq("analysis_id", second)
      .single();
    check(
      S,
      "sans critères figés au lancement : verdict provisoire, jamais GO",
      snapshot?.structured_result?.verdict?.provisional === true &&
        snapshot?.structured_result?.verdict?.value !== "GO" &&
        (await page.innerText("main")).includes("Verdict provisoire"),
      JSON.stringify(snapshot?.structured_result?.verdict),
    );
  } else {
    note(S, "WORKER_SECRET absent : reprise par la route interne non testée.");
  }

  // --- Quota et suppression ------------------------------------------------------------------
  const { count: attempts } = await admin
    .from("usage_events")
    .select("*", { count: "exact", head: true })
    .eq("user_id", owner.id)
    .eq("event_type", "analysis_attempt");
  const { count: quota } = await admin
    .from("usage_events")
    .select("*", { count: "exact", head: true })
    .eq("user_id", owner.id)
    .eq("event_type", "analysis_created");
  check(
    S,
    "deux analyses décomptées (à l'extraction), une tentative journalisée par analyse",
    quota === 2 && attempts === (WORKER_SECRET ? 2 : 1),
    `${quota}/${attempts}`,
  );

  await page.goto(`${SITE}/analyses/${id}`);
  await page.locator("[data-report]").waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await page.click('button:has-text("Supprimer définitivement")');
  await page.waitForURL(`${SITE}/dashboard`);
  const leftovers = await Promise.all(
    ["analysis_results", "analysis_jobs", "document_pages"].map(
      async (table) =>
        (await admin.from(table).select("*", { count: "exact", head: true }).eq("analysis_id", id))
          .count,
    ),
  );
  const { data: gone } = await admin.from("analyses").select("id").eq("id", id).maybeSingle();
  const { data: files } = await admin.storage.from(BUCKET).list(`${owner.id}/${id}`);
  check(
    S,
    "suppression : analyse, résultat, traitements, pages et fichier supprimés",
    gone === null && leftovers.every((n) => n === 0) && (files ?? []).length === 0,
    JSON.stringify({ leftovers, files: (files ?? []).length }),
  );
  const { count: quotaAfter } = await admin
    .from("usage_events")
    .select("*", { count: "exact", head: true })
    .eq("user_id", owner.id)
    .eq("event_type", "analysis_created");
  const { data: kept } = await admin.from("usage_events").select("*").eq("user_id", owner.id);
  check(
    S,
    "la suppression ne rend pas d'analyse ; le journal restant ne contient aucun contenu",
    quotaAfter === 2 && !/Valfictif|dossier-a|ISO 9001|pompage/.test(JSON.stringify(kept)),
  );
  const deletedView = await page.goto(`${SITE}/analyses/${id}`);
  check(S, "analyse supprimée : page introuvable", deletedView?.status() === 404);
  await removeUserFiles(owner.id);
  await context.close();
}

async function cleanup() {
  if (createdObjects.size > 0) await admin.storage.from(BUCKET).remove([...createdObjects]);
  for (const id of createdUserIds) await admin.auth.admin.deleteUser(id);
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const remaining = (data?.users ?? []).filter((u) => u.email?.endsWith("@bidlens-recette.test"));
  for (const user of remaining) await admin.auth.admin.deleteUser(user.id);
  const after = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const still = (after.data?.users ?? []).filter((u) =>
    u.email?.endsWith("@bidlens-recette.test"),
  ).length;
  check("Nettoyage", "aucun compte de recette restant", still === 0, String(still));
}

const { chromium } = require("playwright");
// Derrière un proxy sortant, le navigateur doit l'utiliser pour joindre Supabase (envoi direct).
const proxyServer = process.env.HTTPS_PROXY ?? process.env.https_proxy;
const browser = await chromium.launch(
  proxyServer ? { proxy: { server: proxyServer, bypass: "localhost,127.0.0.1" } } : {},
);
let failed = false;
try {
  const { address } = await accounts(browser);
  await smtp(browser);
  await documents(browser);
  await analysis(browser);
  const context = await isolation(address);
  await storage(context);
  await deletion(context);
} catch (error) {
  failed = true;
  console.error("ERREUR", error instanceof Error ? error.message : error);
} finally {
  await cleanup().catch((error) => console.error("nettoyage :", error.message));
  await browser.close();
}
const ok = results.filter((r) => r.ok).length;
console.log(
  `\n${ok}/${results.length} contrôles réussis${failed ? " — recette interrompue par une erreur" : ""}`,
);
process.exit(!failed && ok === results.length ? 0 : 1);
