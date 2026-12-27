/**
 * Script CLI de synchronisation build-time Google Drive -> .cache/drive/
 *
 * Usage :
 *   node scripts/sync-drive.js [--folder <ID>] [--save-snapshot] [--dry-run]
 *
 * Variables d'environnement :
 *   GOOGLE_DRIVE_FOLDER_ID  Identifiant du dossier partagé (défaut : dossier Theatre17.fr)
 *   GOOGLE_DRIVE_API_KEY    Optionnel : active l'API Google Drive v3 si renseignée
 */

const fs = require("fs");
const path = require("path");
const {
  listFolder,
  exportGoogleDocHtml,
  downloadImageBuffer,
  normalizePhotoFilename,
  writeBufferAtomically,
} = require("./lib/drive-client");
const { parseGoogleDocHtml } = require("./lib/gdoc-parser");
const {
  mapParametres,
  extractPageMeta,
  mapAccueil,
  mapCoursPage,
  mapStagesPage,
  mapContactPage,
  buildNav,
  computeUniqueCities,
} = require("./lib/drive-mapper");
const { validateDriveData } = require("./lib/drive-validator");

const DEFAULT_FOLDER_ID = "1D2eNT9PTdWfO_ulTIapSJWcMMMj9InkS";
const ROOT_DIR = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(ROOT_DIR, ".cache", "drive");
const CACHE_JSON_PATH = path.join(CACHE_DIR, "content.json");
const CACHE_IMG_DIR = path.join(CACHE_DIR, "img");
const TMP_IMG_DIR = path.join(CACHE_DIR, ".tmp-img");
const SNAPSHOT_JSON_PATH = path.join(ROOT_DIR, "src", "_data", "drive-snapshot.json");

function parseCliArgs(argv) {
  const args = { folderId: "", saveSnapshot: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--save-snapshot") args.saveSnapshot = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--folder" && argv[i + 1]) {
      args.folderId = argv[++i];
    }
  }
  return args;
}

function isImageEntry(entry) {
  if (!entry || entry.kind !== "file") return false;
  if (entry.mimeType && entry.mimeType.startsWith("image/")) return true;
  return /\.(png|jpe?g|webp|avif|gif)$/i.test(entry.title || "");
}

