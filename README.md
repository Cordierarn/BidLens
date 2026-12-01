# BidLens

> Décidez en quelques minutes si un appel d'offres mérite votre temps.

BidLens est un MVP SaaS B2B qui aide les petites sociétés techniques à qualifier un appel
d'offres (PDF texte ou DOCX) : synthèse Go / No-Go / À clarifier, exigences, pièces, risques
et questions, chaque élément étant relié à sa page source.

> **Avertissement.** BidLens fournit une analyse préparatoire assistée par IA. Les résultats
> peuvent être incomplets ou inexacts. Vérifiez les exigences dans les documents sources avant
> toute décision, engagement contractuel ou soumission.

## État d'avancement

| Phase         | Contenu                                                                            | État       |
| ------------- | ---------------------------------------------------------------------------------- | ---------- |
| 1. Fondations | Architecture, design system, authentification, schéma SQL, RLS, états des analyses | **Livrée** |
| 2. Documents  | Téléversement, stockage privé, extraction PDF/DOCX, suppression                    | **Livrée** |
| 3. Analyse    | Moteur d'analyse, citations vérifiées, score, verdict, rapport, évaluation         | En recette |
| 4. Expérience | Tableau de bord, landing complète, export                                          | À venir    |
| 5. Qualité    | Revue sécurité, accessibilité, recette, déploiement                                | À venir    |

Ce qui fonctionne aujourd'hui : comptes, critères de l'entreprise, envoi direct d'un PDF ou
d'un DOCX vers un stockage privé, extraction du texte, lancement d'une analyse qui se poursuit
côté serveur page fermée, rapport Go / No-Go / À clarifier avec citations vérifiées et détail
du score, suppression complète.

**Vérifié sur le projet Supabase réel** : migrations, politiques RLS, authentification,
stockage privé, pipeline documentaire, file d'attente des analyses, reprises, enregistrement
des résultats et parcours complet dans le navigateur (`npm run test:supabase`,
`npm run recette:supabase`).

**Non vérifié à ce jour** : la réception réelle d'un email et les modèles d'emails
personnalisés ([docs/supabase-setup.md](docs/supabase-setup.md)) ; le déclencheur périodique
de bout en bout, qui exige un déploiement en https. L'état des mesures avec un vrai modèle
(qualité, coût, durée) est tenu à jour dans
[docs/analysis-engine.md](docs/analysis-engine.md), section « État de validation ».

## Prérequis

- Node.js 22 ou plus récent, npm 10 ou plus récent.
- Un projet Supabase (offre gratuite, région européenne).
- Pour les tests SQL uniquement : un PostgreSQL 16 local.

## Installation

```bash
npm install
```

```bash
cp .env.example .env.local
```

Renseignez ensuite `.env.local` (voir [Variables d'environnement](#variables-denvironnement))
et suivez [docs/supabase-setup.md](docs/supabase-setup.md) pour préparer le projet Supabase.

## Développement

```bash
npm run dev
```

L'application est servie sur http://localhost:3000.

Si une variable Supabase obligatoire est absente ou invalide, les pages d'authentification et
l'espace privé affichent un écran « Configuration incomplète » listant les variables
concernées (noms uniquement, jamais de valeur). En production, le message est générique.

## Variables d'environnement

| Variable                               | Obligatoire     | Exposée au navigateur | Rôle                                                                |
| -------------------------------------- | --------------- | --------------------- | ------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Oui             | Oui                   | URL du projet Supabase                                              |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Oui             | Oui                   | Clé publique (publishable ou anon)                                  |
| `NEXT_PUBLIC_SITE_URL`                 | Oui             | Oui                   | Origine de l'application, utilisée dans les liens envoyés par email |
| `SUPABASE_SECRET_KEY`                  | Dès la Phase 2  | **Non**               | Clé secrète (secret ou service_role), contourne la RLS              |
| `ANTHROPIC_API_KEY`                    | Pour analyser   | **Non**               | Clé API Anthropic                                                   |
| `ANTHROPIC_MODEL`                      | Pour analyser   | **Non**               | Identifiant exact du modèle ; aucune valeur par défaut              |
| `ANTHROPIC_EVAL_MODEL`                 | Non             | **Non**               | Second modèle comparé par `npm run benchmark`                       |
| `WORKER_SECRET`                        | Pour analyser   | **Non**               | Secret de la route interne de traitement (32 caractères minimum)    |
| `BIDLENS_AI_MODE`                      | Non             | **Non**               | `simulated` : client simulé de développement, refusé en production  |
| `MAX_UPLOAD_SIZE_MB`                   | Non (défaut 20) | Non                   | Taille maximale d'un document                                       |
| `FREE_ANALYSIS_LIMIT`                  | Non (défaut 3)  | Non                   | Analyses gratuites par compte                                       |

La validation est stricte ([src/lib/env/parse.ts](src/lib/env/parse.ts)) : valeurs d'exemple
rejetées, `https` exigé hors `localhost`, et une clé secrète placée dans une variable
publique est refusée avec un message explicite.

Les variables `NEXT_PUBLIC_*` sont intégrées au moment du build : elles doivent être définies
avant `npm run build`.

## Commandes

| Commande                                  | Effet                                                  |
| ----------------------------------------- | ------------------------------------------------------ |
| `npm run dev`                             | Serveur de développement                               |
| `npm run build`                           | Build de production                                    |
| `npm run lint`                            | ESLint                                                 |
| `npm run typecheck`                       | Types de routes puis `tsc --noEmit`                    |
| `npm run format` / `npm run format:check` | Prettier                                               |
| `npm test`                                | Tests unitaires (aucun service requis)                 |
| `npm run test:db`                         | Tests SQL : migrations, RLS, transitions, suppressions |
| `npm run check`                           | Lint, typecheck, format et tests unitaires             |
| `npm run test:supabase`                   | Tests d'intégration sur le projet Supabase réel        |
| `npm run recette:supabase`                | Recette dans un navigateur, application démarrée       |
| `npm run benchmark`                       | Évaluation sur les dossiers fictifs (appels payants)   |
| `npm run fixtures`                        | Régénère les documents fictifs de test                 |
| `npm run models`                          | Liste les modèles disponibles pour la clé Anthropic    |

## Tests

### Tests unitaires

```bash
npm test
```

Ils couvrent la validation d'environnement, les statuts et transitions, les redirections,
l'authentification, la journalisation, les dates, tout le pipeline documentaire (noms,
validation, extraction, qualité, segmentation) et le service d'analyse (idempotence, quota,
relance, isolation, suppression) avec un stockage en mémoire, ainsi que le moteur d'analyse :
vérification des citations, doublons, contradictions, scoring, verdict, découpage en lots,
reprises, protections contre les injections, modèle de présentation du rapport et métriques
du jeu d'évaluation. Le modèle y est remplacé par des réponses écrites à la main : ces tests
vérifient la mécanique, pas la qualité d'analyse.

