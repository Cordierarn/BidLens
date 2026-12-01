# Configuration du projet Supabase

> **État de vérification.** Les migrations sont appliquées au projet réel. La recette
> automatisée (`npm run recette:supabase`) et les tests d'intégration (`npm run test:supabase`)
> y passent intégralement : comptes, isolation, stockage privé, pipeline documentaire,
> suppression. Deux points restent non vérifiés : la
> réception réelle d'un email et les modèles d'emails personnalisés (voir « Envoi des emails »).

## 1. Créer le projet

1. Créez un projet sur l'offre gratuite, dans une **région européenne**.
2. Conservez le mot de passe de la base dans un gestionnaire de secrets.

Un projet gratuit est mis en pause après une période d'inactivité : relancez-le depuis le
dashboard si l'application ne répond plus.

## 2. Appliquer les migrations

Appliquez les fichiers de `supabase/migrations` **dans l'ordre de leur nom**.

Depuis le dashboard : SQL Editor, collez le contenu de chaque fichier, exécutez, passez au
suivant.

1. `20261201000100_initial_schema.sql`
2. `20261201000200_rls_and_privileges.sql`
3. `20261201000300_storage_documents_bucket.sql`
4. `20261202000100_document_pipeline.sql`
5. `20261202000200_pending_upload_uniqueness.sql`
6. `20261203000100_analysis_jobs.sql`
7. `20261203000200_analysis_dispatch.sql`

La dernière active les extensions `pg_cron` et `pg_net` et planifie deux tâches : le
déclencheur des analyses (chaque minute) et la maintenance (toutes les cinq minutes). Elle ne
contient aucun secret : les deux secrets du déclencheur s'ajoutent dans Vault après le
déploiement, voir [analysis-engine.md](analysis-engine.md), « Secrets du déclencheur
périodique ». Tant qu'ils sont absents, le déclencheur ne fait rien.

Les sept migrations du dépôt sont déjà appliquées au projet, et enregistrées dans
`supabase_migrations.schema_migrations` pour que la CLI ne tente pas de les rejouer.

Pour les suivantes, avec la CLI Supabase (commande non testée dans ce dépôt) :

```bash
npx supabase login
```

```bash
npx supabase link --project-ref VOTRE_REFERENCE_DE_PROJET
```

```bash
npx supabase db push
```

## 3. Authentification

Dans **Authentication** :

| Réglage                                                | Valeur                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| Fournisseur Email                                      | Activé                                                                |
| Confirm email                                          | **Activé**                                                            |
| Longueur minimale du mot de passe                      | 12                                                                    |
| Inscriptions anonymes, téléphone, fournisseurs sociaux | Désactivés                                                            |
| Site URL                                               | L'origine de l'application (`http://localhost:3000` en développement) |
| Redirect URLs                                          | `http://localhost:3000/auth/confirm`, puis l'équivalent en production |

### Modèles d'emails

L'application attend des liens vers `/auth/confirm` contenant un `token_hash`. Dans
**Authentication > Emails**, remplacez le contenu de deux modèles par les fichiers du dépôt :

| Modèle         | Fichier                                | Objet suggéré                                    |
| -------------- | -------------------------------------- | ------------------------------------------------ |
| Confirm signup | `supabase/templates/confirmation.html` | Confirmez votre adresse email — BidLens          |
| Reset password | `supabase/templates/recovery.html`     | Réinitialisation de votre mot de passe — BidLens |

Sans cette étape, les liens par défaut de Supabase ne fonctionnent que dans le navigateur qui
a fait la demande et peuvent être consommés par les analyseurs de liens des messageries.

### Envoi des emails

Le fournisseur SMTP intégré de Supabase est **réservé aux essais** : son volume est très
limité (2 emails par heure sur ce projet) et ses conditions d'envoi sont restreintes. Avant
toute ouverture publique, configurez un SMTP tiers dans
**Authentication > Emails > SMTP Settings**. Ce point est hors code.

**Constaté sur le projet réel** : sur l'offre gratuite, tant que le fournisseur d'emails par
défaut est utilisé, Supabase **refuse toute modification des modèles d'emails** (objets
compris). Les deux modèles du dépôt ne peuvent donc être installés qu'après la configuration
d'un SMTP tiers. D'ici là :

- les emails partent avec les modèles par défaut de Supabase, en anglais ;
- leur lien passe par Supabase puis revient sur `/auth/confirm?code=…`, que l'application
  sait traiter, mais uniquement dans le navigateur qui a fait la demande ;