function pickContentDoc(entries, preferredNames) {
  const docs = entries.filter((e) => e.kind === "gdoc");
  for (const pref of preferredNames) {
    const exact = docs.find((d) => d.title.trim().toLowerCase() === pref);
    if (exact) return exact;
  }
  if (docs.length === 1) return docs[0];
  return null;
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const folderId = cli.folderId || process.env.GOOGLE_DRIVE_FOLDER_ID || DEFAULT_FOLDER_ID;
  const apiKey = (process.env.GOOGLE_DRIVE_API_KEY || "").trim();
  const modeLabel = apiKey ? "Google Drive API v3" : "Dossier public Google Drive";

  console.log(`[sync:drive] Source : ${modeLabel} (${folderId})`);

  await fs.promises.rm(TMP_IMG_DIR, { recursive: true, force: true });
  await fs.promises.mkdir(TMP_IMG_DIR, { recursive: true });

  try {
    const rootEntries = await listFolder(folderId, { apiKey });
    const folders = rootEntries
      .filter((e) => e.kind === "folder")
      .sort((a, b) => a.title.localeCompare(b.title));

    const paramsFolder = folders.find((f) => f.title === "_parametres-site");
    if (!paramsFolder) {
      throw new Error('Dossier "_parametres-site" introuvable à la racine du Drive.');
    }

    const paramsEntries = await listFolder(paramsFolder.id, { apiKey });
    const paramsDoc = pickContentDoc(paramsEntries, ["parametres", "paramètres"]);
    if (!paramsDoc) {
      throw new Error('Document Google Docs "parametres" introuvable dans _parametres-site.');
    }

    const paramsHtml = await exportGoogleDocHtml(paramsDoc.id, { apiKey });
    const parsedParams = parseGoogleDocHtml(paramsHtml);
    const { siteBase, redirections } = mapParametres(parsedParams);

    const pageFolders = folders.filter((f) => !f.title.startsWith("_"));
    let accueil = null;
    let contact = null;
    const inscriptions = [];
    const downloadedImages = new Map();

    for (const folder of pageFolders) {
      const children = await listFolder(folder.id, { apiKey });
      const contentDoc = pickContentDoc(children, ["contenu"]);
      if (!contentDoc) {
        console.warn(`[sync:drive] Dossier ignoré (aucun document "contenu") : ${folder.title}`);
        continue;
      }

      const docHtml = await exportGoogleDocHtml(contentDoc.id, { apiKey });
      const parsedDoc = parseGoogleDocHtml(docHtml);
      const meta = extractPageMeta(parsedDoc, folder.title);
      const folderPrefix = normalizePhotoFilename(folder.title);
      let currentPage = null;

      if (meta.pageType === "accueil") {
        if (accueil) throw new Error("Plusieurs pages de type 'accueil' trouvées dans le Drive.");
        accueil = mapAccueil(parsedDoc, meta, siteBase);
        currentPage = accueil;
      } else if (meta.pageType === "cours") {
        currentPage = mapCoursPage(parsedDoc, meta, siteBase);
        inscriptions.push(currentPage);
      } else if (meta.pageType === "stages") {
        currentPage = mapStagesPage(parsedDoc, meta, siteBase);
        inscriptions.push(currentPage);
      } else if (meta.pageType === "contact") {
        if (contact) throw new Error("Plusieurs pages de type 'contact' trouvées dans le Drive.");
        contact = mapContactPage(parsedDoc, meta, siteBase);
        currentPage = contact;
      } else {
        throw new Error(
          `Type de page non reconnu ("${meta.pageType}") dans le dossier "${folder.title}".`
        );
      }

      // Téléchargement éventuel des photos du dossier (sous-dossier photos/)
      const localDownloaded = new Set();
      const photosFolder = children.find(
        (c) => c.kind === "folder" && c.title.toLowerCase() === "photos"
      );
      if (photosFolder) {
        const photoEntries = await listFolder(photosFolder.id, { apiKey });
        for (const entry of photoEntries) {
          if (entry.kind === "file" && /\.(heic|heif)$/i.test(entry.title || "")) {
            throw new Error(
              `Le fichier "${entry.title}" est au format HEIC/HEIF (iPhone), non pris en charge. Exportez-le en JPG ou PNG avant de l'importer dans photos/.`
            );
          }
        }
        for (const imgEntry of photoEntries.filter(isImageEntry)) {
          const rawName = normalizePhotoFilename(imgEntry.title);
          if (!rawName) continue;
          const filename =
            meta.pageType === "accueil" || !folderPrefix ? rawName : `${folderPrefix}--${rawName}`;
          if (downloadedImages.has(filename)) {
            throw new Error(
              `Collision de nom de photo "${filename}" (présente dans plusieurs dossiers).`
            );
          }
          const { buffer } = await downloadImageBuffer(imgEntry.id, rawName, { apiKey });
          await writeBufferAtomically(path.join(TMP_IMG_DIR, filename), buffer);
          downloadedImages.set(filename, buffer.length);
          localDownloaded.add(filename);
        }
      }

      // Résout une photo bannière stockée dans le sous-dossier photos/ de la page
      if (currentPage && currentPage.bannierePhoto && meta.pageType !== "accueil" && folderPrefix) {
        const prefixed = `${folderPrefix}--${currentPage.bannierePhoto}`;
        if (localDownloaded.has(prefixed)) {
          currentPage.bannierePhoto = prefixed;
        }
      }
    }

    inscriptions.sort((a, b) => {
      const ao = a.navOrder ?? 999;
      const bo = b.navOrder ?? 999;
      if (ao !== bo) return ao - bo;
      return String(a.folderName).localeCompare(String(b.folderName));
    });

    const allPages = [accueil, ...inscriptions, contact].filter(Boolean);
    siteBase.nav = buildNav(allPages);

    const payload = {
      syncedAt: new Date().toISOString(),
      source: {
        folderId,
        mode: apiKey ? "api-v3" : "public-html",
      },
      site: siteBase,
      siteCities: computeUniqueCities(siteBase.lieux),
      redirections,
      accueil,
      inscriptions,
      contact,
      photos: [...downloadedImages.keys()].sort(),
    };

    const validation = validateDriveData(payload, { imageDirs: [TMP_IMG_DIR] });
    if (!validation.ok) {
      console.error("[sync:drive] ÉCHEC DE VALIDATION — aucune modification appliquée :");
      for (const err of validation.errors) {
        console.error(`  - ${err}`);
      }
      await fs.promises.rm(TMP_IMG_DIR, { recursive: true, force: true });
      process.exit(1);
    }

    if (!cli.dryRun) {
      await fs.promises.mkdir(CACHE_DIR, { recursive: true });
      await fs.promises.rm(CACHE_IMG_DIR, { recursive: true, force: true });
      await fs.promises.rename(TMP_IMG_DIR, CACHE_IMG_DIR);
      const jsonOut = JSON.stringify(payload, null, 2) + "\n";
      await fs.promises.writeFile(CACHE_JSON_PATH, jsonOut, "utf8");
      if (cli.saveSnapshot) {
        await fs.promises.writeFile(SNAPSHOT_JSON_PATH, jsonOut, "utf8");
      }
    } else {
      await fs.promises.rm(TMP_IMG_DIR, { recursive: true, force: true });
    }

    const totalCours = inscriptions.reduce((sum, p) => sum + (p.cours ? p.cours.length : 0), 0);
    const totalStages = inscriptions.reduce((sum, p) => sum + (p.stages ? p.stages.length : 0), 0);
    console.log(
      `[sync:drive] Succès : ${allPages.length} pages (${inscriptions.length} inscriptions : ${totalCours} créneaux, ${totalStages} stages), ${siteBase.lieux.length} salles, ${redirections.length} redirections, ${downloadedImages.size} photos.${cli.dryRun ? " [dry-run]" : ""}${cli.saveSnapshot ? " [+snapshot]" : ""}`
    );
  } catch (err) {
    await fs.promises.rm(TMP_IMG_DIR, { recursive: true, force: true }).catch(() => {});
    console.error(`[sync:drive] ERREUR : ${err.message}`);
    process.exit(1);
  }
}

main();
