# GTV-MEDIA-SALES

## Espace commercial

La page `/projects` affiche les indicateurs du portefeuille et les prochaines actions à échéance. Elle permet de rechercher, filtrer, trier et exporter les projets, de modifier les projets en brouillon et d’ajouter des rappels depuis leur espace de travail. Les transitions de statut des projets restent réservées à l’administration.

## Espace d’administration

La route `/admin` est réservée au rôle `ADMIN`. Elle regroupe les indicateurs, la gestion des grilles tarifaires, des comptes, des clients, des projets et des demandes visiteurs. Elle propose également la recherche, les filtres et l’export CSV des listes. Plusieurs grilles tarifaires peuvent être publiées simultanément. Une grille publiée peut être retirée du catalogue pour redevenir modifiable en brouillon, puis republiée ou archivée. Une seule grille publiée est désignée par défaut pour les projets internes. Les rôles et mots de passe peuvent être administrés sans révéler les mots de passe stockés. La désactivation d’un compte prend effet sur les requêtes suivantes et aucun changement de rôle ne peut supprimer le dernier administrateur actif.

Appliquer les migrations dans l’ordre : `001` à `013` (la migration `012_quote_pdf_commercial_pipeline.sql` précède `013_audience_campaign_portal_notifications.sql`). La migration `005` garantit l’unicité des adresses e-mail sans distinction de casse et des lignes tarifaires sans support associé. La migration `006` ajoute l’état actif/inactif des clients. La migration `007` permet de révoquer les sessions existantes après une réinitialisation de mot de passe. La migration `008` ajoute les actions de suivi et rappels des projets. La migration `009` permet de publier plusieurs grilles tarifaires tout en désignant une grille par défaut pour les projets internes.

Pour remplir une base locale de démonstration avec des clients, projets et demandes fictifs, exécuter `db/seeds/002_admin_demo_workflow.sql` après les migrations et le seed `001_demo_fictif.sql`. Pour ajouter les 20 grilles brouillon et les options de format `AUTRE` fictives, exécuter ensuite `db/seeds/003_demo_other_rate_cards.sql`. Les seeds sont réexécutables sans remplacer les enregistrements existants; les contacts utilisent le domaine réservé `example.invalid`.

## Formulaire progressif « e-mail d'abord »

Le parcours annonceur commence par la saisie de l'e-mail et une vérification par code à usage unique. Le code expire après 10 minutes, est limité à cinq tentatives et les demandes sont limitées par adresse et par adresse IP. L'API ne révèle pas si une adresse est déjà connue avant la validation du code.

Après validation :
- les contacts existants sont retrouvés et leurs coordonnées enregistrées sont réutilisées ;
- les nouveaux visiteurs renseignent leur nom, prénom et téléphone ;
- la case « Mémoriser mes informations pour mes prochains devis » est facultative et décochée par défaut ;
- les demandes sans profil mémorisé restent enregistrées comme demandes commerciales, mais ne sont pas réutilisées comme profil lors d'une prochaine visite.

La mémorisation crée un profil commercial réutilisable à partir du contact annonceur. Elle ne crée pas de compte de connexion et ne touche pas aux comptes internes `ADMIN` et `COMMERCIAL`.

Appliquer la migration `010_email_first_visitor.sql` après les migrations `001` à `009`.

Configurer les paramètres suivants dans `.env` (SMTP TLS implicite sur le port 465) :
`EMAIL_OTP_SECRET` (secret aléatoire d'au moins 32 caractères), `SMTP_HOST`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASSWORD` et, facultativement, `SMTP_FROM`. Pour Gmail, utiliser un mot de passe d'application. Sans cette configuration, le démarrage de la vérification renvoie une erreur explicite et aucun devis n'est soumis sans adresse vérifiée.

 
## Inventaire publicitaire et tableau de bord de direction

La migration `011_ad_inventory.sql` ajoute la programmation des capacités publicitaires et les réservations rattachées aux demandes de devis.

- Les créneaux sont créés à partir d'une ligne tarifaire publiée et valide pour la date prévue.
- Un créneau possède une date, une plage horaire et une capacité en unités.
- Un commercial peut maintenir une capacité pendant 48 heures pour une demande de devis; il doit ensuite confirmer ou libérer la réservation.
- Les contrôles de capacité sont réalisés dans une transaction avec verrouillage du créneau afin d'éviter les doubles réservations.
- La fermeture ou la réduction d'un créneau est bloquée lorsqu'elle rendrait incohérentes les réservations actives.
- L'inventaire est accessible aux rôles ADMIN et COMMERCIAL; la création et la modification des capacités sont réservées à ADMIN.

Le tableau de bord `/direction` est accessible aux rôles ADMIN et VIEWER. Il présente les devis acceptés et envoyés, les demandes reçues, les résultats des projets et le taux d'occupation de l'inventaire. Les montants sont des montants HT de devis; ils ne représentent pas des paiements encaissés.

## Intelligence audience, campagnes et espace annonceur

La migration `013_audience_campaign_portal_notifications.sql` ajoute :
- l'historique versionné des imports d'audience et le stockage des lots de prévisualisation;
- la création automatique d'une campagne quand un devis est accepté, avec ses lignes de diffusion;
- le suivi des résultats réels et les rapports de performance PDF;
- les factures, paiements partiels et soldes;
- l'authentification du portail annonceur par code e-mail et les sessions révocables;
- la boîte de notifications interne et la file d'envoi e-mail.

### Import des audiences

Depuis `/audience-donnees` (ADMIN), importer un fichier CSV ou Excel `.xlsx` (8 Mo maximum, 20 000 lignes maximum), vérifier la prévisualisation et corriger chaque anomalie avant activation. Colonnes obligatoires : `format_code, daypart, channel, period_start, period_end, source, target_segment`. Colonnes facultatives : `grp, reach_pct, affinity_index`. Les dates Excel sérialisées ou au format ISO sont prises en charge. Une activation ajoute une version et ne supprime jamais les mesures précédentes. Le moteur de scoring conserve la provenance du jeu de données utilisé.

### Suivi des campagnes et rapports

L'acceptation d'un devis ouvre une campagne et initialise les placements à partir du plan média accepté. Les utilisateurs ADMIN et COMMERCIAL peuvent saisir les insertions réelles, le GRP, la couverture et l'audience constatés, puis télécharger le rapport PDF. Les valeurs réelles doivent être fournies et vérifiées par les équipes de diffusion; elles ne sont pas extrapolées du scoring.

### Portail annonceur et documents

Le portail est disponible à `/espace-client`. L'accès se fait par code OTP envoyé à l'adresse déjà connue dans le dossier annonceur. Les sessions sont stockées sous forme de hachage et peuvent être révoquées à la déconnexion. Les documents existants sont téléchargeables uniquement si leur chemin relatif est situé dans `DOCUMENT_STORAGE_DIR`; ne placez jamais ce répertoire sous `public/`. Définir `DOCUMENT_STORAGE_DIR` dans `.env` et conserver les chemins `document.file_path` relatifs à ce répertoire.

### Notifications

Les notifications internes apparaissent dans la cloche de l'application. Les e-mails sont placés dans une file et traités par le serveur; SMTP utilise les variables `SMTP_HOST`, `SMTP_PORT=465`, `SMTP_USER`, `SMTP_PASSWORD` et `SMTP_FROM`. Les notifications WhatsApp ne sont pas activées dans cette version.
