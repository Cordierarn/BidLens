# Pipeline documentaire (Phase 2)

Du choix du fichier au texte extrait. Aucune analyse IA n'intervient dans cette phase.

## Vue d'ensemble

```
Navigateur                    Application (serveur)                     Supabase
    │ 1. POST /api/analyses        │                                        │
    │   { nom, taille annoncés }   │ authentifie, vérifie le quota,         │
    │─────────────────────────────►│ crée la ligne `pending_upload`,        │
    │                              │ génère identifiant, nom sûr et chemin ─► URL d'envoi signée
    │◄─────────────────────────────│ { analyse, URL signée, type à déclarer}│
    │ 2. PUT du fichier ─────────────────────────────────────────────────────► bucket privé
    │    (direct, avec progression)│                                        │
    │ 3. POST …/confirm            │ télécharge, valide le contenu réel ◄───│
    │─────────────────────────────►│ `uploaded` → `extracting`              │
    │                              │ extrait pages ou sections              │
    │                              │ complete_extraction() : quota + pages ─► `extracted`
    │◄─────────────────────────────│ état de l'analyse                      │
    │ 4. /analyses/{id}            │ lit avec la session de l'utilisateur ◄─│ (RLS)
```

Le fichier ne passe jamais par une route de l'application : seuls son nom et sa taille
annoncés y transitent.

## Modules

| Rôle                                   | Fichier                                                    |
| -------------------------------------- | ---------------------------------------------------------- |
| Noms de fichiers et chemin de stockage | `src/lib/documents/filename.ts`                            |
| Contrôles du navigateur (confort)      | `src/lib/documents/client-validation.ts`                   |
| Lecture ZIP bornée                     | `src/lib/documents/zip.ts`                                 |
| Validation autoritative                | `src/lib/documents/validate.ts`                            |
| Extraction PDF / DOCX                  | `src/lib/documents/extract-pdf.ts`, `extract-docx.ts`      |
| Structure et découpage DOCX            | `src/lib/documents/html-blocks.ts`, `segment.ts`           |
| Nettoyage et qualité                   | `src/lib/documents/text.ts`, `quality.ts`                  |
| Stockage privé                         | `src/lib/documents/storage.ts`                             |
| Accès aux données                      | `src/lib/analyses/store.ts`                                |
| Orchestration                          | `src/lib/analyses/service.ts`                              |
| Routes                                 | `src/app/api/analyses/**`                                  |
| Paramètres et seuils                   | `src/lib/config/extraction.ts`, `src/lib/config/limits.ts` |

## Envoi direct par URL signée

1. Le serveur crée l'analyse, puis appelle `createSignedUploadUrl` de Supabase Storage avec la
   clé secrète, pour le chemin `{user_id}/{analysis_id}/{nom_sûr}` qu'il a lui-même construit.
2. Le navigateur envoie le fichier par une requête `PUT` vers cette URL, avec la seule clé
   publique. Le jeton contenu dans l'URL est lié à ce chemin, valable deux heures et utilisable
   une seule fois.
3. Le bucket n'a aucune politique : hors de cette URL, le navigateur ne peut ni écrire, ni
   lire, ni lister. Le bucket limite aussi la taille (20 Mo) et les types déclarés.

L'URL est créée sans l'option de remplacement : un fichier déjà reçu, donc déjà validé, ne
peut pas être écrasé.

Le nom d'objet ne contient que `[a-z0-9-]` et une extension imposée par le serveur. Le nom
d'origine, nettoyé, n'est conservé qu'en base pour l'affichage.

## Validation autoritative

Effectuée par le serveur sur les octets téléchargés depuis le stockage. Ni l'extension, ni le
type annoncé par le navigateur, ni le type enregistré par le stockage ne servent de preuve.

1. Taille réelle : non nulle, inférieure ou égale à la limite configurée.
2. Format réel :
   - **PDF** : en-tête `%PDF-x.y` dans les 1024 premiers octets.
   - **DOCX** : signature ZIP, puis lecture du répertoire central. Les parties
     `[Content_Types].xml`, `_rels/.rels` et `word/document.xml` doivent exister, et le type de
     contenu principal doit être celui d'un document Word. Un ZIP quelconque est refusé.
   - Signature OLE (ancien `.doc`, document Office chiffré) : refusée.
