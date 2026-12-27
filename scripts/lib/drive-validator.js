/**
 * Validation stricte du modèle de données issu de Google Drive avant écriture.
 * Si une erreur est détectée, le script échoue avant de modifier le cache
 * afin de ne jamais publier un site cassé.
 */

const fs = require("fs");
const path = require("path");

function validateDriveData(data, { imageDirs = [] } = {}) {
  const errors = [];

  if (!data || typeof data !== "object") {
    return { ok: false, errors: ["Données Drive vides ou invalides."] };
  }

  const { site, redirections, accueil, inscriptions, contact } = data;

  // 1. Site & paramètres généraux
  if (!site || !site.nom) errors.push("Paramètres site : nom du site manquant.");
  if (!site || !site.professeure) errors.push("Paramètres site : nom de la professeure manquant.");
  if (!site || !/^https?:\/\//i.test(site.url || "")) {
    errors.push(`Paramètres site : adresse web invalide ("${site && site.url}").`);
  }
  if (!site || !site.contact || !(site.contact.email || "").includes("@")) {
    errors.push("Paramètres site : email de contact invalide.");
  }
  if (!site || !site.contact || !site.contact.telephoneAffiche || !site.contact.telephoneLien) {
    errors.push("Paramètres site : numéros de téléphone manquants.");
  }
  if (!site || !Array.isArray(site.lieux) || site.lieux.length === 0) {
    errors.push("Paramètres site : aucune salle de cours définie.");
  }
  if (!Array.isArray(redirections)) {
    errors.push("Paramètres site : tableau redirections invalide.");
  }

  // 2. Pages & permalinks uniques
  if (!accueil || accueil.permalink !== "/") {
    errors.push("Page d'accueil manquante ou adresse différente de '/'.");
  }
  if (!contact || !contact.permalink) {
    errors.push("Page Contact manquante ou sans adresse.");
  }
  if (!Array.isArray(inscriptions) || inscriptions.length === 0) {
    errors.push("Aucune page de cours ou stage trouvée.");
  }

  const allPages = [accueil, ...(inscriptions || []), contact].filter(Boolean);
  const seenPermalinks = new Set();
  for (const p of allPages) {
    if (!p.permalink) {
      errors.push(`Dossier ${p.folderName || "?"} : adresse de page manquante.`);
    } else if (seenPermalinks.has(p.permalink)) {
      errors.push(`Adresse de page en double : "${p.permalink}".`);
    } else {
      seenPermalinks.add(p.permalink);
    }
    if (!p.title) errors.push(`Page ${p.permalink || p.folderName} : Titre Google (SEO) manquant.`);
    if (!p.description) errors.push(`Page ${p.permalink || p.folderName} : Description Google (SEO) manquante.`);
    if (p.jsonLd) {
      try {
        JSON.parse(p.jsonLd);
      } catch (e) {
        errors.push(`Page ${p.permalink} : JSON-LD invalide (${e.message}).`);
      }
    }
  }

  // 3. Accueil & images
  if (accueil) {
    if (!accueil.titrePrincipal) errors.push("Accueil : titre principal manquant.");
    if (!Array.isArray(accueil.carrousel) || accueil.carrousel.length === 0) {
      errors.push("Accueil : aucune photo dans le carrousel.");
    }
    if (!Array.isArray(accueil.offres) || accueil.offres.length === 0) {
      errors.push("Accueil : aucune offre définie.");
    }
    if (!Array.isArray(accueil.biographie) || accueil.biographie.length === 0) {
      errors.push("Accueil : biographie vide.");
    }

    const availableImages = new Set();
    for (const dir of imageDirs) {
      if (dir && fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          availableImages.add(f);
        }
      }
    }

    if (availableImages.size > 0) {
      const refs = [];
      if (accueil.portraitPhoto) refs.push({ label: "Photo portrait", file: accueil.portraitPhoto });
      for (const c of accueil.carrousel || []) {
        refs.push({ label: `Carrousel (${c.titre || c.onglet})`, file: c.photo });
      }
      for (const o of accueil.offres || []) {
        refs.push({ label: `Offre (${o.titre})`, file: o.photo });
      }
      const availableList = [...availableImages].sort().join(", ");
      for (const ref of refs) {
        if (!ref.file) {
          errors.push(`Accueil : nom de fichier photo manquant pour "${ref.label}".`);
        } else if (!availableImages.has(ref.file)) {
          errors.push(
            `Accueil : image "${ref.file}" (${ref.label}) introuvable. Disponibles : ${availableList}`
          );
        }
      }
    }
  }

  // 4. Pages cours / stages
  const availableImagesForInscriptions = new Set();
  for (const dir of imageDirs) {
    if (dir && fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        availableImagesForInscriptions.add(f);
      }
    }
  }
  const availableListForInscriptions = [...availableImagesForInscriptions].sort().join(", ");

  for (const p of inscriptions || []) {
    if (
      p.bannierePhoto &&
      availableImagesForInscriptions.size > 0 &&
      !availableImagesForInscriptions.has(p.bannierePhoto)
    ) {
      errors.push(
        `Page ${p.permalink} : image bannière "${p.bannierePhotoInput || p.bannierePhoto}" introuvable. Disponibles : ${availableListForInscriptions}`
      );
    }
    if (!/^https?:\/\//i.test(p.formUrl || "")) {
      errors.push(`Page ${p.permalink} : Lien Google Form invalide ou manquant ("${p.formUrl}").`);
    }
    if (p.pageType === "cours") {
      if (!Array.isArray(p.cours) || p.cours.length === 0) {
        errors.push(`Page ${p.permalink} : aucun créneau de cours trouvé.`);
      } else {
        for (const c of p.cours) {
          if (!["enfants", "ados", "adultes"].includes(c.public)) {
            errors.push(
              `Page ${p.permalink} : public invalide "${c.public}" pour "${c.nom}" (attendu : enfants, ados ou adultes).`
            );
          }
          if (!c.jour || !c.horaire || !c.an) {
            errors.push(`Page ${p.permalink} : jour, horaire ou tarif manquant pour "${c.nom}".`);
          }
        }
      }
    } else if (p.pageType === "stages") {
      if (!Array.isArray(p.stages) || p.stages.length === 0) {
        errors.push(`Page ${p.permalink} : aucun stage trouvé.`);
      } else {
        for (const s of p.stages) {
          if (!s.dates || !s.horaire) {
            errors.push(`Page ${p.permalink} : dates ou horaires manquants pour "${s.nom}".`);
          }
          if (!Array.isArray(s.tarifs) || s.tarifs.length === 0) {
            errors.push(`Page ${p.permalink} : aucun tarif renseigné pour "${s.nom}".`);
          }
        }
      }
    } else {
      errors.push(`Page ${p.permalink} : type de page non reconnu ("${p.pageType}").`);
    }
  }

  // 5. Contact & mentions légales
  if (contact) {
    if (!Array.isArray(contact.mentions) || contact.mentions.length < 5) {
      errors.push("Page Contact : moins de 5 sections de mentions légales trouvées.");
    } else if (!contact.mentions.some((m) => m.id === "cookies")) {
      errors.push("Page Contact : section Cookies (#cookies) introuvable dans les mentions légales.");
    }
  }

  // 6. Vérifier qu'aucun lien de redirection Google ne subsiste
  const serialized = JSON.stringify(data);
  if (serialized.includes("google.com/url?q=")) {
    errors.push("Des liens encapsulés google.com/url?q= subsistent après analyse.");
  }

  return { ok: errors.length === 0, errors };
}

module.exports = { validateDriveData };
