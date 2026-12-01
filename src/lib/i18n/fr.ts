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
    newAnalysisSoon: "Disponible à la prochaine étape",
    emptyTitle: "Aucune analyse pour le moment",
    emptyBody:
      "Le téléversement et l'analyse de documents ne sont pas encore activés dans cette version. Votre compte et votre espace privé sont prêts.",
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
  },
} as const;

export type Dictionary = typeof fr;
