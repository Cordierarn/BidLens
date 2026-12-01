/**
 * Recette automatisée contre un VRAI projet Supabase (comptes, isolation, stockage).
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
    "aucun résultat IA annoncé",
    technical.includes("L'analyse IA n'est pas encore disponible") &&
      !/Go\b|No-Go|score/i.test(technical.replace("Go/No-Go n'est produit", "")),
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
