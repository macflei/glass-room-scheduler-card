# 🏢 Glass Room Scheduler Card

Eine moderne, eigenständige **Raum-Schaltuhr-Karte** für Home Assistant im iOS-Glasmorphism-Design.  
Anders als klassische Ein-Gerät-Schaltuhren fasst jede Uhr **beliebig viele verschiedene Geräte (Entitäten) und Schaltpunkte eines Raumes oder Szenarios** in einem einzigen Ablaufplan zusammen (z. B. *17:00 Heizung auf 19 °C → 20:00 Rollo öffnen → 20:00 Licht einschalten → 23:00 Alles ausschalten*).

Die Karte nutzt die bewährte Home-Assistant-Integration **[scheduler-component](https://github.com)** als Backend – alle Zeitpläne laufen zuverlässig direkt auf dem Home-Assistant-Server.

---

## ✨ Highlights & Funktionen

* **Mehrere Geräte & Aktionen in einer Uhr:** Kombiniere Rollos (`cover`), Lichter (`light`), Heizung/Klima (`climate`), Steckdosen (`switch`), Lüfter (`fan`), Szenen (`scene`), Skripte (`script`), Zahlenwerte (`number` / `input_number`), Auswahlhelfer (`select` / `input_select`) und Media-Player in einem einzigen Raum-Zeitplan.
* **Geräteintelligenz:** Erkennt automatisch die echten Fähigkeiten jeder Entität (z. B. Helligkeits-Slider nur bei wirklich dimmbaren Lampen, Lamellen-Steuerung nur bei Raffstores, reale Temperaturgrenzen und Betriebsarten bei Thermostaten).
* **Übersichtliche Kachel-Ansicht:** Zeigt auf einen Blick den Raumnamen, den gesamten Zeitraum, aktive Wochentage, alle einzelnen Schaltpunkte untereinander sowie den Live-Countdown bis zur nächsten Ausführung.
* **Optionale Anzeigenamen (geräteübergreifend synchron):** Vergib pro Schaltpunkt einen eigenen Wunschnamen (z. B. *„Küche Solltemp.“*), der automatisch über Home Assistant synchronisiert und auf PC, Smartphone und Tablet identisch angezeigt wird.
* **Einklappbares Akkordeon & Sortierung:** Bestehende Schaltpunkte öffnen eingeklappt für maximale Übersicht, heben den gerade bearbeiteten Block farbig hervor und lassen sich per `▲` / `▼` jederzeit neu sortieren.
* **3D-Scrollrad & Sonnensteuerung:** Komfortable Zeitauswahl per 3D-Scrollrad, optionales Zeitfenster (`bis`), sowie Sonnenauf- und -untergang mit Offset (`±180 Min.`) und Zeitgrenzen (*Frühestens* / *Spätestens*).
* **Live-Test & Kopieren:** Teste jeden einzelnen Schaltpunkt sofort per `▶ Test` oder dupliziere ganze Raum-Programme mit einem Klick (z. B. von *Alltag* nach *Ferien*).
* **Profile / Tags & Master-Schalter:** Trenne verschiedene Szenarien (`alltag`, `ferien`, `urlaub`) über Tags und schalte alle Uhren einer Karte auf Wunsch über einen gemeinsamen Master-Schalter im Kartenkopf um.
* **Responsives Design:** Optimierte Touch-Bedienung für Smartphones (`<= 600px`) sowie fein abgestimmte Desktop-Ansicht (`>= 601px`).

---

## 📦 Voraussetzungen & Installation

---
### 1. Voraussetzung
Die Integration **[scheduler-component](https://github.com)** muss in Home Assistant installiert und eingerichtet sein.

---

### 2. Karte installieren
## 🚀 Installation der Karte über HACS (empfohlen)

1. Kopiere diesen Repository-Pfad `https://github.com/macflei/glass-room-scheduler-card`
2. Öffne in deinem Home Assistant links in der Seitenleiste **HACS**.
3. Klicke oben rechts auf die **drei Punkte (`⋮`)** und wähle **Benutzerdefinierte Repositories**.
4. Im Pop-up-Fenster:
   * Füge bei **Repository** genau den Pfad `https://github.com/macflei/glassroom--scheduler-card` ein.
   * Wähle bei **Typ / Kategorie** den Punkt **Dashboard** aus.
   * Klicke auf **Hinzufügen** und schließe das Fenster wieder.
5. Tippe nun oben in die HACS-Suchleiste **Glass Room Scheduler Card** ein und klicke auf den Eintrag.
6. Klicke unten rechts auf **Herunterladen** und bestätige das Pop-up erneut mit **Herunterladen**.
7. Lade dein Home Assistant im Browser einmal komplett neu (am PC mit **`Strg + F5`**, am Tablet/Handy die App einmal komplett schließen und neu öffnen).

---

## ⚙️ Konfiguration

Die Karte lässt sich vollständig über den **visuellen Karten-Editor** in Home Assistant konfigurieren oder per YAML einbinden:

```yaml
type: custom:glass-room-scheduler-card
title: Raum-Schaltuhren
height: 624px
transparent: false
accent_color: '#0A84FF'
show_header_toggle: false
include:
  - light.esstisch
  - light.spots
  - light.essen_led_koffer
  - climate.kuche
  - cover.rollo_essen_sud
  - cover.rollo_kuche
```

### Konfigurationsoptionen

| Option | Typ | Standard | Beschreibung |
| :--- | :--- | :--- | :--- |
| `type` | `string` | **Erforderlich** | `custom:glass-room-scheduler-card` |
| `title` | `string` | `'Raum-Schaltuhren'` | Überschrift im Kartenkopf |
| `height` | `string` | `'624px'` | Feste Kartenhöhe (mit internem Scrollen) oder `'auto'` |
| `transparent` | `boolean` | `false` | Blendet den Glashintergrund und Rahmen der Hauptkarte aus |
| `accent_color` | `string` | `'#0A84FF'` | Akzentfarbe für aktive Schalter, Zeiten, Rahmen und Icons |
| `tag` | `string` | `''` | Optionales Profil-Tag (z. B. `ferien`). Zeigt nur Uhren mit diesem Tag an und vergibt es automatisch bei neuen Uhren. |
| `show_header_toggle` | `boolean` | `false` | Zeigt oben rechts einen Master-Schalter zum Aktivieren/Deaktivieren aller angezeigten Uhren an |
| `include` | `list` | Alle unterstützten Domains | Liste erlaubter Domains (z. B. `light`, `cover`) oder konkreter Entitäten / Wildcards (`*wohnzimmer*`) |
| `exclude` | `list` | `[]` | Liste ausgeschlossener Entitäten oder Muster |

---

## 💡 Tipps für den Alltag

* **Mehrere Geräte gleichzeitig schalten:** Innerhalb eines Schaltpunkts kannst du über *„+ Weiteres Gerät zu diesem Schaltpunkt...“* weitere Geräte desselben Typs (z. B. mehrere Rollos oder Lampen) bündeln, die exakt zur selben Zeit dieselbe Aktion ausführen.
* **Verschiedene Modi (Alltag / Urlaub):** Lege zwei Karten mit unterschiedlichen `tag`-Werten an (z. B. `tag: alltag` und `tag: urlaub`) und nutze den `show_header_toggle`, um mit einem Tipp zwischen deinem Alltags- und Urlaubsprogramm umzuschalten.
