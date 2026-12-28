"use strict";

const $ = (id) => document.getElementById(id);
const TAGE_IM_VERLAUF = 30;

function el(tag, eigenschaften = {}, ...inhalt) {
  const element = Object.assign(document.createElement(tag), eigenschaften);
  element.append(...inhalt);
  return element;
}

const vergleich = new Intl.Collator("de", { sensitivity: "base", numeric: true });
const kartenZahl = (n) => (n === 1 ? "1 Karte" : `${n} Karten`);

/** Datum in der Zeitzone des Geräts als JJJJ-MM-TT. */
function tagText(datum = new Date()) {
  const zwei = (n) => String(n).padStart(2, "0");
  return `${datum.getFullYear()}-${zwei(datum.getMonth() + 1)}-${zwei(datum.getDate())}`;
}

// ---------------------------------------------------------------------------
// Daten: liegen in der Browser-Datenbank (IndexedDB) und zum Arbeiten im Speicher.
// Thema: {id, name}
// Karte: {id, themaId, vorne, hinten, level, verbessertAm, antworten: [{am, gewusst}]}
// ---------------------------------------------------------------------------
let db;
let themen = [];
let karten = [];
const andereFenster = "BroadcastChannel" in window ? new BroadcastChannel("vokabeltrainer") : null;