- ce lien peut être consommé par un analyseur de liens de messagerie avant l'utilisateur.

Les adresses de domaines non valides (par exemple `.test`) sont refusées à l'inscription par
Supabase ; l'application affiche alors « Cette adresse email n'est pas acceptée ».

## 4. Stockage

La migration crée le bucket `documents`. Vérifiez dans **Storage** :

- le bucket est **privé** (pas de mention « Public ») ;
- la limite de taille est de 20 Mo ;
- les types autorisés sont PDF et DOCX ;
- **aucune politique** n'est définie pour ce bucket.

## 5. Clés

Dans **Project Settings > API** (ou **API Keys**), copiez dans `.env.local` :

| Variable                               | Valeur                                             |
| -------------------------------------- | -------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | URL du projet                                      |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Clé publishable (ou anon)                          |
| `SUPABASE_SECRET_KEY`                  | Clé secret (ou service_role) — ne jamais l'exposer |
| `NEXT_PUBLIC_SITE_URL`                 | `http://localhost:3000` en développement           |

Ne collez jamais ces clés dans une conversation, un ticket ou un commit.

## Recette automatisée

```bash
npm run dev
```

```bash
npm run recette:supabase
```

Le script [scripts/supabase-recette.mjs](../scripts/supabase-recette.mjs) crée des comptes de
test (`@bidlens-recette.test`), déroule les parcours dans un navigateur et interroge l'API avec
de vrais jetons, puis supprime tout ce qu'il a créé. Les liens de confirmation sont obtenus par
l'API d'administration : il n'envoie aucun email. Il exige `.env.local` complet, dont
`SUPABASE_SECRET_KEY`, et Playwright.

Il couvre les comptes, l'isolation entre deux utilisateurs, le stockage privé, la suppression,
le parcours documentaire complet (envoi direct, validation, extraction, aperçu, refus) et le
parcours d'analyse : critères, lancement, fermeture de la page, traitement côté serveur,
retour, rapport, citations, détails du scoring, reprise par la route interne, suppression.

La section « Analyse IA » utilise le moteur du serveur de développement et indique en clair
s'il s'agit du client simulé (`BIDLENS_AI_MODE=simulated`) : dans ce cas elle valide la
mécanique et l'interface, pas la qualité d'analyse. Elle exige `WORKER_SECRET` dans
`.env.local`.

Dernière exécution sur le projet réel : 132 contrôles réussis sur 132, moteur simulé.

Derrière un proxy sortant, Node n'utilise pas les variables de proxy par défaut : lancez
l'application et la recette avec `NODE_USE_ENV_PROXY=1`.

## Recette manuelle

Les points ci-dessous sont couverts par le script, à l'exception de la réception réelle d'un
email. À dérouler à la main après la configuration d'un SMTP tiers.

**Comptes**

- [ ] Créer un compte : le message « un message de confirmation vient d'être envoyé » s'affiche.
- [ ] Se connecter avant confirmation : message « adresse email pas encore confirmée ».
- [ ] Ouvrir le lien reçu : la page « Confirmer votre adresse email » s'affiche ; « Continuer »
      mène au tableau de bord.
- [ ] Dans la table `profiles`, une ligne existe avec l'adresse et le nom de société saisis.
- [ ] Se déconnecter, puis ouvrir `/dashboard` : redirection vers la connexion.
- [ ] Se connecter avec un mauvais mot de passe : « Adresse email ou mot de passe incorrect ».
- [ ] Mot de passe oublié : même message pour une adresse connue et inconnue.
- [ ] Ouvrir le lien de réinitialisation, choisir un nouveau mot de passe, se reconnecter avec.
- [ ] Rouvrir un lien déjà utilisé : « Ce lien est invalide ou a expiré ».

**Isolation** (SQL Editor, avec deux comptes A et B)

- [ ] Connecté en A dans l'application, aucune donnée de B n'est visible.
- [ ] Depuis la console du navigateur, une requête directe sur `analyses` avec la clé publique
      ne renvoie que les lignes de A, et toute écriture est refusée.

**Stockage**

- [ ] Une URL publique du type `…/storage/v1/object/public/documents/…` renvoie une erreur.
- [ ] Le bucket n'a aucune politique.

**Configuration**

- [ ] Retirer `NEXT_PUBLIC_SUPABASE_URL` de `.env.local` et redémarrer : `/login` affiche
      « Configuration incomplète » avec le nom de la variable.