### Tests SQL (RLS et machine à états)

Ils s'exécutent sur un PostgreSQL **local**, dans une base jetable créée puis supprimée à
chaque exécution. Fournissez une connexion superutilisateur :

```bash
export TEST_DATABASE_URL="postgresql://UTILISATEUR:MOT_DE_PASSE@127.0.0.1:5432/postgres"
```

```bash
npm run test:db
```

Sans `TEST_DATABASE_URL`, la commande échoue avec un message explicite : elle ne passe jamais
silencieusement.

Ces tests appliquent les vraies migrations de `supabase/migrations` par-dessus un simulacre
minimal de l'environnement Supabase ([tests/db/support/supabase-shim.sql](tests/db/support/supabase-shim.sql) :
rôles, `auth.users`, `auth.uid()`, `storage.buckets`). Ils valident les politiques RLS, les
privilèges, les contraintes et les triggers. Ils **ne valident pas** Supabase lui-même
(authentification, API, stockage).

### Tests contre le projet Supabase réel

Ils exigent `.env.local` complet, dont `SUPABASE_SECRET_KEY`. Ils créent des comptes de test
(`@bidlens-recette.test`), des analyses et des fichiers dans le projet, puis les suppriment.

```bash
npm run test:supabase
```

```bash
npm run dev
```

```bash
npm run recette:supabase
```

Le premier exerce le service documentaire et le moteur d'analyse (file d'attente, baux,
reprises, résultats, isolation) contre la vraie base et le vrai stockage, avec un modèle
remplacé par des réponses écrites à la main. Le second déroule les parcours dans un navigateur
(Playwright requis), application démarrée, jusqu'au rapport d'analyse ; il indique en clair si
le serveur tourne avec le client simulé.

### Évaluation du moteur

```bash
npm run benchmark
```

Analyse les huit dossiers fictifs avec le modèle configuré (appels réels, payants) et écrit un
rapport dans `benchmark-reports/`. Voir [docs/analysis-engine.md](docs/analysis-engine.md),
section « Évaluation ».

Derrière un proxy sortant, préfixez ces commandes par `NODE_USE_ENV_PROXY=1`.

Les documents utilisés sont fictifs : voir [tests/fixtures/README.md](tests/fixtures/README.md).

## Structure

```
src/app/(marketing)/   Pages publiques
src/app/(auth)/        Connexion, inscription, mot de passe, confirmation par email
src/app/(app)/         Espace privé (session exigée)
src/components/        Composants d'interface (ui, layout, auth)
src/lib/env/           Validation des variables d'environnement
src/lib/supabase/      Clients navigateur, serveur, administrateur, proxy de session
src/lib/auth/          Session, schémas de formulaires, traduction des erreurs
src/lib/analysis/      Statuts et transitions des analyses
src/lib/analyses/      Service d'analyse, accès aux données, appels du navigateur
src/lib/documents/     Validation, extraction PDF/DOCX, segmentation, stockage
src/app/api/analyses/  Routes : création, confirmation, relance, suppression
src/lib/errors/        Codes d'erreur stables
src/lib/i18n/fr.ts     Tous les textes de l'interface
src/proxy.ts           Rafraîchissement de session et redirections d'accès
supabase/migrations/   Schéma SQL, RLS, bucket privé
supabase/templates/    Modèles d'emails (confirmation, réinitialisation)
tests/unit/            Tests unitaires
tests/db/              Tests SQL
tests/supabase/        Tests d'intégration contre le projet Supabase réel
tests/fixtures/        Documents fictifs
scripts/               Recette Supabase, génération des documents fictifs
fixtures/demo/         Données fictives
docs/                  Documentation
```

## Documentation

- [docs/architecture.md](docs/architecture.md) — architecture et décisions techniques
- [docs/data-model.md](docs/data-model.md) — tables, RLS, données conservées après suppression
- [docs/document-pipeline.md](docs/document-pipeline.md) — envoi, validation, extraction, segmentation, suppression
- [docs/analysis-lifecycle.md](docs/analysis-lifecycle.md) — statuts, transitions, idempotence
- [docs/analysis-engine.md](docs/analysis-engine.md) — moteur d'analyse : étapes, citations, scoring, file d'attente, secrets, évaluation
- [docs/supabase-setup.md](docs/supabase-setup.md) — configuration du projet Supabase et recette
- [docs/backlog.md](docs/backlog.md) — éléments différés

## Déploiement

Aucun déploiement n'est prévu à ce stade. Les instructions seront ajoutées en Phase 5.