3. Cohérence : le format réel doit correspondre à l'extension annoncée à la création.
4. Refus propres au DOCX : entrée chiffrée, projet de macros (`vbaProject.bin`) ou type de
   contenu « avec macros », chemin d'entrée suspect.
5. Possibilité réelle d'extraction : le document est extrait ; un PDF illisible, protégé,
   scanné, ou un document vide est refusé.

| Code                           | Cause                                                               |
| ------------------------------ | ------------------------------------------------------------------- |
| `file_empty`, `file_too_large` | Taille réelle                                                       |
| `file_type_invalid`            | Contenu qui n'est ni un PDF ni un DOCX, ou différent de l'extension |
| `file_corrupted`               | Structure illisible                                                 |
| `file_protected`               | Mot de passe ou chiffrement                                         |
| `docx_macros_not_allowed`      | Macros                                                              |
| `pdf_no_text`                  | PDF scanné ou sans texte exploitable                                |
| `document_empty`               | DOCX sans texte                                                     |
| `document_too_long`            | Trop de pages, de sections ou de texte, ou archive disproportionnée |

Tout rejet est définitif : le fichier est supprimé du stockage, l'analyse passe en `failed`
avec ce code, aucun contenu n'est conservé et le quota n'est pas consommé.

## Garde-fous

| Risque                 | Mesure                                                                                                   | Valeur                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Fichier trop gros      | Taille réelle contrôlée avant téléchargement et après                                                    | 20 Mo                            |
| Bombe de décompression | Décompression réelle et plafonnée de chaque partie XML ; la taille annoncée par l'archive n'est pas crue | 40 Mo par partie, 80 Mo au total |
| Archive démesurée      | Nombre d'entrées et taille déclarée totale                                                               | 2 000 entrées, 300 Mo            |
| PDF interminable       | Nombre de pages                                                                                          | 500                              |
| DOCX interminable      | Nombre de sections                                                                                       | 1 500                            |
| Texte démesuré         | Volume total extrait                                                                                     | 3 millions de caractères         |
| Traitement trop long   | Durée vérifiée entre chaque page                                                                         | 60 secondes                      |

Contenu actif : le PDF est lu uniquement comme source de texte (pas de rendu, pas d'image
décodée, pas de formulaire XFA, pas de script, pas de lien suivi). Pour un DOCX, les macros
sont refusées, les images ne sont jamais lues, les objets embarqués ne sont pas ouverts et
l'accès aux fichiers externes est désactivé.

Limite connue : l'extraction s'exécute dans le processus du serveur. Une page pathologique qui
bloquerait le moteur PDF entre deux contrôles de durée ne peut être interrompue que par la
limite de durée de la plateforme.

## Extraction PDF

Une entrée par page, numérotée à partir de 1, y compris les pages sans texte : le numéro
stocké est toujours celui du document.

Nettoyage volontairement léger, pour que la recherche ultérieure d'un extrait cité reste
possible : normalisation Unicode NFC, fins de ligne unifiées, caractères de contrôle retirés,
espaces multiples réduits, lignes vides consécutives limitées à une. Aucune correction, aucune
reformulation, aucune suppression de césure.

## Détection d'un PDF probablement scanné

Un PDF est refusé (`pdf_no_text`) dès qu'un des critères suivants est vrai. Les caractères
comptés sont les caractères non blancs.

| Critère                                                      | Seuil                                    |
| ------------------------------------------------------------ | ---------------------------------------- |
| Texte total insuffisant                                      | moins de 200 caractères                  |
| Texte moyen par page insuffisant                             | moins de 100 caractères par page         |
| Trop de pages presque vides (moins de 20 caractères)         | plus de 50 % des pages                   |
| Texte mal décodé (caractères de remplacement, zones privées) | moins de 60 % de caractères exploitables |

Un document dont une minorité de pages est sans texte (annexes scannées) est accepté ; ces
pages sont signalées par la qualité `empty`.

Qualité par page : `empty` sous 20 caractères, `poor` sous 60 % de caractères exploitables,
`partial` sous 200 caractères ou sous 85 % de caractères exploitables, `good` sinon. Pour une
section de DOCX, seule la part de caractères exploitables compte.

Seuils : `QUALITY_THRESHOLDS` dans `src/lib/config/extraction.ts`.

## Extraction et segmentation DOCX

