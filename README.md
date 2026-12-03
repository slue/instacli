# instacli

Instagram CLI using the Meta Graph API. Post photos, carousels, reels and stories from your terminal, and read insights.

## Setup

### 1. Instagram Account vorbereiten

Dein Instagram Account muss ein **Business** oder **Creator** Account sein.

1. Instagram App öffnen -> Profil -> Hamburger Menu (☰) -> **Settings and privacy**
2. **Account type and tools** -> **Switch to professional account**
3. Wähle **Creator** oder **Business** (beides funktioniert)
4. Kategorie auswählen (z.B. "Digital Creator", "Entrepreneur")
5. Fertig - dein Account ist jetzt ein Professional Account

### 2. Meta App erstellen

1. Gehe zu **https://developers.facebook.com/**
2. Oben rechts: **My Apps** -> **Create App**
3. **Use case**: **"Manage messaging & content on Instagram"**
4. App einem **Business Portfolio** zuordnen (Pflicht für Unified Login)
5. **App name**: z.B. `instacli` -> **Create App**

> instacli nutzt standardmäßig Metas **Unified Login**. Das alte **Instagram Login** ist bei Meta "legacy"
> und nur noch über `--legacy` erreichbar. Details & Vergleich: [docs/authentication.md](docs/authentication.md)

### 3. Unified Login konfigurieren

