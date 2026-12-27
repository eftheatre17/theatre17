/**
 * Convertit les documents Google Docs parsés en modèle de données unifié pour Eleventy.
 */

const { normalizePhotoFilename } = require("./drive-client");
const {
  escapeHtml,
  normalizeKey,
  findSection,
  tableToKeyValue,
  getField,
  getText,
  tableToRecords,
  recordCell,
  groupBlocksByH3,
} = require("./gdoc-parser");

function normalizePermalink(raw) {
  let p = String(raw || "").trim();
  if (!p) return "";
  if (!p.startsWith("/")) p = "/" + p;
  if (p !== "/" && !p.endsWith(".html") && !p.endsWith("/")) {
    p += "/";
  }
  return p;
}

function parseOrder(raw) {
  const n = parseInt(String(raw || "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseBool(raw, defaultValue = false) {
  const n = normalizeKey(raw);
  if (!n) return defaultValue;
  if (/^(oui|yes|true|1|vrai)$/.test(n)) return true;
  if (/^(non|no|false|0|faux)$/.test(n)) return false;
  return defaultValue;
}

function splitTitreLignes(titre) {
  const s = String(titre || "").trim();
  if (!s) return [];
  if (s.includes("\n")) {
    return s.split("\n").map((l) => l.trim()).filter(Boolean);
  }
  // Séparateurs acceptés pour couper le titre sur 2 lignes, sans imposer de tiret :
  // saut de ligne dans la cellule (traité ci-dessus), barre verticale « | », ou tiret
  // entouré d'espaces (conservé pour les documents déjà rédigés ainsi).
  for (const sep of [" | ", "|", " — ", " – "]) {
    const idx = s.indexOf(sep);
    if (idx > 0) {
      return [s.slice(0, idx).trim(), s.slice(idx + sep.length).trim()].filter(Boolean);
    }
  }
  return [s];
}

function buildHeroTitleHtml(titrePrincipal) {
  const text = String(titrePrincipal || "").trim();
  const match = text.match(/th[eé]âtre/i);
  if (!match) return escapeHtml(text);
  const idx = match.index;
  const word = match[0];
  return (
    escapeHtml(text.slice(0, idx)) +
    "<span>" +
    escapeHtml(word) +
    "</span>" +
    escapeHtml(text.slice(idx + word.length))
  );
}

function parseButtonSpec(cell, isSecondary) {
  const raw = cell && cell.text ? cell.text.trim() : "";
  if (!raw) return null;

  const sepMatch = raw.match(/\s*(?:→|->|=>)\s*/);
  let label = raw;
  let url = "";

  if (sepMatch) {
    const idx = sepMatch.index;
    label = raw.slice(0, idx).trim();
    url = raw.slice(idx + sepMatch[0].length).trim();
  }
  if (!url && cell.links && cell.links.length > 0) {
    url = cell.links[0];
  }
  if (!label || !url) return null;

  return {
    texte: label,
    url: normalizePermalinkIfRelative(url),
    classe: isSecondary ? "btn btn--contour" : "btn",
  };
}

function normalizePermalinkIfRelative(url) {
  if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
  return normalizePermalink(url);
}

function mapParametres(parsedDoc) {
  const identiteSec = findSection(parsedDoc, ["identite et contact", "identite"]);
  const kv = tableToKeyValue(identiteSec && identiteSec.blocks.find((b) => b.type === "table"));

  const urlField = getField(kv, "adresse web", "url", "site");
  let siteUrl = "";
  if (urlField) {
    const httpsLink = (urlField.links || []).find((l) => /^https?:\/\//i.test(l));
    siteUrl = (httpsLink || urlField.text || "").trim().replace(/\/+$/, "");
  }

  const siteBase = {
    nom: getText(kv, "nom du site", "nom"),
    professeure: getText(kv, "professeure", "professeur", "autrice"),
    url: siteUrl,
    langue: getText(kv, "langue") || "fr",
    contact: {
      telephoneAffiche: getText(kv, "telephone affiche", "telephone"),
      telephoneLien: getText(kv, "telephone lien"),
      email: getText(kv, "email", "courriel", "mail"),
    },
    legal: {
      siret: getText(kv, "siret"),
      adresse: getText(kv, "adresse legale", "adresse"),
      codePostal: getText(kv, "code postal"),
      ville: getText(kv, "ville"),
      pays: getText(kv, "pays") || "FR",
      directeurPublication: getText(kv, "directrice de la publication", "directeur de la publication"),
      derniereMiseAJour: getText(kv, "derniere mise a jour des mentions", "derniere mise a jour"),
    },
    ogImage: getText(kv, "image de partage reseaux sociaux", "image de partage", "ogimage") || "/social/og-image.jpg",
    lieux: [],
    zonesDesservies: [],
    nav: [],
  };

  const sallesSec = findSection(parsedDoc, ["salles de cours", "salles", "lieux"]);
  const sallesTable = sallesSec && sallesSec.blocks.find((b) => b.type === "table");
  for (const rec of tableToRecords(sallesTable)) {
    const id = recordCell(rec, "identifiant", "id").text.trim();
    const nom = recordCell(rec, "nom de la salle", "nom").text.trim();
    const rue = recordCell(rec, "rue", "adresse").text.trim();
    const codePostal = recordCell(rec, "code postal").text.trim();
    const ville = recordCell(rec, "ville", "commune").text.trim();
    if (id && nom) {
      siteBase.lieux.push({ id, nom, rue, codePostal, ville });
    }
  }

  const zonesSec = findSection(parsedDoc, ["zones desservies"]);
  const zonesTable = zonesSec && zonesSec.blocks.find((b) => b.type === "table");
  for (const rec of tableToRecords(zonesTable)) {
    const nom = recordCell(rec, "nom").text.trim();
    const rawType = normalizeKey(recordCell(rec, "type").text);
    if (!nom) continue;
    let type = "City";
    if (/departement|region|administrativearea/.test(rawType)) {
      type = "AdministrativeArea";
    }
    siteBase.zonesDesservies.push({ nom, type });
  }

  const redirSec = findSection(parsedDoc, ["anciennes adresses", "redirections"]);
  const redirTable = redirSec && redirSec.blocks.find((b) => b.type === "table");
  const redirections = [];
  for (const rec of tableToRecords(redirTable)) {
    const ancienne = recordCell(rec, "ancienne adresse", "ancienne").text.trim();
    const nouvelle = recordCell(rec, "nouvelle adresse", "nouvelle").text.trim();
    if (ancienne && nouvelle) {
      redirections.push({
        ancienne: normalizePermalink(ancienne),
        nouvelle: normalizePermalink(nouvelle),
      });
    }
  }

  return { siteBase, redirections };
}

function extractPageMeta(parsedDoc, folderName) {
  const sec = findSection(parsedDoc, ["parametres de la page", "parametres"]);
  const table = sec && sec.blocks.find((b) => b.type === "table");
  const kv = tableToKeyValue(table);

  const permalink = normalizePermalink(getText(kv, "adresse de la page", "adresse", "permalink"));
  const pageType = normalizeKey(getText(kv, "type de page", "type"));
  const navOrder = parseOrder(getText(kv, "ordre dans le menu", "ordre"));
  const navLabel = getText(kv, "nom dans le menu", "menu");
  const seoTitle = getText(kv, "titre google seo", "titre seo", "title");
  const seoDescription = getText(kv, "description google seo", "description seo", "description");
  const ogTitle = getText(kv, "titre partage reseaux sociaux", "titre partage", "ogtitle");
  const ogDescription = getText(kv, "description partage", "ogdescription");

  return {
    kv,
    folderName,
    permalink,
    pageType,
    navOrder,
    navLabel,
    seoTitle,
    seoDescription,
    ogTitle: ogTitle || seoTitle,
    ogDescription: ogDescription || seoDescription,
  };
}

function mapAccueil(parsedDoc, meta, siteBase) {
  const kv = meta.kv;
  const etiquette = getText(kv, "etiquette d ouverture", "etiquette");
  const titrePrincipal = getText(kv, "titre principal", "titre affiche");
  const accroche = getText(kv, "texte d accroche", "accroche", "chapeau");
  const accrocheLower = accroche ? accroche[0].toLowerCase() + accroche.slice(1) : "";

  const carrouselSec = findSection(parsedDoc, ["carrousel"]);
  const carrouselTable = carrouselSec && carrouselSec.blocks.find((b) => b.type === "table");
  const carrousel = tableToRecords(carrouselTable)
    .map((rec) => ({
      photo: normalizePhotoFilename(recordCell(rec, "fichier photo", "photo", "fichier").text),
      onglet: recordCell(rec, "onglet").text.trim(),
      titre: recordCell(rec, "titre").text.trim(),
      legende: recordCell(rec, "legende").text.trim(),
      alt: recordCell(rec, "description image", "alt", "description").text.trim(),
    }))
    .filter((item) => item.photo);

  const reperesSec = findSection(parsedDoc, ["reperes cles", "reperes"]);
  const reperesTable = reperesSec && reperesSec.blocks.find((b) => b.type === "table");
  const reperes = tableToRecords(reperesTable)
    .map((rec) => ({
      titre: recordCell(rec, "repere").text.trim(),
      precision: recordCell(rec, "precision").text.trim(),
    }))
    .filter((r) => r.titre);

  const offresSec = findSection(parsedDoc, ["offres et disciplines", "offres"]);
  const offres = [];
  for (const h3Group of groupBlocksByH3(offresSec)) {
    const tbl = h3Group.blocks.find((b) => b.type === "table");
    const okv = tableToKeyValue(tbl);
    const vedette = parseBool(getText(okv, "mise en avant vedette", "vedette"), false);
    const descField = getField(okv, "description", "texte");
    const infoRaw = getText(okv, "info pratique", "meta");
    let metaLabel = "";
    let metaValeur = infoRaw;
    const colonIdx = infoRaw.indexOf(":");
    if (colonIdx !== -1) {
      metaLabel = infoRaw.slice(0, colonIdx + 1).trim();
      metaValeur = infoRaw.slice(colonIdx + 1).trim();
    }

    const boutons = [];
    let btnIdx = 0;
    for (const [k, cell] of okv.entries()) {
      if (k.startsWith("bouton")) {
        const parsed = parseButtonSpec(cell, !vedette || btnIdx > 0);
        if (parsed) boutons.push(parsed);
        btnIdx++;
      }
    }

    offres.push({
      id: h3Group.title,
      vedette,
      etiquette: getText(okv, "etiquette"),
      titre: getText(okv, "titre") || h3Group.title,
      paragraphes: descField ? descField.paragraphs : [],
      metaLabel,
      metaValeur,
      photo: normalizePhotoFilename(getText(okv, "photo", "fichier photo")),
      alt: getText(okv, "description photo", "alt"),
      boutons,
    });
  }

  const bioSec = findSection(parsedDoc, ["biographie"]);
  const biographie = (bioSec ? bioSec.blocks : [])
    .filter((b) => b.type === "paragraph")
    .map((b) => ({ text: b.text, richHtml: b.richHtml }));

  const jalonsSec = findSection(parsedDoc, ["reperes du parcours", "jalons"]);
  const jalonsTable = jalonsSec && jalonsSec.blocks.find((b) => b.type === "table");
  const jalons = tableToRecords(jalonsTable)
    .map((rec) => ({
      etape: recordCell(rec, "etape").text.trim(),
      detail: recordCell(rec, "detail").text.trim(),
    }))
    .filter((j) => j.etape);

  const valeursSec = findSection(parsedDoc, ["valeurs"]);
  const valeursTable = valeursSec && valeursSec.blocks.find((b) => b.type === "table");
  const valeurs = tableToRecords(valeursTable)
    .map((rec) => ({
      titre: recordCell(rec, "titre").text.trim(),
      texte: recordCell(rec, "texte", "description").text.trim(),
    }))
    .filter((v) => v.titre);

  const jsonLdObj = {
    "@context": "https://schema.org",
    "@type": "Person",
    "@id": `${siteBase.url}/#emmanuelle`,
    name: siteBase.professeure,
    jobTitle: "Professeure de théâtre et d'éloquence",
    description:
      "Professeure de théâtre et d'éloquence à Dompierre-sur-Mer, La Jarrie et La Rochelle depuis 2017.",
    url: siteBase.url,
    worksFor: { "@id": `${siteBase.url}/#organisation` },
  };

  return {
    folderName: meta.folderName,
    permalink: meta.permalink,
    pageType: "accueil",
    navOrder: meta.navOrder,
    navLabel: meta.navLabel,
    title: meta.seoTitle,
    description: meta.seoDescription,
    ogTitle: meta.ogTitle,
    ogDescription: meta.ogDescription,
    etiquette,
    titrePrincipal,
    titrePrincipalHtml: buildHeroTitleHtml(titrePrincipal),
    accroche,
    accrocheLower,
    accrocheDejaPrefixee: /^avec\b/i.test(accroche),
    introOffres: getText(kv, "intro section offres"),
    titreValeurs: getText(kv, "titre section valeurs"),
    introValeurs: getText(kv, "intro section valeurs"),
    portraitPhoto: normalizePhotoFilename(getText(kv, "photo portrait")),
    portraitAlt: getText(kv, "description photo portrait"),
    carrousel,
    reperes,
    offres,
    biographie,
    jalons,
    valeurs,
    jsonLd: JSON.stringify(jsonLdObj, null, 2),
  };
}

function normalizePublic(raw) {
  const n = normalizeKey(raw);
  if (/enfant/.test(n)) return "enfants";
  if (/ado|coll|lyc/.test(n)) return "ados";
  if (/adult/.test(n)) return "adultes";
  return n || "tous";
}

function parseStatut(raw) {
  const s = String(raw || "").trim();
  const n = normalizeKey(s);
  if (!s || /^(ouvert|ouverte|disponible|oui)$/.test(n)) {
    return { statut: null, complet: false };
  }
  if (/complet|ferm|plein/.test(n)) {
    return { statut: s, complet: true };
  }
  return { statut: s, complet: false };
}

function parseSecondaryTariffs(rawText) {
  const res = { trimestre: null, janvierJuin: null, sousTarifs: [] };
  const s = String(rawText || "").trim();
  if (!s) return res;

  const parts = s.split(/\s*[·;\n]\s*/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const trimMatch = part.match(/^(.+?€)\s*\/\s*trim\.?$/i);
    if (trimMatch) {
      res.trimestre = trimMatch[1].trim();
      continue;
    }
    const janvMatch = part.match(/^(.+?€)\s+janv\.?\s*[–—-]\s*juin$/i);
    if (janvMatch) {
      res.janvierJuin = `${janvMatch[1].trim()} de janvier à juin`;
      continue;
    }
    if (/janv/i.test(part)) {
      res.janvierJuin = part;
      continue;
    }
    res.sousTarifs.push(part);
  }
  return res;
}

function extractListOrParagraphs(section) {
  if (!section) return [];
  const items = [];
  for (const b of section.blocks) {
    if (b.type === "list") {
      for (const it of b.items) items.push(it.text);
    } else if (b.type === "paragraph") {
      items.push(b.text);
    }
  }
  return items;
}

function resolveSalleFromBase(saison, siteBase) {
  if (!saison.salleId) return saison;
  const lieu = (siteBase.lieux || []).find((l) => l.id === saison.salleId);
  if (!lieu) return saison;
  return {
    ...saison,
    salle: saison.salle || lieu.nom,
    adresse: saison.adresse || `${lieu.rue}, ${lieu.codePostal} ${lieu.ville}`,
  };
}

function extractMinEuro(str) {
  const m = String(str || "").match(/(\d+(?:[.,]\d+)?)/);
  return m ? m[1].replace(",", ".") : null;
}

function extractSuggestedMinAge(cours) {
  const ages = [];
  for (const c of cours) {
    for (const m of c.nom.matchAll(/(\d{1,2})\s*[-–]\s*\d{1,2}\s*ans|d[eè]s\s*(\d{1,2})\s*ans/gi)) {
      const val = Number(m[1] || m[2]);
      if (Number.isFinite(val)) ages.push(val);
    }
  }
  return ages.length > 0 ? Math.min(...ages) : null;
}

function extractBannerFields(kv, lieu) {
  const rawPhoto = getText(kv, "photo banniere", "image banniere", "banniere");
  const bannierePhoto = normalizePhotoFilename(rawPhoto);
  if (!bannierePhoto) {
    return {
      bannierePhoto: null,
      bannierePhotoInput: null,
      banniereAlt: null,
      bannierePosition: null,
    };
  }
  const altRaw = getText(kv, "description photo banniere", "description banniere", "alt banniere");
  const posRaw = normalizeKey(getText(kv, "cadrage banniere", "position banniere"));
  let bannierePosition = null;
  if (/haut|top/.test(posRaw)) bannierePosition = "center 18%";
  else if (/centre|center|milieu|middle/.test(posRaw)) bannierePosition = "center 50%";
  else if (/bas|bottom/.test(posRaw)) bannierePosition = "center 80%";
  return {
    bannierePhoto,
    bannierePhotoInput: rawPhoto,
    banniereAlt: altRaw || `Cours de théâtre à ${lieu}`,
    bannierePosition,
  };
}

function mapCoursPage(parsedDoc, meta, siteBase) {
  const kv = meta.kv;
  const formField = getField(kv, "lien google form", "google form", "formulaire");
  const formUrl =
    (formField && (formField.links.find((l) => /^https?:\/\//i.test(l)) || formField.text)) || "";

  const infosSec = findSection(parsedDoc, ["infos pratiques de la saison", "infos pratiques"]);
  const ikv = tableToKeyValue(infosSec && infosSec.blocks.find((b) => b.type === "table"));

  const saison = resolveSalleFromBase(
    {
      annee: getText(ikv, "saison", "annee"),
      salle: getText(ikv, "salle"),
      adresse: getText(ikv, "adresse"),
      salleId: getText(ikv, "identifiant salle", "id salle"),
      reprise: getText(ikv, "reprise"),
      fin: getText(ikv, "fin des cours", "fin"),
      dateDebutIso: getText(ikv, "date debut iso", "date debut"),
      dateFinIso: getText(ikv, "date fin iso", "date fin"),
      dureeIso: getText(ikv, "duree type iso", "duree iso"),
      association: getText(ikv, "association"),
      adhesion: getText(ikv, "adhesion"),
      essai: getText(ikv, "cours d essai", "essai"),
    },
    siteBase
  );

  const labelAdos = getText(ikv, "libelle filtre ados") || "Ados";

  const coursSec = findSection(parsedDoc, ["cours et horaires", "cours"]);
  const coursTable = coursSec && coursSec.blocks.find((b) => b.type === "table");
  const cours = [];
  for (const rec of tableToRecords(coursTable)) {
    const nom = recordCell(rec, "groupe", "nom").text.trim();
    if (!nom) continue;
    const { statut, complet } = parseStatut(recordCell(rec, "statut").text);
    const secTarifs = parseSecondaryTariffs(
      recordCell(rec, "trimestre", "janv", "tarifs secondaires").text
    );
    cours.push({
      nom,
      public: normalizePublic(recordCell(rec, "public").text),
      statut,
      complet,
      jour: recordCell(rec, "jour").text.trim(),
      horaire: recordCell(rec, "horaire").text.trim(),
      an: recordCell(rec, "tarif annee", "tarif").text.trim(),
      trimestre: secTarifs.trimestre,
      janvierJuin: secTarifs.janvierJuin,
      sousTarifs: secTarifs.sousTarifs,
      note: recordCell(rec, "note").text.trim() || null,
    });
  }

  const modalitesSec = findSection(parsedDoc, ["bon a savoir", "modalites"]);
  const modalites = extractListOrParagraphs(modalitesSec);

  const lieu = getText(kv, "lieu") || meta.navLabel;
  const titreAffiche = getText(kv, "titre affiche");
  const chapeau = getText(kv, "chapeau", "introduction");

  const prices = cours.map((c) => Number(extractMinEuro(c.an))).filter((n) => Number.isFinite(n) && n > 0);
  const minPrice = prices.length > 0 ? String(Math.min(...prices)) : null;
  const minAge = extractSuggestedMinAge(cours);
  const hasOpen = cours.some((c) => !c.complet);

  const courseInstance = {
    "@type": "CourseInstance",
    courseMode: "onsite",
  };
  if (saison.dureeIso) courseInstance.courseWorkload = saison.dureeIso;
  if (saison.dateDebutIso) courseInstance.startDate = saison.dateDebutIso;
  if (saison.dateFinIso) courseInstance.endDate = saison.dateFinIso;
  if (saison.salleId) courseInstance.location = { "@id": `${siteBase.url}/#${saison.salleId}` };

  const jsonLdObj = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: `Cours de théâtre à ${lieu}`,
    description: chapeau || meta.seoDescription,
    url: `${siteBase.url}${meta.permalink}`,
    inLanguage: siteBase.langue || "fr",
    provider: { "@id": `${siteBase.url}/#organisation` },
    audience: {
      "@type": "PeopleAudience",
      audienceType: "Enfants, adolescents et adultes",
      ...(minAge !== null ? { suggestedMinAge: minAge } : {}),
    },
    ...(minPrice
      ? {
          offers: {
            "@type": "Offer",
            category: "Cours annuel",
            price: minPrice,
            priceCurrency: "EUR",
            availability: hasOpen ? "https://schema.org/InStock" : "https://schema.org/SoldOut",
            url: `${siteBase.url}${meta.permalink}`,
          },
        }
      : {}),
    hasCourseInstance: courseInstance,
  };

  return {
    folderName: meta.folderName,
    permalink: meta.permalink,
    pageType: "cours",
    navOrder: meta.navOrder,
    navLabel: meta.navLabel,
    title: meta.seoTitle,
    description: meta.seoDescription,
    ogTitle: meta.ogTitle,
    ogDescription: meta.ogDescription,
    titreLignes: splitTitreLignes(titreAffiche),
    lieu,
    chapeau,
    ...extractBannerFields(kv, lieu),
    formUrl,
    labelAdos,
    publicsDisponibles: {
      enfants: cours.some((c) => c.public === "enfants"),
      ados: cours.some((c) => c.public === "ados"),
      adultes: cours.some((c) => c.public === "adultes"),
    },
    saison,
    cours,
    modalites,
    jsonLd: JSON.stringify(jsonLdObj, null, 2),
  };
}

function mapStagesPage(parsedDoc, meta, siteBase) {
  const kv = meta.kv;
  const formField = getField(kv, "lien google form", "google form", "formulaire");
  const formUrl =
    (formField && (formField.links.find((l) => /^https?:\/\//i.test(l)) || formField.text)) || "";

  const infosSec = findSection(parsedDoc, ["infos pratiques"]);
  const ikv = tableToKeyValue(infosSec && infosSec.blocks.find((b) => b.type === "table"));

  const saison = resolveSalleFromBase(
    {
      salle: getText(ikv, "salle"),
      adresse: getText(ikv, "adresse"),
      salleId: getText(ikv, "identifiant salle", "id salle"),
      groupe: getText(ikv, "groupe"),
      dureeIso: getText(ikv, "duree type iso", "duree iso"),
    },
    siteBase
  );

  const stagesSec = findSection(parsedDoc, ["stages proposes", "stages"]);
  const stages = [];
  for (const h3Group of groupBlocksByH3(stagesSec)) {
    const tbl = h3Group.blocks.find((b) => b.type === "table");
    const skv = tableToKeyValue(tbl);
    const tarifs = [];
    for (const [k, cell] of skv.entries()) {
      if (k.startsWith("tarif") && cell.text.trim()) {
        tarifs.push(cell.text.trim());
      }
    }
    const rawIso = getText(skv, "dates iso", "date iso");
    const datesIso = rawIso
      .split(/[\s|,;]+/)
      .map((d) => d.trim())
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const prixRaw = getText(skv, "prix plancher eur", "prix plancher");
    const prixNum = Number(extractMinEuro(prixRaw) || extractMinEuro(tarifs[0] || ""));

    stages.push({
      nom: h3Group.title,
      dates: getText(skv, "dates", "date"),
      horaire: getText(skv, "horaires", "horaire"),
      tarifs,
      datesIso,
      prixPlancher: Number.isFinite(prixNum) && prixNum > 0 ? prixNum : null,
      disponible: parseBool(getText(skv, "disponible"), true),
    });
  }

  const modalitesSec = findSection(parsedDoc, ["bon a savoir", "modalites"]);
  const modalites = extractListOrParagraphs(modalitesSec);

  const lieu = getText(kv, "lieu") || meta.navLabel;
  const titreAffiche = getText(kv, "titre affiche");
  const intro = getText(kv, "introduction", "chapeau");
  const capMatch = (saison.groupe || "").match(/(\d+)/);
  const maxCap = capMatch ? Number(capMatch[1]) : null;

  const offers = stages
    .filter((s) => s.prixPlancher)
    .slice()
    .sort((a, b) => a.prixPlancher - b.prixPlancher)
    .map((s) => ({
      "@type": "Offer",
      category: s.nom,
      price: String(s.prixPlancher),
      priceCurrency: "EUR",
      availability: s.disponible ? "https://schema.org/InStock" : "https://schema.org/SoldOut",
      url: `${siteBase.url}${meta.permalink}`,
    }));

  const instances = [];
  for (const s of stages) {
    for (const d of s.datesIso) {
      const inst = {
        "@type": "CourseInstance",
        name: s.nom,
        courseMode: "onsite",
        ...(saison.dureeIso ? { courseWorkload: saison.dureeIso } : {}),
        startDate: d,
        endDate: d,
        ...(maxCap ? { maximumAttendeeCapacity: maxCap } : {}),
        ...(saison.salleId ? { location: { "@id": `${siteBase.url}/#${saison.salleId}` } } : {}),
      };
      instances.push(inst);
    }
  }
  instances.sort((a, b) => a.startDate.localeCompare(b.startDate));

  const jsonLdObj = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: `${lieu} (Théâtre 17)`,
    description: meta.seoDescription || intro,
    url: `${siteBase.url}${meta.permalink}`,
    inLanguage: siteBase.langue || "fr",
    provider: { "@id": `${siteBase.url}/#organisation` },
    ...(offers.length > 0 ? { offers } : {}),
    ...(instances.length > 0 ? { hasCourseInstance: instances } : {}),
  };

  return {
    folderName: meta.folderName,
    permalink: meta.permalink,
    pageType: "stages",
    navOrder: meta.navOrder,
    navLabel: meta.navLabel,
    title: meta.seoTitle,
    description: meta.seoDescription,
    ogTitle: meta.ogTitle,
    ogDescription: meta.ogDescription,
    titreLignes: splitTitreLignes(titreAffiche),
    lieu,
    intro,
    ...extractBannerFields(kv, lieu),
    formUrl,
    saison,
    stages,
    modalites,
    jsonLd: JSON.stringify(jsonLdObj, null, 2),
  };
}

function mapContactPage(parsedDoc, meta, siteBase) {
  const kv = meta.kv;
  const mentionsSec = findSection(parsedDoc, ["mentions legales"]);
  const mentions = [];

  for (const h3Group of groupBlocksByH3(mentionsSec)) {
    const blocs = [];
    for (const b of h3Group.blocks) {
      if (b.type === "paragraph") {
        blocs.push({
          type: "p",
          richHtml: b.richHtml,
          isMaj: /^Derni[eè]re mise [àa] jour\s*:/i.test(b.text),
        });
      } else if (b.type === "list") {
        blocs.push({
          type: "ul",
          items: b.items.map((it) => it.richHtml),
        });
      }
    }
    mentions.push({
      titre: h3Group.title,
      id: /cookie/i.test(h3Group.title) ? "cookies" : null,
      blocs,
    });
  }

  const jsonLdObj = {
    "@context": "https://schema.org",
    "@type": "ContactPage",
    name: `Contact ${siteBase.nom}`,
    url: `${siteBase.url}${meta.permalink}`,
    mainEntity: { "@id": `${siteBase.url}/#organisation` },
  };

  return {
    folderName: meta.folderName,
    permalink: meta.permalink,
    pageType: "contact",
    navOrder: meta.navOrder,
    navLabel: meta.navLabel,
    title: meta.seoTitle,
    description: meta.seoDescription,
    ogTitle: meta.ogTitle,
    ogDescription: meta.ogDescription,
    titreAffiche: getText(kv, "titre affiche"),
    intro: getText(kv, "introduction", "chapeau"),
    titreBlocHoraires: getText(kv, "titre bloc horaires"),
    texteBlocHoraires: getText(kv, "texte bloc horaires"),
    mentions,
    jsonLd: JSON.stringify(jsonLdObj, null, 2),
  };
}

function buildNav(pages) {
  return pages
    .filter((p) => p && p.navLabel && p.navOrder !== null)
    .slice()
    .sort((a, b) => {
      if (a.navOrder !== b.navOrder) return a.navOrder - b.navOrder;
      return String(a.folderName || "").localeCompare(String(b.folderName || ""));
    })
    .map((p) => ({ texte: p.navLabel, url: p.permalink }));
}

function computeUniqueCities(lieux) {
  const seen = new Set();
  const out = [];
  for (const l of lieux || []) {
    if (l.ville && !seen.has(l.ville)) {
      seen.add(l.ville);
      out.push(l.ville);
    }
  }
  return out;
}

module.exports = {
  mapParametres,
  extractPageMeta,
  mapAccueil,
  mapCoursPage,
  mapStagesPage,
  mapContactPage,
  buildNav,
  computeUniqueCities,
};
