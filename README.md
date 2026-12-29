# Théâtre 17

Site d'**Emmanuelle Foltête**, professeure de théâtre et d'éloquence en Charente-Maritime (Dompierre-sur-Mer, La Jarrie et La Rochelle).

En ligne : **[theatre17.fr](https://theatre17.fr)**

## Comment ça marche

Le site est **généré** par [Eleventy](https://www.11ty.dev/) (Eleventy 3 + Nunjucks) à partir des sources de `src/`, et ses contenus sont **pilotés par un dossier Google Drive** public en lecture seule (`1 dossier = 1 page = 1 Google Doc` + sous-dossiers `photos/`).

La synchronisation se fait uniquement **au moment de la construction** (dans GitHub Actions ou en local) : aucune requête ne part vers Google Drive depuis le navigateur des visiteurs.

```text
scripts/
├── sync-drive.js                  # CLI de synchro Google Drive -> .cache/drive/
└── lib/
    ├── drive-client.js            # Lecture dossier public ou API Drive v3 (optionnelle)
    ├── gdoc-parser.js             # Parseur HTML Google Docs, désencapsulation des liens
    ├── drive-mapper.js            # Mapping vers le modèle du site et génération JSON-LD
    ├── drive-validator.js         # Validation stricte avant écriture (fail-fast)
    └── load-drive-data.js         # Charge .cache/drive/content.json ou le snapshot local

src/
├── _data/
│   ├── drive.js                   # Données synchronisées depuis Google Drive
│   ├── drive-snapshot.json        # Instantané de repli pour le développement hors-ligne
│   ├── site.js                    # Identité, menu, contact, salles, zones SEO
│   └── redirections.js            # Anciennes adresses .html à rediriger
├── _includes/
│   ├── layouts/                   # base.njk (toutes les pages), inscription.njk
│   └── partials/                  # en-tête, pied de page, bandeau et modale cookies
├── index.njk + index.11tydata.js              # Page d'accueil (carrousel, offres, bio, valeurs)
├── pages-inscriptions.njk + .11tydata.js      # Pagination dynamique (cours & stages)
├── contact.njk + contact.11tydata.js          # Contact et mentions légales (#cookies)
├── 404.njk                                    # Page d'erreur (noindex)
├── redirections.njk                           # Pages de renvoi des anciennes adresses
├── sitemap.njk                                # Génère sitemap.xml
├── css/ js/ fonts/ img/                       # Styles, script, polices locales, images de repli
└── social/                                    # Image de partage réseaux sociaux
```

## Gérer les contenus depuis Google Drive

Le dossier racine (`1D2eNT9PTdWfO_ulTIapSJWcMMMj9InkS`) contient :

- `_parametres-site/parametres` : identité, coordonnées, mentions légales, salles, zones SEO et redirections.
- `01-accueil/` : Google Doc `contenu` + sous-dossier `photos/` (carrousel, offres, portrait).
- `02-dompierre/`, `03-la-jarrie/`, `04-eloquence/` : pages de cours et stages générées automatiquement (avec sous-dossier `photos/` optionnel).
- `05-contact/` : coordonnées, bloc horaires et mentions légales.

Ajouter un nouveau dossier de commune (ex. `06-aytre/`) avec son Google Doc `contenu` crée automatiquement la page, son lien dans le menu, le pied de page, l'accueil, la page Contact, son entrée dans `sitemap.xml` et son JSON-LD.

### Images et bannières

- **Formats acceptés** : `.jpg`, `.jpeg`, `.png`, `.webp`, `.avif` (inférieurs à 25 Mo). Les fichiers `.heic` / `.heif` (iPhone) sont refusés avec un message explicite : il faut les exporter en JPEG ou PNG avant import.
- **Noms de fichiers** : espaces, accents et majuscules (`.JPG`) sont normalisés automatiquement. Les photos des pages de cours/stages sont préfixées en interne par le nom du dossier pour éviter toute collision entre communes.
- **Bannière panoramique optionnelle** : sur une page de cours ou de stage, déposer l'image dans `<dossier>/photos/` et ajouter dans le tableau *Paramètres de la page* les lignes `Photo bannière`, `Description photo bannière` et éventuellement `Cadrage bannière` (`haut`, `centre` ou `bas`).

### Titres sur deux lignes

Dans le champ *Titre affiché* d'un Google Doc, un retour à la ligne dans la cellule (Entrée / Maj+Entrée) ou une barre verticale `|` (ex. `Cours de théâtre | Dompierre-sur-Mer (17)`) permet de répartir le titre sur deux lignes sans utiliser de tiret cadratin.

### Validation avant publication

Si une image référencée manque, si un lien Google Form est vide ou si la section `#cookies` des mentions légales est absente, `sync-drive.js` échoue avant de modifier le site : la version déjà en ligne reste intacte.

## Développer en local

Node.js 20 ou plus récent.

```bash
npm ci                 # installer les dépendances
npm run sync:drive     # synchroniser le Google Drive dans .cache/drive/
npm run build          # construire le site dans _site/
npm run build:drive    # enchaîner sync:drive + build
npm start              # aperçu local avec rechargement automatique
```

Options utiles pour la synchronisation :

- `node scripts/sync-drive.js --dry-run` : valider le Drive sans écrire de fichiers.
- `node scripts/sync-drive.js --save-snapshot` : mettre aussi à jour `src/_data/drive-snapshot.json` (repli hors-ligne).

En l'absence de `.cache/drive/content.json` (ou avec `DRIVE_SOURCE=snapshot`), Eleventy utilise automatiquement `src/_data/drive-snapshot.json` et `src/img/`.

`_site/` et `.cache/` ne sont pas versionnés : ils sont reconstruits à chaque publication.

## Publication et synchronisation automatique

Le workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) exécute `npm ci` → `npm run sync:drive` → `npm run build` puis publie `./_site` sur GitHub Pages.

Il se déclenche :

1. à chaque `push` sur `main` ;
2. automatiquement une fois par jour (`04h17 UTC`) ;
3. manuellement via **Actions → Construire et publier le site → Run workflow** (pratique après une modification dans Google Drive).

> Le réglage **Settings → Pages → Source** du dépôt doit rester sur **GitHub Actions**. S'il repasse sur « Deploy from a branch », le workflow construit dans le vide et le site reste figé.

Variables et secrets optionnels :

- `GOOGLE_DRIVE_FOLDER_ID` (variable de dépôt) : surcharge l'identifiant du dossier Drive par défaut.
- `GOOGLE_DRIVE_API_KEY` (secret) : active l'API Google Drive v3 au lieu de la lecture publique HTML.

## Partis pris techniques

- **Aucun traceur** : pas de publicité ni de mesure d'audience. Les polices (`Barlow Condensed` et `Hanken Grotesk`) sont auto-hébergées dans `src/fonts/`.
- **Consentement Google Forms (RGPD)** : les formulaires de préinscription sont hébergés par Google Forms. Aucune iframe ni requête vers Google n'est chargée tant que le visiteur n'a pas accepté dans le bandeau, et le choix reste modifiable depuis le pied de page.
- **URLs sans extension** : les pages sont servies en `/dompierre/` plutôt qu'en `/dompierre.html`, avec génération de pages de renvoi pour conserver les anciennes adresses indexées.
- **Images optimisées** : `@11ty/eleventy-img` convertit toutes les photos en AVIF, WebP et JPEG (`400`, `800`, `1200`, `1600 px`) avec empreinte de contenu dans le nom de fichier (cache-busting) et rotation EXIF automatique.
- **Carrousel adaptable** : nombre de diapositives dynamique depuis le Drive, barres de progression réparties sur une seule ligne et hauteur de légende verrouillée par superposition CSS Grid pour éviter tout saut de page.

## Contact

Emmanuelle Foltête : <eftheatre17@gmail.com>

---

© 2026 Théâtre 17. Tous droits réservés.
