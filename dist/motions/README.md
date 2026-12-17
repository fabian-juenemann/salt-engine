# Bewegungen lokal verwenden

Lege catalog.json und die gewünschten .motion-Dateien im selben Verzeichnis ab. Veröffentliche CREDITS.md mit den Daten. Ein eigener Server benötigt keine Verbindung zum Ursprungsprojekt. Der Browser prüft Downloads unter HTTPS oder localhost per SHA-256. Für lokale Node-Werkzeuge genügt decodeMotion mit bereits geprüften Bytes.

```js
import {indexMotions, loadMotion, bindMotion} from 'saltkit-webgl/motion-library'
const url = new URL('./motions/catalog.json', document.baseURI)
const catalog = await (await fetch(url)).json()
const walk = indexMotions(catalog.entries).get('motion/walk', 'adult')
const clip = await loadMotion(url, walk)
const sampler = bindMotion(actor, clip, walk)
sampler.sample(0.35)
```

actor ist eine frische ModelAsset-Instanz des passenden Salt-Rigs. Verwende 'person' für das kleinere Skelett. Übergib sample die absolute Zeit in Sekunden. Beende die Bindung mit sampler.dispose(), bevor du eine andere Animation steuerst. Bei eigener Figurbewegung nutze bindMotion(actor, clip, walk, {inPlace:true}).

Alle Daten verwenden Meter, +Y nach oben und +Z nach vorn. rootDelta enthält den empfohlenen Weg je Durchlauf. hipDelta enthält die im Skelett verbleibende Bewegung. contacts nennt geprüfte Stützfenster je Fuß in Sekunden. Höhen beziehen sich auf den Ausgangsboden. Für den Fall aus einem Meter Höhe liegt die Zielfläche bei -1, für den Aufstieg bei +1. Die Stuhl-, Gepäck- und Tischpositionen hängen von deiner Szene ab. seatHeight schätzt die unbepolsterte Sitzhöhe für sit. reach nennt den größten Vorgriff des linken Handgelenks für interact und pick-up. Kalibriere Griff und Sitz an deinen eigenen Objekten. Die Phasen take-off und airborne setzen eine vom Spiel vorgegebene Flugbahn voraus. jump enthält bereits eine komplette Flugbahn. Weitere Hinweise stehen in docs/motion-library.md.
