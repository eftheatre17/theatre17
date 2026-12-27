/**
 * Analyseur de HTML exporté depuis Google Docs (/export?format=html).
 *
 * Transforme le document en blocs structurés (titres, paragraphes, listes, tableaux),
 * désencapsule les liens de redirection google.com/url?q=..., nettoie les entités HTML
 * et produit soit du texte brut propre, soit du HTML enrichi assaini (liste blanche stricte).
 */

const NAMED_ENTITIES = {
  nbsp: "\u00a0",
  thinsp: " ",
  ensp: " ",
  emsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
  laquo: "«",
  raquo: "»",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  euro: "€",
  middot: "·",
  rarr: "→",
  larr: "←",
  uarr: "↑",
  darr: "↓",
  copy: "©",
  reg: "®",
  times: "×",
  oelig: "œ",
  OElig: "Œ",
  aelig: "æ",
  AElig: "Æ",
  agrave: "à",
  acirc: "â",
  auml: "ä",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  euml: "ë",
  igrave: "ì",
  icirc: "î",
  iuml: "ï",
  ocirc: "ô",
  ouml: "ö",
  ugrave: "ù",
  ucirc: "û",
  uuml: "ü",
  yuml: "ÿ",
  ccedil: "ç",
  Agrave: "À",
  Acirc: "Â",
  Auml: "Ä",
  Eacute: "É",
  Egrave: "È",
  Ecirc: "Ê",
  Euml: "Ë",
  Icirc: "Î",
  Iuml: "Ï",
  Ocirc: "Ô",
  Ouml: "Ö",
  Ugrave: "Ù",
  Ucirc: "Û",
  Uuml: "Ü",
  Yuml: "Ÿ",
  Ccedil: "Ç",
};

function decodeEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-zA-Z]+);/g, (full, name) =>
      Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : full
    );
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanPlainText(rawHtml, { preserveNewlines = false } = {}) {
  const withBreaks = String(rawHtml || "").replace(/<br\s*\/?>/gi, "\n");
  const stripped = decodeEntities(withBreaks.replace(/<[^>]+>/g, ""))
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\u2019/g, "'")
    .replace(/[\u201c\u201d]/g, '"');
  if (preserveNewlines) {
    return stripped
      .split("\n")
      .map((line) => line.replace(/[ \t\r]+/g, " ").trim())
      .filter((line, idx, arr) => line !== "" || (idx > 0 && idx < arr.length - 1))
      .join("\n")
      .trim();
  }
  return stripped.replace(/\s+/g, " ").trim();
}

