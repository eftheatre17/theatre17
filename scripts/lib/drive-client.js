/**
 * Client HTTP léger pour lire un dossier public Google Drive.
 *
 * Deux modes sont gérés avec le même contrat de sortie :
 * - Mode public sans clé API (par défaut) : vue dossier + export HTML Docs + téléchargement direct.
 * - Mode API Google Drive v3 : activé automatiquement si GOOGLE_DRIVE_API_KEY est fourni.
 */

const fs = require("fs");
const path = require("path");

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

function decodeBasicEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'");
}

async function fetchWithRetry(url, { retries = 3, timeoutMs = 20000, headers = {} } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "theatre17-drive-sync/1.0 (+https://theatre17.fr)",
          ...headers,
        },
      });
      clearTimeout(timer);

      if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
        const delayMs = 600 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        const delayMs = 600 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
    }
  }
  throw new Error(`Échec réseau sur ${url} : ${lastErr ? lastErr.message : "erreur inconnue"}`);
}

function assertNotLoginRedirect(res, bodySample, contextLabel) {
  const finalUrl = res.url || "";
  if (
    finalUrl.includes("accounts.google.com") ||
    finalUrl.includes("ServiceLogin") ||
    (bodySample && /accounts\.google\.com\/ServiceLogin|Sign in - Google/i.test(bodySample))
  ) {
    throw new Error(
      `${contextLabel} : Google demande une authentification. Vérifiez que le partage public en lecture est activé.`
    );
  }
}

function parseEmbeddedFolderEntries(html) {
  const entries = [];
  const starts = [...html.matchAll(/<div class="flip-entry"[^>]*id="entry-([^"]+)"[^>]*>/g)];
  for (let i = 0; i < starts.length; i++) {
    const id = starts[i][1];
    const from = starts[i].index;
    const to = i + 1 < starts.length ? starts[i + 1].index : html.length;
    const chunk = html.slice(from, to);

    const hrefMatch = chunk.match(/href="([^"]+)"/);
    const titleMatch = chunk.match(/class="flip-entry-title"[^>]*>([^<]+)</);
    const lastModMatch = chunk.match(/class="flip-entry-last-modified"[^>]*><div>([^<]+)</);

    const href = hrefMatch ? decodeBasicEntities(hrefMatch[1]) : "";
    const title = titleMatch ? decodeBasicEntities(titleMatch[1]).trim() : "";
    const lastMod = lastModMatch ? decodeBasicEntities(lastModMatch[1]).trim() : "";

    let kind = "file";
    if (href.includes("/drive/folders/")) kind = "folder";
    else if (href.includes("docs.google.com/document/")) kind = "gdoc";
    else if (href.includes("docs.google.com/spreadsheets/")) kind = "gsheet";

    entries.push({ id, title, kind, href, lastMod });
  }
  return entries;
}

function mimeToKind(mimeType) {
  if (mimeType === "application/vnd.google-apps.folder") return "folder";
  if (mimeType === "application/vnd.google-apps.document") return "gdoc";
  if (mimeType === "application/vnd.google-apps.spreadsheet") return "gsheet";
  return "file";
}

async function listFolder(folderId, { apiKey } = {}) {
  if (!folderId) throw new Error("Identifiant de dossier Google Drive manquant.");

  if (apiKey) {
    const all = [];
    let pageToken = "";
    do {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const fields = encodeURIComponent("nextPageToken,files(id,name,mimeType,modifiedTime)");
      const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${encodeURIComponent(apiKey)}${tokenParam}`;
      const res = await fetchWithRetry(url);
      if (!res.ok) {
        const errTxt = await res.text();
        throw new Error(`Drive API v3 listFolder(${folderId}) HTTP ${res.status} : ${errTxt.slice(0, 300)}`);
      }
      const data = await res.json();
      for (const f of data.files || []) {
        all.push({
          id: f.id,
          title: f.name,
          kind: mimeToKind(f.mimeType),
          mimeType: f.mimeType,
          lastMod: f.modifiedTime || "",
          href: "",
        });
      }
      pageToken = data.nextPageToken || "";
    } while (pageToken);
    return all;
  }

  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  const res = await fetchWithRetry(url);
  const html = await res.text();
  if (!res.ok) {
    throw new Error(`Lecture dossier Drive ${folderId} impossible : HTTP ${res.status}`);
  }
  assertNotLoginRedirect(res, html.slice(0, 2000), `Dossier ${folderId}`);
  return parseEmbeddedFolderEntries(html);
}

async function exportGoogleDocHtml(docId, { apiKey } = {}) {
  if (!docId) throw new Error("Identifiant de document Google Docs manquant.");

  const url = apiKey
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docId)}/export?mimeType=text/html&key=${encodeURIComponent(apiKey)}`
    : `https://docs.google.com/document/d/${encodeURIComponent(docId)}/export?format=html`;

  const res = await fetchWithRetry(url);
  const html = await res.text();
  if (!res.ok) {
    throw new Error(`Export HTML Google Doc ${docId} impossible : HTTP ${res.status}`);
  }
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (!ctype.includes("text/html") && !/<body\b/i.test(html)) {
    throw new Error(`Réponse inattendue pour le Google Doc ${docId} (content-type=${ctype}).`);
  }
  assertNotLoginRedirect(res, html.slice(0, 2000), `Document ${docId}`);
  if (!/<body\b/i.test(html)) {
    throw new Error(`Le document ${docId} ne contient pas de corps HTML valide.`);
  }
  return html;
}

function detectImageFormat(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  if (buf.toString("ascii", 0, 4) === "GIF8") return "gif";
  if (buf.toString("ascii", 4, 8) === "ftyp") return "avif";
  return null;
}

async function downloadImageBuffer(fileId, filename, { apiKey } = {}) {
  if (!fileId) throw new Error(`Identifiant manquant pour l'image ${filename}.`);

  const url = apiKey
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(apiKey)}`
    : `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

  const res = await fetchWithRetry(url);
  if (!res.ok) {
    throw new Error(`Téléchargement image "${filename}" (${fileId}) impossible : HTTP ${res.status}`);
  }
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  if (ctype.includes("text/html")) {
    const sample = buf.toString("utf8", 0, 1200);
    assertNotLoginRedirect(res, sample, `Image ${filename}`);
    if (/virus scan warning|too large for Google to scan/i.test(sample)) {
      throw new Error(
        `L'image "${filename}" dépasse la limite de téléchargement direct Google Drive (> 25 Mo). Compressez-la avant de l'importer.`
      );
    }
    throw new Error(`Google Drive a renvoyé du HTML au lieu de l'image "${filename}".`);
  }
  const fmt = detectImageFormat(buf);
  if (!fmt) {
    throw new Error(
      `Le fichier "${filename}" (${fileId}) n'est pas une image reconnue (octets=${buf.subarray(0, 8).toString("hex")}).`
    );
  }
  return { buffer: buf, format: fmt };
}

function normalizePhotoFilename(name) {
  const base = path.basename(String(name || "").trim());
  if (!base) return "";
  return base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function sanitizeImageFilename(name) {
  return normalizePhotoFilename(name);
}

async function writeBufferAtomically(targetPath, buf) {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.promises.writeFile(targetPath, buf);
}

module.exports = {
  fetchWithRetry,
  listFolder,
  exportGoogleDocHtml,
  downloadImageBuffer,
  detectImageFormat,
  normalizePhotoFilename,
  sanitizeImageFilename,
  writeBufferAtomically,
};