Un document Word n'a pas de pagination fixe : il est découpé en **sections** numérotées, et
`locator_type` vaut `section`. L'interface affiche « Section 8 » là où elle affiche « Page 12 »
pour un PDF.

1. Le document est converti en blocs ordonnés : titres, paragraphes, éléments de liste
   (préfixés `- ` ou `1. `, indentés selon la profondeur) et tableaux (une ligne par rangée,
   cellules séparées par `|`).
2. Les blocs sont regroupés en sections :
   - un titre de niveau 1 à 3 ouvre une nouvelle section, sauf si la section courante ne
     contient encore que des titres ;
   - si ajouter un bloc ferait dépasser 3 000 caractères, la section est close avant ce bloc ;
   - un bloc isolé de plus de 6 000 caractères est découpé, de préférence à un saut de ligne.

Le découpage ne dépend que du contenu et de ces paramètres : un même document produit les
mêmes sections pour une même `EXTRACTION_VERSION` (`extract-1`), enregistrée sur l'analyse.
Tout changement de l'algorithme doit changer cette version.

## Quota

Une analyse consomme le quota **au moment où un document valide et exploitable est confirmé**,
c'est-à-dire quand l'extraction réussit. La consommation, l'enregistrement des pages et le
passage à `extracted` forment une seule transaction (`complete_extraction`).

- Un fichier refusé ou un envoi abandonné ne consomme rien.
- Le quota est aussi vérifié à la création, pour refuser tôt.
- Des envois simultanés ne peuvent pas dépasser le quota : les consommations d'un même compte
  sont sérialisées en base.
- Supprimer une analyse ne rend pas de quota.

## Idempotence

| Situation                                           | Comportement                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Création répétée ou simultanée pour le même fichier | La même analyse est renvoyée (index unique en base)                                        |
| Fichier déjà reçu lors d'une nouvelle création      | Aucune nouvelle URL d'envoi ; passer à la confirmation                                     |
| Confirmation répétée après extraction               | L'état est renvoyé, rien n'est refait                                                      |
| Confirmations simultanées                           | Une seule requête obtient le passage en `extracting` ; les autres renvoient l'état courant |
| Clôture d'extraction rejouée                        | Sans effet (`already_extracted`)                                                           |
| Confirmation avant réception du fichier             | Erreur `file_missing`, état inchangé                                                       |
| Confirmation d'une analyse échouée                  | L'échec est renvoyé tel quel                                                               |
| Traitement sans activité depuis 15 minutes          | Déclaré interrompu (`processing_timeout`), relançable                                      |
| Rechargement de la page                             | L'écran reflète l'état réel ; reprise proposée si le traitement n'a pas démarré            |

## Relance

Possible uniquement après un incident de traitement (`extraction_failed`,
`extraction_timeout`, `processing_timeout`, `storage_unavailable`), tant que le fichier a été
validé et qu'il reste des tentatives (3 au total). Le fichier est alors relu et revalidé.

## Suppression

1. Authentification, puis recherche de l'analyse par identifiant **et** propriétaire.
2. Suppression de tous les objets du dossier de l'analyse dans le stockage.
3. Vérification que le dossier est vide.
4. Suppression de la ligne ; pages et résultat suivent en cascade.
5. Les événements d'usage sont conservés.

Si le stockage échoue, la ligne **n'est pas** supprimée : l'analyse reste visible et la
suppression peut être retentée. Un fichier déjà absent n'empêche pas la suppression. Une
analyse inexistante, déjà supprimée ou appartenant à un autre compte renvoie la même réponse.

## Récupération

| Situation                                                                     | Effet                                                        | Rattrapage                                                                |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Le nettoyage d'un fichier refusé échoue                                       | L'analyse est en échec, le fichier subsiste, rattaché à elle | Supprimer l'analyse retire le fichier                                     |
| L'onglet est fermé avant la confirmation                                      | L'analyse reste en `pending_upload`                          | « Reprendre le traitement » sur sa page ; sinon expiration après 2 heures |
| Envoi tardif avec une URL signée encore valide après suppression de l'analyse | Fichier sans analyse                                         | Aucun aujourd'hui : balayage périodique à planifier (voir backlog)        |

Les URL d'envoi signées de Supabase ne peuvent pas être révoquées avant leur expiration.
