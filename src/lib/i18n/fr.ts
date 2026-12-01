/**
 * Textes de l'interface, centralisés pour préparer une future internationalisation.
 * Aucun système i18n n'est installé : ce fichier est le dictionnaire français unique.
 */
export const fr = {
  app: {
    name: "BidLens",
    tagline: "Décidez en quelques minutes si un appel d'offres mérite votre temps.",
    description:
      "Téléversez votre dossier et obtenez une synthèse Go/No-Go : exigences, pièces manquantes, risques, questions et prochaines actions, avec références aux pages sources.",
  },
  disclaimer: {
    title: "Analyse préparatoire assistée par IA",
    body: "BidLens fournit une analyse préparatoire assistée par IA. Les résultats peuvent être incomplets ou inexacts. Vérifiez les exigences dans les documents sources avant toute décision, engagement contractuel ou soumission.",
  },
  nav: {
    login: "Se connecter",
    signup: "Créer un compte",
    logout: "Se déconnecter",
    dashboard: "Tableau de bord",
    backHome: "Retour à l'accueil",
    skipToContent: "Aller au contenu",
    main: "Navigation principale",
  },
  home: {
    eyebrow: "Qualification d'appels d'offres pour sociétés techniques",
    primaryCta: "Créer un compte",
    secondaryCta: "Se connecter",
    stepsTitle: "Comment ça marche",
    steps: [
      {
        title: "Téléversez le dossier",
        body: "Un PDF texte ou un DOCX : cahier des charges, RFP, RFQ ou DCE.",
      },
      {
        title: "Obtenez une synthèse sourcée",
        body: "Exigences, pièces à fournir, échéances et risques, chacun relié à sa page d'origine.",
      },
      {
        title: "Décidez en connaissance de cause",
        body: "Un verdict Go / No-Go / À clarifier, calculé de façon explicable, que vous restez libre de suivre ou non.",
      },
    ],
    guaranteesTitle: "Ce que BidLens fait, et ne fait pas",
    guarantees: [
      {
        title: "Documents privés",
        body: "Vos dossiers sont stockés dans un espace privé, isolé par compte, et supprimables définitivement.",
      },
      {
        title: "Sources vérifiables",
        body: "Chaque élément important cite sa page et un extrait. Une information introuvable est signalée comme telle.",
      },
      {
        title: "Pas de conseil juridique",
        body: "BidLens prépare votre lecture ; il ne remplace ni une revue humaine ni un avis juridique.",
      },
    ],
    preview:
      "Version préliminaire : la création de compte est ouverte, l'analyse de documents arrive dans les prochaines étapes.",
  },
  auth: {
    login: {
      title: "Connexion",
      subtitle: "Accédez à vos analyses.",
      submit: "Se connecter",
      pending: "Connexion…",
      noAccount: "Pas encore de compte ?",
      forgot: "Mot de passe oublié ?",
    },
    signup: {
      title: "Créer un compte",
      subtitle: "Trois analyses gratuites, sans carte bancaire.",
      submit: "Créer mon compte",
      pending: "Création du compte…",
      hasAccount: "Déjà inscrit ?",
      checkEmail:
        "Si cette adresse peut être utilisée, un message de confirmation vient de lui être envoyé. Ouvrez le lien qu'il contient pour activer votre compte.",
      terms:
        "En créant un compte, vous reconnaissez que les analyses sont préparatoires et doivent être vérifiées dans les documents sources.",
    },
    forgot: {
      title: "Mot de passe oublié",
      subtitle: "Indiquez votre adresse email pour recevoir un lien de réinitialisation.",
      submit: "Envoyer le lien",
      pending: "Envoi…",
      sent: "Si un compte existe pour cette adresse, un lien de réinitialisation vient de lui être envoyé. Il est valable pour une durée limitée.",
      backToLogin: "Retour à la connexion",
    },
    reset: {
      title: "Nouveau mot de passe",
      subtitle: "Choisissez un nouveau mot de passe pour votre compte.",
      submit: "Enregistrer le mot de passe",
      pending: "Enregistrement…",
    },
    fields: {
      email: "Adresse email professionnelle",
      password: "Mot de passe",
      newPassword: "Nouveau mot de passe",
      passwordConfirm: "Confirmez le mot de passe",
      passwordHint: "12 caractères minimum.",
      companyName: "Société",
      companyNameHint: "Facultatif.",
    },
    validation: {
      emailInvalid: "Saisissez une adresse email valide.",
      passwordRequired: "Saisissez votre mot de passe.",
      passwordTooShort: "Le mot de passe doit contenir au moins 12 caractères.",
      passwordTooLong: "Le mot de passe ne peut pas dépasser 72 caractères.",
      passwordMismatch: "Les deux mots de passe ne correspondent pas.",
      companyNameTooLong: "Le nom de la société ne peut pas dépasser 200 caractères.",
    },
    confirm: {
      title: "Confirmer votre adresse email",
      body: "Cliquez sur le bouton ci-dessous pour activer votre compte et vous connecter.",
      recoveryTitle: "Réinitialiser votre mot de passe",
      recoveryBody: "Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe.",
      submit: "Continuer",
      pending: "Vérification…",
    },
    passwordUpdated: "Votre mot de passe a été mis à jour.",
  },
  dashboard: {
    title: "Tableau de bord",
    signedInAs: "Connecté en tant que",
    newAnalysis: "Nouvelle analyse",
    emptyTitle: "Aucun document pour le moment",
    emptyBody:
      "Envoyez un premier dossier pour vérifier sa réception et l'extraction de son texte. L'analyse IA arrivera dans une prochaine version.",
  },
  analyses: {
    detailTitle: "Analyse",
    newTitle: "Nouvelle analyse",
    newIntro:
      "Envoyez le document principal du dossier. Il est stocké dans un espace privé et peut être supprimé à tout moment.",
    formats: "PDF texte ou DOCX",
    dropHint: "Déposez votre fichier ici",
    browse: "ou choisissez un fichier",
    selected: "Fichier sélectionné",
    start: "Envoyer le document",
    change: "Choisir un autre fichier",
    restart: "Recommencer",
    cancelUpload: "Annuler l'envoi",
    quotaRemaining: "analyses gratuites restantes",
    quotaExhausted:
      "Vous avez utilisé toutes vos analyses gratuites. La suppression d'un dossier ne rend pas d'analyse.",
    quotaRule:
      "Une analyse n'est décomptée que lorsqu'un document valide et exploitable a été reçu. Un fichier refusé ne compte pas.",
    steps: {
      preparing: "Préparation de l'envoi",
      uploading: "Envoi du document",
      validating: "Vérification du fichier",
      extracting: "Extraction du texte",
      done: "Document prêt",
    },
    uploadFailed: "L'envoi du document a échoué. Vérifiez votre connexion, puis recommencez.",
    uploadCancelled: "L'envoi a été annulé.",
    clientErrors: {
      extension: "Seuls les fichiers .pdf et .docx sont acceptés.",
      empty: "Ce fichier est vide.",
      tooLarge: "Ce fichier dépasse la taille maximale autorisée.",
      multiple: "Un seul document par analyse.",
    },
    technical: {
      title: "Contrôle du document",
      document: "Document",
      format: "Format",
      size: "Taille",
      received: "Reçu le",
      status: "État",
      pages: "Pages",
      sections: "Sections",
      quality: "Qualité d'extraction",
      extractionVersion: "Version d'extraction",
      previewTitle: "Aperçu des premiers segments",
      previewEmpty: "Aucun texte extrait sur ce segment.",
      page: "Page",
      section: "Section",
      sectionNote:
        "Un document Word n'a pas de pagination fixe : il est découpé en sections numérotées, qui servent de repères à la place des pages.",
      truncated: "Aperçu tronqué.",
      warningPartial: "segments contiennent peu ou pas de texte exploitable.",
    },
    quality: {
      good: "Bonne",
      partial: "Partielle",
      poor: "Médiocre",
      empty: "Vide",
    },
    actions: {
      delete: "Supprimer définitivement",
      deleting: "Suppression…",
      deleteConfirm:
        "Supprimer définitivement ce document et toutes les données extraites ? Cette action est irréversible et ne rend pas d'analyse gratuite.",
      retry: "Relancer le traitement",
      retrying: "Relance…",
      resume: "Reprendre le traitement",
      backToDashboard: "Retour au tableau de bord",
      newAnalysis: "Nouvelle analyse",
    },
    pendingUpload:
      "L'envoi de ce document n'a pas été finalisé. Si le fichier a bien été transmis, reprenez le traitement ; sinon supprimez cette analyse et recommencez.",
    inProgress:
      "Le traitement de ce document est en cours. Cette page se met à jour automatiquement.",
    failedTitle: "Le document n'a pas pu être traité",
    fileRemoved: "Le fichier a été supprimé de notre stockage.",
    listTitle: "Vos documents",
    open: "Ouvrir",
  },
  criteria: {
    nav: "Critères",
    title: "Critères de votre entreprise",
    intro:
      "Ces critères sont facultatifs. Ils servent à comparer chaque dossier à votre entreprise : sans eux, le score ne porte que sur le document et le verdict reste provisoire. L'analyse n'invente jamais une compétence que vous n'avez pas saisie.",
    listHint: "Une valeur par ligne.",
    expertise: "Expertises",
    certifications: "Certifications et qualifications détenues",
    technologies: "Technologies maîtrisées",
    excludedSectors: "Secteurs que vous refusez",
    geographicScope: "Zone géographique d'intervention",
    minimumBudget: "Budget minimal (EUR)",
    maximumBudget: "Budget maximal (EUR)",
    capacityNotes: "Capacité disponible",
    capacityHint: "Par exemple : « deux ingénieurs disponibles à partir d'avril ».",
    minimumLeadTime: "Délai de réponse minimal acceptable (jours)",
    save: "Enregistrer",
    saving: "Enregistrement…",
    saved: "Vos critères sont enregistrés. Ils s'appliqueront aux prochaines analyses.",
    snapshotNote:
      "Les critères sont figés au lancement de chaque analyse : les modifier ne change pas les analyses déjà réalisées.",
    validation: {
      tooManyItems: "Trop de valeurs dans cette liste.",
      itemTooLong: "Chaque valeur est limitée à 120 caractères.",
      textTooLong: "Ce texte est trop long.",
      invalidNumber: "Saisissez un nombre positif.",
      budgetRange: "Le budget minimal doit être inférieur ou égal au budget maximal.",
      invalidDays: "Saisissez un nombre de jours entre 0 et 3650.",
    },
  },
  report: {
    launch: "Lancer l'analyse",
    launching: "Lancement…",
    relaunch: "Relancer l'analyse",
    readyTitle: "Document prêt pour l'analyse",
    readyBody:
      "Le texte a été extrait. L'analyse compare le dossier à vos critères, vérifie chaque citation dans le document et calcule un verdict explicable. Vous pouvez fermer cette page pendant le traitement.",
    noCriteria:
      "Vous n'avez pas renseigné vos critères d'entreprise. L'analyse reste possible, mais le score ne portera que sur le document et le verdict sera provisoire.",
    fillCriteria: "Renseigner mes critères",
    inProgressTitle: "Analyse en cours",
    inProgressBody:
      "Le traitement se poursuit sur nos serveurs. Vous pouvez fermer cette page et revenir plus tard : l'état affiché est toujours celui de l'analyse.",
    stages: {
      prepare: "Préparation",
      extract_facts: "Extraction des exigences",
      verify_citations: "Vérification des sources",
      qualify: "Qualification",
      score: "Calcul du score",
      synthesize: "Préparation de la synthèse",
      done: "Terminé",
    },
    simulatedMode:
      "Mode de développement : le moteur est branché sur le client SIMULÉ (BIDLENS_AI_MODE=simulated). Aucun modèle d'IA ne sera appelé et le résultat n'aura aucune valeur d'analyse.",
    simulated:
      "Résultat SIMULÉ : produit par le mode de développement, sans aucun modèle d'IA. Il n'a aucune valeur d'analyse.",
    provisional:
      "Verdict provisoire : aucun critère d'entreprise n'a été fourni. Le score ne porte que sur le document.",
    score: "Score",
    scoreUnavailable: "non calculable",
    coverage: "Couverture",
    coverageHelp: "Part du score qui a pu être évaluée.",
    confidence: "Confiance",
    whyVerdict: "Pourquoi ce verdict",
    reasonPrefix: {
      blocker_confirmed: "Blocage confirmé",
      potential_blocker: "Blocage potentiel à confirmer",
      critical_contradiction: "Contradiction critique à lever",
      critical_information_missing: "Information critique absente du document",
    },
    explanationLabel: "Explication rédigée par l'IA (elle ne modifie pas le verdict calculé)",
    sections: {
      blockers: "Blocages",
      strengths: "Points positifs",
      clarify: "Informations à clarifier",
      dates: "Dates clés",
      requirements: "Exigences",
      deliverables: "Livrables",
      documents: "Pièces à fournir",
      risks: "Risques",
      contradictions: "Contradictions",
      questions: "Questions au donneur d'ordre",
      plan: "Plan de réponse",
      scoring: "Détails du scoring",
      summary: "Résumé du dossier",
    },
    empty: {
      blockers: "Aucun blocage confirmé ni potentiel.",
      strengths: "Aucun point positif n'a pu être établi à partir de vos critères.",
      clarify: "Aucune information critique à clarifier.",
      dates: "Aucune date trouvée dans le document.",
      requirements: "Aucune exigence trouvée dans le document.",
      deliverables: "Aucun livrable trouvé dans le document.",
      documents: "Aucune pièce identifiée.",
      risks: "Aucun risque relevé dans le document.",
      contradictions: "Aucune contradiction détectée.",
      questions: "Aucune question proposée.",
      plan: "Aucune trame proposée.",
    },
    notFound: "Non trouvé dans le document.",
    blockerConfirmed: "Blocage confirmé",
    blockerPotential: "Blocage potentiel, à confirmer",
    blockerCriterion: "Critère de votre entreprise",
    blockerEvidence: "Preuve dans le document",
    originDocument: "Document",
    originCompany: "Entreprise",
    originEvaluation: "Évaluation",
    documentsExplicit: "Explicitement demandées",
    documentsInferred: "Probablement nécessaires (déduction, à confirmer)",
    documentsNone: "Non identifiées",
    risksNotice:
      "Ces éléments sont des points d'attention à faire vérifier par une personne compétente. BidLens ne fournit pas de conseil juridique.",
    humanCheck: "Vérification recommandée",
    contradictionNotice:
      "BidLens signale ces écarts sans les trancher : seul le donneur d'ordre peut le faire.",
    questionWhy: "Pourquoi cette question",
    planObjective: "Objectif",
    planPoints: "Points à traiter",
    planRequirements: "Exigences concernées",
    planInternal: "Informations internes nécessaires",
    planNotice: "Trame indicative : elle ne constitue pas une offre rédigée.",
    scoringNotice:
      "Le score est calculé par un programme à partir de pondérations fixes. Une dimension non évaluable est retirée du calcul et réduit la couverture ; elle ne reçoit aucune note par défaut.",
    citationsSummary:
      "Citations : {verified} retrouvées dans le document sur {produced} produites ; {rejected} rejetées et signalées comme non vérifiées.",
    criteriaUsedTitle: "Critères d'entreprise utilisés (figés au lancement)",
    criteriaNone: "Aucun critère d'entreprise n'était renseigné au lancement.",
    documentInfo: "Document analysé",
    weight: "Pondération",
    notAssessable: "Non évaluable",
    computed: "Calculé",
    proposed: "Niveau proposé par l'IA, contrôlé",
    source: {
      page: "Page",
      section: "Section",
      VERIFIED_EXACT: "Vérifié",
      VERIFIED_NORMALIZED: "Vérifié (typographie)",
      VERIFIED_NEIGHBOR: "Vérifié (repère voisin)",
      UNVERIFIED: "Non vérifié",
      inference: "Déduction",
      unverifiedHelp:
        "Cet extrait n'a pas été retrouvé dans le document. Ne le considérez pas comme une preuve : vérifiez dans le document source.",
      inferenceHelp: "Déduction de l'IA, sans extrait du document à l'appui.",
      foundAt: "retrouvé",
      otherSources: "Autres mentions",
    },
    unverifiedGroup: "Éléments non vérifiés",
    unverifiedGroupHelp:
      "Proposés par l'IA mais introuvables tels quels dans le document. Ils n'ont pas servi au score.",
    obligation: {
      mandatory: "Obligatoire",
      recommended: "Recommandé",
      ambiguous: "Ambigu",
      undetermined: "Non déterminable",
    },
    severity: { low: "Faible", medium: "Moyenne", high: "Forte" },
    priority: { CRITICAL: "Critique", HIGH: "Haute", MEDIUM: "Moyenne", LOW: "Basse" },
    category: {
      technical: "Technique",
      administrative: "Administrative",
      contractual: "Contractuelle",
      financial: "Financière",
      security: "Sécurité",
      cybersecurity: "Cybersécurité",
      quality: "Qualité",
      environment: "Environnement",
      certification: "Certification",
      resources: "Ressources",
      experience: "Expérience",
      references: "Références",
      planning: "Planning",
      support: "Support",
      maintenance: "Maintenance",
      other: "Autre",
    },
    riskCategory: {
      contractual: "Contractuel",
      penalties: "Pénalités",
      liability: "Responsabilité",
      intellectual_property: "Propriété intellectuelle",
      confidentiality: "Confidentialité",
      cybersecurity: "Cybersécurité",
      personal_data: "Données personnelles",
      schedule: "Délais",
      payment: "Paiement",
      performance_commitment: "Engagement de performance",
      warranty: "Garantie",
      maintenance: "Maintenance",
      reversibility: "Réversibilité",
      third_party_dependency: "Dépendance à un tiers",
      resource_constraint: "Contrainte de ressources",
      technical_uncertainty: "Incertitude technique",
      other: "Autre",
    },
    dateKind: {
      questions_deadline: "Date limite des questions",
      site_visit: "Visite",
      submission_deadline: "Remise des offres",
      oral_presentation: "Soutenance",
      notification: "Notification",
      contract_signature: "Contractualisation",
      start: "Démarrage",
      fat: "FAT",
      sat: "SAT",
      acceptance: "Recette",
      delivery: "Livraison",
      maintenance: "Maintenance",
      other: "Autre jalon",
    },
    technicalDetails: "Détails techniques (développement uniquement)",
    technicalNote:
      "Visible uniquement hors production. Le coût est une estimation calculée à partir des tokens réellement consommés et de la grille tarifaire versionnée.",
    resultUnreadable:
      "Ce résultat a été produit par une version antérieure et ne peut plus être affiché. Relancez une analyse sur ce document.",
    launchFailedTitle: "L'analyse n'a pas abouti",
    printHint: "Analyse préparatoire — à vérifier dans les documents sources.",
  },
  analysisStatus: {
    pending_upload: "En attente du fichier",
    uploaded: "Document envoyé",
    extracting: "Extraction en cours",
    extracted: "Document prêt",
    analyzing: "Analyse en cours",
    completed: "Analyse terminée",
    failed: "Analyse échouée",
  },
  verdict: {
    GO: "Go",
    NO_GO: "No-Go",
    CLARIFY: "À clarifier",
  },
  confidence: {
    low: "Confiance faible",
    medium: "Confiance moyenne",
    high: "Confiance élevée",
  },
  config: {
    title: "Configuration incomplète",
    devIntro:
      "L'application ne peut pas démarrer cette page : des variables d'environnement obligatoires sont absentes ou invalides.",
    devHelp:
      "Copiez .env.example vers .env.local, renseignez les valeurs de votre projet Supabase, puis redémarrez le serveur de développement. Voir README.md.",
    missing: "absente",
    invalid: "invalide",
    prodBody: "Le service est momentanément indisponible. Merci de réessayer plus tard.",
    devBanner:
      "Mode développement — configuration Supabase incomplète : l'authentification est désactivée.",
  },
  notFound: {
    title: "Page introuvable",
    body: "La page demandée n'existe pas ou n'est plus disponible.",
  },
  errorPage: {
    title: "Une erreur est survenue",
    retry: "Réessayer",
  },
  /** Catalogue des messages d'erreur par code stable (voir src/lib/errors/app-error.ts). */
  errors: {
    unexpected: "Une erreur inattendue est survenue. Réessayez dans quelques instants.",
    config_invalid: "Le service n'est pas correctement configuré.",
    validation_failed: "Certaines informations saisies sont invalides.",
    auth_invalid_credentials: "Adresse email ou mot de passe incorrect.",
    auth_email_not_confirmed:
      "Votre adresse email n'est pas encore confirmée. Ouvrez le lien reçu par email, ou réinitialisez votre mot de passe pour en recevoir un nouveau.",
    auth_weak_password:
      "Ce mot de passe est trop faible ou figure dans une liste de mots de passe compromis. Choisissez-en un autre.",
    auth_same_password: "Le nouveau mot de passe doit être différent de l'ancien.",
    auth_rate_limited: "Trop de tentatives. Patientez quelques minutes avant de réessayer.",
    auth_link_invalid: "Ce lien est invalide ou a expiré. Demandez-en un nouveau.",
    auth_session_missing: "Votre session a expiré. Recommencez la procédure.",
    auth_signup_disabled: "Les inscriptions sont momentanément fermées.",
    auth_email_invalid:
      "Cette adresse email n'est pas acceptée. Utilisez une adresse professionnelle valide.",
    auth_email_not_deliverable:
      "L'email de confirmation ne peut pas être envoyé à cette adresse pour le moment. Réessayez plus tard.",
    auth_service_unavailable:
      "Le service d'authentification est momentanément indisponible. Réessayez dans quelques instants.",
    upload_expired:
      "Le fichier n'a pas été reçu dans le délai imparti. Créez une nouvelle analyse.",
    processing_timeout: "Le traitement a été interrompu. Vous pouvez relancer l'analyse.",
    unauthenticated: "Votre session a expiré. Reconnectez-vous.",
    invalid_request: "La demande est invalide.",
    forbidden_origin: "Demande refusée.",
    rate_limited: "Trop de demandes en peu de temps. Patientez quelques minutes.",
    quota_exceeded: "Vous avez utilisé toutes vos analyses gratuites.",
    too_many_pending:
      "Trop d'envois sont en cours. Terminez-les ou supprimez-les avant d'en créer un nouveau.",
    storage_unavailable:
      "Le service de stockage est momentanément indisponible. Réessayez dans quelques instants.",
    analysis_not_found: "Cette analyse est introuvable.",
    retry_not_allowed: "Cette analyse ne peut pas être relancée.",
    file_missing: "Le fichier n'a pas été reçu. Recommencez l'envoi.",
    file_empty: "Le fichier est vide.",
    file_too_large: "Le fichier dépasse la taille maximale autorisée.",
    file_type_invalid:
      "Ce fichier n'est pas un PDF ou un DOCX valide. Les anciens formats (.doc) et les fichiers renommés ne sont pas pris en charge.",
    file_corrupted:
      "Le fichier est corrompu ou illisible. Réexportez-le depuis son logiciel d'origine, puis réessayez.",
    file_protected:
      "Le fichier est protégé par un mot de passe. Retirez la protection, puis réessayez.",
    docx_macros_not_allowed:
      "Les documents Word contenant des macros ne sont pas acceptés. Enregistrez-le au format .docx sans macro.",
    pdf_no_text:
      "Ce PDF semble être constitué principalement d'images ou ne contient pas suffisamment de texte exploitable. L'OCR n'est pas encore disponible.",
    document_empty: "Le document ne contient pas de texte exploitable.",
    document_too_long:
      "Le document est trop volumineux pour être traité (nombre de pages ou volume de texte).",
    extraction_failed: "L'extraction du texte a échoué. Vous pouvez relancer le traitement.",
    extraction_timeout:
      "L'extraction du texte a pris trop de temps. Vous pouvez relancer le traitement.",
    analysis_not_ready: "Ce document n'est pas prêt à être analysé.",
    max_runs_reached:
      "Le nombre maximal d'analyses pour ce document est atteint. Envoyez-le de nouveau pour repartir de zéro.",
    ai_not_configured:
      "L'analyse IA n'est pas encore configurée sur ce service. Votre document est conservé.",
    model_changed:
      "La configuration du moteur d'analyse a changé pendant le traitement. Relancez l'analyse.",
    model_not_found:
      "L'analyse IA est mal configurée (modèle indisponible). Votre document est conservé ; réessayez plus tard.",
    ai_auth_failed:
      "L'analyse IA est momentanément indisponible (accès refusé au service d'analyse). Votre document est conservé.",
    ai_request_invalid:
      "L'analyse n'a pas pu être lancée sur ce document. Votre document est conservé.",
    ai_rate_limited:
      "Le service d'analyse est très sollicité. Vous pouvez relancer l'analyse dans quelques minutes.",
    ai_unavailable:
      "Le service d'analyse est momentanément indisponible. Vous pouvez relancer l'analyse.",
    ai_timeout: "L'analyse a pris trop de temps. Vous pouvez la relancer.",
    model_refused:
      "Le service d'analyse n'a pas pu traiter ce document. Vous pouvez le relire manuellement.",
    model_output_invalid:
      "L'analyse n'a pas produit de résultat exploitable. Vous pouvez la relancer.",
    analysis_too_large:
      "Ce document est trop volumineux pour être analysé en une fois. Envoyez la partie principale du dossier.",
    analysis_budget_exceeded:
      "L'analyse de ce document dépasse les limites prévues et a été interrompue.",
    analysis_failed: "L'analyse a échoué. Vous pouvez la relancer.",
    worker_unauthorized: "Demande refusée.",
  },
} as const;

export type Dictionary = typeof fr;