function normalizeKey(str) {
  return decodeEntities(String(str || ""))
    .replace(/[\u00a0\u202f]/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function unwrapGoogleUrl(rawHref) {
  const decoded = decodeEntities(String(rawHref || "")).trim();
  if (!decoded) return "";
  try {
    const parsed = new URL(decoded);
    if (
      (parsed.hostname === "www.google.com" || parsed.hostname === "google.com") &&
      parsed.pathname === "/url"
    ) {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (target) return target.trim();
    }
  } catch {
    // Pas une URL absolue (ex. "/dompierre/", "mailto:...", "tel:...")
  }
  return decoded;
}

function isSafeUrl(url) {
  const s = String(url || "").trim();
  if (!s) return false;
  if (s.startsWith("/") && !s.startsWith("//")) return true;
  if (/^(https?:|mailto:|tel:)/i.test(s)) return true;
  return false;
}

function extractStyleFlags(fullHtml) {
  const boldClasses = new Set();
  const italicClasses = new Set();
  const styles = [...String(fullHtml || "").matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
  for (const m of styles) {
    const css = m[1];
    const ruleRe = /([^{}]+)\{([^}]*)\}/g;
    let rm;
    while ((rm = ruleRe.exec(css)) !== null) {
      const selector = rm[1];
      const decl = rm[2];
      const isBold = /font-weight\s*:\s*(700|800|900|bold)\b/i.test(decl);
      const isItalic = /font-style\s*:\s*italic\b/i.test(decl);
      if (!isBold && !isItalic) continue;
      for (const clsMatch of selector.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
        if (isBold) boldClasses.add(clsMatch[1]);
        if (isItalic) italicClasses.add(clsMatch[1]);
      }
    }
  }
  return { boldClasses, italicClasses };
}

function sanitizeRichInlineHtml(innerHtml, styleFlags = { boldClasses: new Set(), italicClasses: new Set() }) {
  const tokenRe = /<[^>]+>|[^<]+/g;
  const tokens = String(innerHtml || "").match(tokenRe) || [];
  const stack = [];
  let out = "";

  for (const tok of tokens) {
    if (!tok.startsWith("<")) {
      const txt = decodeEntities(tok)
        .replace(/[\u00a0\u202f]/g, " ")
        .replace(/\u2019/g, "'")
        .replace(/\s+/g, " ");
      out += escapeHtml(txt);
      continue;
    }

    const closeMatch = tok.match(/^<\/([a-z0-9]+)\s*>$/i);
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      // Fermer la dernière balise ouverte correspondante
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].srcTag === tag) {
          const item = stack.splice(i, 1)[0];
          for (let j = item.emitted.length - 1; j >= 0; j--) {
            out += `</${item.emitted[j]}>`;
          }
          break;
        }
      }
      continue;
    }

    const openMatch = tok.match(/^<([a-z0-9]+)\b([^>]*?)(\/?)>$/i);
    if (!openMatch) continue;
    const tag = openMatch[1].toLowerCase();
    const attrs = openMatch[2] || "";
    const selfClosing = Boolean(openMatch[3]);

    if (tag === "br") {
      out += "<br>";
      continue;
    }
    if (selfClosing) continue;

    const emitted = [];
    if (tag === "b" || tag === "strong") {
      emitted.push("strong");
    } else if (tag === "i" || tag === "em") {
      emitted.push("em");
    } else if (tag === "a") {
      const hrefMatch = attrs.match(/\bhref=(?:"([^"]*)"|'([^']*)')/i);
      const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? "") : "";
      const cleanHref = unwrapGoogleUrl(rawHref);
      if (isSafeUrl(cleanHref)) {
        const isHttp = /^https?:/i.test(cleanHref);
        const extra = isHttp ? ' target="_blank" rel="noopener noreferrer"' : "";
        out += `<a href="${escapeHtml(cleanHref)}"${extra}>`;
        stack.push({ srcTag: "a", emitted: ["a"] });
        continue;
      }
      stack.push({ srcTag: "a", emitted: [] });
      continue;
    } else if (tag === "span") {
      const classMatch = attrs.match(/\bclass=(?:"([^"]*)"|'([^']*)')/i);
      const styleMatch = attrs.match(/\bstyle=(?:"([^"]*)"|'([^']*)')/i);
      const classList = (classMatch ? (classMatch[1] ?? classMatch[2] ?? "") : "").split(/\s+/).filter(Boolean);
      const inlineStyle = styleMatch ? (styleMatch[1] ?? styleMatch[2] ?? "") : "";

      const bold =
        classList.some((c) => styleFlags.boldClasses.has(c)) ||
        /font-weight\s*:\s*(700|800|900|bold)\b/i.test(inlineStyle);
      const italic =
        classList.some((c) => styleFlags.italicClasses.has(c)) ||
        /font-style\s*:\s*italic\b/i.test(inlineStyle);

      if (bold) emitted.push("strong");
      if (italic) emitted.push("em");
    }

    for (const eTag of emitted) out += `<${eTag}>`;
    stack.push({ srcTag: tag, emitted });
  }

  while (stack.length > 0) {
    const item = stack.pop();
    for (let j = item.emitted.length - 1; j >= 0; j--) {
      out += `</${item.emitted[j]}>`;
    }
  }

  return out
    .replace(/<(strong|em)>\s*<\/\1>/g, "")
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "> <")
    .trim();
}

