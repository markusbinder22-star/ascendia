# Ascendia

Vom Einzelnen zur Superintelligenz: ein Zivilisations-Strategiespiel, das komplett im Browser läuft.

**Spielen:** https://markusbinder22-star.github.io/ascendia/

## Stand: Phase 0 – Fundament

- Prozedural generierte isometrische Welt (Seed: gleiche Seed = gleiche Welt), 3 Kartengrößen
- Weiche Hügel und Täler (Eckhöhen pro Feld, Hang-Schattierung), Bodenstruktur pro Pixel (Gras, Sand, Fels, Schnee, Waldboden, Sumpf), natürlich ausgefranste Geländegrenzen, bewegtes Wasser mit Küstenschaum, Meer rund um die Insel, Grafikstufe Hoch/Einfach im Menü, Küsten, Flüsse, Seen und 17 Biome mit Fruchtbarkeit und Ressourcen
- Bäume, Felsen, Schilf usw. prozedural gezeichnet (keine fremden Grafiken)
- Kamera: Ziehen, Mausrad/Pinch-Zoom, WASD/Pfeiltasten, Minimap zum Springen
- Feld-Info per Hover/Klick
- Spielzeit mit Pause und 3 Geschwindigkeiten (4 Jahreszeiten à 30 Tage)
- Speichern im Browser (IndexedDB): eigene Spielstände mit Name und Vorschaubild,
  10 rotierende Autosaves (jedes Spieljahr), Meilenstein-Saves, die nie überschrieben werden
- Export/Import als `.json` oder komprimiert `.json.gz`
- Versionierte Spielstände mit Migrationsfunktion für spätere Updates

## Tastatur

| Taste | Wirkung |
|---|---|
| Maus ziehen / WASD / Pfeile | Karte bewegen |
| Mausrad, + / - | Zoom |
| Leertaste | Pause an/aus |
| 1 / 2 / 3 | Geschwindigkeit |
| F5 | Schnellspeichern |
| F9 | Spielstände |
| Esc | Fenster schließen / Auswahl aufheben |

## Aufbau

Kein Build-Schritt, keine Installation. Alles sind statische Dateien, die GitHub Pages ausliefert.

```
index.html            Oberfläche
css/style.css         Aussehen
js/main.js            UI: verbindet Simulation, Grafik, Speichern
js/sim.worker.js      Simulation im Web Worker (kennt keine Grafik)
js/worldgen.js        Weltgenerierung (Noise, Biome, Flüsse)
js/renderer.js        Isometrische Darstellung mit PixiJS
js/state.js           Spielstand-Format, Serialisierung, Migration
js/storage.js         IndexedDB-Speicherplätze, Export/Import
js/rng.js, noise.js   Seed-Zufall und Simplex-Noise
data/biomes.json      Biome: Namen, Farben, Fruchtbarkeit, Ressourcen (ohne Code änderbar)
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
- Neue Objekte (Häuser, Figuren) müssen sich an dieses Block-System hängen.
