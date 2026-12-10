# Entwicklerdokumentation

Wie die Teile zusammenhängen, warum sie so gebaut sind, und wie man die
Umgebung aufsetzt.

Die Bedienung steht in [bedienung.md](bedienung.md).

---

## 1. Was das Ganze ist

Zwei Tampermonkey-Userscripts, die in der Meta Business Suite laufen und eine
Affiliate-Pipeline in ClickUp pflegen. Kein Server, keine Datenbank, keine
Erweiterung — alles passiert im Browser des Nutzers.

| Datei | Zweck |
|---|---|
| `postfach-markierungen.user.js` | Das Kernskript. Markierungen im Postfach, ClickUp-Anbindung, UpPromote, Content-Auswertung. |
| `creator-marketplace-links.user.js` | Blendet im Creator Marketplace eine Pille „zum Insta-Profil" ein. Eigenständig, kennt ClickUp nicht. |
| `postfach-lader.user.js` | **Zurückgestellt, nicht installieren.** Siehe Abschnitt 9. |

---

## 2. Verdrahtung

```mermaid
flowchart LR
    subgraph Browser["Browser des Nutzers"]
        PF["Meta-Postfach<br/>/latest/inbox"]
        CMH["Creator Marketing Hub<br/>/creator_marketing_hub"]
        S["Kernskript<br/>(Tampermonkey)"]
        GM[("GM-Speicher<br/>Token, Markierungen,<br/>Handles, Content")]
    end

    CU[("ClickUp<br/>Liste Affiliate CRM")]
    UP[("UpPromote<br/>Public API v2")]
    SH[("Shopify<br/>Admin GraphQL")]
    CL["Geplanter Claude-Lauf<br/>täglich"]

    PF -->|React-Fiber lesen| S
    CMH -->|React-Fiber lesen| S
    S <--> GM
    S -->|REST, GM_xmlhttpRequest| CU
    S -->|REST, GM_xmlhttpRequest| UP
    SH --> CL
    CL --> CU
```

Der entscheidende Punkt: **Shopify hängt bewusst nicht am Skript.** Ein
Shopify-Admin-Token im Browser läse den kompletten Kundenstamm. Stattdessen
holt ein geplanter Claude-Lauf die Daten und schreibt sie nach ClickUp, mit
Zugängen, die ohnehin außerhalb des Browsers liegen.

---

## 3. Woher welches Signal kommt

| Signal | Quelle | Feld / Merkmal | Wer holt es |
|---|---|---|---|
| Unterhaltung, Titel, Datum | Meta-Postfach | React-Fiber, `thread` | Kernskript |
| Wer zuletzt schrieb | Meta-Postfach | Snippet beginnt mit `Du: ` | Kernskript |
| Instagram-Handle | Marketplace, Kontaktkarte, Vorschautext | Text | Kernskript |
| Onboarding | UpPromote | `GET /affiliates?status=active` | Kernskript |
| Sales | UpPromote | `approved_ + pending_ + paid_amount` | Kernskript |
| E-Mail des Affiliates | UpPromote | `email` | Kernskript |
| Nutzbarer Content | Creator Marketing Hub | React-Fiber, `content.ad_ready_status` | Kernskript |
| Warensendung | Shopify | Bestellung mit Tag `uppromote_gift` **oder** `Affiliate`, 0,00 € | Geplanter Lauf |
| Nachfass-Frist | abgeleitet | spätere aus „letzte Nachricht + 14 Tage" und „Versand + 10 Wochentage" | Skript, ersatzweise geplanter Lauf |
| Tag `ad-code` | Creator Marketing Hub | einmal nutzbarer Content gesehen | Skript |

### UpPromote

Basis `https://aff-api.uppromote.com/api/v2`, Schlüssel im Header
`Authorization`. 120 Anfragen pro Minute und Shop.

Es gibt **keinen Gifts-Endpunkt** — die Bereiche sind Programs, Affiliates,
Coupons, Payments, Referrals, Analytics, Webhooks. Warensendungen sind deshalb
nur über Shopify zu bekommen.

**Welche Programme gelesen werden, steht in `UP_PROGRAMME`.** Seit 9.1 sind es
zwei: `TZAMPAS Affiliate Programm` (ohne Tag) und `Ambassador Programm` (Tag
`ambassador`). `TZAMPAS Brand-Kooperation` und `September-Aktion 2026` bleiben
bewusst draußen. Verglichen wird über `upSchluessel()` — klein, getrimmt,
Mehrfach-Leerzeichen zusammengezogen —, damit eine Umbenennung mit anderer
Schreibweise nicht stillschweigend alles aussortiert.

`upAktive()` blättert mit `per_page=100&page=N` und bricht ab, sobald eine Seite
dieselben Einträge liefert wie die vorige. Ohne diese Schranke lief die
Schleife bis zum Seitenlimit, falls UpPromote `page` ignoriert — einmal über
sechs Minuten ohne jedes Lebenszeichen.

### Creator Marketing Hub

Seite `/creator_marketing_hub/ad_content/`. Jede Kachel trägt am React-Fiber
ein `content`-Objekt. **Maßgeblich ist `ad_ready_status`, nicht
`pa_content_type`** — Berechtigung und Content-Art sind unabhängige Achsen, es
gibt UGC mit Rechten und Branded Content ohne.

| Metas Filter | `ad_ready_status` | Bedeutung |
|---|---|---|
| Für Anzeige bereit | `NO_ISSUES` | Rechte liegen vor |
| Handeln erforderlich | `WARNINGS` | keine Berechtigung, aber anfragbar |
| Unzulässig | nie beobachtet | nicht nutzbar |

Gezählt wird als **Positivliste** (`NO_ISSUES` oder `WARNINGS`), damit der
dritte Wert nie versehentlich mitzählt.

Zwei Parameter gehören zwingend in die Adresse:

- `sort_index=upac_publish_time` — ohne Datumssortierung zeigt Meta nach
  Relevanz vor allem fremde Creator
- `business_id` und `asset_id` — ohne sie landet Meta auf dem zuletzt
  benutzten Konto. Das Skript übernimmt beide aus der Adresse des Postfachs,
  statt sie fest zu verdrahten.

### Shopify

Warensendungen sehen in Shopify auf **zwei** Arten aus, je nach Zeitraum:

| Zeitraum | Tag | Entstehung |
|---|---|---|
| seit 06.08.2026 | `uppromote_gift` | UpPromote legt sie an, wenn der Affiliate sein Geschenk einlöst |
| davor, ca. 08.05.–02.09.2026 | `Affiliate` | von Hand als Entwurfsbestellung erfasst |

Beide haben Gesamtwert 0,00 €.

```graphql
orders(query: "tag:uppromote_gift OR tag:Affiliate") {
  name  createdAt  email  tags  displayFulfillmentStatus
  totalPriceSet { shopMoney { amount } }
}
```

Behalten wird nur, was **0,00 €** kostet und auf `FULFILLED` oder
`PARTIALLY_FULFILLED` steht — nur das ist wirklich raus. Bei mehreren
Bestellungen zu einer Adresse zählt die älteste. Zugeordnet wird
**ausschließlich über exakte E-Mail-Übereinstimmung**, nie über
Namensähnlichkeit.

#### Nachfass-Frist

Das Fälligkeitsdatum des Tasks ist die Deadline zum Nachhaken. Es gelten zwei
Regeln, und zwar **die spätere von beiden**:

- **14 Tage nach der letzten Nachricht oder Reaktion des Creators**
- **10 Wochentage nach dem Versand der Ware**, falls es einen gibt — gezählt ab
  dem Tag nach dem Versand, Samstag und Sonntag übersprungen, Feiertage
  unberücksichtigt

Kontrollbeispiel: Versand Freitag 31.07.2026 → Frist Freitag 14.08.2026.