function findClosingTag(html, tagName, afterOpenEnd) {
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const closeRe = new RegExp(`<\\/${tagName}>`, "gi");
  const lower = html.toLowerCase();
  const tagLower = tagName.toLowerCase();

  let depth = 1;
  let pos = afterOpenEnd;

  while (pos < html.length && depth > 0) {
    const nextOpen = lower.indexOf(`<${tagLower}`, pos);
    const nextClose = lower.indexOf(`</${tagLower}>`, pos);
    if (nextClose === -1) return html.length;

    if (nextOpen !== -1 && nextOpen < nextClose) {
      // Vérifier que c'est bien une frontière de nom de balise (<table vs <tbody)
      const afterChar = lower[nextOpen + 1 + tagLower.length] || "";
      if (afterChar === ">" || /\s/.test(afterChar)) {
        depth++;
      }
      pos = nextOpen + 1 + tagLower.length;
    } else {
      depth--;
      if (depth === 0) return nextClose + `</${tagLower}>`.length;
      pos = nextClose + `</${tagLower}>`.length;
    }
  }
  return html.length;
}

function parseCell(cellInnerHtml, styleFlags) {
  const links = [];
  for (const m of cellInnerHtml.matchAll(/\bhref=(?:"([^"]*)"|'([^']*)')/gi)) {
    const href = unwrapGoogleUrl(m[1] ?? m[2] ?? "");
    if (isSafeUrl(href)) links.push(href);
  }

  const pMatches = [...cellInnerHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  // Un saut de ligne dans une cellule (Entrée ou Maj+Entrée) crée une ligne distincte.
  const paragraphs = pMatches
    .flatMap((m) => m[1].split(/<br\s*\/?>/i))
    .map((part) => cleanPlainText(part))
    .filter((txt) => txt.length > 0);

  const text = paragraphs.length > 0
    ? paragraphs.join("\n")
    : cleanPlainText(cellInnerHtml, { preserveNewlines: true });

  const richParagraphs = pMatches
    .map((m) => sanitizeRichInlineHtml(m[1], styleFlags))
    .filter((h) => h.length > 0);

  const richHtml = richParagraphs.length > 0
    ? richParagraphs.join("<br>")
    : sanitizeRichInlineHtml(cellInnerHtml, styleFlags);

  return { text, paragraphs, links, richHtml };
}

function parseTable(tableHtml, styleFlags) {
  const rows = [];
  const rowMatches = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  for (const rm of rowMatches) {
    const cells = [];
    const cellMatches = [...rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)];
    for (const cm of cellMatches) {
      cells.push(parseCell(cm[1], styleFlags));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function parseList(listHtml, styleFlags) {
  const items = [];
  const liMatches = [...listHtml.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)];
  for (const lm of liMatches) {
    const text = cleanPlainText(lm[1]);
    const richHtml = sanitizeRichInlineHtml(lm[1], styleFlags);
    if (text) items.push({ text, richHtml });
  }
  return items;
}

function parseGoogleDocHtml(html) {
  const styleFlags = extractStyleFlags(html);
  const bodyMatch = String(html || "").match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : String(html || "");

  const blocks = [];
  let pos = 0;
  const openTagRe = /<(h[1-6]|p|table|ul|ol)\b[^>]*>/i;

  while (pos < body.length) {
    const m = body.slice(pos).match(openTagRe);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const start = pos + m.index;
    const openEnd = start + m[0].length;
    const end = findClosingTag(body, tag, openEnd);
    const fullBlock = body.slice(start, end);
    const inner = body.slice(openEnd, end - `</${tag}>`.length);
    pos = end;

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = cleanPlainText(inner);
      if (text) blocks.push({ type: "heading", level, text });
    } else if (tag === "p") {
      const text = cleanPlainText(inner);
      if (text) {
        blocks.push({
          type: "paragraph",
          text,
          richHtml: sanitizeRichInlineHtml(inner, styleFlags),
        });
      }
    } else if (tag === "table") {
      const rows = parseTable(fullBlock, styleFlags);
      if (rows.length > 0) blocks.push({ type: "table", rows });
    } else if (tag === "ul" || tag === "ol") {
      const items = parseList(fullBlock, styleFlags);
      if (items.length > 0) blocks.push({ type: "list", ordered: tag === "ol", items });
    }
  }

  return groupByH2(blocks);
}

function groupByH2(blocks) {
  let title = "";
  const introBlocks = [];
  const sections = [];
  let current = null;

  for (const b of blocks) {
    if (b.type === "heading" && b.level === 1 && !title) {
      title = b.text;
      continue;
    }
    if (b.type === "heading" && b.level === 2) {
      current = {
        title: b.text,
        normTitle: normalizeKey(b.text),
        blocks: [],
      };
      sections.push(current);
      continue;
    }
    if (current) current.blocks.push(b);
    else introBlocks.push(b);
  }

  return { title, introBlocks, sections, blocks };
}

function findSection(doc, aliases) {
  const normAliases = aliases.map(normalizeKey);
  return (doc.sections || []).find((s) =>
    normAliases.some((a) => s.normTitle === a || s.normTitle.startsWith(a))
  );
}

function tableToKeyValue(tableBlock) {
  const map = new Map();
  if (!tableBlock || !Array.isArray(tableBlock.rows)) return map;

  for (let i = 0; i < tableBlock.rows.length; i++) {
    const row = tableBlock.rows[i];
    if (row.length < 2) continue;
    const rawKey = row[0].text;
    const norm = normalizeKey(rawKey);
    if (!norm) continue;
    if (i === 0 && /^(champ|cle|parametre|propriete|rubrique)$/i.test(norm)) {
      continue;
    }
    map.set(norm, {
      key: rawKey,
      normKey: norm,
      ...row[1],
    });
  }
  return map;
}

function getField(kvMap, ...aliases) {
  if (!kvMap) return null;
  for (const alias of aliases) {
    const norm = normalizeKey(alias);
    if (kvMap.has(norm)) return kvMap.get(norm);
  }
  return null;
}

function getText(kvMap, ...aliases) {
  const f = getField(kvMap, ...aliases);
  return f ? f.text.trim() : "";
}

function tableToRecords(tableBlock) {
  if (!tableBlock || !Array.isArray(tableBlock.rows) || tableBlock.rows.length < 2) {
    return [];
  }
  const headers = tableBlock.rows[0].map((cell) => normalizeKey(cell.text));
  const records = [];
  for (let i = 1; i < tableBlock.rows.length; i++) {
    const row = tableBlock.rows[i];
    const hasContent = row.some((c) => c.text && c.text.trim() !== "");
    if (!hasContent) continue;
    const rec = {};
    for (let j = 0; j < headers.length; j++) {
      const h = headers[j] || `col_${j}`;
      rec[h] = row[j] || { text: "", paragraphs: [], links: [], richHtml: "" };
    }
    records.push(rec);
  }
  return records;
}

function recordCell(rec, ...aliases) {
  for (const alias of aliases) {
    const exact = normalizeKey(alias);
    if (Object.prototype.hasOwnProperty.call(rec, exact)) {
      return rec[exact];
    }
  }
  for (const alias of aliases) {
    const prefix = normalizeKey(alias);
    const key = Object.keys(rec).find((k) => k.startsWith(prefix));
    if (key) return rec[key];
  }
  return { text: "", paragraphs: [], links: [], richHtml: "" };
}

function groupBlocksByH3(section) {
  if (!section) return [];
  const groups = [];
  let current = null;
  for (const b of section.blocks) {
    if (b.type === "heading" && b.level === 3) {
      current = { title: b.text, normTitle: normalizeKey(b.text), blocks: [] };
      groups.push(current);
    } else if (current) {
      current.blocks.push(b);
    }
  }
  return groups;
}

module.exports = {
  decodeEntities,
  escapeHtml,
  cleanPlainText,
  normalizeKey,
  unwrapGoogleUrl,
  isSafeUrl,
  sanitizeRichInlineHtml,
  parseGoogleDocHtml,
  findSection,
  tableToKeyValue,
  getField,
  getText,
  tableToRecords,
  recordCell,
  groupBlocksByH3,
};
