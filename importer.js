(function (global) {
  "use strict";

  const fields = [
    { key: "name", label: "Nom complet", required: true, aliases: ["nom", "nom complet", "name", "full name", "contact", "contact name", "prospect", "prénom", "prénom et nom"] },
    { key: "company", label: "Société", aliases: ["société", "societe", "company", "entreprise", "organisation", "organization", "business"] },
    { key: "role", label: "Fonction", aliases: ["fonction", "poste", "role", "job title", "title", "position"] },
    { key: "phone", label: "Téléphone", aliases: ["téléphone", "telephone", "phone", "mobile", "portable", "gsm", "numéro de téléphone"] },
    { key: "email", label: "E-mail", aliases: ["email", "e-mail", "mail", "adresse email", "adresse e-mail", "email address"] },
    { key: "status", label: "Statut", aliases: ["statut", "status", "étape", "etape", "stage"] },
    { key: "source", label: "Source", aliases: ["source", "origine", "provenance", "canal", "channel"] },
    { key: "value", label: "Valeur estimée", aliases: ["valeur", "valeur estimée", "montant", "value", "budget", "chiffre d'affaires"] },
    { key: "notes", label: "Notes", aliases: ["notes", "note", "commentaires", "commentaire", "description", "remarks", "remarques"] }
  ];

  const statuses = ["Nouveau", "Contacté", "Qualifié", "Proposition", "Négociation", "Gagné", "Perdu"];
  const sources = ["Prospection directe", "Référence", "LinkedIn", "Salon / événement", "Site web", "Autre"];
  const maxFileSize = 10 * 1024 * 1024;
  const maxRows = 5000;

  function normalizeText(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  }

  function normalizeHeader(value) {
    return normalizeText(value).replace(/[^a-z0-9]+/g, " ").trim();
  }

  function exactField(header) {
    const candidate = normalizeHeader(header);
    if (!candidate) return null;
    return fields.find((field) => field.aliases.some((alias) => normalizeHeader(alias) === candidate)) || null;
  }

  function fieldForHeader(header) {
    const exact = exactField(header);
    if (exact) return exact;
    const candidate = normalizeHeader(header);
    let bestField = null;
    let bestAliasLength = 0;
    fields.forEach((field) => field.aliases.forEach((alias) => {
      const aliasText = normalizeHeader(alias);
      if (aliasText.length > 2 && candidate.includes(aliasText) && aliasText.length > bestAliasLength) {
        bestField = field;
        bestAliasLength = aliasText.length;
      }
    }));
    return bestField;
  }

  function detectMapping(headers) {
    const mapping = {};
    const usedFields = new Set();
    const usedHeaders = new Set();

    headers.forEach((header, index) => {
      const field = exactField(header);
      if (field && !usedFields.has(field.key)) {
        mapping[field.key] = index;
        usedFields.add(field.key);
        usedHeaders.add(index);
      }
    });

    headers.forEach((header, index) => {
      if (usedHeaders.has(index)) return;
      const field = fields.find((item) => !usedFields.has(item.key) && fieldForHeader(header)?.key === item.key);
      if (field) {
        mapping[field.key] = index;
        usedFields.add(field.key);
      }
    });

    return mapping;
  }

  function normalizeTable(rows) {
    if (!Array.isArray(rows)) throw new Error("Le contenu du fichier est illisible.");
    const cleanRows = rows
      .map((row) => Array.isArray(row) ? row.map((cell) => cell == null ? "" : String(cell).trim()) : [])
      .filter((row) => row.some((cell) => cell !== ""));
    if (!cleanRows.length) throw new Error("Le fichier ne contient aucune donnée.");

    let headerIndex = 0;
    for (let index = 0; index < Math.min(cleanRows.length, 5); index += 1) {
      if (cleanRows[index].some((cell) => fieldForHeader(cell))) {
        headerIndex = index;
        break;
      }
    }

    const headerRow = cleanRows[headerIndex];
    const columnCount = Math.max(...cleanRows.map((row) => row.length));
    const headers = Array.from({ length: columnCount }, (_, index) => headerRow[index] || `Colonne ${index + 1}`);
    const dataRows = cleanRows.slice(headerIndex + 1).map((row) => Array.from({ length: columnCount }, (_, index) => row[index] || ""));
    if (!dataRows.length) throw new Error("Aucune ligne de prospects n’a été trouvée après les en-têtes.");
    if (dataRows.length > maxRows) throw new Error(`Le maximum est de ${maxRows} prospects par import.`);
    return { headers, rows: dataRows };
  }

  function workbookToTable(workbook) {
    if (!global.XLSX) throw new Error("Le lecteur de fichiers Excel n’a pas pu être chargé.");
    if (!workbook?.SheetNames?.length) throw new Error("Le classeur ne contient aucune feuille.");
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false, blankrows: false });
    return normalizeTable(rows);
  }

  function parseJsonImport(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("Le fichier JSON est invalide.");
    }
    const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.contacts) ? parsed.contacts : Array.isArray(parsed?.data) ? parsed.data : null;
    if (!records?.length) throw new Error("Le JSON doit contenir un tableau de prospects ou une propriété contacts.");
    if (!records.every((record) => record && typeof record === "object" && !Array.isArray(record))) {
      throw new Error("Chaque ligne JSON doit être un objet de prospect.");
    }
    const headers = [];
    records.forEach((record) => Object.keys(record).forEach((key) => {
      if (!headers.includes(key)) headers.push(key);
    }));
    const rows = records.map((record) => headers.map((header) => {
      const value = record[header];
      if (value == null) return "";
      return typeof value === "object" ? JSON.stringify(value) : String(value);
    }));
    return normalizeTable([headers, ...rows]);
  }

  function parseDelimitedText(text) {
    if (!global.XLSX) throw new Error("Le lecteur de fichiers CSV n’a pas pu être chargé.");
    try {
      return workbookToTable(global.XLSX.read(String(text), { type: "string" }));
    } catch (error) {
      if (error.message?.startsWith("Le classeur") || error.message?.startsWith("Le fichier") || error.message?.startsWith("Aucune ligne") || error.message?.startsWith("Le maximum")) throw error;
      throw new Error("Le contenu CSV ou tableur est illisible.");
    }
  }

  function readFile(file, method, encoding) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Impossible de lire le fichier sélectionné."));
      if (encoding) reader[method](file, encoding);
      else reader[method](file);
    });
  }

  function decodeDelimitedData(data) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch (error) {
      return new TextDecoder("windows-1252").decode(data);
    }
  }

  async function parseImportFile(file) {
    if (!file) throw new Error("Sélectionnez un fichier à importer.");
    if (file.size > maxFileSize) throw new Error("Le fichier ne doit pas dépasser 10 Mo.");
    const extension = file.name.split(".").pop().toLowerCase();
    if (extension === "json") return parseJsonImport(await readFile(file, "readAsText", "UTF-8"));
    if (!["xlsx", "xls", "ods", "csv", "tsv"].includes(extension)) {
      throw new Error("Formats acceptés : XLSX, XLS, ODS, CSV, TSV et JSON.");
    }
    if (!global.XLSX) throw new Error("Le lecteur de fichiers Excel n’a pas pu être chargé.");
    const data = await readFile(file, "readAsArrayBuffer");
    if (extension === "csv" || extension === "tsv") {
      return parseDelimitedText(decodeDelimitedData(data));
    }
    return workbookToTable(global.XLSX.read(data, { type: "array", cellDates: true }));
  }

  function googleSheetExportUrl(value) {
    let url;
    try {
      url = new URL(String(value).trim());
    } catch (error) {
      throw new Error("Collez un lien Google Sheets valide.");
    }
    if (!["docs.google.com", "drive.google.com"].includes(url.hostname)) {
      throw new Error("Le lien doit appartenir à Google Sheets.");
    }
    const gid = url.searchParams.get("gid") || url.hash.match(/(?:^#|&)gid=(\d+)/)?.[1] || "0";
    const published = url.pathname.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (published) {
      return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv&gid=${encodeURIComponent(gid)}`;
    }
    const match = url.pathname.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    if (!match) throw new Error("Ce lien ne pointe pas vers une feuille Google Sheets.");
    return `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  }

  async function fetchGoogleSheet(value) {
    const exportUrl = googleSheetExportUrl(value);
    let response;
    try {
      response = await global.fetch(exportUrl, { headers: { Accept: "text/csv" } });
    } catch (error) {
      throw new Error("Impossible de contacter Google Sheets. Vérifiez votre connexion ou téléchargez la feuille en CSV.");
    }
    if (!response.ok) throw new Error("Google Sheets a refusé la lecture. Rendez la feuille publique ou téléchargez-la en CSV.");
    const csv = await response.text();
    if (/^\s*<!doctype/i.test(csv) || /<html[\s>]/i.test(csv)) {
      throw new Error("La feuille Google Sheets doit être publique en lecture, ou téléchargez-la en CSV.");
    }
    try {
      return parseDelimitedText(csv);
    } catch (error) {
      throw new Error("Le contenu de Google Sheets est illisible. Vérifiez que la première ligne contient les en-têtes.");
    }
  }

  function canonicalValue(value, choices, fallback) {
    const match = choices.find((choice) => normalizeText(choice) === normalizeText(value));
    return match || fallback;
  }

  function importNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : 0;
    let cleaned = String(value ?? "").replace(/[^0-9,.-]/g, "");
    if (!cleaned) return 0;
    if (cleaned.includes(",") && cleaned.includes(".")) {
      if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) cleaned = cleaned.replace(/\./g, "").replace(",", ".");
      else cleaned = cleaned.replace(/,/g, "");
    } else if (cleaned.includes(",")) {
      cleaned = cleaned.replace(",", ".");
    } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, "");
    }
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  function contactKey(contact) {
    const email = normalizeText(contact.email).replace(/\s/g, "");
    if (email) return `email:${email}`;
    const phone = String(contact.phone || "").replace(/\D/g, "");
    if (phone) return `phone:${phone}`;
    return `name:${normalizeText(contact.name)}|company:${normalizeText(contact.company)}`;
  }

  function rowsToContacts(table, mapping, existingContacts, options = {}) {
    if (mapping?.name === undefined || mapping?.name === null || mapping.name === "") {
      throw new Error("Sélectionnez la colonne correspondant au nom complet.");
    }
    const existingKeys = new Set((existingContacts || []).map(contactKey));
    const duplicateMode = options.duplicateMode || "skip";
    const seenKeys = new Set();
    const contacts = [];
    let duplicates = 0;
    let invalid = 0;
    const now = new Date().toISOString();

    table.rows.forEach((row) => {
      const record = {};
      fields.forEach((field) => {
        const index = mapping[field.key];
        record[field.key] = index === undefined || index === null || index === "" ? "" : String(row[Number(index)] ?? "").trim();
      });
      if (!record.name || (record.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email))) {
        invalid += 1;
        return;
      }
      const contact = {
        name: record.name,
        company: record.company,
        role: record.role,
        phone: record.phone,
        email: record.email,
        status: canonicalValue(record.status, statuses, "Nouveau"),
        source: canonicalValue(record.source, sources, "Autre"),
        value: importNumber(record.value),
        notes: record.notes,
        createdAt: now,
        updatedAt: now
      };
      const key = contactKey(contact);
      if (duplicateMode === "skip" && (existingKeys.has(key) || seenKeys.has(key))) {
        duplicates += 1;
        return;
      }
      contacts.push(contact);
      seenKeys.add(key);
    });

    return { contacts, duplicates, invalid, total: table.rows.length };
  }

  global.CRMImport = {
    fields,
    maxFileSize,
    maxRows,
    detectMapping,
    normalizeTable,
    workbookToTable,
    parseJsonImport,
    parseDelimitedText,
    parseImportFile,
    googleSheetExportUrl,
    fetchGoogleSheet,
    rowsToContacts,
    contactKey
  };
})(typeof window !== "undefined" ? window : globalThis);