> **Warum „die spätere" nicht nur sinnvoll, sondern nötig ist.**
> Das `start_date` trägt bei uns das Datum der letzten Nachricht, und **ClickUp
> lehnt ein Startdatum nach dem Fälligkeitsdatum ab** („Start date cannot be
> after due date"). Eine reine Versandfrist lag bei laufenden Unterhaltungen
> irgendwann vor der letzten Nachricht — ab da scheiterte jedes weitere
> Schreiben mit Fehler 400, und weil sich das Skript das Datum erst nach
> erfolgreichem Schreiben merkt, stellte es den Auftrag bei jedem Durchlauf
> neu ein. Dauerschleife.
>
> Die 14-Tage-Regel schließt das von selbst aus: eine Frist 14 Tage nach der
> letzten Nachricht liegt nie davor. Zusätzlich gehen Startdatum und Frist in
> **einer** Anfrage raus, nie einzeln.
>
> Die „Duration ClickApp", die ClickUp in der Fehlermeldung vorschlägt, wäre
> der falsche Weg: sie würde eines der beiden Daten selbsttätig verschieben und
> damit genau die Bedeutung zerstören, die wir hineinlegen.

Zuständig ist in erster Linie das Skript — es sieht bei jedem Durchlauf jede
sichtbare Unterhaltung. Der geplante Shopify-Lauf setzt eine Frist nur, wenn
noch gar keine da ist, für Tasks, deren Unterhaltung das Skript nicht zu
Gesicht bekommen hat. Ein von Hand gesetztes Datum bleibt in beiden Fällen
unangetastet.

#### Kein neuer Task ohne Handle

Weil ein Task ohne Handle für jede Automatik unsichtbar ist, wird der Handle
beim Anlegen aktiv beschafft — in drei Stufen.

**Stufe 1, Kontaktkarte.** Markiert jemand eine Unterhaltung, zu der kein
Handle bekannt ist, öffnet das Skript sie und liest die Kontaktkarte aus. Das
ist die einzige zweifelsfreie Quelle: dort steht das Profil der Person, mit der
tatsächlich geschrieben wird. Bis zu fünf Sekunden wird gewartet, dann gibt es
auf.

**Stufe 2, Nachfrage.** Gibt die Karte nichts her — es gibt nicht zu jeder
Unterhaltung eine —, erscheint ein Kasten mit Eingabefeld, einem Link nach
Instagram und dem Ausgang „Später nachtragen".

**Stufe 3, Werkbank.** Im Panel listet der Abschnitt „Handles nachtragen" alle
Tasks ohne Handle, jeweils mit Eingabefeld. An der Pille steht zusätzlich
„N ohne Handle".

> **Warum nicht einfach das Anlegen verweigern?**
> Weil die Markierung dann trotzdem bestünde — nur noch lokal im Browser. Der
> Datensatz wäre nicht mehr in ClickUp unvollständig, sondern für Clea
> überhaupt nicht vorhanden. Das Anlegen läuft deshalb immer durch; der Handle
> kommt nach.

**Einwortige Namen gelten nur klein geschrieben als Handle.** `stadtpedal` und
`hansk.stelz` sind Handles, `Timo` und `Sophie` sind Vornamen. Ohne diese
Schranke hielt `handleAusTaskname` jeden einwortigen Anzeigenamen für einen
Handle, machte daraus kleingeschrieben einen Suchschlüssel und nahm solche
Tasks aus der Lücken-Erkennung heraus — sie galten als versorgt, obwohl der
Handle geraten war.

#### Der Tag `ad-code`

Sobald zu einem Creator zum ersten Mal nutzbarer Content gesehen wurde, bekommt
sein Task den Tag **`ad-code`**. Anders als der Status bleibt er stehen, auch
wenn der Task weiterwandert — er hält eine Tatsache fest, keinen Zustand. Es
gibt deshalb kein Entfernen, und er wird auch dann gesetzt, wenn der Status
wegen der Leiter nicht mehr geändert wird.

> Die erste Fassung suchte nur nach `uppromote_gift` und übersah damit über
> hundert Altfälle aus der Handarbeits-Zeit — aufgefallen an einem Affiliate,
> dessen Paket nachweislich raus war und der trotzdem auf `ongeboardet` stand.
> Beim Erweitern solcher Filter lohnt die Gegenprobe ohne Filter.

---

### Affiliates aus UpPromote importieren

Knopf „Affiliates importieren" im Panel. Holt alle **aktiven** Affiliates der
Programme aus `UP_PROGRAMME` und legt die an, die noch fehlen.

**Erster Klick zählt nur**, zweiter legt an. Bei über hundert Datensätzen will
man vorher sehen, was passiert. Die Vorschau verfällt nach fünf Minuten.

Als „schon vorhanden" gilt, wer über **Handle oder E-Mail** zu einem
bestehenden Task passt. Tasks ohne Handle und ohne `igfu-mail` sind damit nicht
erkennbar — die würden doppelt angelegt. Vor einem Import also erst die Lücken
füllen.

#### Unsichtbare Tasks sichtbar machen (9.7)

`importLuecke()` ordnet ausschließlich über `handleVonTask(t)` und `t.mail` zu.
Ein Task, dem **beides** fehlt, gilt als nicht vorhanden — auch auf einem
Endstatus wie `ignore`, auch als `karteileiche`. `upImport()` legt die Person
dann neu an, und in ClickUp sieht das aus, als wäre ein abgeschlossener Task
wieder herausgeholt worden. Am 13.11.2026 im Prüfstand nachgemessen: ein Task
„Mara Kell" auf `ignore` ohne Markerzeilen, dazu ein aktiver Affiliate
`marakell.runs` — und der Import erzeugt einen zweiten Task.

**Der Tag `karteileiche` ändert daran nichts.** Die Schleife in `importLuecke()`
sammelt Handles und Mails über `alleTasks()`, ohne `t.leiche` zu prüfen. Eine
Leiche zählt deshalb nur dann als vergeben, wenn sie einen der beiden Schlüssel
trägt — der Tag allein ist für den Import unsichtbar. Wer in der Doku etwas
anderes liest, liest eine Fassung vor 9.7.

**Über den Namen zuzuordnen ist ausgeschlossen.** Das ist seit 7.5 bewusst
abgeschafft (siehe `handleAusTaskname` weiter oben), und es bleibt abgeschafft.
Gebaut wurde deshalb **Sichtbarkeit statt Raten**, an drei Stellen:

| Stelle | Was sie zeigt |
|---|---|
| `ohneSchluessel()` | alle Tasks ohne Handle **und** ohne Mail |
| `ohneSchluesselStill()` | davon die auf Endstatus oder mit `karteileiche` — die, die in keiner anderen Liste stehen |
| Vorschau in `upImport()` | beide Zahlen in derselben Meldung wie die Lücke |
| Standzeile `standAnzeigen()` | `ohneSchluessel().length`, ohne Zähllauf |
| Panel `zeigeOhneSchluessel()` | Abschnitt „Weder Handle noch Mail", direkt unter „Handles nachtragen" |

`ohneHandle()` und `ohneSchluesselStill()` überschneiden sich nicht: die erste
filtert Endstatus und Leichen heraus, die zweite zeigt genau die. Ein Task ohne
Handle, aber mit Mail steht nur unter „Handles nachtragen" — er ist ja
zuzuordnen.

`ohneSchluessel()` hat bewusst **keine `cuEingerichtet()`-Schranke**: ohne
Einrichtung ist `cuTasks` ohnehin leer, und eine Schranke hätte nur einen
stillen Weg zu einer falschen Null geschaffen. Die Standzeile zeigt die Zahl
deshalb auch ohne UpPromote-Token — sie kommt aus dem Task-Spiegel, nicht aus
UpPromote.

Der Abschnitt im Panel ist **Liste ohne Eingabefeld**. Diese Tasks sind
abgeschlossen; was dort nachgetragen wird, entscheidet Josia im Task selbst.
Mehr als 20 Einträge werden abgeschnitten („und N weitere"), damit das Panel
nicht zur Tapete wird.

Neue Tasks bekommen Titel `handle — Name`, Status nach der Leiter
(`ongeboardet`, bei Provision `hat sales`), die Instagram-Zeile und die Marker
`igfu-handle` und `igfu-mail`. Ohne Handle zusätzlich den Tag `handle-fehlt`.

**Der Tag aus dem Programm** (`upProgrammTag()`) kommt an zwei Stellen dran:
in `importAnlegen()` für neue Datensätze und in `upAbgleichen()` für die schon
vorhandenen. Die zweite Stelle ist die wichtigere — wer schon im CRM steht,
läuft dem Import nie wieder über den Weg, der zählt ihn nur noch als vergeben.
Gesetzt wird nur, **entfernt nie**: der Tag hält eine Zugehörigkeit fest und
gilt von Hand gesetzt genauso. Karteileichen bleiben auch hier unberührt.

Der Abgleich ordnet **nur über den Handle** zu. Ein Ambassador ohne Handle im
CRM bekommt seinen Tag deshalb nicht; das ist derselbe blinde Fleck wie bei
Status und Notiz und einer von mehreren Gründen, die Liste „Handles nachtragen"
leer zu halten.

**Die Vorschau zählt je Programm** (`upZaehlung()`, `upFremdZaehlung()`) und
nennt dabei auch die übersprungenen Programme mit Namen. Das ist nicht Zierde:
wird ein Programm in UpPromote umbenannt, fällt seine Zahl auf null, und ohne
diese Aufschlüsselung meldete der Import nur „0 neu" — nicht unterscheidbar
von „es ist wirklich nichts neu". Genau in dieser Lücke blieben bis November
2026 zwanzig aktive Affiliates unbemerkt außerhalb des CRM; aufgefallen ist es
erst, als eine davon sich selbst gemeldet hat.

**Der Unterhaltungs-Link lässt sich nicht aus dem Handle bauen.**
`selected_item_id` ist Metas interne, 39-stellige Unterhaltungs-ID; der Handle
kommt darin nicht vor und es gibt keine Rechenvorschrift. Der Link kann nur
gesetzt werden, wenn das Skript die Unterhaltung schon einmal gesehen hat —
`threadZuHandle()` schlägt im GM-Speicher nach. Viele Affiliates wurden nie
über das Partner-Postfach angeworben und haben schlicht keine.

### Notizen aus UpPromote

Zwei Felder am Affiliate werden als **ClickUp-Kommentar** übernommen, getrennt
beschriftet:

- `internal_note` — was ihr über den Affiliate notiert habt
- `personal_detail` — was der Affiliate selbst angegeben hat

Das passiert im UpPromote-Abgleich, also für **alle** passenden Tasks, nicht
nur für frisch importierte.

**Gegen Doppelungen** steht eine Kurzprüfsumme der Notiz als Markerzeile
`igfu-notiz` in der Beschreibung — bewusst dort und nicht im GM-Speicher, denn
der ist pro Browser: sonst postet der Mac, was Windows schon gepostet hat.
Ändert sich die Notiz, ändert sich die Prüfsumme und es kommt ein **neuer**
Kommentar dazu; der alte bleibt stehen, weil ein Verlauf hier nützlicher ist
als stilles Überschreiben.

Die Sperre liegt doppelt: einmal als Filter in `upAbgleichen`, einmal in
`notizUebertragen`. Ein Mutationstest, der nur eine davon entfernt, bleibt
deshalb wirkungslos — erst wenn beide fallen, kommt der Kommentar zweimal.

### Nachträglich verbinden

Wird später doch eine Unterhaltung angefangen, taucht sie im Postfach auf.
`scanRows` erkennt den Handle und verbindet sie über den Auftrag
`verbinden-handle` mit dem vorhandenen Task: Link und `igfu-thread` werden
nachgetragen, der Task wandert von `cuOhneThread` nach `cuTasks`. Ohne Zutun.

Das Anschreiben selbst ist **bewusst nicht automatisiert** — Nachrichten im
Namen des Nutzers verschickt das Skript nicht.

## 3b. Die Unterhaltungsliste auf instagram.com

Die Kennung steht an `props.threadRef.thread_key` — genau die aus der Adresse
`/direct/t/<id>/`. **Sie ist aus der Liste lesbar, ohne eine Unterhaltung zu
öffnen.** Das ist die entscheidende Eigenschaft: Öffnen würde sie als gelesen
markieren.

Name, Vorschau, Zeit und Lesestatus stehen dagegen nicht in den Props, sondern
nur im Relay-Speicher. Gerendert liegen sie als Zeilen im Text der Zeile:

```
[0] Name          „stadtpedal"
[1] Vorschau      „You: …" | „Liked a message" | „3 new messages"
[2] Relativzeit   „10m" | „6h" | „3d" | „2w"
[3] „Unread"      nur wenn ungelesen
```

**Zwei Fallen, beide real aufgetreten:**

1. **Der eigene Knopfstreifen hängt als Kind in der Zeile.** Liest man den Text
   naiv aus, liest sich das Skript seine eigene Beschriftung ein — und
   „Ungelesen" auf einem Chip wird zu Metas Lesestatus. Aus einer bloßen
   Reaktion wurde so eine offene Nachricht. `zeilenText()` überspringt
   `.igfu-tags` deshalb ausdrücklich.
2. **Instagram nennt nur den Abstand, nie den Zeitpunkt.** `igZeitpunkt()`
   rechnet „10m" und „3d" in einen Zeitpunkt zurück. Für eine Frist von 14 Tagen
   reicht Tagesgenauigkeit.

Bei ungelesenen Unterhaltungen ersetzt Instagram die Vorschau durch
„N new messages" und verschluckt damit den Text. Macht nichts: ungelesen heißt
ohnehin, dass das Gegenüber zuletzt geschrieben hat, und genau so wertet
`werZuletzt()` es aus.

Der Zeilentitel ist auf instagram.com häufig schon der Handle. Sieht er wie einer
aus — geprüft am **unveränderten** Titel —, wird er ohne Nachfrage übernommen.

---

### Der Status `ignore`

Seit dem 12.10.2026 gibt es in der Liste einen Status `ignore` (Typ „done") für
Profile, mit denen abgeschlossen ist. Er steht in `STATUS_ENDE` und ist damit
für die Statusleiter gesperrt — ohne diesen Eintrag hätte der UpPromote-Abgleich
solche Tasks beim nächsten Lauf wieder auf `hat sales` gezogen.

Dass `STATUS_ENDE` den Eintrag hat, war aber nur die halbe Absicherung: wo
*geprüft* wird, entscheidet mit. Seit 13.11.2026 sitzt die Prüfung in
`cuRequest` und liest ClickUp selbst, siehe Abschnitt 5, „Regel 2".

Nicht zu verwechseln mit dem **Tag** `ignore`, den das Skript bewusst nicht
auswertet. Der Status wirkt, das Tag nicht.

**Die Endstatus gelten an zwei Stellen, und beide müssen sie kennen:** im Skript
über `STATUS_ENDE`, und im geplanten Shopify-Lauf
(`~/.claude/scheduled-tasks/tzampas-warensendungen/SKILL.md`), der seine eigene
Statusleiter in Prosa mitbringt. Am 12.10.2026 kannte der Lauf `ignore` noch
nicht — eine Änderung an der Leiter muss immer dort mitgezogen werden.

### Keine eigene Ungelesen-Markierung mehr

Bis 6.0 trug jede Zeile einen eigenen „Ungelesen"-Knopf, dessen Zustand im
GM-Speicher unter `igfu:unread:v1` lag. **In 6.1 ist er entfallen**: Instagram
kann das selbst, und zwei Ungelesen-Zustände nebeneinander stiften nur
Verwirrung darüber, welcher gilt.

Der alte Schlüssel wird nicht mehr gelesen und auch **nicht gelöscht** — wer die
alten Markierungen noch braucht, findet sie in Tampermonkeys Speicher. Sicherungen
tragen jetzt `version: 3` und nur noch die Follow-ups; ältere Dateien mit
`unread` bleiben lesbar, das Feld wird übergangen.

---

## 4. Die Brücke zwischen den Welten

Jedes System kennt den Affiliate unter einem anderen Schlüssel:

```
Meta-Postfach ──── threadID
Marketplace ────── Bild-ID des Profilfotos
ClickUp ────────── Handle im Task-Namen  ("handle — Anzeigename")
UpPromote ──────── Handle  +  E-Mail
Shopify ────────── E-Mail
```

Verbunden wird über Markerzeilen in der **Task-Beschreibung**:

```
igfu-thread: <kennung>      Unterhaltung im Postfach der Business Suite
igfu-ig:     <kennung>      Unterhaltung auf instagram.com
igfu-iguser: <id>           Instagram-Benutzer-ID — der führende Schlüssel
igfu-handle: <handle>       Task ↔ UpPromote, Content, Marketplace
igfu-bild:   <bildID>       im Marketplace erfasster Task ↔ Unterhaltung
igfu-mail:   <adresse>      Task ↔ Shopify-Bestellung
igfu-ware:   <JJJJ-MM-TT>   Versanddatum, vom geplanten Lauf gesetzt
                            (das Skript liest es für die Frist mit)
```

**Der Handle steht an zwei Stellen, und das mit Absicht.** Im Task-Namen, weil
man ihn dort sieht und danach suchen kann. Und als Markerzeile, weil die die
**maßgebliche Bezugsstelle** ist: `handleVonTask()` liest erst den Marker, erst
dann den Namen. Eine Umbenennung in ClickUp kann die Zuordnung damit nicht mehr
stillschweigend zerreißen.

#### Der Partner-Ordner hat eine eigene Adressform

```
/direct/t/<kennung>                 aus der normalen Liste
/direct/partnerships/t/<kennung>    aus dem Partner-Ordner
```

Bis 9.5 stand das Muster `^/direct/t/…` an **zwei** Stellen im Skript — in
`igOffenerThread()` für die Kopfleiste und noch einmal in
`igOffeneUnterhaltung()` für den Kartenleser. Eine aus dem Partner-Ordner
geöffnete Unterhaltung galt damit als „keine offen":

- keine Kopfleiste, keine ClickUp-Karte,
- **der Handle wurde nie aus der Kontaktkarte gelesen** — Partner-Unterhaltungen
  lernten nur, was Titel und Vorschau hergaben,
- und `postfachMerken()` lief nicht.

Seit 9.5 steht das Muster genau einmal da, als `IG_OFFEN` bei den anderen
Pfad-Konstanten. **Achtung bei den Klammergruppen:** Gruppe 1 ist
`partnerships`, die Kennung steht in Gruppe 2.

**Die Adresse beweist nur den Partner-Ordner, nicht das Gegenteil.** Instagram
liefert eine Partner-Unterhaltung auch unter `/direct/t/<kennung>` aus — und
genau so baut das Skript seine eigenen Links, solange das Postfach unbekannt
ist. Würde das Fehlen von `partnerships` als `normal` gelernt, machte jeder
Klick auf einen solchen Link den richtigen Eintrag kaputt. Deshalb liefert
`igPostfachAusAdresse()` entweder `'partner'` oder gar nichts.

**Und `postfachLink()` fragt das Postfach.** Bis 9.5 schrieb es für jede
Unterhaltung die normale Adresse, auch für die im Partner-Ordner — am
11.11.2026 an `wander_cora` gemeldet. Ist das Postfach unbekannt, bleibt es bei
der normalen Form; die öffnet auch Partner-Unterhaltungen, nur im falschen
Ordner.

#### ClickUp gibt die Beschreibung nie so zurück, wie sie geschrieben wurde

Die Beschreibung ist **Markdown**, und ClickUp liefert sie in drei Fassungen,
von denen keine der geschriebene Text ist:

| Feld | was drinsteht |
|---|---|
| `markdown_description` | escaped — `igfu-handle: \_mondkalb\_`, E-Mails als `[a@b.test](mailto:a@b.test)` |
| `description` | gerendert — `igfu-handle: mondkalb` |
| `text_content` | gerendert, wie `description` |

Ein Paar **umschließender** Unterstriche ist in Markdown Kursivschrift. Beim
Rendern verschwinden sie, der Handle `_mondkalb_` wird zu `mondkalb`. Unterstriche
**innerhalb** eines Wortes sind keine Auszeichnung — `malin_rheinfeld` und
`branded_content_ad` kommen heil durch. Betroffen sind also die Handles mit
führendem oder schließendem Unterstrich.

Daraus folgen zwei Regeln, beide seit 9.5 im Code:

- **Gelesen wird `markdown_description` zuerst**, und jeder `…AusText()`-Leser
  geht durch `markerText()`, das Escapes und Linkklammern auflöst. Die
  gerenderten Fassungen bleiben nur als Rückfall.
- **Geschrieben wird escaped**: `markerWert()` setzt vor jeden Unterstrich einen
  Backslash, damit ClickUp ihn als Zeichen speichert statt als Auszeichnung.

> **Ein Fall, in dem das Escape beim Anlegen nicht gehalten hat.** Am
> 13.11.2026 wurden alle Handles des CRM mit Unterstrich an einer Wortgrenze
> durchgesehen. Einer war schwerer beschädigt als die `_mondkalb_`-Klasse:
> `__nebelhorn__` stand in der **Markdown**-Fassung als `**nebelhorn**`. Ein
> doppelter Unterstrich ist Fettschrift, und ClickUp hat sie beim Anlegen in
> die eigene Schreibweise überführt — der Unterstrich war damit auch dort weg,
> wo `markerText()` ihn sonst zurückholt.
>
> Die Folge ist härter als ein verstümmelter Handle: `handleAusText()` sucht
> `igfu-handle:` gefolgt von `[a-z0-9._]`, und ein `*` passt da nicht. Die Zeile
> liefert **gar keinen** Handle, und `handleAusTaskname()` scheitert am selben
> Zeichen im Namen. Der Task war für das Skript handle-los, ohne dass er in der
> Liste „Handles nachtragen" aufgetaucht wäre — er trug ja einen.
>
> Ein erneutes Schreiben derselben Zeile in der `markerWert()`-Form
> (`igfu-handle: \_\_nebelhorn\_\_`) hat gehalten, nachgelesen an
> `markdown_description`. Auch `dariia\_\_melnychenko`, `julia\_\_bds`,
> `miitchel\_\_` und `\_\_alpenmaedchen` stehen heil im Bestand. Das Escape
> trägt also; verloren ging es nur in diesem einen Fall beim Anlegen, und nur
> dort, wo ein Paar **vorne und hinten** steht. `__nebelhorn__` ist der einzige
> Handle im CRM mit dieser Form.

> **Warum das lange unbemerkt blieb.** Der Prüfstand legte bis 9.4 dieselbe
> Zeichenkette in `description` und `text_content` und lieferte
> `markdown_description` gar nicht. Damit war der Rundlauf durch ClickUp im Test
> buchstabengleich — eine Eigenschaft, die die echte Schnittstelle nie hatte.
> 635 Prüfungen waren grün, während im Bestand Handles verstümmelt wurden.
> Seit 9.5 bildet `alsApiTask()` im Prüfstand alle drei Fassungen nach,
> einschließlich der Kursiv-Regel.
>
> Gemeldet wurde es am 11.11.2026 als „`_mondkalb_` wird nicht erkannt". Ihr Task
> hatte keine `igfu-ig`-Zeile, der Handle war der einzige Schlüssel — und der
> wurde als `mondkalb` gelesen. Zusätzlich hatte das Skript aus dem verstümmelten
> Handle schon einen falschen Anschreib-Link gebaut (`ig.me/m/mondkalb`). Weil
> seit 9.2 der Name der Markerzeile folgt, wanderte der Schaden außerdem in
> Task-Namen: `_jul_bananas_` stand am selben Tag als `jul_bananas` da.

### Wie ein importierter Task seine Unterhaltung findet

Aus UpPromote importierte Tasks haben beim Anlegen keine `igfu-thread`-Zeile,
weil mit den meisten dieser Affiliates nie über das Partner-Postfach geschrieben
wurde. Verbunden wird nachträglich, und zwar über zwei Wege in dieser Reihenfolge:

```
Unterhaltung im Postfach
        │
        ├── Benutzer-ID?     ──ja──► Task mit gleichem igfu-iguser   (verbinden-handle)
        │   (props.threadRef
        │    .users[0].id)
        │
        ├── Handle bekannt?  ──ja──► Task mit gleichem igfu-handle   (verbinden-handle)
        │   (Vorschautext,
        │    Kontaktkarte)
        │
        └── nein ──► Anzeigename  ──► Task mit gleichem Namen        (Namensbrücke)
```

#### Warum die Benutzer-ID ganz oben steht

Sie ist die einzige Angabe, die **nicht aus gelesenem Seitentext** stammt,
sondern aus den Props der Zeile. Am 14.10.2026 an der echten Liste gemessen:

* `users` trägt in beiden Postfächern **genau einen** Eintrag, und nie das
  eigene Konto — in den Partner-Nachrichten wie in den normalen DMs.
* Die ID bleibt über ein Neuladen gleich; zwei Durchläufe lieferten
  byte-identische Listen.
* Für dieselbe Person ist sie in beiden Ordnern dieselbe, obwohl die
  Thread-Kennungen verschieden sind. An der echten Liste nachgemessen: eine
  Affiliate mit zwei Unterhaltungen, zwei Kennungen, eine Benutzer-ID. Über
  den Namen wäre das nicht zu entscheiden gewesen — über die ID fällt es von
  selbst zusammen.

Einmal gesetzt, wird sie nie überschrieben: es gibt keine bessere Quelle, die
sie korrigieren könnte.

Geschrieben wird sie an zwei Stellen, und die zweite ist die wichtigere:

* beim **Verknüpfen** einer Unterhaltung, in `threadAnhaengen()`
* **nachträglich** an Tasks, die ihre Unterhaltung längst haben — sonst bekäme
  nur Neues einen Schlüssel, und der Bestand bliebe ohne. Ausgelöst wird das
  beim Lesen der Zeile, nicht durch „Aktualisieren": einmal durch beide
  Postfächer scrollen genügt, danach ist `task.nutzer` belegt und es passiert
  nichts mehr.

#### Wie verglichen wird — an der echten Liste entwickelt

`namensform()` faltet beide Seiten auf eine vergleichbare Form:

```
normalize('NFKD')  →  Schmuckschrift wird zu schlichten Buchstaben
\p{M} entfernen    →  „Wäschl" und „Waschl" werden gleich
toLowerCase        →  Großschreibung spielt keine Rolle
[^\p{L}\p{N}] → ' ' →  Satzzeichen, Emoji, Striche fallen weg
```

**`NFKD` ist das Entscheidende.** Instagram-Anzeigenamen stecken oft in
Schmuckschrift, und die besteht aus eigenen Unicode-Zeichen — `𝒟ℴ𝓇ℯ𝓉𝓉𝒶` ist
nicht `Doretta`, und `toLowerCase()` ändert daran nichts. Am 06.10.2026 an der
echten Liste geprüft:

| Anzeigename bei Meta | gelesen als |
|---|---|
| `𝒟ℴ𝓇ℯ𝓉𝓉𝒶` | `doretta` |
| `𝗟𝗶𝘀𝗮 𝗙𝗲𝗹𝗯𝗲𝗿` | `lisa felber` |
| `N o R d \| Nordin Makuba` | `z a b e nordin makuba` |
| `ᴀɴᴊᴀ` | `ᴀɴᴊᴀ` — Kapitälchen haben keine Entsprechung |

Verglichen wird dann auf drei Wegen:

1. **Beide Namen sind gleich.** `Mara Kell NRNS` ↔ `anna_bolko_cali — Mara Kell NRNS`
2. **Alle Wortteile des Task-Namens kommen im Titel vor.** Instagram-Namen
   tragen Beiwerk, das in ClickUp nicht steht:
   `N o R d | Nordin Makuba` ↔ `nordfit_ — Nordin Makuba`
3. **Der Titel ist selbst ein Handle.** `stadtpedal` ↔ Task `stadtpedal`
4. **Ein einzelnes Wort, das lang genug ist, um dafür geradezustehen.**
   `HildaLarissa` ↔ `hildakiefler — HildaLarissa`. Die Grenze liegt bei acht
   Zeichen: ein zwölfstelliger Fantasiename gibt es einmal, ein fünfstelliger
   Vorname wie `Timo` passt auf jeden Zweiten.

Die beiden Schranken bleiben: ein **einzelnes Wort** zählt nur, wenn es als
Handle geschrieben ist — geprüft am unveränderten Titel, nicht an der
kleingeschriebenen Form, sonst wird aus jedem Vornamen ein Handle. Und es muss
**genau ein** Task passen.

**Die Namensbrücke ist der Normalfall, nicht die Ausnahme.** Bei normalen
Instagram-DMs zeigt Meta in der Liste fast immer den Anzeigenamen und nirgends
den Handle — der Handle steht nur im Vorschautext („handle gefällt …") oder in
der Kontaktkarte der geöffneten Unterhaltung. Der Anzeigename dagegen ist genau
das, was bei einem importierten Task im Namen steht, weil er aus Vor- und
Nachnamen des Affiliates gebaut wurde.

Verglichen wird über `namensform()`: Kleinschreibung, Satzzeichen und Emoji
fallen weg, mehrfache Leerzeichen werden zu einem. Zwei Schranken verhindern,
dass geraten wird:

1. **Mindestens zwei Wortteile.** Ein einzelner Vorname („Timo") passt in jeder
   Liste auf mehrere Leute.
2. **Genau ein passender Task.** Bei zwei Treffern bleibt die Unterhaltung
   unverbunden — eine Wahl wäre geraten.

Sobald die Verbindung steht, läuft der Rest von selbst: der nächste Scan setzt
das Startdatum auf das Datum der letzten Nachricht, und `fristFuer()` leitet
daraus die Nachfass-Frist ab.

**Was die Brücke nicht kann:** Ändert jemand seinen Anzeigenamen auf Instagram,
passt er nicht mehr. Und zwei verschiedene Leute mit demselben Anzeigenamen
können nicht unterschieden werden — darum die zweite Schranke.

### Eine Person, ein Task — auch bei zwei Unterhaltungen

Dieselbe Person kann zweimal im Postfach stehen: einmal als Partner-Nachricht,
einmal als normale DM. Das darf **nicht** in zwei Datensätzen landen. Zwei
Einträge für eine Person sind im CRM schlimmer als eine Beschreibung mit zwei
Links — der Status steht dann an zwei Stellen und widerspricht sich.

Deshalb trägt ein Task **mehrere** `igfu-thread`-Zeilen:

```
[Unterhaltung im Postfach öffnen](…selected_item_id=A…)

Instagram: @handle

---
Vom Postfach-Skript verwaltet. Die folgenden Zeilen bitte nicht ändern.
igfu-thread: A
igfu-handle: handle

[Weitere Unterhaltung im Postfach öffnen](…selected_item_id=B…)
igfu-thread: B
```

- `threadsAusText()` liest **alle** Markerzeilen, `taskAufbereiten()` legt sie in
  `tids` ab, `tid` bleibt die erste.
- `cuTasksLaden()` trägt den Task unter **jeder** Thread-ID in `cuTasks` ein.
  Deshalb muss `alleTasks()` nach `taskId` entdoppeln, sonst arbeitet jede
  Automatik ihn zweimal ab.
- `cuTaskSichern()` legt keinen zweiten Task an, wenn zu dem Handle schon einer
  existiert, sondern hängt die Unterhaltung über `threadAnhaengen()` dort an.
  Karteileichen zählen dabei nicht mit, die sind absichtlich stillgelegt.

#### Drei Löcher, durch die trotzdem Dubletten entstanden sind

Die beiden Sperren in `cuTaskSichern()` — erst `cuTasks[tid]`, dann die Suche
über den Handle — haben zweimal nicht gegriffen. Nachgewiesen an zwei Paaren im
CRM, und es waren zwei verschiedene Ursachen:

**1. Nebenläufigkeit.** Zwischen der Prüfung und dem Eintrag in `cuTasks` liegt
das Anlegen selbst. Solange der `POST` unterwegs ist, sieht ein zweiter Lauf die
Sperre noch nicht — beide kommen durch, beide legen an. Belegt an den beiden
Tasks für „Maria": gleiche Thread-Kennung, gleiche Bild-ID, **1,8 Sekunden**
auseinander (`9000000007998` und `9000000009812`).

Nebenläufig wird das, weil `crmKlick()` nicht an der Warteschlange hängt.
`abarbeiten()` sperrt sich über `cuLaeuft` gegen sich selbst, einen Klick auf
die CRM-Pille hält das aber nicht auf — und genau der wartet vorher noch auf
`handleBeschaffen()`, kann also beliebig lange offen stehen.

Seit 9.0 liegt in `cuAnlage` je Unterhaltung ein Platzhalter, und zwar **vor dem
ersten `await`**. Der zweite Lauf wartet auf das Ergebnis des ersten statt selbst
anzulegen. Der Platzhalter wird auch nach einem Fehler wieder entfernt, sonst
läuft jeder weitere Versuch für diese Unterhaltung in denselben Fehler.

**2. Ein Spiegel, der nicht stimmt.** `cuTasks` ist nur ein Spiegel. Er kann aus
einem zweiten Tab stammen, von einem zweiten Rechner — `GM_addValueChangeListener`
hängt nur an `igfu:v1`, nicht an `clickup:tasks:v1`, ein Tab erfährt also nichts
von den Tasks des anderen — oder von einem Anlegen, dessen Antwort unterwegs
verloren ging: der Task steht dann in ClickUp, aber nicht im Spiegel. In allen
drei Fällen sind **beide** Sperren blind.

Belegt an den beiden Tasks für „saskia.balder": gleiche Thread-Kennung *und*
gleicher Handle, **acht Minuten** auseinander. Nach acht Minuten kann es keine
Nebenläufigkeit mehr sein; der erste Task stand zu diesem Zeitpunkt einfach nicht
im Spiegel.

Seit 9.0 erneuert `cuTaskAnlegen()` den Stand, wenn er älter als
`CU_STAND_FRISCH` (eine Minute) ist, und prüft danach noch einmal. Dafür gibt es
`cuGeladen` — `stand` aus `cuSpeichern()` taugt nicht, das wird bei **jeder**
lokalen Änderung neu gesetzt und sagt nichts darüber, wie alt die Kenntnis der
Liste ist. Scheitert das Erneuern, wird **nicht** angelegt: der Fehler ist
`wiederholbar`, der Auftrag bleibt in der Warteschlange stehen und kommt von
allein wieder. Lieber später als doppelt.

Teuer ist das nicht — hierher kommt nur, wer überhaupt keinen Task gefunden hat,
und vier Lesezugriffe sind billiger als ein zweiter Datensatz im CRM.

**3. Eine Sperre, die stehen blieb.** `uebernehmen()` setzt `cuLaeuft` und hat es
auf dem Weg „in ClickUp fehlt nichts" nicht wieder fallen lassen — bis zum
nächsten Neuladen der Seite. Danach stiegen `abarbeiten()` **und**
`cuAktualisieren()` beide sofort wieder aus: die Warteschlange lief nicht mehr,
und der Stand wurde nie wieder gelesen. Ein Klick auf die CRM-Pille legte dann
gegen einen Spiegel an, der nicht mehr aktuell werden konnte. Das ist der Weg,
auf dem Ursache 2 ohne zweiten Tab entsteht.

#### Eine Dublette darf sich nicht selbst verstecken

Stehen zwei Tasks unter derselben Thread-Kennung, muss `cuTasksLaden()` sich beim
Aufbau des Index für einen entscheiden — der getaggte gewinnt, bei Gleichstand
der zuletzt gefundene. Der Verlierer war danach **nirgends** mehr zu sehen, weder
in `cuTasks` noch in `cuOhneThread`. Eine Dublette versteckte sich damit selbst,
und deshalb sind die beiden „Maria"-Tasks zwei Wochen unentdeckt geblieben.

Seit 9.0 sammelt `cuTasksLaden()` beides in `cuDubletten`:

- zwei Tasks unter derselben Thread-Kennung,
- zwei Tasks mit demselben Handle (`handleVonTask()`, also Markerzeile vor Name).

Karteileichen zählen nicht mit — die sind absichtlich stillgelegt, dafür gibt es
den Tag. Je Task-Paar gibt es genau einen Eintrag, der erste Grund gewinnt: zwei
Tasks können sich eine Unterhaltung *und* den Handle teilen, oder gleich zwei
Unterhaltungen. `zeigeDubletten()` stellt die Paare ins Panel, mit Link auf beide
Tasks.

**Zusammengelegt oder gelöscht wird dort nichts.** Welcher Datensatz der richtige
ist, entscheidet Josia, und der andere wird über den Leichen-Tag stillgelegt —
gelöscht holt ihn der nächste UpPromote-Import zurück (siehe
[Der Tag `karteileiche`](#der-tag-karteileiche)).

#### Eine Karteileiche darf keinen Registerplatz wegnehmen

`cuTasksLaden()` baut drei Register auf: nach Unterhaltung (`cuTasks`), nach
Profilbild (`cuBilder`) und nach Instagram-Benutzer-ID (`cuNutzer`). Bis 9.3
nahm nur das letzte Karteileichen aus. Die anderen zwei entschieden nach
Follow-Tag beziehungsweise erstem Fund — eine stillgelegte Dublette konnte den
gültigen Task also aus seinem eigenen Register drängen.

**Die Folge war still.** Danach greift in `vormerken()` die Schranke, die für
einen stillgelegten Task gar keinen Auftrag mehr vormerkt, und die Person fällt
aus jeder Automatik heraus — obwohl ihr gültiger Task unverändert daneben steht.
Nichts bricht, nichts meldet sich.

Seit 9.4 gilt in beiden Registern eine Regel:

> Eine Karteileiche darf einen Registerplatz nur besetzen, solange ihn kein
> gültiger Task beansprucht. Sie weicht immer, und sie verdrängt nie.

**Warum nicht einfach aussperren**, so wie `cuNutzer` es tut? Weil die drei
Register nicht dasselbe leisten:

| Register | wer es liest | Leiche ganz heraus? |
|---|---|---|
| `cuNutzer` | nur `scanRows()`, zum Verknüpfen | ja — so ist es seit 7.5 |
| `cuBilder` | Verknüpfen **und** die Pille im Creator Hub | nein: steht dort nichts, bietet die Pille „ins CRM +" an und legt für eine stillgelegte Person einen neuen Task an |
| `cuTasks` | Verknüpfen, die Schranke in `vormerken()` **und** `uebernehmen()` | nein: `uebernehmen()` legt für jede Unterhaltung ohne Eintrag einen Task an — eine ausgesperrte Leiche wäre eine Wiederbelebungsmaschine |

Deshalb bleibt die Leiche in beiden Fällen **Rückfallplatz** und verliert nur
gegen einen gültigen Task.

**Ein drittes Loch auf demselben Weg**, am 11.11.2026 gefunden: `scanRows()`
merkte den Auftrag `verbinden` vor, sobald im Bild-Register ein Task ohne
Unterhaltung stand — ohne zu prüfen, ob er stillgelegt ist. Die Nachbarzeile für
`verbinden-handle` prüft das seit langem, diese nicht. Die Leiche hätte die
Unterhaltung angehängt bekommen und mit ihr den Platz im Thread-Register. Die
Prüfung steht jetzt an beiden Enden, auch in `ausfuehren()`: Aufträge liegen im
GM-Speicher und überleben den Versionswechsel.

**Für die Handarbeit heißt das:** Eine Dublette stillzulegen ist wieder ein
einziger Schritt. Bis 9.3 mussten aus der Leiche zusätzlich die Zeilen mit
Unterhaltungs-Kennung und Bild-ID heraus, sonst richtete der Tag allein nichts
aus — genau deshalb wurden sie am 19.10. und am 30.10.2026 von Hand entfernt.
Das ist ab 9.4 Sorgfalt, nicht Pflicht.

#### Die Herkunft einer Kennung wird festgehalten, nicht geraten

Bis 6.8 stand jede Unterhaltung unter `igfu-thread:`, und woher sie stammte,
wurde an der **Länge** der Kennung abgelesen: 39 Stellen hieß Business Suite,
kürzer hieß Instagram.

**Die Annahme war falsch.** Am 13.10.2026 widerlegt an `nachtruhe_`:
`9000000000007942` ist 16-stellig und stammt trotzdem aus dem alten Postfach.
Der daraus gebaute Instagram-Link öffnete nur den Posteingang, keine
Unterhaltung — und in der Umzugsliste fehlte der Task, weil er als längst
umgezogen galt.

Seitdem gibt es zwei Markerzeilen, und beim Schreiben entscheidet `isIG()` —
also wo das Skript gerade läuft —, nicht das Aussehen der Kennung.

Die einmalige Reparatur **„Kennungen richtigstellen"** stellt den Altbestand um:
Steht in derselben Beschreibung ein `instagram.com/direct/t/<kennung>`, gehört
die Kennung zu Instagram. Das ist kein Raten, sondern eine Tatsache aus dem
Dokument selbst.

#### Welcher Schlüssel wofür — und warum das Profilbild gewinnt

```
Partner-Nachricht  ─┐
                    ├─ gleiche Bild-ID  ──► derselbe Task
normale DM         ─┘
```

Zum Zusammenführen stehen drei Schlüssel zur Wahl, und sie sind sehr
unterschiedlich brauchbar:

| Schlüssel | Bei Partner-Nachrichten | Bei normalen DMs |
|---|---|---|
| Handle | oft im Vorschautext („handle gefällt …") | **so gut wie nie** |
| Anzeigename | vorhanden | vorhanden, aber selten „Vorname Nachname" |
| **Bild-ID des Profilfotos** | **immer** | **immer** |

Am 06.10.2026 im Postfach gemessen: von neun normalen DMs hatten **null** einen
bekannten Handle. Der Vorschautext lautet dort „Name: Text" und nennt den Handle
nicht. Damit fällt der Schlüssel genau dort aus, wo er gebraucht würde.

Die Bild-ID steckt dagegen in der Adresse des Profilfotos und ist an jeder Zeile
da. Zwei Unterhaltungen derselben Person haben dieselbe. Deshalb führt
`scanRows()` über sie zusammen, wenn `cuBilder[bild]` einen Task liefert, der
schon eine Unterhaltung hat.

**Die Brücke wächst mit.** `threadAnhaengen()` schreibt die Bild-ID in den Task,
wenn er noch keine hat. Ein aus UpPromote importierter Task bringt keine mit —
UpPromote kennt kein Meta-Profilbild. Er lernt sie beim ersten Kontakt und findet
darüber jede weitere Unterhaltung derselben Person, ohne Handle und ohne
Namensvergleich.

**Was sie nicht kann:** einen importierten Task, der noch nie eine Unterhaltung
hatte, findet sie nicht. Der erste Kontakt läuft über den Namen, danach
übernimmt das Bild.

**Das Startdatum wandert nur nach vorn.** Sonst setzt die ältere Unterhaltung
zurück, was die neuere gerade gesetzt hat, und das in jedem Durchlauf — eine
Endlosschleife. Für die Nachfass-Frist zählt ohnehin die letzte Aktivität, also
die spätere der beiden. Die Schranke steht an zwei Stellen: beim Vormerken in
`scanRows()` und beim Ausführen, weil ein Auftrag aus der gespeicherten
Warteschlange älter sein kann als der Stand.

### Die Meta Conversations API

Der Instagram-Handle steht im Postfach **nirgends in der Liste**. Bei normalen DMs
lautet der Vorschautext „Name: Text", und der Anzeigename trägt meist nur den
Vornamen plus Beiwerk. Am 06.10.2026 gemessen: **null von neun** Unterhaltungen
mit bekanntem Handle.

Die Conversations-API nennt ihn direkt:

```
GET https://graph.facebook.com/v24.0/<PAGE-ID>/conversations
    ?platform=instagram&fields=participants,updated_time&limit=50
Authorization: Bearer <PAGE-TOKEN>
```

- **Seiten-ID**: steht als `asset_id` in jeder Postfach-Adresse — für Tzampas Food
  `9000000000004212`. Einmal gesehen, wird sie behalten.
- **Token**: als Kopfzeile, nicht als Parameter. In der Adresse stünde er in jedem
  Protokoll und jeder Fehlermeldung.
- Geblättert wird über `paging.next`; die Adresse kommt vollständig zurück.
- Die eigene Seite steht bei den Teilnehmern mit drin und fällt über ihre ID raus.

**Kein Öffnen, kein Lesestatus.** Das ist der Grund, warum dieser Weg gegenüber
dem Auslesen der Kontaktkarte gewonnen hat: eine Unterhaltung zu öffnen markiert
sie bei Meta als gelesen, und das kommt nicht in Frage.

#### Der exakte Schlüssel: die geöffnete Unterhaltung

Die **Liste** auf instagram.com gibt den Handle nicht her — dort steht nur der
Anzeigename, und „Anja" passt auf zu viele. Die **geöffnete Unterhaltung** gibt
ihn her: im Gesprächskopf steht ein Profillink.

```
/direct/t/900000000006652/   ← die Kennung, in der Adresse
/hey.mira/                   ← der Handle, im Gesprächskopf
```

Vom eigenen Konto unterscheidet er sich daran, dass er **Text trägt**. Die Links
in der linken Leiste sind reine Symbole. Am 13.10.2026 nachgemessen:

| Link | x | Text |
|---|---|---|
| `/tzampasfood/` | 12 | — |
| `/hey.mira/` | 488 | „Anja\nhey.mira" |

`igOffeneUnterhaltung()` liest beides aus, `karteAuslesen()` ruft es alle drei
Sekunden auf und verbindet sofort. **Damit braucht es keinen Namensvergleich
mehr**, sobald eine Unterhaltung einmal offen war — und geöffnet wird sie beim
Arbeiten ohnehin.

Das ist der verlässlichste Weg, den es ohne Token gibt: keine Zusatzabfrage an
Instagram, kein Raten, und der Handle kommt aus derselben Quelle wie das Profil.

##### In Partner-Unterhaltungen sieht das anders aus

Die Regel oben wurde an normalen DMs entwickelt und galt dort. In einer
**Partner-Unterhaltung** stimmt sie nicht, am 15.10.2026 nachgemessen:

* **Kein** Profillink trägt Text — auch der auf das Gegenüber nicht.
* Der Schrägstrich am Ende fehlt: `/<handle>` statt `/<handle>/`.

Bis 7.6 fand der Leser dort deshalb grundsätzlich nichts, und Partner ohne
sprechenden Anzeigenamen blieben dauerhaft unverbunden.

Unterschieden wird über die **Navigationsleiste**. Sie enthält auf jeder Seite
„Entdecken", „Reels" und das eigene Konto. Ein Profillink, der sich mit einem
davon einen nahen Vorfahren teilt, gehört dir — alle anderen kommen als
Gegenüber infrage. Am 19.10.2026 gemessen:

| Link | nächster Vorfahr mit „Entdecken" |
|---|---|
| eigenes Konto | Ebene 4 |
| Gegenüber | in zwölf Ebenen nicht gefunden |

Geprüft wird nur bis knapp unter den Seitenkörper. Der enthält die Leiste
immer, und ohne diese Grenze läge jeder Link „in der Leiste" — ein stiller
Totalausfall statt eines sichtbaren Fehlers.

**Bleibt kein Kandidat übrig, ist das Ergebnis „kein Handle".** Das klingt
selbstverständlich, war es aber nicht: In 7.7 stand hier „bleibt genau einer
übrig, nimm ihn". In Partner-Unterhaltungen, in denen das Gegenüber gar nicht
verlinkt ist — auch das kommt vor —, blieb nur die Navigationsleiste übrig.
Sieben Creator-Tasks bekamen dadurch `tzampasfood` als Handle, und weil
mehrere Unterhaltungen denselben Handle trugen, wurden sie als dieselbe Person
behandelt und zu einem Task zusammengeführt. Zwei fremde Personen in einem
Datensatz.

Zusätzlich lernt das Skript das eigene Konto aus der Leiste und merkt es sich.
Zwei Schranken für dieselbe Sache, mit Absicht: eine davon hat gefehlt.

##### Der Speicher heilt sich selbst

Zwei Vorkehrungen, damit ein einmal falsch gelesener Handle nicht ewig stehen
bleibt:

* Die geöffnete Unterhaltung darf einen früheren Wert **derselben** Güte
  ersetzen. Vorher überschrieb nur eine höhere Güte, und ein falscher
  `karte`-Wert war damit unsterblich — auch nachdem der Lesefehler behoben war.
* Einmalig je Konto werden alle gespeicherten Handles entfernt, die dem
  eigenen Konto entsprechen. Sie sind wertlos und blockieren aktiv die Suche
  nach dem richtigen, weil `handleBeschaffen()` bei bekanntem Handle aufhört.

##### Ein Handle wird erst beim zweiten gleichen Lesen übernommen

`karteStabil()`, seit 9.2. Die Kennung kommt aus der **Adresszeile**, der Handle
aus den **Profillinks des Dokuments** — und beides wechselt beim Öffnen einer
anderen Unterhaltung nicht im selben Augenblick. Für einen Moment steht die neue
Kennung neben dem alten Handle.

Am 10.11.2026 ist genau das passiert, zweimal in einer Sitzung mit viel
Navigation: ein fremder Handle landete an einer Kennung und von dort über den
Namensauftrag in den Task-Namen. Betroffen waren `Task E` (Marker
`leona_qrs`, Name auf `vreni.weise` gesetzt) und `Task C` (Marker
`berit.ohnegrenzen`, Name auf `tilda_gerold_on_tour`). Die Markerzeilen
blieben beide richtig — nur die Anzeige war falsch.

Das Fenster schließt eine zweite, gleiche Lesung. Der Takt des Kartenlesers
liegt bei drei Sekunden; darauf zu warten wäre unnötig lang, deshalb schiebt
`karteStabil()` bei einer Änderung eine **Nachprobe nach 500 ms** nach. Beide
Leser, `instagram.com` und das alte Postfach, laufen durch diese Prüfung.

##### Ein Handle aus der Karte gehört in die Markerzeile

`markerNachtragen()`. Bis 9.1 zog allein der Namensauftrag nach, und der nahm
seinen Wert aus dem Seitenspeicher — über diesen Weg kam der Schaden oben
zustande, während `igfu-handle` leer blieb. Seit 9.2 setzt der Auftrag
`'handle'` **Marker und Name zusammen**, und nur dann, wenn der Task noch
keinen Marker hat. Ein vorhandener Marker wird nie überschrieben.

Widerspricht der gelesene Handle einem vorhandenen Marker, **ändert der Auftrag
gar nichts** und meldet den Widerspruch. Welche der beiden Quellen falsch ist,
kann das Skript nicht wissen; das ist eine Entscheidung für Josia.

##### Der Zeilentitel ist eine schwache Quelle

Auf instagram.com steht in der Zeile häufig der Handle selbst. Übernommen wird
er, aber nur mit niedriger Güte — er kann geraten sein:
„flo" ist handle-förmig, aber es ist der Anzeigename von `flo.auf.zeit`.

Schaden richtet das keinen an, solange die geöffnete Unterhaltung ihn
überschreiben darf — siehe oben. Eine Schranke „nur übernehmen, wenn ein Task
diesen Handle trägt" stand hier kurzzeitig und war falsch: beim Kaltstart ist
die Task-Liste noch leer, und dann fielen auch richtige Handles weg.

##### Der Namensauftrag richtet den Namen am Marker aus

Der Auftrag `'name'` nimmt seinen Handle seit 9.2 aus `task.handle`, also aus
der Markerzeile — nie aus `handleVon(tid)`. Die Regel „Markerzeile schlägt Name"
gilt damit auch hier, und sie gilt in beide Richtungen: ein Handle, der nicht
gut genug für die Markerzeile ist, hat im Namen nichts zu suchen.

Nebenwirkung, und eine erwünschte: beschädigte Namen **heilen von allein**,
sobald die Unterhaltung in der Liste steht. `namenRichtigstellen()` erledigt
dasselbe für den ganzen Bestand auf einen Knopfdruck — gebraucht wird es für
Datensätze ohne Unterhaltung und für solche, deren Unterhaltung niemand mehr
öffnet.

Der Abgleich in `handleMerken()` steht dafür **vor** der Schranke `geaendert`.
Dahinter lief er nur in dem Takt, in dem dieser Speicher zufällig auch etwas
Neues lernte — bei einer Unterhaltung, zu der Bild, Datum und Handle längst
bekannt sind, also nie. Aufgefallen ist das erst der Mutationsprüfung: der
zugehörige Test war grün, obwohl die Regel ausgebaut war.

Dafür steht er seit 9.3 hinter einer zweiten Schranke: `nameVersucht`, ein
`Set` von Kennungen, lässt **einen Versuch je Seitenaufruf** zu. Der Abgleich
läuft in jedem Takt des Kartenlesers, und kommen Name und Marker durch das
Umbenennen nicht zur Deckung — der `PUT` scheitert still, ClickUp normalisiert
den Namen —, legte sich der Auftrag sonst endlos nach. Genau diese Falle hat am
06.10.2026 beim Startdatum das Laden blockiert, siehe `vormerken()`. Hilft der
erste Versuch nicht, hilft der zweite auch nicht; beim nächsten Laden wird es
ohnehin neu versucht. Auch das kam aus der Mutationsprüfung: der Mutant lief
nicht rot, sondern nie fertig.

#### Die Brücke über den Zeitpunkt

Die Unterhaltungs-ID der API (`t_…`) ist **nicht** das `selected_item_id`, mit dem
das Postfach arbeitet. Gemeinsam haben beide den Zeitpunkt der letzten Nachricht —
derselbe Vorgang, auf die Sekunde.

```
API:      username ──┐
                     ├── gleicher Zeitpunkt (±2 min) ──► Handle ↔ threadID
Postfach: threadID ──┘
```

Zugeordnet wird nur, wenn **genau ein** Fund in das Zeitfenster fällt. Bei zwei
Treffern wäre es geraten, und ein falscher Handle verknüpft den falschen Creator.
Der Handle landet dann über `handleMerken(tid, h, 'api')` im üblichen Speicher,
und von da an greift die vorhandene Handle-Brücke — am Rest ändert sich nichts.

In `GUETE` steht `api` zwischen `karte` und `hand`: verlässlicher als alles
Ausgelesene, aber Josias eigene Eingabe steht darüber.

### Falsch verbundene Unterhaltungen (9.6)

`widersprueche()` und `verbindungenPruefen()`, Menüpunkt **„Falsch verbundene
Unterhaltungen finden"**, Abschnitt im Panel **„Unterhaltung passt nicht zum
Task"**, Ergebnis im GM-Speicher unter `clickup:widersprueche:v1`
(`{ stand, liste }`).

**Warum es das braucht.** Name und Markerzeile sind seit 9.2 und 9.5
gegeneinander abgesichert — die Kante Unterhaltung↔Task ist es nicht. Sie
entsteht genau einmal (beim Anlegen, in `threadAnhaengen()`, über das
Bild- oder das Benutzer-Register) und wird danach von keiner Regel mehr
nachgerechnet. Ein Fehlgriff ist damit dauerhaft. Drei belegte Fälle:
`limes_dore` an `lebenmitkatzenbande` (Task A, am 13.11.2026 getrennt),
`tilda_gerold_on_tour` an Berits Task Task C (Kennung
900000000004067, am 13.11.2026 noch offen), `branded_content_ad` an Opel
(Task D, am 11.11.2026 entfernt).

**Es ist die Bulk-Fassung einer vorhandenen Prüfung.** Der Auftrag `'handle'`
in `ausfuehren()` meldet denselben Widerspruch schon für den Einzelfall
(„Handle-Widerspruch bei …") und löst ihn ausdrücklich nicht.
`widersprueche()` übernimmt diese Logik samt Vorsicht für den ganzen Bestand.
Das Lesen ist die ganze Leistung: `cuTasksLaden()` ist ein `GET`, danach
`GM_setValue`. Kein `PUT`, kein `POST`, kein Tag, kein Name — ein Test prüft,
dass nach dem Klick keine schreibende Anfrage mehr kommt.

**Drei Gründe, je Fund in `grund`:**

| `grund` | Was verglichen wird | Felder |
|---|---|---|
| `nutzer` | `handleVon(tid).nutzer` gegen `task.nutzer` (`igfu-iguser`) | `tid`, `link`, `imPostfach`, `imTask` |
| `handle` | `handleVon(tid).handle` gegen `handleVonTask(task)` | dazu `quelle` |
| `doppelt` | zwei lebende Tasks mit derselben `igfu-iguser` | `imPostfach`, `andere: { taskId, titel, url }` |

`nutzer` ist der harte Befund. Die Benutzer-ID kommt aus `users[0].id` in den
Props der Zeile, nie aus gelesenem Text, sie ist in beiden Postfächern
dieselbe, und `handleMerken()` überschreibt sie nie. Zwei verschiedene IDs
heißen zwei Personen.

`doppelt` fehlte bisher ganz: die Dubletten-Erkennung in `cuTasksLaden()`
kennt nur Unterhaltung und Handle, ein Task ohne Handle fällt dort durch.

**Die Gewichtung nach `quelle`.** Ein Handle mit `GUETE[quelle] >=
GUETE.karte` — also `karte`, `api`, `hand` — zählt. `vorschau` und `titel`
zählen nicht: sie sind geraten, und aus ihnen entstünde ein Fehlalarm je
Vorname (siehe „Der Zeilentitel ist eine schwache Quelle").

Dafür zählt ein schwacher Handle, wenn er die Markerzeile eines **anderen
lebenden** Tasks ist. Dann steht er in ClickUp als Tatsache, ist also nicht
geraten, und die Unterhaltung hängt beweisbar am falschen der beiden. Ohne
diesen Rückfall fiele `tilda_gerold_on_tour` durch — ihr Handle steht auf
instagram.com nur im Zeilentitel. Karteileichen tragen diesen Beweis nicht:
sie sind stillgelegt, und ihr Handle ist üblicherweise derselbe wie der ihres
lebenden Zwillings, der ihn dann ohnehin trägt.

**Zwei Signale werden bewusst nicht gewertet.** `igfu-bild` nicht, weil die
Bild-ID wechselt, sobald jemand sein Profilfoto ändert — eine Abweichung
heißt dort „neues Foto", nicht „falsche Person", und als Befund wäre sie fast
immer falsch. Und Abwesenheit nicht: fehlt im Seitenspeicher Handle oder ID,
ist das kein Befund, denn der Speicher lernt nur, was die Liste gezeigt hat.

**Kein Reparier-Knopf, und zwar absichtlich.** Bei Doretta musste die
Unterhaltung weg vom Task und an einen neuen, bei `branded_content_ad` musste
sie nur weg. Welche der beiden Seiten stimmt, kann das Skript nicht wissen:
bei einem von Hand richtiggestellten Handle ist der Task richtig und der
Seitenspeicher veraltet. Ein Test prüft, dass im Abschnitt kein Knopf steht,
der etwas richtet.

**Der Link auf die Unterhaltung** wird nach der Markerzeile gebaut
(`postfachLink(tid, task.tidsIG.includes(tid))`), nicht danach, wo das Skript
gerade läuft — sonst zeigte ein Befund ins falsche Postfach, wenn Josia den
Lauf in der Business Suite aufruft.

**Mutationsprüfung.** Sechs Mutationen, jede von einer benannten Prüfung
gefangen: `starkGenug` ganz entfernt → „Ein geratener Handle, den ClickUp
nicht kennt, löst keinen Fehlalarm aus"; der Rückfall über die Markerzeilen
entfernt → „tilda_gerold_on_tour wird gefunden …"; der Benutzer-ID-Vergleich
ausgeschaltet → „Die abweichende Benutzer-ID wird gefunden"; `if (t.leiche)
continue` entfernt → „Die Karteileiche bleibt außen vor"; `doppelt` nicht
gemeldet → „Zwei Tasks mit derselben Benutzer-ID werden gemeldet";
Karteileichen als Beleg zugelassen → „Eine Karteileiche belegt keinen
geratenen Handle".

### Welche Tags es gibt

| Tag | Farbe | Wer setzt ihn | Was das Skript damit macht |
|---|---|---|---|
| `follow-up` | gelb | Skript (Chip im Postfach) | setzt und entfernt ihn |
| `ad-code` | grün | Skript (Content erkannt) | setzt ihn, entfernt ihn **nie** |
| `handle-fehlt` | rot | Skript | setzt ihn, entfernt ihn, sobald der Handle da ist |
| `ambassador` | violett | Skript (Programm bei UpPromote) **und** Josia von Hand | setzt ihn, entfernt ihn **nie** |
| `karteileiche` | rot | **Josia von Hand** | **lässt den Task vollständig in Ruhe** |
| `ignore` | — | **Josia von Hand** | **nichts, der Tag ist rein organisatorisch** |
| `big`, `bug` | — | Josia von Hand | nichts |

`ignore` steht an Profilen, mit denen abgeschlossen ist: aus welchem Grund auch
immer wird dort kein positives Ergebnis mehr erwartet. Er ist eine Notiz für
Menschen, kein Schalter — das Skript kennt ihn nicht und zieht Status, Frist und
Priorität dort weiter mit.

**Nicht verwechseln:** `ignore` sagt „wir sind hier fertig", `karteileiche` sagt
„dieser Datensatz ist ein Duplikat oder ein Testeintrag und darf nur deshalb
nicht gelöscht werden, weil der Import ihn sonst wieder anlegt". Das erste ist
eine inhaltliche Einschätzung, das zweite eine technische Notwendigkeit. Wer
beides zugleich will, hängt beide Tags an.

Für „abgeschlossen" gibt es außerdem die vier Endstatus `abgesagt`, `ignore`,
`keine antwort` und `beendet`, die jede Statusautomatik sperren (Abschnitt 5,
„Regel 2"). Der **Status** `ignore` wirkt also, das gleichnamige **Tag** nicht —
eine Verwechslung, die hier schon zweimal Zeit gekostet hat.

### Woher die Tag-Liste kommt (9.9)

Das Tag-Menü einer Unterhaltung wird aus `clickup:tagliste:v1` gebaut, einem
Puffer im GM-Speicher mit Zeitstempel `clickup:tagliste:stand:v1` und einer
Frist von einer halben Stunde (`TAGLISTE_FRISCH`). Gefüllt wird er von
`tagsLaden()`.

**Bis 9.8 war `GET /space/<id>/tag` die einzige Quelle.** Das hat zwei Löcher,
die beide erst 9.9 schließt:

1. **Ein Tag kann am Task hängen, ohne im Space gemeldet zu sein.** ClickUp
   trägt einen Tag nicht in den Zielraum nach, wenn ein Task aus einem anderen
   Space hereingeschoben wird — er klebt dann am Task und steht in keiner
   Space-Liste. `tagMenue()` baut sein Menü aber ausschließlich aus der
   Space-Liste, nie aus `task.tags`. So ein Tag war an genau dem Task sichtbar
   (als Pille) und überall sonst nicht auswählbar. Seit 9.9 vereinigt
   `tagsLaden()` beide Quellen; die aus Tasks ergänzten tragen
   `nurAmTask: true` und keine Farbe.
2. **Jeder Fehler wurde verschluckt.** Der einzige Aufruf stand (und steht) in
   `kopfLeisteSetzen()` an einem `.catch(() => {})`. Ein abgelaufener Token
   oder ein Limit blieben vollständig stumm, und weil `tagsLaden()` den Stand
   nur bei **nicht leerer** Antwort fortschreibt, sah die alte Liste danach aus
   wie eine frische. Nichts im Panel konnte eine gepflegte von einer
   eingefrorenen Liste unterscheiden.

Dazu kommt, dass der einzige Auslöser eine **Nebenwirkung** war: die Liste wurde
nur nachgeholt, wenn gerade eine Unterhaltung offen war, **die schon einen Task
hat** (`if (task && …)` in `kopfLeisteSetzen()`). Wer in ClickUp einen Tag
anlegt und ihn an einem noch nicht erfassten Kontakt benutzen will, hatte keinen
Weg, das Nachholen anzustoßen — dort erscheint nicht einmal das Tag-Menü.

`tagsAbgleichen()` ist deshalb kein bloßer Komfortknopf: er ist der **einzige**
Weg, den Abruf absichtlich auszulösen und sein Ergebnis zu sehen. Er frischt
vorher `cuTasksLaden()`, weil sonst der alte Spiegel genau die neuen Task-Tags
verschweigen würde, und meldet Fehler als `Tags: …` statt sie zu schlucken.

> **Messung vom 25.11.2026**, rein lesend gegen Liste `9000000000007224` und
> Space `90000000845`: der Space meldet **57** Tags, an den 362 Tasks hängen
> **25** verschiedene — und alle 25 sind in den 57 enthalten. Loch 1 war zu dem
> Zeitpunkt also **nicht** aufgerissen; die Vereinigung ist trotzdem richtig,
> weil die Space-Liste den Fall prinzipiell nicht abdeckt und niemand merkt,
> wenn er eintritt. 32 der 57 gehören zu anderen Listen desselben Space
> (`tofu`, `mifu`, `warte schnitt`, `skripten` …): die Liste ist eher zu lang
> als zu kurz, was gegen die Vermutung spricht, der Abruf liefere zu wenig.

### Der Tag `karteileiche`

Manche Datensätze müssen bleiben, obwohl sie niemand mehr bearbeiten will: ein
altes Affiliate-Konto, ein Testkonto, eine Dopplung, die in UpPromote wirklich
zweimal existiert. **Löschen hilft nicht** — der nächste Import legt sie wieder
an, weil der Import über Handle und E-Mail prüft, was schon da ist.

Der Tag `karteileiche` (rot) macht aus dem Task ein Stoppschild. Das Skript
lässt ihn vollständig in Ruhe:

| Automatik | Karteileiche |
|---|---|
| `handle-fehlt` setzen, Lückenliste | übersprungen |
| UpPromote-Status, Sales | übersprungen |
| Content, Tag `ad-code` | übersprungen |
| Status, Frist, Priorität, Name | übersprungen |
| Namensbrücke, Handle-Verbindung | übersprungen |
| Platz im Thread- und Bild-Register | nur, wenn kein gültiger Task ihn beansprucht |
| Dopplungs-Hinweis beim Anlegen | zählt nicht als vorhandener Task |
| **Import: Handle und Mail gelten als vergeben** | **zählt mit** |

Die letzte Zeile ist der ganze Zweck: der Task blockiert seinen eigenen
Neu-Import und steht sonst niemandem im Weg. `cuTagSichern()` legt den Tag beim
Aktualisieren einmal je Seitenaufruf im Space an, sonst ließe er sich auch von
Hand nicht anhängen.

**Ein Task braucht nicht zwingend eine Unterhaltung.** Intern wird `cuTasks`
nach Thread-ID geführt, weil jede Zeile im Postfach ihren Task finden muss.
Bis Version 3.9 fielen Tasks ohne Thread-ID beim Laden ersatzlos heraus —
damit waren sie für jede Automatik unsichtbar. Seit 4.0 liegen sie in
`cuOhneThread`, und alles, was über „alle Tasks" läuft, geht über
`alleTasks()`. Gezielte Zugriffe per Thread-ID bleiben unverändert.

**Kein Handle heißt: der Task ist für sämtliche Automatiken unsichtbar** —
Content, UpPromote, Sales, E-Mail-Brücke, Warensendung, Frist, alles hängt
daran. Am 02.10.2026 betraf das **17 von rund 54 Tasks**, und aufgefallen ist es
erst, als ein Creator nachweislich gepostet hatte und nichts passierte. Jede
Automatik hatte stillschweigend übersprungen, was sie nicht zuordnen konnte.

Deshalb setzt das Skript auf solche Tasks den Tag **`handle-fehlt`** und
entfernt ihn wieder, sobald der Handle da ist. Tasks auf `abgesagt`,
`keine antwort` oder `beendet` bleiben außen vor, dort interessiert er nicht
mehr. Aus einem unsichtbaren Ausfall wird so eine Liste, die man abarbeiten
kann.

**Warum Beschreibung und nicht Custom Fields:** Im ClickUp-Free-Plan sind 60
Custom-Field-Belegungen pro Workspace erlaubt, und die waren aufgebraucht. Die
Markerzeile kostet nichts, ist für Menschen lesbar und übersteht einen Export.

**Folge:** Ein Task ohne Handle im Namen ist von allen drei Automatiken
abgeschnitten — kein UpPromote-Treffer, also keine E-Mail, also keine
Warenzuordnung.

---

## 5. Die Statusleiter

```
 0 recherchiert
 1 angeschrieben
 2 kommunikation
 3 zugesagt
 4 ongeboardet              ← UpPromote: Affiliate ist aktiv
 5 erste ware versendet     ← Shopify: uppromote_gift, versendet
 6 erster content           ← Creator Marketing Hub: nutzbarer Content
 7 hat sales                ← UpPromote: Provision > 0

 8 abgesagt   9 ignore   10 keine antwort   11 beendet   ← für die Automatik tabu
```

(`ignore` kam am 12.10.2026 dazu, `beendet` ist dadurch Rang 11. Die vier
rechten stehen in `STATUS_ENDE`, nicht in `STATUS_LEITER` — einen Rang haben
sie nur in ClickUps `orderindex`.)

**Regel 1: Automatik schiebt nur nach vorn.** Jeder automatische Statuswechsel
geht durch `darfSetzen(alt, neu)`.

Ohne diese Regel nehmen sich die Prüfungen gegenseitig das Ergebnis weg: der
UpPromote-Abgleich setzt jeden aktiven Affiliate auf `ongeboardet` und würde
`erste ware versendet` und `hat sales` bei jedem Lauf wieder einkassieren. Ein
Mutationstest reproduziert genau das, wenn man die Schranke entfernt.

### Regel 2: Endstatus sind für jede Automatik tabu — die Schranke in `cuRequest`

`abgesagt`, `ignore`, `keine antwort`, `beendet`: dort hat Josia von Hand
einsortiert, und **keine** Automatik ändert den Status noch. Seit 13.11.2026
steht diese Regel an **einer** Stelle, und zwar der tiefsten, durch die jeder
Schreibzugriff ohnehin läuft — und weil Regel 1 dieselbe Frage stellt, prüft
die Schranke gleich beide, nämlich mit `darfSetzen`:

```
cuRequest(methode, pfad, rumpf, optionen)
  │  PUT auf /task/<id> mit `status` im Rumpf?
  │  und kein { vonHand: true }?
  │     → statusJetzt(<id>)  = GET /task/<id>, der Status aus ClickUp selbst
  │     → darfSetzen(jetzt, neu) sagt nein?
  │          throw { schranke: true, endstatus: <ist jetzt ein Endstatus> }
  ↓
cuSenden(...)   ← schickt wirklich
```

**Warum tief und nicht beim Aufrufer.** Bis 9.5 stand die Regel ausschließlich
bei den Aufrufern, als `darfSetzen(t.status, ziel)`. Das hat aus zwei Gründen
nicht gehalten:

1. **`t.status` ist der Spiegel, nicht ClickUp.** Der Spiegel (`cuTasks`,
   `cuBilder`, `cuNutzer`, `cuOhneThread`) liegt im GM-Speicher, überlebt das
   Neuladen und wird nur alle zwei Minuten erneuert — während `cuLaeuft` gar
   nicht. Am 13.11.2026 im Prüfstand nachgestellt: im Spiegel stand noch
   `recherchiert`, in ClickUp hatte Josia längst `ignore` gesetzt. Der Auftrag
   `verbinden` lief gegen den alten Stand, `darfSetzen` sagte ja, und der Task
   stand wieder auf `angeschrieben`. **Das war das gemeldete Loch — nicht der
   UpPromote-Abgleich**, der prüft seit 3.4 richtig (und seine Prüfung ist auch
   durch Tests belegt).
2. **Jede neue Automatik musste von sich aus daran denken.** Verstreute `if`
   sind verstreute Gelegenheiten, es zu vergessen.

**Die Ausnahme ist genau eine:** `{ vonHand: true }`. Nur `statusSetzen()`
(Josias Statusmenü) und `vorlageStilllegen()` (andere Liste, Josias Klick)
geben das mit. Eine neue Automatik gibt es nicht mit und ist damit abgesichert,
ohne dass jemand daran denken muss. Nur über diesen Weg kommt ein Task auch
wieder **aus** einem Endstatus heraus.

**Dieselbe Lücke hatte Regel 1.** Mit einem Spiegel auf `angeschrieben` und
ClickUp auf `hat sales` hat der UpPromote-Abgleich den Task zwei Stufen
zurückgezogen: „nur nach vorn" galt eben nur gegenüber dem Spiegel. Beides ist
jetzt mit einer Prüfung erledigt.

**Was die Aufrufer noch tun.** Sie prüfen weiter mit `darfSetzen` gegen den
Spiegel — als billiger Vorfilter, der die meisten Anfragen gar nicht erst
entstehen lässt. Lehnt die Schranke trotzdem ab, fangen sie `e.schranke` ab
und machen weiter:

| Stelle | Verhalten bei Ablehnung |
|---|---|
| `upAbgleichen` | zählt mit, Lauf geht weiter, Meldung sagt „… n Endstatus unangetastet, n standen schon weiter …" |
| `inhalteAnwenden` | Tag `ad-code` bleibt gesetzt (Tatsache), Status bleibt liegen |
| `ausfuehren('verbinden')` | Verknüpfung läuft durch, nur der Status bleibt liegen |

Ein `throw`, das niemand fängt, ist dabei die Vorgabe und kein Unfall: eine
neue Automatik, die `e.schranke` nicht kennt, bricht ab, statt zu schreiben.

Beim `verbinden` gehen Name und Status deshalb **getrennt** raus, obwohl eine
Anfrage reichen würde: zusammen wäre mit dem abgelehnten Status auch der Name
verloren. Und der Auftrag darf nicht scheitern — `scanRows` würde ihn sofort
wieder vormerken, `abarbeiten` ruft `scanRows` auf, und das dreht endlos
(dieselbe Falle wie beim Startdatum am 06.10.2026, siehe `vormerken`).

**Der Spiegel wird dabei berichtigt.** `statusJetzt` schreibt den gelesenen
Status in *jede* Kopie des Tasks. Kopien, weil `GM_setValue` serialisiert: in
`cuTasksLaden` ist je Task ein Objekt in allen Registern, nach einem Neuladen
sind es mehrere. Ohne die Berichtigung fragt die nächste Runde mit demselben
alten Status wieder an.

**Kosten.** Ein zusätzlicher Lesezugriff je automatischem Statuswechsel, nicht
je Task — und nur dort, wo der Vorfilter schon zugestimmt hat. Fünf Sekunden
Gedächtnis (`STATUS_FRISCH`), damit UpPromote-Abgleich und Content-Lauf
innerhalb eines Aktualisieren-Laufs denselben Task nicht zweimal nachfragen.

Dieselbe Logik gilt für die Priorität `urgent`: sie wird **nur bei Status
`angeschrieben`** angefasst. Sobald jemand den Task von Hand einsortiert hat,
entscheidet er.

---

## 6. Der Aktualisieren-Lauf

```mermaid
flowchart TD
    A["Klick auf Aktualisieren"] --> B{Liste gefunden?}
    B -->|nein| D
    B -->|ja| C["Von oben durchgehen,<br/>bis am letzten Lauf vorbei"]
    C --> D["Warteschlange nach ClickUp"]
    D --> E{UpPromote-Schlüssel?}
    E -->|ja| F["ongeboardet / hat sales,<br/>E-Mail nachtragen"]
    E -->|nein| G
    F --> G["Eingesammelten Content<br/>anwenden → erster content"]
```

**Gefiltert wird nach Aktualität, nicht nach Lesestatus.** Was man selbst
geschrieben hat, ist gelesen und würde bei einem Ungelesen-Filter durchrutschen.
Metas Liste ist streng nach Zeitstempel absteigend sortiert, und jede
Aktivität schiebt eine Unterhaltung nach oben — auch eine Antwort vom Handy.

Abgebrochen wird erst nach **drei Runden in Folge**, die ausschließlich
Älteres gebracht haben, mit einem Tag Puffer über den letzten Lauf hinaus. Der
allererste Lauf geht einmal komplett durch.

Fehlt die Liste, wird nur das Durchgehen übersprungen — Übertragung, UpPromote
und Content hängen nicht daran. Der Zeitstempel des letzten Laufs wird dann
aber **nicht** gesetzt, sonst überspränge der nächste Lauf alles dazwischen.

---

## 7. Technische Eigenheiten von Meta

**React-Fiber statt DOM.** Die Thread-IDs stehen nirgends im Markup. Sie hängen
am Fiber der Zeile:

```js
const key = Object.keys(row).find((k) => k.startsWith('__reactFiber$'));
// von dort nach oben, bis props.thread.threadID auftaucht
```

Deshalb `@sandbox JavaScript` im Metadatenblock — ohne das sieht das Skript
Metas Seitendaten nicht.

**Virtualisierte Liste.** Nur rund ein Dutzend Zeilen stehen gleichzeitig im
DOM. Was nicht sichtbar war, hat das Skript nie gesehen. Daher der
Durchlauf-Knopf.

**Jede Zeile steht doppelt** im DOM, muss also über die `threadID` entdoppelt
werden.

**Deep-Link.** Eine bestimmte Unterhaltung öffnet man mit

```
/latest/inbox/all/?asset_id=<…>&business_id=<…>
  &selected_item_id=<threadID>&thread_type=IG_MESSAGE
```

Dasselbe Format öffnet **Partner-Nachrichten und normale Instagram-DMs**, am
05.10.2026 für beide live geprüft. `partnership_messages=true` braucht es
nicht; es stand früher nur drin, weil der Link aus der Partner-Ansicht stammte.
Business und Asset kommen aus der aktuellen Adresse, sonst öffnet Meta unter
Umständen das zuletzt benutzte Konto.

Ein eigenes URL-Fragment funktioniert **nicht**: Meta entfernt es binnen etwa
zwei Sekunden beim Laden, die Liste braucht aber rund fünf.

**`isFollowUp` am Thread-Objekt ist unbrauchbar** — das Feature ist bei Meta
kaputt. Die Follow-up-Markierung bleibt die eigene im GM-Speicher.

**`isPartnershipThread` ebenfalls nicht verwendbar:** es steht auch in der
Partner-Ansicht auf `false`. Partner-Unterhaltungen und normale DMs sind an den
Daten überhaupt nicht zu unterscheiden — der Unterschied ist allein, in welcher
Liste man steht. Für uns macht das nichts, beide sind `INSTAGRAM_DIRECT` und
nutzen denselben Link.

**`commPlatform` ist der brauchbare Unterscheider:** `INSTAGRAM_DIRECT` gegen
`MESSENGER`. Im Hauptpostfach stehen auch Messenger- und WhatsApp-Threads, die
bekommen keine Pillen.

**Dieselbe Person kann zwei Unterhaltungen haben**, eine als Partner-Nachricht
und eine als normale DM — bei stadtpedal, Lisa Felber und Siri ist das so.
Werden beide markiert, entstehen zwei Tasks. Verboten wird das nicht, es gibt
auch echte Fälle mit zwei getrennten Gesprächen, aber `cuTaskSichern` warnt.

**`snippet` ist kein Text,** sondern ein React-Element. Der Text steht in
`snippet.props.children`, und eigene Nachrichten tragen davor `Du: `.

**Speicher.** Markierungen liegen im GM-Speicher, nicht in `localStorage` —
Meta räumt den Seitenspeicher beim Laden auf.

---

## 8. Einrichtung

### Tampermonkey

1. Tampermonkey in Chrome installieren.
2. In `chrome://extensions` unter Tampermonkey › Details prüfen:
   **„Allow user scripts"** an und **Websitezugriff auf allen Websites**.
   Ohne den ersten Schalter stehen Skripte im Dashboard auf aktiv und laufen
   trotzdem nie.
3. Die Rohadressen aufrufen und die Installation bestätigen:

```
.../main/postfach-markierungen.user.js
.../main/creator-marketplace-links.user.js
```

Beide tragen `@updateURL` und `@downloadURL`, aktualisieren sich also selbst.

> **Seit 9.8 stimmt das für das Postfach-Skript auch wirklich.** Von 8.0 bis 9.7
> zeigten seine `@updateURL` und `@downloadURL` nicht auf `main`, sondern auf den
> Arbeitsbranch `vorlagen-im-hauptskript` — während diese Anleitung schon immer
> `.../main/...` nannte. Der Widerspruch war nicht harmlos: er machte jede
> Aussage darüber, was im Browser liegt, zur Rückfrage an die falsche Adresse,
> und er hängte die Auslieferung an einen Feature-Branch, dessen Löschen die
> Updates stumm beendet hätte.
>
> **Die Reihenfolge beim Umstellen ist nicht beliebig.** Das installierte Skript
> fragt die *alte* Adresse, also muss die Änderung zuerst auf dem Branch liegen
> und von dort ausgeliefert werden; erst diese Fassung lenkt auf `main` um. Wird
> zuerst `main` bedient, erfährt das installierte Skript nie davon. Deshalb:
> Branch pushen, dann `main` per Fast-Forward nachziehen, beide auf denselben
> Commit.

> **Nie löschen und neu installieren.** Der GM-Speicher hängt an Name und
> Namespace; beim Löschen gehen Token und Markierungen mit.

### Klon zum Entwickeln

Einmal pro Klon, bevor der erste Commit entsteht:

```bash
git config core.hooksPath .githooks     # Commit-Wächter, Abschnitt 10
npm install jsdom                       # für die Tests, Abschnitt 10
```

Daneben — **nicht** im Repo — die Sperrliste echter Werte als
`../repo-sperrliste.txt` ablegen (Abschnitt 11). Ohne sie brechen die Hooks
ab.

### Meta Conversations API

1. Eine App unter dem Business anlegen (oder eine vorhandene nehmen).
2. Berechtigungen anfordern: `instagram_basic`, `instagram_manage_messages`,
   `pages_manage_metadata`. Die App muss einem **verifizierten Unternehmen**
   gehören.
3. Im Graph API Explorer die Seite **Tzampas Food** wählen und einen
   **Page-Access-Token** erzeugen.
4. Den Token im Panel unter **Meta-Token** eintragen. Die Seiten-ID zieht sich das
   Skript selbst aus der Postfach-Adresse.
5. Menü → **„Handles über die Meta-API holen"**.

Der Token liegt wie alle anderen ausschließlich im GM-Speicher und geht als
Kopfzeile mit. `@connect graph.facebook.com` ist im Kopf eingetragen — Tampermonkey
fragt beim Update einmal nach, weil eine neue Domain dazukommt.

**Grenzen:** nur die 20 jüngsten Nachrichten je Unterhaltung; Anfragen im
„Requests"-Ordner fallen nach 30 Tagen Inaktivität heraus. Für Handle und
Zeitpunkt reicht das.

### ClickUp

Liste mit genau diesen Status anlegen, in dieser Reihenfolge (Abschnitt 5).
Dazu ein Tag `follow-up`.

Im Skript-Panel eintragen:

- **Token** — ClickUp › Einstellungen › Apps › API-Token. Wer sich über Google
  anmeldet, muss vorher über „Passwort vergessen" ein lokales Passwort setzen,
  sonst gibt ClickUp keinen Token heraus.
- **Listen-ID** — steht in der Adresse der Liste.

Jeder Rechner und jede Person braucht eigene Werte; der GM-Speicher ist pro
Browser.

### UpPromote

Schlüssel aus UpPromote › Einstellungen › Integrationen, ebenfalls ins Panel.
Ab Professional-Plan.

### Geplanter Lauf für die Warensendungen

Läuft außerhalb des Browsers und braucht Zugriff auf Shopify und ClickUp. Er
ordnet nur über `igfu-mail` zu und rät nie über Namen.

> **Reihenfolge beim ersten Mal:** Skript installieren → einmal aktualisieren
> (dadurch bekommen die Tasks ihre `igfu-mail`-Zeile) → erst danach findet der
> Shopify-Lauf etwas.

---

## 9. Der Lader

`postfach-lader.user.js` sollte den Code bei jedem Seitenaufruf frisch aus dem
Repo holen. Er zeigt nach der Installation **gar keine Oberfläche**, Ursache
ungeklärt. CSP ist ausgeschlossen, `new Function` ist auf der Domain erlaubt.

**Die Falle:** Er trägt absichtlich denselben `@name` und `@namespace` wie das
Kernskript, damit der GM-Speicher erhalten bleibt. Im Dashboard heißt er
deshalb genauso und steht auf aktiv — zu unterscheiden **nur an der
Versionsnummer**. Seine `@updateURL` zeigt auf die Lader-Datei, er zieht also
nie auf eine neuere Kernversion nach.

Genau das ist einmal passiert: Lader installiert, im Postfach keine einzige
Pille, von außen sah alles normal aus. Die Suche lief lange über
Skript-Syntax, CSP und Chrome-Schalter — dabei war schlicht ein anderes Skript
installiert.

**Erste Diagnosefrage bei „keine Pillen": Versionsnummer im Dashboard.**

Vor einer Wiederbelebung braucht der Lader eine eigene Kennung und eine
bewusste Speicherübernahme.

---

## 9a. Die geöffnete Unterhaltung

Drei Dinge hängen an ihr: die Leiste neben dem Namen, der Postfach-Knopf und
die Notizen am rechten Rand. Alle drei im Takt von 1500 ms, nicht einmalig —
Instagram baut den Kopf beim Wechsel der Unterhaltung neu auf.

### Der Anker: die Überschrift im Kopf

Am 23.10.2026 an der echten Seite gemessen. Der Kopf ist ein
`a[role="link"]` auf `/<handle>/`, darin Bild, ein `h2` mit dem Anzeigenamen
und der Handle:

```
DIV  (Kopfbalken, 1401 px)
└── A[role=link]  href="/reimann_floris/"   (178 px)
    └── DIV
        ├── DIV > H2 > SPAN   „Floris Reimann"
        └── DIV > SPAN        „reimann_floris"
```

Die Leiste wird **hinter dem `a`** eingehängt, nicht im Balken.

Auf der Seite stehen mehrere `h2`: das eigene Konto links, das Gegenüber im
Kopf, und eines aus unserem eigenen Panel. Die beiden Störer werden benannt —
das eigene Konto am gelernten Handle, das Panel an seiner Kennung.

**Keine Pixelbreiten.** Der erste Entwurf stieg vom `h2` nach oben, bis ein
Vorfahr einen Teil der Fensterbreite einnahm. Das war nicht prüfbar — jsdom
gibt jedem Element die Größe null, der Mutationstest wäre grün durchgelaufen.
Jetzt macht `kopfAnker()` am bedienbaren Vorfahr fest, und das lässt sich
nachbauen.

#### In Partner-Unterhaltungen steht der Name zweimal

Am 28.10.2026 an `lunaa_sophie` gefunden, nachdem Josia meldete, sie werde
„nicht erkannt". Der Datensatz war tadellos — Handle, Benutzer-ID, Bild-ID,
drei Unterhaltungen. Gefehlt hat die **Kopfleiste**.

In einer Partner-Unterhaltung trägt die Seite den Namen **zweimal** als `h2`:
einmal im Kopf, einmal auf der Profilkarte oben im Verlauf (gemessen bei
`top: -1806`, also weit aus dem Bild gescrollt). Damit blieben zwei Kandidaten
übrig, die Regel „genau einer, sonst gar nichts" griff, und die Leiste fehlte
in **jeder** Partner-Unterhaltung. Dass Notizen und Handle trotzdem da waren,
hat es verschleiert: die Notiz-Leiste hängt an der Adresse, nicht an der
Überschrift.

Unterschieden wird am **bedienbaren Vorfahr**, vier Ebenen über der
Überschrift:

| | Kopf | Karte im Verlauf |
|---|---|---|
| Normale DM | `a[role="link"]` auf das Profil | — |
| Partner | `div[role="button"]`, klappt die Profilkarte auf | nichts Bedienbares, auch zehn Ebenen weiter oben nicht |

Deshalb `kopfAnker()` mit Schranke bei vier Ebenen. Keine Pixel, aus demselben
Grund wie oben.

**Die Schranke bleibt scharf.** Bleiben mehrere Kandidaten mit
**verschiedenen** Namen, wird weiterhin nichts eingehängt — genau davor
schützt die Regel. Nur bei gleichem Text ist die Wahl ungefährlich, es ist
dieselbe Person. Beide Richtungen sind geprüft, und der Prüfstand baut eine
Partner-Unterhaltung jetzt mit beiden Überschriften nach.

### Welches Postfach

Partner-Nachrichten liegen seit Oktober 2026 unter
`instagram.com/direct/partnerships/` — eine **eigene Adresse**, anders als im
Creator Hub. Geöffnet läuft eine Partner-Unterhaltung trotzdem unter
`/direct/t/<id>/`, die bestehende Erkennung greift also unverändert.

Unterschieden wird am `thread_subtype` der Zeile:

| Untertyp | | |
|---|---|---|
| `IGD_BC_PARTNERSHIP` | Partner-Nachricht | `is_group: true` |
| `IG_BUSINESS_ACCOUNT_ONE_TO_ONE` | normale DM | |

Ein **unbekannter** Untertyp ergibt den Leerstring, nicht „normal". Eine neue
Sorte Unterhaltung soll nicht stillschweigend als DM durchgehen.

**An der Kennung ist die Herkunft nicht abzulesen.** Am 23.10.2026
nachgemessen: normale DMs tragen 15- bis 17-stellige Kennungen,
Partner-Unterhaltungen 16- bis 17-stellige. Die Bereiche überlappen. Das ist
derselbe Irrtum, der bis 6.8 an der Länge die Business Suite erkennen wollte.

Die Zuordnung steht in `igfu:postfachart:v1` im **Browser**, nicht in der
Task-Beschreibung. Dort stünde sie für alle drei Rechner, kostete aber beim
ersten Lauf eine Schreibanfrage je Task — und die Beschreibungen werden
ohnehin gerade umgebaut.

Dieser Speicher lernt **nur aus gerenderten Zeilen**. Beide Listen sind
virtualisiert und halten rund 15 bis 20 Zeilen auf einmal vor; was nie
sichtbar war, steht nicht drin.

#### Warum `andereUnterhaltung()` seit 8.9 anders rechnet

Bis 8.8 galt die Gegenstelle nur als gefunden, wenn die Art **beider**
Kennungen im Speicher stand. Am 29.10.2026 an der echten Liste nachgemessen,
nachdem Josia meldete, der Knopf sei bei sarahpandabaer tot:

* Partner-Ordner beim Öffnen: 20 Kennungen, normales Postfach: 15. Das
  normale Postfach ist ausserdem in **drei Reiter** geteilt — Primary,
  General, Requests — und die Liste lädt immer nur den aktiven.
* Ihre zweite Kennung lag weit darunter, war also unbekannt — Knopf grau.
* Das traf **fast jeden Kontakt**, nicht sie allein. Aufgefallen ist es nur,
  weil die Leiste erst seit 8.8 in Partner-Unterhaltungen überhaupt erscheint.

Der Denkfehler war, die Art fürs Öffnen zu brauchen. Beide Postfächer liegen
unter `/direct/t/<kennung>/` — **die Kennung allein genügt**, die Art nur für
die Beschriftung. Seitdem:

0. **Kennungen aus derselben Welt zuerst.** Welt heißt: `igfu-ig` oder
   `igfu-thread`. Eine Kennung aus dem alten Postfach neben einer von Instagram
   ist meist dieselbe Unterhaltung unter der alten Adressform — der alte Marker
   entstand vor dem Umzug, der neue danach. Sie wird deshalb nicht verworfen,
   kommt aber hinter die aus derselben Welt und heißt im Knopf „Alte Adresse".
1. Steht zu einer fremden Kennung eine Art im Speicher und ist sie die andere,
   ist das der sichere Treffer.
2. Sonst: bleibt **genau eine** fremde Kennung übrig, ist sie die Gegenstelle.
   Ihr *Postfach* wird dabei **nicht** erraten.
3. Sind beide Arten bekannt und **gleich**, ist die Gegenstelle widerlegt, kein
   Treffer. Ein falsches Grün wäre immer noch schlimmer als ein Grau.
4. Ist die fremde Art unbekannt, heißt der Knopf „Andere Unterhaltung".

Bei mehr als einer fremden Kennung **derselben Welt** wird nichts erschlossen —
dann wäre nicht entscheidbar, welche gemeint ist. Eine zweite Instagram-Kennung
neben einer alten ist dagegen entscheidbar, und zwar für die Instagram-Kennung.

**Die Adressform folgt der Welt der Zielkennung**, nicht dem Ort, an dem das
Skript läuft: `postfachLink(ziel, zielIstIG)`. Bis 9.1 baute der Knopf immer
eine `instagram.com`-Adresse. Eine 39-stellige Kennung aus der Business Suite
kann Instagram nicht auflösen — der neue Tab landete wieder in der Liste, und
der Knopf sah aus, als sei er tot. Am 10.11.2026 an tmusterski gemessen: dessen
beide Adressen zeigten **dieselben** Nachrichten. Bewiesen ist das nur für
diesen Fall, deshalb behauptet der Knopf nichts darüber, sondern sagt bloß, wo
er hinführt.

**Warum nicht aus der eigenen Art erschlossen wird.** „Eine Person hat je
Postfach höchstens eine Unterhaltung" klingt zwingend und war der erste
Entwurf. Nachgewiesen ist es nicht. Am 29.10.2026 wurden alle drei Listen
vollständig durchgeladen — Partner 114, Primary 60, General 160 — und
sarahpandabaers zweite Kennung `9000000000006243` stand in **keiner** davon,
ließ sich aber unter `/direct/t/` ohne weiteres öffnen. Ihre Herkunft ist
damit offen. Genau solche plausiblen Regeln haben hier schon zweimal Schaden
angerichtet: die Längenregel oben und der Titel aus dem Seitentext.

Die saubere Lösung ist, die Art beim Aufräumen der Beschreibungen als eigenen
Marker mitzuschreiben. Dann steht sie für alle Rechner fest, statt in jedem
Browser neu gelernt zu werden.

### Notizen

Die ClickUp-Kommentare des Tasks, über `GET` und `POST` auf
`/task/<id>/comment`. ClickUp liefert sie **neueste zuerst**; gelesen wird von
oben nach unten, also dreht `koSortiert()` um.

Die Leiste startet in **jeder** Unterhaltung zu (`koZustandSetzen` setzt
`koOffen = false`) und geht **nur per Klick auf den Griff** auf. Gibt es
Kommentare, zeigt der Griff die Anzahl („Notizen 2“). Bis 11.0 öffnete sie
sich von selbst, sobald es Kommentare gab; das war bei jeder neuen
Unterhaltung lästig (Josia, 02.12.2026). Seit 11.1 gibt es diese Automatik
und damit auch `koManuell` nicht mehr, und „Notiz sichern“ klappt ebenfalls
nichts mehr auf. Ohne Task gibt es die Leiste gar nicht.

**Gezeichnet wird nur bei echter Änderung** (`koSignatur()`). Ohne diesen
Kurzschluss baut der Takt alle anderthalb Sekunden das Textfeld neu, und dabei
gehen **Fokus, Schreibmarke und Scrollstand** verloren — beim Tippen
unbrauchbar. Der *Text* allein hängt nicht daran: den schreibt `koEntwurf`
ohnehin zurück.

Genau das hat ein Mutationstest am 23.10.2026 gezeigt. Die erste Fassung der
Prüfung las nur den Text zurück und lief grün durch, obwohl der Kurzschluss
entfernt war. Sie prüft jetzt, ob es **dasselbe Element** geblieben ist.

### Status und Tags in der Kopfleiste

Beides sitzt seit 8.7 **oben neben dem Namen**, in derselben Zeile:
`flex-wrap: nowrap`, und bei Enge `overflow-x: auto` statt Umbruch — der Kopf
soll nicht höher werden. Das Statusfeld aus der Seitenleiste ist dafür
entfallen; zwei Bedienstellen für dieselbe Sache verwirren nur.

Status- und Tag-Auswahl teilen sich dieselbe Mechanik (`menueOeffnen`). Das
Menü lauscht erst im nächsten Takt auf Klicks daneben — sonst schließt der
Klick, der es gerade geöffnet hat, es sofort wieder.

Die Leiste wird **nur bei echter Änderung** neu gebaut (`wrap.dataset.sig` aus
tid, Status, eigenen Tags, Follow-up und Postfach-Zustand). Ohne das
verschwände ein gerade geöffnetes Menü bei jedem Takt unter den Fingern —
derselbe Grund wie bei `koSignatur()` in der Notiz-Leiste.

**`taskAufbereiten` gibt die Tags jetzt mit.** Bis 8.7 wurden sie berechnet,
die drei Flaggen `follow`, `adcode`, `leiche` daraus abgeleitet und die Liste
dann weggeworfen. `task.tags` war schlicht `undefined`, die Pillen blieben
leer, und das Menü wusste nicht, was schon gesetzt ist — „entfernen" setzte
den Tag deshalb erneut.

**Drei Tags sind im Menü gesperrt** (`TAGS_AUTOMATIK`): `follow-up` hat den
eigenen Knopf daneben, `ad-code` hält eine Tatsache fest und wird nie
entfernt, `handle-fehlt` verschwindet von allein. Als Pille erscheinen sie
gar nicht erst, sie würden die Zeile nur füllen. Die übrige Tag-Liste kommt
aus `GET /space/<id>/tag` und liegt in `clickup:tagliste:v1`.

### Handle und Status in der Leiste

Der Handle kommt aus `handleVonTask()`, kopiert wird er **ohne `@`** — so wird
er in UpPromote und Shopify gebraucht. Seit 9.1 steht die **E-Mail-Adresse**
aus `task.mail` als zweite Zeile darunter, mit eigenem Kopier-Knopf und als
`mailto:`-Link; ohne Adresse entfällt die Zeile ganz. Sie gehört deshalb in
`koSignatur()` — sie kommt oft erst mit einem UpPromote-Abgleich dazu, und
ohne sie in der Signatur erschiene ihre Zeile erst beim nächsten anderen
Anlass. `inZwischenablage()` nimmt
`navigator.clipboard` und fällt auf ein kurzlebiges Textfeld mit
`execCommand('copy')` zurück. Dort steht **`focus()` vor `select()`**:
`copy` nimmt die Auswahl des fokussierten Elements, und dass `select()` den
Fokus mitsetzt, ist Browserpraxis, aber nicht garantiert. Ein Test mit
gesperrter Zwischenablage hat genau das aufgedeckt.

Die Statusliste kommt aus `GET /list/<id>` — ClickUp liefert `statuses` mit
`color` und `orderindex` gleich mit — und liegt in `clickup:stati:v1`. Fällt
der Abruf aus, bleibt die Auswahl über `STATUS_LEITER + STATUS_ENDE`
benutzbar, nur ohne Farben. Seit 8.7 füllt sie das Menü an der Status-Pille
oben, nicht mehr ein Feld in der Seitenleiste.

**`darfSetzen()` gilt hier bewusst nicht.** Die Leiter bremst die *Automatik*,
weil sich Onboarding-, Waren- und Sales-Abgleich sonst gegenseitig das
Ergebnis wegnehmen. Am Auswahlfeld sitzt dagegen Josia, und dann entscheidet
er — dieselbe Haltung wie bei der Priorität. Was das praktisch heißt, steht
als Hinweis am Feld: ein Schritt zurück innerhalb der Leiter hält nicht, nur
die Endstatus bleiben liegen.

**Ein unbekannter Status bleibt wählbar.** Steht am Task etwas, das die Liste
nicht mehr führt, wird es der Auswahl hinzugefügt und vorausgewählt. Ohne das
stünde das Feld auf der ersten Stufe, und allein das Hinsehen hätte den Task
beim nächsten `change` stillschweigend umgestellt.

### Die Benutzer-ID kam in neuer Verpackung

Bis Oktober 2026 stand sie als `users[0].id` an der Zeile. Seit einem Umbau
liefert Instagram dort nur noch eine Relay-Referenz:

```js
{ __fragments: {…}, __id: 'XDTUserDict:900000085', __fragmentOwner: {…} }
```

`id` ist **weg**, und `userID` lief still auf den Leerstring. Folge: seit etwa
dem 22.10.2026 bekam kein neuer Task mehr eine `igfu-iguser:`-Zeile. Zu sehen
an `ilona_k58`, dessen Unterhaltung das Skript vor sich hatte.

**Dieselbe ID-Welt wie vorher.** Gegengehalten an `reimann_floris`: in
ClickUp steht `igfu-iguser: 900000085`, im DOM `XDTUserDict:900000085`. Der
Bestand bleibt gültig, nur der Zugriffsweg war weg. `nutzerIDVon()` liest
weiter zuerst `id`, damit ein Rückbau bei Instagram nichts kostet.

Daraus die Lehre fürs nächste Mal: ein Feld, das still leer werden kann, fällt
nicht auf. Ein Test, der die **neue** Form nachstellt, hätte das gefangen —
der Prüfstand kennt jetzt beide.

## 9b. Standardnachrichten

Seit 8.0 im Hauptskript, nicht mehr in einem eigenen. Vorher lagen die Texte im
GM-Speicher, also auf jedem Rechner andere — bei zwei Rechnern und Clea
unbrauchbar.

**Quelle ist die ClickUp-Liste „Standardnachrichten"** im Space Marketing, ein
Task je Vorlage: Name ist der Titel, Beschreibung der Text. Die Liste wird
**am Namen gefunden** (`vorlagenListeFinden`), nicht über eine eingetragene
Kennung — sonst müsste sie jeder auf jedem Rechner nachtragen. Die gefundene
Kennung landet in `GM_setValue`, damit nicht jedes Öffnen den Space durchsucht.

**Gelesen wird `text_content`**, nicht `markdown_description`:

```js
text: String(t.text_content || t.description || '')
```

Das ist wichtiger, als es aussieht. ClickUp führt die Beschreibung intern als
Dokument. Was in der Oberfläche oder über `markdown_description` geschrieben
wird, wird als Markdown gelesen — aus einer Zeile, die mit `- ` beginnt, macht
ClickUp eine echte Liste, und in `text_content` fehlen die Bindestriche danach
**ganz**. Eine URL wird zu `[url](url)`; in `text_content` steht sie wieder
nackt, deshalb ist dieses Feld das richtige. Wer eine Aufzählung braucht,
maskiert den Bindestrich (`\- …`).

**Das Panel zeigt zuerst den Zwischenspeicher** (`VL_CACHE`) und lädt bei
jedem Öffnen im Hintergrund nach. Eine Vorlage, die gerade in ClickUp angelegt
wurde, erscheint also beim nächsten Öffnen — Instagram muss nicht neu geladen
werden.

**Eingesetzt wird per Zwischenablage-Ereignis.** Instagrams Verfassen-Feld
läuft auf Lexical. `execCommand('insertText')` wirft `\n` weg,
`insertLineBreak` blockiert die weitere Eingabe — ein `ClipboardEvent` mit
`text/plain` kommt mehrzeilig an. Lexical verarbeitet es **asynchron**; eine
Prüfung direkt danach sieht das Feld noch leer. Als Rettung bleibt
`insertText`, falls das Ereignis nicht ankommt.

### Urheber und Filter

ClickUp liefert `creator.username`. Daraus bildet `initialen()` das Kürzel
hinter dem Titel: „Josia Loos" wird zu `JL`, ein einzelnes Wort zu den ersten
zwei Zeichen, und bei einer Mailadresse zählt nur der Teil vor dem `@` — sonst
würde aus „josia@…" ein `JP`. Fehlt der Urheber, bleibt das Kürzel **leer**;
lieber nichts als etwas Erfundenes.

Die Filterleiste erscheint erst ab **zwei** Urhebern — bei einem wählt sie
nichts aus und kostet nur Platz. Der gewählte Urheber steht in `vlWer` und wird
beim Öffnen auf „Alle" zurückgesetzt: ein Filter, der still weiterwirkt, lässt
einen Text vermissen, den es sehr wohl gibt. Verschwindet die gefilterte Person
beim Nachladen, fällt der Filter ebenfalls auf „Alle".

**Die Vorschauzeile ist einzeilig** (`vlVorschau`) und ersetzt alle Umbrüche
durch Leerzeichen. Vorher nahm sie die erste nicht leere Zeile — und weil
unsere Vorlagen fast alle mit „Hi," auf eigener Zeile beginnen, hießen alle
Einträge gleich.

**Die Farben kommen aus Instagrams CSS-Variablen**, als RGB-Dreier:
`rgb(var(--ig-primary-text, 12, 16, 20))` und entsprechend
`--ig-secondary-text`, `--ig-elevated-background`, `--ig-primary-background`,
`--ig-separator`, `--ig-highlight-background`. Feste Werte waren im Dark Mode
hell auf hell; eine Prüfung verbietet Hex-Farben in diesem Teil des
Stylesheets.

#### Die Werte, gemessen statt vermutet

Am 27.10.2026 an der laufenden Seite abgefragt, einmal hell und einmal mit
erzwungenem `prefers-color-scheme: dark`:

| Token | hell | dunkel |
|---|---|---|
| `--ig-primary-text` | `12, 16, 20` | `245, 245, 245` |
| `--ig-elevated-background` | `255, 255, 255` | `33, 35, 40` |
| `--ig-highlight-background` | `243, 245, 247` | `38, 38, 38` |
| `--ig-primary-button` | `74, 93, 249` | `74, 93, 249` |
| `--ig-text-on-color` | `255, 255, 255` | `255, 255, 255` |

Daran hängen zwei Erkenntnisse:

**Warum die Knöpfe unsichtbar waren.** `.igfu-link` und `.igfu-close` tragen
global `color: #1c2b33` = `rgb(28, 43, 51)` auf durchsichtigem Grund. Der
Panel-Grund im Dark Mode ist `rgb(33, 35, 40)` — praktisch derselbe Wert,
Kontrast rund 1:1. Erst der Hover-Hintergrund machte sie lesbar. Gemeldet am
26.10.2026 für das Vorlagen-Widget, betraf genauso die Notiz-Leiste.

**Warum nicht den Modus erkennen.** Eine eigene Erkennung kann dem
widersprechen, was Instagram rendert. Am 27.10.2026 geprüft: die Klasse
`__fb-light-mode` auf `<html>` gegen `__fb-dark-mode` zu tauschen ändert die
Variablen **nicht** — wer sich darauf verließe, läge falsch. Instagrams eigene
Klassennamen scheiden auch aus, die sind verschleiert und wechseln mit jedem
Deploy. Die Variablen sind die stabile Schnittstelle.

`--ig-primary-button` ist in **beiden** Modi dasselbe Blau/Lila und trägt
deshalb die Knöpfe: `.igfu-link` als Schriftfarbe, `.igfu-done` als Füllung
mit `--ig-text-on-color` als Schrift. Was keine eigene Farbe braucht —
`.igfu-close`, `.igfu-empty` — nimmt `color: inherit` und damit die
Schriftfarbe des Panels. Schrift und Grund können so nicht auseinanderlaufen.
Die Hover-Flächen sind durchscheinendes Grau, das hellt auf Hellem auf und
dunkelt auf Dunklem ab, ohne eine Farbe zu kennen.

**Nur innerhalb der beiden Panels.** `#igfu-panel` hat weiterhin
`background: #fff` fest eingebaut; helle Schrift darauf wäre genauso unlesbar,
nur andersherum. Eine Prüfung hält beides fest: dass der neue Block dem Theme
folgt **und** dass das große Panel vorerst fest bleibt.

**Nebenbefund zur Fehlersuche.** Dass macOS im Dark Mode steht, heißt nicht,
dass die Seite das erfährt: `matchMedia('(prefers-color-scheme: dark)')` meldet
in Chrome, was **Chromes** Darstellungsmodus sagt, und der gilt pro Profil.
Instagram hatte dort keine eigene gespeicherte Einstellung (localStorage und
Cookies leer), folgte also dem Browser. Bei der Suche nach „warum sieht das
hier anders aus" zuerst `matchMedia` abfragen, nicht das Betriebssystem.

### KI-Antwort im Vorlagen-Menü (10.4)

Freigegeben von Josia am 30.11.2026. Die Nachfass-Sitzung schreibt Entwürfe
als **ClickUp-Kommentar** am Task, als „Josia's Claude“. Es gibt kein Custom
Field (Free-Plan) und keinen Text in der Beschreibung (Markerzeilen, 7.4).

**Format** (verbindlich, `kiZerlegen()`):

```
KI-Antwort · Stand 30.11.2026 · Postfach partner|normal
Angenommen: …
Ton: …
⚠ Unsicher: …
---
<Text, genau so, wie er eingefügt werden soll>
```

- Die erste Zeile beginnt mit `KI-Antwort` (`KI_KOPF`). Ohne eine Zeile, die
  nur aus `---` besteht, gilt der Kommentar nicht als Entwurf, denn sonst wäre
  unklar, was eingefügt wird.
- Über `---` steht die Begründung (Briefing 8.5). Sie wird angezeigt und nie
  eingefügt. Unter `---` steht nur der Text, ohne Marker, Kennungen oder
  Handles.

**Anzeige:** `kiEintrag()` steht in `vlListe()` vor allen Vorlagen, unabhängig
von Suche und Urheber-Filter, mit den Klassen `.igfu-ki` und `.igfu-ki-badge`.
Gezeigt wird nur der neueste offene Entwurf je Task (`kiOffen()`). Der Task
kommt über `sammlerTask()`, also funktioniert es in beiden Postfächern. Die
Kommentare kommen aus `koKommentareLaden()`. `koHolen()` zweigt die Entwürfe
in `kiCache` ab und filtert sie aus der Notiz-Leiste. Ist die Leiste nicht
geladen, lädt `kiLaden()` nach (höchstens einmal pro Minute je Task).

**Einfügen ändert nichts am Entwurf** (Josia: „Vom Einfügen alleine darf er auf
keinen Fall gelöscht werden, erst wenn er abgeschickt wurde.“). Vermerkt wird
nur lokal `ki:eingefuegt:v1`, und angezeigt wird „eingefügt …, noch nicht
gesendet“.

**Beim Öffnen gleich ins Feld (11.3, `kiAutoTakt()`, jede Sekunde).** Josia am
02.12.2026: Der Entwurf soll beim Öffnen schon im Nachrichtenfeld stehen,
zusätzlich zum Menü-Eintrag. Eingefügt wird über denselben Weg wie beim Klick
(`vlEinsetzen()`, Einfüge-Ereignis für Lexical). Bedingungen, alle zugleich:
- Die Unterhaltung ist seit mindestens `KI_AUTO_RUHE` (2,5 s) offen, der Tab
  sichtbar, das Feld leer (`kiFeldLeer()`), der Verlauf sichtbar
  (`igNachrichtenLesen()` nicht leer). Direkt davor läuft
  `kiGesendetPruefen()`; ist der Entwurf damit erledigt, passiert nichts.
- Kein Lauf **in diesem Tab**: weder ein aktiver `nachfass:lauf:v1`, der
  diesem Tab gehört (`laufHier()`), noch `laufUnterwegs`. Jede Kennung, die
  währenddessen offen war oder mit so einem Lauf geladen wurde, landet in
  `kiAutoGesperrt` und bleibt für diese Seite gesperrt. Sonst bliebe nach dem
  Tageslauf in jeder geöffneten Unterhaltung ein ungesendeter Entwurf stehen
  (Instagram behält ihn je Unterhaltung).
- **Fehler bis 11.7 (behoben in 11.8):** Gesperrt wurde, sobald *irgendwo* ein
  Lauf aktiv war, und auch während `holtLaeuft` (Meta-Abruf) und
  `laeuftDurchlauf`. Seit 11.5 arbeitet aber nur der startende Tab den Lauf ab,
  der Zustand „aktiv“ liegt im gemeinsamen GM-Speicher. Lief der Tageslauf in
  einem anderen Tab oder blieb ein abgebrochener Lauf als aktiv stehen, wurde in
  Josias Arbeits-Tab jede geöffnete Unterhaltung gesperrt. Josia am 10.12.2026:
  „oft wird der Text nicht ins Eingabefeld geschrieben“. Meta-Abruf und
  Durchlauf öffnen keine Unterhaltung und sperren deshalb nicht mehr.
- Höchstens einmal je Kommentar und Kennung (`ki:auto:v1`,
  Schlüssel `<kommentarId>|<tid>`), vermerkt **vor** dem Einfügen. Gelöschter
  Text kommt so nicht wieder. War der Entwurf schon per Menü eingefügt
  (`ki:eingefuegt:v1`), unterbleibt es ebenfalls.
- Danach wie beim Klick: `ki:eingefuegt:v1` und die Einfügung je Kennung in
  `kiEinfuegungen` (seit 11.3 eine Map statt einer Variablen, weil nacheinander
  mehrere Unterhaltungen gefüllt werden). Beim Senden vergleicht
  `kiSendenErkannt()` also wie bisher mit dem Entwurf (Abschnitt 9g). Tag und
  Vermerk bleiben bis zum Senden.
- Nach 800 ms wird geprüft, ob Text im Feld steht und der Senden-Knopf
  (`kiSendenKnopf()`, „Send“/„Senden“ nahe der Verfassen-Zeile) aktiv ist.
  Meldung: „KI-Entwurf eingefügt – prüfen und senden“, sonst ein Hinweis.
- Nur instagram.com, denn `kiTaskJetzt()` und das Vorlagen-Menü gibt es nur
  dort. Beide Postfächer (`IG_OFFEN` mit und ohne `partnerships/`).

**Gesendet erkennen** (`kiGesendetPruefen()`, alle 3 s): Gelesen wird der
sichtbare Verlauf (`igNachrichtenLesen()`). Seit 10.7 genügt **eine eigene
Nachricht** mit `zeit` **nach** dem Kommentar, gleich welchen Inhalts: Josia hat
sich dann gekümmert, der Entwurf ist überholt (`ki:erledigt:v1` = `gesendet`).
Bis 10.6 musste der Text dem Entwurf ähneln (Dice-Koeffizient ≥ 0,6); das ist
mitsamt `kiAehnlich()` entfallen. Nachrichten des Gegenübers und ältere eigene
Nachrichten zählen nie. „Verwerfen“ setzt `verworfen`. Nach ClickUp wird in
keinem der Fälle etwas geschrieben, bis auf den Tag aus dem nächsten Absatz.

**Tag `ki-entwurf` (10.6, Regel seit 10.7).** Die Nachfass-Sitzung setzt ihn
beim Posten. Josia filtert in ClickUp danach: die Liste der Kontakte, bei denen
er noch etwas tun muss. Am 30.11.2026 entschied er: nicht beim Einfügen und nicht
erst beim nächsten Export. 10.6 nahm den Tag nur ab, wenn ein über das Menü
eingefügter Entwurf ähnlich gesendet wurde. Im Einsatz blieb er dadurch stehen,
wenn Josia selbst etwas schrieb. Seit 10.7 gilt: **Jede Nachricht, die Josia in
der Unterhaltung dieses Tasks abschickt, nimmt den Tag ab.**
- Zwei Lauscher im Erfassungsmodus (capture) laufen, bevor Instagram das Feld
  leert: `keydown` Enter ohne Shift im `div[role="textbox"]` und ein Klick auf
  einen Knopf mit Namen bzw. aria-label „Send“/„Senden“. Beide rufen
  `kiSendenErkannt()`.
- **Business Suite (11.4).** Bis 11.3 lief `kiSendenErkannt()` nur auf
  instagram.com: `kiTaskJetzt()` kennt die Business Suite nicht, wer dort
  sendete, behielt den Tag. Jetzt sucht `kiTaskBS()` den Task über
  `selected_item_id` (`cuTasks`) und, fehlt die Kennung, über den Handle der
  Kontaktkarte (`handleAusKarte()`, nur bei genau einem Task). Das Antwortfeld
  ist dort ebenfalls ein Lexical-`div[role="textbox"]`, der Knopf heißt
  „Senden“ (gemessen am 02.12.2026). In der Business Suite gibt es kein
  Einfügen, also auch keine gesendete Fassung, nur Tag und Vermerk.
- **Abnehmen selbst (11.4, `kiTagAbnehmen()`).** Direkt `DELETE
  /task/{id}/tag/ki-entwurf` (beides URL-kodiert) mit dem im Skript
  hinterlegten ClickUp-Token, danach `GET /task/{id}` zur Kontrolle. Bis 11.3
  lief es über `cuTagSetzen()`, das Fehler ohne „wiederholbar“/„blockierend“
  (z. B. 400, 404) still als „war gar nicht dran“ verbuchte; dann stand
  „entfernt“ da, obwohl der Tag blieb. Jetzt wird jeder Fehler gemeldet, auch
  ein Tag, der nach dem DELETE noch dran ist. Fehlt der Tag im lokalen Stand
  (der nur alle zwei Minuten neu geladen wird), aber ein Entwurf war offen oder
  eingefügt, wird erst per GET nachgesehen und nur bei Bedarf gelöscht.
- Dort gilt nur: Das Feld ist nicht leer, eine Unterhaltung ist offen, ihr Task
  ist eindeutig (`kiTaskJetzt()`, derselbe Weg wie beim Sammler) und trägt den
  Tag. Dann folgt `cuTagSetzen(taskId, ki-entwurf, , false)`, also DELETE.
  Der offene Entwurf wird zugleich als `gesendet` vermerkt.
- **Rückfall:** `kiGesendetPruefen()` nimmt den Tag ebenfalls ab, wenn im
  Verlauf eine eigene Nachricht nach dem neuesten Entwurf steht. Das greift nach
  einem Neuladen, bei einer vom Handy gesendeten Nachricht oder wenn der Entwurf
  hier schon erledigt war, der Tag aber noch dran ist.
- **Sammellauf (10.8):** Josia öffnet keine Unterhaltungen von Hand. Nach
  „Fällige Verläufe holen“ ruft das Skript `kiTagsAusKorb()` auf, und zwar nach
  dem Meta-Weg sofort und nach dem Tab-Lauf an seinem Ende. Für jeden Task mit
  dem Tag, zu dem der Korb eine eigene Nachricht (`von: ich`) enthält, lädt
  es die Kommentare. Liegt die jüngste eigene Nachricht nach dem neuesten
  Entwurf, geht der Tag ab (leise, mit einer Zahl in der Schlussmeldung), und
  der Entwurf gilt als `gesendet`.
- Doppelte Anfragen verhindert `kiTagLaeuft`. Nach einem Fehler wartet
  `kiTagFehler` fünf Minuten (`KI_TAG_PAUSE`), statt alle drei Sekunden neu zu
  versuchen und zu melden.
- „Verwerfen“ nimmt den Tag ebenfalls ab. Das ist Ermessen der Sammler-Sitzung:
  Die Liste soll sich leeren, und ein verworfener Entwurf ist nicht mehr offen.
- Das Abnehmen eines Tags ist kein Statuswechsel, deshalb greift die
  Endstatus-Schranke dafür nicht.

**Tag `manuell-entscheiden` (11.7, `TAG_MANUELL`).** Die Nachfass-Sitzung
setzt ihn bei Fällen ohne Entwurf, in denen Josia entscheidet, und legt dazu
einen Log-Eintrag ab (Kommentar, beginnt mit `Log`). Bis 11.6 kannte das
Skript ihn nicht; nur Josia nahm ihn ab. Josia am 10.12.2026: Hat er
geantwortet, soll er automatisch weg. Umgesetzt mit denselben Wegen wie bei
`ki-entwurf`:
- `kiTagAbnehmen()` heißt im Kern jetzt `tagAbnehmen(taskId, name, …)`;
  `kiTagAbnehmen()` und `manuellAbnehmen()` sind dünne Hüllen. Sperre
  (`kiTagLaeuft`) und Fehlerpause (`kiTagFehler`) gelten je Task **und** Tag.
- Beim Senden (`kiSendenErkannt()`, instagram.com und Business Suite): trägt der
  Task den Tag im lokalen Stand, geht er ab.
- Rückfall (`kiGesendetPruefen()` beim Öffnen, `kiTagsAusKorb()` nach „Fällige
  Verläufe holen“): Bezug ist `bezugManuell` aus `kiMerken()`, der neueste
  Kommentar der Nachfass-Sitzung, also ein Log-Eintrag oder KI-Entwurf. Eine
  eigene Nachricht danach nimmt den Tag ab. Ohne solchen Kommentar gibt es
  keinen Rückfall, nur das Senden selbst.
- „Verwerfen“ nimmt nur `ki-entwurf` ab, nie `manuell-entscheiden`.

### Altes Einzelskript „Standardnachrichten“ (11.8)

Bis 8.0 gab es die Vorlagen als eigenes Skript („Standardnachrichten für
Instagram“, 0.1/0.2, Klassen `igsn-*`, eigener GM-Speicher). Ist es in
Tampermonkey noch installiert, steht ein zweiter Knopf „⚡︎ Vorlagen“ in der
Verfassen-Zeile, dessen Liste leer ist. `vlAltSkript()` blendet `.igsn-knopf`
aus und meldet einmal je Seite, dass es gelöscht werden kann. Löschen kann nur
Josia in Tampermonkey.

## 9c. Das Einstellungs-Formular (9.9)

Der Knopf im Panelkopf heißt seit 9.9 **„Einstellungen"**, vorher „ClickUp".
Das war schlicht falsch: hinter dem Formular stehen auch UpPromote, die
Meta-API und reine Anzeigefunktionen wie „Inhalte-Seite öffnen".

### Die Gliederung

Bis 9.8 hingen alle sechzehn Knöpfe in einer flachen `.igfu-form-knoepfe`-Reihe.
Seit 9.9 sind es fünf Abschnitte (seit 10.1 sechs), geordnet nach **Wirkung**,
nicht nach Fremdsystem:

| Abschnitt | Kriterium |
|---|---|
| Zugang | Liste und Token, speichern und prüfen |
| Holen und abgleichen | zieht Daten nach (UpPromote, Meta, ClickUp, Tags) |
| Prüfen | **ändert nichts**, stellt nur Fundlisten ins Panel |
| Reparieren | **schreibt in ClickUp** — abgesetzt über `[data-art="schreibt"]` |
| Nachfass-Sammler (10.1) | Korb exportieren oder leeren, schreibt nichts nach ClickUp — siehe 9d |
| Einmalige Reparaturen | Altlasten, in einem zugeklappten `<details>` |

Die Trennung „liest nur" gegen „schreibt" ist die wichtigste, die sich hier
sichtbar machen lässt — an den schreibenden Knöpfen ist zweimal Schaden
entstanden (Task-Namen aus dem Seitentext, Fristen vor dem Startdatum).

Die Knopfbeschriftungen sind **unverändert geblieben**. Die Tests greifen
Knöpfe über `knopf(doc, text)` am genauen Text ab; ein Umbenennen hätte rund
zwanzig Prüfungen angefasst, ohne irgendetwas zu verbessern.

### Wie viel Arbeit die Altlasten noch finden

Am 25.11.2026 rein lesend gegen den echten Bestand (362 Tasks) gezählt, damit
die Frage „brauchen wir die alle?" nicht nach Gefühl beantwortet wird:

| Knopf | Betroffen | Gemessen an |
|---|---|---|
| Alte Postfach-Links entfernen | 34 | Beschreibungen mit `igfu-ig:` **und** `igfu-thread:` |
| Kennungen richtigstellen | 8 | `igfu-thread:`-Zeile, deren Kennung als `instagram.com/direct/t/<kennung>` danebensteht |
| Anschreib-Links nachtragen | 0 | Handle vorhanden, kein Direct- und kein `ig.me`-Link |

Keine ist tot, deshalb ist keine entfernt worden. Zwei Nebenbefunde aus
derselben Messung:

- Von 69 Tasks mit `igfu-thread:` passen nur 8 auf die Kennungs-Reparatur. Bei
  den übrigen ist der `igfu-thread:`-Wert eine Postfach-ID, während der
  Direct-Link die IG-Thread-ID trägt — **zwei verschiedene Kennungsräume**,
  die Bedingung kann dort gar nicht greifen.
- Der Zweig in `altlinkAufraeumen()`, der Zeilen ab `Link zu Nachrichten:`
  entfernt, findet in **keiner** der 362 Beschreibungen mehr etwas.

### Die Partner-Adressform in `anschreibLinksNachtragen()`

Nach der alten Regel fand der Knopf zwei Tasks (nelly.schulte.1111,
theveganvillage) — beide hatten aber längst einen funktionierenden Link, nur in
der Form `instagram.com/direct/partnerships/t/<kennung>`. Die enthält
`…/direct/t/…` mechanisch nicht, also galten sie als unversorgt, und der Knopf
hätte ihnen einen `ig.me`-Link daneben geschrieben. Die Prüfung akzeptiert seit
9.9 beide Formen. Erweitert wurde bewusst **nur diese Schranke**, die das
Schreiben verhindert — `kennungenRichtigstellen()` bleibt unangetastet, weil
eine Lockerung dort mehr geschrieben würde statt weniger.

### Warum das Formular unten abgeschnitten war

Am 25.11.2026 an der lebenden Seite nachgemessen (Fensterhöhe 828 px):

```
#igfu-panel   max-height min(72vh, 640px) → 596 px,  display:flex/column,
              overflow: visible
.igfu-form    Höhe 706 px,  overflow-y: visible,  min-height: auto
.igfu-body    overflow-y: auto
→ Unterkante des Formulars 104 px unterhalb des Fensterrands
```

Zwei Ursachen greifen ineinander:

- **`min-height: auto`.** Ein Flex-Element bekommt als automatische
  Mindestgröße seine Inhaltshöhe, solange sein `overflow` auf `visible` steht.
  `flex-shrink: 1` läuft damit ins Leere: das 706 px hohe Formular **konnte
  nicht** auf die verfügbaren 547 px schrumpfen.
- **`overflow: visible` am Panel.** Was nicht hineinpasst, wurde nicht
  geklippt, sondern hing unten heraus — über den Fensterrand hinaus. Gescrollt
  wird nur `.igfu-body`, und das Formular liegt daneben, nicht darin. Die
  letzten vier Knöpfe („Fehlende Fristen nachtragen", „Ganze Liste durchgehen",
  „Token löschen") waren schlicht nicht erreichbar.

Der Fix ist `overflow: hidden` am Panel und `overflow-y: auto; min-height: 0`
an **beiden** Kindern. Danach scrollt jedes Kind in sich, und nichts verlässt
den Kasten.

**Das allein reicht aber nicht**, und das ist die Falle an der Stelle: Flexbox
verteilt das Schrumpfen im Verhältnis der **Ausgangsgrößen**. Die Liste ist mit
rund 21 000 px dreißigmal höher als das Formular mit 706 px, also schrumpfen
beide auf denselben Bruchteil — das Formular landete so bei **48 px**, einem
unbrauchbaren Schlitz, und war damit kaum besser dran als vorher. Deshalb
bekommt `.igfu-body` zusätzlich `flex-shrink: 100`: erst weicht die Liste ganz,
dann erst gibt das Formular nach. Ist das Formular zu, hat die Liste den Panel
wieder für sich, und der Faktor spielt keine Rolle.

Am 25.11.2026 an der lebenden Seite gegengemessen, mit eingespielten Regeln:

| Zustand | Formular | Liste | „Token löschen" erreichbar |
|---|---|---|---|
| vorher, Formular offen | 706 px, 104 px außerhalb des Fensters | 0 px | **nein** |
| nachher, Formular offen | 547 px, scrollt | 0 px | ja |
| nachher, Formular zu | — | 547 px, scrollt | — |
| nachher, Panel auf 200 px gedeckelt | 151 px, scrollt | 0 px | ja |

Die letzte Zeile ist die Probe auf kleine Fenster: auch bei einem 200 px hohen
Panel bleibt der unterste Knopf durch Scrollen im Formular erreichbar.

> jsdom rechnet kein Layout, eine echte Abschneide-Prüfung ist dort unmöglich.
> Die Gruppe „Formular und Liste scrollen in sich" prüft deshalb die drei
> Regeln im ausgelieferten CSS-Text. Das ist schwächer als eine Messung, hält
> aber fest, dass niemand sie wieder herausnimmt — und die Messung oben steht
> hier.

## 9d. Der Nachfass-Sammler (10.1)

Zweck: Die Nachfass-Einträge (Log am Task, Entwürfe) sollen aus dem echten
Verlauf entstehen. Instagram-Verläufe kommen anders nicht heraus. Mitlesen über
eine Browser-Fernsteuerung hat Josia abgelehnt, ein unbeaufsichtigter Lauf über
viele Unterhaltungen ist ausgeschlossen. Also liest das Skript mit, während
Josia selbst durchklickt.

**Entscheidungen (Josia, 30.11.2026):**

| Frage | Entscheidung |
|---|---|
| Wohin | Korb im GM-Speicher → Export als JSON-Datei. Nie nach ClickUp. |
| Was | Nur Nachfass-Kandidaten: Task verbunden, `due` ≤ heute **oder** Tag `verlauf-holen` (10.8, `TAG_VERLAUF_HOLEN`; setzt und entfernt die Nachfass-Sitzung, das Skript liest ihn nur), kein Endstatus, keine Karteileiche (`nachfassKandidat()`). |
| Gelesen-Markierung | Nicht zu verhindern. Nur Hinweis, wenn die Zeile vorher ungelesen war. Kein Zurücksetzen, kein Ungelesen-Knopf (siehe 3b). |

**Seitenaufbau, vermessen am 30.11.2026** an einer echten, bereits gelesenen
Unterhaltung, nur Struktur, keine Inhalte notiert:

- Jede Nachrichtenzeile trägt am Fiber `currentMessageRef`: `id`,
  `timestamp_ms` (String, ms), `sender_fbid`, `tombstone_reason`.
  Darüber und darunter hängen `previousMessageRef`/`nextMessageRef`. Die zählen
  nicht.
- Eine Ebene tiefer: `messageRef.content.__typename`. Gesehen wurden
  `SlideMessageText` und `SlideMessageXMAContent` (geteilter Beitrag,
  Story-Antwort). Andere Typen werden über den Namen grob eingeordnet
  (`nachrichtenArt()`), Rückfall `anhang`.
- Der Text liegt **nicht** im Fiber, sondern als Relay-Fragment. Gelesen wird er
  aus `[role="presentation"] div[dir="auto"]`. In derselben Zeile stehen auch
  der Datumstrenner (`span[dir]` außerhalb von presentation), die Reaktion
  (Knopf mit Emoji) und die `<title>` der Aktionssymbole. Die dürfen nicht in
  den Text.
- Richtung: `aria-label` „React to message from <handle>“ (deutsch „… von …“).
  Beim eigenen Konto steht dort der eigene Handle (`eigenerHandle()`). Die
  eigene `sender_fbid` wird dabei gelernt (`ig:selbst-fbid:v1`) und gilt als
  Rückfall für Zeilen ohne Label.
- **Virtualisiert:** Von 20 Zeilen im Baum hatten nur 7 Inhalt. Deshalb sammelt
  `sammlerTakt()` alle 3 s nach und führt über die Nachrichten-ID zusammen.
  Leere Zeilen werden übersprungen, nicht als „leer“ gespeichert.

**Schranken:**

- Erst lesen, wenn dieselbe Adresse zweimal gesehen wurde (Nachprobe nach
  700 ms). Das ist dieselbe Lücke wie bei `karteStabil()`: Beim Wechsel steht
  die neue Adresse kurz über dem alten Verlauf.
- Fremde Verläufe (seit 10.5 über die Absender-Kennungen). **Bis 10.4** wurde
  der ganze Takt verworfen, sobald im aria-label ein anderer Name stand als der
  Handle des Tasks. Im ersten echten Tab-Lauf (30.11.2026) brachte das von 234
  geöffneten Unterhaltungen nur 28 in den Korb. Die Gründe wurden damals nicht
  protokolliert, die Schranke ist der wahrscheinlichste. Das Label ist nicht
  verlässlich der Handle: Es kann der Anzeigename sein, und Handles ändern sich.
  Seit 10.5 wird nur verworfen, wenn
  1. mehr als eine fremde `sender_fbid` in der Ansicht steht (eine
     1:1-Unterhaltung hat genau ein Gegenüber),
  2. die fremde Kennung von der abweicht, die am Korb-Eintrag gemerkt ist
     (`gegenueberFbid`),
  3. ein Label den Handle eines **anderen** Tasks im CRM nennt.
  Die Richtung kommt aus „eigen“ (Label gleich eigener Handle oder eigene
  fbid), sonst gilt die Nachricht als Gegenüber.
- Jeder Ausstieg hinterlässt seinen Grund (`sammlerGrund`): kein Task,
  Karteileiche, Endstatus, keine Frist, Frist noch nicht erreicht, keine
  Nachrichten sichtbar, fremde Absender verworfen, gelesen. Der Tab-Lauf zählt
  sie in `nachfass:lauf:v1` → `gruende` und zeigt am Ende eine Zusammenfassung
  (Meldung, Standzeile, `letzterLauf` in der Export-Datei, nur Zahlen). Ist ein
  Grund endgültig (`LAUF_ENDGUELTIG`), geht der Lauf sofort weiter, statt 20 s
  zu warten. Landet Instagram ohne Kennung in der Adresse, etwa bei einer
  veralteten Kennung, zählt das als „Unterhaltung nicht gefunden“ und hält den
  Lauf nicht mehr an.
- **Meta-„Timeout“ (10.9).** Am 01.12.2026 brach Meta schon die erste Seite der
  Unterhaltungsliste (25 je Seite, mit Teilnehmern) serverseitig ab: HTTP 400,
  Text „Timeout“. Der Token war in Ordnung (kein Code 190). `metaRequest()`
  stuft 400 mit „Timeout“, „reduce the amount of data“ oder „unknown error“ bzw.
  Code 1, 2, -2 jetzt als wiederholbar ein („zu groß“).
  `metaOrdnerUnterhaltungen()` beginnt mit 10 je Seite (`META_SEITEN`) und
  geht bei einem solchen Fehler auf 5, dann 2 herunter. Bricht Meta mitten im
  Blättern trotzdem ab, bleibt das bis dahin Geholte erhalten
  (`unvollstaendig` in Meldung und `letzterAbruf.metaUnvollstaendig`), der
  Rest geht in den Tab-Lauf.
- **Letzter Abruf (10.9).** Jeder Druck auf „Fällige Verläufe holen“ landet in
  `nachfass:abruf:v1`: Zeitpunkt, Zahl der Kandidaten, `metaGeholt`,
  `metaGrund`, `metaPartner`, `tabZiele`, `ohneKennung` und `tabLauf`
  (`gestartet`, `abgelehnt`, `nicht nötig`, `keine Kandidaten`,
  `nicht gestartet (nicht auf instagram.com)` oder `Fehler: …`). Das steht in
  der Standzeile und in der Export-Datei als `letzterAbruf`, dazu
  `metaTokenHinterlegt` (nur ja/nein) und `metaStatus`. Anlass: Am 01.12.2026
  enthielt ein Export nur sechs Unterhaltungen, alle beim Öffnen mitgelesen,
  und `letzterLauf` war leer. Ob der Knopf gedrückt, Meta leer geblieben oder
  der Tab-Lauf abgelehnt worden war, ließ sich nicht mehr feststellen.
  Sind beim Drücken noch keine Tasks aus ClickUp geladen, sagt die Meldung das,
  statt „Keine fälligen Tasks“.
- `sammelText()` entfernt elfstellige Zahlen (§ 139b Abs. 2 AO, Steuer-ID) und
  IBAN-Muster, kürzt auf 4000 Zeichen.
- Höchstens 400 Nachrichten je Unterhaltung, die ältesten fallen heraus.
- Haltbarkeit `KORB_TAGE` = 7, gezählt ab dem ersten Mitlesen. Geprüft bei
  jedem `korbLaden()`. Export und „Korb leeren“ setzen den Korb auf leer.
  Briefing 8.6: kein Schattenarchiv.

**Welcher Task (10.2, `sammlerTask()`):** In 10.1 nur `cuTasks[tid]`. Das
traf im normalen Postfach nicht. Am 30.11.2026 rein an den Listenzeilen
nachgemessen, ohne eine Unterhaltung zu öffnen: Dieselbe Person stand in beiden
Listen mit **gleicher Benutzer-ID und zwei verschiedenen Kennungen**. Am Task
steht oft nur die Partner-Kennung. Das Anhängen der zweiten
(`verbinden-handle` über `cuNutzer`) läuft über die Warteschlange und kommt
spät oder nie, wenn die Zeile nicht in der Liste stand. Reihenfolge jetzt:

1. `cuTasks[tid]`, also die Kennung,
2. `cuNutzer[igNutzer.get(tid)]`, die Benutzer-ID aus der Listenzeile
   (`igRows()` füllt `igNutzer`, auch für die offene Zeile),
3. der aus der Karte gelesene Handle (`handleVon(tid)`, Quelle `karte`), nur
   bei genau einem Task mit diesem Handle.

Karteileichen zählen auf keinem Weg. Der Weg steht im Korb als `zuordnung`
(`kennung` | `nutzer` | `handle`). Beide Unterhaltungen einer Person können als
zwei Einträge mit derselben `taskId` im Korb liegen.

**Lesestand vor dem Öffnen:** `igRows()` legt den Ungelesen-Stand jeder Zeile
in `igLesestand` ab, ausgenommen die gerade offene. Sonst stünde dort nach dem
Klick immer „gelesen“. Wird eine Unterhaltung über einen Link geöffnet, ohne
dass ihre Zeile vorher zu sehen war, steht `warUngelesen: null`, also
unbekannt.

**Dateiformat** (`korbDatei()`):

```json
{
  "format": "nachfass-korb", "formatVersion": 1, "skript": "10.1",
  "exportiert": "<ISO>", "eigenesKonto": "<handle>",
  "unterhaltungen": [{
    "tid": "…", "postfach": "normal|partner", "taskId": "…",
    "zuordnung": "kennung|nutzer|handle|api", "abgeschnitten": false,
    "handle": "…",
    "status": "…", "frist": "YYYY-MM-DD", "warUngelesen": true,
    "erfasst": "<ISO>",
    "nachrichten": [{ "id": "…", "zeit": "<ISO>", "von": "ich|gegenueber|?",
                      "art": "text|bild|video|sprachnachricht|geteilt|anhang",
                      "text": "… oder [Bild] usw." }]
  }]
}
```

Download über `a[download]` mit Blob-URL. Gibt es kein `URL.createObjectURL`
(jsdom), wird eine `data:`-URL genommen. Die Tests lesen genau diese aus.

**Wer die Datei liest:** die Nachfass-Sitzung. Sie schreibt daraus den
Log-Kommentar (8.1: faktisch, keine Einschätzungen, keine kopierten Verläufe)
und löscht die Datei danach.

### 9e. Verläufe holen ohne Klicken (10.3)

Josia am 30.11.2026: Er will nicht von Hand durchklicken. Die Regel „kein
unbeaufsichtigter Lauf“ aus der Übergabe stammt nicht von ihm. Deshalb jetzt
`faelligeVerlaeufeHolen()` hinter dem Knopf „Fällige Verläufe holen“:

**Stufe 1, Meta-API** (`verlaeufeUeberMeta()`), nur GET:
- `/<Seite>/conversations?platform=instagram&fields=participants,updated_time`
  für das normale Postfach und dasselbe mit `&folder=partnership` für den
  Partner-Ordner. Der Partner-Ordner braucht
  `instagram_creator_marketplace_messaging`. Ein Fehler dort heißt nur
  „Partner nicht verfügbar“, kein Abbruch.
- Zuordnung über `participants.username` gegen den Handle am Task. Die
  API-Kennungen sind andere als die im Postfach.
- `/<Unterhaltung>/messages?fields=id,created_time,from,message,attachments,shares,story&limit=20`.
  Meta gibt Details nur für die 20 jüngsten heraus. Steht `paging.next` da oder
  kommen 20 zurück, wird `abgeschnitten: true` gesetzt.
- Der Tab-Weg (`sammlerTakt()`) liest nur, was Instagram in der geöffneten
  Unterhaltung zeigt. Das sind beim Öffnen die jüngsten 20, ältere erst beim
  Hochscrollen. Seit 11.6 gilt dort dieselbe Regel: ab `IG_SICHTBAR_BLOCK` = 20
  gelesenen Nachrichten ist `abgeschnitten: true`. Bis 11.5 blieb das Feld auf
  diesem Weg immer `false`. Die Nachfass-Sitzung fand am 03.12.2026 zwei
  Verläufe mit genau 20 Nachrichten und `false`. `true` heißt also „kann
  länger sein“, nicht „ist sicher länger“.
- Höchstens 2 Abrufe pro Sekunde je Seite (Meta-Doku), daher `META_PAUSE` 600 ms.
- Richtung: `from.id` gleich dem Teilnehmer, also Gegenüber, sonst eigenes Konto.
  Text läuft durch `sammelText()`. Im Korb unter `api:<normal|partner>:<id>`,
  `zuordnung: 'api'`.
- Ergebnis in `meta:status:v1` (`ok`, `grund`, `partner`, `stand`). Die
  Standzeile zeigt es an (`metaStatusText()`). `metaRequest()` behandelt jetzt
  auch **400 mit Fehlercode 190** als ungültigen oder abgelaufenen Token. So meldet
  Meta das tatsächlich, und bis 10.2 kam es nur als „Fehler 400“ an.

**Nachgebessert in 10.4, nach dem ersten echten Einsatz am 30.11.2026:**
- Die Seiten-ID fehlte, weil `metaSeite()` sie nur aus `asset_id` in einer
  Adresse der Business Suite lernte und Josia auf instagram.com arbeitet. Jetzt
  holt `verlaeufeUeberMeta()` sie bei Bedarf mit dem Seiten-Token über
  `GET /me?fields=id,name` und speichert sie.
- `meta:status:v1` wird auf **jedem** Weg gesetzt, auch bei „kein Token“ und
  „keine Seite“. Vorher blieb die Standzeile dann auf „noch nicht geprüft“
  stehen. Metas eigener Fehlertext steht in der Rückfrage und in der
  Standzeile, der Token nie.
- `META_VERSION` geht von v21.0 auf v24.0. Graph-Versionen gelten rund zwei
  Jahre, v21.0 stammt vom Oktober 2024.
- Die Rückfrage vor dem Tab-Lauf nennt die Auswahl („Frist heute oder früher
  oder Tag verlauf-holen, kein Endstatus, keine Karteileiche, über alle Status“), die Zahl der fälligen
  Tasks, die Zahl der Unterhaltungen, die übersprungenen ohne Kennung und die
  ungefähre Dauer. Die Auswahl ist `nachfassKandidat()`. Sie entspricht dem
  „überfällig ohne Endstatus“ aus Phase 1 der Nachfass-Sitzung, ohne
  Karteileichen, und ist bewusst **nicht** auf die laufenden Beziehungen
  beschränkt.

**Stufe 2, Tab-Lauf** (`laufStarten()`, `laufTakt()`), für alles, was nicht
über die API kam, und für alles, wenn kein oder ein kaputter Token da ist:
- Vorher `confirm()`: Jede geöffnete Unterhaltung gilt als gelesen.
- Ziele sind alle `tidsIG` der übrigen Kandidaten. Partner-Unterhaltungen gehen
  auch unter `/direct/t/<id>/` auf (3b).
- Jede Unterhaltung ist ein eigener Seitenaufruf (`location.assign`). Der
  Zustand liegt deshalb in `nachfass:lauf:v1`.
- Je Seite: warten, bis der Sammler etwas in den Korb gelegt hat
  (`aktualisiert ≥ seiteGeladen`), höchstens `LAUF_WARTEN_MAX` = 20 s, dann
  feste Pause bis `LAUF_PAUSE` = 6 s ab dem Laden, dann die nächste. **Keine
  Zufallszeiten, keine Tricks gegen Metas Erkennung.** Das ist der Unterschied
  zur abgelehnten Sende-Automatik vom 14.10.2026, und gesendet wird ohnehin
  nichts.
- Steht die Seite auf einer anderen Unterhaltung als dem aktuellen Ziel, weil
  Josia geklickt hat, hält der Lauf an, statt zurückzuspringen. Während der
  Pause und während einer Navigation (`laufWeiter`, `laufUnterwegs`) gilt die
  Prüfung nicht. Ohne diese Ausnahme brach der Lauf in der Pause ab, weil noch
  die alte Seite dastand (im Prüfstand gefunden).
- Anzeige `.igfu-lauf` unten links mit Stopp.
- Meta-Zeitüberschreitung (30.11.2026, noch mit v21.0: „Meta hat zu lange
  gebraucht“): Seit 10.5 gilt ein Zeitlimit von 60 s statt 25 s, 25 statt 50
  Unterhaltungen je Seite und ein zweiter Versuch nach 3 s bei
  wiederholbaren Fehlern (`metaMitWiederholung()`), nicht bei Token-Fehlern.
- Ein zweiter Tab mit einer Instagram-Profilseite wird **nicht** vom Skript
  geöffnet. Jedes `window.open` hängt an einem Klick. Profilseiten öffnet nur
  der Link „@handle“ in der Notiz-Leiste (`target=_blank`), und auch der nur
  beim Klick.

**Meta-Doku-Stand (30.11.2026)**, Belege in der Übergabe an Josia: Standard
Access genügt für Apps, die nur Rolleninhaber nutzen, also ohne App Review.
Offen ist, ob das bei der Marketplace-Berechtigung echte Partner-Unterhaltungen
liefert oder nur Testkonten. Weitergabe an einen KI-Dienstleister ist nach den
Platform Terms 5.a nur mit schriftlicher Vereinbarung und Verarbeitung allein
auf Weisung erlaubt. Das ist die AVV, kein Consumer-Abo.

## 9g. Täglicher Lauf, Ablage und gesendete Fassung (11.0)

Josia am 02.12.2026: Korb und Hochladen von Hand sind „viel zu kompliziert,
das muss … komplett von selbst einmal am Tag durchlaufen“. Außerdem soll die
Nachfass-Sitzung aus seinen Überarbeitungen lernen.

**Täglicher Lauf** (`autoTakt()`, alle 5 s, erster Takt nach 3 s):
- Nur auf instagram.com, mit eingerichtetem ClickUp und geladenen Tasks.
- Ab `AUTO_STUNDE_STANDARD` = 12 Uhr Ortszeit. Für den Prüfstand
  überschreibbar über `nachfass:auto:stunde:v1`; im Panel nicht einstellbar.
- Schalter `nachfass:auto:an:v1`, Standard an (Häkchen im Panel). Der
  Prüfstand setzt ihn standardmäßig auf aus, sonst liefe er nach 12 Uhr in
  jedem Instagram-Test los.
- Sperre über `nachfass:auto:tag:v1` = `{ tag, tab, wann }`. Ein Tab trägt
  sich mit seiner Tab-Kennung (`tabKennung`, siehe unten) ein, wartet 1,5 s und läuft nur, wenn
  er danach noch eingetragen ist. Die Sperre gilt ab dem Eintragen, ein
  abgebrochener Lauf startet am selben Tag also nicht neu.
- Dann `faelligeVerlaeufeHolen({ auto: true })`: Meta, dann der Tab-Lauf ohne
  `confirm()`. Der Lauf trägt `auto: true`. Am Ende (`laufTakt`) oder beim
  Abbruch (`laufAbbrechen`) folgen `kiTagsAusKorb()` und dann
  `korbAblegen('auto')`. Braucht es keinen Tab-Lauf, wird im `finally`
  abgelegt.

**Ablage** (`korbAblegen(art)`):
- `GM_download` mit `name` = `tzampas-nachfass/nachfass-korb-JJJJ-MM-TT-HHMM.json`
  (`ABLAGE_ORDNER`), `url` als `Blob`, `saveAs: false`,
  `conflictAction: 'uniquify'`. Neuer `@grant GM_download`.
- Den Korb leert sie nur nach `onload`. Bei `onerror` bleibt er erhalten, und
  `nachfass:ablage:v1` hält den Fehlercode fest (`not_enabled`,
  `not_whitelisted`, `not_permitted`, …). Er steht in der Standzeile.
- Unterordner gehen nur im Tampermonkey-Download-Modus „Browser API“. Die
  Einrichtung steht in der Bedienung. Wie andere Modi einen Schrägstrich im
  Namen behandeln, ist nicht dokumentiert. Die Tagessitzung sucht deshalb
  rekursiv unter Downloads nach `*nachfass-korb-*.json`.
- „Korb exportieren“ ruft `korbExportierenKnopf()` auf: erst `korbAblegen('hand')`,
  bei Fehler der alte normale Download (`korbExportieren()`). Ohne `GM_download`
  gleich der normale Download, bei `'gesperrt'` nichts (11.5).
- Der Korb kann bei einer gescheiterten Ablage in der nächsten Datei wieder
  auftauchen. Die Tagessitzung entdoppelt über `tid` und die Nachrichten-`id`.

**Ein Lauf, ein Tab, eine Datei (11.5).** Beim ersten echten Lauf am
02.12.2026 entstanden zwei Dateien mit fast gleichem Inhalt, und der Lauf
brach nach wenigen Unterhaltungen ab. Ursache: Der Tab-Lauf
(`nachfass:lauf:v1`) liegt im gemeinsamen GM-Speicher, und `laufTakt()` lief
in **jedem** instagram.com-Tab. Ein zweiter Tab sah dort eine andere
Unterhaltung, wertete das als „Josia hat selbst geklickt“, brach ab und legte
ab, während der erste Tab ebenfalls ablegte.
- `tabKennung`: je Tab eine Kennung im `sessionStorage` (`igfu-tab`), übersteht
  das Neuladen desselben Tabs, nicht aber einen neuen Tab.
- `laufStarten()` schreibt `tab: tabKennung` in den Lauf. `laufTakt()` macht nur
  weiter, wenn `laufHier(l)` gilt. Ein Lauf ohne `tab` (aus Versionen vor 11.5)
  gilt überall. Die Stopp-Zeile zeigen alle Tabs, **Stopp** wirkt überall.
- `korbAblegen(art)` nimmt vorher die Sperre `nachfass:ablage:sperre:v1` =
  `{ tab, wann }` (120 s), wartet 0,8 s und prüft, ob sie noch ihm gehört.
  Sonst gibt sie `'gesperrt'` zurück und legt nichts ab, der Korb bleibt. Im
  selben Tab verhindert `ablageLaeuft` eine zweite Ablage. Die eigentliche
  Ablage steht in `korbAblegenJetzt(art)`.
- **Fehler in 11.5 bis 11.8, behoben in 11.9:** Wurde der startende Tab
  geschlossen (oder Chrome neu gestartet), arbeitete kein Tab den Lauf weiter.
  Er blieb aktiv stehen („2 von 215“), legte nie ab und blockierte
  `autoTakt()`, das bei aktivem Lauf nichts startet. Vom 04.12. bis 10.12.2026
  entstand so keine einzige Datei.
- Seit 11.9 schreibt der arbeitende Tab in jedem Takt (1 s)
  `nachfass:lauf:puls:v1` = `{ tab, wann }`. Fehlt das Lebenszeichen länger
  als `LAUF_VERWAIST_MS` = 60 s (oder gibt es keins, wie bei Läufen aus 11.5
  bis 11.8), trägt sich ein anderer Instagram-Tab in `tab` ein und arbeitet ab
  dem nächsten Takt weiter, wenn er dann noch eingetragen ist. Zuerst geht er
  zur aktuellen Unterhaltung. Ein Tageslauf (`auto`) von einem früheren Tag
  wird stattdessen mit `laufAbbrechen()` beendet und abgelegt. Danach startet
  `autoTakt()` den heutigen.
- Grenze: „Tab duplizieren“ in Chrome kopiert den `sessionStorage`, dann
  tragen zwei Tabs dieselbe Kennung.
- Nicht geklärt: Eine der beiden Dateien hatte statt des Unterordners einen
  Unterstrich im Namen. Die Tagessitzung sucht ohnehin beide Formen.

**Gesendete Fassung** (`kiFassungSichern()`):
- Das Format ist mit der Nachfass-Sitzung abgestimmt (02.12.2026). Sie wertet
  es aus.
- Auslöser ist `kiSendenErkannt()` (Enter oder Senden), wenn vorher eine
  KI-Antwort aus dem Menü in dieselbe Unterhaltung desselben Tasks eingefügt
  wurde (`kiEinfuegung`). Ohne Einfügen gibt es keine Fassung. „Verwerfen“
  schreibt nichts.
- `POST /comment/<KI-Kommentar-ID>/reply` mit `notify_all: false`:

  ```
  Gesendete Fassung · 2026-12-02T11:04:00.000Z · geändert
  ---
  <der gesendete Text>
  ```

  Die Zeit ist ISO in UTC. „unverändert“ heißt: gleich dem Entwurf nach
  Leerraum-Normalisierung. Der Text läuft durch `sammelText()` (Steuer-ID,
  IBAN). Je Entwurf gibt es höchstens eine Fassung (`ki:fassung:v1`).
  Scheitert die Anfrage, wird der Vermerk zurückgenommen und eine Meldung
  gezeigt.
- Grenze: Die Einfügung liegt nur im Speicher der Seite. Wird zwischen
  Einfügen und Senden neu geladen, entsteht keine Fassung.

## 10. Tests

```bash
node tests/postfach.test.mjs
node tests/lader.test.mjs
```

jsdom mit nachgebauten GM-Funktionen, ClickUp- und UpPromote-Antworten. Keine
echten Anfragen, keine echten Zugangsdaten.

**Der Lauf dauert einige Minuten** und ist auf Zeitfenster angewiesen —
mehrere Prüfungen warten auf Vorgänge, die im Skript bewusst verzögert laufen.
Deshalb schließt `starte()` das jsdom-Fenster der vorigen Gruppe. Ohne das
bleiben pro Gruppe drei Intervalle stehen (`syncActive`, `karteAuslesen`, der
ClickUp-Abruf); bei über siebzig Gruppen feuern am Ende Hunderte gleichzeitig,
der Lauf wird immer langsamer, und Prüfungen mit Zeitfenster fallen um, **obwohl
am Skript nichts falsch ist**. Am 06.10.2026 sah das nach drei Regressionen aus
und war keine.

**Der Handle wird vor dem Anlegen abgewartet.** `crmKlick()` ruft
`handleBeschaffen()` mit `await` und reicht das Ergebnis an `cuTaskSichern()`
weiter. Vorher lief das absichtlich nebenher, damit das Anlegen nicht wartet —
nur kann `cuTaskSichern()` ohne Handle nicht erkennen, dass es zu dieser Person
längst einen Task gibt, und legt einen zweiten an. Bei Bernhard wäre das
passiert: die Zeile heißt im Postfach „Bernhard | Laufen & Trailrunning", der
Task „lauf\_kalti\_lauf — Bernard Kaltrapp". Der gesparte Augenblick ist eine
Dublette im CRM nicht wert.

**Nebenläufigkeit braucht eine gebremste Antwort.** Der Prüfstand antwortet
normalerweise sofort; damit ist das Anlegen längst fertig, bevor der zweite Lauf
überhaupt losgeht, und eine fehlende Sperre fällt nicht auf. `starte()` nimmt
deshalb `verzoegerung: (methode, pfad) => ms`. Die Antwort selbst entsteht
weiterhin sofort — nur ausgeliefert wird sie später, sonst ändert sich der
Zustand des Prüfstands nicht in der Reihenfolge der Anfragen.

**Ein veralteter Spiegel wird über einen Fehlschlag hergestellt.** Für
„Vor dem Anlegen wird der Stand aus ClickUp erneuert" muss `cuTasks` den schon
vorhandenen Task *nicht* kennen. Ein vorbelegter Speicher allein genügt nicht,
weil der Start sofort `cuTasksLaden()` ruft. Also lässt die Prüfung den **ersten**
Listenabruf am Netz scheitern: danach steht im Spiegel nichts, `cuGeladen` bleibt
alt, und `cuAktualisieren()` versucht es zwei Minuten lang nicht erneut.

**Der Spiegel darf auch direkt vorbelegt werden.** Für die Endstatus-Schranke
braucht es den umgekehrten Fall: der Spiegel kennt den Task, aber mit dem
falschen Status. Dafür genügt `speicher: { 'clickup:tasks:v1': { … } }` mit
einem fertigen Task-Objekt in `bilder` und `ohneThread` — der Start ruft zwar
`cuTasksLaden()`, aber `scanRows()` und die Warteschlange laufen davor, und
genau das ist der Fall aus der Wirklichkeit.

**Josias Hand mitten im Lauf** stellt die Prüfung „Sortiert Josia während des
Abgleichs ein" nach: `verzoegerung` bremst den Listenabruf, und direkt danach
ändert die Prüfung `serverTasks[0].status`. Die Antwort auf den Listenabruf war
zu diesem Zeitpunkt schon berechnet — der Abgleich rechnet also mit dem alten
Status, ClickUp meldet den neuen. Ohne diesen Trick lässt sich das Zeitfenster
zwischen Lesen und Schreiben nicht treffen.

**`include_closed` bildet der Prüfstand nach** (seit 13.11.2026). Die
Listen-Abfrage lässt Tasks weg, deren Status vom Typ „closed" ist, solange
nicht `include_closed=true` mitkommt — in der Liste „Affiliate CRM" ist das
genau `beendet`; `abgesagt`, `ignore` und `keine antwort` sind Typ „done" und
kommen immer mit. Vorher lieferte der Prüfstand immer alles, und ein
vergessenes `include_closed` wäre nie aufgefallen: in ClickUp wird dadurch
jeder beendete Task für das Skript unsichtbar, und der Import legt ihn als
neuen Datensatz an. `ECHTE_STATI` in der Testdatei trägt die Typen der echten
Liste, Stand 13.11.2026.

**Zwei Zahlen, die leicht verwechselt werden.** `threadRows()` liefert die
Zeilen, die Meta gerade im Dokument hält — bei einer virtualisierten Liste immer
nur gut ein Dutzend. Der volle Durchlauf schreibt seine Bilanz dagegen nach
`igfu:durchlauf:v1` (gesehen, mit Task, mit Handle). Am 07.10.2026 hat die
Verwechslung zwei Runden gekostet: „7 Unterhaltungen im Blick" nach einem
Durchlauf über die ganze Liste sah nach einem Fehler aus und war nur der Zustand
danach.

**Die Versionsnummer steht an zwei Stellen** — im `@version`-Kopf und als
`const VERSION`, damit sie im Panel angezeigt werden kann. Eine Prüfung
vergleicht beide; auseinanderlaufen können sie also nicht unbemerkt.

**Gewohnheit: Mutationstest.** Nach jedem neuen Test die Zeile, die er absichern
soll, kurz kaputt machen und prüfen, dass der Test wirklich umfällt. Mehrere
Prüfungen liefen anfangs leer durch und hätten nichts gemerkt.

### Der Commit-Wächter

Die Hooks liegen versioniert in `.githooks/` und werden **einmal pro Klon**
eingeschaltet:

```bash
git config core.hooksPath .githooks
```

Git klont Hooks nicht automatisch mit — ohne diese Zeile läuft keiner davon.
Prüfen: `git config core.hooksPath` muss `.githooks` ausgeben. Die Hooks
brauchen `node` im `PATH`; fehlt es, brechen sie ab, statt ungeprüft
durchzulassen.

| Hook | Was er prüft |
|---|---|
| `pre-commit` | `node --check` auf dem **gestagten** Inhalt jeder `*.user.js`, letzte Zeile `})();`, dann die Datenprüfung des gestagten Inhalts **aller** Dateien (auch `.md`) |
| `commit-msg` | Datenprüfung der Commit-Nachricht |
| `pre-push` | Datenprüfung jeder hinzugefügten Zeile und jeder Nachricht aller Commits, die der Push mitnimmt — fängt auch Commits ab, die mit `--no-verify` entstanden sind |

**Warum der Syntax-Check existiert:** Am 05.10.2026 landete Version 4.3
abgeschnitten auf GitHub — die letzten 40 Zeilen fehlten, mitten in einem
`setTimeout`. Die Datei im Arbeitsverzeichnis war vollständig und alle 211
Tests liefen grün, denn die Tests lesen das Arbeitsverzeichnis, nicht den
Commit. Tampermonkey lud über `@downloadURL` den kaputten Stand, und damit war
das ganze Skript tot: keine Pillen, keine Knöpfe, kein Panel. Ein Skript, das
sich nicht parsen lässt, läuft nicht teilweise, sondern gar nicht.

**Warum die Datenprüfung existiert:** siehe Abschnitt 11. Im November 2026
standen echte Handles, Instagram- und ClickUp-Kennungen in Tests, Kommentaren
und Commit-Nachrichten; die ganze Historie musste umgeschrieben werden.

**Merksatz:** Nach jedem Push die Rohdatei gegenprüfen, nicht nur die lokale:

```bash
curl -sS "https://raw.githubusercontent.com/ethcl-tzampas/meta-marketplace-tampermonkey-insta-urls-skript/main/postfach-markierungen.user.js?frisch=$(date +%s)" \
  | tee /tmp/pruef.js | tail -1 && node --check /tmp/pruef.js && echo "GitHub-Stand ist in Ordnung"
```

---

## 11. Regeln für Zugangsdaten und Daten

- Token liegen **ausschließlich** im GM-Speicher und werden bei jeder Anfrage
  frisch von dort gelesen.
- Niemals am `window`-Objekt, niemals im DOM, niemals in einer Fehlermeldung
  oder einem Log.
- Alle Anfragen über `GM_xmlhttpRequest` mit passendem `@connect`, nie über
  `fetch` — sonst greift Metas CSP, und der Token stünde im Seitenkontext.

### Keine echten Daten im Repo

**Dieses Repo ist öffentlich, und das muss es bleiben** — Tampermonkey holt
die Updates ohne Anmeldung über `raw.githubusercontent.com`. Öffentlich heißt:
alles, was je committet wurde, ist für jeden lesbar, auch in der Historie.
Deshalb steht hier **nie**, weder in Code, Kommentaren, Tests, Doku noch in
Commit-Nachrichten, Branch- oder Tag-Namen:

- **personenbezogene Daten** — Instagram-Handles, Namen und Anzeigenamen,
  E-Mail-Adressen, Instagram-Thread-, Benutzer- und Bild-IDs;
- **interne Kennungen** — ClickUp-Workspace-, Space-, Listen- und Task-IDs,
  Meta-Werbekonto-, Business- und Seiten-IDs;
- **Token, Schlüssel und sonstige Geheimnisse**.

**Echte Vorfälle werden in Worten beschrieben**, nie mit dem echten Wert:
„ein Handle mit Unterstrichen vorne und hinten verlor sie beim Rendern",
nicht der Handle selbst. Wo ein Beispiel nötig ist, steht ein erfundener
Wert nach der Konvention unten.

Festgehalten auch in [`CLAUDE.md`](../CLAUDE.md) im Wurzelverzeichnis.

### Platzhalter-Konvention

| Art | Form | Beispiele |
|---|---|---|
| Lange Zahlen (ab 9 Stellen): Thread-, Benutzer-, Bild-, Seiten-, Listen-IDs | eine `9`, dann mindestens sechs Nullen, dann beliebige Ziffern — **oder** höchstens drei verschiedene Ziffern | `900000000001`, `90000000000007278`, `111000111`, `2222222222222222` |
| Alte 39-stellige Postfach-Kennungen | dieselbe Form, 39 Stellen | `900000000000000000000000840012452280991` |
| ClickUp-Task-IDs | kurze, offensichtlich erfundene Kennungen, nie mit Ziffer vorne und Buchstaben dahinter | `a1`, `t_111`, in Prosa „Task A" |
| E-Mail-Adressen | nur reservierte Domains: `example.com`, `example.org`, `example.net`, `*.example`, `*.test`, `*.invalid` | `a@b.test`, `n1@b.test`, `jemand@example.com` |
| Handles, Namen | frei erfunden, nie von einer echten Person abgeleitet | `marakell.runs` — Mara Kell, `zzz.niemand` |
| Token | erkennbar unecht und kurz | `pk_geheim_123`, `up_geheim` |

Zeitstempel in Millisekunden schreibt man als Ausdruck
(`1700000000000 + 86400000`), Zeitkonstanten ebenso (`7 * 86400000`) — dann
fallen sie nicht unter die Zahlenregel. Erlaubt sind außerdem die
`z-index`-Werte knapp unter 2³¹ (`2147483000`–`2147483647`).

### Die Datenprüfung

`tools/datenpruefung.mjs` hält das durch; die Hooks (Abschnitt 10) und die
GitHub-Action `.github/workflows/datenpruefung.yml` rufen sie auf.

1. **Muster:** E-Mail-Adressen außerhalb der reservierten Domains, lange
   Zahlen außerhalb der Platzhalterform, ClickUp-artige IDs (Ziffern, dann
   Buchstaben jenseits von `f`), Token-Formen (`pk_`/`sk_` mit langem Rest,
   `shpat_`, `ghp_`/`gho_`/`github_pat_`, `EAA…`, `xox…-`, AWS-Schlüssel,
   private Schlüssel, `Bearer …`).
2. **Sperrliste:** bekannte echte Werte, eine Zeile je Wert, Groß- und
   Kleinschreibung egal, auch hinter Markdown-Escapes und Schmuckschrift
   (NFKC). Sie liegt **außerhalb** des Repos und wird **nie** committet:
   `../repo-sperrliste.txt` neben dem Klon, oder ein Pfad in
   `DATEN_SPERRLISTE_DATEI`. Liegt sie im Repo, bricht die Prüfung ab.
3. **Fail closed:** Fehlt die Sperrliste, bricht die Prüfung ab (Exit 2).
   Nur wenn es auf einem Rechner wirklich keine gibt, schaltet
   `DATENPRUEFUNG_OHNE_SPERRLISTE=1` auf reine Musterprüfung. Jeder Git- oder
   Lesefehler ist ebenfalls ein Abbruch, kein Durchwinken.

Aufrufe von Hand:

```bash
node tools/datenpruefung.mjs --baum HEAD        # aktueller Stand
node tools/datenpruefung.mjs --bereich HEAD     # ganze Historie samt Nachrichten
node tools/datenpruefung.mjs --dateien README.md
```

In der GitHub-Action kommt die Sperrliste aus dem Repository-Secret
`DATEN_SPERRLISTE` (eine Zeile je Wert). Sie wird nur in eine temporäre Datei
geschrieben; Funde erscheinen im Log **maskiert**, denn die Logs eines
öffentlichen Repos sind öffentlich. Neue echte Werte kommen in beide Listen —
lokal in die Datei, auf GitHub mit
`gh secret set DATEN_SPERRLISTE < ../repo-sperrliste.txt`.

Zusätzlich sind auf GitHub **Secret Scanning** und **Push Protection**
eingeschaltet.

**Was keine Prüfung abdeckt:** Texte von Issues, Pull Requests und
Kommentaren auf GitHub, Release-Notizen, Wiki. Dort gilt die Regel genauso,
nur prüft sie niemand automatisch. Handles und Namen, die (noch) nicht auf
der Sperrliste stehen, erkennt kein Muster — die Regel bleibt Handarbeit.

### Die Historie wurde umgeschrieben (November 2026)

Echte Werte standen auch in alten Commits. Die gesamte Historie aller
Branches und Tags wurde deshalb mit `git filter-repo --replace-text` und
`--replace-message` umgeschrieben; echte Werte sind durch die Platzhalter
oben ersetzt. Dabei haben sich **alle Commit-SHAs geändert**. Ein älterer
Klon passt nicht mehr: neu klonen, Hooks einschalten, Sperrliste daneben
legen. Begleitendes Issue: #1.

Das Postfach-Skript **9.10** enthält nur diese Bereinigung: Kommentare
nennen erfundene statt echter Werte, der Hilfetext von „Falsch verbundene
Unterhaltungen finden" spricht von Person A und B, der Platzhalter im Feld
für die Listen-ID ist `900000000001`, und die Wochenlänge steht als
`7 * 86400000`. Am Verhalten ändert sich nichts. Die alten Kennungen in den
Kommentaren waren reine Belege, keine Reparaturdaten — keine Stelle im Code
greift auf eine bestimmte Task- oder Thread-ID zu.

### Umzug zum Firmenkonto (10.0, November 2026)

Das Repo gehört seit dem 27.11.2026 dem GitHub-Konto **`ethcl-tzampas`**
(vorher Josias privates Konto). Alle Rohadressen lauten jetzt
`https://raw.githubusercontent.com/ethcl-tzampas/meta-marketplace-tampermonkey-insta-urls-skript/main/…`.

Mit dem Umzug geändert, in einem Commit:

- `@updateURL` und `@downloadURL` in allen drei `*.user.js`,
- `KERN_URL` im Lader (fest verdrahtet, wird leicht vergessen),
- die Prüfadresse in Abschnitt 10, `git remote`.

Versionen: Postfach-Skript **10.0**, Creator-Marketplace-Links **1.8**,
Lader **2.8.1** — bewusst nicht 2.9, denn „2.8.x = Lader" ist das einzige
Unterscheidungsmerkmal zum gleichnamigen Kernskript im Dashboard.

**Gemessen direkt nach dem Transfer:** die alte Rohadresse unter dem
früheren Konto lieferte weiter mit HTTP 200 aus. Die installierten Skripte
fragen also noch die alte Adresse, ziehen von dort 10.0 und zeigen danach
von selbst auf die neue. Eine Neuinstallation war nicht nötig. Sollte die
alte Adresse irgendwann nicht mehr ausliefern, bleibt ein Browser, der noch
vor 10.0 steht, stumm stehen — dann die neue Rohadresse einmal aufrufen und
die Installation bestätigen (Name und Namespace sind gleich, der Speicher
bleibt erhalten; **nicht** löschen und neu installieren).

**Nie ein neues Repo unter dem alten Namen beim früheren Konto anlegen** —
das beendet alle Weiterleitungen von GitHub dauerhaft.
