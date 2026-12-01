# Ascendia

Vom Einzelnen zur Superintelligenz: ein Zivilisations-Strategiespiel, das komplett im Browser läuft.

**Spielen:** https://markusbinder22-star.github.io/ascendia/

## Stand: Phase 1 – Vom Einzelnen zum Stamm (v0.4)

- Du startest als einzelne Figur mit **Hunger, Durst, Wärme und Kraft**. Nachts wird geschlafen, bei Kälte gewärmt.
- **Tätigkeiten:** Beeren/Nüsse sammeln, jagen (Hase, Hirsch, Wildschwein: Fleisch und Felle), fischen, Wasser holen,
  Holz fällen (Bäume verschwinden und wachsen nach einem Jahr nach), Steine und Fasern sammeln. Gesammeltes wird ins Lager getragen.
- **Bauen** über ein Baumenü mit Bild, Name und Kosten (fehlendes Material rot): Feuerstelle, Laubhütte, Hütte,
  Vorratsgrube, Wasserschläuche, Trockengestell, Dornenhecke. Baustellen werden von deinen Leuten gebaut.
- **Attraktivität** (Nahrung, Wasser, Unterkunft, Sicherheit, Feuer, je 0–20). Ab 45 kommen **Wanderer**; sie bleiben nur,
  wenn genug Nahrung für alle für 3 Tage da ist (im Winter auch ein Schlafplatz). Unzufriedene ziehen wieder weg.
- **Arbeitsteilung:** jeder Person eine Aufgabe geben oder „Selbstständig“ lassen (macht, was am meisten fehlt).
- Ab 2 Personen **Sippe**, ab 5 Personen, die 10 Tage am Stück gut versorgt sind, **Stamm** (Meilenstein-Speicherstand).
- Tag und Nacht mit Feuerschein, Wetter (Regen, Unwetter, Schnee), Temperatur je Jahreszeit, Höhe und Gelände,
  Herbstlaub und Schneedecke im Winter, Vorräte verderben (Vorratsgrube und Trockengestell bremsen das).
- **Schwierigkeit** Leicht / Normal / Schwer: beim Erschaffen wählbar und jederzeit oben in der Leiste änderbar
  (Startvorrat, Beerenbüsche am Lager, Hunger/Durst, Ertrag, Kälte, Verderb, Füchse).
- Ein Spieltag dauert bei normaler Geschwindigkeit 80 Sekunden. Aufträge in der Nacht werden noch ein paar Stunden ausgeführt,
  nur bei echter Erschöpfung wird zuerst geschlafen (mit Hinweis).
- Kurze Tipps, wenn etwas fehlt. Alte Spielstände aus Phase 0 werden automatisch übernommen.
- Spieldaten (Kosten, Werte, Texte) in `data/phase1.json`, ohne Code änderbar.

### Phase 0 – Fundament

- Prozedural generierte isometrische Welt (Seed: gleiche Seed = gleiche Welt), 3 Kartengrößen
- Weiche Hügel und Täler, Bodenstruktur pro Pixel, natürlich ausgefranste Geländegrenzen, bewegtes Wasser mit Küstenschaum,
  Grafikstufe Hoch/Einfach im Menü, Küsten, Flüsse, Seen und 17 Biome
- Kamera: Ziehen, Mausrad/Pinch-Zoom, WASD/Pfeiltasten, Minimap zum Springen
- Speichern im Browser (IndexedDB): eigene Spielstände mit Name und Vorschaubild,
  10 rotierende Autosaves (alle 10 Spieltage), Meilenstein-Saves, die nie überschrieben werden
- Export/Import als `.json` oder komprimiert `.json.gz`, versionierte Spielstände mit Migration

## Bedienung

| Eingabe | Wirkung |
|---|---|
| Klick auf Person | auswählen (Leute-Leiste links) |
| Klick auf Feld | Feld ansehen, Tätigkeiten für die ausgewählte Person |
| Rechtsklick auf Feld / Tier | ausgewählte Person arbeitet dort / jagt das Tier |
| B | Baumenü |
| Maus ziehen / WASD / Pfeile | Karte bewegen |
| Mausrad, + / - | Zoom |
| Leertaste | Pause an/aus |
| 1 / 2 / 3 | Geschwindigkeit |
| F5 | Schnellspeichern |
| F9 | Spielstände |
| Esc | Bauen abbrechen / Fenster schließen |

## Aufbau

Kein Build-Schritt, keine Installation. Alles sind statische Dateien, die GitHub Pages ausliefert.

```
index.html            Oberfläche
css/style.css         Aussehen
js/main.js            UI: verbindet Simulation, Grafik, Speichern
js/sim.worker.js      Simulation im Web Worker (kennt keine Grafik)
js/game.js            Spiellogik Phase 1: Figuren, Bedürfnisse, Arbeit, Gebäude, Wanderer
js/path.js            Wegfindung (A*)
js/art.js             Prozedurale Grafiken: Bäume, Felsen, Figuren, Tiere, Gebäude, Feuer, Wetter
js/worldgen.js        Weltgenerierung (Noise, Biome, Flüsse)
js/renderer.js        Isometrische Darstellung mit PixiJS
js/state.js           Spielstand-Format, Serialisierung, Migration
js/storage.js         IndexedDB-Speicherplätze, Export/Import
js/rng.js, noise.js   Seed-Zufall und Simplex-Noise
data/biomes.json      Biome: Namen, Farben, Fruchtbarkeit, Ressourcen (ohne Code änderbar)
data/phase1.json      Gebäude, Kosten, Tiere, Namen, Spielwerte (ohne Code änderbar)
vendor/pixi.min.js    PixiJS 7.4.2 (MIT), lokal mitgeliefert statt CDN
```

Lokal testen (optional): im Ordner `python3 -m http.server` und `http://localhost:8000` öffnen.
Direktes Öffnen der `index.html` per Doppelklick funktioniert nicht, weil Browser Module und Worker von `file://` blockieren.

## Lizenzen

PixiJS: MIT-Lizenz, siehe `vendor/PIXI-LICENSE.txt`.

## Performance-Regeln

- Karte in Blöcke à 16×16 Felder geteilt. Gezeichnet wird nur, was im Bildausschnitt liegt;
  ein Block wird erst gebaut, wenn er sichtbar wird, der Rest im Leerlauf mit ~4 ms pro Bild.
- Bäume, Felsen usw. sind Sprites aus einmal vorgezeichneten Texturen (gebündelt gezeichnet).
- Detailstufen: unter Zoom 0,45 werden Büsche, Steine, Schilf ausgeblendet; unter 0,42 werden
  Bäume pro Block als ein Bild zwischengespeichert (max. 10 Blöcke pro Bild umgeschaltet).
- Shader-Rauschen kommt aus einer Textur statt aus Rechnungen; nichts wird doppelt gezeichnet.
- Figuren, Tiere und Gebäude hängen im Block-System: unsichtbare Blöcke werden nicht gezeichnet;
  Blöcke mit bewegten Figuren oder Feuer werden nicht als Bild zwischengespeichert, alle anderen schon.
- Die Simulation schickt alle 100 ms einen Schnappschuss, dazwischen werden Figuren weich interpoliert.
- Ändert sich etwas (Baum gefällt, Gebäude fertig), wird nur der betroffene Block neu aufgebaut.
