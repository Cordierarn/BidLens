# Configuration du projet Supabase

> **État de vérification.** Les migrations et les politiques RLS sont testées sur un
> PostgreSQL local. Rien de ce document n'a encore été exécuté contre un vrai projet Supabase :
> suivez la [recette après connexion](#recette-après-connexion) pour le valider.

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

Ou avec la CLI Supabase (non testé dans ce dépôt) :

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
limité et ses conditions d'envoi sont restreintes. Avant toute ouverture publique, configurez
un SMTP tiers dans **Authentication > Emails > SMTP Settings**. Ce point est hors code.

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

## Recette après connexion

À dérouler une fois le projet connecté. Cochez chaque point.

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
