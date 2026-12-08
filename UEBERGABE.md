# Übergabe Laser-Repo · Stand 08.12.2026, 13:20

## Auftrag (Wortlaut, 08.12.)
> kannst du bitte checken wie viel davon mein eigener code ist und dann ein eigenes laser repo daraus amchen bitte mit niagara carnage als ideen quelle und das vfx css und beim alser versionsnumemrn einfügen aber das cinematische , die box ist auch etwas klein, fps anzeieg fehlt bzw ms pro frame
> beim szenen wecksel auf todesstern buggt es zu tode,
> di esteuerung ist noch nicht wirklich intuitiv, die würfel zershcneidugn ist aber cool udn wollen wir auch haben danke.
> ich habe auch noch nicht herausgefudnen wasrum die objkjekte im localhost zerfallen im gepushten nicht. <- echter fehler. vll könntest du bitte eine korrekt efunktioneirende & optisch schöne intuitive laser only github demo + repo in DE & Eglisch mit fotos in höchster qualität
> außerdem erscheitn mir di elaser rauch box etwas klein, aber der ur original alser rauch ist de rbeste den wir haben den wollen wirnciht verlieren funken rbauchen wir keine dnake danke

Bilder dazu: Laser-Bühne v2 (Rauchbox abgeschnitten), Niagara Carnage (RedefineFX), Urfassung (bester Rauch), „Szene: Todesstern → Mond“, VFX-Karte mit Würfelschnitt (lokal und online).

## Punkte
1. Eigenanteil prüfen – **Befund fertig, noch nicht berichtet**: Eigener Code ist Fluid-Gas-Planet/effekte (05./06.10.) und die VFX-Karte (05./06.12.); Formeln mit Quellen. Fremde Schnipsel: udTriangle (Quilez) in schnitt.wgsl, fbm-Drehmatrix (Quilez) in netz.wgsl, hash2 sin-fract (Gemeingut), ACES-Konstanten (Narkowicz 2015). Rapier (Apache-2.0, 2 MB) liegt nicht im Repo, kommt per CDN.
2. Eigenes Repo `E:\Claude\webgpu-laser` → GitHub `loveascent/webgpu-laser` (noch nicht angelegt).
3. Versionsnummern, „das cinematische“ als Version: v1 = Urfassung 06.10. (versionen/v1), v2 = Bühne 08.12. (versionen/v2), v3 = Hauptseite (Ur-Rauch + Würfel + Leuchten/Bloom = cinematisch).
4. Rauchbox größer (qualitaet.js gasRaum + rauchraum 3.2), Ur-Rauch bleibt (Kopplung Teil 1 wörtlich), keine Funken.
5. fps + ms/Bild + GPU-ms im HUD – **offen (main.js)**.
6. Todesstern-Absturz: Ursache = schneller Wechsel verliert Ladeanforderung, Wand rechnet mit Mond-Vorgaben → weiß. Fix: Lade-Warteschlange + `R = {...Start, ...mod.vorgaben}` – **offen (main.js)**.
7. Steuerung intuitiv + Würfelschnitt: Würfel fertig (wuerfel.js, kopplung_wuerfel.wgsl, szene_wand.js v3). Steuerung: links halten auf Wand/Würfel = Laser folgt Maus, sonst/rechts = Kamera drehen, Rad = Zoom, Leertaste = Dauerfeuer, N = Neu – **offen (main.js)**.
8. Lokal Zerfall, online nicht: Ursache = `extern/rapier` gitignored → online fehlt Rapier. Fix im Laser-Repo: `effekte/physik/starr/rapier.js` (lokal, sonst jsDelivr 0.12.0, byteweise gleich). **Offen: gleicher Fix in webgpu-vfx(-oeffentlich): lib/physik/starr/starr.js, lib/physik/koerper/bruch_arbeiter.js**, nur diese Dateien committen.
9. Demo + Repo DE/EN, Fotos 2560×1440 nur Render – **offen**.

