"use strict";
// Hält die Programmdateien für den Offline-Betrieb bereit. Deine Karten liegen nicht hier.
// Nach jeder Änderung an einer Programmdatei die Version erhöhen, sonst bleibt die alte aktiv.
const VERSION = "vokabeltrainer-1";
const DATEIEN = [
  "./", "index.html", "style.css", "lernlogik.js", "app.js", "manifest.json", "icon-192.png", "icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((ablage) => ablage.addAll(DATEIEN.map((datei) => new Request(datei, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((namen) => Promise.all(namen
      .filter((name) => name.startsWith("vokabeltrainer-") && name !== VERSION)
      .map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(VERSION)
    .then((ablage) => ablage.match(e.request, { ignoreSearch: true }))
    .then((treffer) => treffer ?? fetch(e.request)));
});
