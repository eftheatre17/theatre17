/**
 * Charge les données issues de Google Drive pour Eleventy :
 * 1. Cache frais généré par `npm run sync:drive` (.cache/drive/content.json)
 * 2. Instantané de repli versionné (src/_data/drive-snapshot.json) pour le dev hors-ligne
 */

const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..", "..");
const CACHE_JSON_PATH = path.join(ROOT_DIR, ".cache", "drive", "content.json");
const SNAPSHOT_JSON_PATH = path.join(ROOT_DIR, "src", "_data", "drive-snapshot.json");

let snapshotNoticeLogged = false;

function loadDriveData() {
  const driveSource = (process.env.DRIVE_SOURCE || "").toLowerCase();

  if (driveSource === "snapshot") {
    if (!fs.existsSync(SNAPSHOT_JSON_PATH)) {
      throw new Error(
        "DRIVE_SOURCE=snapshot demandé mais src/_data/drive-snapshot.json est introuvable."
      );
    }
    if (!snapshotNoticeLogged) {
      console.log("[drive] Mode snapshot — utilisation stricte de src/_data/drive-snapshot.json.");
      snapshotNoticeLogged = true;
    }
    return JSON.parse(fs.readFileSync(SNAPSHOT_JSON_PATH, "utf8"));
  }

  if (fs.existsSync(CACHE_JSON_PATH)) {
    return JSON.parse(fs.readFileSync(CACHE_JSON_PATH, "utf8"));
  }
  if (fs.existsSync(SNAPSHOT_JSON_PATH)) {
    if (!snapshotNoticeLogged) {
      console.log(
        "[drive] Cache .cache/drive/content.json absent — utilisation de src/_data/drive-snapshot.json."
      );
      snapshotNoticeLogged = true;
    }
    return JSON.parse(fs.readFileSync(SNAPSHOT_JSON_PATH, "utf8"));
  }
  throw new Error(
    "Aucune donnée Drive disponible. Exécutez `npm run sync:drive` avant de construire le site."
  );
}

module.exports = {
  ROOT_DIR,
  CACHE_JSON_PATH,
  SNAPSHOT_JSON_PATH,
  loadDriveData,
};