## Fertig im Repo
- kopiert: effekte (kern, licht, physik, objekte, bild), kit/*.css, ui/ui.css, ui/panel.js, physik/bruch/*, physik/starr/starr.js, versionen v1+v2, server.mjs (Port 5330), .gitignore
- neu: physik/starr/rapier.js, laser-wand/wuerfel.js (Bühne: Netz, Schatten, Starrkörper, Körper, Staubquellen), laser-wand/kopplung_wuerfel.wgsl, bild/leuchten.js (Bloom Jimenez 2014 aus der Karte + Ausgabe wie Urfassung), bild.wgsl-Patch (Bits 128 Würfel, 64 HDR), szene_wand.js v3, qualitaet.js, kern/kamera.js (`greiftNicht`, rechte Taste dreht)

## Schnittstelle szene_wand.js v3 (für main.js)
`erstellen(gpu, Q, planck, uKam, {rauchraum})`, `kameraV3`, `szene.neu()`, `await szene.wuerfel(an)`, `szene.zielen(ro,rd)`, `szene.trifft(ro,rd)`, `szene.schritt(enc, dt, R, feuer, mausZiel)`, `szene.zeichnen(enc, view, w, h)`, `szene.nachAbgabe()`, `szene.status()`, `szene.beenden()`. R.__schalter (Bits wie v2) und R.__leuchten setzt main.js. Mond = alte szene_mond.js mit `vorgaben`.

## Noch zu tun (Reihenfolge)
1. main.js v3: Panel (ui/panel.js, Gruppen Laser/Ziel/Rauch/Bild, Haken „Name · vN · TT.MM.“ + ⓘ, Regler nur wenn an), Warteschlange, Steuerung, HUD, DE/EN (`?lang=`), Versionsmenü v3/v2/v1
2. Root-index.html (Kit-Markup, Leiste „Laser · v3“) + ui/laser.css
3. Test: probe.py (Scratchpad, Playwright Chrome headless) gegen http://127.0.0.1:5330/ – Konsole, Schnitt, Zerfall, CDN-Weg, schneller Szenenwechsel, HUD, Vergleich mit Ur-Rauch
4. docs/bilder 2560×1440; README.md + README.de.md (Stil procedural-planets), LICENSE PolyForm NC 1.0.0, NOTICE.md, .github/workflows/pages.yml, START.cmd
5. gh repo create loveascent/webgpu-laser --public, Push (Identität loveascent noreply), Pages versuchen
6. Rapier-Fix in der VFX-Karte, Server 5330/5320 beenden, Abschlussliste

## Urteil des Auftraggebers 08.12. abends: 50 % am Auftrag vorbei
1. CSS der VFX-Karte nicht 1:1 übernommen. 2. Mehrere CSS gemischt (kit + ui.css + laser.css), Regler drangeklatscht.
Richtig wäre: **VFX-Karte (webgpu-vfx) 1:1 kopieren, Bühne leeren, mit Laser + Würfeln befüllen, deren Feintuning im Karten-Panel.** Keine eigene Leiste/Menüs, nichts erfinden.
Englisch fehlt aus seiner Sicht komplett. Offen außerdem: Laden hing in den letzten Läufen (Würfel/Rapier-Worker), Fotos, Rapier-Fix in der VFX-Karte.
Gepusht ist der Zwischenstand: github.com/loveascent/webgpu-laser (Pages an).

## Stand 08.12. spät (Repo = VFX-Karte 1:1, Katalog nur Laser/Körper)
Erledigt: Leiste Qualität + max fps + Auto-Abstufung < 25 fps; Kacheln Laser → Betonwand / → Mond; Mond-Laser Standard = 01.12. Urfassung (langsamer Skript-Schnitt, Gas-Rauch).
Offen (Auftrag 08.12.): Schatten fehlen für Mond, Todesstern, Rauch, kleine Körper (nur der große Würfel hat welche); Laser heller als im Original und ohne Licht/Glow auf die Umgebung; Rauch der Wand beim Würfelschnitt; Englisch; Fotos.