function datenbankOeffnen() {
  return new Promise((ok, fehler) => {
    const anfrage = indexedDB.open("vokabeltrainer", 1);
    anfrage.onupgradeneeded = () => {
      anfrage.result.createObjectStore("themen", { keyPath: "id", autoIncrement: true });
      anfrage.result.createObjectStore("karten", { keyPath: "id", autoIncrement: true });
    };
    anfrage.onsuccess = () => ok(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });
}

function transaktion(modus, arbeit) {
  return new Promise((ok, fehler) => {
    const t = db.transaction(["themen", "karten"], modus);
    t.oncomplete = () => ok();
    t.onabort = () => fehler(t.error ?? new Error("Speichern abgebrochen"));
    arbeit(t.objectStore("themen"), t.objectStore("karten"));
  });
}

async function datenLaden() {
  let themenAnfrage, kartenAnfrage;
  await transaktion("readonly", (t, k) => {
    themenAnfrage = t.getAll();
    kartenAnfrage = k.getAll();
  });
  themen = themenAnfrage.result.sort((a, b) => vergleich.compare(a.name, b.name));
  karten = kartenAnfrage.result;
}

/** Speichert alles ganz oder gar nicht und liest danach den neuen Stand ein. */
async function speichern(arbeit) {
  await transaktion("readwrite", arbeit);
  await datenLaden();
  andereFenster?.postMessage("geaendert");
}

const kartenVon = (themaId) => karten.filter((k) => k.themaId === themaId);
const schluessel = (k) => JSON.stringify([k.vorne, k.hinten]);
const gewusstZahl = (k) => k.antworten.filter((a) => a.gewusst).length;
const quoteText = (k) => (k.antworten.length ? `${gewusstZahl(k)} von ${k.antworten.length}` : "noch nie");
const neueKarte = (themaId, { vorne, hinten, level }) =>
  ({ themaId, vorne, hinten, level, verbessertAm: null, antworten: [] });

function themaNamePruefen(eingabe, eigeneId) {
  const name = bereinigen(eingabe);
  if (!name) throw new Error("Bitte gib einen Namen für das Thema ein.");
  if (themen.some((t) => t.id !== eigeneId && t.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Das Thema „${name}“ gibt es schon.`);
  }
  return name;
}

// ---------------------------------------------------------------------------
// Meldungen und Dateien
// ---------------------------------------------------------------------------
/** Zeigt eine Meldung. Mit `frage` gibt es zwei Knöpfe; Ergebnis true = bestätigt. */
function meldung(titel, text, { details = [], frage = "", gefahr = false } = {}) {
  $("meldung-titel").textContent = titel;
  $("meldung-text").textContent = text;
  $("meldung-details").hidden = !details.length;
  $("meldung-details").open = false;
  $("meldung-details").querySelector("pre").textContent = details.join("\n");
  $("meldung-nein").hidden = !frage;
  $("meldung-ja").textContent = frage || "OK";
  $("meldung-ja").className = gefahr ? "gefahr" : "haupt";
  const dialog = $("meldung");
  dialog.returnValue = "";
  dialog.showModal();
  (frage ? $("meldung-nein") : $("meldung-ja")).focus();
  return new Promise((ok) => {
    dialog.addEventListener("close", () => ok(dialog.returnValue === "ja"), { once: true });
  });
}

/** Führt eine Aktion aus und meldet Fehler, statt sie zu verschlucken. */
const sicher = (aktion) => async (...args) => {
  try {
    await aktion(...args);
  } catch (e) {
    console.error(e);
    meldung("Das hat nicht geklappt", `${e.message || e}`);
  }
};

function herunterladen(dateiname, inhalt, typ) {
  const url = URL.createObjectURL(new Blob([inhalt], { type: typ }));
  const link = el("a", { href: url, download: dateiname.replace(/[<>:"/\\|?*]/g, "_") });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function dateiGewaehlt(feld, aktion) {
  feld.addEventListener("change", sicher(async () => {
    const datei = feld.files[0];
    if (!datei) return;
    try {
      await aktion(datei);
    } finally {
      feld.value = ""; // damit dieselbe Datei noch einmal gewählt werden kann
    }
  }));
}

// ---------------------------------------------------------------------------
// Navigation: #/ zeigt die Themen, #/3/liste die Lernliste von Thema 3
// ---------------------------------------------------------------------------
let thema = null;
let reiter = "";

function anzeigen() {
  const [, id, bereich] = location.hash.split("/");
  const gewaehlt = themen.find((t) => t.id === Number(id)) ?? null;
  if (gewaehlt?.id !== thema?.id) abfrageZuruecksetzen();
  thema = gewaehlt;
  reiter = ["liste", "statistik"].includes(bereich) ? bereich : "abfrage";

  $("themen").hidden = Boolean(thema);
  $("arbeit").hidden = !thema;
  document.title = thema ? `${thema.name} – Vokabeltrainer` : "Vokabeltrainer";
  if (!thema) return themenZeigen();

  $("thema-titel").textContent = thema.name;
  for (const link of document.querySelectorAll("nav a")) {
    const aktiv = link.dataset.reiter === reiter;
    link.href = `#/${thema.id}/${link.dataset.reiter}`;
    if (aktiv) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
    $(link.dataset.reiter).hidden = !aktiv;
  }
  ({ abfrage: abfrageZeigen, liste: listeZeigen, statistik: statistikZeigen })[reiter]();
}

window.addEventListener("hashchange", () => {
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  anzeigen();
  scrollTo(0, 0);
});
document.querySelector("nav").addEventListener("click", (e) => {
  const link = e.target.closest("a");
  if (!link) return;
  // Reiterwechsel ersetzt den Verlaufseintrag: „Zurück“ am Tablet führt zur Themenliste.
  e.preventDefault();
  location.replace(link.href);
});

// ---------------------------------------------------------------------------
// Themenauswahl und Sicherung
// ---------------------------------------------------------------------------
function themenZeigen() {
  $("themen-hinweis").textContent = themen.length
    ? "Welches Thema möchtest du lernen?"
    : "Es gibt noch kein Thema. Lege hier dein erstes an.";
  $("themen-liste").replaceChildren(...themen.map((t) => el("li", {},
    el("a", { href: `#/${t.id}/abfrage` },
      el("strong", { textContent: t.name }), el("span", { textContent: kartenZahl(kartenVon(t.id).length) })),
    el("button", { textContent: "Bearbeiten", ariaLabel: `Thema ${t.name} bearbeiten`, onclick: () => themaBearbeiten(t) }))));

  const letzte = localStorage.getItem("letzteSicherung");
  $("sicherung-stand").textContent = letzte
    ? `Letzte Sicherung: ${new Date(letzte).toLocaleDateString("de-DE", { dateStyle: "long" })}`
    : "Letzte Sicherung: noch nie";
  $("sichern").disabled = !themen.length;
}

$("thema-form").addEventListener("submit", sicher(async (e) => {
  e.preventDefault();
  let name;
  try {
    name = themaNamePruefen($("thema-name").value);
  } catch (fehler) {
    $("thema-fehler").textContent = fehler.message;
    return;
  }
  $("thema-fehler").textContent = "";
  // Bittet den Browser, die Daten bei Platzmangel nicht von selbst zu löschen.
  navigator.storage?.persist?.().catch(() => {});
  let anfrage;
  await speichern((t) => { anfrage = t.add({ name }); });
  $("thema-name").value = "";
  location.hash = `#/${anfrage.result}/abfrage`;
}));

let bearbeitetesThema = null;
function themaBearbeiten(t) {
  bearbeitetesThema = t;
  $("umbenennen-name").value = t.name;
  $("umbenennen-fehler").textContent = "";
  $("umbenennen-dialog").showModal();
}
$("umbenennen-schliessen").addEventListener("click", () => $("umbenennen-dialog").close());
$("umbenennen-form").addEventListener("submit", sicher(async (e) => {
  e.preventDefault();
  let name;
  try {
    name = themaNamePruefen($("umbenennen-name").value, bearbeitetesThema.id);
  } catch (fehler) {
    $("umbenennen-fehler").textContent = fehler.message;
    return;
  }
  await speichern((t) => t.put({ ...bearbeitetesThema, name }));
  $("umbenennen-dialog").close();
  anzeigen();
}));
$("thema-loeschen").addEventListener("click", sicher(async () => {
  const { id, name } = bearbeitetesThema;
  const betroffen = kartenVon(id);
  const ja = await meldung("Thema löschen",
    `„${name}“ mit ${kartenZahl(betroffen.length)} samt Lernverlauf endgültig löschen?`,
    { frage: "Löschen", gefahr: true });
  if (!ja) return;
  await speichern((t, k) => {
    t.delete(id);
    for (const karte of betroffen) k.delete(karte.id);
  });
  $("umbenennen-dialog").close();
  anzeigen();
}));

$("sichern").addEventListener("click", () => {
  const inhalt = { programm: "vokabeltrainer", version: 1, themen, karten };
  herunterladen(`vokabeltrainer-sicherung-${tagText()}.json`, JSON.stringify(inhalt), "application/json");
  localStorage.setItem("letzteSicherung", new Date().toISOString());
  themenZeigen();
});

function sicherungPruefen(text) {
  const falsch = new Error("Diese Datei ist keine Sicherung des Vokabeltrainers. CSV-Dateien importierst du in der Lernliste eines Themas.");
  let s;
  try {
    s = JSON.parse(text);
  } catch {
    throw falsch;
  }
  const istText = (w) => typeof w === "string" && w !== "";
  const ids = new Set();
  const gueltig = s?.programm === "vokabeltrainer" && s.version === 1 && Array.isArray(s.themen) && Array.isArray(s.karten)
    && s.themen.every((t) => Number.isInteger(t?.id) && istText(t.name) && ids.add(t.id))
    && s.karten.every((k) => Number.isInteger(k?.id) && ids.has(k.themaId) && istText(k.vorne) && istText(k.hinten)
      && k.level in LEVEL_NAMEN && Array.isArray(k.antworten) && k.antworten.every((a) => istText(a?.am)));
  if (!gueltig) throw falsch;
  return s;
}

$("wiederherstellen").addEventListener("click", () => $("sicherung-datei").click());
dateiGewaehlt($("sicherung-datei"), async (datei) => {
  const s = sicherungPruefen(await datei.text());
  if (themen.length) {
    const ja = await meldung("Sicherung wiederherstellen",
      `Die Sicherung enthält ${s.themen.length} Themen mit ${kartenZahl(s.karten.length)}. `
      + `Sie ersetzt alles, was jetzt in der App ist (${themen.length} Themen mit ${kartenZahl(karten.length)}).`,
      { frage: "Ersetzen", gefahr: true });
    if (!ja) return;
  }
  await speichern((t, k) => {
    t.clear();
    k.clear();
    for (const eintrag of s.themen) t.put(eintrag);
    for (const eintrag of s.karten) k.put(eintrag);
  });
  anzeigen();
  meldung("Sicherung wiederhergestellt", `${s.themen.length} Themen mit ${kartenZahl(s.karten.length)}.`);
});

// ---------------------------------------------------------------------------
// Abfrage
// ---------------------------------------------------------------------------
const abfrage = { karteId: null, vorne: true, offen: false, gewusst: 0, gesamt: 0, gesperrtBis: 0, speichert: false };

function abfrageZuruecksetzen() {
  Object.assign(abfrage, { karteId: null, offen: false, gewusst: 0, gesamt: 0 });
  $("rueckmeldung").textContent = "";
  $("sitzung").textContent = "";
}

function naechsteKarte() {
  const auswahl = kartenVon(thema.id).filter((k) => k.level >= Number($("abfrage-level").value));
  const richtung = $("richtung").value;
  abfrage.karteId = karteZiehen(auswahl, abfrage.karteId)?.id ?? null;
  abfrage.vorne = richtung === "zufall" ? Math.random() < 0.5 : richtung === "vorne";
  abfrage.offen = false;
}

function abfrageZeigen() {
  const passt = (k) => k.id === abfrage.karteId && k.themaId === thema.id && k.level >= Number($("abfrage-level").value);
  if (!karten.some(passt)) naechsteKarte();
  const karte = karten.find((k) => k.id === abfrage.karteId);
  const keineKarten = !kartenVon(thema.id).length;

  $("karteikarte").classList.toggle("antippbar", Boolean(karte) && !abfrage.offen);
  $("karte-seite").textContent = karte ? (abfrage.vorne ? "Vorderseite" : "Rückseite") : "";
  $("karte-level").textContent = karte ? `Level ${karte.level}` : "";
  $("frage").classList.toggle("hinweis", !karte);
  $("frage").textContent = karte ? (abfrage.vorne ? karte.vorne : karte.hinten)
    : keineKarten ? "Noch keine Karten in diesem Thema" : "Keine Karten in diesem Level-Bereich. Gut gemacht!";
  $("loesung").textContent = karte && abfrage.offen ? (abfrage.vorne ? karte.hinten : karte.vorne) : "";
  $("leer-aktionen").hidden = !keineKarten;
  $("antwort-knoepfe").hidden = !karte;
  $("zeigen").hidden = abfrage.offen;
  $("falsch").hidden = $("richtig").hidden = !abfrage.offen;
}

function loesungZeigen() {
  if (abfrage.karteId === null || abfrage.offen) return;
  abfrage.offen = true;
  // Ein versehentliches Doppeltippen soll nicht gleich als Antwort zählen.
  abfrage.gesperrtBis = performance.now() + 350;
  abfrageZeigen();
}

const antworten = sicher(async (gewusst) => {
  if (!abfrage.offen || abfrage.speichert || performance.now() < abfrage.gesperrtBis) return;
  const karte = karten.find((k) => k.id === abfrage.karteId);
  const jetzt = new Date();
  const heute = tagText(jetzt);
  const alt = karte.level;
  const neu = neuesLevel(alt, gewusst, karte.verbessertAm === heute);
  abfrage.speichert = true;
  try {
    await speichern((_, k) => k.put({
      ...karte,
      level: neu,
      verbessertAm: neu < alt ? heute : karte.verbessertAm,
      antworten: [...karte.antworten, { am: `${heute}T${jetzt.toTimeString().slice(0, 8)}`, gewusst }],
    }));
  } finally {
    abfrage.speichert = false;
  }
  abfrage.gesamt += 1;
  abfrage.gewusst += gewusst ? 1 : 0;
  $("rueckmeldung").textContent = "Letzte Karte: " + (neu !== alt ? `Level ${alt} → ${neu}`
    : gewusst && alt > BESTES_LEVEL ? `bleibt auf Level ${alt}, heute schon verbessert`
    : `bleibt auf Level ${alt}`);
  $("sitzung").textContent = `Diese Sitzung: ${abfrage.gewusst} von ${abfrage.gesamt} gewusst`;
  if (!thema) return;
  naechsteKarte();
  anzeigen();
});

$("zeigen").addEventListener("click", loesungZeigen);
$("karteikarte").addEventListener("click", loesungZeigen);
$("richtig").addEventListener("click", () => antworten(true));
$("falsch").addEventListener("click", () => antworten(false));
$("richtung").addEventListener("change", () => {
  localStorage.setItem("richtung", $("richtung").value);
  naechsteKarte();
  abfrageZeigen();
});
$("abfrage-level").addEventListener("change", () => {
  naechsteKarte();
  abfrageZeigen();
});
document.addEventListener("keydown", (e) => {
  if (!thema || reiter !== "abfrage" || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (document.querySelector("dialog[open]") || e.target.closest("select, input, a")) return;
  const taste = e.key.toLowerCase();
  if (taste === " " && !abfrage.offen && abfrage.karteId !== null) {
    e.preventDefault();
    loesungZeigen();
  } else if (taste === "g") antworten(true);
  else if (taste === "n") antworten(false);
});

// ---------------------------------------------------------------------------
// Lernliste
// ---------------------------------------------------------------------------
const sortierung = { nach: "level", richtung: -1 };
const sortierer = {
  level: (a, b) => a.level - b.level,
  vorne: (a, b) => vergleich.compare(a.vorne, b.vorne),
  hinten: (a, b) => vergleich.compare(a.hinten, b.hinten),
  quote: (a, b) => trefferAnteil(a) - trefferAnteil(b),
};
const trefferAnteil = (k) => (k.antworten.length ? gewusstZahl(k) / k.antworten.length : -1);

function kartenZeile(karte) {
  const zeile = el("tr", { tabIndex: 0, onclick: () => karteBearbeiten(karte.id) },
    el("td", {}, el("span", { className: "level", textContent: karte.level })),
    el("td", { dir: "auto", textContent: karte.vorne }),
    el("td", { dir: "auto", textContent: karte.hinten }),
    el("td", { textContent: quoteText(karte) }));
  zeile.onkeydown = (e) => { if (e.key === "Enter") karteBearbeiten(karte.id); };
  return zeile;
}

function listeZeigen() {
  const suche = bereinigen($("suche").value).toLowerCase();
  const auswahl = kartenVon(thema.id)
    .filter((k) => k.level >= Number($("liste-level").value))
    .filter((k) => k.vorne.toLowerCase().includes(suche) || k.hinten.toLowerCase().includes(suche))
    .sort((a, b) => sortierung.richtung * sortierer[sortierung.nach](a, b));
  $("liste-karten").replaceChildren(...auswahl.map(kartenZeile));
  $("liste-anzahl").textContent = kartenZahl(auswahl.length);
  $("exportieren").disabled = !kartenVon(thema.id).length;
  for (const kopf of document.querySelectorAll("th[data-sortierung]")) {
    if (kopf.dataset.sortierung === sortierung.nach) kopf.ariaSort = sortierung.richtung > 0 ? "ascending" : "descending";
    else kopf.removeAttribute("aria-sort");
  }
}

$("liste-level").addEventListener("change", listeZeigen);
$("suche").addEventListener("input", listeZeigen);
for (const kopf of document.querySelectorAll("th[data-sortierung]")) {
  kopf.addEventListener("click", () => {
    const nach = kopf.dataset.sortierung;
    sortierung.richtung = sortierung.nach === nach ? -sortierung.richtung : nach === "level" ? -1 : 1;
    sortierung.nach = nach;
    listeZeigen();
  });
}

let bearbeiteteKarte = null;
function kartenDialogOeffnen(karte) {
  bearbeiteteKarte = karte;
  $("karten-titel").textContent = karte ? "Karte bearbeiten" : "Neue Karten eingeben";
  $("karte-vorne").value = karte?.vorne ?? "";
  $("karte-hinten").value = karte?.hinten ?? "";
  $("karte-level-feld").value = karte?.level ?? SCHLECHTESTES_LEVEL;
  $("karten-status").textContent = "";
  $("karte-loeschen").hidden = !karte;
  $("karten-schliessen").textContent = karte ? "Abbrechen" : "Schließen";
  $("karten-dialog").showModal();
}
const karteBearbeiten = (id) => kartenDialogOeffnen(karten.find((k) => k.id === id));

$("karten-schliessen").addEventListener("click", () => $("karten-dialog").close());
$("karten-form").addEventListener("submit", sicher(async (e) => {
  e.preventDefault();
  const eingabe = {
    vorne: bereinigen($("karte-vorne").value),
    hinten: bereinigen($("karte-hinten").value),
    level: Number($("karte-level-feld").value),
  };
  if (!eingabe.vorne || !eingabe.hinten) {
    $("karten-status").textContent = "Bitte fülle Vorder- und Rückseite aus.";
    return;
  }
  if (kartenVon(thema.id).some((k) => k.id !== bearbeiteteKarte?.id && schluessel(k) === schluessel(eingabe))) {
    $("karten-status").textContent = "Diese Karte gibt es im Thema schon.";
    return;
  }
  if (bearbeiteteKarte) {
    await speichern((_, k) => k.put({ ...bearbeiteteKarte, ...eingabe }));
    $("karten-dialog").close();
  } else {
    await speichern((_, k) => k.add(neueKarte(thema.id, eingabe)));
    // Dialog offen lassen, damit sich mehrere Karten zügig eingeben lassen.
    $("karten-status").textContent = `Gespeichert: ${eingabe.vorne} – ${eingabe.hinten}`;
    $("karte-vorne").value = $("karte-hinten").value = "";
    $("karte-level-feld").value = SCHLECHTESTES_LEVEL;
    $("karte-vorne").focus();
  }
  anzeigen();
}));
$("karte-loeschen").addEventListener("click", sicher(async () => {
  const { id, vorne, hinten } = bearbeiteteKarte;
  const ja = await meldung("Karte löschen", `„${vorne} – ${hinten}“ samt Lernverlauf endgültig löschen?`,
    { frage: "Löschen", gefahr: true });
  if (!ja) return;
  await speichern((_, k) => k.delete(id));
  $("karten-dialog").close();
  anzeigen();
}));

for (const knopf of document.querySelectorAll("[data-aktion=neue-karte]")) {
  knopf.addEventListener("click", () => kartenDialogOeffnen(null));
}
for (const knopf of document.querySelectorAll("[data-aktion=importieren]")) {
  knopf.addEventListener("click", () => $("csv-datei").click());
}
dateiGewaehlt($("csv-datei"), async (datei) => {
  const { karten: gelesen, fehler } = csvLesen(csvTextLesen(await datei.arrayBuffer()));
  const vorhanden = new Set(kartenVon(thema.id).map(schluessel));
  const neu = gelesen.filter((k) => !vorhanden.has(schluessel(k)) && vorhanden.add(schluessel(k)));
  await speichern((_, k) => { for (const karte of neu) k.add(neueKarte(thema.id, karte)); });
  anzeigen();
  meldung("Import",
    `Neu: ${neu.length}\nÜbersprungen, weil schon vorhanden: ${gelesen.length - neu.length}\nFehlerhafte Zeilen: ${fehler.length}`,
    { details: fehler });
});
$("exportieren").addEventListener("click", () => {
  herunterladen(`${thema.name}.csv`, csvSchreiben(kartenVon(thema.id)), "text/csv;charset=utf-8");
});

// ---------------------------------------------------------------------------
// Statistik
// ---------------------------------------------------------------------------
function statistikZeigen() {
  const eigene = kartenVon(thema.id);
  const alleAntworten = eigene.flatMap((k) => k.antworten);
  const proTag = new Map();
  for (const { am, gewusst } of alleAntworten) {
    const tag = proTag.get(am.slice(0, 10)) ?? { gewusst: 0, gesamt: 0 };
    tag.gesamt += 1;
    tag.gewusst += gewusst ? 1 : 0;
    proTag.set(am.slice(0, 10), tag);
  }
  const prozent = (teil, ganzes) => `${Math.round((100 * teil) / ganzes)} %`;

  const schnitt = eigene.reduce((s, k) => s + k.level, 0) / eigene.length;
  const kennzahlen = {
    "Karten": eigene.length,
    "Notendurchschnitt": eigene.length ? schnitt.toFixed(1).replace(".", ",") : "–",
    "Trefferquote": alleAntworten.length
      ? prozent(alleAntworten.filter((a) => a.gewusst).length, alleAntworten.length) : "–",
    "Heute abgefragt": proTag.get(tagText())?.gesamt ?? 0,
  };
  $("kennzahlen").replaceChildren(...Object.entries(kennzahlen).map(([name, wert]) =>
    el("div", {}, el("dt", { textContent: name }), el("dd", { textContent: wert }))));

  const level = Object.keys(LEVEL_NAMEN).map(Number);
  const mengen = level.map((l) => eigene.filter((k) => k.level === l).length);
  const groesste = Math.max(...mengen, 1);
  $("level-diagramm").replaceChildren(...level.map((l, i) => {
    const balken = el("div", { className: "balken" });
    balken.style.height = `${(100 * mengen[i]) / groesste}%`;
    return el("div", { className: "saeule" },
      el("div", { className: "flaeche" }, el("span", { className: "wert", textContent: mengen[i] }), balken),
      el("span", { className: "achse" }, el("b", { textContent: l }), el("span", { textContent: LEVEL_NAMEN[l] })));
  }));

  const hinweis = $("verlauf-hinweis");
  hinweis.textContent = proTag.size ? "Volle Höhe = 100 %. Tippe auf einen Tag für die genauen Zahlen." : "Noch nichts abgefragt.";
  const heute = new Date();
  $("verlauf-diagramm").replaceChildren(...Array.from({ length: TAGE_IM_VERLAUF }, (_, i) => {
    const abstand = TAGE_IM_VERLAUF - 1 - i;
    const datum = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() - abstand);
    const name = `${datum.getDate()}.${datum.getMonth() + 1}.`;
    const tag = proTag.get(tagText(datum));
    const text = tag ? `${name} ${tag.gewusst} von ${tag.gesamt} gewusst (${prozent(tag.gewusst, tag.gesamt)})` : `${name} nichts abgefragt`;
    const flaeche = el("div", { className: "flaeche" });
    if (tag) {
      const balken = el("div", { className: "balken" });
      balken.style.height = `max(2px, ${(100 * tag.gewusst) / tag.gesamt}%)`;
      flaeche.append(balken);
    }
    const zeigen = () => { hinweis.textContent = text; };
    return el("button", { className: "saeule", ariaLabel: text, onclick: zeigen, onpointerenter: zeigen, onfocus: zeigen },
      flaeche, el("span", { className: "achse", textContent: abstand === 0 ? "heute" : abstand % 7 === 0 ? name : "" }));
  }));

  const fehlerZahl = (k) => k.antworten.length - gewusstZahl(k);
  const schwierige = eigene.filter((k) => fehlerZahl(k) > 0)
    .sort((a, b) => fehlerZahl(b) - fehlerZahl(a) || trefferAnteil(a) - trefferAnteil(b)).slice(0, 10);
  $("schwierige").hidden = !schwierige.length;
  $("schwierige-karten").replaceChildren(...schwierige.map(kartenZeile));
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function start() {
  for (const auswahl of document.querySelectorAll(".level-auswahl")) {
    auswahl.append(new Option("alle Level", 1));
    for (let l = 2; l <= 5; l++) auswahl.append(new Option(`ab Level ${l}`, l));
    auswahl.append(new Option("nur Level 6", 6));
  }
  for (const [l, name] of Object.entries(LEVEL_NAMEN)) $("karte-level-feld").append(new Option(`${l} (${name})`, l));
  $("richtung").value = localStorage.getItem("richtung") ?? "vorne";

  // Der Service Worker legt die Programmdateien ab, damit die App offline startet.
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    // update() sucht bei jedem Start nach einer neuen Version; sie gilt ab dem nächsten Start.
    navigator.serviceWorker.register("sw.js").then((r) => navigator.onLine && r.update()).catch(console.warn);
  }
  try {
    db = await datenbankOeffnen();
    db.onversionchange = () => db.close();
    await datenLaden();
  } catch (e) {
    console.error(e);
    meldung("Vokabeltrainer", "Der Browser lässt das Speichern von Karten nicht zu. Falls du im privaten Modus bist, öffne die App in einem normalen Fenster.");
    return;
  }
  if (andereFenster) andereFenster.onmessage = sicher(async () => {
    await datenLaden();
    anzeigen();
  });
  anzeigen();
}
start();
