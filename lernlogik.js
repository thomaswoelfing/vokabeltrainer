"use strict";
// Lernregeln und CSV-Format. Gleich wie im Python-Programm vokabeltrainer.py.

// Level entsprechen deutschen Schulnoten: 1 = sitzt, 6 = neu oder unbekannt.
const BESTES_LEVEL = 1;
const SCHLECHTESTES_LEVEL = 6;
const STUFEN_BEI_FEHLER = 2;
const LEVEL_NAMEN = {
  1: "sehr gut", 2: "gut", 3: "befriedigend", 4: "ausreichend", 5: "mangelhaft", 6: "ungenügend / neu",
};

/** Gewusst: eine Note besser, höchstens einmal pro Tag. Sonst: zwei Noten schlechter. */
function neuesLevel(level, gewusst, heuteSchonVerbessert) {
  if (!gewusst) return Math.min(SCHLECHTESTES_LEVEL, level + STUFEN_BEI_FEHLER);
  if (heuteSchonVerbessert) return level;
  return Math.max(BESTES_LEVEL, level - 1);
}

/** Jede bessere Note halbiert die Chance: Level 6 zählt 32, Level 1 zählt 1. */
function gewicht(level) {
  return 2 ** (level - 1);
}

/** Zieht zufällig eine Karte; schlechtere Level kommen häufiger dran. */
function karteZiehen(karten, letzteId, zufall = Math.random) {
  const auswahl = karten.length > 1 ? karten.filter((k) => k.id !== letzteId) : karten;
  let rest = zufall() * auswahl.reduce((summe, k) => summe + gewicht(k.level), 0);
  for (const karte of auswahl) {
    rest -= gewicht(karte.level);
    if (rest < 0) return karte;
  }
  return auswahl[auswahl.length - 1] ?? null;
}

/** Entfernt überflüssige Leerzeichen und vereinheitlicht die Zeichendarstellung. */
function bereinigen(text) {
  return text.normalize("NFC").split(/\s+/).filter(Boolean).join(" ");
}

/** Liest UTF-8, UTF-16 (mit Kennung) oder die übliche Windows-Kodierung. */
function csvTextLesen(puffer) {
  const daten = new Uint8Array(puffer);
  if (daten[0] === 0xff && daten[1] === 0xfe) return new TextDecoder("utf-16le").decode(daten);
  if (daten[0] === 0xfe && daten[1] === 0xff) return new TextDecoder("utf-16be").decode(daten);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(daten);
  } catch {
    return new TextDecoder("windows-1252").decode(daten);
  }
}

/** Trennt an Semikolons und beachtet Anführungszeichen. */
function csvTeilen(zeile) {
  const teile = [];
  let rest = zeile;
  for (;;) {
    const treffer = /^"((?:[^"]|"")*)"(?=;|$)/.exec(rest);
    // Einzelne Anführungszeichen mitten im Text gelten als normaler Text.
    if (!treffer && rest.startsWith('"')) return zeile.split(";");
    const roh = treffer ? treffer[0] : /^[^;]*/.exec(rest)[0];
    teile.push(treffer ? treffer[1].replaceAll('""', '"') : roh);
    if (roh.length === rest.length) return teile;
    rest = rest.slice(roh.length + 1);
  }
}

/** Zerlegt eine Zeile in {level, vorne, hinten} oder wirft einen Fehler. */
function csvZeileLesen(zeile) {
  const teile = csvTeilen(zeile).map(bereinigen);
  const istLevel = (text) => /^[1-6]$/.test(text);

  // Manche Programme hängen leere Spalten an.
  while (teile.length > 3 && !teile.at(-1)) teile.pop();
  if (teile.length === 3 && !teile[2] && !istLevel(teile[0])) teile.pop();

  if (teile.length === 2) teile.unshift(String(SCHLECHTESTES_LEVEL));
  if (teile.length < 3) throw new Error("kein Semikolon gefunden");
  if (teile.length > 3) throw new Error("zu viele Semikolons");
  if (!istLevel(teile[0])) throw new Error(`Level „${teile[0]}“ ist keine Zahl von 1 bis 6`);
  if (!teile[1] || !teile[2]) throw new Error("Vorder- oder Rückseite ist leer");
  return { level: Number(teile[0]), vorne: teile[1], hinten: teile[2] };
}

function istKopfzeile(zeile) {
  const text = zeile.split(";").map((t) => t.replace(/^[ "]+|[ "]+$/g, "").toLowerCase()).join(";");
  return text === "vorderseite;rückseite" || text === "level;vorderseite;rückseite";
}

/** Liefert {karten, fehler} für den ganzen Dateiinhalt. */
function csvLesen(text) {
  const karten = [];
  const fehler = [];
  text.split(/\r\n|\r|\n/).forEach((zeile, i) => {
    if (!/[^ \t;]/.test(zeile) || (i === 0 && istKopfzeile(zeile))) return;
    try {
      karten.push(csvZeileLesen(zeile));
    } catch (e) {
      fehler.push(`Zeile ${i + 1}: ${e.message}`);
    }
  });
  return { karten, fehler };
}

function csvSchreiben(karten) {
  const feld = (text) => (/[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  // Die Kennung am Anfang sorgt dafür, dass auch Excel die Umlaute richtig anzeigt.
  return "\ufeff" + karten.map((k) => `${k.level};${feld(k.vorne)};${feld(k.hinten)}\r\n`).join("");
}
