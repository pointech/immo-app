# Immo Alertes

Une application pour téléphone qui cherche **toutes les heures** les nouveaux biens à vendre en Belgique et vous envoie une **notification** dès qu'un bien correspond à vos critères (régions, types de biens, prix).

- **Application** : une page web qui s'installe sur l'écran d'accueil du téléphone (iPhone et Android), hébergée gratuitement par GitHub Pages.
- **Recherche horaire** : un programme lancé automatiquement par GitHub toutes les heures (`.github/workflows/search.yml`).
- **Base de données** : Supabase (gratuit), qui garde vos critères, les annonces trouvées et les abonnements aux notifications.

## Sites surveillés

| Site | Type | Remarque |
|---|---|---|
| Immoweb | Agences et particuliers | Le plus grand site belge. |
| Immovlan | Agences et particuliers | Logic-Immo fait partie d'Immovlan. |
| Zimmo | Agences | Site très protégé contre les robots, peut être bloqué. |
| 2ememain | Particuliers | Rubrique Immobilier, ventes uniquement. |
| Notaires (immo.notaire.be) | Notaires | Ventes de gré à gré et ventes online Biddit, par province. Toujours inclus. |

**Agences immobilières** : autour de vos zones (ex. Mouscron + 10 km), l'application trouve les agences sur OpenStreetMap (une fois par semaine par zone). Vous cochez celles à surveiller dans **Critères > Agences immobilières**, et vous pouvez en ajouter une à la main. Chaque heure, la page « à vendre » de chaque agence cochée est relue et les nouveaux liens d'annonces sont signalés. Le prix et le type ne sont pas toujours lisibles sur ces sites : dans ce cas l'annonce est gardée quand même. La première lecture d'une agence sert de point de départ, sans notification.

L'écran **Réglages > État des sites** montre, après chaque recherche, quels sites ont bien répondu.

### Limites à connaître

- **Conditions d'utilisation** : la plupart des sites immobiliers interdisent dans leurs conditions la collecte automatique de leurs annonces. L'application reste discrète (une seule page de résultats par site et par heure, pour un usage personnel, en respectant le fichier `robots.txt` de chaque site) et **ne contourne jamais** une protection anti-robot : si un site refuse l'accès, la source est simplement marquée comme bloquée. Vous pouvez désactiver un site à tout moment dans **Critères > Sites surveillés**.
- **Réseaux sociaux** : Facebook (Marketplace, groupes) et Instagram exigent d'être connecté et interdisent la collecte automatique. Ils ne sont donc pas surveillés.
- **Première recherche** : la première fois qu'un site est lu, les annonces sont enregistrées sans notification (pour éviter des dizaines de notifications d'un coup). Les notifications commencent à la recherche suivante.
- **Pause après 60 jours** : GitHub met en pause les tâches horaires d'un dépôt public sans aucune modification pendant 60 jours. GitHub prévient par e-mail ; il suffit alors d'ouvrir **Actions** > **Recherche horaire** et de cliquer **Enable workflow**.
- **iPhone** : les notifications demandent iOS 16.4 ou plus récent, et l'application doit être ajoutée à l'écran d'accueil.

## Installation (une seule fois)

### 1. Créer la base de données Supabase

1. Allez sur [supabase.com](https://supabase.com) et créez un compte gratuit (« Start your project »).
2. Cliquez **New project**. Nom : `immo-alertes`. Choisissez un mot de passe (gardez-le). Région : **Central EU (Frankfurt)** ou **West EU (Paris)**. Cliquez **Create new project** et attendez une minute.
3. Dans le menu de gauche, ouvrez **SQL Editor**, cliquez **New query**, collez tout le contenu du fichier [`supabase/schema.sql`](supabase/schema.sql), puis cliquez **Run**. Le message « Success » doit apparaître.
4. Ouvrez **Project Settings** (roue dentée) > **Data API** et copiez l'**URL** du projet (elle ressemble à `https://abcdefgh.supabase.co`).
5. Ouvrez **Project Settings** > **API Keys** et copiez :
   - la clé **publishable** (ou **anon**),
   - la clé **secret** (ou **service_role**). ⚠️ Celle-ci ne doit jamais être partagée.
6. Ouvrez **Authentication** > **URL Configuration** et mettez dans **Site URL** : `https://pointech.github.io/immo-app/`

### 2. Donner ces informations à GitHub

Dans le dépôt GitHub, ouvrez **Settings** > **Secrets and variables** > **Actions** > **New repository secret**, et créez ces 3 secrets :

| Nom du secret | Valeur |
|---|---|
| `SUPABASE_URL` | l'URL du projet |
| `SUPABASE_ANON_KEY` | la clé publishable / anon |
| `SUPABASE_SERVICE_ROLE_KEY` | la clé secret / service_role |

### 3. Mettre l'application en ligne

1. **Settings** > **Pages** > **Source** : choisissez **GitHub Actions**.
2. Ouvrez l'onglet **Actions**, cliquez **Mise en ligne de l'application** puis **Run workflow**.
3. Toujours dans **Actions**, cliquez **Recherche horaire** puis **Run workflow** pour lancer une première recherche tout de suite.

### 4. Installer l'application sur le téléphone

1. Sur le téléphone, ouvrez `https://pointech.github.io/immo-app/`.
2. Ajoutez-la à l'écran d'accueil :
   - **iPhone (Safari)** : bouton **Partager** > **Sur l'écran d'accueil**.
   - **Android (Chrome)** : menu **⋮** > **Installer l'application** (ou **Ajouter à l'écran d'accueil**).
3. Ouvrez **Immo Alertes** depuis l'icône, touchez **Créer mon compte**, puis confirmez avec l'e-mail reçu.
4. Connectez-vous, choisissez vos **régions**, vos **types de biens** et votre **prix**, puis **Enregistrer**.
5. Dans **Réglages**, touchez **Activer les notifications** et acceptez.

### 5. Réserver l'application à vous seul

Une fois votre compte créé : dans Supabase, ouvrez **Authentication** > **Sign In / Providers** et désactivez **Allow new users to sign up**. Plus personne ne pourra créer de compte.

## Pour les développeurs

- `scraper/` : recherche horaire en Node.js (`npm start`, `npm test`). Sans variables Supabase, `npm start` lit simplement les sites et affiche les annonces (mode test).
- `scraper/src/sources/` : un fichier par site. Chaque source transforme la page du site en annonces au même format.
- `web/` : l'application (HTML/JS sans étape de compilation), avec `sw.js` pour les notifications.
- Les clés de notification (VAPID) sont créées automatiquement par la première recherche et gardées dans la table `app_settings`.
- La liste des communes et codes postaux (`scraper/src/data/postcodes.json`) provient de la liste publique bpost, via [jief/zipcode-belgium](https://github.com/jief/zipcode-belgium).