1. **Use cases** -> **Manage messaging & content on Instagram** -> **Customize** -> **API setup with Unified login**
2. **Create new configuration**:
   - Permissions: `instagram_basic`, `instagram_content_publish` (für DMs zusätzlich `instagram_manage_messages`,
     für Insights `instagram_manage_insights` – Übersicht unter [Permissions je Funktion](#permissions-je-funktion))
   - Token-Ablauf: **Never**
3. **Redirect URL**: `https://localhost/` -> **Save**
4. **Configuration ID** notieren
5. **App settings -> Basic**: **Meta App ID** und **App Secret** notieren (NICHT die Instagram App ID)
6. Im Dev Mode: Deinen Instagram Account unter **Generate access tokens** als Instagram Tester hinzufügen und
   die Einladung auf instagram.com annehmen (Settings -> Website permissions -> Apps and websites -> Tester Invites)

Falls nach dem Login kein Instagram Account gefunden wird: `business_management` zur Configuration hinzufügen
(siehe [docs/authentication.md](docs/authentication.md)).

### 4. instacli auth setup

```bash
instacli auth setup
```

1. Meta App ID, App Secret und Configuration ID eingeben
2. Die generierte URL im Browser öffnen, mit Instagram oder Facebook einloggen, Business Portfolio + Instagram Account wählen
3. Du wirst zu `https://localhost/?code=XXXX` weitergeleitet (Browser-Fehler ist normal)
4. Die komplette URL (oder nur den `code`) einfügen
5. instacli tauscht den Code gegen einen System-User-Token, wählt den Instagram Account und speichert alles

Alternativ einen im Dashboard generierten Token setzen: `instacli auth token`

#### Ohne Terminal (Agenten, Skripte)

Ohne TTY fragt instacli nichts nach, sondern erwartet alles als Flag (oder `INSTACLI_APP_ID`,
`INSTACLI_APP_SECRET`, `INSTACLI_CONFIG_ID` als Umgebungsvariablen). Fehlt etwas, bricht es mit dem
Namen des fehlenden Flags ab, statt zu hängen.

```bash
instacli auth url --app-id <APP_ID> --config-id <CONFIG_ID>          # 1. Login-URL ausgeben
INSTACLI_APP_SECRET=<SECRET> instacli auth setup \
  --app-id <APP_ID> --config-id <CONFIG_ID> \
  --code 'https://localhost/?code=...#_' [--account <username|id>]    # 2. Redirect-URL einlösen
# oder mit einem Dashboard-Token:
INSTACLI_APP_SECRET=<SECRET> instacli auth token --app-id <APP_ID> --token <TOKEN> [--account <username|id>]
```

`--account` braucht es nur, wenn dem Token mehrere Instagram-Accounts zugewiesen sind.

### 5. Legacy: Instagram Login (`--legacy`)

Nur für bestehende Apps mit **"Instagram API with Instagram Login"**: Instagram App ID/Secret unter
**API setup with Instagram Login**, Redirect URI `https://localhost`, Permissions `instagram_business_basic`,
`instagram_business_content_publish`, `instagram_business_manage_messages` (für Insights zusätzlich
`instagram_business_manage_insights`; `auth setup --legacy` fragt diese nicht an – dafür einen Token im
Dashboard erzeugen und mit `auth token --legacy` setzen). Dann:

```bash
instacli auth setup --legacy
instacli auth token --legacy   # manuell generierter Instagram-Login-Token
```

Bestehende Configs ohne `login_type` laufen weiter als Instagram Login, bis `instacli auth setup` erneut ausgeführt wird.

### 6. Testen

```bash
# Account-Info anzeigen
instacli me

# Auth-Status prüfen
instacli auth status
```

## Usage

### Posts

```bash
# Foto posten
instacli post photo foto.jpg --caption "Mein erstes CLI-Post! 🚀"

# Carousel (Album)
instacli post carousel bild1.jpg bild2.jpg bild3.jpg --caption "Album Post"

# Reel
instacli post reel video.mp4 --caption "Reel Caption #hashtag"
```

### Stories

```bash
instacli story photo story.jpg
instacli story video story.mp4
```

### Media verwalten

```bash
# Letzte Posts auflisten
instacli media ls
instacli media ls --limit 20

# Post-Details (Caption, Links, Likes, Kommentare) – Reichweite & Co. siehe "Insights"
instacli media info <media-id>

# Post löschen
instacli media delete <media-id>
```

### Account

```bash
instacli me
instacli me --json
```

### Insights

Braucht eine zusätzliche Permission (siehe Tabelle unten). Alle Befehle kennen `--json`.

```bash
# Account-Zahlen der letzten 7 Tage (Reichweite, Views, Interaktionen, ...)
instacli insights account
instacli insights account --days 30 --json
instacli insights account --since 2026-11-01 --until 2026-11-15 --metrics reach,views
instacli insights account --metrics reach --breakdown media_product_type
instacli insights account --series --days 14          # Reichweite pro Tag

# Ein Post, Reel oder eine Story – die passenden Metriken wählt instacli nach Medientyp
instacli insights media <media-id>

# Alle gerade laufenden Stories mit Zahlen
instacli insights stories
instacli insights stories --json --append ~/instagram/stories.jsonl   # für einen Cron, siehe unten

# Demografie (ab 100 Followern)
instacli insights audience --by country
instacli insights audience --of engaged --by age
```

**Stories:** Meta liefert Story-Zahlen nur, solange die Story online ist (24 Stunden). Wer sie
behalten will, lässt `insights stories --append <datei>` regelmäßig laufen (z. B. alle 6 Stunden);
pro Lauf kommt je Story eine JSON-Zeile dazu, die letzte Zeile je Story-ID ist der Endstand.

**Fehler:** Mit `--json` kommt auch ein Fehler als JSON auf stdout (`{"ok": false, "error": {"code": ...}}`,
Exit-Code 1), z. B. `missing_permission` mit den fehlenden Permissions. Alle Codes, JSON-Formate und
Quellen: [docs/insights.md](docs/insights.md).

### Andere Accounts ansehen (Business Discovery)

```bash
# Follower, Post-Anzahl und die letzten Posts eines anderen Business-/Creator-Accounts
instacli discover <username>
instacli discover <username> --limit 25 --json
```

Nur mit Unified Login. Ob Meta das mit einem System-User-Token tatsächlich erlaubt, ist noch nicht
live bestätigt (siehe [docs/insights.md](docs/insights.md), offene Fragen).

### Permissions je Funktion

| Funktion | Unified Login | Instagram Login (`--legacy`) |
|---|---|---|
| `me`, `media`, `insights stories` (Liste) | `instagram_basic` | `instagram_business_basic` |
| `post`, `story` | `instagram_content_publish` | `instagram_business_content_publish` |
| `dm` | `instagram_manage_messages` | `instagram_business_manage_messages` |
| `insights account/media/stories/audience` | `instagram_manage_insights` | `instagram_business_manage_insights` |
| `discover` | `instagram_manage_insights`, `pages_read_engagement` (laut Meta-Referenz, ungetestet) | nicht verfügbar |

Eine Permission nachträglich ergänzen: in der Configuration (Unified) eintragen **und** neu einloggen
(`instacli auth setup`) – ein bestehender Token bekommt sie nicht automatisch.

### Auth

```bash
instacli auth status       # Login-Typ und Token-Status prüfen
instacli auth refresh      # Token erneuern (nur --legacy Instagram Login, alle 60 Tage)
```

## Token Refresh

**Unified Login:** Der System-User-Token läuft mit Ablauf "Never" nicht ab. Bei einer Configuration mit Ablauf
muss `instacli auth setup` vor Ablauf erneut ausgeführt werden.

**Instagram Login (legacy):** Long-lived Tokens laufen nach **60 Tagen** ab. Erneuere sie rechtzeitig:

```bash
instacli auth refresh
```

Tipp: Einen Cron-Job einrichten der alle 50 Tage `instacli auth refresh` aufruft.

## Technische Details

- Unified Login: **graph.facebook.com v27.0**; Instagram Login (legacy): **graph.instagram.com v22.0**
- Lokale Dateien werden temporär auf **file.io** hochgeladen (auto-expire nach Download)
- Config wird in `~/.instacli/config.json` gespeichert
- Video-Uploads: Container-Status wird gepollt bis FINISHED (max 60s)
- Carousels: Max 10 Medien pro Post

## Unterstützte Medienformate

| Typ | Formate |
|-----|---------|
| Foto | JPEG, PNG |
| Video/Reel | MP4, MOV |
| Max Dateigröße | 8MB (Foto), 100MB (Video) |
| Video Dauer | 3s - 60min (Reel), max 60s (Story) |

## Voraussetzungen

- Node.js v20+
- Instagram Business oder Creator Account
- Meta Developer App (im Business Portfolio) mit `instagram_content_publish` (Unified) bzw. `instagram_business_content_publish` (legacy)
