// ==UserScript==
// @name         Postfach: eigene Markierungen
// @namespace    local.inbox-followups
// @version      11.9
// @description  Eigene Follow-up-Markierungen in den Instagram-Nachrichten, dazu die Anbindung an ClickUp und das Erfassen von Creatorn im Creator Marketing Hub.
// @match        https://business.facebook.com/*
// @match        https://www.instagram.com/*
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/ethcl-tzampas/meta-marketplace-tampermonkey-insta-urls-skript/main/postfach-markierungen.user.js
// @downloadURL  https://raw.githubusercontent.com/ethcl-tzampas/meta-marketplace-tampermonkey-insta-urls-skript/main/postfach-markierungen.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @connect      api.clickup.com
// @connect      aff-api.uppromote.com
// @connect      graph.facebook.com
// @sandbox      JavaScript
// ==/UserScript==

// Hinweis zum @match: Die Business Suite wechselt zwischen Bereichen ohne neu zu
// laden. Das Skript muss deshalb auf der ganzen Domain geladen werden, prüft aber
// ständig den Pfad und tut außerhalb von /latest/inbox nichts.
//
// Hinweis zum Speicher: Die Markierungen liegen in Tampermonkeys eigenem Speicher.
// Der Seitenspeicher (localStorage) wird von Meta beim Laden aufgeräumt und ist
// deshalb ungeeignet. @sandbox JavaScript sorgt dafür, dass das Skript Metas
// Seitendaten (die Thread-IDs) lesen kann.
//
// Hinweis zu ClickUp: Der API-Token liegt ausschliesslich in Tampermonkeys Speicher
// und wird bei jeder Anfrage frisch von dort gelesen. Er landet nie am window-Objekt,
// nie im DOM und nie in einer Fehlermeldung. Alle Anfragen laufen ueber
// GM_xmlhttpRequest, nie ueber fetch, weil das Skript im Seitenkontext von Meta laeuft.
//
// Hinweis zu Updates: Tampermonkey holt neue Versionen automatisch von GitHub
// (@updateURL). Manuell: Tampermonkey-Menü → „Nach Userscript-Updates suchen".
// Der Speicher gehört zum installierten Skript und bleibt bei Updates erhalten.
//
// Seit 9.8 zeigen @updateURL und @downloadURL auf `main`. Vorher stand dort seit
// 8.0 der Arbeitsbranch `vorlagen-im-hauptskript` — die Auslieferung hing damit
// an einem Feature-Branch, und ein Loeschen des Branches nach einem Merge haette
// die Updates stumm abbrechen lassen. Dass die Doku von Anfang an `.../main/...`
// nannte, machte es nicht besser, sondern nur schwerer zu bemerken: am
// 24.11.2026 wurde daraus zweimal die falsche Auskunft „im Browser ist der
// Stand von `main`".
//
// Die Umstellung musste zuerst auf dem **Branch** landen, nicht auf `main`: das
// installierte Skript fragte noch die Branch-Adresse, also ist die letzte von
// dort ausgelieferte Fassung diejenige, die auf `main` umlenkt. Beide Zweige
// stehen danach auf demselben Commit.

(function () {
  'use strict';

  // Meta schreibt die Adresse beim Laden neu und wirft dabei das Fragment
  // #igfu=<threadID> weg. Gemessen war es schon nach zwei Sekunden verschwunden,
  // lange bevor die Unterhaltungsliste ueberhaupt existiert. Deshalb wird es
  // hier als Allererstes festgehalten.
  const HASH_MUSTER = /igfu=([A-Za-z0-9_-]+)/;
  // Laeuft dieser Kern ueber den Lader, hat der das Fragment schon vor uns
  // gelesen und reicht es als IGFU_START_HASH herein. Laeuft er allein
  // installiert, gibt es die Variable nicht.
  const vomLader = typeof IGFU_START_HASH === 'string' ? IGFU_START_HASH : '';
  let gemerkterThread = (String(location.hash || vomLader).match(HASH_MUSTER) || [])[1]
    || (String(vomLader).match(HASH_MUSTER) || [])[1] || '';

  // ---------- Aussehen ----------

  const PINK = '#e1306c';
  const BLACK = '#1c1e21';   // Ungelesen
  const YELLOW = '#f7c600';  // Follow-up

  const CSS = `
    .igfu-tags {
      position: absolute; bottom: 7px; z-index: 2;
      display: flex; flex-direction: row; flex-wrap: nowrap; gap: 6px;
      width: max-content;
      /* Der Streifen darf keine Klicks abfangen, sonst laesst sich das untere
         Drittel der Zeile nicht anklicken und Meta oeffnet die Unterhaltung
         nicht. Nur sichtbare Knoepfe nehmen Klicks an, siehe unten. */
      pointer-events: none;
    }
    .igfu-tags > .igfu-tag {
      position: static; flex: none;
      display: inline-flex; align-items: center; gap: 4px;
      height: 20px; padding: 0 8px; border-radius: 10px;
      border: 1px solid #ccd0d5; background: #fff; color: #65676b;
      font-family: inherit; font-size: 11px; font-weight: 600; line-height: 1;
      cursor: pointer; opacity: 0; transition: opacity .12s;
      pointer-events: none;
    }
    .igfu-tag[data-kind="followup"]::before { content: "⚑"; font-size: 11px; }
    [data-igfu-row]:hover .igfu-tag, .igfu-tag:focus-visible { opacity: 1; pointer-events: auto; }
    .igfu-tag:focus-visible { outline: 2px solid ${PINK}; outline-offset: 1px; }
    .igfu-tag.on { opacity: 1; pointer-events: auto; }
    .igfu-tag.on[data-kind="followup"] { background: ${YELLOW}; border-color: #e0b400; color: ${BLACK}; }
    .igfu-tag[data-kind="crm"]::before {
      content: ""; width: 7px; height: 7px; border-radius: 2px;
      background: currentColor; box-sizing: border-box;
    }
    .igfu-tag[data-kind="crm"].on { color: #fff; }
    .igfu-tag[data-kind="crm"].on::before { background: #fff; }
    .igfu-tag[data-kind="crm"][hidden] { display: none; }

    /* Follow-up: gelber Balken links */
    [data-igfu-follow] { box-shadow: inset 3px 0 0 ${YELLOW}; }


    [data-igfu-flash] { animation: igfu-flash 1.8s ease-out; }
    @keyframes igfu-flash { 0%, 30% { background-color: #fde7ef; } 100% { background-color: transparent; } }

    #igfu-launch {
      position: fixed; left: 88px; bottom: 14px; z-index: 2147483000;
      display: inline-flex; align-items: center; gap: 10px;
      height: 32px; padding: 0 14px; border-radius: 16px;
      border: 1px solid #ccd0d5; background: #fff; color: #1c2b33;
      font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.12);
    }
    #igfu-launch.has { background: ${PINK}; border-color: ${PINK}; color: #fff; }
    #igfu-launch:focus-visible { outline: 2px solid #1c2b33; outline-offset: 2px; }
    .igfu-due-badge { background: #fff; color: #b4103a; border-radius: 9px; padding: 2px 7px; font-size: 11px; }

    #igfu-refresh {
      position: fixed; left: 88px; bottom: 14px; z-index: 2147483000;
      display: inline-flex; align-items: center; gap: 8px;
      height: 32px; padding: 0 14px; border-radius: 16px;
      border: 1px solid ${PINK}; background: #fff; color: ${PINK};
      font-family: inherit; font-size: 13px; font-weight: 700; cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.12);
    }
    #igfu-refresh:hover { background: #fff0f5; }
    #igfu-filter {
      position: fixed; z-index: 2147483000; cursor: pointer;
      border: 1px solid #dadde1; border-radius: 999px; background: #fff;
      color: #1c1e21; font: 500 12px/1 system-ui, sans-serif; padding: 7px 12px;
    }
    #igfu-filter:hover { background: #f2f3f5; }
    #igfu-filter.on { background: ${BLACK}; border-color: ${BLACK}; color: #fff; }
    #igfu-filter[hidden] { display: none; }
    #igfu-refresh[disabled] { cursor: default; opacity: .75; }
    #igfu-refresh:focus-visible { outline: 2px solid ${PINK}; outline-offset: 2px; }
    #igfu-refresh::before { content: "⟳"; font-size: 15px; line-height: 1; }
    #igfu-refresh[hidden] { display: none; }

    #igfu-tipp {
      position: fixed; z-index: 2147483002;
      width: 320px; padding: 12px 14px; border-radius: 10px;
      background: #1c2b33; color: #fff;
      font-family: inherit; font-size: 12px; line-height: 1.5;
      box-shadow: 0 8px 24px rgba(0,0,0,.24);
      opacity: 0; pointer-events: none; transition: opacity .12s;
    }
    #igfu-tipp.show { opacity: 1; }
    #igfu-tipp b { display: block; margin-bottom: 6px; font-size: 13px; }
    #igfu-tipp ul { margin: 0; padding-left: 16px; }
    #igfu-tipp li { margin: 2px 0; }
    #igfu-tipp .igfu-tipp-fuss { margin-top: 8px; color: #b9c3c9; }

    /* overflow: hidden ist hier der eigentliche Schutz. Bis 9.8 stand das
       Panel auf overflow: visible: das Einstellungs-Formular ist mit allen
       16 Knoepfen 706 px hoch, das Panel darf nur 596 px (72vh bei einem
       828 px hohen Fenster) — die Differenz hing unten aus dem Kasten heraus
       und lag 104 px unter dem Fensterrand. Dort kam niemand hin, weil
       gescrollt nur .igfu-body wird, und das Formular haengt daneben. Josia
       hat am 25.11.2026 genau das gemeldet: „Token loeschen" und die drei
       Knoepfe darueber waren nicht erreichbar. Am 25.11.2026 an der lebenden
       Seite nachgemessen. */
    #igfu-panel {
      position: fixed; left: 88px; bottom: 54px; z-index: 2147483000;
      width: 360px; max-height: min(72vh, 640px);
      display: flex; flex-direction: column; overflow: hidden;
      background: #fff; color: #1c2b33; font-family: inherit; font-size: 13px;
      border: 1px solid #dadde1; border-radius: 12px;
      box-shadow: 0 10px 30px rgba(0,0,0,.18);
    }
    #igfu-panel[hidden] { display: none; }

    /* Nachfrage nach einem fehlenden Handle. Bewusst kein echter Modal-Dialog:
       das Anlegen laeuft weiter, der Kasten haelt niemanden auf. */
    #igfu-frage {
      position: fixed; inset: 0; z-index: 2147483100;
      display: flex; align-items: center; justify-content: center;
      background: rgba(0,0,0,.35);
    }
    .igfu-frage-kasten {
      width: 420px; max-width: calc(100vw - 32px);
      display: flex; flex-direction: column; gap: 8px;
      background: #fff; color: #1c2b33; font-family: inherit; font-size: 13px;
      border-radius: 12px; padding: 18px 20px;
      box-shadow: 0 16px 48px rgba(0,0,0,.28);
    }
    .igfu-frage-kasten b { font-size: 15px; }
    .igfu-frage-wer { font-weight: 600; color: ${PINK}; }
    .igfu-frage-text { color: #65676b; line-height: 1.45; }
    .igfu-frage-kasten input {
      width: 100%; box-sizing: border-box; padding: 7px 9px; font: inherit;
      border: 1px solid #dadde1; border-radius: 8px;
    }
    .igfu-frage-kasten input:focus { outline: 2px solid ${PINK}; outline-offset: -1px; }
    .igfu-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 10px 16px; border-bottom: 1px solid #e4e6eb; }
    .igfu-head h2 { margin: 0; font-size: 15px; font-weight: 700; }
    .igfu-head-actions { display: flex; align-items: center; gap: 4px; }
    /* min-height: 0 ist nicht schmueckend. Ein Flex-Element bekommt von sich
       aus min-height: auto, und das heisst „nie kleiner als mein Inhalt".
       Beide Kinder konnten deshalb nicht schrumpfen, obwohl sie scrollen
       duerfen — das Formular ragte unten heraus. Mit min-height: 0 geben sie
       nach und scrollen in sich selbst.

       flex-shrink: 100 entscheidet, *wer* nachgibt. Flexbox verteilt das
       Schrumpfen im Verhaeltnis der Ausgangsgroessen: die Liste ist mit ihren
       ~21000 px um ein Vielfaches hoeher als das Formular mit ~700 px, also
       schrumpfen beide auf denselben Bruchteil — das Formular landete bei
       48 px, einem unbrauchbaren Schlitz. Am 25.11.2026 so nachgemessen. Mit
       dem hohen Faktor weicht erst die Liste ganz, und das Formular bekommt
       den Platz, den es braucht. Ist das Formular zu, hat die Liste den Panel
       wieder fuer sich — der Faktor spielt dann keine Rolle mehr. */
    .igfu-body { overflow-y: auto; min-height: 0; flex-shrink: 100; }
    .igfu-section-title { margin: 0; padding: 12px 16px 4px; font-size: 12px; font-weight: 700; color: #65676b; }
/* Instagram liefert seine Farben als CSS-Variablen, und zwar als RGB-Tripel
   („12, 16, 20"), nicht als fertige Farben — deshalb rgb(var(--…)). Im
   dunklen Modus tragen dieselben Variablen dunkle Werte, das Panel folgt
   also von allein, auch wenn Instagram in der Oberflaeche umgeschaltet wird.
   Die Angaben hinter dem Komma sind der Rueckfall, falls Meta die Variablen
   eines Tages umbenennt.

   Feste Farben standen hier bis 8.1 und waren der Grund, warum der Knopf im
   dunklen Modus kaum zu sehen war und die Schrift im Formular hell auf hell
   stand. Das „Reparieren" mit anderen festen Farben hatte den Fehler nur auf
   die andere Seite verschoben. */
.igfu-vl-knopf { display: flex; align-items: center; gap: 6px; border: 0; background: transparent;
  cursor: pointer; padding: 6px 10px; border-radius: 8px; font: inherit; font-size: 14px;
  color: rgb(var(--ig-primary-text, 12, 16, 20)); }
.igfu-vl-knopf:hover { background: rgb(var(--ig-highlight-background, 243, 245, 247)); }
.igfu-vl-panel { position: fixed; z-index: 2147483000; width: 380px; max-height: 60vh; display: flex;
  flex-direction: column; border-radius: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.28);
  font: 14px/1.45 system-ui, -apple-system, sans-serif;
  background: rgb(var(--ig-elevated-background, 255, 255, 255));
  color: rgb(var(--ig-primary-text, 12, 16, 20));
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-vl-kopf { display: flex; gap: 8px; align-items: center; padding: 10px;
  border-bottom: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-vl-liste { overflow: auto; padding: 6px; }
.igfu-vl-eintrag { display: flex; gap: 8px; align-items: flex-start; padding: 9px 10px; border-radius: 8px; cursor: pointer; }
.igfu-vl-eintrag:hover { background: rgb(var(--ig-highlight-background, 243, 245, 247)); }
.igfu-vl-text { flex: 1; min-width: 0; }
.igfu-vl-titel { font-weight: 600; margin-bottom: 2px; }
/* KI-Antwort (10.4): fett, gruen, mit Badge, abgesetzt von den Vorlagen.
   Keine festen Hex-Farben: durchscheinendes Gruen und Instagrams Variablen,
   damit es im hellen wie im dunklen Modus lesbar bleibt. */
.igfu-ki { background: rgba(34, 150, 70, .14); border-left: 4px solid rgb(34, 150, 70); }
.igfu-ki:hover { background: rgba(34, 150, 70, .22); }
.igfu-ki-titel { font-weight: 700; color: rgb(34, 150, 70); }
.igfu-ki-badge { margin-left: 6px; padding: 1px 6px; border-radius: 9px; background: rgb(34, 150, 70);
  color: rgb(var(--ig-text-on-color, 255, 255, 255)); font-size: 10px; font-weight: 700; letter-spacing: .02em; vertical-align: 1px; }
.igfu-ki-info { font-size: 11px; color: rgb(var(--ig-secondary-text, 106, 113, 122)); margin-bottom: 2px; }
.igfu-ki-warnung { color: rgb(214, 130, 0); }
.igfu-ki .igfu-vl-vorschau { font-weight: 600; }
.igfu-ki-trenner { height: 1px; margin: 6px 4px; background: rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-vl-kuerzel { margin-left: 6px; font-weight: 400; font-size: 11px;
  color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-vl-leiste { display: flex; gap: 6px; flex-wrap: wrap; padding: 8px 10px;
  border-bottom: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-vl-wer { border-radius: 999px; padding: 3px 10px; font: inherit; font-size: 12px;
  cursor: pointer; background: transparent;
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228));
  color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-vl-wer:hover { background: rgb(var(--ig-highlight-background, 243, 245, 247)); }
.igfu-vl-wer-an { background: rgb(var(--ig-primary-text, 12, 16, 20));
  border-color: rgb(var(--ig-primary-text, 12, 16, 20));
  color: rgb(var(--ig-elevated-background, 255, 255, 255)); }
.igfu-vl-vorschau { color: rgb(var(--ig-secondary-text, 106, 113, 122)); font-size: 13px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.igfu-vl-fuss { display: flex; gap: 8px; padding: 8px 10px; align-items: center;
  border-top: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-vl-form { padding: 10px; overflow: auto; }
.igfu-vl-feld, .igfu-vl-suche { width: 100%; box-sizing: border-box; border-radius: 8px;
  padding: 8px; font: inherit; margin-bottom: 8px;
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228));
  background: rgb(var(--ig-primary-background, 255, 255, 255));
  color: rgb(var(--ig-primary-text, 12, 16, 20)); }
.igfu-vl-suche { flex: 1; width: auto; margin-bottom: 0; }
.igfu-vl-feld::placeholder, .igfu-vl-suche::placeholder { color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-vl-gross { min-height: 160px; resize: vertical; }

/* --- Knoepfe in den beiden hellen/dunklen Panels (Anfang) ---
   .igfu-link und .igfu-close tragen global color: #1c2b33 auf durchsichtigem
   Grund. Im Dark Mode ist das fast schwarz auf dunkel, also unsichtbar — und
   erst beim Ueberfahren kommt ein heller Hintergrund dazu und macht die
   Schrift lesbar. Am 26.10.2026 im Vorlagen-Widget aufgefallen.

   Die Farben kommen aus Instagrams eigenen Token, am 27.10.2026 an der
   laufenden Seite abgefragt:

       --ig-primary-button    74, 93, 249   das Blau/Lila der Oberflaeche
       --ig-text-on-color    255, 255, 255  Schrift auf farbigem Grund

   Warum nicht den Modus erkennen und zwei Farbsaetze pflegen: eine eigene
   Erkennung kann dem widersprechen, was Instagram tatsaechlich rendert. Am
   27.10.2026 gemessen — die Klasse __fb-light-mode auf <html> gegen
   __fb-dark-mode zu tauschen aendert die Variablen *nicht*. Wer sich auf die
   Klasse verliesse, laege falsch. Instagrams Klassennamen selbst zu benutzen
   scheidet auch aus, die sind verschleiert und wechseln mit jedem Deploy.
   Die Variablen sind die stabile Schnittstelle.

   Was keine Farbe braucht, erbt: color: inherit nimmt die Schriftfarbe des
   Panels, und die setzen beide Panels bereits aus --ig-primary-text. Schrift
   und Grund koennen so gar nicht auseinanderlaufen. Die Hintergruende beim
   Ueberfahren sind durchscheinendes Grau — das hellt auf hellem Grund auf
   und dunkelt auf dunklem ab, ohne eine Farbe zu kennen.

   Global geht das alles nicht: #igfu-panel hat noch einen fest eingebauten
   weissen Grund. */
.igfu-vl-panel .igfu-link, .igfu-ko .igfu-link {
  color: rgb(var(--ig-primary-button, 74, 93, 249)); }
.igfu-vl-panel .igfu-done, .igfu-ko .igfu-done {
  background: rgb(var(--ig-primary-button, 74, 93, 249));
  color: rgb(var(--ig-text-on-color, 255, 255, 255)); }
.igfu-vl-panel .igfu-done:hover, .igfu-ko .igfu-done:hover { filter: brightness(1.1); }
.igfu-vl-panel .igfu-done:disabled, .igfu-ko .igfu-done:disabled { opacity: .55; }
.igfu-vl-panel .igfu-link:hover, .igfu-vl-panel .igfu-close:hover,
.igfu-ko .igfu-link:hover, .igfu-ko .igfu-close:hover {
  background: rgba(128, 128, 128, .20); }
.igfu-vl-panel .igfu-close, .igfu-ko .igfu-close { color: inherit; opacity: .7; }
.igfu-vl-panel .igfu-empty, .igfu-ko .igfu-empty { color: inherit; opacity: .7; }
/* --- Knoepfe in den beiden Panels (Ende) --- */

/* Die Leiste neben dem Namen in der geoeffneten Unterhaltung. Dieselben
   Knoepfe wie an den Zeilen, nur sitzen sie fest statt absolut und sind
   immer sichtbar — hier gibt es kein Ueberfahren der Zeile. */
.igfu-kopf { position: static; bottom: auto; z-index: auto;
  margin-left: 10px; align-self: center; pointer-events: auto;
  /* In die Breite, nicht in die Hoehe: die Leiste sitzt in derselben Zeile
     wie der Name und bricht nie um. Wird es eng, laesst sie sich seitlich
     schieben, statt den Kopf hoeher zu machen. */
  flex-wrap: nowrap; width: auto; max-width: min(62vw, 760px);
  overflow-x: auto; scrollbar-width: none; }
.igfu-kopf::-webkit-scrollbar { display: none; }
.igfu-kopf > .igfu-tag { max-width: 180px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.igfu-tag[data-kind="tag"].on { color: #fff; }
.igfu-tag[data-kind="tagmenue"] { font-weight: 700; }
.igfu-kopf > .igfu-tag { opacity: 1; pointer-events: auto; }
.igfu-tag[data-kind="postfach"]::before {
  content: ""; width: 8px; height: 8px; border-radius: 50%;
  background: #d93025; box-sizing: border-box; }
.igfu-tag[data-kind="postfach"].on::before { background: #0b8043; }
.igfu-tag[data-kind="postfach"][disabled] { cursor: default; opacity: .7; }

/* Das Auswahlmenue an der Status- und an der Tag-Pille */
.igfu-menue { position: fixed; z-index: 2147483100; min-width: 220px; max-width: 280px;
  max-height: 60vh; overflow: auto; padding: 6px; border-radius: 10px;
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228)); box-shadow: 0 8px 28px rgba(0,0,0,.28);
  background: rgb(var(--ig-elevated-background, 255, 255, 255));
  color: rgb(var(--ig-primary-text, 12, 16, 20));
  font: 13px/1.4 system-ui, -apple-system, sans-serif; }
.igfu-menue-zeile { display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 7px 8px; border: 0; border-radius: 8px; background: transparent;
  color: inherit; font: inherit; text-align: left; cursor: pointer; }
.igfu-menue-zeile:hover:not(:disabled) { background: rgba(128, 128, 128, .20); }
.igfu-menue-zeile:disabled { opacity: .45; cursor: default; }
.igfu-menue-text { flex: 1; min-width: 0; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.igfu-menue-punkt { width: 9px; height: 9px; border-radius: 50%; flex: none;
  background: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-menue-haken { flex: none; opacity: .8; }
.igfu-menue-trenner { height: 1px; margin: 5px 4px; background: rgb(var(--ig-separator, 219, 223, 228)); }

/* Notizen am rechten Rand */
.igfu-ko { position: fixed; right: 0; top: 84px; z-index: 2147483000;
  display: flex; align-items: stretch; max-height: calc(100vh - 168px);
  font: 13px/1.45 system-ui, -apple-system, sans-serif; }
.igfu-ko-griff { display: flex; flex-direction: column; align-items: center; gap: 8px;
  width: 30px; padding: 10px 0; cursor: pointer; font: inherit;
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228)); border-right: none; border-radius: 10px 0 0 10px;
  background: rgb(var(--ig-elevated-background, 255, 255, 255));
  color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-ko-griff:hover { background: rgb(var(--ig-highlight-background, 243, 245, 247)); }
.igfu-ko-schrift { writing-mode: vertical-rl; text-orientation: mixed;
  font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.igfu-ko-koerper { width: 300px; display: flex; flex-direction: column; min-height: 0;
  border: 1px solid rgb(var(--ig-separator, 219, 223, 228)); border-right: none;
  background: rgb(var(--ig-elevated-background, 255, 255, 255));
  color: rgb(var(--ig-primary-text, 12, 16, 20));
  box-shadow: -8px 0 28px rgba(0,0,0,.18); }
.igfu-ko-kopf { display: flex; justify-content: space-between; align-items: center;
  padding: 10px; border-bottom: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-ko-handle { display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; border-bottom: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-ko-at { font-weight: 600; text-decoration: none;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: rgb(var(--ig-primary-text, 12, 16, 20)); }
.igfu-ko-at:hover { text-decoration: underline; }
.igfu-ko-mail { font-weight: 400; font-size: 12px; }
.igfu-ko-mailzeile { padding-top: 6px; padding-bottom: 6px; }
.igfu-ko-kopie { margin-left: auto; flex: none; }
.igfu-ko-leer { color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-ko-verlauf { flex: 1; min-height: 0; overflow: auto; padding: 4px 10px; }
.igfu-ko-eintrag { padding: 8px 0; border-bottom: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-ko-eintrag:last-child { border-bottom: none; }
.igfu-ko-zeile { display: flex; gap: 8px; justify-content: space-between;
  font-size: 11px; margin-bottom: 3px;
  color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
.igfu-ko-wer { font-weight: 600; }
.igfu-ko-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.igfu-ko-fuss { display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px; border-top: 1px solid rgb(var(--ig-separator, 219, 223, 228)); }
.igfu-ko-feld { width: 100%; box-sizing: border-box; min-height: 64px; resize: vertical;
  border-radius: 8px; padding: 8px; font: inherit; border: 1px solid rgb(var(--ig-separator, 219, 223, 228));
  background: rgb(var(--ig-primary-background, 255, 255, 255));
  color: rgb(var(--ig-primary-text, 12, 16, 20)); }
.igfu-ko-feld::placeholder { color: rgb(var(--ig-secondary-text, 106, 113, 122)); }
    .igfu-list { list-style: none; margin: 0; padding: 0 0 4px; }
    .igfu-empty { padding: 20px 16px; color: #65676b; line-height: 1.45; }
    .igfu-item { padding: 10px 16px 12px; border-bottom: 1px solid #f0f2f5; }
    .igfu-list:last-child .igfu-item:last-child { border-bottom: 0; }
    .igfu-item-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
    .igfu-name { all: unset; font-weight: 700; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .igfu-name:hover { text-decoration: underline; }
    .igfu-name:focus-visible { outline: 2px solid ${PINK}; outline-offset: 2px; border-radius: 3px; }
    .igfu-due { flex: none; font-size: 12px; color: #65676b; }
    .igfu-due.today { color: #1c2b33; font-weight: 700; }
    .igfu-due.late { color: #b4103a; font-weight: 700; }
    .igfu-item-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .igfu-date { display: flex; align-items: center; gap: 6px; margin-right: auto; font-size: 12px; color: #65676b; }
    .igfu-date input { font: inherit; font-size: 12px; color: #1c2b33; border: 1px solid #ccd0d5; border-radius: 6px; padding: 2px 4px; }
    .igfu-note {
      display: block; box-sizing: border-box; width: 100%; margin-top: 8px; resize: vertical;
      font: inherit; font-size: 12px; line-height: 1.4; color: #1c2b33;
      border: 1px solid #ccd0d5; border-radius: 6px; padding: 6px 8px;
    }
    .igfu-note:focus, .igfu-date input:focus { outline: 2px solid ${PINK}; outline-offset: 0; border-color: transparent; }
    .igfu-meta { margin-top: 6px; font-size: 11px; color: #8a8d91; }
    .igfu-auswahl { margin-top: 6px; max-width: 100%; font-size: 12px; padding: 4px 6px;
      border: 1px solid #dadde1; border-radius: 6px; background: #fff; color: #1c1e21; }
    .igfu-link, .igfu-done, .igfu-close {
      font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      border-radius: 6px; padding: 4px 8px; border: 0; background: transparent; color: #1c2b33;
    }
    .igfu-link:hover, .igfu-close:hover { background: #f0f2f5; }
    .igfu-done { background: #f0f2f5; }
    .igfu-done:hover { background: #e4e6eb; }
    .igfu-close { font-size: 18px; line-height: 1; padding: 2px 8px; color: #65676b; }
    .igfu-link:focus-visible, .igfu-done:focus-visible, .igfu-close:focus-visible { outline: 2px solid ${PINK}; outline-offset: 1px; }

    .igfu-crm-pille {
      display: block; width: fit-content; margin-top: 3px; padding: 1px 9px 2px;
      border-radius: 999px; border: 1px solid #ccd0d5; background: #fff; color: #65676b;
      font: inherit; font-size: 11px; font-weight: 600; line-height: 16px;
      white-space: nowrap; cursor: pointer; user-select: none;
    }
    .igfu-crm-pille[data-an="1"] { color: #fff; border-color: transparent; }

    .igfu-form { padding: 14px 16px 16px; border-bottom: 1px solid #e4e6eb; background: #f7f8fa;
      overflow-y: auto; min-height: 0; }
    .igfu-form[hidden] { display: none; }
    .igfu-form label { display: block; margin-bottom: 10px; font-size: 12px; font-weight: 600; color: #65676b; }

    /* Die Abschnitte. Die wichtigste Trennung ist die zwischen „liest nur" und
       „schreibt in ClickUp" — an den schreibenden hat Josia sich zweimal
       Schaden geholt (Namen aus dem Seitentext, Fristen vor dem Startdatum).
       Deshalb traegt die schreibende Gruppe einen farbigen Rand und sagt im
       Titel dazu, was sie tut. */
    .igfu-form-gruppe { margin-top: 14px; padding-top: 10px; border-top: 1px solid #e4e6eb; }
    .igfu-form-gruppe:first-of-type { margin-top: 8px; }
    .igfu-form-gruppe-titel { margin: 0 0 2px; font-size: 11px; font-weight: 700;
      letter-spacing: .03em; text-transform: uppercase; color: #65676b; }
    .igfu-form-gruppe-text { margin: 0 0 8px; font-size: 11px; line-height: 1.4; color: #8a8d91; }
    .igfu-form-gruppe[data-art="schreibt"] { border-top-color: ${PINK}; }
    .igfu-form-gruppe[data-art="schreibt"] .igfu-form-gruppe-titel { color: ${PINK}; }
    /* Die einmaligen Reparaturen stehen zugeklappt da. Sie werden gebraucht,
       aber selten — die Zahlen stehen in docs/bedienung.md. */
    .igfu-form-klappe > summary { cursor: pointer; font-size: 11px; font-weight: 700;
      letter-spacing: .03em; text-transform: uppercase; color: #65676b; list-style: none; }
    .igfu-form-klappe > summary::-webkit-details-marker { display: none; }
    .igfu-form-klappe > summary::before { content: '▸ '; }
    .igfu-form-klappe[open] > summary::before { content: '▾ '; }
    .igfu-form input {
      display: block; box-sizing: border-box; width: 100%; margin-top: 4px;
      font: inherit; font-size: 12px; color: #1c2b33;
      border: 1px solid #ccd0d5; border-radius: 6px; padding: 6px 8px;
    }
    .igfu-form input:focus { outline: 2px solid ${PINK}; outline-offset: 0; border-color: transparent; }
    .igfu-form-hinweis { margin: 0 0 10px; font-size: 11px; line-height: 1.45; color: #8a8d91; }
    .igfu-form-knoepfe { display: flex; flex-wrap: wrap; gap: 6px; }

    #igfu-toast {
      position: fixed; left: 88px; bottom: 54px; z-index: 2147483001;
      max-width: 340px; padding: 10px 14px; border-radius: 8px;
      background: #1c2b33; color: #fff; font-family: inherit; font-size: 13px; line-height: 1.4;
      opacity: 0; transform: translateY(6px); pointer-events: none; transition: opacity .15s, transform .15s;
    }
    #igfu-toast.show { opacity: 1; transform: none; }
    /* Der Nachfass-Lauf (10.3): sichtbar, solange er laeuft, mit Stopp. */
    .igfu-lauf {
      position: fixed; left: 88px; bottom: 96px; z-index: 2147483001;
      display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 8px;
      background: #1c2b33; color: #fff; font-size: 13px;
    }
    .igfu-lauf[hidden] { display: none; }
    .igfu-lauf .igfu-link { color: #fff; text-decoration: underline; }

    @media (prefers-reduced-motion: reduce) {
      .igfu-tag, #igfu-toast { transition: none; }
      [data-igfu-flash] { animation: none; outline: 2px solid ${PINK}; outline-offset: -2px; }
    }
  `;

  // Muss mit @version im Kopf uebereinstimmen; ein Test prueft das. Sie steht
  // im Panel, weil „habe ich eigentlich die neue Fassung?" sonst jedes Mal
  // Ratearbeit ist — und zweimal schon in die falsche Richtung gefuehrt hat.
  const VERSION = '11.9';
  const INBOX_PATH = /^\/latest\/inbox(\/|$)/;
  // Seit Oktober 2026 wird auf instagram.com gearbeitet. Meta hat die
  // Partner-Nachrichten in den Creator Marketing Hub ausgelagert, und der kennt
  // keinen Deep-Link — weder auf eine Unterhaltung noch auf eine Suche. Ohne
  // Verlinkung aus ClickUp heraus ist das Arbeiten zu aufwendig.
  //
  // instagram.com hat einen, und zwar seit Jahren unveraendert:
  //     https://www.instagram.com/direct/t/<thread_key>/
  // Dort wird gelesen, geschrieben und erstangeschrieben. Der Hub bleibt fuer
  // die Recherche, das alte Postfach laeuft weiter, bis die Altlinks umgestellt
  // sind.
  const IG_HOST = 'www.instagram.com';
  const IG_PATH = /^\/direct(\/|$)/;
  // Die geoeffnete Unterhaltung, in zwei Adressformen — beide sind in Gebrauch:
  //
  //     /direct/t/<kennung>                 aus der normalen Liste
  //     /direct/partnerships/t/<kennung>    aus dem Partner-Ordner
  //
  // Bis 9.5 stand das Muster ohne die zweite Form an *zwei* Stellen im Skript,
  // in igOffenerThread() und noch einmal in igOffeneUnterhaltung(). Eine aus
  // dem Partner-Ordner geoeffnete Unterhaltung galt damit als „keine offen":
  // keine Kopfleiste, keine ClickUp-Karte, kein Handle aus der Kontaktkarte —
  // Partner-Unterhaltungen lernten also nie ihren echten Handle, sondern nur
  // das, was Titel und Vorschau hergaben. Am 11.11.2026 an „pfosti_w"
  // (9000000000000747) aufgefallen. Deshalb steht das Muster jetzt genau
  // einmal da.
  const IG_OFFEN = /^\/direct\/(?:(partnerships)\/)?t\/([A-Za-z0-9_-]+)\/?$/;
  const isIG = () => location.hostname === IG_HOST && IG_PATH.test(location.pathname);
  // „Postfach" meint ab hier beide Listen. Alles darauf — Chips, Pillen, Panel,
  // Uebertragung — ist in beiden gleich.
  const isInbox = () => (location.hostname !== IG_HOST && INBOX_PATH.test(location.pathname)) || isIG();
  // Der Marketplace ist die Stelle, an der das Handle sicher bekannt ist. Wer hier
  // erfasst wird, hat es von Anfang an im Task stehen.
  const MARKT_PATH = /^\/(latest\/creator_marketplace|creator_marketing_hub)(\/|$)/;
  const isMarkt = () => MARKT_PATH.test(location.pathname);
  // Die Inhalte-Seite des Creator-Marketing-Hubs. Dort liegt pro Content-Kachel,
  // ob wir darauf eine Anzeige schalten duerfen.
  const INHALTE_PATH = /^\/creator_marketing_hub\/ad_content(\/|$)/;
  const isInhalte = () => INHALTE_PATH.test(location.pathname);
  // Nach Datum sortiert, sonst zeigt Meta nach Relevanz vor allem fremde Creator.
  //
  // Business und Asset muessen mit, sonst landet Meta auf dem zuletzt benutzten
  // Konto. Genau das ist am 01.10. passiert: der Knopf oeffnete Bergland Klingen
  // statt Tzampas. Beide Werte stehen in der Adresse des Postfachs, von dort
  // werden sie uebernommen statt fest verdrahtet — damit stimmt es auch, wenn
  // jemand mit einem anderen Konto arbeitet.
  function inhalteZiel() {
    const jetzt = new URLSearchParams(location.search);
    const business = jetzt.get('business_id');
    const asset = jetzt.get('asset_id');
    const p = new URLSearchParams({ sort_index: 'upac_publish_time' });
    if (business) p.set('business_id', business);
    if (asset) { p.set('asset_id', asset); p.set('selected_business_page_id', asset); }
    return {
      url: 'https://business.facebook.com/creator_marketing_hub/ad_content/?' + p.toString(),
      vollstaendig: !!(business && asset),
    };
  }

  // ---------- Speicher ----------
  // Follow-ups: { [threadID]: { title, flaggedAt, due: 'YYYY-MM-DD' | '', note } }
  // Der Schlüssel ist derselbe wie in Version 1.0, damit bestehende
  // Markierungen erhalten bleiben.
  //
  // Die eigene „Ungelesen"-Markierung ist in 6.1 entfallen: Instagram kann das
  // selbst, und zwei Ungelesen-Zustaende nebeneinander stiften nur Verwirrung.
  // Der alte Schluessel `igfu:unread:v1` wird nicht mehr gelesen und auch nicht
  // geloescht — wer ihn braucht, findet ihn in Tampermonkeys Speicher.

  const KEY_FOLLOW = 'igfu:v1';
  const hasGM = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';

  function load(key) {
    try {
      if (hasGM) return GM_getValue(key, {}) || {};
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch (e) { return {}; }
  }
  function store(key, value) {
    if (hasGM) GM_setValue(key, value);
    else localStorage.setItem(key, JSON.stringify(value));
  }

  let follow = load(KEY_FOLLOW);
  const saveFollow = () => store(KEY_FOLLOW, follow);

  // Änderungen aus anderen Tabs übernehmen
  function onExternalChange() {
    follow = load(KEY_FOLLOW);
    scanRows();
    if (panelOpen) renderPanel();
    updateLauncher();
  }
  if (hasGM && typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(KEY_FOLLOW, (name, oldVal, newVal, remote) => { if (remote) onExternalChange(); });
  } else {
    window.addEventListener('storage', (e) => { if (e.key === KEY_FOLLOW) onExternalChange(); });
  }

  // ---------- ClickUp ----------
  // Die Liste ist die gemeinsame Wahrheit, der lokale Speicher bleibt als Spiegel
  // bestehen. Faellt ClickUp aus, arbeitet das Postfach unveraendert weiter und die
  // offenen Schreibvorgaenge stehen in der Warteschlange.

  const CU_TOKEN = 'clickup:token:v1';
  const CU_LIST = 'clickup:list:v1';
  const CU_SPACE = 'clickup:space:v1';
  const CU_TASKS = 'clickup:tasks:v1';
  // Zeitpunkt des letzten erfolgreichen Durchlaufs. Daran erkennt der schnelle
  // Lauf, wie weit er nach unten muss.
  const LETZTER_LAUF = 'igfu:letzterlauf:v1';
  const CU_QUEUE = 'clickup:queue:v1';

  // Custom Fields sind bewusst nicht im Spiel: ClickUp Free erlaubt nur 60
  // Befuellungen im gesamten Workspace, allein die Erstuebernahme braucht mehr.
  // Die Thread-ID steht deshalb in der Beschreibung, das Follow-up ist ein Tag.
  // Beschreibungen und Tags haben kein Kontingent.
  const CU_TAG = 'follow-up';
  // Haengt an jedem Task, bei dem jemals nutzbarer Content gesehen wurde.
  // Anders als der Status bleibt er stehen, auch wenn der Task weiterwandert.
  const CU_TAG_ADCODE = 'ad-code';
  // Macht sichtbar, was sonst stillschweigend durchfaellt: ohne Handle ist ein
  // Task fuer saemtliche Automatiken unsichtbar.
  const CU_TAG_OHNE_HANDLE = 'handle-fehlt';
  // Ein als Karteileiche markierter Task ist absichtlich stillgelegt: ein altes
  // Konto, ein Testkonto, eine Dopplung, die nicht geloescht werden darf, weil
  // der naechste Import sie sonst wieder anlegt. Das Skript laesst ihn
  // vollstaendig in Ruhe — kein Status, keine Frist, keine Prioritaet, keine
  // Tags, keine Luecken-Meldung.
  //
  // Eine Ausnahme, und die ist der Zweck der Sache: beim Import zaehlt er
  // weiter mit. Sein Handle und seine Mailadresse gelten als vergeben, damit
  // derselbe Datensatz nicht beim naechsten Lauf erneut entsteht.
  const CU_TAG_LEICHE = 'karteileiche';
  // Wer bei UpPromote im Ambassador-Programm liegt, bekommt diesen Tag: beim
  // Import und bei jedem Abgleich. Entfernt wird er nie, denn er haelt eine
  // Zugehoerigkeit fest. Von Hand gesetzt gilt er genauso — fuer Ambassadore,
  // die gar nicht bei UpPromote stehen.
  const CU_TAG_AMBASSADOR = 'ambassador';
  const ROT = '#e5484d';
  const VIOLETT = '#8e4ec6';
  const FELD_THREAD = 'Thread-ID';   // wird nur noch gelesen, falls vorhanden
  const CU_HANDLES = 'clickup:handles:v1';
  // Handles, die von UpPromote abweichen. Ergebnis der Gegenprobe, nicht mehr —
  // geaendert wird nichts automatisch.
  const HANDLE_ZWEIFEL = 'clickup:handle-zweifel:v1';
  // Unterhaltungen, die am falschen Task haengen. Ergebnis des Prueflaufs aus
  // 9.6, der nur liest. Geloest wird jeder Fall von Hand — das Skript kann
  // nicht wissen, welche der beiden Seiten die richtige ist.
  const CU_WIDERSPRUECHE = 'clickup:widersprueche:v1';
  // Was der letzte volle Durchlauf gesehen hat. Die Diagnosezeile im Panel
  // zaehlt nur die Zeilen, die Meta gerade im Dokument haelt — nach einem
  // Durchlauf sind das wieder ein Dutzend, und damit sagt sie nichts darueber,
  // wie viele Unterhaltungen es insgesamt gibt. Genau diese Verwechslung hat
  // am 07.10.2026 zwei Runden gekostet.
  const LETZTER_DURCHLAUF = 'igfu:durchlauf:v1';
  // { handle: { bereit: bool, anfragen: bool, stand: ms } }
  const CU_CONTENT = 'clickup:content:v1';

  // Seit „recherchiert" der erste Status der Liste ist, waere er die Vorgabe beim
  // Anlegen. Eine Unterhaltung im Postfach heisst aber, dass schon geschrieben
  // wurde, deshalb wird der Status hier ausdruecklich gesetzt.
  const CU_STATUS_NEU = 'angeschrieben';
  const CU_STATUS_MARKT = 'recherchiert';
  const CU_STATUS_ONBOARD = 'ongeboardet';
  const CU_STATUS_WARE = 'erste ware versendet';
  const CU_STATUS_CONTENT = 'erster content';
  const CU_STATUS_SALES = 'hat sales';

  // Die Pipeline ist eine Leiter, und das Skript darf einen Task nur nach vorn
  // schieben. Ohne diese Regel nehmen sich die Pruefungen gegenseitig das
  // Ergebnis weg: der UpPromote-Abgleich setzt alles Aktive auf „ongeboardet"
  // und wuerde damit „erste ware versendet" und „hat sales" bei jedem Lauf
  // wieder einkassieren.
  const STATUS_LEITER = ['recherchiert', 'angeschrieben', 'kommunikation', 'zugesagt',
    CU_STATUS_ONBOARD, CU_STATUS_WARE, CU_STATUS_CONTENT, CU_STATUS_SALES];
  // Wer hier liegt, wurde von Hand einsortiert. Daran fasst das Skript nichts an,
  // dieselbe Regel wie bei der Prioritaet.
  // „ignore" ist seit 12.10.2026 ein eigener Status in der Liste (Typ „done").
  // Josia schiebt Profile dorthin, mit denen er abgeschlossen hat, und sie
  // sollen dort bleiben: ohne diesen Eintrag haette der UpPromote-Abgleich sie
  // beim naechsten Lauf wieder auf „hat sales" gezogen.
  const STATUS_ENDE = ['abgesagt', 'ignore', 'keine antwort', 'beendet'];
  const statusRang = (s) => STATUS_LEITER.indexOf(String(s || '').toLowerCase().trim());
  // Achtung: `alt` ist nur so gut wie seine Quelle. Aus dem Spiegel gelesen
  // kann es veraltet sein, und dann sagt diese Pruefung ja, obwohl in ClickUp
  // „ignore" steht. Bei den Aufrufern ist sie deshalb nur noch der billige
  // Vorfilter; maßgeblich ist dieselbe Pruefung in der Schranke in cuRequest,
  // die den Status aus ClickUp selbst holt. Begruendung dort.
  function darfSetzen(alt, neu) {
    const a = String(alt || '').toLowerCase().trim();
    if (STATUS_ENDE.includes(a)) return false;
    const rn = statusRang(neu);
    return rn >= 0 && rn > statusRang(a);
  }

  // UpPromote kennt den Freigabestatus der Affiliates. Shopify kennt ihn nicht,
  // dort steht nur ein Tag ohne Aussage. Die Zuordnung laeuft ueber das
  // Instagram-Profil, das UpPromote bei jedem Affiliate mitliefert.
  // ---------- Meta Conversations API ----------
  // Der Handle steht im Postfach nirgends in der Liste: bei normalen DMs lautet
  // der Vorschautext „Name: Text", und der Anzeigename traegt meist nur den
  // Vornamen plus Beiwerk. Die Conversations-API nennt ihn dagegen direkt, als
  // `participants.username`. Das ist der einzige verlaessliche Weg, der ohne
  // Oeffnen der Unterhaltung auskommt — und Oeffnen wuerde sie als gelesen
  // markieren, was nicht in Frage kommt.
  const META_TOKEN = 'meta:token:v1';
  const META_PAGE = 'meta:page:v1';
  const META_FUNDE = 'meta:funde:v1';
  // Graph-API-Versionen gelten bei Meta rund zwei Jahre. v21.0 (Oktober 2024)
  // lief damit im Herbst 2026 aus; 10.4 zieht auf v24.0 nach.
  const META_VERSION = 'v24.0';
  const metaToken = () => String(GM_getValue(META_TOKEN, '') || '').trim();
  // Die Seiten-ID steht als asset_id in jeder Postfach-Adresse. Einmal gesehen,
  // wird sie behalten, damit sie auch ausserhalb des Postfachs zur Verfuegung
  // steht.
  function metaSeite() {
    const ausAdresse = new URLSearchParams(location.search).get('asset_id');
    if (ausAdresse) {
      if (String(GM_getValue(META_PAGE, '')) !== ausAdresse) GM_setValue(META_PAGE, ausAdresse);
      return ausAdresse;
    }
    return String(GM_getValue(META_PAGE, '') || '').trim();
  }

  function metaRequest(pfad) {
    return new Promise((erfuellen, ablehnen) => {
      const token = metaToken();
      if (!token) return ablehnen(Object.assign(new Error('Kein Meta-Token hinterlegt.'), { blockierend: true }));
      let grund = '';
      const fehler = (text, art) => ablehnen(Object.assign(new Error(text + grund), {
        wiederholbar: art === 'wiederholbar', blockierend: art === 'blockierend',
      }));
      GM_xmlhttpRequest({
        method: 'GET',
        // Der Token geht als Kopfzeile mit, nicht als Parameter in der Adresse.
        // In der Adresse stuende er in jedem Protokoll und jeder Fehlermeldung.
        url: /^https:/.test(pfad) ? pfad : 'https://graph.facebook.com/' + META_VERSION + pfad,
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        // 60 s statt 25 s: Am 30.11.2026 brach der erste echte Abruf mit
        // „Meta hat zu lange gebraucht" ab — die Unterhaltungsliste mit
        // Teilnehmern ist bei Meta langsam.
        timeout: 60000,
        onload: (a) => {
          let k = null;
          try { k = a.responseText ? JSON.parse(a.responseText) : {}; } catch (e) { k = null; }
          if (k && k.error && k.error.message) grund = ' (' + k.error.message + ')';
          if (a.status === 401 || a.status === 403) return fehler('Meta lehnt den Token ab.', 'blockierend');
          // Ein abgelaufener oder ungueltiger Token kommt bei Meta meist als
          // 400 mit Fehlercode 190, nicht als 401. Er ist genauso blockierend.
          if (k && k.error && Number(k.error.code) === 190) {
            return fehler('Meta-Token ungültig oder abgelaufen.', 'blockierend');
          }
          if (a.status === 429) return fehler('Meta-Limit erreicht.', 'wiederholbar');
          if (a.status >= 500) return fehler('Meta antwortet gerade nicht.', 'wiederholbar');
          // Meta bricht zu grosse Abfragen serverseitig ab und meldet das als
          // 400 mit „Timeout" bzw. „Please reduce the amount of data" (am
          // 01.12.2026 bei der Unterhaltungsliste). Das ist kein Token-Problem:
          // mit kleineren Seiten geht es (metaOrdnerUnterhaltungen).
          if (k && k.error && (/timeout|reduce the amount of data|unknown error/i.test(String(k.error.message || ''))
            || [1, 2, -2].includes(Number(k.error.code)))) {
            return fehler('Meta hat die Abfrage abgebrochen (zu groß).', 'wiederholbar');
          }
          if (a.status < 200 || a.status >= 300) return fehler('Meta meldet Fehler ' + a.status + '.');
          if (!k) return fehler('Antwort von Meta war nicht lesbar.');
          erfuellen(k);
        },
        onerror: () => fehler('Keine Verbindung zu Meta.', 'wiederholbar'),
        ontimeout: () => fehler('Meta hat zu lange gebraucht.', 'wiederholbar'),
      });
    });
  }

  // Holt die Unterhaltungen samt Teilnehmern. Geblaettert wird ueber
  // paging.next; die Adresse kommt vollstaendig zurueck, deshalb darf
  // metaRequest sie auch vollstaendig entgegennehmen.
  async function metaUnterhaltungen(melden) {
    const seite = metaSeite();
    if (!seite) throw Object.assign(new Error('Die Seiten-ID ist unbekannt. Einmal das Postfach öffnen, '
      + 'dort steht sie als asset_id in der Adresse.'), { blockierend: true });
    const raus = [];
    let pfad = '/' + encodeURIComponent(seite) + '/conversations'
      + '?platform=instagram&fields=participants,updated_time&limit=50';
    for (let runde = 0; runde < 20; runde++) {
      if (melden) melden('Frage Meta ab, Seite ' + (runde + 1) + ' \u2026');
      const d = await metaRequest(pfad);
      for (const u of d.data || []) raus.push(u);
      const weiter = d.paging && d.paging.next;
      if (!weiter || !(d.data || []).length) break;
      pfad = weiter;
    }
    return raus;
  }

  // Aus der Antwort das herausziehen, was wir brauchen: Handle und Zeitpunkt.
  // Die eigene Seite steht bei den Teilnehmern mit drin und faellt raus — sie
  // ist daran zu erkennen, dass ihre ID die Seiten-ID ist.
  function metaFunde(unterhaltungen) {
    const seite = metaSeite();
    const raus = [];
    for (const u of unterhaltungen || []) {
      const teilnehmer = (u.participants && u.participants.data) || [];
      for (const t of teilnehmer) {
        const name = String((t && t.username) || '').trim().toLowerCase();
        if (!name || String(t.id || '') === seite) continue;
        const zeit = Date.parse(u.updated_time || '');
        raus.push({ handle: name, zeit: isNaN(zeit) ? 0 : zeit, id: String(u.id || '') });
      }
    }
    return raus;
  }

  // Verbindet Handle und Unterhaltung ueber den Zeitpunkt. Die API nennt den
  // Handle, aber ihre Unterhaltungs-ID ist nicht das selected_item_id, mit dem
  // das Postfach arbeitet. Gemeinsam haben beide den Zeitpunkt der letzten
  // Nachricht — auf die Sekunde derselbe Vorgang.
  //
  // Zugeordnet wird nur, wenn genau ein Fund in das Zeitfenster faellt. Bei
  // zwei Treffern waere es geraten, und ein falscher Handle verknuepft den
  // falschen Creator.
  const META_FENSTER = 120000;
  function handleAusApi(thread) {
    const funde = GM_getValue(META_FUNDE, null);
    if (!funde || !funde.liste || !funde.liste.length || !thread || !thread.timestamp) return '';
    const passend = funde.liste.filter((f) => f.zeit && Math.abs(f.zeit - thread.timestamp) <= META_FENSTER);
    return passend.length === 1 ? passend[0].handle : '';
  }

  const UP_TOKEN = 'uppromote:token:v1';
  // Mehr als das braucht keine realistische Affiliate-Liste. Schuetzt davor,
  // minutenlang gegen eine Schnittstelle zu laufen, die nicht blaettert.
  const UP_MAX_SEITEN = 10;
  // Welche UpPromote-Programme ins CRM gehoeren — und welcher Tag daraus
  // folgt. „TZAMPAS Brand-Kooperation" und „September-Aktion 2026" bleiben
  // bewusst aussen vor; so entschieden am 06.11.2026.
  //
  // Verglichen wird klein und ohne doppelte Leerzeichen: eine Umbenennung mit
  // anderer Schreibweise soll nicht stillschweigend alles aussortieren. Wird
  // ein Programm wirklich umbenannt, faellt das in der Vorschau auf, weil die
  // jedes gelesene Programm mit Namen und Zahl nennt.
  const UP_PROGRAMME = [
    { name: 'TZAMPAS Affiliate Programm', tag: '' },
    { name: 'Ambassador Programm', tag: CU_TAG_AMBASSADOR },
  ];
  const upSchluessel = (name) => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const UP_PROGRAMM_INDEX = {};
  for (const p of UP_PROGRAMME) UP_PROGRAMM_INDEX[upSchluessel(p.name)] = p;
  // Gehoert dieses Programm ins CRM? Gibt seinen Eintrag zurueck, sonst null.
  const upProgramm = (name) => UP_PROGRAMM_INDEX[upSchluessel(name)] || null;
  // Der Tag, der aus dem Programm folgt. Leerer String heisst: keiner.
  const upProgrammTag = (name) => (upProgramm(name) || {}).tag || '';
  // Je gelesenes Programm die Zahl, mit Namen. Ein in UpPromote umbenanntes
  // Programm faellt sonst lautlos auf null: der Import meldet brav „0 neu", und
  // niemand sieht, dass die Haelfte der Affiliates nicht mehr gefunden wird.
  const upZaehlung = (alle) => UP_PROGRAMME.map((p) => alle
    .filter((a) => upSchluessel(a.programm) === upSchluessel(p.name)).length
    + ' aus „' + p.name + '"').join(', ');
  // Und die uebersprungenen, ebenfalls mit Namen. „27 uebersprungen" allein sagt
  // nicht, ob da ein Programm fehlt, das eigentlich mitgelesen werden soll.
  const upFremdZaehlung = (alle) => {
    const zahl = {};
    for (const a of alle) {
      if (upProgramm(a.programm)) continue;
      const n = a.programm || 'ohne Programm';
      zahl[n] = (zahl[n] || 0) + 1;
    }
    return Object.keys(zahl).sort((x, y) => x.localeCompare(y, 'de'))
      .map((n) => zahl[n] + ' aus „' + n + '"').join(', ');
  };
  const upToken = () => String(GM_getValue(UP_TOKEN, '') || '').trim();

  const cuListe = () => String(GM_getValue(CU_LIST, '') || '').trim();
  // scanRows laeuft mehrmals pro Sekunde ueber jede Zeile. Der Zustand wird
  // deshalb gemerkt und nur nach Aenderungen an den Einstellungen neu gelesen.
  let cuBereit = null;
  function cuEingerichtet() {
    if (cuBereit === null) {
      cuBereit = !!(cuListe() && String(GM_getValue(CU_TOKEN, '') || '').trim());
    }
    return cuBereit;
  }
  const cuEinstellungenGeaendert = () => { cuBereit = null; };

  let cuTasks = (GM_getValue(CU_TASKS, {}) || {}).tasks || {};
  let cuBilder = (GM_getValue(CU_TASKS, {}) || {}).bilder || {};
  // Benutzer-ID → Task. Der fuehrende Index; Bild und Handle sind Rueckfall.
  let cuNutzer = (GM_getValue(CU_TASKS, {}) || {}).nutzer || {};
  // Tasks ohne Unterhaltung. Bis Version 3.9 fielen die beim Laden einfach
  // heraus, weil cuTasks nach Thread-ID gefuehrt wird — ein importierter
  // Affiliate, der nie ueber das Partner-Postfach angeschrieben wurde, waere
  // damit fuer jede Automatik unsichtbar gewesen.
  let cuOhneThread = (GM_getValue(CU_TASKS, {}) || {}).ohneThread || [];
  // Alles, was die Automatiken durchgehen muessen — mit und ohne Unterhaltung.
  // Ein Task kann unter mehreren Thread-IDs eingetragen sein, wenn dieselbe
  // Person zwei Unterhaltungen hat. Hier muss er trotzdem genau einmal
  // vorkommen, sonst arbeitet jede Automatik ihn doppelt ab.
  function alleTasks() {
    const raus = [];
    const gesehen = new Set();
    for (const t of Object.values(cuTasks).concat(cuOhneThread)) {
      if (!t || gesehen.has(t.taskId)) continue;
      gesehen.add(t.taskId);
      raus.push(t);
    }
    return raus;
  }
  let cuLetzterAbruf = 0;
  let cuLaeuft = false;
  // Wann der Spiegel zuletzt wirklich aus ClickUp gelesen wurde. Nicht zu
  // verwechseln mit `stand` aus cuSpeichern: das wird bei jeder lokalen
  // Aenderung neu gesetzt und sagt deshalb nichts darueber, wie alt die
  // Kenntnis der Liste ist.
  let cuGeladen = (GM_getValue(CU_TASKS, {}) || {}).geladen || 0;
  // Wie lange ein gelesener Stand als frisch gilt. Kuerzer als der Abruf im
  // Hintergrund (zwei Minuten), denn vor dem Anlegen entscheidet er darueber,
  // ob ein zweiter Datensatz fuer dieselbe Person entsteht.
  const CU_STAND_FRISCH = 60000;
  // Tasks, die sich eine Thread-Kennung oder einen Handle teilen. cuTasksLaden
  // muss sich beim Aufbau des Index fuer einen entscheiden und hat den anderen
  // bis 8.9 stillschweigend fallen gelassen — eine Dublette versteckte sich
  // damit selbst. Hier bleibt sie stehen und wird im Panel gezeigt.
  let cuDubletten = [];

  // Metas eigener Link auf eine Unterhaltung. Das Briefing sagte, so etwas
  // gebe es nicht, inzwischen gibt es das: selected_item_id oeffnet die
  // Unterhaltung direkt, ganz ohne Zutun des Skripts. Live geprueft.
  // Ein Format fuer beides. Am 05.10.2026 live geprueft: dieselbe Adresse
  // oeffnet eine normale Instagram-DM genauso wie eine Partner-Unterhaltung.
  // partnership_messages=true braucht es dafuer nicht — es stand bisher nur
  // drin, weil der Link aus der Partner-Ansicht stammte.
  //
  // Business und Asset kommen aus der aktuellen Adresse, sonst oeffnet Meta
  // unter Umstaenden das zuletzt benutzte Konto.
  // Zwei Kennungen, zwei Welten — und sie sind am Format zu unterscheiden.
  //
  // Das alte Postfach vergibt 39-stellige Nummern
  // (900000000000000000000000840012452280991), der Creator Hub kurze
  // (9000000000008448). Und der kurze Schluessel des Hubs funktioniert
  // unveraendert auf instagram.com:
  //
  //     https://www.instagram.com/direct/t/9000000000008448/
  //
  // Am 09.10.2026 geprueft. Das ist die Loesung fuer die Verlinkung: der Hub
  // selbst kennt keine Adresse, weder fuer eine Unterhaltung noch fuer eine
  // Suche — aber seinen Schluessel nimmt Instagram an. Und das Format
  // /direct/t/ gibt es dort seit Jahren unveraendert, waehrend die Business
  // Suite gerade zum zweiten Mal umgebaut wurde.
  //
  // Beide Formen muessen nebeneinander bestehen: die Altbestaende tragen noch
  // die langen Kennungen, und deren Links funktionieren weiter.
  // An der Laenge einer Kennung laesst sich ihre Herkunft NICHT ablesen. Das
  // war bis 6.8 die Annahme — 39 Stellen hiess Business Suite, kuerzer hiess
  // Instagram. Am 13.10.2026 widerlegt: `9000000000007942` ist 16-stellig und
  // stammt trotzdem aus dem alten Postfach. Der daraus gebaute Instagram-Link
  // oeffnete nur den Posteingang, keine Unterhaltung.
  //
  // Deshalb wird die Herkunft jetzt festgehalten statt geraten:
  //     igfu-thread: <kennung>   Unterhaltung im Postfach der Business Suite
  //     igfu-ig:     <kennung>   Unterhaltung auf instagram.com
  // Beim Schreiben entscheidet, wo das Skript gerade laeuft, nicht wie die
  // Kennung aussieht.
  function postfachLink(tid, aufInstagram) {
    if (aufInstagram) {
      // In welchem Ordner die Unterhaltung liegt, weiss das Skript — es zeigt
      // es an der Pille „Nur Partner" an. Beim Schreiben des Links wurde es
      // bis 9.5 nicht gefragt, und so stand in jeder Beschreibung die normale
      // Adresse, auch fuer Partner-Unterhaltungen. Am 11.11.2026 an
      // wander_cora (Task G) gemeldet.
      //
      // Ist das Postfach unbekannt — auf einem frischen Rechner, solange die
      // Listen nicht offen waren —, bleibt es bei der normalen Form. Die
      // oeffnet auch Partner-Unterhaltungen, nur eben im falschen Ordner.
      const ordner = postfachVon(tid) === 'partner' ? 'partnerships/' : '';
      return 'https://www.instagram.com/direct/' + ordner + 't/' + encodeURIComponent(tid) + '/';
    }
    const p = new URLSearchParams();
    const jetzt = new URLSearchParams(location.search);
    for (const k of ['asset_id', 'business_id']) {
      if (jetzt.get(k)) p.set(k, jetzt.get(k));
    }
    p.set('selected_item_id', tid);
    p.set('thread_type', 'IG_MESSAGE');
    return 'https://business.facebook.com/latest/inbox/all/?' + p.toString();
  }

  // Die Markerzeile ist die Verbindung zwischen Unterhaltung und Task. Sie steht
  // sichtbar in der Beschreibung, damit jeder sieht, dass sie dazugehoert.
  function beschreibung(tid, handle, bildID) {
    const ig = isIG();
    const z = ['[Unterhaltung ' + (ig ? 'auf Instagram' : 'im Postfach') + ' öffnen]('
      + postfachLink(tid, ig) + ')', ''];
    if (handle) z.push('Instagram: [@' + handle + '](https://www.instagram.com/' + handle + '/)', '');
    z.push('---', 'Vom Postfach-Skript verwaltet. Die folgenden Zeilen bitte nicht ändern.',
      (ig ? 'igfu-ig: ' : 'igfu-thread: ') + tid);
    if (handle) z.push('igfu-handle: ' + markerWert(handle));
    // Die Bild-ID des Profilfotos ist der Schluessel, ueber den sich ein im
    // Marketplace angelegter Task spaeter mit dieser Unterhaltung verbinden laesst.
    if (bildID) z.push('igfu-bild: ' + bildID);
    return z.join('\n');
  }
  // Metas IDs sind zwar reine Ziffern, aber darauf sollte sich das Auslesen
  // nicht verlassen.
  // ---------- Instagram-Handles ----------
  // Zwei Quellen, unterschiedlich verlaesslich. Die Kontaktkarte der geoeffneten
  // Unterhaltung nennt das echte Handle. Der Vorschautext nennt es nur in der
  // Form „handle gefällt eine Nachricht"; in der Form „Name: Text" steht dort der
  // Anzeigename. Deshalb werden nur kleingeschriebene Treffer akzeptiert, sonst
  // landen Vornamen wie „Laura" als vermeintliches Handle im CRM.
  const HANDLE_MUSTER = /^(?=.*[a-z])[a-z0-9_][a-z0-9._]{1,28}[a-z0-9_]$/;
  // Von Hand eingetragen schlaegt ausgelesen schlaegt geraten.
  // Von Hand eingetragen schlaegt die API schlaegt ausgelesen schlaegt geraten.
  // Die Conversations-API nennt den Handle als Tatsache und nicht als Fundstueck
  // aus einem Vorschautext — nur Josias eigene Eingabe steht darueber.
  // Von Hand eingetragen schlaegt die API schlaegt die Kontaktkarte schlaegt
  // den Zeilentitel schlaegt den Vorschautext.
  //
  // Der Zeilentitel auf instagram.com ist oft der Handle selbst, aber eben
  // nicht immer — ein Anzeigename kann zufaellig wie einer aussehen. Deshalb
  // steht er ueber dem geratenen Vorschautext und unter allem Ausgelesenen.
  const GUETE = { vorschau: 1, titel: 2, karte: 3, api: 4, hand: 5 };

  const handles = () => GM_getValue(CU_HANDLES, {}) || {};
  const handleVon = (tid) => handles()[tid] || null;

  function taskName(handle, titel) {
    const t = String(titel || 'Unbekannt').trim();
    if (!handle) return t;
    if (handle.toLowerCase() === t.toLowerCase()) return t;
    return handle + ' — ' + t;
  }

  // Je Seitenaufruf zieht das Skript einen Namen nur einmal nach.
  //
  // Der Abgleich unten laeuft in jedem Takt des Kartenlesers. Kommen Name
  // und Markerzeile durch das Umbenennen nicht zur Deckung — der PUT
  // scheitert still, ClickUp normalisiert den Namen, der Marker traegt ein
  // Handle, das taskName() anders schreibt —, legte sich der Auftrag sonst
  // endlos nach. Genau diese Falle hat am 06.10.2026 beim Startdatum das
  // ganze Skript beim Laden haengen lassen, siehe vormerken(). Aufgefallen
  // ist sie hier an der Mutationspruefung: der Mutant lief nicht rot,
  // sondern nie fertig.
  //
  // Ein Versuch je Seitenaufruf reicht: hilft er nicht, hilft der zweite
  // auch nicht, und beim naechsten Laden wird es ohnehin neu versucht.
  const nameVersucht = new Set();

  function handleMerken(tid, handle, quelle, bild, letzte, nutzer) {
    if (!tid) return;
    const alle = handles();
    const alt = alle[tid] || {};
    let geaendert = false;
    if (letzte && alt.letzte !== letzte) { alt.letzte = letzte; geaendert = true; }
    if (bild && alt.bild !== bild) { alt.bild = bild; geaendert = true; }
    // Die Benutzer-ID wird nie ueberschrieben. Sie kommt aus den Props der
    // Zeile und nicht aus gelesenem Text — es gibt keine bessere Quelle, die
    // sie spaeter korrigieren koennte.
    if (nutzer && !alt.nutzer) { alt.nutzer = String(nutzer); geaendert = true; }
    // Die geoeffnete Unterhaltung („karte") darf einen frueheren Wert
    // *derselben* Guete ersetzen. Ohne das bleibt ein einmal falsch gelesener
    // Handle fuer immer stehen, weil gleiche Guete nicht ueberschreibt — genau
    // so hielten sich im Oktober 2026 die falschen Werte, auch nachdem der
    // Lesefehler behoben war. Von Hand gesetzte und ueber die API geholte
    // Handles bleiben geschuetzt.
    const g = GUETE[quelle] || 0;
    const gAlt = GUETE[alt.quelle] || 0;
    const besser = handle && (!alt.handle || g > gAlt || (quelle === 'karte' && gAlt <= GUETE.karte));
    if (besser && alt.handle !== handle) { alt.handle = handle; alt.quelle = quelle; geaendert = true; }
    else if (besser) { alt.quelle = quelle; geaendert = true; }
    // Hat die Unterhaltung schon einen Task, den Namen nachziehen — aber nach
    // dem *Marker* des Tasks, nicht nach dem gerade gelernten Handle.
    //
    // Bis 9.1 stand hier alt.handle, also der Wert aus diesem Speicher. Der
    // lernt auch aus Vorschautexten und Zeilentiteln, und er lernt ueber die
    // Kennung aus der Adresszeile. Geriet ein Handle an die falsche Kennung,
    // trug diese Zeile ihn in den Task-Namen — am 10.11.2026 bei zwei Tasks
    // passiert, waehrend igfu-handle jeweils richtig stehen blieb. Ein Handle,
    // der nicht gut genug fuer die Markerzeile ist, hat im Namen nichts zu
    // suchen; dafuer gibt es den Auftrag 'handle', der beides zusammen setzt.
    //
    // Der Auftrag richtet den Namen also nur noch am Marker aus. Damit heilt
    // er die beschaedigten Namen beim naechsten Oeffnen von allein.
    //
    // Dieser Abgleich steht **vor** der Schranke `geaendert`, und zwar
    // absichtlich: ob Name und Marker auseinanderlaufen, hat nichts damit zu
    // tun, ob dieser Speicher gerade etwas Neues gelernt hat. Stand der
    // Abgleich dahinter, heilte ein beschaedigter Name nur in dem Takt, in dem
    // sich zufaellig auch ein Bild, ein Datum oder ein Handle aenderte — und
    // bei einer Unterhaltung, zu der schon alles bekannt ist, nie. Ein
    // Zeichenkettenvergleich je Takt kostet nichts.
    const task = cuTasks[tid];
    if (task && task.handle && !nameVersucht.has(tid)
        && task.titel !== taskName(task.handle, rohTitel(task.titel))) {
      nameVersucht.add(tid);
      vormerken({ art: 'name', tid, titel: rohTitel(task.titel) });
    }
    if (!geaendert) return;
    alle[tid] = alt;
    GM_setValue(CU_HANDLES, alle);
  }

  // Tag und Monat eines Zeitstempels, zweistellig. Fuer Stand-Angaben im
  // Panel: das Jahr steht ohnehin fest, die Uhrzeit interessiert nicht.
  const datumKurz = (ms) => {
    const d = new Date(Number(ms) || 0);
    if (!Number.isFinite(d.getTime()) || !ms) return '?';
    return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.';
  };

  // „handle — Anzeigename" wieder auf den Anzeigenamen zurueckfuehren
  const rohTitel = (name) => String(name || '').replace(/^[a-z0-9._]{2,30}\s+—\s+/, '');

  // Anzeigenamen vergleichbar machen.
  //
  // normalize('NFKD') ist hier das Entscheidende: Instagram-Anzeigenamen stecken
  // oft in Schmuckschrift, und die besteht aus eigenen Unicode-Zeichen. „𝒟ℴ𝓇ℯ𝓉𝓉𝒶"
  // ist nicht „Doretta", und toLowerCase() aendert daran nichts. NFKD loest
  // diese Zeichen in ihre schlichten Entsprechungen auf. Danach fallen die
  // Kombinationszeichen weg, damit aus „Wäschl" und „Waschl" dasselbe wird —
  // auf beiden Seiten gleich, also vergleichbar.
  //
  // Am 06.10.2026 an der echten Liste geprueft:
  //   „𝒟ℴ𝓇ℯ𝓉𝓉𝒶"            → „doretta"
  //   „𝗟𝗶𝘀𝗮 𝗙𝗲𝗹𝗯𝗲𝗿"      → „lisa felber"
  // Kapitaelchen wie „ᴀɴᴊᴀ" haben keine solche Entsprechung und bleiben stehen.
  const namensform = (s) => String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  // Die Bruecke fuer die aus UpPromote importierten Tasks. Meta zeigt bei
  // normalen Instagram-DMs fast immer den Anzeigenamen und nicht den Handle —
  // und genau der Anzeigename steht bei diesen Tasks im Namen, weil er aus
  // Vor- und Nachnamen des Affiliates gebaut wurde. Darueber findet eine
  // Unterhaltung ihren Task auch dann, wenn der Handle nirgends auftaucht.
  //
  // Zwei Schranken, damit nichts geraten wird:
  //   1. Mindestens zwei Wortteile. Ein einzelner Vorname („Timo") ist zu
  //      wenig, davon gibt es in jeder Liste mehrere.
  //   2. Genau ein passender Task. Bei zwei Treffern waere jede Wahl geraten,
  //      dann bleibt die Unterhaltung lieber unverbunden.
  // Sucht den Task zu einer Unterhaltung ueber den Anzeigenamen. Drei Wege,
  // alle an der echten Liste vom 06.10.2026 entwickelt:
  //
  //   1. Beide Namen sind gleich.
  //      „Mara Kell NRNS" ↔ „anna_bolko_cali — Mara Kell NRNS"
  //   2. Alle Wortteile des Task-Namens kommen im Titel vor. Instagram-Namen
  //      tragen oft Beiwerk, das in ClickUp nicht steht.
  //      „N o R d | Nordin Makuba" ↔ „nordfit_ — Nordin Makuba"
  //   3. Der Titel ist selbst ein Handle.
  //      „stadtpedal" ↔ Task „stadtpedal"
  //
  // Zwei Schranken verhindern Raten:
  //   - Ein einzelnes Wort zaehlt nur, wenn es als Handle geschrieben ist.
  //     „Timo" ist ein Vorname und passt auf zu viele; „stadtpedal" ist
  //     eindeutig. Geprueft wird dafuer der unveraenderte Titel, nicht die
  //     kleingeschriebene Form — sonst wird aus jedem Vornamen ein Handle.
  //   - Genau ein passender Task. Bei zwei Treffern waere jede Wahl geraten,
  //     dann bleibt die Unterhaltung unverbunden.
  //
  // auchVerbundene schliesst Tasks ein, die schon eine Unterhaltung haben. Das
  // ist der Zusammenfuehrungs-Fall: dieselbe Person schreibt einmal ueber
  // Partner-Nachrichten und einmal als normale DM, und beides gehoert in
  // denselben Task.
  // Wie nameTreffer, aber ohne die Laengenschranke fuer Einzelnamen. „Anja"
  // ist zu wenig, um automatisch zu verbinden — in tausenden Privatchats sitzt
  // garantiert noch eine. Als **Vorschlag** ist es aber genau richtig: ein
  // Klick statt einer Suche durch die ganze Liste.
  //
  // Angewendet wird nichts davon von selbst. Das ist der Unterschied zwischen
  // „hilfreich" und „verknuepft den falschen Creator".
  function namensVorschlag(titel) {
    const roh = String(titel || '').trim();
    const form = namensform(roh);
    if (form.length < 3) return null;
    const passend = alleTasks().filter((x) => {
      if (x.leiche) return false;
      const tf = namensform(rohTitel(x.titel));
      return tf && tf === form;
    });
    return passend.length === 1 ? passend[0] : null;
  }

  function nameTreffer(titel, auchVerbundene) {
    const roh = String(titel || '').trim();
    const form = namensform(roh);
    const worte = form.split(' ').filter(Boolean);
    if (!worte.length) return null;
    const einWort = worte.length === 1;
    const einzelHandle = einWort && HANDLE_MUSTER.test(roh) ? roh.toLowerCase() : '';
    // Ein einzelnes Wort zaehlt in drei Faellen: als Handle („stadtpedal"),
    // oder wenn es lang genug ist, um fuer sich zu stehen. „HildaLarissa" mit
    // zwoelf Zeichen ist ein Name, den es nur einmal gibt; „Timo" mit fuenf
    // passt auf jeden Zweiten. Die Grenze liegt bei acht Zeichen, und die
    // Eindeutigkeit wird ohnehin weiter unten verlangt — es muss genau ein
    // Task passen.
    const langGenug = einWort && form.length >= 8;
    if (einWort && !einzelHandle && !langGenug) return null;
    const passend = alleTasks().filter((x) => {
      if (x.leiche) return false;
      if (!auchVerbundene && x.tid) return false;
      if (einzelHandle) {
        return handleVonTask(x) === einzelHandle || namensform(rohTitel(x.titel)) === form;
      }
      const tf = namensform(rohTitel(x.titel));
      if (!tf) return false;
      if (tf === form) return true;
      const tw = tf.split(' ').filter(Boolean);
      return tw.length >= 2 && tw.every((wort) => worte.includes(wort));
    });
    return passend.length === 1 ? passend[0] : null;
  }

  function textAusSnippet(node, tiefe, raus) {
    if (tiefe > 6 || node == null) return raus;
    if (typeof node === 'string') { if (node.trim()) raus.push(node.trim()); return raus; }
    if (Array.isArray(node)) { node.forEach((n) => textAusSnippet(n, tiefe + 1, raus)); return raus; }
    if (typeof node === 'object') {
      const p = node.props || node;
      for (const k of Object.keys(p)) if (k === 'children' || k === 'text' || k === 'content') textAusSnippet(p[k], tiefe + 1, raus);
    }
    return raus;
  }

  // Wortanfaenge, die nie ein Handle sind. „https" steht vorne, sobald eine
  // Vorschau mit einer Adresse beginnt — und genau so sind am 12.10.2026 Tasks
  // namens „https — <Anzeigename>" entstanden.
  const KEIN_HANDLE = new Set(['http', 'https', 'www', 'du', 'you']);

  function handleAusVorschau(thread) {
    // Auf instagram.com gibt es die Form „handle: Text" nicht: dort steht vor
    // dem Doppelpunkt der Anzeigename des Absenders, nicht sein Handle. Die
    // Regel stammt aus dem Postfach der Business Suite und richtet hier nur
    // Schaden an. Der Handle kommt dort aus dem Zeilentitel.
    if (isIG()) return '';
    let text = '';
    try { text = textAusSnippet(thread.snippet, 0, []).join(' '); } catch (e) { return ''; }
    const m = text.match(/^([a-z0-9._]{2,30})\s+gefällt\b/) || text.match(/^([a-z0-9._]{2,30}):/);
    if (!m || KEIN_HANDLE.has(m[1].toLowerCase())) return '';
    return HANDLE_MUSTER.test(m[1]) ? m[1] : '';
  }

  // Meta stellt eigenen Nachrichten „Du: " voran. Das ist der einzige
  // verlaessliche Hinweis darauf, bei wem die Antwort gerade liegt.
  // Eine blosse Reaktion steht als „<handle> gefaellt eine Nachricht" da und
  // ist keine offene Nachricht, siehe die Regeln der Chat-Durchsicht.
  function werZuletzt(thread) {
    let text = '';
    try { text = textAusSnippet(thread.snippet, 0, []).join(' ').trim(); } catch (e) { return ''; }
    // Ungelesen heisst immer: das Gegenueber hat zuletzt geschrieben. Das gilt
    // auch dann, wenn kein Text da ist — Instagram ersetzt die Vorschau bei
    // ungelesenen durch „3 new messages" und verschluckt sie damit.
    if (thread.isRead === false) return 'gegenueber';
    if (!text) return '';
    // Eigene Nachricht: je nach Spracheinstellung „Du: " oder „You: ".
    if (/^(Du|You):/.test(text)) return 'ich';
    // Eine blosse Reaktion ist keine offene Nachricht. Drei Schreibweisen:
    // das alte Postfach sagt „gefällt eine Nachricht", Instagram „Liked a
    // message" oder „Reacted … to your message".
    if (/gefällt\s+(eine|deine)\s+Nachricht/i.test(text)) return 'reaktion';
    if (/^Liked a message/i.test(text)) return 'reaktion';
    if (/to your message$/i.test(text)) return 'reaktion';
    return 'gegenueber';
  }

  function bildIDVon(thread) {
    const uri = (thread.participantProfileURIs || [])[0] || '';
    try {
      const u = new URL(uri);
      const m = u.pathname.match(/\/([0-9]{6,})_/);
      return m ? m[1] : '';
    } catch (e) { return ''; }
  }

  // Die geoeffnete Unterhaltung steht als selected_item_id in der Adresse, die
  // Kontaktkarte daneben nennt das Handle als Linktext unter „Instagram-Profil".
  const offenerThread = () => new URLSearchParams(location.search).get('selected_item_id') || '';

  function handleAusKarte() {
    const marke = [...document.querySelectorAll('span, div, h2, h3')]
      .find((e) => !e.children.length && (e.textContent || '').trim() === 'Instagram-Profil');
    if (!marke) return '';
    let box = marke.parentElement;
    for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
      const a = [...box.querySelectorAll('a')].find((x) => HANDLE_MUSTER.test((x.textContent || '').trim()));
      if (a) return a.textContent.trim();
    }
    return '';
  }

  // Pfade, die wie ein Profil aussehen, aber keines sind.
  const IG_KEIN_PROFIL = new Set(['reels', 'explore', 'direct', 'stories', 'accounts',
    'p', 'reel', 'tv', 'about', 'legal', 'privacy', 'terms', 'your_activity']);

  // Die geoeffnete Unterhaltung auf instagram.com nennt den Handle — exakt, in
  // der Adresse des Profillinks im Gespraechskopf. Das ist der Schluessel, den
  // die Liste nicht hergibt: dort steht nur der Anzeigename, und „Anja" passt
  // auf zu viele.
  //
  // Vom eigenen Konto unterscheidet er sich zuverlaessig daran, dass er Text
  // traegt. Die Links in der linken Leiste sind reine Symbole ohne Beschriftung.
  // Am 13.10.2026 nachgemessen:
  //     /tzampasfood/  x=12   kein Text        ← eigenes Konto
  //     /hey.mira/     x=488  „Anja\nhey.mira" ← das Gegenueber
  // Das eigene Konto haengt in der Navigationsleiste und taucht damit in jeder
  // Unterhaltung als Profillink auf. Ohne es zu kennen, ist nicht zu
  // entscheiden, welcher der Links das Gegenueber ist.
  const IG_SELBST = 'ig:selbst:v1';
  const IG_ENTGIFTET = 'ig:entgiftet:v1';
  const eigenerHandle = () => String(GM_getValue(IG_SELBST, '') || '');

  // Alle Profillinks der Seite, nach Handle gebuendelt, mit Anzahl und Text.
  function igProfilLinks() {
    const nach = new Map();
    for (const a of document.querySelectorAll('a[href^="/"]')) {
      const href = String(a.getAttribute('href') || '');
      // Mit *und ohne* Schraegstrich am Ende. In Partner-Unterhaltungen laesst
      // Instagram ihn weg — genau daran ist der Leser bis 7.6 gescheitert und
      // hat dort nie einen Handle gefunden.
      if (!/^\/[A-Za-z0-9._]{2,30}\/?$/.test(href)) continue;
      const name = href.replace(/^\//, '').replace(/\/$/, '').toLowerCase();
      if (IG_KEIN_PROFIL.has(name) || !HANDLE_MUSTER.test(name)) continue;
      const alt = nach.get(name) || { anker: 0, titel: '', leiste: false };
      alt.anker += 1;
      if (!alt.titel) {
        const zeilen = String(a.innerText || '').split('\n').map((z) => z.trim()).filter(Boolean);
        alt.titel = zeilen[0] || '';
      }
      if (!alt.leiste) alt.leiste = inNavigationsleiste(a);
      nach.set(name, alt);
    }
    return nach;
  }

  // Steckt dieser Profillink in der Navigationsleiste? Dann gehoert er zum
  // eigenen Konto, nicht zum Gegenueber.
  //
  // Erkennbar daran, dass er sich einen *nahen* Vorfahren mit „Entdecken" oder
  // „Reels" teilt — die stehen in derselben Leiste. Am 19.10.2026 gemessen:
  // das eigene Konto findet sie ab Ebene 4, der Gegenueber-Link nicht einmal
  // in zwoelf Ebenen. Strukturell und ohne Sprachabhaengigkeit.
  //
  // Das ersetzt die Zaehlheuristik aus 7.7, und zwar nach Schaden: dort galt
  // „bleibt genau ein Kandidat uebrig, nimm ihn". In Partner-Unterhaltungen
  // ohne Profillink des Gegenuebers blieb nur die Navigationsleiste uebrig —
  // und so bekamen vier Creator-Tasks „tzampasfood" als Handle.
  function inNavigationsleiste(a) {
    let el = a.parentElement;
    for (let i = 0; i < 6 && el; i++) {
      // Nicht bis zum Seitenkoerper hoch: der enthaelt die Leiste immer, und
      // dann laege jeder Link „in der Leiste".
      if (el === document.body || el === document.documentElement) return false;
      if (el.querySelector('a[href="/explore/"], a[href="/reels/"]')) return true;
      el = el.parentElement;
    }
    return false;
  }

  // Auf der Liste selbst steht nur ein Profil: das eigene. Am 15.10.2026
  // gemessen — auf /direct/inbox/ war `tzampasfood` der einzige Treffer.
  // Einmal gesehen, ist es dauerhaft bekannt. Bei mehr als einem Treffer wird
  // nichts gelernt: im Partner-Ordner steht rechts ein Vorschlagskasten mit
  // fremden Handles, und die gehoeren zu niemandem aus der Liste.
  function eigenesKontoLernen() {
    if (!isIG()) return;
    // Ueber die Navigationsleiste, nicht mehr ueber „auf der Liste steht nur
    // ein Profil". Das greift auch in einer geoeffneten Unterhaltung und ist
    // unabhaengig davon, was sonst noch auf der Seite verlinkt ist — im
    // Partner-Ordner steht rechts ein Vorschlagskasten mit fremden Handles.
    for (const [name, daten] of igProfilLinks()) {
      if (!daten.leiste) continue;
      if (eigenerHandle() !== name) GM_setValue(IG_SELBST, name);
      handlesEntgiften();
      return;
    }
  }

  // Einmalige Bereinigung nach dem Fehler aus 7.7: Dort konnte das eigene
  // Konto als Handle eines Gegenuebers gespeichert werden. Solche Eintraege
  // sind nicht nur wertlos, sie verhindern aktiv, dass der richtige Handle
  // nachgetragen wird — handleBeschaffen() hoert bei bekanntem Handle auf zu
  // suchen. Laeuft einmal je Konto, danach nie wieder.
  function handlesEntgiften() {
    const selbst = eigenerHandle();
    if (!selbst || GM_getValue(IG_ENTGIFTET, '') === selbst) return;
    const alle = handles();
    let weg = 0;
    for (const eintrag of Object.values(alle)) {
      if (eintrag && eintrag.handle === selbst) {
        delete eintrag.handle;
        delete eintrag.quelle;
        weg += 1;
      }
    }
    if (weg) GM_setValue(CU_HANDLES, alle);
    GM_setValue(IG_ENTGIFTET, selbst);
    if (weg) toast(weg + ' falsch gelesene Handles entfernt — das war das eigene Konto.');
  }

  function igOffeneUnterhaltung() {
    const m = IG_OFFEN.exec(location.pathname);
    if (!m) return null;
    const nach = igProfilLinks();
    // Das eigene Konto faellt zweifach raus: strukturell ueber die
    // Navigationsleiste und zusaetzlich ueber den gelernten Handle. Zwei
    // Schranken fuer dieselbe Sache, weil eine davon im Oktober 2026 gefehlt
    // hat und vier Creator-Tasks „tzampasfood" als Handle bekamen.
    const selbst = eigenerHandle();
    if (selbst) nach.delete(selbst);
    for (const [name, daten] of [...nach]) if (daten.leiste) nach.delete(name);
    const kandidaten = [...nach.entries()];
    // Bleibt keiner uebrig, war das Gegenueber auf dieser Seite nicht
    // verlinkt. Das kommt in Partner-Unterhaltungen vor. Dann gibt es hier
    // nichts zu holen — und *nichts* ist das richtige Ergebnis, nicht das
    // eigene Konto.
    if (kandidaten.length !== 1) return null;
    const [handle, daten] = kandidaten[0];
    // Gruppe 1 ist „partnerships", die Kennung steht in Gruppe 2.
    return { tid: m[2], handle, titel: daten.titel || handle };
  }

  // Das zuletzt gelesene Paar aus Kennung und Handle. Siehe karteStabil().
  let karteVorig = { tid: '', handle: '' };
  let karteNachprobe = null;
  // Eine halbe Sekunde. Der Takt des Kartenlesers liegt bei drei Sekunden; so
  // lange auf die Bestaetigung zu warten waere unnoetig, die Seite ist nach
  // einem Wechsel in Bruchteilen davon fertig.
  const KARTE_NACHPROBE = 500;

  // Erst beim zweiten gleichen Lesen uebernehmen.
  //
  // Die Kennung kommt aus der Adresszeile, der Handle aus den Profillinks der
  // Seite. Beim Wechsel der Unterhaltung aendert sich beides nicht im selben
  // Augenblick: fuer einen Moment stand die neue Kennung neben dem alten
  // Handle. Genau so kam am 10.11.2026 ein fremder Handle an eine Unterhaltung
  // und von dort in zwei Task-Namen. Zwei gleiche Lesungen schliessen das
  // Fenster.
  function karteStabil(tid, handle) {
    const stabil = karteVorig.tid === tid && karteVorig.handle === handle;
    karteVorig = { tid, handle };
    if (stabil) return true;
    if (!karteNachprobe) {
      karteNachprobe = setTimeout(() => { karteNachprobe = null; karteAuslesen(); }, KARTE_NACHPROBE);
    }
    return false;
  }

  // Ein Handle aus der Kontaktkarte gehoert in die Markerzeile, nicht nur in
  // den Seitenspeicher.
  //
  // Bis 9.1 zog allein der Namensauftrag nach, und der nahm seinen Wert aus
  // dem Seitenspeicher — ueber diesen Weg geriet ein fremder Handle in zwei
  // Task-Namen, waehrend die Markerzeile leer blieb. Der Auftrag 'handle'
  // setzt beides zusammen und prueft vorher auf Widerspruch. Vorhandene
  // Marker werden dabei nie ueberschrieben.
  function markerNachtragen(tid, handle) {
    const task = cuTasks[tid];
    if (task && handle && !task.handle) vormerken({ art: 'handle', tid, titel: '', wert: handle });
  }

  function karteAuslesen() {
    if (!isInbox()) return;
    if (isIG()) {
      eigenesKontoLernen();
      const offen = igOffeneUnterhaltung();
      if (!offen) { karteVorig = { tid: '', handle: '' }; return; }
      if (!karteStabil(offen.tid, offen.handle)) return;
      // Den Handle nur merken, wenn er neu ist — aber das Verknuepfen *immer*
      // versuchen. Vorher stand hier ein `return`, sobald der Handle schon
      // bekannt war. Damit wurde beim ersten Oeffnen zwar der Handle
      // gespeichert; schlug das Verknuepfen in diesem Moment fehl, etwa weil
      // die Task-Liste noch nicht geladen war, kam es nie wieder dazu. Die
      // Unterhaltung blieb dauerhaft unverbunden, und erneutes Oeffnen half
      // nicht — am 15.10.2026 an flo.auf.zeit aufgefallen.
      const vorhanden = handleVon(offen.tid);
      if (!vorhanden || vorhanden.handle !== offen.handle) {
        handleMerken(offen.tid, offen.handle, 'karte');
      }
      markerNachtragen(offen.tid, offen.handle);
      if (!cuTasks[offen.tid]) {
        const ziel = alleTasks().find((x) => !x.leiche
          && !(x.tids || []).includes(offen.tid) && handleVonTask(x) === offen.handle);
        if (ziel) vormerken({ art: 'verbinden-handle', tid: offen.tid, titel: offen.titel, taskId: ziel.taskId });
      }
      return;
    }
    const tid = offenerThread();
    if (!tid) { karteVorig = { tid: '', handle: '' }; return; }
    const vorhanden = handleVon(tid);
    if (vorhanden && vorhanden.quelle === 'karte') return;
    const h = handleAusKarte();
    if (!h) { karteVorig = { tid: '', handle: '' }; return; }
    // Dieselbe Bestaetigung wie auf instagram.com: die Kennung steht in der
    // Adresszeile, die Karte daneben im Dokument.
    if (!karteStabil(tid, h)) return;
    handleMerken(tid, h, 'karte');
    markerNachtragen(tid, h);
  }

  function beschreibungMarkt(handle, bildID) {
    const z = ['Instagram: [@' + handle + '](https://www.instagram.com/' + handle + '/)', ''];
    z.push('---', 'Im Creator Marketplace erfasst. Die folgende Zeile bitte nicht ändern.');
    if (bildID) z.push('igfu-bild: ' + bildID);
    return z.join('\n');
  }

  const threadAusText = (text) => (String(text || '').match(/igfu-thread:\s*([A-Za-z0-9_-]+)/) || [])[1] || '';
  // Dieselbe Person kann zwei Unterhaltungen haben — eine als Partner-Nachricht,
  // eine als normale DM. Beide gehoeren in denselben Task, also stehen dort auch
  // zwei Markerzeilen. Darum werden immer alle gelesen.
  // ClickUp gibt die Beschreibung nie so zurueck, wie sie geschrieben wurde.
  // Die gerenderte Fassung (description, text_content) hat Unterstriche als
  // Kursivschrift verschluckt, die markdown-Fassung hat sie escaped und
  // E-Mails in Linkklammern gesetzt. Beide Fassungen muessen vor dem Auslesen
  // zurueckgefuehrt werden, sonst lernt das Skript einen verstuemmelten Wert.
  //
  // Am 11.11.2026 gemeldet an „_mondkalb_", das als „mondkalb" im Marker stand
  // und die Unterhaltung deshalb nicht mehr fand. Weil seit 9.2 der Task-Name
  // dem Marker folgt, wandert so ein Schaden ausserdem in den Namen.
  const markerText = (text) => String(text || '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\\([\\`*_{}\[\]()#+\-.!~>])/g, '$1');
  // Beim Schreiben der Gegenweg: ein Unterstrich muss escaped sein, sonst
  // macht ClickUp daraus Kursivschrift und beim naechsten Lesen ist er weg.
  // Nur der Unterstrich — Handles bestehen laut HANDLE_MUSTER sonst nur aus
  // Buchstaben, Ziffern und Punkt, und ein escapter Punkt waere unnoetiger
  // Ballast in einer Zeile, die Josia auch von Hand liest.
  const markerWert = (wert) => String(wert == null ? '' : wert).replace(/_/g, '\\_');
  const threadsAusText = (text) => [...markerText(text)
    .matchAll(/igfu-thread:\s*([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  // Unterhaltungen auf instagram.com. Eigene Zeile, damit die Herkunft
  // eindeutig ist und nicht aus der Kennung geraten werden muss.
  const igsAusText = (text) => [...markerText(text)
    .matchAll(/igfu-ig:\s*([A-Za-z0-9_-]+)/g)].map((m) => m[1]);

  // Mittag als Uhrzeit, damit ein Datum nicht durch Zeitzonen auf den Vortag rutscht
  function msVonIso(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
    const [j, m, t] = iso.split('-').map(Number);
    return new Date(j, m - 1, t, 12, 0, 0, 0).getTime();
  }
  function isoVonMs(ms) {
    if (!ms) return '';
    const d = new Date(Number(ms));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  const tagePlus = (iso, n) => {
    const ms = msVonIso(iso);
    return ms ? isoVonMs(ms + n * 86400000) : '';
  };
  // Zaehlt ab dem Tag nach dem Stichtag und ueberspringt Samstag und Sonntag.
  // Feiertage bleiben unberuecksichtigt.
  function wochentagePlus(iso, n) {
    const ms = msVonIso(iso);
    if (!ms) return '';
    const d = new Date(ms);
    let offen = n;
    while (offen > 0) {
      d.setDate(d.getDate() + 1);
      const wt = d.getDay();
      if (wt !== 0 && wt !== 6) offen -= 1;
    }
    return isoVonMs(d.getTime());
  }

  // Nachfass-Frist. Zwei Regeln, es gilt die spaetere:
  //   14 Tage nach der letzten Nachricht oder Reaktion des Creators
  //   10 Wochentage nach dem Versand der Ware, sofern einer bekannt ist
  //
  // Die spaetere zu nehmen ist nicht nur sinnvoll, sondern noetig: das
  // Startdatum traegt bei uns das Datum der letzten Nachricht, und ClickUp
  // lehnt ein Startdatum nach dem Faelligkeitsdatum ab. Eine reine
  // Versandfrist lag bei laufenden Unterhaltungen irgendwann davor, und dann
  // scheiterte jedes weitere Schreiben mit Fehler 400.
  function fristFuer(task, letzteIso) {
    const kandidaten = [];
    const nachNachricht = tagePlus(letzteIso, 14);
    if (nachNachricht) kandidaten.push(nachNachricht);
    if (task && task.ware) {
      const nachVersand = wochentagePlus(task.ware, 10);
      if (nachVersand) kandidaten.push(nachVersand);
    }
    kandidaten.sort();
    return kandidaten.length ? kandidaten[kandidaten.length - 1] : '';
  }

  // Der Token wird pro Anfrage frisch gelesen und nirgends zwischengespeichert.
  //
  // cuSenden schickt wirklich. Davor sitzt cuRequest, und dort sitzt die
  // Endstatus-Schranke — alles, was nach ClickUp geht, nimmt diesen Weg.
  function cuSenden(methode, pfad, rumpf) {
    return new Promise((erfuellen, ablehnen) => {
      const token = String(GM_getValue(CU_TOKEN, '') || '').trim();
      if (!token) return ablehnen(Object.assign(new Error('Kein ClickUp-Token hinterlegt.'), { blockierend: true }));
      if (typeof GM_xmlhttpRequest !== 'function') {
        return ablehnen(new Error('GM_xmlhttpRequest steht nicht bereit. Skript neu installieren.'));
      }
      // wiederholbar: geht von allein wieder. blockierend: Josia muss etwas tun,
      // der Auftrag bleibt so lange in der Warteschlange stehen. Ohne beides gilt
      // der einzelne Auftrag als endgültig gescheitert und wird verworfen, damit
      // er die Warteschlange nicht dauerhaft verstopft.
      // ClickUp legt den Grund in das Feld err. Ohne den steht man bei einem 400
      // voellig im Dunkeln, das hat schon einmal eine lange Suche gekostet.
      let grund = '';
      const fehler = (text, art) => ablehnen(Object.assign(new Error(text + grund), {
        wiederholbar: art === 'wiederholbar',
        blockierend: art === 'blockierend',
      }));
      GM_xmlhttpRequest({
        method: methode,
        url: 'https://api.clickup.com/api/v2' + pfad,
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        data: rumpf ? JSON.stringify(rumpf) : undefined,
        timeout: 20000,
        onload: (a) => {
          if (a.status < 200 || a.status >= 300) {
            try {
              const k = JSON.parse(a.responseText || '{}');
              if (k && k.err) grund = ' (' + k.err + ')';
            } catch (e) { /* kein lesbarer Grund, dann eben ohne */ }
          }
          if (a.status === 401 || a.status === 403) {
            return fehler('Der Token wird abgelehnt. Änderungen bleiben gespeichert, bis er stimmt.', 'blockierend');
          }
          if (a.status === 429) return fehler('Limit erreicht, ich versuche es gleich erneut.', 'wiederholbar');
          if (a.status >= 500) return fehler('ClickUp antwortet gerade nicht.', 'wiederholbar');
          if (a.status < 200 || a.status >= 300) return fehler('ClickUp meldet Fehler ' + a.status + '.');
          try { erfuellen(a.responseText ? JSON.parse(a.responseText) : {}); }
          catch (e) { fehler('Antwort von ClickUp war nicht lesbar.'); }
        },
        onerror: () => fehler('Keine Verbindung zu ClickUp.', 'wiederholbar'),
        ontimeout: () => fehler('ClickUp hat zu lange gebraucht.', 'wiederholbar'),
      });
    });
  }

  // ---------- Die Endstatus-Schranke ----------
  // Steht ein Task auf „abgesagt", „ignore", „keine antwort" oder „beendet",
  // darf keine Automatik seinen Status mehr anfassen. Nur Josia von Hand.
  // Dasselbe gilt fuer die Leiter: zurueck geht es nur von Hand. Beides ist
  // dieselbe Frage — „darf diese Automatik hier schreiben?" —, deshalb
  // beantwortet sie `darfSetzen` an einer einzigen Stelle.
  //
  // Bis 9.5 stand diese Regel ausschliesslich bei den Aufrufern, als
  // `darfSetzen(t.status, ziel)`. Das hat aus zwei Gruenden nicht gehalten:
  //
  //   1. `t.status` ist der *Spiegel*, nicht ClickUp. Der Spiegel liegt im
  //      GM-Speicher, ueberlebt das Neuladen und wird nur alle zwei Minuten
  //      erneuert — waehrend `cuLaeuft` gar nicht. Am 13.11.2026 im Pruefstand
  //      nachgestellt: im Spiegel stand noch „recherchiert", in ClickUp hatte
  //      Josia laengst „ignore" gesetzt. Der Auftrag „verbinden" lief gegen den
  //      alten Stand, `darfSetzen` sagte ja, und der Task stand wieder auf
  //      „angeschrieben". Das ist der Fall, den Josia mehrfach gemeldet hat:
  //      der UpPromote-Abgleich war es nicht, der prueft seit 3.4 richtig.
  //   2. Jede neue Automatik muss von sich aus daran denken. Verstreute `if`
  //      sind verstreute Gelegenheiten, es zu vergessen.
  //
  // Deshalb sitzt die Schranke jetzt in cuRequest — da kommt jeder
  // Schreibzugriff ohnehin durch — und sie fragt ClickUp selbst, nicht den
  // Spiegel. Vorbei kommt nur, wer ausdruecklich `{ vonHand: true }` mitgibt.
  // Eine neue Automatik gibt das nicht mit und ist damit abgesichert, ohne
  // dass jemand daran denken muss.
  const taskIdAusPfad = (pfad) => {
    const m = String(pfad || '').match(/^\/task\/([^/?]+)/);
    return m ? m[1] : '';
  };
  const istEndstatus = (s) => STATUS_ENDE.includes(String(s || '').toLowerCase().trim());
  // Wie lange die Antwort auf „welcher Status steht jetzt in ClickUp" gilt.
  // Im Aktualisieren-Lauf fassen UpPromote-Abgleich und Content-Lauf denselben
  // Task kurz hintereinander an; ohne dieses Gedaechtnis waere das jedes Mal
  // ein eigener Lesezugriff. Fuenf Sekunden sind kurz genug, um Josias Hand
  // nicht zu verpassen — und immer noch frischer als der Spiegel, der zwei
  // Minuten alt sein darf.
  const STATUS_FRISCH = 5000;
  const statusGedaechtnis = new Map();

  // Der Status, der *jetzt* in ClickUp steht. Zieht den Spiegel gleich nach:
  // sonst merkt scanRows denselben Auftrag sofort wieder vor, abarbeiten ruft
  // scanRows auf, und das dreht im Kreis — dieselbe Falle wie beim Startdatum
  // am 06.10.2026, siehe vormerken().
  async function statusJetzt(task) {
    const taskId = String((task && task.taskId) || task || '');
    if (!taskId) return '';
    const gemerkt = statusGedaechtnis.get(taskId);
    if (gemerkt && gemerkt.zeit > Date.now() - STATUS_FRISCH) return gemerkt.status;
    const voll = await cuSenden('GET', '/task/' + taskId);
    const status = String((voll && voll.status && voll.status.status) || '').toLowerCase().trim();
    statusGedaechtnis.set(taskId, { status, zeit: Date.now() });
    if (status) {
      const farbe = (voll && voll.status && voll.status.color) || '';
      // Jede Kopie, nicht nur die erste. cuTasksLaden legt je Task ein Objekt
      // an und traegt dasselbe in alle Register ein — nach einem Neuladen aber
      // nicht mehr: GM_setValue serialisiert, und aus dem einen Objekt werden
      // beim Lesen mehrere. Nur eine zu berichtigen hiesse, die anderen
      // behalten den alten Status.
      let geaendert = false;
      const register = Object.values(cuTasks).concat(Object.values(cuBilder),
        Object.values(cuNutzer), cuOhneThread);
      for (const t of register) {
        if (!t || t.taskId !== taskId) continue;
        if (String(t.status || '').toLowerCase().trim() === status) continue;
        t.status = status;
        if (farbe) t.farbe = farbe;
        geaendert = true;
      }
      if (geaendert) cuSpeichern();
    }
    return status;
  }

  async function cuRequest(methode, pfad, rumpf, optionen) {
    const setztStatus = methode === 'PUT' && !!rumpf && rumpf.status !== undefined;
    const taskId = setztStatus ? taskIdAusPfad(pfad) : '';
    if (setztStatus && !(optionen && optionen.vonHand) && taskId) {
      const jetzt = await statusJetzt(taskId);
      if (!darfSetzen(jetzt, rumpf.status)) {
        // Weder „wiederholbar" noch „blockierend": der Auftrag ist nicht
        // gescheitert, er ist unerwuenscht. abarbeiten() verwirft ihn damit,
        // statt ihn stehen zu lassen oder zu wiederholen.
        //
        // Geprueft wird die ganze Regel, nicht nur der Endstatus: die Leiter
        // hing an derselben unzuverlaessigen Quelle. Mit einem Spiegel auf
        // „angeschrieben" und ClickUp auf „hat sales" hat der Abgleich den
        // Task zwei Stufen zurueckgezogen — „nur nach vorn" galt nur gegenueber
        // dem Spiegel.
        const ende = istEndstatus(jetzt);
        throw Object.assign(new Error(ende
          ? '„' + jetzt + '" ist ein Endstatus. Daran ändert keine Automatik etwas, nur du von Hand.'
          : '„' + jetzt + '" steht in ClickUp schon weiter als „' + rumpf.status + '".'),
        { schranke: true, endstatus: ende });
      }
    }
    const antwort = await cuSenden(methode, pfad, rumpf);
    // Was gerade geschrieben wurde, ist ab jetzt der Stand. Ohne diese Zeile
    // antwortete das Gedaechtnis fuenf Sekunden lang mit dem alten Status —
    // auch dann, wenn Josia von Hand gerade auf „ignore" gestellt hat.
    if (setztStatus && taskId) {
      statusGedaechtnis.set(taskId,
        { status: String(rumpf.status || '').toLowerCase().trim(), zeit: Date.now() });
    }
    return antwort;
  }

  function upRequest(pfad) {
    return new Promise((erfuellen, ablehnen) => {
      const token = upToken();
      if (!token) return ablehnen(Object.assign(new Error('Kein UpPromote-Token hinterlegt.'), { blockierend: true }));
      let grund = '';
      const fehler = (text, art) => ablehnen(Object.assign(new Error(text + grund), {
        wiederholbar: art === 'wiederholbar', blockierend: art === 'blockierend',
      }));
      GM_xmlhttpRequest({
        method: 'GET',
        url: 'https://aff-api.uppromote.com/api/v2' + pfad,
        headers: { Authorization: token, Accept: 'application/json', 'Content-Type': 'application/json' },
        timeout: 20000,
        onload: (a) => {
          if (a.status < 200 || a.status >= 300) {
            try { const k = JSON.parse(a.responseText || '{}'); if (k && (k.message || k.error)) grund = ' (' + (k.message || k.error) + ')'; }
            catch (e) { /* ohne Grund weiter */ }
          }
          if (a.status === 401 || a.status === 403) return fehler('UpPromote lehnt den Token ab.', 'blockierend');
          if (a.status === 429) return fehler('UpPromote-Limit erreicht.', 'wiederholbar');
          if (a.status >= 500) return fehler('UpPromote antwortet gerade nicht.', 'wiederholbar');
          if (a.status < 200 || a.status >= 300) return fehler('UpPromote meldet Fehler ' + a.status + '.');
          try { erfuellen(a.responseText ? JSON.parse(a.responseText) : {}); }
          catch (e) { fehler('Antwort von UpPromote war nicht lesbar.'); }
        },
        onerror: () => fehler('Keine Verbindung zu UpPromote.', 'wiederholbar'),
        ontimeout: () => fehler('UpPromote hat zu lange gebraucht.', 'wiederholbar'),
      });
    });
  }

  // Aus „https://instagram.com/handle/", „@handle" oder „handle" wird „handle"
  function handleAusFeld(wert) {
    let t = String(wert || '').trim();
    if (!t) return '';
    const m = t.match(/instagram\.com\/([^/?#]+)/i);
    if (m) t = m[1];
    t = t.replace(/^@/, '').replace(/\/+$/, '').trim().toLowerCase();
    return HANDLE_MUSTER.test(t) ? t : '';
  }

  // Zwei Felder, getrennt beschriftet: internal_note ist, was ihr ueber den
  // Affiliate notiert habt, personal_detail was er selbst angegeben hat.
  function notizAusAffiliate(a) {
    const teile = [];
    const intern = String((a && a.internal_note) || '').trim();
    const selbst = String((a && a.personal_detail) || '').trim();
    if (intern) teile.push('Notiz aus UpPromote:\n' + intern);
    if (selbst) teile.push('Angaben des Affiliates:\n' + selbst);
    return teile.join('\n\n');
  }

  function handleAusAffiliate(a) {
    const kandidaten = [a.instagram, a.instagram_url, a.social_instagram];
    for (const f of (a.custom_fields || [])) {
      if (!f) continue;
      const name = String(f.name || f.label || f.key || '').toLowerCase();
      if (name.includes('instagram') || name.includes('handle')) kandidaten.push(f.value);
    }
    for (const k of kandidaten) { const h = handleAusFeld(k); if (h) return h; }
    return '';
  }

  // melden(text) zeigt den Fortschritt an. Ohne das sieht ein langer Lauf aus
  // wie ein Haenger, genau so ist es am 30.09. passiert.
  //
  // Die Schleife bricht ab, sobald eine Seite dieselben Eintraege liefert wie die
  // vorige. Liefert UpPromote den Parameter page nicht aus, kaeme sonst immer
  // wieder dieselbe erste Seite und die Schleife liefe bis zum Seitenlimit,
  // bei 20 Seiten und 20 Sekunden Zeitlimit ueber sechs Minuten lang.
  async function upAktive(melden) {
    const gefunden = {};
    let vorige = '';
    for (let seite = 1; seite <= UP_MAX_SEITEN; seite++) {
      if (melden) melden('Frage UpPromote ab, Seite ' + seite + ' \u2026');
      const d = await upRequest('/affiliates?status=active&per_page=100&page=' + seite);
      const liste = d.data || d.affiliates || (Array.isArray(d) ? d : []);
      if (!liste.length) break;
      const kennung = liste.map((a) => (a && (a.id || a.email)) || '').join(',');
      if (kennung === vorige) break;
      vorige = kennung;
      for (const a of liste) {
        const h = handleAusAffiliate(a);
        if (!h) continue;
        // Alles ausser „denied" zaehlt als Verkauf. Die Betraege stehen schon in
        // dieser Antwort, das kostet keine zusaetzliche Anfrage.
        const umsatz = ['approved_amount', 'pending_amount', 'paid_amount']
          .reduce((summe, feld) => summe + (parseFloat(a[feld]) || 0), 0);
        // Dieselbe Person kann in zwei Programmen stehen. Seit das
        // Ambassador-Programm mitgelesen wird, ist das keine Ausnahme mehr.
        // Die Programme sammeln sich deshalb, und die Betraege werden addiert:
        // „hat Umsatz" ist eine Frage an die Person, nicht an ein einzelnes
        // Programm. Bis 9.0 gewann hier schlicht der letzte Eintrag.
        const vorig = gefunden[h];
        gefunden[h] = {
          name: [a.first_name, a.last_name].filter(Boolean).join(' '),
          email: String(a.email || '').trim().toLowerCase(),
          notiz: notizAusAffiliate(a),
          programme: (vorig ? vorig.programme : []).concat(String(a.program_name || '').trim()),
          umsatz: (vorig ? vorig.umsatz : 0) + umsatz,
        };
      }
      if (liste.length < 100) break;
    }
    return gefunden;
  }

  // In welcher Welt eine Kennung adressiert wird: auf instagram.com oder im
  // alten Postfach der Business Suite. Nicht geraten, sondern aus der
  // Markerzeile, in der sie steht — igfu-ig oder igfu-thread.
  //
  // Die Form der Kennung sagt es nicht. Am 10.11.2026 nachgemessen: normale
  // DMs lagen mit 15 und mit 17 Stellen vor, eine Partner-Kennung mit 16,
  // eine Business-Suite-Kennung mit 39. Eine Laengenregel hat hier schon
  // einmal Schaden angerichtet, siehe postfachLink().
  const weltVon = (task, tid) => {
    if (!task || !tid) return '';
    if ((task.tidsIG || []).includes(tid)) return 'ig';
    if ((task.tidsBS || []).includes(tid)) return 'bs';
    return '';
  };

  // Das Handle eines Tasks steht im Namen vor dem Gedankenstrich, sonst ist der
  // ganze Name das Handle.
  // Markerzeile schlaegt Name. Der Name bleibt die Anzeige, der Marker ist der
  // Schluessel.
  function handleVonTask(task) {
    if (!task) return '';
    return task.handle || handleAusTaskname(task.titel);
  }

  function handleAusTaskname(name) {
    const n = String(name || '').trim();
    const m = n.match(/^([a-z0-9._]{2,30})\s+—\s+/);
    if (m) return m[1].toLowerCase();
    // Besteht der Name nur aus einem Wort, ist er nur dann ein Handle, wenn er
    // auch so geschrieben ist — also bereits klein. „stadtpedal" und
    // „hansk.stelz" sind Handles, „Timo" und „Sophie" sind Vornamen.
    //
    // Entscheidend ist, dass hier der unveraenderte Name geprueft wird. Vorher
    // stand hier n.toLowerCase(), und damit wurde aus jedem einwortigen
    // Anzeigenamen ein Handle. Solche Tasks galten als versorgt, obwohl der
    // Handle geraten war, und fielen aus der Luecken-Erkennung heraus.
    return HANDLE_MUSTER.test(n) ? n : '';
  }

  // Traegt die E-Mail als Markerzeile nach, damit eine Shopify-Geschenkbestellung
  // spaeter diesem Task zugeordnet werden kann. Ergaenzt nur, ersetzt nie, damit
  // eigene Notizen in der Beschreibung erhalten bleiben.
  // Wie markerEintragen, ersetzt aber eine vorhandene Zeile. Fuer Werte, die
  // sich aendern duerfen.
  async function markerSetzen(task, feld, wert) {
    const voll = await cuRequest('GET', '/task/' + task.taskId + '?include_markdown_description=true');
    const bisher = voll.markdown_description || voll.description || '';
    const muster = new RegExp('^' + feld + ':.*$', 'mi');
    const neu = muster.test(bisher)
      ? bisher.replace(muster, feld + ': ' + markerWert(wert))
      : bisher.replace(/\s*$/, '') + '\n' + feld + ': ' + markerWert(wert);
    await cuRequest('PUT', '/task/' + task.taskId, { markdown_description: neu });
  }

  async function markerEintragen(task, feld, wert) {
    const voll = await cuRequest('GET', '/task/' + task.taskId + '?include_markdown_description=true');
    const bisher = voll.markdown_description || voll.description || '';
    if (new RegExp(feld + ':\\s*\\S').test(bisher)) return false;
    await cuRequest('PUT', '/task/' + task.taskId, {
      markdown_description: bisher.replace(/\s*$/, '') + '\n' + feld + ': ' + markerWert(wert),
    });
    return true;
  }

  // Traegt die Notiz als Kommentar nach, aber nur einmal je Fassung. Aendert
  // sie sich in UpPromote, kommt ein neuer Kommentar dazu und der alte bleibt
  // stehen — ein Verlauf ist hier nuetzlicher als stilles Ueberschreiben.
  async function notizUebertragen(task, notiz) {
    const text = String(notiz || '').trim();
    if (!text) return false;
    const pruef = kurzHash(text);
    if (task.notiz === pruef) return false;
    await cuRequest('POST', '/task/' + task.taskId + '/comment', {
      comment_text: text, notify_all: false,
    });
    await markerSetzen(task, 'igfu-notiz', pruef);
    task.notiz = pruef;
    return true;
  }

  async function mailEintragen(task, mail) {
    const geschrieben = await markerEintragen(task, 'igfu-mail', mail);
    task.mail = mail;
    return geschrieben;
  }

  // Zwei Dinge, die sonst stillschweigend durchfallen:
  //   1. Ist der Handle nur im Namen, wird er als Markerzeile nachgetragen.
  //   2. Fehlt er ganz, bekommt der Task den Tag „handle-fehlt".
  // Ohne Handle ist ein Task fuer saemtliche Automatiken unsichtbar — Content,
  // UpPromote, Sales, E-Mail-Bruecke, Warensendung, Frist. Am 02.10.2026 waren
  // das 17 von rund 54 Tasks, und gemerkt hat es niemand, weil jede Automatik
  // einfach uebersprungen hat, was sie nicht zuordnen konnte.
  async function handleLuecken() {
    if (!cuEingerichtet() || cuLaeuft) return { marker: 0, fehlt: 0 };
    cuLaeuft = true;
    let marker = 0;
    let fehlt = 0;
    try {
      await cuTasksLaden();
      for (const t of alleTasks()) {
        // Abgesagt, keine Antwort, beendet: dort interessiert kein Handle mehr.
        if (STATUS_ENDE.includes(String(t.status || '').toLowerCase())) continue;
        if (t.leiche) continue;
        const h = handleVonTask(t);
        if (h && !t.handle) {
          await markerEintragen(t, 'igfu-handle', h);
          t.handle = h;
          marker += 1;
        }
        if (!h && !t.ohneHandle) {
          await cuTagSetzen(t.taskId, CU_TAG_OHNE_HANDLE, ROT, true);
          t.ohneHandle = true;
          fehlt += 1;
        } else if (h && t.ohneHandle) {
          await cuTagSetzen(t.taskId, CU_TAG_OHNE_HANDLE, ROT, false);
          t.ohneHandle = false;
        }
      }
      cuSpeichern();
    } catch (e) {
      toast('Handles: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
    return { marker, fehlt };
  }

  // Das Onboarding-Datum. UpPromote benennt es je nach Konto unterschiedlich,
  // deshalb werden mehrere Felder der Reihe nach probiert und das erste
  // genommen, das sich als Datum lesen laesst. Findet sich keines, bleibt es
  // leer — dann bekommt der Task eben keine Frist statt einer erfundenen.
  const DATUM_FELDER = ['approved_at', 'created_at', 'joined_at', 'registered_at',
    'approved_date', 'created', 'date_created'];
  function datumAusAffiliate(a) {
    for (const feld of DATUM_FELDER) {
      const roh = a && a[feld];
      if (!roh) continue;
      const d = new Date(typeof roh === 'number' && roh < 1e12 ? roh * 1000 : roh);
      if (!isNaN(d.getTime()) && d.getFullYear() > 2000) return isoVonMs(d.getTime());
    }
    return '';
  }

  // Wie upAktive, aber mit allem, was der Import braucht, und ohne die
  // Beschraenkung auf Affiliates mit Handle.
  async function upAktiveVoll(melden) {
    const raus = [];
    let vorige = '';
    for (let seite = 1; seite <= UP_MAX_SEITEN; seite++) {
      if (melden) melden('Frage UpPromote ab, Seite ' + seite + ' \u2026');
      const d = await upRequest('/affiliates?status=active&per_page=100&page=' + seite);
      const liste = d.data || d.affiliates || (Array.isArray(d) ? d : []);
      if (!liste.length) break;
      const kennung = liste.map((a) => (a && (a.id || a.email)) || '').join(',');
      if (kennung === vorige) break;
      vorige = kennung;
      for (const a of liste) {
        raus.push({
          handle: handleAusAffiliate(a),
          email: String(a.email || '').trim().toLowerCase(),
          name: [a.first_name, a.last_name].filter(Boolean).join(' ').trim(),
          programm: String(a.program_name || '').trim(),
          notiz: notizAusAffiliate(a),
          seit: datumAusAffiliate(a),
          umsatz: ['approved_amount', 'pending_amount', 'paid_amount']
            .reduce((summe, feld) => summe + (parseFloat(a[feld]) || 0), 0),
        });
      }
      if (liste.length < 100) break;
    }
    return raus;
  }

  // Zu einem Handle die Unterhaltung finden, sofern das Skript ihr schon einmal
  // begegnet ist. Metas Thread-ID laesst sich nicht aus dem Handle berechnen,
  // sie muss nachgeschlagen werden.
  function threadZuHandle(h) {
    if (!h) return '';
    const alle = handles();
    for (const tid of Object.keys(alle)) {
      if (alle[tid] && alle[tid].handle === h) return tid;
    }
    return '';
  }

  async function importAnlegen(a) {
    const tid = threadZuHandle(a.handle);
    const z = [];
    const igJetzt = isIG();
    if (tid) {
      z.push('[Unterhaltung ' + (igJetzt ? 'auf Instagram' : 'im Postfach') + ' öffnen]('
        + postfachLink(tid, igJetzt) + ')', '');
    }
    if (a.handle) {
      z.push('[Auf Instagram anschreiben](' + anschreibLink(a.handle) + ')', '');
      z.push('Instagram: [@' + a.handle + '](https://www.instagram.com/' + a.handle + '/)', '');
    }
    z.push('---', 'Aus UpPromote übernommen. Die folgenden Zeilen bitte nicht ändern.');
    if (tid) z.push((igJetzt ? 'igfu-ig: ' : 'igfu-thread: ') + tid);
    if (a.handle) z.push('igfu-handle: ' + markerWert(a.handle));
    if (a.email) z.push('igfu-mail: ' + markerWert(a.email));
    const t = await cuRequest('POST', '/list/' + encodeURIComponent(cuListe()) + '/task', {
      name: taskName(a.handle, a.name || a.email || 'Unbekannt'),
      status: a.umsatz > 0 ? CU_STATUS_SALES : CU_STATUS_ONBOARD,
      markdown_description: z.join('\n'),
    });
    const angelegt = taskAufbereiten(t);
    angelegt.tid = tid;
    angelegt.handle = a.handle;
    angelegt.mail = a.email;
    if (tid) cuTasks[tid] = angelegt; else cuOhneThread.push(angelegt);
    if (!a.handle) {
      await cuTagSetzen(angelegt.taskId, CU_TAG_OHNE_HANDLE, ROT, true);
      angelegt.ohneHandle = true;
    }
    // Der Tag, der aus dem Programm folgt. Er ist der einzige Hinweis darauf,
    // aus welchem Programm ein Datensatz stammt — in der Beschreibung steht
    // das Programm nicht, und es waere dort auch nur eine Momentaufnahme.
    const progTag = upProgrammTag(a.programm);
    if (progTag) {
      await cuTagSetzen(angelegt.taskId, progTag, VIOLETT, true);
      angelegt.tags = (angelegt.tags || []).concat(progTag);
    }
    await notizUebertragen(angelegt, a.notiz);
    return angelegt;
  }

  // Erster Aufruf zaehlt nur, zweiter legt an. Bei dieser Menge will man vorher
  // sehen, was passiert.
  let importVorschau = null;
  // Wie viele aktive Affiliates noch keinen Task haben.
  //
  // Der Import kann das nur sagen, wenn jemand ihn anstoesst — und genau das
  // tat ein halbes Jahr niemand. Im November 2026 fehlten dadurch 20 aktive
  // Affiliates im CRM; aufgefallen ist es erst, als eine davon sich selbst
  // gemeldet hat. Also steht die Zahl jetzt dauerhaft im Panel, mit dem Datum
  // ihrer Messung, und sie frischt im Hintergrund nach.
  const UP_LUECKE = 'uppromote:luecke:v1';
  const UP_LUECKE_FRISCH = 43200000;   // zwoelf Stunden
  const lueckeStand = () => {
    const x = GM_getValue(UP_LUECKE, null);
    return x && typeof x.anzahl === 'number' ? x : null;
  };
  const lueckeMerken = (anzahl, ohneHandle) => {
    GM_setValue(UP_LUECKE, { stand: Date.now(), anzahl, ohneHandle: ohneHandle || 0 });
  };
  const lueckeVeraltet = () => {
    const x = lueckeStand();
    return !x || Number(x.stand || 0) < Date.now() - UP_LUECKE_FRISCH;
  };

  // Die Gegenrichtung zur Luecke: Tasks, die beim Zuordnen gar nicht
  // mitgezaehlt werden koennen, weil sie weder Handle noch Mailadresse tragen.
  // Der Import sieht sie nicht — gleich auf welchem Status sie stehen — und
  // legt die Person ein zweites Mal an. Fuer Josia sieht das aus, als waere ein
  // abgeschlossener Task „wieder herausgeholt" worden, obwohl der alte
  // unveraendert auf „ignore" steht. Am 13.11.2026 im Pruefstand nachgemessen:
  // „Mara Kell" auf „ignore", dazu ein aktiver Affiliate „marakell.runs" —
  // und der Import erzeugt einen zweiten Task.
  //
  // Ueber den Namen zuzuordnen loest das *nicht*; das ist seit 7.5 bewusst
  // abgeschafft, siehe handleAusTaskname. Was bleibt, ist Sichtbarkeit: die
  // Zahl nennen und die Faelle zeigen, damit jemand Handle oder Mail nachtraegt.
  function ohneSchluessel() {
    return alleTasks().filter((t) => !handleVonTask(t) && !t.mail);
  }

  // Davon die, die in keiner anderen Liste des Panels auftauchen: „Handles
  // nachtragen" laesst Endstatus und Karteileichen bewusst aus — und genau
  // dort richtet die Luecke den Schaden an. Ein karteileiche-Tag allein hilft
  // uebrigens nicht: auch eine Leiche haelt den Affiliate nur zurueck, wenn sie
  // einen Handle oder eine Mail traegt.
  function ohneSchluesselStill() {
    return ohneSchluessel()
      .filter((t) => t.leiche
        || STATUS_ENDE.includes(String(t.status || '').toLowerCase().trim()))
      .sort((a, b) => String(a.titel || '').localeCompare(String(b.titel || '')));
  }

  // Die Affiliates aus den gelesenen Programmen, die im CRM fehlen. Zugeordnet
  // ueber Handle *und* Mailadresse, und Karteileichen zaehlen als vergeben —
  // ein in UpPromote geloeschter Datensatz kommt beim Import sonst zurueck.
  function importLuecke(alle) {
    const imProgramm = alle.filter((a) => upProgramm(a.programm));
    const handlesDa = new Set();
    const mailsDa = new Set();
    for (const t of alleTasks()) {
      const h = handleVonTask(t);
      if (h) handlesDa.add(h);
      if (t.mail) mailsDa.add(t.mail);
    }
    const neu = imProgramm.filter((a) => !(a.handle && handlesDa.has(a.handle))
      && !(a.email && mailsDa.has(a.email)));
    return {
      imProgramm,
      neu,
      ohneHandle: neu.filter((a) => !a.handle).length,
      // Nicht Teil der Luecke, sondern ihre Ursache: so viele Tasks kann der
      // Abgleich oben gar nicht sehen.
      unsichtbar: ohneSchluessel().length,
      unsichtbarStill: ohneSchluesselStill().length,
    };
  }

  // Zaehlt im Hintergrund nach, ohne etwas anzulegen und ohne Meldung. Laeuft
  // beim Oeffnen des Panels, wenn der letzte Stand alt ist.
  async function lueckeNachzaehlen() {
    if (!cuEingerichtet() || !upToken() || cuLaeuft) return;
    cuLaeuft = true;
    try {
      const alle = await upAktiveVoll(null);
      await cuTasksLaden();
      const { neu, ohneHandle } = importLuecke(alle);
      lueckeMerken(neu.length, ohneHandle);
    } catch (e) {
      // Ein stiller Zaehler darf nicht laut scheitern.
    } finally {
      cuLaeuft = false;
    }
  }

  async function upImport() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (!upToken()) { toast('Bitte erst den UpPromote-Token eintragen.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    try {
      const alle = await upAktiveVoll(toast);
      await cuTasksLaden();
      const { imProgramm, neu, ohneHandle: ohneH, unsichtbar, unsichtbarStill } = importLuecke(alle);
      lueckeMerken(neu.length, ohneH);

      if (!importVorschau || importVorschau.stand < Date.now() - 300000) {
        importVorschau = { stand: Date.now(), anzahl: neu.length };
        // Die Zahl der unsichtbaren Tasks gehoert in dieselbe Meldung wie die
        // Luecke, weil sie die Luecke erklaert: jeder dieser Tasks kann einen
        // der „neuen" Affiliates in Wahrheit schon abdecken. Ohne die Zahl
        // sieht der zweite Klick nach einer sauberen Zaehlung aus.
        toast(imProgramm.length + ' aktive Affiliates (' + upZaehlung(alle) + '), '
          + (imProgramm.length - neu.length) + ' schon im CRM, ' + neu.length + ' neu'
          + (ohneH ? ', davon ' + ohneH + ' ohne Handle' : '')
          + (alle.length - imProgramm.length
            ? '. Übersprungen: ' + upFremdZaehlung(alle) : '')
          + (unsichtbar
            ? '. Achtung: ' + unsichtbar + ' Task(s) im CRM tragen weder Handle noch Mail '
              + 'und sind beim Zuordnen unsichtbar'
              + (unsichtbarStill
                ? ' — ' + unsichtbarStill + ' davon auf Endstatus oder Karteileiche, '
                  + 'zu finden unter „Weder Handle noch Mail"'
                : ', zu finden unter „Handles nachtragen"')
              + '. Erst dort Handle oder Mail nachtragen, sonst entstehen Dubletten'
            : '')
          + '. Nochmal klicken legt sie an.');
        return;
      }
      importVorschau = null;
      let fertig = 0;
      let verknuepft = 0;
      for (const a of neu) {
        toast('Lege an: ' + (fertig + 1) + ' von ' + neu.length + ' \u2026');
        const angelegt = await importAnlegen(a);
        if (angelegt.tid) verknuepft += 1;
        fertig += 1;
      }
      cuSpeichern();
      lueckeMerken(neu.length - fertig, 0);
      toast(fertig + ' angelegt, davon ' + verknuepft + ' mit Unterhaltung verknüpft.');
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Import: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  // Traegt fehlende Nachfass-Fristen nach. Einmalig gedacht, aber beliebig oft
  // wiederholbar, weil Tasks mit Frist unangetastet bleiben.
  //
  // Drei Regeln, nach Status:
  //   ab „erste ware versendet"  Versand + 10 Wochentage
  //   „ongeboardet"              Onboarding-Datum aus UpPromote + 14 Tage
  //   darunter                   letzte Nachricht + 14 Tage
  //
  // Zwei Dinge, die hier zwingend sind:
  //   1. Nur Tasks ohne Frist. Wer eine hat, wird nicht angefasst — auch nicht
  //      „nur korrigiert". So verlangt, und es macht den Lauf wiederholbar.
  //   2. Nie vor das Startdatum. ClickUp lehnt eine Faelligkeit vor dem
  //      Startdatum ab („Enable the Duration ClickApp"), und das Startdatum
  //      traegt bei uns die letzte Nachricht. Eine Warensendung von Mai ergaebe
  //      bei einem Gespraech von Oktober sonst eine Frist in der Vergangenheit
  //      und einen Fehler 400. Deshalb gilt wie ueberall die spaetere der
  //      beiden Regeln.
  // Holt die Handles und legt sie ab. Die Zuordnung zu den Unterhaltungen
  // passiert danach im Scan ueber den Zeitpunkt, siehe handleAusApi.
  //
  // Die Meldung nennt bewusst auch, was *nicht* geklappt hat: wie viele
  // Unterhaltungen ohne Handle zurueckkamen und ob die Unterhaltungs-ID der API
  // zufaellig doch dem selected_item_id des Postfachs entspricht. Beides laesst
  // sich ohne einen echten Aufruf nicht wissen, und ohne diese Zahlen waere der
  // naechste Schritt wieder Raterei.
  async function metaHandlesHolen() {
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    if (!metaToken()) { toast('Bitte erst den Meta-Token eintragen.'); return; }
    cuLaeuft = true;
    try {
      const roh = await metaUnterhaltungen(toast);
      const liste = metaFunde(roh);
      GM_setValue(META_FUNDE, { stand: Date.now(), liste });
      // Gegenprobe: trifft eine API-Kennung eine Thread-ID aus dem Postfach?
      const imPostfach = new Set(threadRows().map(([, t]) => String(t.threadID)));
      const idTreffer = liste.filter((f) => imPostfach.has(f.id)).length;
      const ohneHandleDa = roh.length - new Set(liste.map((f) => f.id)).size;
      toast(roh.length + ' Unterhaltungen von Meta, ' + liste.length + ' mit Handle'
        + (ohneHandleDa > 0 ? ', ' + ohneHandleDa + ' ohne' : '')
        + '. ' + (idTreffer ? idTreffer + ' Kennungen passen direkt auf das Postfach.'
          : 'Zuordnung läuft über den Zeitpunkt.'));
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Meta: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  // Raeumt die Altlinks aus den Beschreibungen — aber nur dort, wo der
  // Instagram-Link schon drinsteht. Ein Task, der noch keinen hat, behaelt
  // seinen alten, sonst bliebe er ohne jede Verlinkung zurueck.
  //
  // Entfernt werden drei Sorten Zeilen:
  //   - der Link ins alte Postfach (business.facebook.com/latest/inbox)
  //   - die von Hand eingefuegte Zeile „Link zu Nachrichten: …"
  //   - die Markerzeile mit der 39-stelligen Kennung
  // Die Profilzeile „Instagram: @handle" bleibt — die ist kein
  // Unterhaltungslink.
  //
  // Der Instagram-Link wandert dabei nach oben. Er haengt sonst unter dem
  // Markerblock, weil er beim Umzug angehaengt wurde, und genau den klickt
  // Josia staendig.
  function altlinkAufraeumen(text) {
    const zeilen = String(text || '').split('\n');
    const alteKennungen = threadsAusText(text);
    const neueKennungen = igsAusText(text);
    if (!alteKennungen.length || !neueKennungen.length) return null;

    const raus = [];
    let igLink = '';
    for (const z of zeilen) {
      const t = z.trim();
      if (/business\.facebook\.com\/latest\/inbox/.test(t)) continue;
      if (/^Link zu Nachrichten:/i.test(t)) continue;
      if (/^igfu-thread:\s*[A-Za-z0-9_-]+/.test(t)) continue;
      // Den ersten Instagram-Link herausnehmen und spaeter nach oben setzen.
      if (!igLink && /\]\(https:\/\/www\.instagram\.com\/direct\/t\//.test(t)) {
        igLink = '[Unterhaltung auf Instagram öffnen](' + t.slice(t.indexOf('](') + 2, t.lastIndexOf(')')) + ')';
        continue;
      }
      raus.push(z);
    }
    let neu = raus.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+/, '');
    if (igLink) neu = igLink + '\n\n' + neu;
    return neu.replace(/\s+$/, '');
  }

  // Zum Anschreiben braucht es keine Unterhaltungs-Kennung. Instagrams eigenes
  // Kurzformat oeffnet den Chat mit einer Person allein ueber den Handle:
  //
  //     https://ig.me/m/<handle>
  //
  // Den Handle hat fast jeder Task. Damit bekommt jeder Datensatz sofort einen
  // brauchbaren Link — unabhaengig davon, ob die Unterhaltung je zugeordnet
  // wurde. Das ist der Unterschied zwischen „ich kann arbeiten" und „ich warte
  // auf eine Zuordnung, die vielleicht nie kommt".
  //
  // Wo schon ein Link auf eine konkrete Unterhaltung steht, bleibt es dabei:
  // der oeffnet den Verlauf, ig.me nur den Chat.
  const anschreibLink = (handle) => 'https://ig.me/m/' + encodeURIComponent(handle);

  async function anschreibLinksNachtragen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    let gesetzt = 0;
    let ohneHandleZahl = 0;
    let fehler = 0;
    try {
      await cuTasksLaden();
      const kandidaten = alleTasks().filter((t) => !t.leiche
        && !STATUS_ENDE.includes(String(t.status || '').toLowerCase().trim()));
      toast(kandidaten.length + ' Tasks werden geprüft …');
      for (const t of kandidaten) {
        const h = handleVonTask(t);
        if (!h) { ohneHandleZahl += 1; continue; }
        try {
          const voll = await cuRequest('GET', '/task/' + t.taskId + '?include_markdown_description=true');
          const bisher = voll.markdown_description || voll.description || '';
          // Schon ein Instagram-Link da? Dann nichts tun.
          //
          // Die Partner-Adressform muss mitgezaehlt werden. Eine Unterhaltung
          // im Partner-Ordner steht als
          // instagram.com/direct/partnerships/t/<kennung> in der Beschreibung,
          // und das enthaelt „/direct/t/" nicht. Bis 9.8 galten solche Tasks
          // deshalb als „hat noch keinen Link" — der Knopf haette ihnen einen
          // ig.me-Link neben einen laengst funktionierenden Partner-Link
          // gesetzt. Am 25.11.2026 im Bestand nachgesehen: genau zwei Tasks
          // (nelly.schulte.1111 und theveganvillage) waren davon betroffen, und
          // beide waren in Wahrheit versorgt. Mit dieser Zeile findet der
          // Knopf im Bestand nichts mehr — richtig so.
          if (/instagram\.com\/direct\/(?:partnerships\/)?t\//.test(bisher)
            || /ig\.me\/m\//.test(bisher)) continue;
          const zeile = '[Auf Instagram anschreiben](' + anschreibLink(h) + ')';
          await cuRequest('PUT', '/task/' + t.taskId, {
            markdown_description: zeile + '\n\n' + bisher.replace(/^\s+/, ''),
          });
          gesetzt += 1;
        } catch (e) {
          fehler += 1;
        }
      }
      toast(gesetzt + ' Anschreib-Links gesetzt'
        + (ohneHandleZahl ? ', ' + ohneHandleZahl + ' ohne Handle übersprungen' : '')
        + (fehler ? ', ' + fehler + ' fehlgeschlagen' : '') + '.');
      await cuTasksLaden();
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Anschreib-Links: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  // Einmalige Reparatur: Bis 6.8 bekam jede Unterhaltung die Zeile
  // `igfu-thread:`, egal ob sie aus dem Postfach oder von instagram.com kam —
  // unterschieden wurde an der Laenge der Kennung, und die Annahme war falsch.
  //
  // Richtigstellen laesst sich das am Link daneben: steht in der Beschreibung
  // ein `instagram.com/direct/t/<kennung>`, gehoert die Kennung zu Instagram.
  // Das ist kein Raten, sondern eine Tatsache aus derselben Beschreibung.
  function kennungenRichtigstellen(text) {
    const roh = String(text || '');
    let geaendert = false;
    const zeilen = roh.split('\n').map((z) => {
      const m = /^(\s*)igfu-thread:\s*([A-Za-z0-9_-]+)\s*$/.exec(z);
      if (!m) return z;
      const inst = new RegExp('instagram\\.com/direct/t/' + m[2].replace(/[^A-Za-z0-9_-]/g, '') + '\\b');
      if (!inst.test(roh)) return z;
      geaendert = true;
      return m[1] + 'igfu-ig: ' + m[2];
    });
    return geaendert ? zeilen.join('\n') : null;
  }

  // Repariert Namen, die aus fehlerhaft gelesenen Zeilen entstanden sind.
  // Zwei Schaeden, beide am 13.10.2026 im CRM gefunden:
  //
  //   „beispiel.strkl — Beispiel PersonYou: Hi Beispiel," — die Vorschau ist in den
  //   Namen gerutscht, weil Instagram Name und Vorschau zeitweise in einem
  //   Textknoten rendert.
  //
  //   „https — <Anzeigename>" — die Vorschau begann mit einer Adresse, und das Muster
  //   „wort:" machte daraus den Handle „https".
  //
  // Beides ist seit 6.8 behoben, die Altlasten bleiben aber stehen.
  function namenRichtigstellen(task) {
    const alt = String(task.titel || '');
    let name = alt;
    let handleRaus = '';
    // Falscher Handle vorne? Dann weg damit — der echte ist unbekannt, und
    // ein erfundener ist schlimmer als keiner. Der Task faellt danach in die
    // Liste „Handles nachtragen".
    const m = /^([a-z0-9._]{2,30})\s+—\s+(.*)$/.exec(name);
    if (m && KEIN_HANDLE.has(m[1].toLowerCase())) {
      handleRaus = m[1];
      name = m[2];
    }
    // Vorschau im Namen? Alles ab „You: " bzw. „Du: " gehoert nicht dazu.
    name = name.split(/(?:You|Du):\s/)[0].replace(/\s+$/, '');
    if (!name) return null;
    // Ein anderer Handle im Namen als in der Markerzeile? Dann gilt der
    // Marker. So ein Name entsteht nicht von Hand, sondern wenn eine
    // Automatik ihn aus dem Seitenspeicher gesetzt hat — am 10.11.2026 bei
    // zwei Tasks so gefunden, der Marker blieb dabei jeweils richtig.
    //
    // Ein *fehlender* Handle im Namen wird hier nicht ergaenzt. Das waere
    // kein Schaden, der behoben werden muss, und es wuerde bei einem Klick
    // auf diesen Knopf die halbe Liste umbenennen.
    if (task.handle && !handleRaus) {
      const vorne = handleAusTaskname(name);
      if (vorne && vorne !== task.handle) name = taskName(task.handle, rohTitel(name));
    }
    return (name === alt && !handleRaus) ? null : { name, handleRaus };
  }

  // Gegenprobe gegen UpPromote. Ein Handle kann aus dem Vorschautext oder dem
  // Zeilentitel stammen, und beides kann danebenliegen — ein kleingeschriebener
  // Anzeigename sieht aus wie ein Handle. UpPromote dagegen kennt ihn als
  // Tatsache, eingetragen vom Affiliate selbst.
  //
  // Zugeordnet wird ueber die Mailadresse, nicht ueber den Handle — sonst
  // wuerde die Pruefung genau das voraussetzen, was sie pruefen soll.
  //
  // Es wird nichts geaendert. Ein abweichender Handle kann auch heissen, dass
  // Josia ihn von Hand richtiggestellt hat und UpPromote veraltet ist.
  async function handlesPruefen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (!upToken()) { toast('Dafür wird der UpPromote-Token gebraucht.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    try {
      await cuTasksLaden();
      toast('Frage UpPromote ab …');
      const nachMail = {};
      for (const a of await upAktiveVoll(toast)) {
        if (a.email && a.handle) nachMail[a.email] = a.handle;
      }
      const zweifel = [];
      for (const t of alleTasks()) {
        if (t.leiche || !t.mail) continue;
        const beiUp = nachMail[String(t.mail).toLowerCase()];
        const hier = handleVonTask(t);
        if (!beiUp || !hier || beiUp === hier) continue;
        zweifel.push({ taskId: t.taskId, titel: t.titel, url: t.url, hier, beiUp });
      }
      GM_setValue(HANDLE_ZWEIFEL, { stand: Date.now(), liste: zweifel });
      toast(zweifel.length
        ? zweifel.length + ' Handles weichen von UpPromote ab — die Liste steht im Panel.'
        : 'Alle Handles stimmen mit UpPromote überein.');
      if (panelOpen) renderPanel();
      updateLauncher();
    } catch (e) {
      toast('Handle-Prüfung: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  // ---------- Falsch verbundene Unterhaltungen ----------
  //
  // Name und Markerzeile eines Tasks sind seit 9.2 und 9.5 gegeneinander
  // abgesichert. Die Verbindung Unterhaltung↔Task ist es nicht: sie entsteht
  // einmal — beim Anlegen, beim Verbinden, ueber Bild-ID oder Benutzer-ID —
  // und danach korrigiert sie niemand mehr. Einmal falsch gehaengt, bleibt sie
  // fuer immer, und der Task traegt dann die UpPromote-Daten der einen und die
  // Unterhaltung der anderen Person. Drei belegte Faelle:
  //
  //   limes_dore (𝓓𝓸𝓻𝓮𝓽𝓽𝓪) hing an „lebenmitkatzenbande — Mirella Mertens"
  //     (Task A). Am 13.11.2026 getrennt, Doretta hat jetzt Task B.
  //   tilda_gerold_on_tour haengt an Berits Task Task C
  //     (igfu-ig: 900000000004067) — am 13.11.2026 noch offen.
  //   branded_content_ad, Instagrams System-Konto, hing an Opel
  //     (Task D). Am 11.11.2026 entfernt.
  //
  // Diese Pruefung ist die Bulk-Fassung des Widerspruchs, den der Auftrag
  // 'handle' schon fuer den Einzelfall meldet („Handle-Widerspruch bei …").
  // Dessen Vorsicht wird mit uebernommen: gemeldet, nicht geloest. Welche der
  // beiden Seiten stimmt, kann das Skript nicht wissen — bei Doretta war die
  // Unterhaltung richtig und der Task falsch, bei einem von Hand
  // richtiggestellten Handle ist es umgekehrt.
  //
  // Drei Gruende, und zwei Signale, die ausdruecklich *nicht* gewertet werden:
  //
  //   'nutzer'  Die Benutzer-ID der Unterhaltung (users[0].id aus den Props
  //             der Zeile) weicht von igfu-iguser des Tasks ab. Das ist der
  //             harteste Befund, den es hier gibt: die ID kommt nie aus
  //             gelesenem Text, sie ist in beiden Postfaechern dieselbe, und
  //             handleMerken() ueberschreibt sie nie. Weichen zwei IDs
  //             voneinander ab, sind es zwei Personen. Punkt.
  //
  //   'handle'  Der Handle der Unterhaltung weicht von der Markerzeile ab.
  //             Gewichtet nach `quelle`: 'karte', 'api' und 'hand' sind
  //             ausgelesen oder eingetragen und zaehlen. 'vorschau' und
  //             'titel' sind geraten — „flo" ist handle-foermig und doch der
  //             Anzeigename von flo.auf.zeit (siehe scanRows). Aus denen
  //             entstuende ein Fehlalarm je Vorname, und eine Liste mit
  //             Fehlalarmen liest niemand zweimal.
  //
  //             Ein schwacher Handle zaehlt aber doch, wenn er die
  //             Markerzeile eines *anderen* lebenden Tasks ist. Dann ist er
  //             nicht geraten, sondern in ClickUp als Tatsache hinterlegt,
  //             und die Unterhaltung haengt beweisbar am falschen der beiden.
  //             Genau diese Lage ist tilda_gerold_on_tour: ihr Handle steht
  //             auf instagram.com im Zeilentitel, also schwach, und trotzdem
  //             soll der Fall auftauchen.
  //
  //             Eine Karteileiche belegt dabei nichts. Sie ist absichtlich
  //             stillgelegt, und ihr Handle ist ueblicherweise derselbe wie
  //             der ihres lebenden Zwillings — der den Beweis dann ohnehin
  //             traegt. Sie mitzuzaehlen bringt also nichts dazu und oeffnet
  //             nur eine zweite Quelle fuer Fehlalarme.
  //
  //   'doppelt' Zwei lebende Tasks tragen dieselbe Benutzer-ID. Dann ist
  //             entweder einer eine Dublette oder einer haengt an der
  //             falschen Person; beides gehoert hierher. Die vorhandene
  //             Dubletten-Erkennung in cuTasksLaden deckt das nicht ab, sie
  //             kennt nur Unterhaltung und Handle — und ein Task ohne Handle
  //             faellt dort durch.
  //
  // Nicht gewertet wird igfu-bild. Die Bild-ID wechselt, sobald jemand sein
  // Profilfoto aendert, und das tun Creator oft. Eine Abweichung dort heisst
  // „neues Foto", nicht „falsche Person" — als Befund waere sie fast immer
  // falsch und wuerde die echten drei zudecken.
  //
  // Nicht gewertet wird auch die Abwesenheit: fehlt im Seitenspeicher der
  // Handle oder die ID zu einer Kennung, ist das kein Befund. Der Speicher
  // lernt nur, was die Liste gerade gezeigt hat — Abwesenheit beweist dort
  // nichts.
  function widersprueche() {
    const funde = [];
    const alle = alleTasks();
    // Welche Handles in ClickUp als Markerzeile hinterlegt sind. Nur lebende
    // Tasks: eine Karteileiche ist absichtlich stillgelegt, ihr Handle darf
    // keinen Befund tragen.
    const markerHandles = new Set();
    for (const t of alle) { if (!t.leiche && t.handle) markerHandles.add(t.handle); }
    const starkGenug = (w) => (GUETE[w.quelle] || 0) >= GUETE.karte
      || markerHandles.has(w.handle);
    for (const t of alle) {
      if (t.leiche) continue;
      const imTask = handleVonTask(t);
      for (const tid of (t.tids || [])) {
        const w = handleVon(tid) || {};
        // Der Link wird nach der Markerzeile gebaut, nicht danach, wo das
        // Skript gerade laeuft: der Befund soll auch nachsehbar sein, wenn
        // Josia ihn im alten Postfach aufruft.
        const link = postfachLink(tid, (t.tidsIG || []).includes(tid));
        if (t.nutzer && w.nutzer && String(w.nutzer) !== String(t.nutzer)) {
          funde.push({ grund: 'nutzer', taskId: t.taskId, titel: t.titel, url: t.url,
            tid, link, imTask: String(t.nutzer), imPostfach: String(w.nutzer) });
        }
        if (imTask && w.handle && w.handle !== imTask && starkGenug(w)) {
          funde.push({ grund: 'handle', taskId: t.taskId, titel: t.titel, url: t.url,
            tid, link, imTask, imPostfach: w.handle, quelle: w.quelle || '' });
        }
      }
    }
    const nachNutzer = {};
    for (const t of alle) {
      if (t.leiche || !t.nutzer) continue;
      const id = String(t.nutzer);
      const schon = nachNutzer[id];
      if (schon && schon.taskId !== t.taskId) {
        funde.push({ grund: 'doppelt', taskId: t.taskId, titel: t.titel, url: t.url,
          imPostfach: id, andere: { taskId: schon.taskId, titel: schon.titel, url: schon.url } });
      } else if (!schon) {
        nachNutzer[id] = t;
      }
    }
    return funde;
  }

  // Der Prueflauf selbst. Er liest den Stand aus ClickUp neu — ein GET, damit
  // der Spiegel nicht von vorgestern ist — und schreibt das Ergebnis in den
  // GM-Speicher. Kein PUT, kein POST, kein Tag, kein Name: das ist der ganze
  // Zweck dieses Knopfes. Entschieden wird jeder Fall von Hand.
  async function verbindungenPruefen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    try {
      await cuTasksLaden();
      const funde = widersprueche();
      GM_setValue(CU_WIDERSPRUECHE, { stand: Date.now(), liste: funde });
      toast(funde.length
        ? funde.length + ' Unterhaltung(en) passen nicht zu ihrem Task — die Liste steht im Panel.'
        : 'Keine falsch verbundene Unterhaltung gefunden.');
      if (panelOpen) renderPanel();
      updateLauncher();
    } catch (e) {
      toast('Verbindungen: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  async function namenReparieren() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    let geaendert = 0;
    let fehler = 0;
    try {
      await cuTasksLaden();
      for (const t of alleTasks()) {
        const neu = namenRichtigstellen(t);
        if (!neu) continue;
        try {
          await cuRequest('PUT', '/task/' + t.taskId, { name: neu.name });
          if (neu.handleRaus) {
            const voll = await cuRequest('GET', '/task/' + t.taskId + '?include_markdown_description=true');
            const bisher = voll.markdown_description || voll.description || '';
            // Nicht roh vergleichen: im gespeicherten Text steht der Handle
            // escaped („\\_mondkalb\\_"), ein roher Vergleich trifft ihn nie und
            // der ueberholte Marker bliebe stehen. handleAusText() fuehrt die
            // Zeile zurueck, bevor verglichen wird.
            const ohne = bisher.split('\n')
              .filter((z) => !(/^\s*igfu-handle:/.test(z) && handleAusText(z) === neu.handleRaus))
              .join('\n');
            if (ohne !== bisher) await cuRequest('PUT', '/task/' + t.taskId, { markdown_description: ohne });
          }
          geaendert += 1;
        } catch (e) {
          fehler += 1;
        }
      }
      await cuTasksLaden();
      toast(geaendert + ' Namen richtiggestellt'
        + (fehler ? ', ' + fehler + ' fehlgeschlagen' : '') + '.');
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Namen: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  async function kennungenReparieren() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    let geaendert = 0;
    let fehler = 0;
    try {
      await cuTasksLaden();
      const alle = alleTasks();
      toast(alle.length + ' Beschreibungen werden geprüft …');
      for (const t of alle) {
        try {
          const voll = await cuRequest('GET', '/task/' + t.taskId + '?include_markdown_description=true');
          const bisher = voll.markdown_description || voll.description || '';
          const neu = kennungenRichtigstellen(bisher);
          if (!neu) continue;
          await cuRequest('PUT', '/task/' + t.taskId, { markdown_description: neu });
          geaendert += 1;
        } catch (e) {
          fehler += 1;
        }
      }
      await cuTasksLaden();
      toast(geaendert + ' Kennungen als Instagram-Unterhaltung gekennzeichnet'
        + (fehler ? ', ' + fehler + ' fehlgeschlagen' : '') + '.');
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Kennungen: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  async function altlinksEntfernen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    let geaendert = 0;
    let uebersprungen = 0;
    let fehler = 0;
    try {
      await cuTasksLaden();
      const kandidaten = alleTasks().filter((t) => (t.tidsIG || []).length && (t.tidsBS || []).length);
      if (!kandidaten.length) { toast('Keine Beschreibung trägt noch einen alten Link.'); return; }
      toast(kandidaten.length + ' Beschreibungen werden aufgeräumt …');
      for (const t of kandidaten) {
        try {
          const voll = await cuRequest('GET', '/task/' + t.taskId + '?include_markdown_description=true');
          const bisher = voll.markdown_description || voll.description || '';
          const neu = altlinkAufraeumen(bisher);
          if (!neu || neu === bisher.replace(/\s+$/, '')) { uebersprungen += 1; continue; }
          await cuRequest('PUT', '/task/' + t.taskId, { markdown_description: neu });
          geaendert += 1;
        } catch (e) {
          fehler += 1;
        }
      }
      await cuTasksLaden();
      toast(geaendert + ' Beschreibungen aufgeräumt'
        + (uebersprungen ? ', ' + uebersprungen + ' unverändert' : '')
        + (fehler ? ', ' + fehler + ' fehlgeschlagen' : '') + '.');
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Aufräumen: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  async function fristenNachtragen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    const zahl = { ware: 0, onboard: 0, gespraech: 0, ohne: 0, fehler: 0 };
    try {
      await cuTasksLaden();
      // Das Onboarding-Datum gibt es nur bei UpPromote. Ohne Token wird dieser
      // Teil uebersprungen, der Rest laeuft trotzdem.
      const nachHandle = {};
      const nachMail = {};
      if (upToken()) {
        toast('Frage UpPromote nach den Onboarding-Daten …');
        for (const a of await upAktiveVoll(toast)) {
          if (a.handle && !nachHandle[a.handle]) nachHandle[a.handle] = a;
          if (a.email && !nachMail[a.email]) nachMail[a.email] = a;
        }
      }
      const offen = alleTasks().filter((t) => !t.due && !t.leiche
        && !STATUS_ENDE.includes(String(t.status || '').toLowerCase().trim()));
      if (!offen.length) { toast('Alle Tasks haben bereits eine Frist.'); return; }
      toast(offen.length + ' Tasks ohne Frist werden versorgt …');
      for (const t of offen) {
        const rang = statusRang(t.status);
        let frist = '';
        let art = '';
        if (rang >= statusRang(CU_STATUS_WARE) && t.ware) {
          frist = wochentagePlus(t.ware, 10);
          art = 'ware';
        } else if (String(t.status || '').toLowerCase().trim() === CU_STATUS_ONBOARD) {
          const a = nachHandle[handleVonTask(t)] || nachMail[t.mail];
          if (a && a.seit) { frist = tagePlus(a.seit, 14); art = 'onboard'; }
        } else if (rang >= 0 && rang < statusRang(CU_STATUS_ONBOARD) && t.letzte) {
          frist = tagePlus(t.letzte, 14);
          art = 'gespraech';
        }
        if (frist && t.letzte) {
          const mindestens = tagePlus(t.letzte, 14);
          if (mindestens && mindestens > frist) frist = mindestens;
        }
        const ms = frist ? msVonIso(frist) : 0;
        if (!ms) { zahl.ohne += 1; continue; }
        try {
          await cuRequest('PUT', '/task/' + t.taskId, { due_date: ms, due_date_time: false });
          t.due = frist;
          zahl[art] += 1;
        } catch (e) {
          zahl.fehler += 1;
        }
      }
      cuSpeichern();
      toast('Fristen nachgetragen: ' + zahl.ware + ' über den Warenversand, '
        + zahl.onboard + ' über das Onboarding, ' + zahl.gespraech + ' über die letzte Nachricht. '
        + zahl.ohne + ' ohne brauchbares Datum'
        + (zahl.fehler ? ', ' + zahl.fehler + ' abgelehnt' : '') + '.');
      scanRows();
      updateLauncher();
    } catch (e) {
      toast('Fristen: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  async function upAbgleichen() {
    if (!cuEingerichtet()) { toast('Bitte erst ClickUp einrichten.'); return; }
    if (!upToken()) { toast('Bitte erst den UpPromote-Token eintragen.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    try {
      toast('Frage UpPromote ab …');
      const aktive = await upAktive(toast);
      await cuTasksLaden();
      const treffer = [];
      for (const t of alleTasks()) {
        if (t.leiche) continue;
        const h = handleVonTask(t);
        const a = h && aktive[h];
        if (!a) continue;
        // Wer verkauft hat, ist weiter als nur ongeboardet.
        const ziel = a.umsatz > 0 ? CU_STATUS_SALES : CU_STATUS_ONBOARD;
        const statusNoetig = darfSetzen(t.status, ziel);
        const mailNoetig = !!a.email && !t.mail;
        const notizNoetig = !!a.notiz && t.notiz !== kurzHash(a.notiz.trim());
        // Die Tags, die aus den Programmen folgen und noch fehlen. Der Abgleich
        // ist der einzige Weg, auf dem ein schon vorhandener Datensatz seinen
        // Ambassador-Tag bekommt: der Import sieht ihn nie wieder, der zaehlt
        // ihn nur noch als vergeben.
        const tagsNoetig = (a.programme || []).map(upProgrammTag)
          .filter((tag) => tag && !(t.tags || []).includes(tag))
          .filter((tag, i, liste) => liste.indexOf(tag) === i);
        if (statusNoetig || mailNoetig || notizNoetig || tagsNoetig.length) {
          treffer.push({ t, ziel, statusNoetig, mailNoetig, mail: a.email,
                         notiz: a.notiz, tagsNoetig });
        }
      }
      if (!treffer.length) {
        toast(Object.keys(aktive).length + ' bestätigte Affiliates bei UpPromote, nichts Neues im CRM.');
        return;
      }
      let fertig = 0;
      let mails = 0;
      let notizen = 0;
      let getagged = 0;
      // Wie viele der Schranke zum Opfer gefallen sind. Das gehoert in die
      // Meldung: sonst sagt der Abgleich „0 Status gesetzt" und Josia weiss
      // nicht, ob nichts anlag oder ob etwas bewusst liegen geblieben ist.
      let liegen = 0;    // Endstatus, tabu
      let weiter = 0;    // stand in ClickUp schon weiter als das Ziel
      for (const x of treffer) {
        if (x.statusNoetig) {
          toast('Setze auf „' + x.ziel + '" …');
          try {
            await cuRequest('PUT', '/task/' + x.t.taskId, { status: x.ziel });
            x.t.status = x.ziel;
            fertig++;
          } catch (e) {
            // Die Schranke hat abgelehnt: `x.t.status` kam aus dem Spiegel, in
            // ClickUp steht inzwischen etwas anderes. Das ist kein Fehler,
            // sondern Josias Entscheidung — der Rest des Abgleichs laeuft
            // weiter.
            if (!e.schranke) throw e;
            if (e.endstatus) liegen++; else weiter++;
          }
        }
        if (x.mailNoetig) { await mailEintragen(x.t, x.mail); mails++; }
        if (await notizUebertragen(x.t, x.notiz)) notizen++;
        for (const tag of x.tagsNoetig || []) {
          await cuTagSetzen(x.t.taskId, tag, VIOLETT, true);
          x.t.tags = (x.t.tags || []).concat(tag);
          getagged++;
        }
      }
      cuSpeichern();
      toast(fertig + ' Status gesetzt'
        + (liegen ? ', ' + liegen + ' Endstatus unangetastet' : '')
        + (weiter ? ', ' + weiter + (weiter === 1 ? ' stand' : ' standen') + ' schon weiter' : '')
        + (mails ? ', ' + mails + ' E-Mail(s) nachgetragen' : '')
        + (notizen ? ', ' + notizen + ' Notiz(en) als Kommentar' : '')
        + (getagged ? ', ' + getagged + ' Tag(s) aus dem Programm' : '')
        + ', von ' + Object.keys(aktive).length + ' bestätigten Affiliates.');
      scanRows();
    } catch (e) {
      toast('UpPromote: ' + e.message);
    } finally {
      cuLaeuft = false;
    }
  }

  // Die Status der Liste, in ClickUps eigener Reihenfolge und mit ihren Farben.
  //
  // STATUS_LEITER im Skript ist etwas anderes: sie beschreibt, wohin die
  // *Automatik* schieben darf. Fuer die Auswahl von Hand zaehlt, was in der
  // Liste wirklich steht — auch die Endstatus, auch eine Stufe, die spaeter
  // dazukommt.
  const CU_STATI = 'clickup:stati:v1';
  const statiAusCache = () => {
    const roh = GM_getValue(CU_STATI, []);
    return Array.isArray(roh) && roh.length ? roh : [];
  };
  // Faellt der Abruf aus, bleibt die Auswahl trotzdem benutzbar: die im Skript
  // bekannten Stufen stehen dann ohne Farbe da.
  const statiNotnagel = () => STATUS_LEITER.concat(STATUS_ENDE).map((n) => ({ name: n, farbe: '' }));
  const stati = () => { const c = statiAusCache(); return c.length ? c : statiNotnagel(); };

  async function statiLaden() {
    const daten = await cuRequest('GET', '/list/' + encodeURIComponent(cuListe()));
    const liste = (daten.statuses || [])
      .slice()
      .sort((a, b) => (Number(a.orderindex) || 0) - (Number(b.orderindex) || 0))
      .map((x) => ({ name: String(x.status || '').toLowerCase().trim(), farbe: x.color || '' }))
      .filter((x) => x.name);
    if (liste.length) GM_setValue(CU_STATI, liste);
    return liste;
  }

  // Die Tags des Space, mit ihren Farben. Wie bei den Status gelesen statt
  // fest eingebaut: ein Tag, den Josia in ClickUp anlegt, taucht dann von
  // allein in der Auswahl auf.
  const CU_TAGLISTE = 'clickup:tagliste:v1';
  // Wann die Liste zuletzt geholt wurde. Ohne diesen Stand wurde sie nur
  // geholt, *solange sie leer war* — ein Tag, den Josia in ClickUp anlegt,
  // tauchte danach nie auf. Am 10.11.2026 an „low potential" aufgefallen.
  const CU_TAGLISTE_STAND = 'clickup:tagliste:stand:v1';
  // Eine halbe Stunde. Kurz genug, dass ein neuer Tag im selben Arbeitsgang
  // ankommt, lang genug, dass nicht jeder Takt eine Abfrage ausloest.
  const TAGLISTE_FRISCH = 1800000;
  const tagsAusCache = () => {
    const roh = GM_getValue(CU_TAGLISTE, []);
    return Array.isArray(roh) ? roh : [];
  };
  const tagsVeraltet = () => Number(GM_getValue(CU_TAGLISTE_STAND, 0) || 0) < Date.now() - TAGLISTE_FRISCH;
  // Zweite Quelle: die Tags, die an den Tasks haengen.
  //
  // Bis 9.8 war die Space-Liste die einzige Quelle. Das genuegt genau so lange,
  // wie jeder Tag, der an einem Task haengt, auch im Space gemeldet ist — und
  // darauf ist kein Verlass. ClickUp traegt einen Tag nicht in den Space des
  // Ziels nach, wenn ein Task aus einem anderen Space hereingeschoben wird: er
  // haengt dann am Task und steht in keiner Space-Liste. Im Menue fehlte er
  // damit fuer immer, obwohl er im CRM sichtbar an einem Task klebt. Genau das
  // hat Josia am 25.11.2026 gemeldet.
  //
  // Am 25.11.2026 nachgemessen: der Space meldet 57 Tags, an Tasks haengen 25,
  // und alle 25 sind in den 57 enthalten — zu diesem Zeitpunkt fehlte also
  // keiner. Die Vereinigung ist trotzdem richtig, weil die Space-Liste den
  // Fall oben prinzipiell nicht abdeckt und niemand merkt, wenn er eintritt.
  const tagsAusTasks = () => {
    const raus = [];
    const gesehen = new Set();
    for (const t of alleTasks()) {
      for (const roh of (t && t.tags) || []) {
        const name = String(roh || '').toLowerCase().trim();
        if (!name || gesehen.has(name)) continue;
        gesehen.add(name);
        raus.push(name);
      }
    }
    return raus;
  };

  async function tagsLaden() {
    const space = cuSpace() || (await cuSpaceLaden());
    const daten = await cuRequest('GET', '/space/' + space + '/tag');
    const liste = (daten.tags || [])
      .map((t) => ({ name: String(t.name || '').toLowerCase().trim(), farbe: t.tag_bg || '' }))
      .filter((t) => t.name);
    // Die Farbe bleibt leer: ein Tag, den der Space nicht meldet, hat dort auch
    // keine hinterlegt. Die Pille steht dann in der Grundfarbe da — unschoen,
    // aber anklickbar, und darum geht es.
    const imSpace = new Set(liste.map((t) => t.name));
    for (const name of tagsAusTasks()) {
      if (imSpace.has(name)) continue;
      liste.push({ name, farbe: '', nurAmTask: true });
    }
    liste.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    if (liste.length) {
      GM_setValue(CU_TAGLISTE, liste);
      GM_setValue(CU_TAGLISTE_STAND, Date.now());
    }
    return liste;
  }

  // Der Knopf dazu. Bis 9.8 gab es keinen: die Liste wurde ausschliesslich als
  // Nebenwirkung von kopfLeisteSetzen() geholt — also nur, wenn gerade eine
  // Unterhaltung offen war, die schon einen Task hat, und nur alle halbe
  // Stunde. Wer in ClickUp einen Tag anlegt und ihn gleich benutzen will, hatte
  // keinen Weg, das Nachholen anzustossen.
  //
  // Und: tagsLaden() haengt dort an einem .catch(() => {}). Ein abgelaufener
  // Token oder ein Limit blieben damit vollstaendig stumm — die alte Liste sah
  // aus wie eine frische. Hier wird der Fehler gesagt.
  async function tagsAbgleichen() {
    if (!cuEingerichtet()) { toast('Bitte erst Listen-ID und Token eintragen.'); return; }
    const vorher = new Set(tagsAusCache().map((t) => t.name));
    try {
      toast('Hole die Tags aus ClickUp …');
      // Erst den Task-Spiegel frischen: die an Tasks haengenden Tags sind die
      // zweite Quelle, und ein alter Spiegel verschweigt genau die neuen.
      await cuTasksLaden();
      const liste = await tagsLaden();
      const neu = liste.filter((t) => !vorher.has(t.name));
      const nurAmTask = liste.filter((t) => t.nurAmTask).length;
      toast(liste.length + ' Tags stehen zur Auswahl'
        + (neu.length
          ? ', ' + neu.length + ' neu: ' + neu.map((t) => t.name).join(', ')
          : ', keiner neu')
        + (nurAmTask ? ' (' + nurAmTask + ' davon nur an Tasks, nicht im Space).' : '.'));
    } catch (e) {
      toast('Tags: ' + e.message);
    }
  }

  // Diese drei vergibt das Skript selbst. Von Hand umschaltbar waeren sie ein
  // Kampf gegen die Automatik: „ad-code" haelt eine Tatsache fest und wird nie
  // entfernt, „handle-fehlt" verschwindet von allein, sobald der Handle da
  // ist, und fuer „follow-up" gibt es den eigenen Knopf daneben.
  const TAGS_AUTOMATIK = {
    [CU_TAG]: 'Dafuer gibt es den Follow-up-Knopf daneben',
    [CU_TAG_ADCODE]: 'Setzt das Skript selbst, wenn Content erkannt wurde',
    'handle-fehlt': 'Setzt und entfernt das Skript selbst',
  };

  async function cuSpaceLaden() {
    const daten = await cuRequest('GET', '/list/' + encodeURIComponent(cuListe()));
    const id = daten && daten.space && daten.space.id;
    if (!id) throw new Error('Zu dieser Liste liess sich kein Space ermitteln.');
    GM_setValue(CU_SPACE, String(id));
    return String(id);
  }
  const cuSpace = () => String(GM_getValue(CU_SPACE, '') || '');

  // Legt den Tag einmalig im Space an, falls er fehlt. Danach nur noch gelesen.
  const tagGeprueft = new Set();
  async function cuTagSichern(name, farbe) {
    // Ohne Namen gibt es nichts zu sichern. Ohne diese Schranke entstand aus
    // einem vergessenen Argument ein Tag namens „undefined" — ClickUp lehnt
    // das mit 400 ab, und auf einem frisch eingerichteten Konto scheiterte
    // dadurch jeder Abgleich. Am 22.10.2026 bei der Einrichtung des zweiten
    // Arbeitsplatzes aufgefallen.
    if (!name) return;
    if (tagGeprueft.has(name)) return;
    const space = cuSpace() || (await cuSpaceLaden());
    const daten = await cuRequest('GET', '/space/' + space + '/tag');
    const da = (daten.tags || []).some((t) => (t.name || '').toLowerCase() === name);
    if (!da) {
      try {
        await cuRequest('POST', '/space/' + space + '/tag', {
          tag: { name, tag_fg: '#1c1e21', tag_bg: farbe || YELLOW },
        });
      } catch (e) {
        if (e.wiederholbar || e.blockierend) throw e;
        throw new Error('Der Tag „' + name + '" fehlt im Space und liess sich nicht anlegen. '
          + 'Bitte einmal von Hand in ClickUp anlegen. ' + e.message);
      }
    }
    tagGeprueft.add(name);
  }

  // „ad-code" wird nur gesetzt und nie entfernt, der haelt eine Tatsache fest.
  // „handle-fehlt" dagegen verschwindet wieder, sobald der Handle da ist.
  async function cuTagSetzen(taskId, name, farbe, an) {
    if (an === false) {
      try {
        await cuRequest('DELETE', '/task/' + taskId + '/tag/' + encodeURIComponent(name));
      } catch (e) {
        if (!e.wiederholbar && !e.blockierend) return;  // war gar nicht dran
        throw e;
      }
      return;
    }
    await cuTagSichern(name, farbe);
    await cuRequest('POST', '/task/' + taskId + '/tag/' + encodeURIComponent(name));
  }

  const bildAusText = (text) => (markerText(text).match(/igfu-bild:\s*([0-9]{6,})/) || [])[1] || '';
  // Die Instagram-Benutzer-ID des Affiliates. Der einzige Schluessel, der eine
  // Person wirklich festhaelt: der Anzeigename aendert sich und wird aus der
  // Liste falsch gelesen, der Handle laesst sich umbenennen und steht in der
  // Zeilenliste gar nicht, die Thread-Kennung ist je Postfach eine andere. Die
  // ID ist fuer dieselbe Person in Partner-Nachrichten und DMs dieselbe.
  const nutzerAusText = (text) => (markerText(text).match(/igfu-iguser:\s*([0-9]{3,})/) || [])[1] || '';
  // Die E-Mail ist die Bruecke zu Shopify. An der Geschenkbestellung dort steht
  // nur die Adresse des Affiliates, kein Instagram-Handle.
  const mailAusText = (text) => String((markerText(text)
    .match(/igfu-mail:\s*([^\s<>()]+@[^\s<>()]+)/) || [])[1] || '').toLowerCase();
  // Der Handle steht weiterhin im Task-Namen, zusaetzlich aber als eigene
  // Markerzeile. Die ist die massgebliche Bezugsstelle: eine Umbenennung in
  // ClickUp kann die Zuordnung damit nicht mehr stillschweigend zerreissen.
  const handleAusText = (text) => {
    const h = (markerText(text).match(/igfu-handle:\s*([a-z0-9._]{2,30})/i) || [])[1] || '';
    return HANDLE_MUSTER.test(h.toLowerCase()) ? h.toLowerCase() : '';
  };
  // Kurze Pruefsumme, damit dieselbe Notiz nicht bei jedem Lauf erneut als
  // Kommentar landet. Sie steht in der Beschreibung und nicht im GM-Speicher,
  // denn der ist pro Browser — sonst postet der Mac, was Windows schon hat.
  function kurzHash(text) {
    let h = 0;
    const t = String(text || '');
    for (let i = 0; i < t.length; i++) { h = ((h * 31) + t.charCodeAt(i)) | 0; }
    return (h >>> 0).toString(36);
  }
  const notizAusText = (text) => (markerText(text).match(/igfu-notiz:\s*([a-z0-9]+)/i) || [])[1] || '';

  // Versanddatum der Warenprobe, vom geplanten Shopify-Lauf eingetragen.
  const wareAusText = (text) => (markerText(text).match(/igfu-ware:\s*(\d{4}-\d{2}-\d{2})/) || [])[1] || '';

  function taskAufbereiten(t) {
    // markdown_description zuerst: nur sie traegt den Wert noch vollstaendig,
    // sobald markerText() die Escapes aufgeloest hat. Die beiden gerenderten
    // Fassungen bleiben als Rueckfall fuer Tasks, die ClickUp ohne
    // markdown_description liefert.
    const texte = [t.markdown_description, t.description, t.text_content];
    const tidsIG = [];
    const tidsBS = [];
    for (const x of texte) {
      for (const einzel of igsAusText(x)) if (!tidsIG.includes(einzel)) tidsIG.push(einzel);
      for (const einzel of threadsAusText(x)) if (!tidsBS.includes(einzel)) tidsBS.push(einzel);
    }
    // Instagram zuerst: dort wird gearbeitet.
    const tids = tidsIG.concat(tidsBS.filter((x) => !tidsIG.includes(x)));
    let tid = tids[0] || '';
    if (!tid) {
      // Rueckfall fuer Tasks, die noch aus der Zeit mit Custom Fields stammen.
      // Der Treffer muss auch in tids landen, sonst gilt der Task als einer
      // ohne Unterhaltung — cuTasksLaden entscheidet danach.
      for (const f of t.custom_fields || []) {
        if (f.name === FELD_THREAD && f.value) { tid = String(f.value); tids.push(tid); break; }
      }
    }
    let bild = '';
    for (const x of texte) { bild = bild || bildAusText(x); }
    let nutzer = '';
    for (const x of texte) { nutzer = nutzer || nutzerAusText(x); }
    let mail = '';
    for (const x of texte) { mail = mail || mailAusText(x); }
    let ware = '';
    for (const x of texte) { ware = ware || wareAusText(x); }
    let handle = '';
    for (const x of texte) { handle = handle || handleAusText(x); }
    let notiz = '';
    for (const x of texte) { notiz = notiz || notizAusText(x); }
    const tags = (t.tags || []).map((x) => String(x.name || '').toLowerCase());
    return {
      tid: tid ? String(tid) : '',
      // Die erste Markerzeile bleibt die fuehrende, tids traegt alle.
      tids: tids.map(String),
      tidsIG: tidsIG.map(String),
      tidsBS: tidsBS.map(String),
      bild,
      nutzer,
      mail,
      ware,
      handle,
      notiz,
      taskId: t.id,
      titel: t.name,
      status: (t.status && t.status.status) || '',
      farbe: (t.status && t.status.color) || '#65676b',
      // Die Tags selbst, nicht nur die drei daraus abgeleiteten Flaggen: die
      // Kopfleiste zeigt sie als Pillen und schaltet sie um. Bis 8.7 wurden
      // sie berechnet und dann weggeworfen.
      tags,
      follow: tags.includes(CU_TAG),
      adcode: tags.includes(CU_TAG_ADCODE),
      ohneHandle: tags.includes(CU_TAG_OHNE_HANDLE),
      leiche: tags.includes(CU_TAG_LEICHE),
      prio: (t.priority && t.priority.priority) || '',
      due: isoVonMs(t.due_date),
      // Das Startdatum traegt bei uns das Datum der letzten Nachricht. Ein
      // eigenes Custom Field waere im Free-Plan nicht bezahlbar, und im
      // Gegensatz zu einer Zeile in der Beschreibung laesst sich danach sortieren.
      letzte: isoVonMs(t.start_date),
      url: t.url,
    };
  }

  async function cuTasksLaden() {
    const liste = encodeURIComponent(cuListe());
    const gefunden = {};
    const nachBild = {};
    const nachNutzer = {};
    const ohneThread = [];
    // Je Task-Paar genau ein Eintrag, der erste Grund gewinnt. Ohne das stuende
    // dasselbe Paar mehrfach im Panel: zwei Tasks koennen sich eine
    // Unterhaltung *und* den Handle teilen, oder gleich zwei Unterhaltungen.
    const doppelt = new Map();
    const doppeltMerken = (grund, wert, a, b) => {
      const schluessel = [a.taskId, b.taskId].sort().join('|');
      if (!doppelt.has(schluessel)) doppelt.set(schluessel, { grund, wert, tasks: [a, b] });
    };
    for (let seite = 0; seite < 25; seite++) {
      const d = await cuRequest('GET', '/list/' + liste + '/task?include_closed=true&subtasks=false&page=' + seite);
      for (const t of d.tasks || []) {
        const neu = taskAufbereiten(t);
        // Eine Karteileiche darf einen Registerplatz nur besetzen, solange ihn
        // kein gueltiger Task beansprucht: sie weicht immer, und sie verdraengt
        // nie. Sonst zieht eine stillgelegte Dublette die Unterhaltung an sich,
        // und danach greift die Schranke in vormerken() fuer jeden Auftrag —
        // die Person faellt still aus dem CRM, obwohl ihr gueltiger Task
        // daneben steht.
        //
        // Ganz aussperren wie bei nachNutzer waere hier falsch: cuBilder treibt
        // auch die Pille im Creator Hub. Steht dort nichts, bietet sie
        // „ins CRM +" an und legt fuer eine stillgelegte Person einen neuen
        // Task an. Als Rueckfallplatz bleibt die Leiche darum sichtbar.
        if (neu.bild && (!nachBild[neu.bild] || (nachBild[neu.bild].leiche && !neu.leiche))) {
          nachBild[neu.bild] = neu;
        }
        // Karteileichen duerfen den Index nicht besetzen, sonst zieht eine
        // stillgelegte Dublette die Unterhaltung an sich.
        if (neu.nutzer && !neu.leiche && !nachNutzer[neu.nutzer]) nachNutzer[neu.nutzer] = neu;
        if (!neu.tids.length) { ohneThread.push(neu); continue; }
        // Zu einer Unterhaltung kann versehentlich ein zweiter Task existieren.
        // Dann gewinnt der getaggte, sonst loescht ein leerer Doppelgaenger die
        // Markierung. Bei Gleichstand der zuletzt gefundene.
        for (const einzel of neu.tids) {
          const alt = gefunden[einzel];
          // Der Verlierer dieser Entscheidung ist danach nirgends mehr zu
          // sehen — weder in cuTasks noch in cuOhneThread. Deshalb wird er
          // hier vermerkt, bevor er verschwindet.
          if (alt && alt.taskId !== neu.taskId && !alt.leiche && !neu.leiche) {
            doppeltMerken('thread', einzel, alt, neu);
          }
          // Dieselbe Regel wie beim Bild-Register, und sie steht vor der
          // alten Entscheidung: die Leiche weicht, egal wer getaggt ist. Erst
          // unter gleichrangigen Tasks entscheidet der Follow-Tag.
          //
          // Auch hier bleibt die Leiche Rueckfallplatz, denn cuTasks
          // beantwortet nicht nur „welcher Task gehoert zu dieser
          // Unterhaltung", sondern auch „gibt es ueberhaupt einen":
          // uebernehmen() legt fuer jede Unterhaltung ohne Eintrag einen Task
          // an, und die Schranke in vormerken() braucht die Leiche, um sie als
          // solche zu erkennen.
          if (alt && alt.leiche !== neu.leiche) {
            if (alt.leiche) gefunden[einzel] = neu;
          } else if (!alt || neu.follow || !alt.follow) {
            gefunden[einzel] = neu;
          }
        }
      }
      if (d.last_page || !(d.tasks || []).length) break;
    }
    cuTasks = gefunden;
    cuBilder = nachBild;
    cuNutzer = nachNutzer;
    cuOhneThread = ohneThread;
    // Derselbe Handle in zwei Tasks heisst: zwei Datensaetze fuer eine Person.
    // Karteileichen zaehlen nicht mit, die sind absichtlich stillgelegt —
    // genau dafuer gibt es den Tag.
    const nachHandle = {};
    for (const t of alleTasks()) {
      if (t.leiche) continue;
      const h = handleVonTask(t);
      if (!h) continue;
      if (nachHandle[h] && nachHandle[h].taskId !== t.taskId) {
        doppeltMerken('handle', h, nachHandle[h], t);
      } else {
        nachHandle[h] = t;
      }
    }
    cuDubletten = [...doppelt.values()];
    cuGeladen = Date.now();
    cuSpeichern();
    return gefunden;
  }

  function cuSpeichern() {
    GM_setValue(CU_TASKS, {
      stand: Date.now(), geladen: cuGeladen,
      tasks: cuTasks, bilder: cuBilder, nutzer: cuNutzer, ohneThread: cuOhneThread,
    });
  }

  // Haengt eine Unterhaltung an einen Task, der schon existiert. Hat er noch
  // keine, kommt der Link nach oben; hat er schon eine, kommt die zweite
  // darunter. Die Beschreibung wird nur ergaenzt, nie ersetzt, damit eigene
  // Notizen stehen bleiben.
  async function threadAnhaengen(task, tid, bildID) {
    if (!task || !tid) return task;
    const voll = await cuRequest('GET', '/task/' + task.taskId + '?include_markdown_description=true');
    const bisher = voll.markdown_description || voll.description || '';
    const ig = isIG();
    const schonDrin = threadsAusText(bisher).concat(igsAusText(bisher));
    if (!schonDrin.includes(tid)) {
      const wohin = ig ? ' auf Instagram öffnen]' : ' im Postfach öffnen]';
      const marker = (ig ? '\nigfu-ig: ' : '\nigfu-thread: ') + tid;
      const link = '[' + (schonDrin.length ? 'Weitere Unterhaltung' : 'Unterhaltung')
        + wohin + '(' + postfachLink(tid, ig) + ')';
      const text = schonDrin.length
        ? bisher.replace(/\s*$/, '') + '\n\n' + link + marker
        : link + '\n\n' + bisher.replace(/^\s*/, '').replace(/\s*$/, '') + marker;
      await cuRequest('PUT', '/task/' + task.taskId, { markdown_description: text });
    }
    // Die Bild-ID gleich festhalten, wenn der Task noch keine hat. Erst damit
    // waechst die Bild-Bruecke: ein aus UpPromote importierter Task bringt keine
    // mit, lernt sie hier und findet darueber spaeter weitere Unterhaltungen
    // derselben Person — auch dann, wenn der Handle nirgends auftaucht.
    const bild = bildID || (handleVon(tid) || {}).bild || '';
    if (bild && !task.bild) {
      await markerEintragen(task, 'igfu-bild', bild);
      task.bild = bild;
      cuBilder[bild] = task;
    }
    // Dasselbe fuer die Benutzer-ID, und die wiegt schwerer als die Bild-ID:
    // ein Profilbild wird gewechselt, die ID nicht. Ab hier findet dieselbe
    // Person ihren Task auch ueber das andere Postfach, ohne dass Handle oder
    // Name stimmen muessen.
    const nutzer = (handleVon(tid) || {}).nutzer || '';
    if (nutzer && !task.nutzer) {
      await markerEintragen(task, 'igfu-iguser', nutzer);
      task.nutzer = nutzer;
      if (!task.leiche) cuNutzer[nutzer] = task;
    }
    task.tids = task.tids || (task.tid ? [task.tid] : []);
    if (!task.tids.includes(tid)) task.tids.push(tid);
    if (!task.tid) task.tid = tid;
    cuTasks[tid] = task;
    const i = cuOhneThread.indexOf(task);
    if (i >= 0) cuOhneThread.splice(i, 1);
    cuSpeichern();
    return task;
  }

  // Laeufe, die gerade einen Task anlegen, je Unterhaltung. Zwischen der
  // Pruefung in cuTaskAnlegen und dem Eintrag in cuTasks liegt das Anlegen
  // selbst, und solange es laeuft, sieht ein zweiter Lauf die Sperre noch
  // nicht: beide kommen durch, beide legen an. Genau so sind am 15.10.2026 die
  // beiden Tasks fuer „Maria" entstanden — 1,8 Sekunden auseinander, gleiche
  // Thread-Kennung, gleiche Bild-ID. Der Platzhalter steht deshalb hier, vor
  // dem ersten await, und der zweite Lauf wartet auf das Ergebnis des ersten
  // statt selbst anzulegen.
  //
  // Nebenlaeufig wird das, weil crmKlick nicht an der Warteschlange haengt:
  // abarbeiten() sperrt sich selbst ueber cuLaeuft, einen Klick auf die
  // CRM-Pille haelt das aber nicht auf.
  const cuAnlage = new Map();

  function cuTaskSichern(tid, titel, handle) {
    if (cuTasks[tid]) return Promise.resolve(cuTasks[tid]);
    const laeuft = cuAnlage.get(tid);
    if (laeuft) return laeuft;
    const lauf = cuTaskAnlegen(tid, titel, handle);
    cuAnlage.set(tid, lauf);
    // Der Platzhalter muss auch nach einem Fehler weg, sonst laeuft jeder
    // weitere Versuch fuer diese Unterhaltung in denselben Fehler.
    return lauf.then(
      (t) => { cuAnlage.delete(tid); return t; },
      (e) => { cuAnlage.delete(tid); throw e; },
    );
  }

  async function cuTaskAnlegen(tid, titel, handle) {
    // Der lokale Spiegel ist nur ein Spiegel. Er kann aus einem zweiten Tab
    // stammen, von einem zweiten Rechner, oder von einem Anlegen, dessen
    // Antwort unterwegs verloren ging — dann steht der Task in ClickUp, hier
    // aber nicht, und beide Sperren unten sind blind. So sind am 29.10.2026 die
    // beiden Tasks fuer „saskia.balder" entstanden: acht Minuten
    // auseinander, gleiche Thread-Kennung *und* gleicher Handle.
    //
    // Vor dem Anlegen wird der Stand deshalb erneuert. Vier Lesezugriffe sind
    // billiger als ein zweiter Datensatz im CRM, und hierher kommt nur, wer
    // ueberhaupt keinen Task gefunden hat.
    if (Date.now() - cuGeladen > CU_STAND_FRISCH) {
      try {
        await cuTasksLaden();
      } catch (e) {
        // Lieber spaeter anlegen als doppelt — hier entsteht kein Task.
        //
        // Die Einordnung bleibt die von cuRequest, sie darf hier nicht
        // pauschal zu „wiederholbar" werden: ein abgelehnter Token ist
        // blockierend, der Auftrag bleibt stehen und verbraucht keinen
        // Wiederholungszaehler. Ein Netzwerkfehler ist wiederholbar und kommt
        // von allein wieder. Alles andere — etwa eine falsche Listen-ID — ist
        // aussichtslos, und dann waere auch das Anlegen gescheitert.
        throw Object.assign(
          new Error('Stand aus ClickUp fehlt, ich lege es später an. ' + e.message),
          { wiederholbar: !!e.wiederholbar, blockierend: !!e.blockierend },
        );
      }
      if (cuTasks[tid]) return cuTasks[tid];
    }
    const w = handleVon(tid);
    const h = handle || (w && w.handle) || '';
    // Dieselbe Person kann zwei Unterhaltungen haben: eine als Partner-Nachricht,
    // eine als normale DM. Beide gehoeren in denselben Task — zwei Datensaetze
    // fuer eine Person sind im CRM schlimmer als eine Beschreibung mit zwei
    // Links. Es wird also kein zweiter angelegt, sondern angehaengt.
    //
    // Karteileichen zaehlen hier nicht mit, die sind absichtlich stillgelegt.
    if (h) {
      const schon = alleTasks().find((x) => !x.leiche && !(x.tids || []).includes(tid)
        && handleVonTask(x) === h);
      if (schon) {
        toast('@' + h + ' hat schon einen Task. Die Unterhaltung wird dort angehängt.');
        return threadAnhaengen(schon, tid);
      }
    }
    const rumpf = {
      name: taskName(h, titel),
      status: CU_STATUS_NEU,
      markdown_description: beschreibung(tid, h, w && w.bild),
    };
    const letzte = w && w.letzte ? msVonIso(w.letzte) : null;
    if (letzte) { rumpf.start_date = letzte; rumpf.start_date_time = false; }
    const t = await cuRequest('POST', '/list/' + encodeURIComponent(cuListe()) + '/task', rumpf);
    const angelegt = taskAufbereiten(t);
    // Die Antwort auf das Anlegen enthaelt die Beschreibung nicht immer zurueck,
    // deshalb Thread und Bild aus dem, was wir gerade geschickt haben.
    angelegt.tid = tid;
    // tids kommt aus der Beschreibung, und die liefert ClickUp beim Anlegen
    // nicht zurueck. Ohne diese Zeile stand der frische Task mit leerer
    // tids-Liste im Spiegel — fuer threadAnhaengen sah er dann aus wie einer
    // ohne Unterhaltung.
    if (!(angelegt.tids || []).length) angelegt.tids = [tid];
    angelegt.bild = angelegt.bild || (w && w.bild) || '';
    // Die Benutzer-ID steht noch in keiner Markerzeile — die traegt erst der
    // Auftrag „nutzer" nach. Im Spiegel gehoert sie trotzdem gleich hin, sonst
    // findet dieselbe Person aus dem anderen Postfach ihren Task nicht.
    angelegt.nutzer = angelegt.nutzer || (w && w.nutzer) || '';
    cuTasks[tid] = angelegt;
    if (angelegt.bild) cuBilder[angelegt.bild] = angelegt;
    if (angelegt.nutzer) cuNutzer[angelegt.nutzer] = angelegt;
    cuSpeichern();
    return cuTasks[tid];
  }

  async function cuFollowSetzen(taskId, an) {
    await cuTagSichern(CU_TAG, YELLOW);
    const pfad = '/task/' + taskId + '/tag/' + encodeURIComponent(CU_TAG);
    try {
      await cuRequest(an ? 'POST' : 'DELETE', pfad);
    } catch (e) {
      // Einen Tag zu entfernen, der gar nicht dran ist, ist kein Fehler.
      if (!an && !e.wiederholbar && !e.blockierend) return;
      throw e;
    }
  }

  // ---------- Warteschlange ----------
  // Jeder Klick wirkt sofort lokal und wird hier fuer ClickUp vorgemerkt. So bleibt
  // das Postfach bedienbar, auch wenn ClickUp klemmt.

  const warteschlange = () => GM_getValue(CU_QUEUE, []) || [];
  const warteschlangeSetzen = (w) => GM_setValue(CU_QUEUE, w);

  function vormerken(auftrag) {
    if (!cuEingerichtet()) return;
    // Fuer einen stillgelegten Task wird gar kein Auftrag vorgemerkt. Das muss
    // hier stehen und nicht erst beim Ausfuehren: abarbeiten() ruft am Ende
    // scanRows() auf, und scanRows merkt denselben Auftrag sofort wieder vor.
    // Ein Auftrag, der erst beim Ausfuehren verworfen wird, dreht deshalb
    // endlos im Kreis — am 06.10.2026 blieb damit das ganze Skript beim Laden
    // haengen, weil der Startdatums-Auftrag fuer eine Karteileiche sich selbst
    // immer wieder nachgelegt hat.
    const stillgelegt = cuTasks[auftrag.tid];
    if (stillgelegt && stillgelegt.leiche) return;
    const w = warteschlange();
    // Gleichartige Auftraege zum selben Thread ersetzen statt anhaengen
    const rest = w.filter((a) => !(a.art === auftrag.art && a.tid === auftrag.tid));
    rest.push(Object.assign({ zeit: Date.now(), versuche: 0 }, auftrag));
    warteschlangeSetzen(rest);
    abarbeiten();
  }

  // Uebernahme und Warteschlange duerfen nie gleichzeitig laufen, sonst legen
  // beide fuer dieselbe Unterhaltung einen Task an. Genau so entstand am
  // 30.09.2026 ein doppelter Eintrag, der anschliessend eine Markierung loeschte.
  let abarbeitenGeplant = null;
  async function abarbeiten() {
    if (cuLaeuft || !cuEingerichtet()) return;
    const w = warteschlange();
    if (!w.length) return;
    cuLaeuft = true;
    let fehlgeschlagen = null;
    try {
      while (warteschlange().length) {
        const alle = warteschlange();
        const auftrag = alle[0];
        try {
          await ausfuehren(auftrag);
          warteschlangeSetzen(warteschlange().slice(1));
        } catch (e) {
          fehlgeschlagen = e;
          if (e.blockierend) break;                    // stehen lassen, Josia muss ran
          if (e.wiederholbar && auftrag.versuche < 5) { // gleich nochmal versuchen
            alle[0] = Object.assign({}, auftrag, { versuche: auftrag.versuche + 1 });
            warteschlangeSetzen(alle);
            break;
          }
          warteschlangeSetzen(warteschlange().slice(1)); // aussichtslos, sonst blockiert er alles
          break;
        }
      }
    } catch (e) {
      fehlgeschlagen = e;   // Felder liessen sich nicht laden, Warteschlange bleibt unangetastet
    } finally {
      cuLaeuft = false;
    }
    if (fehlgeschlagen) {
      toast('ClickUp: ' + fehlgeschlagen.message);
      if (fehlgeschlagen.wiederholbar) {
        clearTimeout(abarbeitenGeplant);
        abarbeitenGeplant = setTimeout(abarbeiten, 30000);
      }
    }
    scanRows();
    if (panelOpen) renderPanel();
    updateLauncher();
  }

  async function ausfuehren(a) {
    // Ein abgeraeumtes Follow-up fuer eine Unterhaltung ohne Task ist nichts zu tun.
    // Sonst entstuende in ClickUp ein leerer Eintrag allein durch An- und Abklicken.
    if (a.art === 'follow' && !a.wert && !cuTasks[a.tid]) return;
    if (a.art === 'due' && !a.wert && !cuTasks[a.tid]) return;
    if (a.art === 'name' && !cuTasks[a.tid]) return;   // umbenennen legt nichts an
    if (a.art === 'letzte' && !cuTasks[a.tid]) return; // Datum legt nichts an
    if (a.art === 'prio' && !cuTasks[a.tid]) return;   // Prioritaet legt nichts an
    if (a.art === 'handle' && !cuTasks[a.tid]) return; // Handle legt nichts an
    // Faengt Auftraege ab, die schon in der gespeicherten Warteschlange lagen,
    // bevor der Tag gesetzt wurde. Neue entstehen keine mehr, darum kann das
    // hier nicht in eine Schleife laufen — siehe vormerken().
    if (cuTasks[a.tid] && cuTasks[a.tid].leiche) return;

    if (a.art === 'verbinden-handle') {
      // Verbindet eine Unterhaltung mit einem Task, der noch keine hat. Gesucht
      // wird entweder ueber den Handle oder, wenn keiner zu holen war, ueber die
      // Task-ID, die der Namensvergleich ermittelt hat.
      if (cuTasks[a.tid]) return;
      // Mit Task-ID wird im ganzen Bestand gesucht, denn beim Zusammenfuehren
      // hat das Ziel schon eine Unterhaltung. Ohne Task-ID geht es ueber den
      // Handle, und dann kommen nur Tasks ohne Unterhaltung in Frage.
      const ziel = a.taskId
        ? alleTasks().find((x) => x.taskId === a.taskId && !x.leiche)
        : cuOhneThread.find((x) => !x.tid && !x.leiche && handleVonTask(x) === a.handle);
      if (!ziel) return;
      await threadAnhaengen(ziel, a.tid, a.bild);
      return;
    }

    if (a.art === 'verbinden') {
      // Im Marketplace erfasster Task bekommt jetzt seine Unterhaltung. Die
      // Beschreibung wird nur ergaenzt, nicht ersetzt, damit eigene Notizen
      // darin erhalten bleiben.
      const ziel = cuBilder[a.bild];
      // Auch beim Ausfuehren, nicht nur beim Vormerken: Auftraege liegen im
      // GM-Speicher und ueberleben den Versionswechsel. Einer, der unter 9.3
      // noch auf eine Leiche zeigte, laeuft sonst nach dem Update los.
      if (!ziel || ziel.tid || ziel.leiche || cuTasks[a.tid]) return;
      const voll = await cuRequest('GET', '/task/' + ziel.taskId + '?include_markdown_description=true');
      const bisher = voll.markdown_description || voll.description || '';
      if (!threadAusText(bisher)) {
        const ig = isIG();
        const ergaenzt = bisher.replace(/\s*$/, '')
          + '\n\n[Unterhaltung ' + (ig ? 'auf Instagram' : 'im Postfach') + ' öffnen]('
          + postfachLink(a.tid, ig) + ')\n'
          + (ig ? 'igfu-ig: ' : 'igfu-thread: ') + a.tid;
        await cuRequest('PUT', '/task/' + ziel.taskId, { markdown_description: ergaenzt });
      }
      const w = handleVon(a.tid);
      const neuerName = taskName((w && w.handle) || ziel.titel, a.titel);
      // Name und Status gehen getrennt raus, obwohl eine Anfrage reichen
      // wuerde. Der Grund ist die Endstatus-Schranke: `ziel` kommt aus
      // cuBilder, und das steht im GM-Speicher — nach einem Neuladen also mit
      // dem Stand von vorgestern. Genau hierueber ist am 13.11.2026 im
      // Pruefstand ein Task auf „ignore" wieder auf „angeschrieben" gelandet.
      // Lehnt die Schranke den Status ab, soll die Verknuepfung trotzdem
      // durchlaufen: ein Auftrag, der scheitert, wird von scanRows sofort
      // wieder vorgemerkt und dreht im Kreis. Zusammen in einer Anfrage waere
      // mit dem Status auch der Name verloren.
      if (neuerName && neuerName !== ziel.titel) {
        await cuRequest('PUT', '/task/' + ziel.taskId, { name: neuerName });
        ziel.titel = neuerName;
      }
      if (darfSetzen(ziel.status, CU_STATUS_NEU)) {
        try {
          await cuRequest('PUT', '/task/' + ziel.taskId, { status: CU_STATUS_NEU });
          ziel.status = CU_STATUS_NEU;
        } catch (e) {
          if (!e.schranke) throw e;
        }
      }
      ziel.tid = a.tid;
      cuTasks[a.tid] = ziel;
      cuSpeichern();
      return;
    }
    const task = await cuTaskSichern(a.tid, a.titel);
    if (a.art === 'follow') {
      await cuFollowSetzen(task.taskId, !!a.wert);
      task.follow = !!a.wert;
      if (a.wert && follow[a.tid]) { follow[a.tid].inCu = true; saveFollow(); }
    } else if (a.art === 'due') {
      const ms = msVonIso(a.wert);
      await cuRequest('PUT', '/task/' + task.taskId, ms ? { due_date: ms, due_date_time: false } : { due_date: null });
      task.due = a.wert || '';
    } else if (a.art === 'letzte') {
      const ms = msVonIso(a.wert);
      if (ms) {
        // Frist zusammen mit dem Startdatum schicken. Einzeln abgeschickt
        // lehnt ClickUp das Startdatum ab, sobald es hinter der alten Frist
        // liegt.
        // Dieselbe Schranke wie beim Vormerken, weil ein Auftrag aus der
        // gespeicherten Warteschlange auch aelter sein kann als der Stand.
        if (task.letzte && a.wert <= task.letzte) return;
        const frist = fristFuer(task, a.wert);
        const nutzlast = { start_date: ms, start_date_time: false };
        const fms = msVonIso(frist);
        if (fms && frist !== task.due) { nutzlast.due_date = fms; nutzlast.due_date_time = false; }
        await cuRequest('PUT', '/task/' + task.taskId, nutzlast);
        task.letzte = a.wert;
        if (nutzlast.due_date) task.due = frist;
      }
    } else if (a.art === 'handle') {
      const h = String(a.wert || '').toLowerCase();
      // Steht im Marker schon ein anderer Handle, wird hier nichts angefasst.
      // Dieser Auftrag entsteht aus der Kontaktkarte und aus Josias Eingabe;
      // beides kann waehrend eines Wechsels der Unterhaltung an der falschen
      // Kennung landen. markerEintragen() ergaenzt nur und haette den Marker
      // in Ruhe gelassen — den *Namen* aber ueberschrieben, und damit stuende
      // beides im Widerspruch. Der Widerspruch wird gemeldet, nicht geloest.
      if (h && task.handle && task.handle !== h) {
        toast('Handle-Widerspruch bei „' + task.titel + '": gelesen „' + h
          + '", in der Markerzeile steht „' + task.handle
          + '". Nichts geändert — bitte von Hand entscheiden.');
        return;
      }
      if (h) {
        // Der Anzeigename kommt aus dem Task, nie aus `a.titel`. Dort steht der
        // Zeilentitel aus dem Postfach, und der hat hier nichts zu suchen: er
        // wuerde den Namen aus UpPromote ueberschreiben. Genau darueber sind am
        // 14.10.2026 Vorschautexte und fremde Zeilennamen in die Titel geraten.
        // Ergaenzt wird hier nur der Handle davor.
        // Erst der Marker, dann der Name. Das sind zwei Anfragen, und zwischen
        // ihnen kann es schiefgehen — Netz weg, Rate-Limit, Token abgelaufen.
        // Von den beiden moeglichen Halbzustaenden ist nur einer harmlos:
        //
        //   Marker ohne Namen  — der Namensauftrag holt den Namen beim
        //                        naechsten Lauf nach, er liest ja den Marker.
        //   Name ohne Marker   — bleibt fuer immer. Der Namensauftrag steigt
        //                        bei `if (!task.handle) return;` sofort aus,
        //                        der Tag „handle-fehlt" bleibt haengen, und
        //                        der Task findet seinen UpPromote-Zwilling
        //                        nie, weil die Zusammenfuehrung ueber den
        //                        Marker laeuft.
        //
        // Genau so stand „schonachselin — Selin🧊" (Task F) am
        // 11.11.2026 da: Handle im Namen, keine Markerzeile, daneben ein
        // zweiter Task mit demselben Handle aus UpPromote.
        await markerEintragen(task, 'igfu-handle', h);
        task.handle = h;
        const neuerName = taskName(h, rohTitel(task.titel));
        if (neuerName && neuerName !== task.titel) {
          await cuRequest('PUT', '/task/' + task.taskId, { name: neuerName });
          task.titel = neuerName;
        }
      }
    } else if (a.art === 'prio') {
      const urgent = a.wert === 'urgent';
      await cuRequest('PUT', '/task/' + task.taskId, { priority: urgent ? 1 : null });
      task.prio = urgent ? 'urgent' : '';
    } else if (a.art === 'name') {
      // Der Handle kommt aus der Markerzeile des Tasks, nie aus handleVon().
      // Markerzeile schlaegt Name — und damit auch den Seitenspeicher, der
      // aus Vorschautexten und Zeilentiteln lernt. Siehe handleMerken().
      if (!task.handle) return;
      const neu = taskName(task.handle, a.titel || rohTitel(task.titel));
      if (neu && neu !== task.titel) {
        await cuRequest('PUT', '/task/' + task.taskId, { name: neu });
        task.titel = neu;
      }
    } else if (a.art === 'nutzer') {
      const id = String(a.wert || '');
      if (id && !task.nutzer) {
        await markerEintragen(task, 'igfu-iguser', id);
        task.nutzer = id;
        if (!task.leiche) cuNutzer[id] = task;
        cuSpeichern();
      }
    } else if (a.art === 'notiz') {
      if (String(a.wert || '').trim()) {
        await cuRequest('POST', '/task/' + task.taskId + '/comment', { comment_text: a.wert, notify_all: false });
      }
    }
    cuSpeichern();
  }

  async function cuAktualisieren(erzwingen) {
    if (!cuEingerichtet() || cuLaeuft) return;
    if (!erzwingen && Date.now() - cuLetzterAbruf < 120000) return;
    cuLetzterAbruf = Date.now();
    try {
      // Einmal je Seitenaufruf: der Tag muss im Space liegen, sonst laesst er
      // sich weder vom Skript noch von Hand an einen Task haengen.
      await cuTagSichern(CU_TAG_LEICHE, ROT);
      await cuTasksLaden();
      zusammenfuehren();
      scanRows();
      if (panelOpen) renderPanel();
      updateLauncher();
    } catch (e) {
      toast('ClickUp: ' + e.message);
    }
  }

  // ClickUp gewinnt, aber nur fuer Markierungen, die dort auch wirklich schon
  // einmal angekommen sind. Das Merkmal dafuer ist inCu.
  //
  // Ohne diese Bedingung passiert Folgendes: Es genuegt, dass zu einer
  // Unterhaltung irgendein Task existiert, etwa durch einen Klick auf die
  // CRM-Pille oder durch eine abgebrochene Uebernahme. Der Task traegt dann
  // keinen Tag, der Abgleich liest das als „kein Follow-up" und loescht die
  // lokale Markierung. Genau so sind am 29.09.2026 drei Markierungen
  // verschwunden. Eine nie uebertragene Markierung darf ClickUp nicht anfassen.
  function zusammenfuehren() {
    let geaendert = false;
    for (const [tid, t] of Object.entries(cuTasks)) {
      if (t.follow && !follow[tid]) {
        follow[tid] = { title: t.titel, flaggedAt: Date.now(), due: t.due || '', note: '', inCu: true };
        geaendert = true;
      } else if (t.follow && follow[tid]) {
        if (follow[tid].due !== (t.due || '')) { follow[tid].due = t.due || ''; geaendert = true; }
        if (!follow[tid].inCu) { follow[tid].inCu = true; geaendert = true; }
      } else if (!t.follow && follow[tid] && follow[tid].inCu) {
        delete follow[tid];   // war drueben, wurde dort entfernt
        geaendert = true;
      }
    }
    if (geaendert) saveFollow();
  }

  // ---------- Thread-Daten aus Metas React-Zeilen lesen ----------
  // Jede Zeile der Thread-Liste bekommt von Meta ein thread-Objekt mit threadID
  // und title. Weil Meta Zeilen beim Umsortieren wiederverwendet, wird die ID bei
  // jedem Durchlauf neu gelesen und gegen den sichtbaren Namen geprüft.

  function threadFromFiber(fiber) {
    for (let i = 0; i < 4 && fiber; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (p && p.thread && p.thread.threadID) return p.thread;
    }
    return null;
  }

  function threadOf(row) {
    const key = Object.keys(row).find((k) => k.startsWith('__reactFiber$'));
    if (!key) return null;
    const fiber = row[key];
    const text = row.textContent || '';
    const candidates = [threadFromFiber(fiber), fiber.alternate && threadFromFiber(fiber.alternate)];
    return candidates.find((t) => t && t.title && text.includes(t.title)) || null;
  }

  // Im Hauptpostfach stehen auch Messenger- und WhatsApp-Unterhaltungen. Die
  // gehen uns nichts an, sonst haengen CRM-Pillen an Gespraechen, die mit
  // Affiliates nichts zu tun haben.
  //
  // Unterschieden wird ueber commPlatform. isPartnershipThread taugt dafuer
  // nicht: das steht am 05.10.2026 auch in der Partner-Ansicht auf false,
  // genau wie das kaputte isFollowUp. Partner-Unterhaltungen und normale DMs
  // sind an den Daten ohnehin nicht zu unterscheiden — der Unterschied ist
  // allein, in welcher Liste man steht. Fuer uns macht das keinen Unterschied,
  // beide sind INSTAGRAM_DIRECT und nutzen denselben Link.
  const istInstagram = (t) => !t.commPlatform || t.commPlatform === 'INSTAGRAM_DIRECT';

  // ---------- Die Unterhaltungsliste auf instagram.com ----------
  // Die Kennung steht an `props.threadRef.thread_key` — genau die, die in der
  // Adresse /direct/t/<id>/ steht. Entscheidend: sie ist aus der Liste lesbar,
  // ohne eine Unterhaltung zu oeffnen. Oeffnen wuerde sie als gelesen
  // markieren, und das kommt nicht in Frage.
  //
  // Name, Vorschau, Zeit und Lesestatus liegen dagegen nicht in den Props,
  // sondern nur im Relay-Speicher — gerendert stehen sie als Zeilen im Text der
  // Zeile:
  //     [0] Name            „stadtpedal"
  //     [1] Vorschau        „You: …" | „Liked a message" | „3 new messages"
  //     [2] Relativzeit     „10m" | „6h" | „3d" | „2w"
  //     [3] „Unread"        nur wenn ungelesen
  const IG_ZEIT = /^(\d+)\s*([smhdw])$/i;
  const IG_SPANNE = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 7 * 86400000 };

  // Instagram nennt nur den Abstand, nie den Zeitpunkt. Fuer die Nachfass-Frist
  // reicht Tagesgenauigkeit, und genau die liefert die Umrechnung.
  function igZeitpunkt(text) {
    const m = IG_ZEIT.exec(String(text || '').trim());
    if (!m) return 0;
    return Date.now() - Number(m[1]) * (IG_SPANNE[m[2].toLowerCase()] || 0);
  }

  // Die sichtbaren Zeilen eines Elements. innerText bildet die Umbrueche ab,
  // die hier die Struktur tragen — textContent zoege alles zu einem Klumpen
  // zusammen. jsdom kennt innerText nicht, deshalb der Rueckfall ueber die
  // Blattelemente; der liefert dieselbe Reihenfolge.
  function zeilenText(el) {
    const teile = [];
    for (const kind of el.children) {
      // Der eigene Knopfstreifen haengt als Kind in der Zeile. Er muss hier
      // raus, sonst liest sich das Skript seine eigene Beschriftung ein — und
      // „Ungelesen" auf einem Chip waere dann Metas Lesestatus. Genau so
      // wurde aus einer blossen Reaktion eine offene Nachricht.
      if (kind.classList && kind.classList.contains('igfu-tags')) continue;
      const roh = typeof kind.innerText === 'string' ? kind.innerText : kind.textContent;
      for (const z of String(roh || '').split('\n')) teile.push(z);
    }
    return teile.map((x) => String(x || '').trim()).filter((x) => x && x !== '·');
  }

  function igHostUnter(fiber, tiefe) {
    if (!fiber || (tiefe || 0) > 14) return null;
    if (fiber.stateNode && fiber.stateNode.nodeType === 1) return fiber.stateNode;
    return igHostUnter(fiber.child, (tiefe || 0) + 1);
  }

  // Die Benutzer-ID des Gegenuebers aus einem Eintrag in `users`.
  //
  // Bis Oktober 2026 stand sie schlicht als `id` am Objekt. Seit einem Umbau
  // liefert Instagram dort nur noch eine Relay-Referenz:
  //
  //     { __fragments: {...}, __id: 'XDTUserDict:900000085', __fragmentOwner: {...} }
  //
  // `id` ist weg, und damit lief `userID` still auf den Leerstring. Am
  // 23.10.2026 an der echten Liste gemessen: kein einziger Eintrag hatte noch
  // ein `id`, und seit etwa dem 22.10. bekam kein neuer Task mehr eine
  // `igfu-iguser:`-Zeile — zu sehen an ilona_k58, dessen Unterhaltung das
  // Skript vor sich hatte.
  //
  // **Dieselbe ID-Welt wie vorher.** Gegengehalten an reimann_floris: in
  // ClickUp steht `igfu-iguser: 900000085`, im DOM `XDTUserDict:900000085`.
  // Der Bestand bleibt also gueltig, nur der Zugriffsweg war weg.
  //
  // `id` wird weiter zuerst gelesen, damit ein Rueckbau bei Instagram nichts
  // kostet.
  function nutzerIDVon(u) {
    if (!u) return '';
    if (u.id) return String(u.id);
    const m = /([0-9]{3,})\s*$/.exec(String(u.__id || ''));
    return m ? m[1] : '';
  }

  // Welches der beiden Postfaecher. Nur die beiden bekannten Werte werden
  // zugeordnet; ein unbekannter Untertyp ergibt den Leerstring, damit eine
  // neue Sorte Unterhaltung nicht stillschweigend als normale DM gilt.
  const POSTFACH = { IGD_BC_PARTNERSHIP: 'partner', IG_BUSINESS_ACCOUNT_ONE_TO_ONE: 'normal' };
  const postfachArt = (untertyp) => POSTFACH[String(untertyp || '')] || '';

  // Welche Unterhaltung in welchem Postfach liegt, haelt der Browser fest.
  //
  // Bewusst *nicht* in der Task-Beschreibung: dort stuende es fuer alle drei
  // Rechner, kostete aber beim ersten Lauf eine Schreibanfrage je Task, und
  // die Beschreibung wird ohnehin gerade umgebaut. Der Preis dafuer: auf einem
  // frischen Rechner ist der Postfach-Knopf grau, bis beide Listen einmal
  // offen waren. Das erledigt sich im normalen Arbeiten von selbst.
  //
  // Raten verbietet sich: an der Kennung ist die Herkunft nicht abzulesen. Am
  // 23.10.2026 nachgemessen — normale DMs tragen 15- bis 17-stellige
  // Kennungen, Partner-Unterhaltungen 16- bis 17-stellige, die Bereiche
  // ueberlappen.
  const KEY_POSTFACH = 'igfu:postfachart:v1';
  const postfaecher = () => GM_getValue(KEY_POSTFACH, {}) || {};
  function postfachMerken(tid, art) {
    if (!tid || !art) return;
    const alle = postfaecher();
    if (alle[tid] === art) return;
    alle[tid] = art;
    GM_setValue(KEY_POSTFACH, alle);
  }
  const postfachVon = (tid) => postfaecher()[tid] || '';

  function igRows() {
    // Je Unterhaltung der Knoten, an dem React den threadRef haengen hat, dazu
    // die Benutzer-ID des Gegenuebers.
    //
    // `users` traegt am 14.10.2026 in beiden Postfaechern genau einen Eintrag,
    // und nie das eigene Konto — in den Partner-Nachrichten wie in den normalen
    // DMs, gemessen an der echten Liste. Die ID bleibt ueber ein Neuladen
    // gleich, und fuer dieselbe Person ist sie in beiden Ordnern dieselbe,
    // obwohl die Thread-Kennungen verschieden sind: an der echten Liste
    // nachgemessen hatte dieselbe Person als Partner-Nachricht und als DM zwei
    // verschiedene Kennungen, aber ein und dieselbe Benutzer-ID.
    //
    // Damit ist sie der einzige Schluessel, der ohne Oeffnen der Unterhaltung
    // aus der Liste zu holen ist. Bei mehr als einem Eintrag waere nicht
    // entscheidbar, wer gemeint ist — dann lieber keine ID als eine geratene.
    const traeger = new Map();
    for (const el of document.querySelectorAll('div')) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (!key) continue;
      let f = el[key];
      for (let i = 0; i < 6 && f; i++) {
        const p = f.memoizedProps;
        const r = p && p.threadRef;
        if (r && r.thread_key && !traeger.has(String(r.thread_key))) {
          const nutzer = Array.isArray(r.users) ? r.users : [];
          traeger.set(String(r.thread_key), {
            fiber: f,
            userID: nutzer.length === 1 ? nutzerIDVon(nutzer[0]) : '',
            art: postfachArt(r.thread_subtype),
          });
        }
        f = f.return;
      }
    }
    // Der Startknoten jeder Zeile, bevor geklettert wird. Daran wird erkannt,
    // wann ein Aufstieg die eigene Zeile verlassen hat.
    const anker = [];
    for (const [tid, t] of traeger) {
      const el = igHostUnter(t.fiber, 0);
      if (el) anker.push([tid, el]);
    }
    const out = [];
    for (const [tid, t] of traeger) {
      // Vom Traeger nach oben, bis die Zeile Text hat. Darunter liegt nur das
      // Profilbild, und das traegt keinen Namen.
      //
      // Der Aufstieg endet zwingend an der Zeilengrenze. Ohne diese Schranke
      // klettert er in den Behaelter, der *alle* Zeilen enthaelt, und dann ist
      // `teile[0]` der Name der ersten Zeile der Liste statt der eigenen. Genau
      // so trugen am 14.10.2026 mehrere Tasks den Namen einer fremden Zeile,
      // einer sogar den Handle einer anderen Person. Lieber keine Zeile als
      // eine mit fremdem Namen.
      let el = igHostUnter(t.fiber, 0);
      let hoch = 0;
      while (el && zeilenText(el).join('').length < 3 && hoch < 6) {
        const oben = el.parentElement;
        if (!oben) break;
        if (anker.some(([fremd, fEl]) => fremd !== tid && oben.contains(fEl))) break;
        el = oben;
        hoch += 1;
      }
      if (!el) continue;
      const teile = zeilenText(el);
      if (!teile.length) continue;
      // Zeitweise rendert Instagram Name und Vorschau in einem Textknoten, ohne
      // Umbruch dazwischen. Dann steht im Titel so etwas wie
      // „Hanne | Trailrun | RadelnYou: Hi Hanne," — und genau so landete das
      // auch schon in ClickUp. Die Vorschau faengt erkennbar mit „You: " oder
      // „Du: " an; alles ab dort gehoert nicht mehr zum Namen.
      const titel = String(teile[0] || '').split(/(?:You|Du):\s/)[0].trim().slice(0, 120);
      const ungelesen = teile.includes('Unread') || teile.includes('Ungelesen');
      // Fuer den Nachfass-Sammler: der Stand *vor* dem Oeffnen. Die offene
      // Zeile wird ausgelassen, sie ist ab dem Klick ohnehin gelesen.
      if (tid !== ((IG_OFFEN.exec(location.pathname) || [])[2] || '')) igLesestand.set(tid, ungelesen);
      // Und die Benutzer-ID je Unterhaltung, auch fuer die offene: daran
      // findet der Sammler den Task, wenn die Unterhaltung (noch) nicht am
      // Task haengt — siehe sammlerTask().
      if (t.userID) igNutzer.set(tid, t.userID);
      const zeit = teile.map(igZeitpunkt).find((z) => z) || 0;
      out.push([el, {
        threadID: tid,
        userID: t.userID,
        postfach: t.art,
        title: titel,
        timestamp: zeit,
        // Bei ungelesenen ersetzt Instagram die Vorschau durch „N new messages".
        // Der Text geht dadurch verloren — der Lesestatus sagt aber ohnehin,
        // dass das Gegenueber zuletzt geschrieben hat.
        snippet: teile[1] || '',
        participantProfileURIs: (() => { const b = el.querySelector('img'); return b ? [b.src] : []; })(),
        commPlatform: 'INSTAGRAM_DIRECT',
        isRead: !ungelesen,
      }]);
    }
    return out;
  }


  // ======================= Nachfass-Sammler =========================
  //
  // Liest den sichtbaren Verlauf einer geoeffneten Unterhaltung mit, damit die
  // Nachfass-Eintraege (Log am Task, Entwuerfe) aus dem echten Verlauf
  // entstehen statt aus dem, was ClickUp ohnehin zeigt. Briefing 8.3: kein
  // unbeaufsichtigter Lauf — Josia klickt die Kandidaten durch, das Skript
  // liest mit. Es oeffnet nichts, scrollt nichts und klickt nichts.
  //
  // Gelesen wird nur bei Nachfass-Kandidaten: Task verbunden, Frist heute oder
  // frueher, kein Endstatus, keine Karteileiche. Alles andere bleibt
  // unberuehrt (Entscheidung Josia, 30.11.2026).
  //
  // Wohin: in einen Korb im Tampermonkey-Speicher, und von dort per Knopf als
  // Datei hinaus. Nie nach ClickUp. In ClickUp landet spaeter nur die
  // Zusammenfassung — der Korb ist kein Archiv: er leert sich beim Export und
  // verwirft jede Unterhaltung spaetestens nach KORB_TAGE Tagen.
  //
  // Aufbau der Seite, am 30.11.2026 an einer echten Unterhaltung vermessen
  // (nur Struktur, kein Inhalt):
  //   - Jede Nachrichtenzeile traegt am React-Fiber `currentMessageRef` mit
  //     id, timestamp_ms (Millisekunden als Zeichenkette), sender_fbid und
  //     tombstone_reason (geloeschte Nachricht).
  //   - Weiter unten haengt `messageRef.content.__typename`:
  //     SlideMessageText, SlideMessageXMAContent (geteilter Beitrag, Story),
  //     andere fuer Medien.
  //   - Der Text steht in [role="presentation"] div[dir="auto"]. Daneben in
  //     derselben Zeile: Datumstrenner, Reaktionen (Knopf mit Emoji) und die
  //     unsichtbaren Titel der Aktionssymbole — die gehoeren nicht dazu.
  //   - Wer schrieb, steht in aria-label „React to message from <handle>"
  //     (deutsch „… von <handle>"). Beim eigenen Konto ist das der eigene
  //     Handle.
  //   - Die Liste ist virtualisiert: nur die sichtbaren Zeilen tragen Inhalt,
  //     die anderen sind leer. Darum wird bei jedem Takt nachgesammelt und
  //     ueber die Nachrichten-ID zusammengefuehrt. Wer aeltere Nachrichten
  //     will, scrollt selbst hoch.

  const KORB = 'nachfass:korb:v1';
  const KORB_TAGE = 7;
  const IG_SELBST_FBID = 'ig:selbst-fbid:v1';
  const SAMMLER_TAKT = 3000;
  const SAMMLER_NACHPROBE = 700;
  const SAMMLER_MAX_NACHRICHTEN = 400;
  // So viele Nachrichten zeigt Instagram beim Oeffnen einer Unterhaltung (11.6).
  const IG_SICHTBAR_BLOCK = 20;
  const SAMMLER_MAX_TEXT = 4000;

  // Lesestand der Listenzeilen, bevor eine Unterhaltung geoeffnet wurde. Wird
  // in igRows() gefuellt — nur fuer Zeilen, die gerade *nicht* offen sind,
  // sonst saehe man nach dem Oeffnen nur noch „gelesen".
  const igLesestand = new Map();
  // Benutzer-ID je Thread-Kennung, aus den Listenzeilen.
  const igNutzer = new Map();

  // Der Task zur offenen Unterhaltung.
  //
  // Bis 10.1 nur ueber cuTasks[tid]. Das traf im normalen Postfach nicht:
  // Partner-Unterhaltung und normale DM derselben Person sind verschiedene
  // Threads mit verschiedenen Kennungen (am 30.11.2026 an der echten Liste
  // nachgemessen: dieselbe Benutzer-ID, zwei Kennungen), und am Task steht
  // oft nur die Partner-Kennung. Das Anhaengen der zweiten Kennung laeuft
  // ueber die Warteschlange und kommt spaet oder — wenn die Zeile nie in der
  // Liste stand — gar nicht. Deshalb hier dieselben Schluessel wie beim
  // Verbinden: erst die Kennung, dann die Benutzer-ID (stabil und in beiden
  // Postfaechern gleich), zuletzt der aus der Karte gelesene Handle, aber nur
  // bei genau einem Treffer.
  function sammlerTask(tid) {
    const direkt = cuTasks[tid];
    if (direkt && !direkt.leiche) return { task: direkt, ueber: 'kennung' };
    const uid = igNutzer.get(tid);
    const perNutzer = uid && cuNutzer[uid];
    if (perNutzer && !perNutzer.leiche) return { task: perNutzer, ueber: 'nutzer' };
    const h = handleVon(tid);
    const handle = String((h && h.quelle === 'karte' && h.handle) || '').toLowerCase();
    if (handle) {
      const treffer = alleTasks().filter((x) => !x.leiche
        && String(handleVonTask(x) || '').toLowerCase() === handle);
      if (treffer.length === 1) return { task: treffer[0], ueber: 'handle' };
    }
    return direkt ? { task: direkt, ueber: 'kennung' } : null;
  }

  const TAG_VERLAUF_HOLEN = 'verlauf-holen';

  function korbLaden() {
    const k = GM_getValue(KORB, null);
    const roh = k && typeof k === 'object' && k.unterhaltungen ? k.unterhaltungen : {};
    // Haltbarkeit: nach KORB_TAGE weg, gezaehlt ab dem ersten Mitlesen.
    const grenze = Date.now() - KORB_TAGE * 86400000;
    let weg = false;
    for (const [tid, u] of Object.entries(roh)) {
      if (!u || !(u.erfasst > grenze)) { delete roh[tid]; weg = true; }
    }
    if (weg) GM_setValue(KORB, { unterhaltungen: roh });
    return roh;
  }
  const korbSpeichern = (u) => GM_setValue(KORB, { unterhaltungen: u });

  function korbZahlen() {
    const liste = Object.values(korbLaden());
    return {
      unterhaltungen: liste.length,
      nachrichten: liste.reduce((n, x) => n + Object.keys(x.nachrichten || {}).length, 0),
    };
  }

  // Ein Kandidat im Sinne des Nachfassens. Dieselben Schranken wie ueberall:
  // Endstatus und Karteileiche fasst keine Automatik an, auch nicht lesend.
  //
  // Seit 10.8 zaehlt auch ein Task mit dem Tag „verlauf-holen", gleich welche
  // Frist: So kann die Nachfass-Sitzung gezielt Verlaeufe anfordern (etwa
  // einen Task mit Frist in zwei Wochen), ohne dass Josia etwas oeffnet. Den
  // Tag setzt und entfernt die Nachfass-Sitzung; das Skript liest ihn nur.
  function nachfassKandidat(task) {
    if (!task || task.leiche || istEndstatus(task.status)) return false;
    if ((task.tags || []).includes(TAG_VERLAUF_HOLEN)) return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(task.due || '')) return false;
    return task.due <= isoVonMs(Date.now());
  }

  // Inhalte, die nicht gesammelt werden duerfen, auch wenn sie im Verlauf
  // stehen. § 139b Abs. 2 AO: die 11-stellige Steuer-ID darf nicht erhoben
  // werden. Bankverbindungen gehoeren ebenfalls nicht in einen Nachfass-Korb.
  function sammelText(t) {
    return String(t || '')
      .replace(/(^|[^0-9])\d{11}(?![0-9])/g, '$1[11-stellige Zahl entfernt]')
      .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g, '[IBAN entfernt]')
      .slice(0, SAMMLER_MAX_TEXT);
  }

  function nachrichtenArt(typ, text, z) {
    const t = String(typ || '');
    if (t === 'SlideMessageText' || (!t && text)) return 'text';
    if (/XMA/i.test(t)) return 'geteilt';
    if (/voice|audio/i.test(t)) return 'sprachnachricht';
    if (/video/i.test(t)) return 'video';
    if (/image|photo|media|sticker|gif/i.test(t)) return 'bild';
    if (z && z.querySelector('audio')) return 'sprachnachricht';
    if (z && z.querySelector('video')) return 'video';
    if (z && z.querySelector('img')) return 'bild';
    return 'anhang';
  }
  const ART_ANZEIGE = { geteilt: '[geteilter Inhalt]', sprachnachricht: '[Sprachnachricht]',
    video: '[Video]', bild: '[Bild]', anhang: '[Anhang]' };

  // Die Nachrichten, die gerade gerendert sind. Liefert nur Zeilen mit Inhalt.
  function igNachrichtenLesen() {
    const wurzel = document.querySelector('[role="main"]') || document.body;
    const zeilen = new Map();
    const typen = new Map();
    for (const e of wurzel.querySelectorAll('div')) {
      const key = Object.keys(e).find((k) => k.startsWith('__reactFiber$'));
      if (!key) continue;
      let f = e[key];
      for (let i = 0; i < 6 && f; i++, f = f.return) {
        const p = f.memoizedProps;
        if (!p) continue;
        if (p.messageRef && p.messageRef.id && p.messageRef.content) {
          typen.set(String(p.messageRef.id), p.messageRef.content.__typename || '');
        }
        const m = p.currentMessageRef;
        if (m && m.id) {
          // Das erste Element in Dokumentreihenfolge ist das aeusserste — und
          // nur das umfasst die ganze Zeile samt Aktionssymbolen.
          if (!zeilen.has(String(m.id))) zeilen.set(String(m.id), { z: e, m });
          break;
        }
      }
    }
    const out = [];
    for (const [id, { z, m }] of zeilen) {
      if (m.tombstone_reason) continue;   // geloescht
      const sichtbar = String(z.innerText || z.textContent || '').trim();
      if (!sichtbar) continue;            // nicht gerendert, kommt spaeter
      const text = [...z.querySelectorAll('[role="presentation"] div[dir="auto"]')]
        .map((x) => String(x.innerText || x.textContent || '').trim()).filter(Boolean).join('\n');
      let von = '';
      for (const x of z.querySelectorAll('[aria-label]')) {
        const r = /(?:from|von)\s+([A-Za-z0-9._]{2,30})/.exec(x.getAttribute('aria-label') || '');
        if (r) { von = r[1].toLowerCase(); break; }
      }
      out.push({ id, zeit: Number(m.timestamp_ms) || 0, fbid: String(m.sender_fbid || ''), von,
        art: nachrichtenArt(typen.get(id), text, z), text });
    }
    return out;
  }

  let sammlerVorig = '';
  // Warum der Sammler bei einer Unterhaltung (nicht) gelesen hat — fuer die
  // Zusammenfassung am Ende des Tab-Laufs.
  const sammlerGrund = new Map();
  let sammlerNachprobe = null;
  const sammlerGemeldet = new Set();

  function sammlerTakt() {
    if (!isIG() || !isInbox()) { sammlerVorig = ''; return; }
    const m = IG_OFFEN.exec(location.pathname);
    const tid = m ? m[2] : '';
    if (!tid) { sammlerVorig = ''; return; }
    // Erst beim zweiten Takt auf derselben Unterhaltung lesen. Beim Wechsel
    // steht die neue Adresse fuer einen Moment neben dem alten Verlauf —
    // dieselbe Luecke, die karteStabil() fuer den Handle schliesst.
    if (sammlerVorig !== tid) {
      sammlerVorig = tid;
      clearTimeout(sammlerNachprobe);
      sammlerNachprobe = setTimeout(sammlerTakt, SAMMLER_NACHPROBE);
      return;
    }
    // Jeder Ausstieg hinterlaesst seinen Grund (10.5). Der erste echte
    // Tab-Lauf (30.11.2026) oeffnete 234 Unterhaltungen und brachte 28 in den
    // Korb, ohne dass irgendwo stand, warum die anderen fehlten.
    const grund = (g) => { sammlerGrund.set(tid, g); };
    const fund = sammlerTask(tid);
    const task = fund && fund.task;
    if (!task) return grund('kein Task');
    if (!nachfassKandidat(task)) {
      return grund(task.leiche ? 'Karteileiche' : istEndstatus(task.status) ? 'Endstatus'
        : !task.due ? 'keine Frist' : 'Frist noch nicht erreicht');
    }
    const gelesen = igNachrichtenLesen();
    if (!gelesen.length) return grund('keine Nachrichten sichtbar');

    const selbst = eigenerHandle().toLowerCase();
    const zielHandle = String(handleVonTask(task) || '').toLowerCase();
    // Die eigene Absender-Kennung merken. Damit laesst sich die Richtung auch
    // bei Zeilen bestimmen, an denen (noch) kein aria-label haengt.
    let selbstFbid = String(GM_getValue(IG_SELBST_FBID, '') || '');
    for (const n of gelesen) {
      if (n.von && selbst && n.von === selbst && n.fbid && n.fbid !== selbstFbid) {
        selbstFbid = n.fbid;
        GM_setValue(IG_SELBST_FBID, selbstFbid);
      }
    }
    const eigen = (n) => (n.von && selbst && n.von === selbst) || (selbstFbid && n.fbid === selbstFbid);
    // Schranke gegen den fremden Verlauf, seit 10.5 ueber die Absender-
    // Kennungen statt ueber den Namen im aria-label.
    //
    // Bis 10.4 wurde verworfen, sobald im Label ein anderer Name stand als der
    // Handle des Tasks. Das Label ist aber nicht verlaesslich der Handle (es
    // kann der Anzeigename sein, und Handles aendern sich) — damit fiel im
    // Zweifel die ganze Unterhaltung weg. Jetzt gilt:
    //   - Eine 1:1-Unterhaltung hat genau ein Gegenueber. Stehen zwei
    //     verschiedene fremde Absender-Kennungen in der Ansicht, ist sie
    //     gemischt: verwerfen.
    //   - Die Kennung des Gegenuebers wird am Korb-Eintrag gemerkt. Taucht beim
    //     naechsten Lesen eine andere auf, gehoert die Ansicht nicht hierher.
    //   - Nennt ein Label den Handle eines *anderen* Tasks im CRM, ist das ein
    //     sicheres Zeichen fuer die falsche Unterhaltung: verwerfen.
    const fremde = new Set(gelesen.filter((n) => !eigen(n) && n.fbid).map((n) => n.fbid));
    if (selbst && fremde.size > 1) return grund('fremde Absender verworfen');
    const vorher = (korbLaden()[tid] || {}).gegenueberFbid;
    if (vorher && fremde.size === 1 && !fremde.has(vorher)) return grund('fremde Absender verworfen');
    for (const n of gelesen) {
      if (!n.von || n.von === selbst || n.von === zielHandle) continue;
      if (alleTasks().some((x) => !x.leiche && String(handleVonTask(x) || '').toLowerCase() === n.von)) {
        return grund('fremde Absender verworfen');
      }
    }

    const korb = korbLaden();
    const neu = !korb[tid];
    const u = korb[tid] || {
      tid,
      erfasst: Date.now(),
      // null heisst: die Zeile war vor dem Oeffnen nicht zu sehen, etwa beim
      // Oeffnen ueber einen Link. Dann ist der Lesestand unbekannt, nicht „gelesen".
      warUngelesen: igLesestand.has(tid) ? igLesestand.get(tid) : null,
      nachrichten: {},
    };
    u.taskId = task.taskId;
    u.zuordnung = fund.ueber;
    u.handle = zielHandle;
    u.status = task.status;
    u.due = task.due;
    u.postfach = m[1] ? 'partner' : 'normal';
    u.aktualisiert = Date.now();
    // Instagram zeigt beim Oeffnen nur die juengsten Nachrichten (ein Block von
    // 20), aeltere erst beim Hochscrollen. Sind so viele zu sehen, kann der
    // Verlauf laenger sein — wie bei Meta (11.6). Bis 11.5 blieb das Feld hier
    // immer false, die Nachfass-Sitzung hielt gekuerzte Verlaeufe fuer ganz.
    u.abgeschnitten = gelesen.length >= IG_SICHTBAR_BLOCK;
    let dazu = 0;
    for (const n of gelesen) {
      let richtung = '?';
      if (eigen(n)) richtung = 'ich';
      else if (n.fbid && fremde.has(n.fbid)) richtung = 'gegenueber';
      else if (n.von && selbst) richtung = 'gegenueber';
      const alt = u.nachrichten[n.id];
      if (!alt) dazu += 1;
      u.nachrichten[n.id] = {
        zeit: n.zeit,
        von: richtung === '?' && alt ? alt.von : richtung,
        art: n.art,
        text: sammelText(n.text),
      };
    }
    // Obergrenze: die aeltesten fallen heraus. Ein Nachfass braucht den
    // juengsten Stand, nicht das ganze Jahr.
    const ids = Object.keys(u.nachrichten);
    if (ids.length > SAMMLER_MAX_NACHRICHTEN) {
      ids.sort((a, b) => u.nachrichten[a].zeit - u.nachrichten[b].zeit);
      for (const id of ids.slice(0, ids.length - SAMMLER_MAX_NACHRICHTEN)) delete u.nachrichten[id];
    }
    if (fremde.size === 1) u.gegenueberFbid = [...fremde][0];
    korb[tid] = u;
    korbSpeichern(korb);
    grund('gelesen');
    if (neu || !sammlerGemeldet.has(tid)) {
      sammlerGemeldet.add(tid);
      toast('Sammler: Verlauf mitgelesen (' + Object.keys(u.nachrichten).length + ' Nachrichten).'
        + (u.warUngelesen ? ' War ungelesen – bei Bedarf in Instagram wieder auf ungelesen setzen.' : ''));
    } else if (dazu) {
      toast('Sammler: ' + dazu + ' weitere Nachricht(en) mitgelesen.');
    }
  }

  // Die Datei fuer die Nachfass-Sitzung. Format bewusst schlicht und
  // versioniert, damit der Leser auf der anderen Seite pruefen kann, was er
  // vor sich hat.
  function korbDatei() {
    const unterhaltungen = Object.values(korbLaden()).map((u) => ({
      tid: u.tid,
      postfach: u.postfach,
      taskId: u.taskId,
      // true: nur die 20 juengsten gelesen (Meta oder Ansicht), der Verlauf kann laenger sein.
      abgeschnitten: !!u.abgeschnitten,
      // kennung | nutzer | handle | api — woran der Task gefunden wurde.
      zuordnung: u.zuordnung || 'kennung',
      handle: u.handle,
      status: u.status,
      frist: u.due,
      warUngelesen: u.warUngelesen,
      erfasst: new Date(u.erfasst).toISOString(),
      nachrichten: Object.entries(u.nachrichten || {})
        .map(([id, n]) => ({ id, zeit: n.zeit ? new Date(n.zeit).toISOString() : '', von: n.von,
          art: n.art, text: n.text || ART_ANZEIGE[n.art] || '' }))
        .sort((a, b) => (a.zeit < b.zeit ? -1 : a.zeit > b.zeit ? 1 : 0)),
    }));
    return JSON.stringify({
      format: 'nachfass-korb',
      formatVersion: 1,
      skript: VERSION,
      exportiert: new Date().toISOString(),
      eigenesKonto: eigenerHandle(),
      // Zahlen des letzten Tab-Laufs, ohne Namen: wie viele gelesen, wie viele
      // aus welchem Grund nicht. Damit sieht die Nachfass-Sitzung, was fehlt.
      letzterLauf: (() => {
        const l = laufStand();
        return l && l.gruende ? { ziele: l.ziele.length, gruende: l.gruende, ohneKennung: l.ohne || 0 } : null;
      })(),
      // Der letzte Druck auf „Fällige Verläufe holen" (10.9), nur Zahlen.
      letzterAbruf: (() => {
        const a = GM_getValue(ABRUF, null);
        return a && a.wann ? Object.assign({}, a, { wann: new Date(a.wann).toISOString() }) : null;
      })(),
      metaTokenHinterlegt: !!metaToken(),
      metaStatus: GM_getValue(META_STATUS, null),
      unterhaltungen,
    }, null, 2);
  }

  function korbExportieren() {
    const z = korbZahlen();
    if (!z.unterhaltungen) { toast('Der Sammler-Korb ist leer.'); return false; }
    const inhalt = korbDatei();
    const d = new Date();
    const stempel = isoVonMs(d.getTime()) + '-' + String(d.getHours()).padStart(2, '0')
      + String(d.getMinutes()).padStart(2, '0');
    const a = document.createElement('a');
    a.download = 'nachfass-korb-' + stempel + '.json';
    const blobGeht = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      && typeof Blob !== 'undefined';
    a.href = blobGeht
      ? URL.createObjectURL(new Blob([inhalt], { type: 'application/json' }))
      : 'data:application/json;charset=utf-8,' + encodeURIComponent(inhalt);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      if (blobGeht) URL.revokeObjectURL(a.href);
    }, 1000);
    // Nach dem Export ist der Korb leer — er ist Durchgang, nicht Ablage.
    korbSpeichern({});
    sammlerGemeldet.clear();
    toast('Korb exportiert: ' + z.unterhaltungen + ' Unterhaltung(en), ' + z.nachrichten
      + ' Nachrichten. Der Korb ist jetzt leer.');
    return true;
  }

  function korbLeeren() {
    korbSpeichern({});
    sammlerGemeldet.clear();
    toast('Sammler-Korb geleert.');
  }

  // ---------- Ablage ohne Knopf (11.0) ----------
  // Josia am 02.12.2026: Korb und Hochladen von Hand sind zu kompliziert.
  // Am Ende des Tageslaufs legt das Skript die Datei per GM_download in einen
  // festen Unterordner der Downloads, ohne Speichern-Dialog, und leert den
  // Korb — aber nur, wenn Tampermonkey den Download bestaetigt. Der
  // Unterordner klappt nur im Download-Modus „Browser API" (Bedienung,
  // „Tampermonkey einmal einstellen"). In anderen Modi kann die Datei direkt
  // in den Downloads landen; die Tagessitzung sucht deshalb in beiden.
  const ABLAGE_ORDNER = 'tzampas-nachfass';
  const ABLAGE = 'nachfass:ablage:v1';

  function korbDateiname() {
    const d = new Date();
    return 'nachfass-korb-' + isoVonMs(d.getTime()) + '-' + String(d.getHours()).padStart(2, '0')
      + String(d.getMinutes()).padStart(2, '0') + '.json';
  }

  function ablageText() {
    const a = GM_getValue(ABLAGE, null);
    if (!a || !a.wann) return '';
    if (a.ok && a.leer) return 'Letzte Ablage (' + datumKurz(a.wann) + '): Korb war leer, keine Datei.';
    if (a.ok) return 'Letzte Ablage (' + datumKurz(a.wann) + '): ' + a.unterhaltungen + ' Unterhaltung(en) in Downloads/' + a.datei + '.';
    return 'Letzte Ablage (' + datumKurz(a.wann) + ') fehlgeschlagen: ' + a.fehler + '. Der Korb ist erhalten.';
  }

  // art: 'auto' (Tageslauf) oder 'hand' (Knopf). Gibt 'ok', 'leer' oder
  // 'fehler' zurueck.
  // Hoechstens eine Ablage zugleich, ueber alle Tabs (11.1). Am 02.12.2026
  // legten zwei Tabs 3 s nacheinander je eine Datei mit fast demselben Korb
  // ab. Die Sperre verfaellt nach zwei Minuten, falls ein Tab mittendrin
  // geschlossen wird.
  const ABLAGE_SPERRE = 'nachfass:ablage:sperre:v1';   // { tab, wann }
  const ABLAGE_SPERRE_MS = 120000;
  let ablageLaeuft = false;

  async function korbAblegen(art) {
    if (ablageLaeuft) return 'gesperrt';
    const fremd = GM_getValue(ABLAGE_SPERRE, null);
    if (fremd && fremd.tab !== tabKennung && Date.now() - fremd.wann < ABLAGE_SPERRE_MS) {
      if (art === 'hand') toast('Ein anderer Tab legt gerade den Korb ab. Gleich noch einmal versuchen.');
      return 'gesperrt';
    }
    ablageLaeuft = true;
    try {
      GM_setValue(ABLAGE_SPERRE, { tab: tabKennung, wann: Date.now() });
      await pause(800);
      const s = GM_getValue(ABLAGE_SPERRE, null);
      if (!s || s.tab !== tabKennung) return 'gesperrt';   // ein anderer Tab war schneller
      return await korbAblegenJetzt(art);
    } finally {
      const s = GM_getValue(ABLAGE_SPERRE, null);
      if (s && s.tab === tabKennung) GM_setValue(ABLAGE_SPERRE, null);
      ablageLaeuft = false;
    }
  }

  async function korbAblegenJetzt(art) {
    const z = korbZahlen();
    if (!z.unterhaltungen) {
      GM_setValue(ABLAGE, { wann: Date.now(), ok: true, leer: true, art });
      if (art === 'hand') toast('Der Sammler-Korb ist leer.');
      return 'leer';
    }
    const datei = ABLAGE_ORDNER + '/' + korbDateiname();
    const inhalt = korbDatei();
    const r = await new Promise((fertig) => {
      if (typeof GM_download !== 'function') { fertig({ ok: false, fehler: 'GM_download nicht verfügbar' }); return; }
      try {
        GM_download({
          url: new Blob([inhalt], { type: 'application/json' }),
          name: datei,
          saveAs: false,
          conflictAction: 'uniquify',
          onload: () => fertig({ ok: true }),
          onerror: (e) => fertig({ ok: false, fehler: String((e && (e.error || e.details)) || 'unbekannter Fehler') }),
          ontimeout: () => fertig({ ok: false, fehler: 'Zeitüberschreitung' }),
        });
      } catch (e) {
        fertig({ ok: false, fehler: e.message });
      }
    });
    if (r.ok) {
      korbSpeichern({});
      sammlerGemeldet.clear();
      GM_setValue(ABLAGE, { wann: Date.now(), ok: true, art, datei, unterhaltungen: z.unterhaltungen, nachrichten: z.nachrichten });
      toast('Korb abgelegt: ' + z.unterhaltungen + ' Unterhaltung(en) in Downloads/' + datei + '. Der Korb ist jetzt leer.');
      if (standAnzeigenGlobal) standAnzeigenGlobal();
      return 'ok';
    }
    GM_setValue(ABLAGE, { wann: Date.now(), ok: false, art, fehler: r.fehler, unterhaltungen: z.unterhaltungen });
    if (art === 'auto') {
      toast('Täglicher Nachfass-Lauf: Die Datei ließ sich nicht ablegen (' + r.fehler + '). Der Korb bleibt '
        + 'erhalten. Tampermonkey-Einstellung prüfen (Bedienung, „Tampermonkey einmal einstellen").');
    }
    if (standAnzeigenGlobal) standAnzeigenGlobal();
    return 'fehler';
  }

  // Der Knopf „Korb exportieren": erst in den Ordner, sonst wie bisher als
  // normaler Download.
  async function korbExportierenKnopf() {
    // Ohne GM_download gibt es keinen Ordner — gleich der normale Download.
    if (typeof GM_download !== 'function') { korbExportieren(); return; }
    const r = await korbAblegen('hand');
    if (r === 'fehler') korbExportieren();
  }


  // ======================= Verlaeufe holen ohne Klicken (10.3) ==============
  //
  // Josia am 30.11.2026: die Unterhaltungen nicht von Hand durchklicken.
  // Zwei Wege, in dieser Reihenfolge:
  //
  //   1. Meta-API, nur lesend. Normales Postfach ueber die Conversations API,
  //      Partner-Postfach ueber `folder=partnership` (braucht
  //      instagram_creator_marketplace_messaging; fehlt sie, ist dieser Ordner
  //      „nicht verfuegbar", kein Abbruch). Hoechstens die 20 juengsten
  //      Nachrichten je Unterhaltung — mehr gibt Meta nicht heraus.
  //   2. Tab-Lauf als Rueckfall fuer alles, was nicht ueber die API kam: das
  //      Skript oeffnet die Unterhaltungen nacheinander in diesem Tab, der
  //      Sammler liest wie beim Klicken mit. Feste Pause zwischen zwei
  //      Unterhaltungen, keine Zufallszeiten, keine Tricks gegen Metas
  //      Erkennung, jederzeit abbrechbar. Jede geoeffnete Unterhaltung gilt
  //      danach als gelesen — deshalb fragt der Knopf vorher nach.
  //
  // Ohne Token, mit abgelaufenem oder ungueltigem Token geht alles in den
  // Tab-Lauf; der Grund steht in der Meldung und in der Standzeile.
  //
  // Zugeordnet wird ueber den Handle: participants.username gegen den Handle
  // am Task. Die API-Kennungen sind andere als die im Postfach.
  const META_PAUSE = 600;              // Meta: hoechstens 2 Abrufe/s je Seite
  const META_MAX_NACHRICHTEN = 20;
  const META_STATUS = 'meta:status:v1';
  const LAUF = 'nachfass:lauf:v1';
  const LAUF_PAUSE = 6000;             // Abstand zwischen zwei Unterhaltungen
  const LAUF_WARTEN_MAX = 20000;       // so lange darf der Sammler je Seite brauchen

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  function metaStatusSetzen(ok, grund, partner) {
    GM_setValue(META_STATUS, { ok: !!ok, grund: String(grund || ''), partner: partner || '', stand: Date.now() });
  }
  function metaStatusText() {
    const s = GM_getValue(META_STATUS, null);
    if (!s || !s.stand) return 'Meta-Token noch nicht geprüft.';
    if (!s.ok) return 'Meta-Token funktioniert nicht (' + datumKurz(s.stand) + '): ' + s.grund;
    return 'Meta-Token funktioniert (' + datumKurz(s.stand) + ')'
      + (s.partner ? ', Partner-Postfach über die API: ' + s.partner : '') + '.';
  }

  // Ein zweiter Versuch nach kurzer Pause, wenn Meta nur gerade langsam oder
  // ueberlastet war (Zeitueberschreitung, 5xx, Limit). Token-Fehler nicht.
  async function metaMitWiederholung(pfad) {
    try {
      return await metaRequest(pfad);
    } catch (e) {
      if (!e.wiederholbar) throw e;
      await pause(3000);
      return metaRequest(pfad);
    }
  }

  // Seitengroessen fuer die Unterhaltungsliste. Meta brach am 01.12.2026
  // schon die erste Seite mit 25 ab („Timeout", 400). Gelingt eine Seite
  // nicht, geht es mit der naechstkleineren weiter (10.9).
  const META_SEITEN = [10, 5, 2];

  // Gibt zurueck, was sich holen liess: { liste, unvollstaendig }. Bricht
  // Meta mitten im Blaettern ab, bleibt das bis dahin Geholte erhalten.
  async function metaOrdnerUnterhaltungen(ordner) {
    const raus = [];
    let stufe = 0;
    const mitGroesse = (p) => p.replace(/([?&]limit=)\d+/, '$1' + META_SEITEN[stufe]);
    let pfad = '/' + encodeURIComponent(metaSeite()) + '/conversations?platform=instagram'
      + (ordner ? '&folder=' + encodeURIComponent(ordner) : '')
      + '&fields=participants,updated_time&limit=' + META_SEITEN[0];
    for (let runde = 0; runde < 200; runde++) {
      let d;
      try {
        d = await metaMitWiederholung(mitGroesse(pfad));
      } catch (e) {
        if (!e.wiederholbar) throw e;
        if (stufe < META_SEITEN.length - 1) { stufe += 1; await pause(META_PAUSE); runde -= 1; continue; }
        if (raus.length) return { liste: raus, unvollstaendig: e.message };
        throw e;
      }
      for (const u of d.data || []) raus.push(u);
      const weiter = d.paging && d.paging.next;
      if (!weiter || !(d.data || []).length) break;
      pfad = weiter;
      await pause(META_PAUSE);
    }
    return { liste: raus, unvollstaendig: '' };
  }

  // Art einer Nachricht aus der API. Text hat Vorrang; Anhaenge nur als Art.
  function metaArt(n) {
    if (n.message) return 'text';
    const a = ((n.attachments && n.attachments.data) || [])[0] || {};
    const typ = String(a.mime_type || a.type || '');
    if (/audio/i.test(typ)) return 'sprachnachricht';
    if (/video/i.test(typ) || a.video_data) return 'video';
    if (/image/i.test(typ) || a.image_data) return 'bild';
    if (n.shares || n.story) return 'geteilt';
    return 'anhang';
  }

  // Die Kandidaten fuer einen Lauf: dieselbe Schranke wie beim Mitlesen.
  const laufKandidaten = () => alleTasks().filter((t) => nachfassKandidat(t));

  // Holt, was ueber die API kommt, und gibt die Tasks zurueck, die nicht
  // kamen. Wirft nie: jeder Fehler heisst nur „alles in den Rueckfall".
  async function verlaeufeUeberMeta(kandidaten, sag) {
    const ergebnis = { geholt: 0, nachrichten: 0, abgeschnitten: 0, rest: kandidaten.slice(), grund: '' };
    if (!metaToken()) {
      ergebnis.grund = 'kein Meta-Token';
      metaStatusSetzen(false, ergebnis.grund);
      return ergebnis;
    }
    // Die Seiten-ID lernte das Skript bis 10.3 nur aus `asset_id` in einer
    // Adresse der Business Suite. Josia arbeitet aber auf instagram.com — dort
    // gibt es sie nicht, und der API-Weg brach mit „Seiten-ID fehlt" ab
    // (30.11.2026). Ein Seiten-Token kennt seine Seite selbst: /me liefert sie.
    if (!metaSeite()) {
      try {
        const ich = await metaRequest('/me?fields=id,name');
        if (ich && /^\d+$/.test(String(ich.id || ''))) GM_setValue(META_PAGE, String(ich.id));
      } catch (e) {
        ergebnis.grund = e.message;
        metaStatusSetzen(false, ergebnis.grund);
        return ergebnis;
      }
    }
    if (!metaSeite()) {
      ergebnis.grund = 'Meta nennt zu diesem Token keine Seite — ist es ein Seiten-Token?';
      metaStatusSetzen(false, ergebnis.grund);
      return ergebnis;
    }
    const nachHandle = new Map();
    for (const t of kandidaten) {
      const h = String(handleVonTask(t) || '').toLowerCase();
      if (h) nachHandle.set(h, t);
    }
    const selbst = eigenerHandle().toLowerCase();
    const gefunden = new Map();   // taskId -> [{ ordner, id, gegenueber }]
    let partner = '';
    for (const ordner of ['', 'partnership']) {
      sag('Frage Meta ab: ' + (ordner ? 'Partner-Postfach' : 'normales Postfach') + ' …');
      let liste;
      try {
        const r = await metaOrdnerUnterhaltungen(ordner);
        liste = r.liste;
        if (r.unvollstaendig) {
          ergebnis.unvollstaendig = (ergebnis.unvollstaendig ? ergebnis.unvollstaendig + ' ' : '')
            + (ordner ? 'Partner-Postfach' : 'Normales Postfach') + ' nur teilweise (' + liste.length
            + ' Unterhaltungen): ' + r.unvollstaendig;
        }
      } catch (e) {
        if (!ordner) {
          // Ohne den normalen Ordner ist der Token selbst das Problem.
          metaStatusSetzen(false, e.message);
          ergebnis.grund = e.message;
          return ergebnis;
        }
        partner = 'nicht verfügbar' + (e.message ? ' — ' + e.message : '');
        continue;
      }
      if (ordner) partner = 'verfügbar';
      for (const u of liste) {
        for (const p of (u.participants && u.participants.data) || []) {
          const h = String((p && p.username) || '').toLowerCase();
          if (!h || h === selbst || String(p.id || '') === metaSeite()) continue;
          const t = nachHandle.get(h);
          if (!t) continue;
          const alt = gefunden.get(t.taskId) || [];
          alt.push({ ordner: ordner ? 'partner' : 'normal', id: String(u.id), gegenueber: String(p.id || '') });
          gefunden.set(t.taskId, alt);
        }
      }
      await pause(META_PAUSE);
    }
    metaStatusSetzen(true, '', partner);

    const korb = korbLaden();
    const rest = [];
    for (const t of kandidaten) {
      const funde = gefunden.get(t.taskId) || [];
      let geklappt = false;
      for (const f of funde) {
        sag('Hole Verlauf ' + (ergebnis.geholt + 1) + ' über Meta …');
        let d;
        try {
          d = await metaMitWiederholung('/' + encodeURIComponent(f.id) + '/messages?fields='
            + 'id,created_time,from,message,attachments,shares,story&limit=' + META_MAX_NACHRICHTEN);
        } catch (e) {
          await pause(META_PAUSE);
          continue;
        }
        await pause(META_PAUSE);
        const schluessel = 'api:' + f.ordner + ':' + f.id;
        const u = korb[schluessel] || { tid: schluessel, erfasst: Date.now(), warUngelesen: null, nachrichten: {} };
        Object.assign(u, {
          taskId: t.taskId, zuordnung: 'api', handle: String(handleVonTask(t)).toLowerCase(),
          status: t.status, due: t.due, postfach: f.ordner, aktualisiert: Date.now(),
        });
        const daten = (d && d.data) || [];
        // Mehr als 20 gibt Meta nicht heraus. Steht danach noch eine Seite an,
        // ist der Verlauf laenger — das muss die Nachfass-Sitzung wissen.
        u.abgeschnitten = !!(d && d.paging && d.paging.next) || daten.length >= META_MAX_NACHRICHTEN;
        if (u.abgeschnitten) ergebnis.abgeschnitten += 1;
        for (const n of daten) {
          const von = n.from || {};
          const vonHandle = String(von.username || '').toLowerCase();
          let richtung = '?';
          if (f.gegenueber && String(von.id || '') === f.gegenueber) richtung = 'gegenueber';
          else if (vonHandle && vonHandle === u.handle) richtung = 'gegenueber';
          else if (vonHandle && selbst && vonHandle === selbst) richtung = 'ich';
          else if (von.id && f.gegenueber) richtung = 'ich';
          const zeit = Date.parse(n.created_time || '');
          u.nachrichten[String(n.id)] = { zeit: isNaN(zeit) ? 0 : zeit, von: richtung, art: metaArt(n),
            text: sammelText(n.message || '') };
        }
        korb[schluessel] = u;
        ergebnis.geholt += 1;
        ergebnis.nachrichten += daten.length;
        geklappt = true;
      }
      if (!geklappt) rest.push(t);
    }
    korbSpeichern(korb);
    ergebnis.rest = rest;
    ergebnis.partner = partner;
    return ergebnis;
  }

  // ---------- Der Tab-Lauf ----------
  // Der Zustand liegt im GM-Speicher, denn jede Unterhaltung ist ein neuer
  // Seitenaufruf und das Skript startet dabei neu.
  const laufStand = () => GM_getValue(LAUF, null);
  const laufSpeichern = (l) => GM_setValue(LAUF, l);
  const seiteGeladen = Date.now();

  // Eine Kennung fuer diesen Browser-Tab, die das Neuladen beim Wechsel der
  // Unterhaltung ueberlebt (sessionStorage gilt je Tab). Der Lauf-Zustand im
  // GM-Speicher gilt dagegen fuer *alle* Tabs. Bis 11.0 arbeitete deshalb
  // jeder offene instagram.com-Tab am Lauf mit: Ein zweiter Tab, der eine
  // andere Unterhaltung zeigte, hielt das fuer „woanders hingeklickt", brach
  // den Tageslauf am 02.12.2026 nach 13 von 246 ab und legte parallel eine
  // zweite Datei ab (11.1).
  const tabKennung = (() => {
    const neu = () => 'tab-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
    try {
      let k = sessionStorage.getItem('igfu-tab');
      if (!k) { k = neu(); sessionStorage.setItem('igfu-tab', k); }
      return k;
    } catch {
      return neu();
    }
  })();
  // Gehoert der Lauf diesem Tab? Alte Zustaende ohne Kennung: ja.
  const laufHier = (l) => !!l && (!l.tab || l.tab === tabKennung);

  // Lebenszeichen des arbeitenden Tabs (11.9). Bis 11.8 blieb ein Lauf fuer
  // immer stehen, wenn sein Tab geschlossen wurde: kein anderer Tab fuehlte
  // sich zustaendig, der Lauf galt weiter als aktiv, es wurde nie abgelegt
  // und kein neuer Tageslauf gestartet. Jetzt uebernimmt ein anderer
  // Instagram-Tab, wenn das Lebenszeichen eine Minute fehlt.
  const LAUF_PULS = 'nachfass:lauf:puls:v1';
  const LAUF_VERWAIST_MS = 60000;
  let laufUebernommen = false;
  function laufPulsSetzen() { GM_setValue(LAUF_PULS, { tab: tabKennung, wann: Date.now() }); }
  function laufVerwaist(l) {
    if (!l || !l.aktiv || laufHier(l)) return false;
    const p = GM_getValue(LAUF_PULS, null);
    return !p || p.tab === tabKennung || Date.now() - Number(p.wann || 0) > LAUF_VERWAIST_MS;
  }

  // Ziele: jede Instagram-Kennung am Task. Partner-Unterhaltungen lassen sich
  // auch unter der normalen Adressform oeffnen (Abschnitt 3b).
  function laufZiele(tasks) {
    const ziele = [];
    const ohne = [];
    for (const t of tasks) {
      const tids = (t.tidsIG && t.tidsIG.length) ? t.tidsIG : [];
      if (!tids.length) { ohne.push(t.taskId); continue; }
      for (const tid of tids) ziele.push({ tid, taskId: t.taskId });
    }
    return { ziele, ohne };
  }

  // Waehrend eine Navigation unterwegs ist, steht noch die alte Adresse in der
  // Zeile. Ohne diese Sperre hielte laufTakt() das fuer „Josia hat woanders
  // hingeklickt" und braeche den Lauf ab.
  let laufUnterwegs = false;
  function laufGeheZu(tid) {
    laufUnterwegs = true;
    location.assign('/direct/t/' + tid + '/');
  }

  function laufStarten(ziele, ohne, auto) {
    if (!ziele.length) return false;
    laufSpeichern({ aktiv: true, auto: !!auto, tab: tabKennung, ziele, i: 0, start: Date.now(), ohne: ohne.length, gesammelt: 0, leer: 0 });
    laufPulsSetzen();
    laufGeheZu(ziele[0].tid);
    return true;
  }

  function laufAbbrechen(text) {
    const l = laufStand();
    const warAuto = !!(l && l.aktiv && l.auto);
    if (l) { l.aktiv = false; laufSpeichern(l); }
    laufAnzeigeSetzen();
    toast(text || 'Nachfass-Lauf abgebrochen.');
    // Auch ein angehaltener Tageslauf legt ab, was er bis dahin hat.
    if (warAuto) kiTagsAusKorb().catch(() => 0).then(() => korbAblegen('auto'));
  }

  let laufWeiter = null;
  function laufTakt() {
    const l = laufStand();
    laufAnzeigeSetzen();
    // Waehrend der Pause zur naechsten Unterhaltung steht noch die alte
    // Seite da, der Zeiger aber schon auf der neuen. Ohne diese Zeile hielt
    // der Lauf das fuer „woanders hingeklickt" und brach ab (im Pruefstand
    // aufgefallen, 10.3).
    if (!l || !l.aktiv || !isIG()) return;
    // Nur der Tab, der den Lauf gestartet hat, arbeitet ihn ab (11.5).
    // Andere Tabs zeigen bloss die Anzeige mit Stopp — es sei denn, der
    // arbeitende Tab ist weg (11.9). Dann traegt sich dieser Tab ein und
    // arbeitet ab dem naechsten Takt weiter, falls er dann noch eingetragen
    // ist (zwei Tabs koennen gleichzeitig zugreifen; der spaetere gewinnt).
    if (!laufHier(l)) {
      if (!laufVerwaist(l)) return;
      laufPulsSetzen();
      l.tab = tabKennung;
      laufSpeichern(l);
      laufUebernommen = true;
      return;
    }
    laufPulsSetzen();
    if (laufUnterwegs || laufWeiter) return;
    const ziel = l.ziele[l.i];
    if (!ziel) { laufAbbrechen('Nachfass-Lauf beendet.'); return; }
    if (laufUebernommen) {
      laufUebernommen = false;
      // Ein Tageslauf von einem frueheren Tag wird nicht fortgesetzt, sondern
      // beendet und abgelegt; danach startet der heutige mit frischen Zielen.
      if (l.auto && isoVonMs(Number(l.start || 0)) !== isoVonMs(Date.now())) {
        laufAbbrechen('Verwaister Nachfass-Lauf vom ' + isoVonMs(Number(l.start || 0))
          + ' beendet (' + l.i + ' von ' + l.ziele.length + '). Was er gesammelt hat, wird abgelegt.');
        return;
      }
      toast('Nachfass-Lauf in diesem Tab übernommen (' + (l.i + 1) + ' von ' + l.ziele.length + ').');
      const offen = IG_OFFEN.exec(location.pathname);
      if (!offen || offen[2] !== ziel.tid) { laufGeheZu(ziel.tid); return; }
    }
    const m = IG_OFFEN.exec(location.pathname);
    // Ohne Kennung in der Adresse hat Instagram die Unterhaltung nicht
    // geoeffnet (veraltete Kennung, Weiterleitung ins Postfach). Das ist ein
    // Ergebnis, kein Grund zum Anhalten — aber erst nach einer kurzen Frist,
    // denn beim Laden steht kurz eine Zwischenadresse da.
    const nichtGefunden = !m && Date.now() - seiteGeladen > 4000;
    if (!m && !nichtGefunden) return;
    if (m && m[2] !== ziel.tid) {
      // Eine *andere* Unterhaltung — etwa weil Josia woanders hingeklickt
      // hat. Dann haelt der Lauf an, statt ihn zurueckzuzerren.
      laufAbbrechen('Nachfass-Lauf angehalten — die Seite zeigt eine andere Unterhaltung.');
      return;
    }
    const u = korbLaden()[ziel.tid];
    const fertig = !nichtGefunden && u && u.aktualisiert >= seiteGeladen;
    const g = nichtGefunden ? 'Unterhaltung nicht gefunden' : (sammlerGrund.get(ziel.tid) || '');
    // Gruende, die sich durch Warten nicht mehr aendern: gleich weiter.
    const endgueltig = nichtGefunden || LAUF_ENDGUELTIG.includes(g);
    const zuLange = Date.now() - seiteGeladen > LAUF_WARTEN_MAX;
    if (!fertig && !endgueltig && !zuLange) return;
    const ergebnis = fertig ? 'gelesen'
      : (g && g !== 'gelesen' ? g : 'keine Nachrichten sichtbar (Zeitüberschreitung)');
    l.gruende = l.gruende || {};
    l.gruende[ergebnis] = (l.gruende[ergebnis] || 0) + 1;
    if (fertig) l.gesammelt += 1; else l.leer += 1;
    l.i += 1;
    laufSpeichern(l);
    if (l.i >= l.ziele.length) {
      l.aktiv = false;
      l.ende = Date.now();
      laufSpeichern(l);
      laufAnzeigeSetzen();
      kiTagsAusKorb().catch(() => 0).then(async (ab) => {
        toast('Nachfass-Lauf fertig. ' + laufZusammenfassung(l)
          + (ab ? ' Tag „' + KI_TAG + '" bei ' + ab + ' Task(s) entfernt.' : '')
          + (l.auto ? '' : ' Jetzt unter Einstellungen den Korb exportieren.'));
        if (l.auto) await korbAblegen('auto');
      });
      if (standAnzeigenGlobal) standAnzeigenGlobal();
      return;
    }
    // Feste Pause ab dem Laden der Seite, dann die naechste.
    const warten = Math.max(0, LAUF_PAUSE - (Date.now() - seiteGeladen));
    laufWeiter = setTimeout(() => {
      const jetzt = laufStand();
      if (!jetzt || !jetzt.aktiv) { laufWeiter = null; return; }
      laufGeheZu(jetzt.ziele[jetzt.i].tid);
    }, warten);
  }

  // Gruende, bei denen Warten nichts mehr aendert (10.5).
  const LAUF_ENDGUELTIG = ['kein Task', 'Karteileiche', 'Endstatus', 'keine Frist',
    'Frist noch nicht erreicht', 'fremde Absender verworfen'];

  // „12 gelesen, 3 Endstatus, …" — gelesen zuerst, dann nach Haeufigkeit.
  function laufZusammenfassung(l) {
    const g = (l && l.gruende) || {};
    const teile = Object.entries(g).sort((a, b) => (a[0] === 'gelesen' ? -1 : b[0] === 'gelesen' ? 1 : b[1] - a[1]))
      .map(([name, zahl]) => zahl + ' ' + name);
    if (l && l.ohne) teile.push(l.ohne + ' Task(s) ohne Instagram-Kennung übersprungen');
    return teile.length ? teile.join(', ') + '.' : 'Noch kein Ergebnis.';
  }

  // Die Anzeige unten links, solange ein Lauf aktiv ist — mit Stopp.
  let laufEl = null;
  function laufAnzeigeSetzen() {
    const l = laufStand();
    const aktiv = !!(l && l.aktiv && isIG());
    if (!aktiv) { if (laufEl) laufEl.hidden = true; return; }
    if (!laufEl) {
      laufEl = el('div', 'igfu-lauf');
      laufEl.appendChild(el('span', 'igfu-lauf-text', ''));
      laufEl.appendChild(button('igfu-link', 'Stopp', () => laufAbbrechen('Nachfass-Lauf gestoppt.')));
      document.body.appendChild(laufEl);
    }
    laufEl.hidden = false;
    laufEl.querySelector('.igfu-lauf-text').textContent =
      'Nachfass-Lauf: ' + Math.min(l.i + 1, l.ziele.length) + ' von ' + l.ziele.length + ' ';
  }

  // Der Knopf im Panel: erst Meta, dann fuer den Rest der Tab-Lauf.
  let holtLaeuft = false;
  // Was beim letzten Druck auf den Knopf passierte (10.9). Ohne das liess
  // sich am 01.12.2026 nicht klaeren, warum ein Export nur sechs
  // Unterhaltungen enthielt: Knopf nicht gedrueckt, Meta leer, Tab-Lauf
  // abgelehnt? Steht in der Standzeile und in der Export-Datei, nur Zahlen.
  const ABRUF = 'nachfass:abruf:v1';
  function abrufMerken(a) { GM_setValue(ABRUF, Object.assign({ wann: Date.now() }, a)); }
  function abrufText() {
    const a = GM_getValue(ABRUF, null);
    if (!a || !a.wann) return '„Fällige Verläufe holen" wurde noch nicht gedrückt.';
    return 'Letztes „Fällige Verläufe holen" (' + datumKurz(a.wann) + '): ' + a.kandidaten + ' Kandidat(en), Meta '
      + (a.metaGrund ? 'nicht genutzt (' + a.metaGrund + ')' : a.metaGeholt + ' Verläufe') + ', Tab-Lauf: ' + a.tabLauf + '.';
  }

  async function faelligeVerlaeufeHolen(opts) {
    const auto = !!(opts && opts.auto);
    if (holtLaeuft) return;
    holtLaeuft = true;
    let ablegen = false;   // Tageslauf ohne Tab-Lauf: gleich ablegen
    const abruf = { auto, kandidaten: 0, metaGeholt: 0, metaGrund: '', metaPartner: '', tabZiele: 0, ohneKennung: 0, tabLauf: 'nicht nötig' };
    try {
      const kandidaten = laufKandidaten();
      abruf.kandidaten = kandidaten.length;
      if (!kandidaten.length) {
        abruf.tabLauf = 'keine Kandidaten';
        ablegen = auto;
        toast(alleTasks().length ? 'Keine fälligen Tasks.'
          : 'Noch keine Tasks aus ClickUp geladen — in ein paar Sekunden noch einmal drücken.');
        return;
      }
      const api = await verlaeufeUeberMeta(kandidaten, toast);
      abruf.metaGeholt = api.geholt;
      abruf.metaGrund = api.grund || '';
      abruf.metaPartner = api.partner || '';
      abruf.metaUnvollstaendig = api.unvollstaendig || '';
      const teile = [];
      if (api.geholt) {
        teile.push('Meta: ' + api.geholt + ' Verläufe (' + api.nachrichten + ' Nachrichten'
          + (api.abgeschnitten ? ', ' + api.abgeschnitten + ' auf 20 gekürzt' : '') + ').');
      }
      if (api.grund) teile.push('Meta-API nicht genutzt: ' + api.grund + '.');
      if (api.unvollstaendig) teile.push(api.unvollstaendig);
      else if (api.partner && api.partner !== 'verfügbar') teile.push('Partner-Postfach über die API: ' + api.partner + '.');
      if (api.geholt) {
        const ab = await kiTagsAusKorb();
        if (ab) teile.push('Tag „' + KI_TAG + '" bei ' + ab + ' Task(s) entfernt — dort hast du seit dem Entwurf geschrieben.');
      }
      const { ziele, ohne } = laufZiele(api.rest);
      abruf.tabZiele = ziele.length;
      abruf.ohneKennung = ohne.length;
      if (!ziele.length) {
        toast(teile.join(' ') + (ohne.length ? ' ' + ohne.length + ' Task(s) ohne Instagram-Kennung.' : '')
          + ' Kein Tab-Lauf nötig.');
        ablegen = auto;
        return;
      }
      if (!isIG()) {
        abruf.tabLauf = 'nicht gestartet (nicht auf instagram.com)';
        toast(teile.join(' ') + ' Für die übrigen ' + ziele.length + ' Unterhaltung(en) den Knopf auf '
          + 'instagram.com/direct drücken — der Tab-Lauf öffnet sie dort.');
        return;
      }
      const frage = (teile.length ? teile.join(' ') + '\n\n' : '')
        + 'Fällig sind ' + kandidaten.length + ' Task(s): Frist heute oder früher oder Tag „' + TAG_VERLAUF_HOLEN
        + '", kein Endstatus, keine Karteileiche — über alle Status, nicht nur laufende Beziehungen.\n\n'
        + 'Es werden ' + ziele.length + ' Unterhaltung(en) von ' + api.rest.length + ' Task(s) geöffnet'
        + (ohne.length ? ' (' + ohne.length + ' Task(s) ohne Instagram-Kennung übersprungen)' : '')
        + ', nacheinander in diesem Tab, je ca. ' + Math.round(LAUF_PAUSE / 1000) + ' s — zusammen etwa '
        + Math.max(1, Math.round(ziele.length * LAUF_PAUSE / 60000)) + ' Minuten. Das Skript liest mit. '
        + 'Die Unterhaltungen gelten danach bei Instagram als gelesen. Starten?';
      // Der taegliche Lauf fragt nicht — dafuer hat Josia ihn eingeschaltet
      // (11.0). Stoppen geht jederzeit ueber „Stopp" unten links.
      if (!auto && !window.confirm(frage)) { abruf.tabLauf = 'abgelehnt'; toast('Tab-Lauf nicht gestartet.'); return; }
      if (auto) {
        toast('Täglicher Nachfass-Lauf: ' + (teile.length ? teile.join(' ') + ' ' : '') + ziele.length
          + ' Unterhaltung(en) werden jetzt in diesem Tab geöffnet, etwa '
          + Math.max(1, Math.round(ziele.length * LAUF_PAUSE / 60000)) + ' Minuten. Stopp unten links.');
      }
      abruf.tabLauf = 'gestartet';
      abrufMerken(abruf);
      laufStarten(ziele, ohne, auto);
    } catch (e) {
      abruf.tabLauf = 'Fehler: ' + e.message;
      toast('Fällige Verläufe holen: ' + e.message);
    } finally {
      holtLaeuft = false;
      if (abruf.tabLauf !== 'gestartet') abrufMerken(abruf);
      // Im finally, weil die Wege oben mit return enden.
      if (ablegen) {
        if (!abruf.metaGeholt) await kiTagsAusKorb().catch(() => 0);
        await korbAblegen('auto');
      }
    }
  }

  // ---------- Der taegliche Lauf (11.0) ----------
  // Josia am 02.12.2026: „komplett von selbst einmal am Tag". Ab 12 Uhr
  // startet das Skript in einem offenen instagram.com-Tab „Fällige Verläufe
  // holen" ohne Rueckfrage — ist keiner offen, beim naechsten Oeffnen am
  // selben Tag. Hoechstens einmal pro Tag, auch bei mehreren Tabs: Der Tab
  // traegt sich mit einer eigenen Kennung als Ausfuehrender ein und prueft
  // nach einer kurzen Pause, ob er es geblieben ist. Abschaltbar im Panel.
  const AUTO_AN = 'nachfass:auto:an:v1';           // true/false, Standard an
  const AUTO_TAG = 'nachfass:auto:tag:v1';         // { tag, tab, wann }
  // Nur fuer den Pruefstand ueberschreibbar; im Panel nicht einstellbar.
  const AUTO_STUNDE = 'nachfass:auto:stunde:v1';
  const AUTO_STUNDE_STANDARD = 12;
  // Die Kennung dient nur der Sperre zwischen Tabs, nicht dem Takt.
  const autoTab = tabKennung;
  const autoAn = () => GM_getValue(AUTO_AN, true) !== false;
  let autoPrueft = false;

  function autoText() {
    if (!autoAn()) return 'Täglicher Nachfass-Lauf: aus.';
    const t = GM_getValue(AUTO_TAG, null);
    const stunde = Number(GM_getValue(AUTO_STUNDE, AUTO_STUNDE_STANDARD));
    return 'Täglicher Nachfass-Lauf: an, ab ' + stunde + ' Uhr'
      + (t && t.tag === isoVonMs(Date.now()) ? ' — heute schon gelaufen.' : ' — heute noch offen.');
  }

  async function autoTakt() {
    if (autoPrueft || !isIG() || !autoAn() || !cuEingerichtet()) return;
    const jetzt = new Date();
    const heute = isoVonMs(jetzt.getTime());
    const stunde = Number(GM_getValue(AUTO_STUNDE, AUTO_STUNDE_STANDARD));
    if (jetzt.getHours() < stunde) return;
    const t = GM_getValue(AUTO_TAG, null);
    if (t && t.tag === heute) return;
    const l = laufStand();
    if ((l && l.aktiv) || holtLaeuft) return;
    // Erst wenn ClickUp geladen ist — sonst gaebe es keine Kandidaten.
    if (!alleTasks().length) return;
    autoPrueft = true;
    try {
      GM_setValue(AUTO_TAG, { tag: heute, tab: autoTab, wann: Date.now() });
      await pause(1500);
      const nach = GM_getValue(AUTO_TAG, null);
      if (!nach || nach.tab !== autoTab) return;   // ein anderer Tab war schneller
      await faelligeVerlaeufeHolen({ auto: true });
    } finally {
      autoPrueft = false;
      if (standAnzeigenGlobal) standAnzeigenGlobal();
    }
  }
  setTimeout(autoTakt, 3000);
  setInterval(autoTakt, 5000);

  function threadRows() {
    if (isIG()) return igRows();
    const out = [];
    for (const row of document.querySelectorAll('div[role="presentation"]')) {
      const t = threadOf(row);
      if (t && istInstagram(t)) out.push([row, t]);
    }
    return out;
  }

  // ---------- Knöpfe an jeder Zeile ----------
  // Zustände werden als data-Attribute an die Zeile gehängt, nicht als Klassen:
  // Meta setzt die Klassen einer Zeile z. B. beim Öffnen neu, lässt fremde
  // Attribute aber in Ruhe.

  function nameOffset(row, title) {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue.trim() === title && n.parentElement) {
        return Math.max(0, Math.round(n.parentElement.getBoundingClientRect().left - row.getBoundingClientRect().left));
      }
    }
    return 60;
  }

  function makeChip(kind, label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'igfu-tag';
    b.dataset.kind = kind;
    b.textContent = label;
    return b;
  }

  function setChip(chip, on, titleOn, titleOff) {
    chip.classList.toggle('on', on);
    chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    chip.title = on ? titleOn : titleOff;
  }

  function setAttr(elm, name, on) {
    if (on && !elm.hasAttribute(name)) elm.setAttribute(name, '');
    else if (!on && elm.hasAttribute(name)) elm.removeAttribute(name);
  }

  function scanRows() {
    if (!isInbox()) return;
    let followTitles = false;
    for (const [row, t] of threadRows()) {
      const tid = t.threadID;
      let wrap = row.querySelector(':scope > .igfu-tags');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'igfu-tags';
        wrap.append(makeChip('followup', 'Follow-up'), makeChip('crm', 'CRM'));
        if (getComputedStyle(row).position === 'static') row.style.position = 'relative';
        row.setAttribute('data-igfu-row', '');
        row.appendChild(wrap);
      }
      if (wrap.dataset.tid !== tid) {
        wrap.dataset.tid = tid;
        wrap.style.left = nameOffset(row, t.title) + 'px';
      }
      wrap.dataset.title = t.title;

      // Gelesene ausblenden, wenn der Filter an ist. Nur auf instagram.com —
      // nur dort kennen wir den Lesestatus je Zeile.
      if (isIG() && nurUngelesen() && t.isRead !== false) {
        row.style.display = 'none';
        continue;
      }
      if (row.style.display === 'none') row.style.display = '';

      const fOn = !!follow[tid];
      setChip(wrap.querySelector('[data-kind="followup"]'), fOn, 'Follow-up entfernen', 'Als Follow-up markieren');
      setzeCrmChip(wrap.querySelector('[data-kind="crm"]'), tid);
      setAttr(row, 'data-igfu-follow', fOn);

      const vorschau = handleAusVorschau(t);
      const bild = bildIDVon(t);
      // Die Benutzer-ID steht in den Props der Zeile und ist damit die einzige
      // Angabe hier, die nicht aus gelesenem Seitentext stammt.
      const nutzerID = t.userID || '';
      if (vorschau || bild || nutzerID) handleMerken(tid, vorschau, 'vorschau', bild, null, nutzerID);
      if (t.postfach) postfachMerken(tid, t.postfach);
      // Auf instagram.com steht in der Zeile haeufig der Handle selbst. Das
      // kostet nichts und ist der verlaesslichste Schluessel, den wir ohne
      // Zutun bekommen. Geprueft wird der unveraenderte Titel — sonst wird aus
      // jedem Vornamen ein Handle.
      //
      // Gespeichert wird er als *schwache* Quelle. Er kann geraten sein — „flo"
      // ist handle-foermig, aber der Anzeigename von flo.auf.zeit. Schaden
      // richtet das keinen mehr an: ein schwacher Handle findet keinen Task,
      // den es nicht gibt, und die geoeffnete Unterhaltung ueberschreibt ihn.
      //
      // Eine Schranke „nur uebernehmen, wenn ein Task diesen Handle traegt"
      // stand hier kurz und war falsch: beim Kaltstart ist die Task-Liste noch
      // leer, und dann fielen auch richtige Handles weg.
      if (isIG() && t.title && HANDLE_MUSTER.test(String(t.title).trim())) {
        handleMerken(tid, String(t.title).trim().toLowerCase(), 'titel', bild);
      }
      // Die Meta-API kennt den Handle auch dann, wenn im Vorschautext keiner
      // steht — und das ist bei normalen DMs die Regel.
      if (!(handleVon(tid) || {}).handle) {
        const ausApi = handleAusApi(t);
        if (ausApi) handleMerken(tid, ausApi, 'api', bild);
      }

      // Datum der letzten Nachricht ins Startdatum des Tasks, damit in ClickUp
      // sichtbar und sortierbar ist, wie lange nichts mehr passiert ist.
      const letzte = isoVonMs(t.timestamp);
      if (letzte) {
        const w = handleVon(tid) || {};
        if (w.letzte !== letzte) handleMerken(tid, '', 'vorschau', null, letzte);
        const task = cuTasks[tid];
        // Nur nach vorn. Haengen zwei Unterhaltungen am selben Task, wuerde sonst
        // jede die andere ueberschreiben: die aeltere setzt zurueck, die neuere
        // wieder vor, und das in jedem Durchlauf. Fuer die Nachfass-Frist zaehlt
        // ohnehin die letzte Aktivitaet, also die spaetere der beiden.
        if (task && (!task.letzte || letzte > task.letzte)) {
          vormerken({ art: 'letzte', tid, titel: t.title, wert: letzte });
        }
      }

      // „urgent" heisst hier: die Antwort liegt bei uns. Sobald Josia
      // geantwortet hat, faellt die Markierung wieder weg. Eine Reaktion
      // aendert nichts, die ist keine offene Nachricht.
      //
      // Nur bei Status „angeschrieben". Sobald ein Task auf kommunikation,
      // abgesagt oder ongeboardet steht, hat Josia ihn selbst in die Hand
      // genommen, und dann fasst das Skript die Prioritaet nicht mehr an.
      // Am 30.09.2026 nachgemessen: von vier Unterhaltungen, bei denen das
      // Gegenueber zuletzt geschrieben hatte, waeren alle vier Fehlalarme
      // gewesen. Dreimal ein blosser Abbinder („Alles klar, danke"), einmal
      // eine Absage. Josia hatte sie am selben Tag bereits einsortiert, die
      // Regel ohne diese Schranke haette seine Triage wieder ueberschrieben.
      const wer = werZuletzt(t);
      if (wer === 'ich' || wer === 'gegenueber') {
        const task = cuTasks[tid];
        if (task && task.status === CU_STATUS_NEU) {
          const soll = wer === 'gegenueber';
          if (soll !== (task.prio === 'urgent')) {
            vormerken({ art: 'prio', tid, titel: t.title, wert: soll ? 'urgent' : '' });
          }
        }
      }

      // Die Benutzer-ID an einem Task nachtragen, der seine Unterhaltung schon
      // hat. Ohne das bekaemen nur neu verknuepfte Tasks eine ID, denn
      // geschrieben wird sie sonst allein beim Verknuepfen — der ganze Bestand
      // bliebe ohne Schluessel. Gesetzt wird einmal; danach ist `task.nutzer`
      // belegt und hier nichts mehr zu tun.
      if (nutzerID && cuTasks[tid] && !cuTasks[tid].nutzer && !cuTasks[tid].leiche) {
        vormerken({ art: 'nutzer', tid, titel: t.title, wert: nutzerID });
      }

      // Zuerst die Benutzer-ID, vor Bild und Handle und Namen. Sie kommt aus
      // den Props der Zeile, nicht aus gelesenem Text, ist ueber ein Neuladen
      // stabil und fuer dieselbe Person in beiden Postfaechern dieselbe. Damit
      // deckt sie beide Faelle auf einmal ab: den Task, der noch gar keine
      // Unterhaltung hat, und den, der schon eine im anderen Ordner hat.
      if (!cuTasks[tid] && nutzerID && cuNutzer[nutzerID]
          && !cuNutzer[nutzerID].leiche && !(cuNutzer[nutzerID].tids || []).includes(tid)) {
        vormerken({
          art: 'verbinden-handle', tid, titel: t.title, taskId: cuNutzer[nutzerID].taskId, bild,
        });
      }

      // Gibt es zu dieser Unterhaltung noch keinen Task, aber einen im
      // Marketplace erfassten mit demselben Profilbild, gehoeren sie zusammen.
      // Nicht an eine Karteileiche haengen. Im Bild-Register steht sie nur,
      // wenn kein gueltiger Task dieselbe Bild-ID hat — dann gibt es hier
      // nichts zu verbinden. Die Zeile fuer verbinden-handle weiter unten
      // prueft das schon lange, diese nicht.
      //
      // Diese Schranke und die in ausfuehren() gehoeren zusammen, und zwar in
      // dieser Richtung: ausfuehren() verwirft den Auftrag, abarbeiten() ruft
      // danach scanRows() auf, und scanRows merkt ihn sofort wieder vor. Fehlt
      // die Schranke hier, dreht das endlos — nachgemessen an der Mutation M3,
      // die nicht rot lief, sondern nie fertig wurde. Dieselbe Falle wie beim
      // Startdatum am 06.10.2026, siehe vormerken().
      if (!cuTasks[tid] && bild && cuBilder[bild] && !cuBilder[bild].tid
          && !cuBilder[bild].leiche) {
        vormerken({ art: 'verbinden', tid, titel: t.title, bild });
      }

      // Dasselbe Profilbild, aber der Task hat schon eine Unterhaltung: dann ist
      // das dieselbe Person ein zweites Mal — einmal als Partner-Nachricht,
      // einmal als normale DM. Beide gehoeren in denselben Task.
      //
      // Das Profilbild ist dafuer der bessere Schluessel als der Handle. Bei
      // normalen DMs nennt der Vorschautext den Handle naemlich nie, dort steht
      // „Name: Text" — am 06.10.2026 im Postfach gemessen: null von neun
      // Unterhaltungen mit bekanntem Handle. Die Bild-ID steht dagegen an jeder
      // Zeile, weil sie in der Adresse des Profilfotos steckt.
      if (!cuTasks[tid] && bild && cuBilder[bild] && cuBilder[bild].tid
          && !cuBilder[bild].leiche && !(cuBilder[bild].tids || []).includes(tid)) {
        vormerken({ art: 'verbinden-handle', tid, titel: t.title, taskId: cuBilder[bild].taskId, bild });
      }

      // Aus UpPromote importierte Tasks haben keine Unterhaltung, weil viele
      // Affiliates nie ueber das Partner-Postfach angeschrieben wurden. Faengt
      // Josia spaeter doch eine an, taucht sie hier auf und wird ueber den
      // Handle mit dem vorhandenen Task verbunden — ohne Zutun.
      if (!cuTasks[tid]) {
        const hier = (handleVon(tid) || {}).handle || vorschau;
        // Gesucht wird im ganzen Bestand, nicht nur unter den Tasks ohne
        // Unterhaltung. Beim Umzug von der Business Suite auf instagram.com
        // tragen die Altbestaende naemlich bereits eine — nur eben die alte,
        // 39-stellige. Genau die sollen ihre Instagram-Unterhaltung bekommen.
        const perHandle = hier && alleTasks().find((x) => !x.leiche
          && !(x.tids || []).includes(tid) && handleVonTask(x) === hier);
        if (perHandle) {
          vormerken({ art: 'verbinden-handle', tid, titel: t.title, taskId: perHandle.taskId, bild });
        }
        // Fruehr wurde hier, wenn kein Handle zu holen war, ueber den
        // Anzeigenamen verknuepft — automatisch. Das ist seit 7.5 vorbei.
        //
        // Der Grund ist nicht, dass der Namensvergleich falsch lag; seine
        // Schranken sind eng, und ein belegter Fehltreffer ist nicht bekannt.
        // Es sind drei andere:
        //
        //   1. Sein Eingangsmaterial kommt aus der Postfachzeile, und genau
        //      das hat sich am 14.10.2026 als unzuverlaessig erwiesen — 33
        //      Task-Titel trugen Vorschautext, weitere den Namen der
        //      Nachbarzeile.
        //   2. Sein Fehler ist still: zwei Creator in einem Datensatz faellt
        //      erst Wochen spaeter an Zahlen auf, die nicht passen. Ein nicht
        //      verknuepfter Task steht dagegen sichtbar im Panel.
        //   3. Die Benutzer-ID deckt inzwischen ab, was er frueher tragen
        //      musste — auch den Zusammenfuehrungs-Fall, und die kommt aus den
        //      Props statt aus gelesenem Text.
        //
        // Vorgeschlagen wird weiter: im Panel unter „Unterhaltungen ohne Task",
        // mit Knopf zum Uebernehmen. Das ist zugleich das Protokoll — dort ist
        // zu sehen, was der Vergleich zugeordnet haette.
      }

      if (fOn && follow[tid].title !== t.title) { follow[tid].title = t.title; followTitles = true; }

    }
    if (followTitles) saveFollow();

  }

  // Zeigt den Pipeline-Status aus ClickUp in der Farbe des Status. Ohne Task ein
  // neutrales Pluszeichen, ohne eingerichtete Verbindung gar nichts.
  function setzeCrmChip(chip, tid) {
    if (!chip) return;
    if (!cuEingerichtet()) { chip.hidden = true; return; }
    chip.hidden = false;
    const task = cuTasks[tid];
    if (task) {
      chip.textContent = task.status || 'im CRM';
      chip.classList.add('on');
      chip.style.background = task.farbe;
      chip.style.borderColor = task.farbe;
      chip.title = 'In ClickUp öffnen';
    } else {
      chip.textContent = 'CRM +';
      chip.classList.remove('on');
      chip.style.background = '';
      chip.style.borderColor = '';
      chip.title = 'Task in ClickUp anlegen';
    }
  }

  // ---------- Handle besorgen, bevor ein Task ohne ihn entsteht ----------
  // Ohne Handle ist ein Task fuer saemtliche Automatiken unsichtbar. Statt das
  // Anlegen zu verweigern — dann waere die Markierung nur noch lokal und fuer
  // Clea gar nicht sichtbar — wird der Handle beschafft, waehrend der Task
  // ganz normal entsteht.
  //
  // Stufe 1: die Unterhaltung oeffnen und die Kontaktkarte lesen. Das ist die
  // einzige zweifelsfreie Quelle, dort steht das Profil der Person, mit der
  // tatsaechlich geschrieben wird.
  async function handleAusUnterhaltung(tid) {
    const eintrag = threadRows().find(([, t]) => t.threadID === tid);
    if (!eintrag) return '';
    if (offenerThread() !== tid) zeileOeffnen(eintrag[0]);
    for (let i = 0; i < 24; i++) {
      await sleep(250);
      const h = handleAusKarte();
      if (h && HANDLE_MUSTER.test(h.toLowerCase())) return h.toLowerCase();
    }
    return '';   // Es gibt nicht zu jeder Unterhaltung eine Kontaktkarte
  }

  let handleFrageOffen = false;

  // Stufe 2: nachfragen, aber nichts blockieren. „Später nachtragen" ist ein
  // vollwertiger Ausgang — der Task ist dann ueber den Tag „handle-fehlt" und
  // die Liste im Panel auffindbar.
  function handleAbfragen(titel) {
    if (handleFrageOffen) return Promise.resolve('');
    handleFrageOffen = true;
    return new Promise((fertig) => {
      const huelle = el('div');
      huelle.id = 'igfu-frage';
      const kasten = el('div', 'igfu-frage-kasten');
      kasten.append(
        el('b', '', 'Instagram-Handle fehlt'),
        el('div', 'igfu-frage-wer', titel || 'Unbekannt'),
        el('div', 'igfu-frage-text',
          'Die Kontaktkarte gibt nichts her. Ohne Handle greift bei diesem Task '
          + 'keine Automatik — weder UpPromote noch Content noch die Warensendung.'),
      );
      const feld = el('input');
      feld.type = 'text';
      feld.placeholder = 'z. B. max.mustermann';
      feld.autocomplete = 'off';
      kasten.appendChild(feld);
      const hinweis = el('div', 'igfu-frage-text', '');

      const schliessen = (wert) => {
        huelle.remove();
        handleFrageOffen = false;
        fertig(wert);
      };
      const uebernehmen = () => {
        const h = String(feld.value || '').trim().replace(/^@/, '').toLowerCase();
        if (!h) { schliessen(''); return; }
        if (!HANDLE_MUSTER.test(h)) {
          hinweis.textContent = 'Das sieht nicht nach einem Instagram-Handle aus.';
          return;
        }
        schliessen(h);
      };

      const knoepfe = el('div', 'igfu-form-knoepfe');
      knoepfe.append(
        button('igfu-done', 'Übernehmen', uebernehmen),
        button('igfu-link', 'Auf Instagram suchen',
          () => window.open('https://www.instagram.com/', '_blank', 'noopener'),
          'Öffnet Instagram in einem neuen Tab. Das Suchen bleibt Handarbeit.'),
        button('igfu-link', 'Später nachtragen', () => schliessen('')),
      );
      kasten.append(hinweis, knoepfe);
      feld.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') uebernehmen();
        if (e.key === 'Escape') schliessen('');
      });
      huelle.appendChild(kasten);
      document.body.appendChild(huelle);
      try { feld.focus(); } catch (e) { /* egal */ }
    });
  }

  // Beschafft den Handle und traegt ihn nach. Laeuft neben dem Anlegen her und
  // haelt es nie auf.
  async function handleBeschaffen(tid, titel) {
    // Darf nichts unbehandelt nach oben fliegen: der Aufrufer wartet zwar, soll
    // aber am Anlegen nicht scheitern, nur weil der Handle nicht zu holen war.
    try {
      if (!isInbox() || !cuEingerichtet()) return '';
      // Ein bekannter Handle beendet die Suche, auch ein schwacher. Das ist
      // Absicht: diese Funktion laeuft beim *Anlegen* eines Tasks und darf
      // nicht auf eine Zusatzabfrage warten — sonst entsteht der Task zu spaet
      // oder gar nicht. Verbessert wird der Handle an anderer Stelle:
      // karteAuslesen() liest die geoeffnete Unterhaltung aus und ueberschreibt
      // einen schwachen Wert mit der Quelle „karte".
      const bekannt = handleVon(tid);
      if (bekannt && bekannt.handle) return bekannt.handle;
      // Auf instagram.com steht in der Zeile haeufig der Handle selbst
      // („stadtpedal"), nicht der Anzeigename. Dann ist nichts zu holen und
      // nichts zu fragen. Geprueft wird der unveraenderte Titel — so wie
      // ueberall, sonst wird aus jedem Vornamen ein Handle.
      const ausTitel = String(titel || '').trim();
      if (isIG() && HANDLE_MUSTER.test(ausTitel)) {
        handleMerken(tid, ausTitel.toLowerCase(), 'karte');
        vormerken({ art: 'handle', tid, titel, wert: ausTitel.toLowerCase() });
        return ausTitel.toLowerCase();
      }
      const ausKarte = await handleAusUnterhaltung(tid);
      const h = ausKarte || await handleAbfragen(titel);
      if (!h) return '';
      handleMerken(tid, h, ausKarte ? 'karte' : 'hand');
      vormerken({ art: 'handle', tid, titel, wert: h });
      return h;
    } catch (e) {
      toast('Handle: ' + (e && e.message ? e.message : 'unbekannter Fehler'));
      return '';
    }
  }

  async function crmKlick(tid, titel) {
    if (!tid) return;
    const task = cuTasks[tid];
    if (task && task.url) { window.open(task.url, '_blank', 'noopener'); return; }
    // Erst den Handle, dann anlegen — und zwar abgewartet. Ohne Handle kann
    // cuTaskSichern nicht erkennen, dass es zu dieser Person schon einen Task
    // gibt, und legt einen zweiten an. Genau so waere aus Bernhard im normalen
    // Postfach eine Dublette geworden: die Zeile heisst dort
    // „Bernhard | Laufen & Trailrunning", der Task „lauf_kalti_lauf — Bernhard
    // Kaltrapp", und ohne Handle verbindet die beiden nichts.
    //
    // Vorher lief das absichtlich nebenher, damit das Anlegen nicht wartet. Der
    // gesparte Augenblick ist eine Dublette im CRM nicht wert.
    toast('Suche den Instagram-Handle …');
    const handle = await handleBeschaffen(tid, titel);
    try {
      const neu = await cuTaskSichern(tid, titel, handle);
      if (neu && neu.tids && neu.tids.length > 1) {
        toast('An den vorhandenen Task gehängt: ' + rohTitel(neu.titel));
        scanRows();
        return;
      }
      scanRows();
      toast('Task angelegt: ' + (neu.titel || titel));
    } catch (e) {
      toast('ClickUp: ' + e.message);
    }
  }

  function toggle(kind, tid, title) {
    if (!tid) return;
    {
      if (follow[tid]) delete follow[tid];
      else follow[tid] = { title: title || 'Unbekannt', flaggedAt: Date.now(), due: '', note: '' };
      saveFollow();
      vormerken({ art: 'follow', tid, titel: title || (follow[tid] && follow[tid].title), wert: !!follow[tid] });
      // Laeuft nebenher. Der Task entsteht sofort, der Handle kommt nach.
      if (follow[tid] && !cuTasks[tid]) handleBeschaffen(tid, title);
    }
    scanRows();
    updateLauncher();
    if (panelOpen) renderPanel();
  }

  // Klicks auf die Knöpfe ganz früh abfangen, damit Meta die Unterhaltung
  // dabei nicht öffnet.
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
    window.addEventListener(type, (e) => {
      const chip = e.target instanceof Element && e.target.closest('.igfu-tag');
      if (!chip) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      e.preventDefault();
      if (type === 'click') {
        const wrap = chip.closest('.igfu-tags');
        if (!wrap) return;
        const imKopf = wrap.classList.contains('igfu-kopf');
        // Im Kopf aendert die Status-Pille den Status, sobald es einen Task
        // gibt. Ohne Task legt sie ihn an, wie an den Zeilen der Liste auch.
        if (chip.dataset.kind === 'crm' && imKopf && cuTasks[wrap.dataset.tid]) {
          statusMenue(chip, wrap.dataset.tid);
        } else if (chip.dataset.kind === 'tag' || chip.dataset.kind === 'tagmenue') {
          tagMenue(chip, wrap.dataset.tid);
        } else if (chip.dataset.kind === 'crm') crmKlick(wrap.dataset.tid, wrap.dataset.title);
        // Der Postfach-Knopf schaltet nichts um, er fuehrt woandershin.
        else if (chip.dataset.kind === 'postfach') {
          if (chip.dataset.ziel) {
            // postfachLink statt einer fest gebauten instagram.com-Adresse:
            // eine Kennung aus der Business Suite braucht die alte Adresse.
            window.open(postfachLink(chip.dataset.ziel, chip.dataset.zielIg === '1'),
              '_blank', 'noopener');
          }
        } else toggle(chip.dataset.kind, wrap.dataset.tid, wrap.dataset.title);
      }
    }, true);
  }

  // ---------- Creator Marketplace ----------
  // Hier ist das Handle sicher bekannt. Wer hier erfasst wird, hat es im Task,
  // lange bevor eine Unterhaltung existiert. Die Bild-ID des Profilfotos ist
  // der Schluessel, ueber den beides spaeter zusammenfindet.

  const MARKT_BLOCK = new Set([
    'follower', 'aufrufe', 'interaktionen', 'entdecken', 'listen', 'kampagnen',
    'trends', 'suchen', 'mehr', 'zielgruppe', 'creator', 'kontaktieren',
    'responsive', 'relevanz', 'partnership', 'reels',
  ]);

  function karteZu(knoten) {
    let e = knoten.parentElement;
    for (let i = 0; i < 8 && e; i++, e = e.parentElement) {
      const img = e.querySelector && e.querySelector('img[src*="cdninstagram"], img[src*="fbcdn"]');
      if (img) return { box: e, bild: bildIDAusUrl(img.src) };
    }
    return null;
  }

  function bildIDAusUrl(url) {
    try {
      const u = new URL(url);
      const m = u.pathname.match(/\/([0-9]{6,})_/);
      return m ? m[1] : '';
    } catch (e) { return ''; }
  }

  // ---------- Inhalte des Creator-Marketing-Hubs ----------
  // Jede Content-Kachel traegt am React-Fiber ein content-Objekt. Entscheidend
  // ist ad_ready_status, nicht pa_content_type: Berechtigung und Content-Art
  // sind zwei unabhaengige Achsen, es gibt UGC mit Rechten und Branded Content
  // ohne. Metas Filter kennt genau drei Zustaende:
  //   NO_ISSUES  „Fuer Anzeige bereit"    Rechte liegen vor
  //   WARNINGS   „Handeln erforderlich"   keine Berechtigung, aber anfragbar
  //   (dritter)  „Unzulaessig"            geht nicht
  // Gezaehlt wird als Positivliste, damit der dritte Wert, den wir noch nie
  // gesehen haben, nie versehentlich mitzaehlt.
  const INHALT_BEREIT = 'NO_ISSUES';
  const INHALT_ANFRAGEN = 'WARNINGS';

  function inhaltVonKnoten(el) {
    let f = null;
    for (let k of Object.keys(el)) { if (k.startsWith('__reactFiber$')) { f = el[k]; break; } }
    for (let i = 0; i < 35 && f; i++, f = f.return) {
      const p = f.memoizedProps;
      if (p && p.content && p.content.content_id) return p.content;
    }
    return null;
  }

  const inhalte = () => GM_getValue(CU_CONTENT, {}) || {};
  const gesehenInhalte = new Set();

  function scanInhalte() {
    if (!isInhalte()) return;
    const alle = inhalte();
    let neu = false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const t = (n.nodeValue || '').trim();
      if (t.length < 3 || t.length > 30 || !HANDLE_MUSTER.test(t)) continue;
      const p = n.parentElement;
      if (!p || p.closest('.igfu-crm-pille')) continue;
      const c = inhaltVonKnoten(p);
      if (!c) continue;
      const schluessel = c.content_id + '|' + t;
      if (gesehenInhalte.has(schluessel)) continue;
      gesehenInhalte.add(schluessel);
      if (c.ad_ready_status !== INHALT_BEREIT && c.ad_ready_status !== INHALT_ANFRAGEN) continue;
      const e = alle[t] || { bereit: false, anfragen: false };
      if (c.ad_ready_status === INHALT_BEREIT) e.bereit = true; else e.anfragen = true;
      e.stand = Date.now();
      alle[t] = e;
      neu = true;
    }
    if (neu) GM_setValue(CU_CONTENT, alle);
  }

  // Traegt den eingesammelten Stand in ClickUp ein. Laeuft im Postfach, weil der
  // Aktualisieren-Knopf dort sitzt, und arbeitet nur mit dem, was auf der
  // Inhalte-Seite schon gesehen wurde.
  async function inhalteAnwenden() {
    if (!cuEingerichtet() || cuLaeuft) return 0;
    const alle = inhalte();
    const handles = Object.keys(alle).filter((h) => alle[h] && (alle[h].bereit || alle[h].anfragen));
    if (!handles.length) return 0;
    cuLaeuft = true;
    try {
      await cuTasksLaden();
      let fertig = 0;
      for (const t of alleTasks()) {
        if (t.leiche) continue;
        const h = handleVonTask(t);
        if (!h || !alle[h]) continue;
        // Der Tag ist eine Tatsache, kein Zustand: er wird auch dann gesetzt,
        // wenn der Status wegen der Leiter nicht mehr wandert, und nie entfernt.
        if (!t.adcode) {
          await cuTagSetzen(t.taskId, CU_TAG_ADCODE, '#30a46c');
          t.adcode = true;
        }
        if (!darfSetzen(t.status, CU_STATUS_CONTENT)) continue;
        try {
          await cuRequest('PUT', '/task/' + t.taskId, { status: CU_STATUS_CONTENT });
          t.status = CU_STATUS_CONTENT;
          fertig++;
        } catch (e) {
          // Schranke: der Tag oben ist gesetzt, der Status bleibt liegen. Der
          // Tag ist eine Tatsache, der Status Josias Entscheidung.
          if (!e.schranke) throw e;
        }
      }
      if (fertig) cuSpeichern();
      return fertig;
    } catch (e) {
      toast('Inhalte: ' + e.message);
      return 0;
    } finally {
      cuLaeuft = false;
    }
  }

  function scanMarkt() {
    if (!isMarkt() || !cuEingerichtet()) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const treffer = [];
    let n;
    while ((n = walker.nextNode())) {
      const t = (n.nodeValue || '').trim();
      if (t.length < 3 || t.length > 30 || !HANDLE_MUSTER.test(t) || MARKT_BLOCK.has(t)) continue;
      const p = n.parentElement;
      if (!p || p.hasAttribute('data-igfu-crm')) continue;
      // Nicht in die eigene Pille hinein: „recherchiert" sieht aus wie ein Handle
      if (p.closest('.igfu-crm-pille')) continue;
      treffer.push([n, t]);
    }
    for (const [knoten, handle] of treffer) {
      const eltern = knoten.parentNode;
      if (!eltern) continue;
      const karte = karteZu(knoten);
      const pille = document.createElement('button');
      pille.type = 'button';
      pille.className = 'igfu-crm-pille';
      // Das Marketplace-Skript ueberspringt alles mit diesem Merkmal. Ohne das
      // haelt es den Status „recherchiert" fuer ein Handle und haengt seine
      // pinke Pille in diese hier hinein.
      pille.setAttribute('data-igm-linked', '1');
      pille.dataset.handle = handle;
      pille.dataset.bild = (karte && karte.bild) || '';
      eltern.insertBefore(pille, knoten.nextSibling);
      eltern.setAttribute('data-igfu-crm', '1');
    }
    for (const pille of document.querySelectorAll('.igfu-crm-pille')) setzeMarktPille(pille);
  }

  function setzeMarktPille(pille) {
    const task = pille.dataset.bild && cuBilder[pille.dataset.bild];
    if (task) {
      pille.textContent = task.status || 'im CRM';
      pille.dataset.an = '1';
      pille.style.background = task.farbe;
      pille.title = 'In ClickUp öffnen';
    } else {
      pille.textContent = 'ins CRM +';
      pille.dataset.an = '0';
      pille.style.background = '';
      pille.title = 'Creator als „recherchiert" in ClickUp anlegen';
    }
  }

  async function marktKlick(pille) {
    const handle = pille.dataset.handle;
    const bild = pille.dataset.bild;
    const vorhanden = bild && cuBilder[bild];
    if (vorhanden) { window.open(vorhanden.url, '_blank', 'noopener'); return; }
    pille.textContent = 'lege an …';
    try {
      const t = await cuRequest('POST', '/list/' + encodeURIComponent(cuListe()) + '/task', {
        name: handle,
        status: CU_STATUS_MARKT,
        markdown_description: beschreibungMarkt(handle, bild),
      });
      const neu = taskAufbereiten(t);
      neu.bild = neu.bild || bild;
      if (neu.bild) cuBilder[neu.bild] = neu;
      cuSpeichern();
      setzeMarktPille(pille);
    } catch (e) {
      setzeMarktPille(pille);
      console.warn('[Markierungen] ClickUp:', e.message);
    }
  }

  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
    window.addEventListener(type, (e) => {
      const pille = e.target instanceof Element && e.target.closest('.igfu-crm-pille');
      if (!pille) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      e.preventDefault();
      if (type === 'click') marktKlick(pille);
    }, true);
  }

  // ---------- Übersicht ----------

  let panelOpen = false;
  let launcher, panel, bodyEl, toastEl, formEl, refreshBtn, tippEl, filterBtn;
  // Instagram hat keinen Filter fuer Ungelesene. Der Lesestatus steht aber an
  // jeder Zeile, also laesst er sich nachruesten: gelesene Zeilen werden
  // ausgeblendet. Die Einstellung haelt ueber das Neuladen hinweg.
  const KEY_NUR_UNGELESEN = 'igfu:nur-ungelesen:v1';
  const nurUngelesen = () => GM_getValue(KEY_NUR_UNGELESEN, false) === true;

  const todayStr = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const fmt = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);

  function dueInfo(due) {
    if (!due) return { text: 'Keine Wiedervorlage', cls: '' };
    const diff = daysBetween(todayStr(), due);
    if (diff < 0) return { text: diff === -1 ? 'Seit gestern überfällig' : 'Seit ' + -diff + ' Tagen überfällig', cls: 'late' };
    if (diff === 0) return { text: 'Heute fällig', cls: 'today' };
    if (diff === 1) return { text: 'Morgen fällig', cls: '' };
    return { text: 'Fällig am ' + fmt(due), cls: '' };
  }

  function sortedFollow() {
    return Object.entries(follow).sort(([, a], [, b]) => {
      if (a.due && b.due) return a.due.localeCompare(b.due);
      if (a.due) return -1;
      if (b.due) return 1;
      return a.flaggedAt - b.flaggedAt;
    });
  }


  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(cls, text, onClick, title) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', onClick);
    return b;
  }

  function filterStand() {
    if (!filterBtn) return;
    const an = nurUngelesen();
    filterBtn.classList.toggle('on', an);
    filterBtn.textContent = an ? 'Nur ungelesene ✓' : 'Nur ungelesene';
    filterBtn.hidden = !isIG();
  }

  function stilEinspielen() {
    if (document.getElementById('igfu-style')) return;
    const style = document.createElement('style');
    style.id = 'igfu-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function buildUI() {
    if (launcher) return;
    stilEinspielen();

    launcher = button('', '', () => { panelOpen ? closePanel() : openPanel(); });
    launcher.id = 'igfu-launch';
    document.body.appendChild(launcher);

    refreshBtn = button('', 'Aktualisieren', () => allesAktualisieren());
    refreshBtn.id = 'igfu-refresh';
    document.body.appendChild(refreshBtn);

    filterBtn = button('', 'Nur ungelesene', () => {
      GM_setValue(KEY_NUR_UNGELESEN, !nurUngelesen());
      filterStand();
      scanRows();
    }, 'Blendet gelesene Unterhaltungen aus. Instagram selbst kann das nicht.');
    filterBtn.id = 'igfu-filter';
    document.body.appendChild(filterBtn);
    filterStand();

    // Erklaerung als eigener Tooltip. Die eingebaute Sprechblase des Browsers
    // kommt zu spaet und laesst sich nicht lesbar gliedern.
    tippEl = el('div');
    tippEl.id = 'igfu-tipp';
    tippEl.setAttribute('role', 'tooltip');
    const kopf = el('b', '', 'Holt nach, was seit dem letzten Lauf passiert ist');
    const liste = el('ul');
    for (const t of [
      'neue Nachrichten in beide Richtungen, auch die, die du selbst geschrieben hast',
      'Datum der letzten Nachricht ins Startdatum des Tasks, damit du in ClickUp nach Dringlichkeit sortieren kannst',
      'Priorität „urgent", solange die Antwort bei dir liegt, und wieder weg, sobald du geantwortet hast',
      'Instagram-Handles aus den Vorschautexten, und benennt die Tasks entsprechend um',
      'Unterhaltungen, die zu einem im Marketplace erfassten Creator gehören, werden mit ihm verbunden',
      'bestätigte Affiliates aus UpPromote auf „' + CU_STATUS_ONBOARD + '"',
      'Creator mit nutzbarem Content auf „' + CU_STATUS_CONTENT + '" — eingesammelt auf der Inhalte-Seite',
    ]) liste.appendChild(el('li', '', t));
    const fuss = el('div', 'igfu-tipp-fuss',
      'Läuft nur so weit nach unten, bis er am letzten Lauf vorbei ist, meist ein paar Zeilen. '
      + 'Beim allerersten Mal geht er einmal komplett durch. Legt keine neuen Tasks an und ändert '
      + 'keine Follow-ups. Den vollständigen Durchlauf findest du im Panel unter ClickUp.');
    tippEl.append(kopf, liste, fuss);
    document.body.appendChild(tippEl);

    const tippZeigen = () => {
      const r = refreshBtn.getBoundingClientRect();
      tippEl.style.left = Math.round(Math.max(8, r.left)) + 'px';
      tippEl.style.bottom = Math.round(window.innerHeight - r.top + 10) + 'px';
      tippEl.classList.add('show');
    };
    const tippVerstecken = () => tippEl.classList.remove('show');
    refreshBtn.addEventListener('mouseenter', tippZeigen);
    refreshBtn.addEventListener('focus', tippZeigen);
    refreshBtn.addEventListener('mouseleave', tippVerstecken);
    refreshBtn.addEventListener('blur', tippVerstecken);

    panel = el('section');
    panel.id = 'igfu-panel';
    panel.setAttribute('aria-label', 'Markierungen');
    panel.hidden = true;

    const head = el('header', 'igfu-head');
    head.appendChild(el('h2', '', 'Markierungen'));
    const actions = el('div', 'igfu-head-actions');
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = 'application/json,.json';
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => importData(fileInput));
    const closeBtn = button('igfu-close', '×', closePanel, 'Schließen');
    closeBtn.setAttribute('aria-label', 'Schließen');
    actions.append(
      // Hiess bis 9.8 „ClickUp". Josia am 25.11.2026: „Mit Clickup als
      // Ueberkategorie das macht nicht so wirklich Sinn eigentlich oder?" —
      // er hat recht, dahinter stehen auch UpPromote, die Meta-API und reine
      // Anzeigefunktionen. „Einstellungen" war sein eigener Vorschlag.
      button('igfu-link', 'Einstellungen', () => formularUmschalten(),
        'Zugänge, Abgleiche und Reparaturen'),
      button('igfu-link', 'Sichern', exportData, 'Alle Markierungen als Datei herunterladen'),
      button('igfu-link', 'Laden', () => fileInput.click(), 'Gesicherte Datei wieder einlesen'),
      fileInput,
      closeBtn,
    );
    head.appendChild(actions);

    formEl = baueFormular();
    // Beim Oeffnen im Hintergrund nachzaehlen, wenn der Stand alt ist. Die
    // Zeile aktualisiert sich danach von allein.
    if (lueckeVeraltet()) {
      lueckeNachzaehlen().then(() => { if (formEl && formEl.isConnected) standAnzeigenGlobal(); });
    }
    bodyEl = el('div', 'igfu-body');
    panel.append(head, formEl, bodyEl);
    document.body.appendChild(panel);

    toastEl = el('div');
    toastEl.id = 'igfu-toast';
    toastEl.setAttribute('role', 'status');
    document.body.appendChild(toastEl);

    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panelOpen) closePanel(); });
  }

  // Der Token wird nur geschrieben, nie wieder ins Feld zurueckgeschrieben. Im
  // Formular steht deshalb nur, ob einer hinterlegt ist.
  // Die Standzeile des gerade gebauten Formulars, von aussen aufrufbar.
  let standAnzeigenGlobal = () => {};

  function baueFormular() {
    const f = el('div', 'igfu-form');
    f.hidden = true;

    const hinweis = el('p', 'igfu-form-hinweis');

    const listenFeld = el('input');
    listenFeld.type = 'text';
    listenFeld.placeholder = 'z. B. 900000000001';
    listenFeld.value = cuListe();
    const listenLabel = el('label', '', 'Listen-ID');
    listenLabel.appendChild(listenFeld);

    const tokenFeld = el('input');
    tokenFeld.type = 'password';
    tokenFeld.autocomplete = 'off';
    tokenFeld.placeholder = 'pk_…';
    const tokenLabel = el('label', '', 'ClickUp-Token');
    tokenLabel.appendChild(tokenFeld);

    const upFeld = el('input');
    upFeld.type = 'password';
    upFeld.autocomplete = 'off';
    upFeld.placeholder = 'Schlüssel aus UpPromote, Einstellungen › Integrationen';
    const upLabel = el('label', '', 'UpPromote-Token');
    upLabel.appendChild(upFeld);

    const metaFeld = el('input');
    metaFeld.type = 'password';
    metaFeld.autocomplete = 'off';
    metaFeld.placeholder = 'Page-Access-Token mit instagram_manage_messages';
    const metaLabel = el('label', '', 'Meta-Token');
    metaLabel.appendChild(metaFeld);

    // Bis 9.8 hingen alle 16 Knoepfe in einer einzigen flachen Reihe. Josia am
    // 25.11.2026: „brauchen wir diese ganzen Links/Funktionalitaeten hier
    // wirklich alle und wenn ja koennen wir das bitte so irgendwo einbauen,
    // dass es etwas sinnvoller/uebersichtlicher ist."
    //
    // Geordnet wird nach dem, was ein Knopf anrichtet, nicht danach, welches
    // Fremdsystem er anspricht. Die Trennung „liest nur" gegen „schreibt in
    // ClickUp" ist die wichtigste: bei den schreibenden hat Josia sich zweimal
    // Schaden geholt — Task-Namen aus dem Seitentext (siehe
    // namenRichtigstellen) und Fristen vor dem Startdatum.
    const gruppe = (titel, text, art) => {
      const g = el('div', 'igfu-form-gruppe');
      if (art) g.dataset.art = art;
      g.appendChild(el('p', 'igfu-form-gruppe-titel', titel));
      if (text) g.appendChild(el('p', 'igfu-form-gruppe-text', text));
      const k = el('div', 'igfu-form-knoepfe');
      g.appendChild(k);
      return { g, k };
    };
    // Dasselbe, aber zugeklappt. Fuer die einmaligen Altlasten-Reparaturen:
    // sie finden noch Arbeit (am 25.11.2026 nachgezaehlt, Zahlen stehen in
    // docs/bedienung.md), aber man braucht sie fast nie.
    const klappe = (titel, text) => {
      const g = el('details', 'igfu-form-gruppe igfu-form-klappe');
      g.appendChild(el('summary', '', titel));
      if (text) g.appendChild(el('p', 'igfu-form-gruppe-text', text));
      const k = el('div', 'igfu-form-knoepfe');
      g.appendChild(k);
      return { g, k };
    };

    const zugang = gruppe('Zugang', 'Liste und Token. Hier wird nur gespeichert und geprüft.');
    const holen = gruppe('Holen und abgleichen',
      'Daten aus UpPromote, Meta und ClickUp nachziehen.');
    const pruefen = gruppe('Prüfen', 'Ändert nichts — stellt nur Fundlisten ins Panel.');
    const reparieren = gruppe('Reparieren', 'Schreibt in ClickUp. Vorher kurz überlegen.', 'schreibt');
    // Eigene Gruppe, weil der Sammler weder holt noch prueft noch in ClickUp
    // schreibt: er liest beim Durchklicken mit und gibt eine Datei heraus.
    const sammler = gruppe('Nachfass-Sammler',
      'Holt die Verläufe überfälliger Unterhaltungen: zuerst über die Meta-API, den Rest öffnet '
      + 'der Tab-Lauf auf instagram.com nacheinander. Liest auch beim Öffnen von Hand mit. '
      + 'Schreibt nichts in ClickUp. Der Korb leert sich beim Export, spätestens nach '
      + KORB_TAGE + ' Tagen.');
    const einmalig = klappe('Einmalige Reparaturen',
      'Altlasten aus früheren Versionen. Schreibt ebenfalls in ClickUp.');

    const standAnzeigen = () => {
      const teile = [];
      teile.push(String(GM_getValue(CU_TOKEN, '') || '').trim() ? 'Token hinterlegt.' : 'Kein Token hinterlegt.');
      teile.push(cuListe() ? 'Liste ' + cuListe() + '.' : 'Keine Liste gesetzt.');
      teile.push(upToken() ? 'UpPromote verbunden.' : 'UpPromote nicht verbunden.');
      teile.push(metaToken()
        ? 'Meta-Token hinterlegt' + (metaSeite() ? ', Seite ' + metaSeite() + '.' : ', Seiten-ID fehlt noch.')
        : 'Kein Meta-Token — Verläufe kommen nur über den Tab-Lauf.');
      // Ob der Token auch *geht*, weiss man erst nach einem Abruf. Bis 10.2
      // stand hier „verbunden", sobald irgendetwas eingetragen war — auch ein
      // abgelaufener Token. Am 30.11.2026 zeigte sich, dass nie einer
      // funktioniert hatte.
      const ms = metaStatusText();
      if (metaToken() && ms) teile.push(ms);
      teile.push(abrufText());
      teile.push(autoText());
      const at = ablageText();
      if (at) teile.push(at);
      const funde = GM_getValue(META_FUNDE, null);
      if (funde && funde.liste) teile.push(funde.liste.length + ' Handles von Meta.');
      // Die Luecke steht immer da, auch wenn sie null ist: „nichts offen" ist
      // eine Auskunft, eine fehlende Zeile ist keine.
      const l = lueckeStand();
      if (l) {
        teile.push(l.anzahl
          ? l.anzahl + ' Affiliate(s) ohne Task'
            + (l.ohneHandle ? ', davon ' + l.ohneHandle + ' ohne Handle' : '')
            + ' (Stand ' + datumKurz(l.stand) + ').'
          : 'Alle aktiven Affiliates haben einen Task (Stand ' + datumKurz(l.stand) + ').');
      } else if (upToken()) {
        teile.push('Affiliates ohne Task: noch nicht gezählt.');
      }
      // Dafuer braucht es keinen Zaehllauf — das steht im gespiegelten
      // Task-Stand und ist der Grund, warum die Luecke oben zu gross aussehen
      // kann. Deshalb auch ohne UpPromote-Token.
      const blind = ohneSchluessel().length;
      if (blind) {
        teile.push(blind + ' Task(s) ohne Handle und ohne Mail — beim Zuordnen unsichtbar.');
      }
      // Ergebnis des letzten Tab-Laufs (10.5): was gelesen wurde und warum der
      // Rest nicht.
      const letzter = laufStand();
      if (letzter && letzter.gruende) {
        teile.push((letzter.aktiv ? 'Tab-Lauf läuft (' + letzter.i + ' von ' + letzter.ziele.length + '): '
          : 'Letzter Tab-Lauf' + (letzter.ende ? ' (' + datumKurz(letzter.ende) + ')' : '') + ': ')
          + laufZusammenfassung(letzter));
      }
      const korbStand = korbZahlen();
      teile.push(korbStand.unterhaltungen
        ? 'Sammler-Korb: ' + korbStand.unterhaltungen + ' Unterhaltung(en), '
          + korbStand.nachrichten + ' Nachrichten.'
        : 'Sammler-Korb: leer.');
      const offen = warteschlange().length;
      if (offen) teile.push(offen + ' Änderung(en) warten auf Übertragung.');
      hinweis.textContent = teile.join(' ');
    };
    // Damit das Nachzaehlen im Hintergrund die Zeile erreicht, ohne das
    // ganze Formular neu zu bauen.
    standAnzeigenGlobal = standAnzeigen;

    zugang.k.append(
      button('igfu-done', 'Speichern', async () => {
        GM_setValue(CU_LIST, listenFeld.value.trim());
        if (tokenFeld.value.trim()) GM_setValue(CU_TOKEN, tokenFeld.value.trim());
        if (upFeld.value.trim()) GM_setValue(UP_TOKEN, upFeld.value.trim());
        if (metaFeld.value.trim()) GM_setValue(META_TOKEN, metaFeld.value.trim());
        tokenFeld.value = '';
        upFeld.value = '';
        metaFeld.value = '';
        cuEinstellungenGeaendert();
        standAnzeigen();
        toast('Gespeichert. Ich prüfe die Verbindung …');
        await verbindungPruefen();
        standAnzeigen();
      }),
      button('igfu-link', 'Verbindung prüfen', async () => { await verbindungPruefen(); standAnzeigen(); }),
      button('igfu-link', 'Token löschen', () => {
        GM_setValue(CU_TOKEN, '');
        GM_setValue(UP_TOKEN, '');
        cuEinstellungenGeaendert();
        standAnzeigen();
        scanRows();
        toast('Beide Token gelöscht. Das Postfach arbeitet wieder rein lokal.');
      }),
    );

    holen.k.append(
      button('igfu-link', 'Lokale Follow-ups übernehmen', async () => { await uebernehmen(); standAnzeigen(); }),
      button('igfu-link', 'UpPromote abgleichen', async () => { await upAbgleichen(); standAnzeigen(); },
        'Bestätigte Affiliates aus UpPromote auf „' + CU_STATUS_ONBOARD + '" setzen'),
      button('igfu-link', 'Affiliates importieren', () => upImport(),
        'Legt aktive Affiliates als Tasks an, aus '
        + UP_PROGRAMME.map((p) => '„' + p.name + '"').join(' und ') + '. '
        + 'Erster Klick zählt nur, zweiter legt an.'),
      button('igfu-link', 'Inhalte-Seite öffnen', () => {
        const ziel = inhalteZiel();
        closePanel();
        if (!ziel.vollstaendig) {
          toast('Das Konto steht nicht in der Adresse. Bitte oben rechts prüfen, ob „Tzampas Food" ausgewählt ist.');
        }
        window.open(ziel.url, '_blank');
      },
        'Öffnet die Inhalte des Creator-Marketing-Hubs, nach Datum sortiert. Was dort sichtbar wird, '
        + 'sammelt das Skript ein. Beim nächsten Aktualisieren landet es in ClickUp.'),
      button('igfu-link', 'Handles über die Meta-API holen',
        async () => { await metaHandlesHolen(); standAnzeigen(); },
        'Fragt die Instagram-Unterhaltungen bei Meta ab. Die API nennt den Handle jedes '
        + 'Gegenübers — im Postfach steht er nirgends. Es wird nur gelesen, keine Unterhaltung '
        + 'geöffnet, nichts als gelesen markiert.'),
      button('igfu-link', 'Tags mit ClickUp abgleichen',
        async () => { await tagsAbgleichen(); standAnzeigen(); },
        'Holt die Tag-Liste neu und nimmt die Tags dazu, die an Tasks hängen. '
        + 'Danach stehen sie im Tag-Menü einer Unterhaltung zur Auswahl. '
        + 'Es wird nur gelesen — kein Tag wird gesetzt oder entfernt.'),
      button('igfu-link', 'Ganze Liste durchgehen', () => { closePanel(); allesAktualisieren(true); },
        'Scrollt die komplette Unterhaltungsliste durch statt nur bis zum letzten Lauf. '
        + 'Dauert deutlich länger. Nötig nach längerer Abwesenheit oder wenn etwas fehlt.'),
    );

    pruefen.k.append(
      button('igfu-link', 'Handles gegen UpPromote prüfen',
        async () => { await handlesPruefen(); standAnzeigen(); },
        'Vergleicht den Handle jedes Tasks mit dem, der bei UpPromote hinterlegt ist — '
        + 'zugeordnet über die Mailadresse. Ändert nichts, listet nur die Abweichungen.'),
      button('igfu-link', 'Falsch verbundene Unterhaltungen finden',
        async () => { await verbindungenPruefen(); standAnzeigen(); },
        'Sucht Tasks, an denen die Unterhaltung einer anderen Person hängt — so wie '
        + 'die Unterhaltung von Person A am Task von Person B. Verglichen werden Benutzer-ID und '
        + 'Handle. Es wird nur gelesen: nichts umbenannt, nichts abgehängt, kein Tag '
        + 'gesetzt. Jeder Fund steht als Liste im Panel, entschieden wird von Hand.'),
    );

    reparieren.k.append(
      button('igfu-link', 'Namen richtigstellen',
        async () => { await namenReparieren(); standAnzeigen(); },
        'Schneidet den Vorschautext aus Task-Namen heraus („… PersonYou: Hi Beispiel,") und '
        + 'entfernt falsche Handles wie „https". Betroffene Tasks landen danach in der Liste '
        + '„Handles nachtragen".'),
      button('igfu-link', 'Fehlende Fristen nachtragen',
        async () => { await fristenNachtragen(); standAnzeigen(); },
        'Setzt eine Nachfass-Frist bei jedem Task, der noch keine hat: ab „erste ware versendet" '
        + 'Versand plus 10 Wochentage, bei „ongeboardet" das Onboarding-Datum plus 14 Tage, '
        + 'darunter die letzte Nachricht plus 14 Tage. Tasks mit Frist bleiben unangetastet.'),
    );

    const autoZeile = el('label', 'igfu-auto');
    const autoBox = document.createElement('input');
    autoBox.type = 'checkbox';
    autoBox.checked = autoAn();
    autoBox.addEventListener('change', () => {
      GM_setValue(AUTO_AN, !!autoBox.checked);
      toast(autoBox.checked ? 'Täglicher Nachfass-Lauf eingeschaltet.' : 'Täglicher Nachfass-Lauf ausgeschaltet.');
      standAnzeigen();
    });
    autoZeile.append(autoBox, document.createTextNode(' Täglich ab 12 Uhr von selbst holen und ablegen'));
    autoZeile.title = 'Startet einmal am Tag „Fällige Verläufe holen" ohne Rückfrage, in einem offenen '
      + 'instagram.com-Tab, und legt die Datei danach in Downloads/' + ABLAGE_ORDNER + ' ab.';
    sammler.k.append(
      autoZeile,
      button('igfu-link', 'Fällige Verläufe holen', async () => { await faelligeVerlaeufeHolen(); standAnzeigen(); },
        'Holt die Verläufe aller überfälligen Tasks: zuerst über die Meta-API (höchstens 20 Nachrichten je '
        + 'Unterhaltung), was dort nicht kommt, öffnet der Tab-Lauf nach einer Rückfrage nacheinander. '
        + 'Geöffnete Unterhaltungen gelten bei Instagram danach als gelesen.'),
      button('igfu-link', 'Korb exportieren', async () => { await korbExportierenKnopf(); standAnzeigen(); },
        'Legt die mitgelesenen Verläufe als Datei in Downloads/' + ABLAGE_ORDNER + ' ab (nachfass-korb-….json) '
        + 'und leert danach den Korb. Geht das nicht, als normaler Download. Der tägliche Lauf macht das '
        + 'von selbst. Die Datei ist für die Nachfass-Sitzung gedacht und wird dort nach dem Lesen gelöscht.'),
      button('igfu-link', 'Korb leeren', () => { korbLeeren(); standAnzeigen(); },
        'Verwirft alle mitgelesenen Verläufe, ohne sie zu exportieren.'),
    );

    // Die drei hier sind Altlasten-Reparaturen aus frueheren Versionen. Am
    // 25.11.2026 im echten Bestand (362 Tasks) nachgezaehlt, rein lesend:
    //   Kennungen richtigstellen      8 Tasks
    //   Alte Postfach-Links entfernen 34 Tasks
    //   Anschreib-Links nachtragen    0 Tasks
    // Keine ist tot, deshalb bleibt keine weg — sie stehen nur zugeklappt.
    einmalig.k.append(
      button('igfu-link', 'Alte Postfach-Links entfernen',
        async () => { await altlinksEntfernen(); standAnzeigen(); },
        'Nimmt den Link ins alte Postfach und die alte Markerzeile aus der Beschreibung — '
        + 'aber nur dort, wo der Instagram-Link schon drinsteht. Der Instagram-Link rückt dabei '
        + 'nach oben. Am 25.11.2026 betraf das noch 34 Tasks.'),
      button('igfu-link', 'Kennungen richtigstellen',
        async () => { await kennungenReparieren(); standAnzeigen(); },
        'Markiert jede Unterhaltungs-Kennung, zu der ein Instagram-Link in '
        + 'der Beschreibung steht, auch als Instagram-Unterhaltung. Vorher wurde die Herkunft '
        + 'an der Länge der Kennung geraten, und das war falsch. '
        + 'Am 25.11.2026 betraf das noch 8 Tasks.'),
      button('igfu-link', 'Anschreib-Links nachtragen',
        async () => { await anschreibLinksNachtragen(); standAnzeigen(); },
        'Setzt bei jedem Task mit Handle einen Link, der den Instagram-Chat mit dieser Person '
        + 'öffnet. Unabhängig davon, ob die Unterhaltung zugeordnet werden konnte. Wo schon ein '
        + 'Link auf eine Unterhaltung steht, bleibt es dabei. '
        + 'Am 25.11.2026 war kein Task mehr offen.'),
    );

    f.append(hinweis, listenLabel, tokenLabel, upLabel, metaLabel,
      zugang.g, holen.g, pruefen.g, reparieren.g, sammler.g, einmalig.g);
    f.standAnzeigen = standAnzeigen;
    standAnzeigen();
    return f;
  }

  function formularUmschalten() {
    if (!formEl) return;
    formEl.hidden = !formEl.hidden;
    if (!formEl.hidden && formEl.standAnzeigen) formEl.standAnzeigen();
  }

  async function verbindungPruefen() {
    if (!cuEingerichtet()) { toast('Bitte erst Listen-ID und Token eintragen.'); return false; }
    try {
      await cuSpaceLaden();
      tagGeprueft.clear();
      await cuTagSichern(CU_TAG, YELLOW);
      await cuTasksLaden();
      zusammenfuehren();
      scanRows();
      if (panelOpen) renderPanel();
      updateLauncher();
      toast('Verbunden. Tag „' + CU_TAG + '" liegt bereit, '
        + Object.keys(cuTasks).length + ' Unterhaltungen sind in ClickUp bekannt.');
      return true;
    } catch (e) {
      toast('ClickUp: ' + e.message);
      return false;
    }
  }

  // Einmaliger Abgleich: alles, was lokal als Follow-up steht und in ClickUp fehlt,
  // wird dort angelegt. Bereits vorhandene Tasks bleiben unangetastet.
  async function uebernehmen() {
    if (!cuEingerichtet()) { toast('Bitte erst Listen-ID und Token eintragen.'); return; }
    if (cuLaeuft) { toast('Es läuft gerade eine Übertragung, bitte kurz warten.'); return; }
    cuLaeuft = true;
    let offen;
    try {
      // Immer erst den aktuellen Stand holen. Sonst legt ein zweiter Durchlauf
      // dieselben Unterhaltungen ein zweites Mal an.
      toast('Gleiche mit ClickUp ab …');
      await cuTagSichern(CU_TAG, YELLOW);
      await cuTasksLaden();
    } catch (e) {
      cuLaeuft = false;
      toast('ClickUp: ' + e.message);
      return;
    }
    offen = Object.entries(follow).filter(([tid]) => !cuTasks[tid] || !cuTasks[tid].follow);
    // cuLaeuft muss hier wieder fallen. Bis 8.9 blieb es auf diesem Weg stehen,
    // und zwar bis zum naechsten Neuladen der Seite: abarbeiten() und
    // cuAktualisieren() steigen beide gleich wieder aus, wenn es gesetzt ist.
    // Die Warteschlange lief danach nicht mehr, und — schlimmer — der Stand
    // wurde nie wieder aus ClickUp gelesen. Ein Klick auf die CRM-Pille legte
    // dann gegen einen Spiegel an, der nicht mehr aktuell werden konnte.
    if (!offen.length) { cuLaeuft = false; toast('In ClickUp fehlt nichts.'); return; }
    toast(offen.length + ' Follow-ups werden übertragen …');
    let fertig = 0;
    try {
      for (const [tid, eintrag] of offen) {
        const task = await cuTaskSichern(tid, eintrag.title);
        await cuFollowSetzen(task.taskId, true);
        task.follow = true;
        if (follow[tid]) { follow[tid].inCu = true; saveFollow(); }
        if (eintrag.due) {
          const ms = msVonIso(eintrag.due);
          if (ms) { await cuRequest('PUT', '/task/' + task.taskId, { due_date: ms, due_date_time: false }); task.due = eintrag.due; }
        }
        if (String(eintrag.note || '').trim()) {
          await cuRequest('POST', '/task/' + task.taskId + '/comment', { comment_text: eintrag.note, notify_all: false });
        }
        fertig++;
        cuSpeichern();
      }
      toast(fertig + ' von ' + offen.length + ' übertragen.');
    } catch (e) {
      toast('Nach ' + fertig + ' von ' + offen.length + ' abgebrochen. ' + e.message);
    } finally {
      cuLaeuft = false;
    }
    scanRows();
    if (panelOpen) renderPanel();
    updateLauncher();
  }

  function updateLauncher() {
    if (!launcher) return;

    const all = Object.values(follow);
    const due = all.filter((f) => f.due && f.due <= todayStr()).length;
    launcher.textContent = '';
    launcher.append(el('span', '', 'Follow-ups ' + all.length));
    if (due) launcher.append(el('span', 'igfu-due-badge', due + ' fällig'));
    const offen = cuEingerichtet() ? warteschlange().length : 0;
    if (offen) launcher.append(el('span', 'igfu-due-badge', offen + ' offen'));
    const fehlen = ohneHandle().length;
    if (fehlen) launcher.append(el('span', 'igfu-due-badge', fehlen + ' ohne Handle'));
    const ohneGespraech = ohneUnterhaltung().length;
    if (ohneGespraech) launcher.append(el('span', '', ohneGespraech + ' ohne Unterhaltung'));
    launcher.classList.toggle('has', all.length > 0);
    launcher.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    positionUI();
  }

  function openPanel() { panelOpen = true; panel.hidden = false; renderPanel(); updateLauncher(); }
  function closePanel() { panelOpen = false; panel.hidden = true; updateLauncher(); }

  // Tasks, bei denen der Handle fehlt und noch gebraucht wird. Endstatus
  // bleiben aussen vor, dort interessiert er nicht mehr.
  function ohneHandle() {
    if (!cuEingerichtet()) return [];
    return alleTasks()
      .filter((t) => !STATUS_ENDE.includes(String(t.status || '').toLowerCase()))
      .filter((t) => !t.leiche)
      .filter((t) => !handleVonTask(t))
      .sort((a, b) => String(a.titel || '').localeCompare(String(b.titel || '')));
  }

  // Tasks, zu denen es noch keine Unterhaltung gibt. Das ist der Normalfall bei
  // allem, was aus UpPromote kam: diese Affiliates wurden nie ueber Instagram
  // angeschrieben, und wo nie geschrieben wurde, gibt es nichts zu verbinden.
  //
  // Zu verbinden ist es trotzdem oft — naemlich sobald geschrieben wurde. Nur
  // findet das Skript die Zuordnung dann haeufig nicht von selbst: im normalen
  // Postfach nennt der Vorschautext nie den Handle, und der Anzeigename traegt
  // meist nur den Vornamen plus Beiwerk. „Bernhard | Laufen & Trailrunning"
  // gegen „lauf_kalti_lauf — Bernard Kaltrapp" ist nicht zu raten, zumal es
  // zwei Bernhards gibt. Deshalb hier die Liste und ein Knopf zum Verbinden
  // von Hand. Ein Klick, und ab dann laeuft alles Weitere automatisch — die
  // Bild-ID wird dabei gelernt und traegt kuenftige Zuordnungen.
  // Tasks, die nur noch am alten Postfach haengen: sie tragen ausschliesslich
  // 39-stellige Kennungen und keine von instagram.com. Ihre Links funktionieren
  // heute noch, haengen aber an einer Oberflaeche, die Meta gerade abraeumt.
  //
  // Sie verschwinden von selbst aus dieser Liste, sobald ihre Unterhaltung im
  // Durchlauf auftaucht und ueber Handle oder Namen zugeordnet wird.
  function nurAltlink() {
    if (!cuEingerichtet()) return [];
    return alleTasks()
      .filter((t) => !t.leiche)
      .filter((t) => !STATUS_ENDE.includes(String(t.status || '').toLowerCase().trim()))
      .filter((t) => (t.tidsBS || []).length && !(t.tidsIG || []).length)
      .sort((a, b) => String(a.titel || '').localeCompare(String(b.titel || '')));
  }

  function ohneUnterhaltung() {
    if (!cuEingerichtet()) return [];
    return cuOhneThread
      .filter((t) => !t.leiche)
      .filter((t) => !STATUS_ENDE.includes(String(t.status || '').toLowerCase().trim()))
      .sort((a, b) => (statusRang(b.status) - statusRang(a.status))
        || String(a.titel || '').localeCompare(String(b.titel || '')));
  }

  // Die gerade geoeffnete Unterhaltung, sofern sie noch keinen Task hat.
  function offeneOhneTask() {
    const tid = offenerThread();
    if (!tid || cuTasks[tid]) return null;
    const zeile = threadRows().find(([, t]) => t.threadID === tid);
    return { tid, titel: zeile ? zeile[1].title : '', bild: zeile ? bildIDVon(zeile[1]) : '' };
  }

  // Fuer Tasks ohne Unterhaltung: Name und Markerzeile direkt schreiben.
  async function handleDirektSetzen(task, h) {
    try {
      // Marker vor Name, aus demselben Grund wie im 'handle'-Auftrag oben:
      // „Name ohne Marker" ist der Halbzustand, der nicht mehr von allein
      // weggeht.
      await markerEintragen(task, 'igfu-handle', h);
      task.handle = h;
      const neuerName = taskName(h, rohTitel(task.titel));
      if (neuerName && neuerName !== task.titel) {
        await cuRequest('PUT', '/task/' + task.taskId, { name: neuerName });
        task.titel = neuerName;
      }
      cuSpeichern();
      if (panelOpen) renderPanel();
      updateLauncher();
    } catch (e) {
      toast('ClickUp: ' + e.message);
    }
  }

  // Was das Skript in diesem Augenblick vor sich hat. Ohne diese Zeile bleibt
  // „es passiert nichts" nicht von „es sieht nichts" zu unterscheiden — und der
  // haeufigste Fall ist das zweite: das Skript liest ausschliesslich die Zeilen,
  // die gerade auf dem Bildschirm stehen. Steht man in den Partner-Nachrichten,
  // sind die normalen DMs gar nicht in der Liste.
  function diagnoseZeile() {
    const zeilen = threadRows();
    const alleZeilen = document.querySelectorAll('div[role="presentation"]').length;
    const mitTask = zeilen.filter(([, t]) => cuTasks[t.threadID]).length;
    const mitHandle = zeilen.filter(([, t]) => (handleVon(t.threadID) || {}).handle).length;
    if (!zeilen.length) {
      return 'Version ' + VERSION + ' · ' + (alleZeilen > 5
        ? 'Keine Instagram-Unterhaltung in dieser Liste erkannt. Stehst du im richtigen Postfach?'
        : 'Die Liste ist noch nicht geladen.');
    }
    return 'Version ' + VERSION + ' · '
      + zeilen.length + ' Unterhaltung' + (zeilen.length === 1 ? '' : 'en') + ' gerade im Dokument, '
      + mitTask + ' mit Task, ' + mitHandle + ' mit bekanntem Handle.' + durchlaufZeile();
  }

  // Zeigt die Unterhaltungen, zu denen kein Task gefunden wurde — und zwar mit
  // dem Namen, wie das Skript ihn liest. Nur so laesst sich sehen, warum die
  // Namensbruecke nicht greift: ein Instagram-Anzeigename ist selten genau
  // „Vorname Nachname", und ein Vergleich, der nichts findet, sagt von sich aus
  // nicht, woran er gescheitert ist.
  function zeigeOhneTask() {
    const offen = threadRows().filter(([, t]) => !cuTasks[t.threadID]);
    if (!offen.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title', 'Unterhaltungen ohne Task'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'So liest das Skript den Namen. Steht rechts „kein Treffer", gibt es in '
      + 'ClickUp keinen passenden Task — oder es passen zwei, dann wird keiner genommen. '
      + 'Über die Auswahl darunter verbindest du von Hand.'));
    const waehlbar = ohneUnterhaltung();
    const ul = el('ol', 'igfu-list');
    for (const [, t] of offen.slice(0, 20)) {
      const tid = t.threadID;
      const treffer = nameTreffer(t.title, true);
      const vorschlag = treffer ? null : namensVorschlag(t.title);
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        button('igfu-name', t.title || 'Ohne Namen', () => reveal(tid), 'In der Liste anzeigen'),
        el('span', 'igfu-meta', treffer
          ? 'Treffer: ' + rohTitel(treffer.titel)
          : (vorschlag ? 'Vorschlag: ' + rohTitel(vorschlag.titel) : 'kein Treffer')),
      );
      if (vorschlag) {
        top.appendChild(button('igfu-link', 'Übernehmen', async () => {
          try {
            await threadAnhaengen(vorschlag, tid, bildIDVon(t));
            toast('Verbunden: ' + rohTitel(vorschlag.titel) + ' \u2194 ' + (t.title || 'Unterhaltung'));
            scanRows();
            renderPanel();
            updateLauncher();
          } catch (e) {
            toast('Verbinden: ' + e.message);
          }
        }, 'Der Name stimmt überein, ist aber zu kurz für eine automatische Zuordnung'));
      }
      li.appendChild(top);
      li.appendChild(el('div', 'igfu-meta', 'gelesen als „' + namensform(t.title) + '"'));

      // Von Hand zuordnen, direkt an der Unterhaltung. Bewusst nicht ueber „die
      // gerade geoeffnete Unterhaltung": deren Kennung steht nur dann in der
      // Adresse, wenn man ueber einen Deep-Link gekommen ist. Beim blossen
      // Anklicken einer Zeile schreibt Meta sie nicht hinein — dieselbe
      // Ursache, aus der auch das Auslesen der Kontaktkarte oft leer ausgeht.
      if (waehlbar.length) {
        const zeile = el('div', 'igfu-item-top');
        const auswahl = document.createElement('select');
        auswahl.className = 'igfu-auswahl';
        const leer = document.createElement('option');
        leer.value = '';
        leer.textContent = 'Mit Task verbinden \u2026';
        auswahl.appendChild(leer);
        for (const task of waehlbar) {
          const o = document.createElement('option');
          o.value = task.taskId;
          o.textContent = (task.titel || 'Ohne Namen') + (task.status ? ' \u00b7 ' + task.status : '');
          auswahl.appendChild(o);
        }
        auswahl.addEventListener('change', async () => {
          const ziel = waehlbar.find((x) => x.taskId === auswahl.value);
          if (!ziel) return;
          auswahl.disabled = true;
          try {
            await threadAnhaengen(ziel, tid, bildIDVon(t));
            toast('Verbunden: ' + rohTitel(ziel.titel) + ' \u2194 ' + (t.title || 'Unterhaltung'));
            scanRows();
            renderPanel();
            updateLauncher();
          } catch (e) {
            auswahl.disabled = false;
            toast('Verbinden: ' + e.message);
          }
        });
        zeile.appendChild(auswahl);
        li.appendChild(zeile);
      }
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  // Metas Liste haelt immer nur gut ein Dutzend Zeilen im Dokument. „Im Blick"
  // ist deshalb kein Mass fuer den Bestand — der steht hier.
  function durchlaufZeile() {
    const b = GM_getValue(LETZTER_DURCHLAUF, null);
    if (!b || !b.gesehen) return '';
    const tage = Math.floor((Date.now() - (b.stand || 0)) / 86400000);
    const wann = tage <= 0 ? 'heute' : (tage === 1 ? 'gestern' : 'vor ' + tage + ' Tagen');
    return ' — Letzter ' + (b.voll ? 'voller Durchlauf' : 'Durchlauf') + ' ' + wann + ': '
      + b.gesehen + ' Unterhaltungen gesehen, ' + b.mitTask + ' mit Task, '
      + b.mitHandle + ' mit bekanntem Handle.';
  }

  // Der Gegenstueck-Abschnitt zu „Unterhaltungen ohne Task": hier stehen die
  // Tasks, denen die Unterhaltung fehlt.
  // Zwei Datensaetze fuer eine Person. Hier wird nur gezeigt, nie
  // zusammengelegt und schon gar nicht geloescht: welcher der richtige ist und
  // was mit dem anderen geschieht, entscheidet Josia — und stillgelegt wird er
  // ueber den Leichen-Tag, sonst holt der naechste UpPromote-Import ihn zurueck.
  function zeigeDubletten() {
    if (!cuDubletten.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title',
      'Mögliche Dubletten (' + cuDubletten.length + ')'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Diese Tasks teilen sich eine Unterhaltung oder einen Handle. Prüf, welcher '
      + 'bleibt, und häng den anderen als Karteileiche ab — gelöscht kommt er beim '
      + 'nächsten Import zurück.'));
    const ul = el('ol', 'igfu-list');
    for (const d of cuDubletten.slice(0, 20)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.appendChild(el('span', 'igfu-meta',
        (d.grund === 'handle' ? '@' + d.wert : 'Unterhaltung ' + d.wert) + ':'));
      for (const t of d.tasks) {
        top.appendChild(button('igfu-name', t.titel || t.taskId,
          () => window.open(t.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'));
      }
      li.appendChild(top);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  function zeigeOhneUnterhaltung() {
    const offen = ohneUnterhaltung();
    if (!offen.length) return;
    const jetzt = offeneOhneTask();
    bodyEl.appendChild(el('h3', 'igfu-section-title',
      'Tasks ohne Unterhaltung (' + offen.length + ')'));
    bodyEl.appendChild(el('p', 'igfu-empty', jetzt
      ? 'Offen ist gerade „' + (jetzt.titel || 'eine Unterhaltung')
        + '". Ein Klick auf „Verbinden" hängt sie an den Task.'
      : 'Mit diesen Affiliates wurde nie über Instagram geschrieben — oder das Skript '
        + 'findet die Unterhaltung nicht, weil der Anzeigename ein anderer ist. Öffne die '
        + 'Unterhaltung im Postfach, dann erscheint hier ein Knopf zum Verbinden.'));
    const ul = el('ol', 'igfu-list');
    for (const t of offen.slice(0, 40)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        button('igfu-name', t.titel || 'Ohne Namen',
          () => window.open(t.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'),
        el('span', 'igfu-meta', t.status || ''),
      );
      if (jetzt) {
        top.appendChild(button('igfu-link', 'Verbinden', async () => {
          try {
            await threadAnhaengen(t, jetzt.tid, jetzt.bild);
            toast('Verbunden: ' + (t.titel || 'Task') + ' ↔ ' + (jetzt.titel || 'Unterhaltung'));
            scanRows();
            renderPanel();
            updateLauncher();
          } catch (e) {
            toast('Verbinden: ' + e.message);
          }
        }, 'Hängt die gerade geöffnete Unterhaltung an diesen Task'));
      }
      li.appendChild(top);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  // Abweichungen aus der Gegenprobe gegen UpPromote.
  function zeigeHandleZweifel() {
    const d = GM_getValue(HANDLE_ZWEIFEL, null);
    if (!d || !d.liste || !d.liste.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title',
      'Handle weicht von UpPromote ab (' + d.liste.length + ')'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Links steht, was im Task steht, rechts was UpPromote kennt. Beides kann richtig sein: '
      + 'hast du einen Handle von Hand korrigiert, ist UpPromote veraltet. Das Skript ändert '
      + 'hier nichts von selbst.'));
    const ul = el('ol', 'igfu-list');
    for (const z of d.liste.slice(0, 30)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        button('igfu-name', rohTitel(z.titel || 'Ohne Namen'),
          () => window.open(z.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'),
        el('span', 'igfu-meta', '@' + z.hier + '  →  UpPromote: @' + z.beiUp),
      );
      li.appendChild(top);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  // Befunde des Prueflaufs „Falsch verbundene Unterhaltungen finden".
  //
  // Hier steht ausdruecklich kein Knopf, der etwas richtet. Zum Loesen gehoert
  // bei jedem Fall eine Entscheidung, die das Skript nicht treffen kann: bei
  // Doretta musste die Unterhaltung weg vom Task und an einen neuen, bei
  // branded_content_ad musste sie nur weg. Ein „Reparieren" haette am
  // 13.11.2026 in beiden Faellen das Falsche getan.
  function zeigeWidersprueche() {
    const d = GM_getValue(CU_WIDERSPRUECHE, null);
    if (!d || !d.liste || !d.liste.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title',
      'Unterhaltung passt nicht zum Task (' + d.liste.length + ')'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Diese Unterhaltungen hängen vermutlich am falschen Task. Öffne beides und '
      + 'entscheide, welche Seite stimmt: war der Task von Anfang an eine andere Person, '
      + 'gehört die Unterhaltung abgehängt und an den richtigen Task — hast du den Handle '
      + 'von Hand richtiggestellt, stimmt der Task und der Seitenspeicher ist veraltet. '
      + 'Das Skript ändert hier nichts, auch nicht auf Klick.'));
    const ul = el('ol', 'igfu-list');
    for (const f of d.liste.slice(0, 30)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.appendChild(button('igfu-name', rohTitel(f.titel || 'Ohne Namen'),
        () => window.open(f.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'));
      if (f.grund === 'doppelt') {
        top.append(
          el('span', 'igfu-meta', 'teilt Benutzer-ID ' + f.imPostfach + ' mit'),
          button('igfu-name', rohTitel((f.andere && f.andere.titel) || 'Ohne Namen'),
            () => window.open(f.andere && f.andere.url, '_blank', 'noopener'),
            'Den anderen Task in ClickUp öffnen'),
        );
      } else {
        top.append(
          el('span', 'igfu-meta', f.grund === 'nutzer'
            ? 'Unterhaltung: Benutzer-ID ' + f.imPostfach + '  →  im Task steht ' + f.imTask
            : 'Unterhaltung: @' + f.imPostfach + '  →  im Task steht @' + f.imTask),
          button('igfu-link', 'Unterhaltung öffnen',
            () => window.open(f.link, '_blank', 'noopener'),
            'Öffnet die Unterhaltung, die an diesem Task hängt'),
        );
      }
      li.appendChild(top);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  // Der Stand des Umzugs von der Business Suite auf instagram.com.
  function zeigeUmzug() {
    const offen = nurAltlink();
    if (!offen.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title', 'Noch am alten Postfach (' + offen.length + ')'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Diese Tasks verlinken noch in die Meta Business Suite. Sobald ihre Unterhaltung '
      + 'bei einem Durchlauf auf instagram.com auftaucht und sich zuordnen lässt, kommt '
      + 'der Instagram-Link von selbst dazu. Was übrig bleibt, verbindest du unten von Hand.'));
    const ul = el('ol', 'igfu-list');
    for (const t of offen.slice(0, 30)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        button('igfu-name', t.titel || 'Ohne Namen',
          () => window.open(t.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'),
        el('span', 'igfu-meta', t.status || ''),
      );
      li.appendChild(top);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }

  // Steht im Panel ganz oben, direkt unter der Diagnosezeile.
  //
  // Der Grund ist die Bedienung: Nach jedem „Übernehmen" wird das Panel neu
  // aufgebaut und springt an den Anfang. Stand der Abschnitt unten, musste
  // man sich nach jedem einzelnen Handle wieder hinunterscrollen — bei
  // mehreren Dutzend Lücken ist das die eigentliche Arbeit.
  function zeigeHandleLuecken() {
  const luecken = ohneHandle();
  if (luecken.length) {
    bodyEl.appendChild(el('h3', 'igfu-section-title', 'Handles nachtragen'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Ohne Handle greift bei diesen Tasks keine Automatik — weder UpPromote '
      + 'noch Content noch die Warensendung.'));
    const ul = el('ol', 'igfu-list');
    for (const t of luecken) {
      const tid = t.tid;
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        tid
          ? button('igfu-name', rohTitel(t.titel), () => reveal(tid), 'In der Liste anzeigen')
          : el('span', 'igfu-name', rohTitel(t.titel)),
        // Ohne Unterhaltung gibt es nichts zu zeigen, dafuer den Task selbst
        tid
          ? button('igfu-link', 'Unterhaltung öffnen', () => reveal(tid))
          : button('igfu-link', 'Task öffnen', () => window.open(t.url, '_blank', 'noopener')),
        button('igfu-link', 'Instagram', () => window.open('https://www.instagram.com/', '_blank', 'noopener'),
          'Öffnet Instagram in einem neuen Tab. Das Suchen bleibt Handarbeit.'),
      );
      const feld = el('input');
      feld.type = 'text';
      feld.placeholder = 'Handle';
      feld.autocomplete = 'off';
      const uebernehmen = () => {
        const h = String(feld.value || '').trim().replace(/^@/, '').toLowerCase();
        if (!h) return;
        if (!HANDLE_MUSTER.test(h)) { toast('Das sieht nicht nach einem Instagram-Handle aus.'); return; }
        if (tid) {
          handleMerken(tid, h, 'hand');
          vormerken({ art: 'handle', tid, titel: t.titel, wert: h });
        } else {
          // Ohne Unterhaltung geht es nicht ueber die Warteschlange, die ist
          // nach Thread-ID gefuehrt.
          handleDirektSetzen(t, h);
        }
        toast('Handle übernommen: ' + h);
        renderPanel();
      };
      feld.addEventListener('keydown', (e) => { if (e.key === 'Enter') uebernehmen(); });
      const unten = el('div', 'igfu-item-top');
      unten.append(feld, button('igfu-done', 'Übernehmen', uebernehmen));
      li.append(top, unten);
      ul.appendChild(li);
    }
    bodyEl.appendChild(ul);
  }
  }

  // Direkt darunter: die Tasks, die beim Zuordnen unsichtbar sind und in
  // keiner anderen Liste stehen. „Handles nachtragen" laesst Endstatus und
  // Karteileichen bewusst aus — dort interessiert der Handle fuer die Arbeit
  // nicht mehr. Fuer den Import interessiert er sehr wohl: ohne Handle und
  // ohne Mail haelt auch ein Task auf „ignore" den Affiliate nicht zurueck,
  // und der naechste Import legt ihn ein zweites Mal an.
  //
  // Bewusst nur eine Liste, kein Eingabefeld: diese Tasks sind abgeschlossen,
  // und was dort nachgetragen wird, entscheidet Josia im Task selbst.
  function zeigeOhneSchluessel() {
    const still = ohneSchluesselStill();
    if (!still.length) return;
    bodyEl.appendChild(el('h3', 'igfu-section-title', 'Weder Handle noch Mail'));
    bodyEl.appendChild(el('p', 'igfu-empty',
      'Diese Tasks findet der Import weder über den Handle noch über die '
      + 'Mailadresse. Taucht die Person in UpPromote auf, legt er sie ein zweites '
      + 'Mal an. Handle oder Mail im Task nachtragen — ein karteileiche-Tag '
      + 'allein genügt nicht.'));
    const ul = el('ol', 'igfu-list');
    for (const t of still.slice(0, 20)) {
      const li = el('li', 'igfu-item');
      const top = el('div', 'igfu-item-top');
      top.append(
        button('igfu-name', rohTitel(t.titel) || 'Ohne Namen',
          () => window.open(t.url, '_blank', 'noopener'), 'Task in ClickUp öffnen'),
        el('span', 'igfu-meta', t.leiche ? 'karteileiche' : (t.status || '')),
      );
      li.appendChild(top);
      ul.appendChild(li);
    }
    if (still.length > 20) {
      ul.appendChild(el('li', 'igfu-empty', 'und ' + (still.length - 20) + ' weitere.'));
    }
    bodyEl.appendChild(ul);
  }

  function renderPanel() {
    bodyEl.textContent = '';
    const fEntries = sortedFollow();

    if (isInbox()) {
      const d = el('p', 'igfu-empty', diagnoseZeile());
      d.id = 'igfu-diagnose';
      bodyEl.appendChild(d);
    }

    // Vor allem anderen — ausser der Diagnosezeile. Und ausserhalb der
    // isInbox-Schranke, weil dieser Abschnitt auch im Marketplace gebraucht
    // wird; dort war er vorher sichtbar und soll es bleiben.
    zeigeHandleLuecken();
    zeigeOhneSchluessel();

    if (isInbox()) {
      zeigeHandleZweifel();
      zeigeWidersprueche();
      zeigeDubletten();
      zeigeUmzug();
      zeigeOhneTask();
      zeigeOhneUnterhaltung();
    }

    if (!fEntries.length && !ohneHandle().length && !ohneSchluesselStill().length) {
      bodyEl.appendChild(el('p', 'igfu-empty', 'Noch nichts markiert. Fahr mit der Maus über eine Unterhaltung und klick auf „Follow-up".'));
      return;
    }

    if (fEntries.length) {
      bodyEl.appendChild(el('h3', 'igfu-section-title', 'Follow-ups'));
      const ul = el('ol', 'igfu-list');
      for (const [tid, f] of fEntries) {
        const li = el('li', 'igfu-item');

        const top = el('div', 'igfu-item-top');
        top.appendChild(button('igfu-name', f.title, () => reveal(tid), 'In der Liste anzeigen'));
        const info = dueInfo(f.due);
        top.appendChild(el('span', 'igfu-due ' + info.cls, info.text));
        li.appendChild(top);

        const row = el('div', 'igfu-item-row');
        const dateLabel = el('label', 'igfu-date');
        dateLabel.appendChild(el('span', '', 'Wiedervorlage'));
        const date = el('input');
        date.type = 'date';
        date.value = f.due || '';
        date.addEventListener('change', () => {
          if (!follow[tid]) return;
          follow[tid].due = date.value;
          saveFollow();
          vormerken({ art: 'due', tid, titel: follow[tid].title, wert: date.value });
          renderPanel(); updateLauncher();
        });
        dateLabel.appendChild(date);
        row.append(
          dateLabel,
          button('igfu-link', 'Anzeigen', () => reveal(tid)),
          button('igfu-done', 'Erledigt', () => toggle('followup', tid)),
        );
        li.appendChild(row);

        const note = el('textarea', 'igfu-note');
        note.rows = 2;
        note.placeholder = 'Notiz, z. B. Rate, Absprachen, nächster Schritt';
        note.value = f.note || '';
        let t;
        note.addEventListener('input', () => {
          clearTimeout(t);
          t = setTimeout(() => { if (follow[tid]) { follow[tid].note = note.value; saveFollow(); } }, 300);
        });
        // Erst beim Verlassen des Feldes als Kommentar nach ClickUp, nicht bei jedem Tastendruck
        note.addEventListener('blur', () => {
          const text = note.value.trim();
          if (text && text !== (note.dataset.gesendet || '')) {
            note.dataset.gesendet = text;
            vormerken({ art: 'notiz', tid, titel: follow[tid] && follow[tid].title, wert: text });
          }
        });
        li.appendChild(note);

        li.appendChild(el('div', 'igfu-meta', 'Markiert am ' + new Date(f.flaggedAt).toLocaleDateString('de-DE')));
        ul.appendChild(li);
      }
      bodyEl.appendChild(ul);
    }
  }

  function toast(msg) {
    if (!toastEl) { console.warn('[Markierungen]', msg); return; }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('show'), 4000);
  }

  // ---------- Unterhaltung in der Liste finden ----------
  // Metas Liste ist virtualisiert: Nur die sichtbaren Zeilen existieren im
  // Seitencode. Gesucht wird deshalb von oben nach unten in Schritten.

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function findRow(tid) {
    for (const [row, t] of threadRows()) if (t.threadID === tid) return row;
    return null;
  }

  function listScroller() {
    const first = threadRows()[0];
    let e = first && first[0];
    let ersatz = null;
    while (e && e !== document.body) {
      const oy = getComputedStyle(e).overflowY;
      if (oy === 'auto' || oy === 'scroll') {
        // Bevorzugt der Bereich, der tatsaechlich scrollt. Sonst liefert die
        // Suche einen Container, in dem sich nichts bewegt.
        if (e.scrollHeight > e.clientHeight + 40) return e;
        if (!ersatz) ersatz = e;
      }
      e = e.parentElement;
    }
    return ersatz;
  }

  // Scrollen per Code + Scroll-Ereignis, damit Metas Liste sicher nachrendert
  function setScrollTop(sc, v) {
    sc.scrollTop = v;
    sc.dispatchEvent(new Event('scroll'));
  }

  function highlight(row) {
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.removeAttribute('data-igfu-flash');
    void row.offsetWidth;
    row.setAttribute('data-igfu-flash', '');
    setTimeout(() => row.removeAttribute('data-igfu-flash'), 2000);
  }

  // Klickt die Zeile so an, dass Meta die Unterhaltung oeffnet. Der eigene
  // Klickabfang greift nicht, weil die Zeile selbst kein Knopf ist.
  function zeileOeffnen(row) {
    highlight(row);
    const ziel = row.querySelector('[role="button"], a') || row;
    for (const art of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      ziel.dispatchEvent(new MouseEvent(art, { bubbles: true, cancelable: true, view: window }));
    }
  }

  let revealing = false;
  async function reveal(tid, oeffnen) {
    if (revealing) return;
    revealing = true;
    const fertig = (row) => (oeffnen ? zeileOeffnen(row) : highlight(row));
    try {
      let row = findRow(tid);
      if (row) return fertig(row);
      const sc = listScroller();
      if (!sc) return toast('Die Unterhaltungsliste wurde nicht gefunden.');
      toast('Suche in der Liste …');
      setScrollTop(sc, 0);
      await sleep(450);
      let stuck = 0;
      for (let i = 0; i < 200; i++) {
        row = findRow(tid);
        if (row) { toastEl.classList.remove('show'); return fertig(row); }
        const atBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4;
        if (atBottom) {
          // Am Ende warten, ob Meta ältere Unterhaltungen nachlädt
          const before = sc.scrollHeight;
          await sleep(1000);
          if (sc.scrollHeight === before && ++stuck >= 2) break;
          if (sc.scrollHeight !== before) stuck = 0;
        }
        setScrollTop(sc, sc.scrollTop + Math.max(200, sc.clientHeight * 0.7));
        await sleep(350);
      }
      toast('Nicht in dieser Liste gefunden. Öffne den Ordner, in dem die Unterhaltung liegt, und versuch es erneut.');
    } finally {
      revealing = false;
    }
  }

  // ---------- Rücksprung aus ClickUp ----------
  // Die Tasks tragen eine Adresse mit #igfu=<threadID>. Ohne Auswertung landet
  // man nur im Postfach, ohne dass sich etwas oeffnet. Genau das war bisher so.

  const hashThread = () => (String(location.hash || '').match(HASH_MUSTER) || [])[1] || '';

  // Solange die Seite hochfaehrt, weiter nach dem Fragment schauen, falls es
  // beim Start noch nicht da war.
  const hashWaechter = setInterval(() => {
    const t = hashThread();
    if (t) gemerkterThread = t;
  }, 100);
  setTimeout(() => clearInterval(hashWaechter), 15000);

  // Die Liste steht erst nach einigen Sekunden. Vorher zu suchen bringt nur die
  // Meldung, dass sie nicht gefunden wurde.
  async function warteAufListe(maxMs) {
    const bis = Date.now() + maxMs;
    while (Date.now() < bis) {
      // Auf die Zeilen warten reicht. Ein Scrollbereich wird nur gebraucht,
      // wenn die gesuchte Zeile nicht ohnehin schon dasteht.
      if (threadRows().length) return true;
      await sleep(300);
    }
    return false;
  }

  let hashErledigt = '';
  async function hashOeffnen() {
    if (!isInbox()) return;
    const tid = hashThread() || gemerkterThread;
    if (!tid || tid === hashErledigt) return;
    hashErledigt = tid;
    gemerkterThread = '';
    toast('Öffne die Unterhaltung aus ClickUp …');
    if (!(await warteAufListe(25000))) {
      toast('Die Unterhaltungsliste lädt ungewöhnlich lange. Bitte nochmal auf den Link klicken.');
      return;
    }
    await reveal(tid, true);
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* egal */ }
  }

  window.addEventListener('hashchange', () => { hashErledigt = ''; gemerkterThread = hashThread(); hashOeffnen(); });

  // Geht die ganze Liste von oben nach unten durch, damit jede Zeile einmal
  // gesehen wird. Nur dabei erfaehrt das Skript neue Zeitstempel, Handles und
  // Unterhaltungen, denn Meta haelt immer nur die sichtbaren Zeilen im Seitencode.
  // Der normale Lauf holt nur nach, was seit dem letzten Mal passiert ist.
  // Er filtert bewusst NICHT nach ungelesen: was Josia selbst geschrieben hat,
  // ist gelesen und wuerde sonst durchrutschen. Stattdessen zaehlt die
  // Aktualitaet. Metas Liste ist streng nach Zeitstempel absteigend sortiert
  // (am 30.09.2026 in der Seite nachgemessen), und jede Aktivitaet schiebt eine
  // Unterhaltung nach oben, egal in welche Richtung. Auch eine Antwort vom
  // Handy taucht also oben wieder auf.
  //
  // vollstaendig = true geht die komplette Liste durch. Das braucht es beim
  // ersten Mal, nach laengerer Abwesenheit und zum Reparieren.
  let laeuftDurchlauf = false;
  let abbruchGewuenscht = false;
  // Der volle Durchlauf hatte kein Ende: auf instagram.com liegen tausende
  // private Unterhaltungen, die mit dem CRM nichts zu tun haben, und er ging
  // sie alle durch. Zwei Schranken beenden ihn jetzt.
  //
  // Die wichtigere ist der Leerlauf: Kommen am Stueck so viele Unterhaltungen,
  // die zu keinem Task gehoeren, ist die Liste erschoepft — alles Weitere ist
  // Privates. Die Zahl ist bewusst grosszuegig, damit eine laengere Strecke
  // Fremder zwischen zwei Affiliates den Lauf nicht abwuergt.
  const DURCHLAUF_LEERLAUF = 150;
  const DURCHLAUF_MAX = 2000;

  async function allesAktualisieren(vollstaendig) {
    // Ein zweiter Klick waehrend des Laufs bricht ab, statt nichts zu tun.
    // Bei tausenden Unterhaltungen ist das der Unterschied zwischen „warten"
    // und „ausgeliefert sein".
    if (laeuftDurchlauf) { abbruchGewuenscht = true; toast('Durchlauf wird abgebrochen …'); return; }
    abbruchGewuenscht = false;
    // Fehlt die Liste, wird nur das Durchgehen uebersprungen. Die Uebertragung
    // nach ClickUp, UpPromote und die Inhalte haengen nicht daran und liefen
    // sonst bei jedem Umbau durch Meta stillschweigend gar nicht mehr.
    const sc = listScroller();

    const letzterLauf = Number(GM_getValue(LETZTER_LAUF, 0)) || 0;
    // Ohne vorherigen Lauf fehlt die Grenze, dann bleibt nur der volle Weg.
    const voll = !!vollstaendig || !letzterLauf;
    // Ein Tag Puffer, falls zwischen zwei Laeufen etwas knapp hineinrutscht
    // oder die Uhren auseinanderlaufen.
    const grenze = voll ? 0 : letzterLauf - 86400000;

    laeuftDurchlauf = true;
    const merke = refreshBtn ? refreshBtn.textContent : '';
    // Nicht sperren: der Knopf ist waehrend des Laufs der Abbrechen-Knopf.
    const zeigen = (text) => { if (refreshBtn) refreshBtn.textContent = text + ' — abbrechen'; };
    const gesehen = new Set();
    // Erst nach drei Runden in Folge, die ausschliesslich Aelteres gebracht
    // haben, ist Schluss. Eine einzelne Zeile, die beim Nachrendern aus der
    // Reihe taenzelt, beendet den Lauf damit nicht. Gezaehlt werden nur Runden
    // mit neuen Funden, sonst wuerde blosses Warten den Lauf abwuergen.
    let hinterGrenze = 0;
    let leerlauf = 0;
    let grund = '';
    const erfassen = () => {
      let neu = 0, aktuelle = 0;
      for (const [, t] of threadRows()) {
        if (gesehen.has(t.threadID)) continue;
        gesehen.add(t.threadID);
        neu++;
        if (!t.timestamp || t.timestamp >= grenze) aktuelle++;
        // Gehoert die Unterhaltung zu einem Task, faengt der Leerlauf von vorn
        // an. Sonst zaehlt er hoch.
        if (cuTasks[t.threadID]) leerlauf = 0; else leerlauf += 1;
      }
      if (abbruchGewuenscht) { grund = 'abgebrochen'; return true; }
      if (voll && gesehen.size >= DURCHLAUF_MAX) { grund = 'Obergrenze erreicht'; return true; }
      if (voll && leerlauf >= DURCHLAUF_LEERLAUF) {
        grund = leerlauf + ' Unterhaltungen am Stück ohne Task';
        return true;
      }
      if (voll || !neu) return false;
      if (aktuelle) { hinterGrenze = 0; return false; }
      return ++hinterGrenze >= 3;
    };

    try {
      if (!sc) {
        toast('Die Unterhaltungsliste wurde nicht gefunden, ich übertrage nur den Rest.');
      } else {
        setScrollTop(sc, 0);
        await sleep(700);
        let ohneZuwachs = 0;
        for (let i = 0; i < 400; i++) {
          scanRows();
          if (erfassen()) break;
          zeigen(gesehen.size + ' geprüft');
          const vorher = gesehen.size;
          const obenVorher = sc.scrollTop;
          setScrollTop(sc, sc.scrollTop + Math.max(200, Math.round(sc.clientHeight * 0.6)));
          // Metas Liste laedt teilweise erst auf ein echtes Rad-Ereignis nach
          sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true }));
          await sleep(500);
          const amEnde = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 6;
          if (amEnde || sc.scrollTop === obenVorher) {
            await sleep(1600);
            scanRows();
            if (erfassen()) break;
          }
          if (gesehen.size === vorher) { if (++ohneZuwachs >= 10) break; } else ohneZuwachs = 0;
        }
        setScrollTop(sc, 0);
        await sleep(400);
        scanRows();
      }

      zeigen('überträgt …');
      await abarbeiten();
      const offen = warteschlange().length;
      if (sc) {
        // Festhalten, was der Lauf gesehen hat. Erst diese Zahlen sagen, ob die
        // Liste durchgescrollt wurde und wie viele Unterhaltungen einen Task
        // haben — die Zeilen im Dokument sagen das nicht.
        const ids = [...gesehen];
        const bilanz = {
          stand: Date.now(),
          voll: !!voll,
          gesehen: ids.length,
          mitTask: ids.filter((id) => cuTasks[id]).length,
          mitHandle: ids.filter((id) => (handleVon(id) || {}).handle).length,
        };
        GM_setValue(LETZTER_DURCHLAUF, bilanz);
        toast(gesehen.size + (voll ? ' Unterhaltungen durchgesehen' : ' Unterhaltungen seit dem letzten Lauf')
          + ', davon ' + bilanz.mitTask + ' mit Task und ' + bilanz.mitHandle + ' mit bekanntem Handle'
          + (grund ? ' (Schluss: ' + grund + ')' : '')
          + (offen ? '. ' + offen + ' Änderung(en) gehen noch raus.' : '. Alles auf Stand.'));
        // Der Stand gilt erst als aktuell, wenn die Liste auch wirklich
        // durchgegangen wurde. Sonst ueberspringt der naechste Lauf alles,
        // was in der Zwischenzeit passiert ist.
        GM_setValue(LETZTER_LAUF, Date.now());
      }

      // UpPromote haengt mit dran, damit bestaetigte Affiliates ohne zweiten
      // Knopfdruck auf „ongeboardet" kommen. Ohne Schluessel still uebergehen.
      if (upToken() && cuEingerichtet()) {
        zeigen('UpPromote …');
        await upAbgleichen();
      }
      zeigen('Inhalte …');
      const mitContent = await inhalteAnwenden();
      if (mitContent) toast(mitContent + ' auf „' + CU_STATUS_CONTENT + '" gesetzt.');

      zeigen('Handles …');
      const luecken = await handleLuecken();
      if (luecken.fehlt) {
        toast(luecken.fehlt + ' Task(s) ohne Handle — in ClickUp mit „'
          + CU_TAG_OHNE_HANDLE + '" markiert. Ohne Handle greift keine Automatik.');
      }
    } finally {
      laeuftDurchlauf = false;
      if (refreshBtn) { refreshBtn.disabled = false; refreshBtn.textContent = merke || 'Aktualisieren'; }
      updateLauncher();
    }
  }

  // Zähler rechtsbündig unter die Unterhaltungsliste setzen, Übersicht darüber
  function positionUI() {
    if (!launcher || launcher.hidden) return;
    const sc = listScroller();
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    if (!r.width) return;
    const bottom = Math.max(8, window.innerHeight - r.bottom + 12);
    launcher.style.left = Math.round(Math.max(r.left + 8, r.right - launcher.offsetWidth - 20)) + 'px';
    launcher.style.bottom = bottom + 'px';
    if (refreshBtn) {
      refreshBtn.style.left = Math.round(r.left + 8) + 'px';
      refreshBtn.style.bottom = bottom + 'px';
    }
    // Der Filter sitzt ueber dem Aktualisieren-Knopf, damit er die Liste nicht
    // weiter verdeckt als noetig.
    if (filterBtn) {
      filterStand();
      filterBtn.style.left = Math.round(r.left + 8) + 'px';
      filterBtn.style.bottom = (bottom + 40) + 'px';
    }
    panel.style.left = Math.round(r.left + 8) + 'px';
    panel.style.width = Math.round(Math.min(360, r.width - 16)) + 'px';
    panel.style.bottom = (bottom + 42) + 'px';
    toastEl.style.left = Math.round(r.left + 8) + 'px';
    toastEl.style.bottom = (bottom + 42) + 'px';
  }
  window.addEventListener('resize', () => positionUI());

  // ---------- Sichern und Laden ----------

  function exportData() {
    // Version 3 kennt nur noch Follow-ups. Aeltere Dateien tragen zusaetzlich
    // „unread"; das Feld wird beim Laden stillschweigend uebergangen.
    const data = { version: 3, followups: follow };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'postfach-markierungen-' + todayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function importData(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Format');
        // Version 2 und 3 tragen die Follow-ups unter „followups", ganz alte
        // Dateien sind selbst die Liste. „unread" aus Version 2 wird
        // uebergangen — die Markierung gibt es seit 6.1 nicht mehr.
        const f = data.version >= 2 ? (data.followups || {}) : data;
        let n = 0;
        for (const [tid, v] of Object.entries(f)) {
          if (!v || typeof v !== 'object') continue;
          follow[tid] = {
            title: String(v.title || 'Unbekannt'),
            flaggedAt: Number(v.flaggedAt) || Date.now(),
            due: /^\d{4}-\d{2}-\d{2}$/.test(v.due || '') ? v.due : '',
            note: String(v.note || ''),
            inCu: v.inCu === true,
          };
          n++;
        }
        saveFollow(); scanRows(); renderPanel(); updateLauncher();
        toast(n + ' Markierungen geladen.');
      } catch (e) {
        toast('Die Datei konnte nicht gelesen werden. Wähle eine mit „Sichern" erstellte Datei.');
      }
      input.value = '';
    };
    reader.readAsText(file);
  }

  // ---------- Aktiv nur im Postfach ----------

  let wasInbox = null;
  function syncActive() {
    const now = isInbox();
    if (now === wasInbox) { if (isMarkt()) { stilEinspielen(); scanMarkt(); scanInhalte(); } return; }
    wasInbox = now;
    if (now) {
      buildUI(); launcher.hidden = false; refreshBtn.hidden = false; updateLauncher(); scanRows();
      cuAktualisieren(true);
      abarbeiten();
      hashOeffnen();
      setTimeout(() => {
        // Läuft noch eine zweite Version dieses Skripts (z. B. die alte 1.0)?
        if (document.querySelectorAll('#igfu-launch').length > 1) {
          console.warn('[Markierungen] Mehrere Versionen des Skripts aktiv.');
          toast('Es laufen zwei Versionen dieses Skripts. Lösche in Tampermonkey die ältere, sonst überlagern sich die Knöpfe.');
        }
        if (isInbox() && !threadRows().length && document.querySelectorAll('div[role="presentation"]').length > 5) {
          console.warn('[Markierungen] Die Unterhaltungsliste konnte nicht gelesen werden.');
          toast('Markierungen: Die Unterhaltungsliste lässt sich nicht lesen. Vermutlich hat Meta die Seite umgebaut, dann muss das Skript angepasst werden.');
        }
      }, 8000);
    } else if (launcher) {
      launcher.hidden = true;
      if (refreshBtn) refreshBtn.hidden = true;
      if (tippEl) tippEl.classList.remove('show');
      closePanel();
    }
    if (isMarkt()) { stilEinspielen(); cuAktualisieren(false); scanMarkt(); scanInhalte(); }
  }


  // ======================= Standardnachrichten =========================
  //
  // Gespeicherte Antworten, abgelegt in einer eigenen ClickUp-Liste — ein
  // Task je Vorlage, Name = Titel, Beschreibung = Text.
  //
  // Warum ClickUp und nicht der lokale Speicher: Josia arbeitet an zwei
  // Rechnern, Clea an einem dritten, und alle brauchen dieselben Texte. Der
  // GM-Speicher liegt pro Browser *und* pro Skript. ClickUp haben ohnehin
  // alle, die Berechtigungen stimmen damit von allein, und Vorlagen lassen
  // sich dort auch ohne das Skript bearbeiten.
  //
  // Die Liste wird am Namen gefunden, nicht ueber eine eingetragene Kennung.
  // Sonst muesste sie jeder auf jedem Rechner nachtragen, und genau solche
  // Einrichtungsschritte gehen schief — siehe der Tag „undefined", ueber den
  // der zweite Arbeitsplatz gestolpert ist.

  const VORLAGEN_LISTE = 'Standardnachrichten';
  const VL_LISTE_ID = 'clickup:vorlagen-liste:v1';
  const VL_CACHE = 'clickup:vorlagen:v1';
  const CU_TEAM = 'clickup:team:v1';

  // Die Adresse einer Liste in ClickUp braucht die Workspace-Kennung:
  //   https://app.clickup.com/<workspace>/v/l/li/<liste>
  // Ohne sie antwortet ClickUp mit 404. Die Kennung wird hier zur Laufzeit
  // geholt und gemerkt — fest eingebaut hat sie im oeffentlichen Repo nichts
  // zu suchen.
  async function cuWorkspace() {
    const gemerkt = String(GM_getValue(CU_TEAM, '') || '');
    if (gemerkt) return gemerkt;
    const daten = await cuRequest('GET', '/team');
    const id = ((daten.teams || [])[0] || {}).id;
    if (!id) throw new Error('Zu diesem Token liess sich kein Workspace ermitteln.');
    GM_setValue(CU_TEAM, String(id));
    return String(id);
  }

  // Kuerzel aus dem ClickUp-Namen: „Josia Loos" wird zu „JL". Bei einem
  // einzelnen Wort die ersten zwei Zeichen. Steht statt eines Namens eine
  // Mailadresse da, zaehlt nur der Teil davor — aus „josia@…" wird sonst „JP".
  function initialen(name) {
    const roh = String(name || '').trim();
    if (!roh) return '';
    const basis = roh.includes('@') ? roh.split('@')[0] : roh;
    const teile = basis.split(/[\s._-]+/).filter(Boolean);
    if (!teile.length) return '';
    if (teile.length === 1) return teile[0].slice(0, 2).toUpperCase();
    return (teile[0][0] + teile[1][0]).toUpperCase();
  }

  const vorlagenAusCache = () => {
    const roh = GM_getValue(VL_CACHE, []);
    return Array.isArray(roh) ? roh : [];
  };

  // Wer hat Vorlagen angelegt? Einmal je Person, mit Anzahl fuer den Hinweis
  // am Knopf. Vorlagen ohne Urheber — ClickUp liefert ihn nicht immer —
  // tauchen hier nicht auf und bleiben darum nur unter „Alle" sichtbar.
  function vlUrheber(liste) {
    const nach = new Map();
    for (const v of liste) {
      if (!v.wer) continue;
      if (!nach.has(v.wer)) {
        nach.set(v.wer, { wer: v.wer, kuerzel: v.kuerzel || initialen(v.wer), anzahl: 0 });
      }
      nach.get(v.wer).anzahl += 1;
    }
    return [...nach.values()].sort((a, b) => a.wer.localeCompare(b.wer, 'de'));
  }

  // Die Vorschauzeile ist einzeilig. Steht in der Vorlage eine Anrede auf
  // eigener Zeile — bei uns fast immer „Hi," —, zeigte die erste Zeile allein
  // genau das und sonst nichts. Darum alle Umbrueche zu Leerzeichen.
  const vlVorschau = (text) => String(text || '').replace(/\s+/g, ' ').trim();

  async function vorlagenListeFinden() {
    const gemerkt = String(GM_getValue(VL_LISTE_ID, '') || '');
    if (gemerkt) return gemerkt;
    const space = cuSpace() || (await cuSpaceLaden());
    const daten = await cuRequest('GET', '/space/' + space + '/list?archived=false');
    const treffer = (daten.lists || []).find(
      (l) => String(l.name || '').trim().toLowerCase() === VORLAGEN_LISTE.toLowerCase(),
    );
    if (!treffer) {
      throw new Error('Im Space gibt es keine Liste „' + VORLAGEN_LISTE + '". '
        + 'Bitte einmal anlegen — ein Task je Vorlage, Name ist der Titel, '
        + 'die Beschreibung der Text.');
    }
    GM_setValue(VL_LISTE_ID, String(treffer.id));
    return String(treffer.id);
  }

  // Geschlossene Tasks gelten als stillgelegt und erscheinen nicht im Postfach.
  async function vorlagenLaden() {
    const liste = await vorlagenListeFinden();
    const daten = await cuRequest('GET', '/list/' + liste + '/task?include_closed=false&subtasks=false');
    const vorlagen = (daten.tasks || []).map((t) => {
      // ClickUp liefert den Urheber als creator. Fehlt er, bleibt das Kuerzel
      // leer — dann steht eben keines da, statt dass etwas Falsches steht.
      const wer = String((t.creator && (t.creator.username || t.creator.email)) || '').trim();
      return {
        id: String(t.id),
        titel: String(t.name || '').trim(),
        text: String(t.text_content || t.description || ''),
        wer,
        kuerzel: initialen(wer),
      };
    }).filter((v) => v.titel || v.text.trim());
    GM_setValue(VL_CACHE, vorlagen);
    return vorlagen;
  }

  async function vorlageAnlegen(titel, text) {
    const liste = await vorlagenListeFinden();
    await cuRequest('POST', '/list/' + liste + '/task', { name: titel, description: text });
    return vorlagenLaden();
  }

  async function vorlageAendern(id, titel, text) {
    await cuRequest('PUT', '/task/' + id, { name: titel, description: text });
    return vorlagenLaden();
  }

  // Stilllegen statt loeschen: In ClickUp bleibt der Text auffindbar, falls
  // sich jemand vertut. Dieselbe Haltung wie bei den Karteileichen.
  async function vorlageStilllegen(id) {
    // `vonHand`, weil hier Josia auf „Stilllegen" geklickt hat — und weil eine
    // Vorlage in der Liste „Standardnachrichten" liegt, nicht im CRM. Die
    // Endstatus-Schranke wuerde dort sonst einen Status lesen, der mit der
    // Pipeline nichts zu tun hat.
    await cuRequest('PUT', '/task/' + id, { status: 'closed' }, { vonHand: true });
    return vorlagenLaden();
  }

  function vorlagenSuchen(liste, wort, wer) {
    const w = String(wort || '').trim().toLowerCase();
    let treffer = wer ? liste.filter((v) => v.wer === wer) : liste;
    if (w) treffer = treffer.filter((v) => (v.titel + ' ' + v.text).toLowerCase().includes(w));
    return treffer;
  }

  // ---- Text ins Eingabefeld ----

  const vlFeld = () => document.querySelector('div[role="textbox"][contenteditable="true"]');

  // Die Verfassen-Zeile: vom Feld nach oben, bis ein Vorfahr die Symbole
  // traegt und niedrig genug ist. Ohne die Hoehenschranke landet der Knopf im
  // ganzen Fensterbereich. Am 20.10.2026 gemessen: zwei Ebenen darueber, 44
  // Pixel hoch.
  function vlZeile() {
    let el = vlFeld();
    for (let i = 0; i < 8 && el; i++) {
      const hoch = el.getBoundingClientRect().height;
      if (el.querySelectorAll('[role="button"]').length >= 2 && hoch > 0 && hoch < 120) return el;
      el = el.parentElement;
    }
    return null;
  }

  // Ueber ein Einfuege-Ereignis, nicht ueber execCommand('insertText').
  //
  // Instagram setzt im Nachrichtenfeld Lexical ein. Am 22.10.2026 am echten
  // Feld gemessen: insertText laesst Zeilenumbrueche weg und klebt die Zeilen
  // aneinander, insertLineBreak blockiert alles Weitere, und nur das
  // Einfuege-Ereignis erhaelt die Umbrueche.
  //
  // Lexical verarbeitet es **asynchron** — direkt danach steht im Feld noch
  // der alte Stand. Wer dort sofort nachliest, haelt den Weg faelschlich fuer
  // kaputt; genau darauf bin ich beim Messen hereingefallen.
  function vlEinsetzen(text) {
    const feld = vlFeld();
    if (!feld) return false;
    feld.focus();
    const sel = window.getSelection();
    if (sel && !feld.contains(sel.anchorNode)) {
      const r = document.createRange();
      r.selectNodeContents(feld);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const ereignis = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      if (!feld.dispatchEvent(ereignis)) return true;
    } catch { /* ohne DataTransfer eben der Rueckfall */ }
    return document.execCommand('insertText', false, text);
  }

  // ---- Oberflaeche ----

  let vlOffen = null;

  function vlSchliessen() {
    if (vlOffen) { vlOffen.remove(); vlOffen = null; }
    document.removeEventListener('keydown', vlEscape, true);
    document.removeEventListener('mousedown', vlDaneben, true);
  }
  function vlEscape(e) { if (e.key === 'Escape') { e.stopPropagation(); vlSchliessen(); } }
  function vlDaneben(e) {
    if (vlOffen && !vlOffen.contains(e.target) && !e.target.closest('.igfu-vl-knopf')) vlSchliessen();
  }

  // Der Urheber-Filter gilt nur, solange das Panel offen ist. Beim naechsten
  // Oeffnen stehen wieder alle Vorlagen da: ein Filter, der still
  // weiterwirkt, laesst einen Text vermissen, den es sehr wohl gibt.
  let vlWer = '';

  function vlOeffnen(anker) {
    if (vlOffen) { vlSchliessen(); return; }
    const panel = el('div', 'igfu-vl-panel');
    vlOffen = panel;
    vlWer = '';
    vlListe(panel, '');
    document.body.appendChild(panel);
    const r = anker.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 396)) + 'px';
    panel.style.bottom = (window.innerHeight - r.top + 8) + 'px';
    document.addEventListener('keydown', vlEscape, true);
    document.addEventListener('mousedown', vlDaneben, true);
    const suche = panel.querySelector('.igfu-vl-suche');
    if (suche) suche.focus();
    // Im Hintergrund frisch holen. Das Panel steht sofort aus dem Zwischen-
    // speicher, damit es sich nicht traege anfuehlt.
    vorlagenLaden()
      .then(() => { if (vlOffen === panel) vlListe(panel, suche ? suche.value : ''); })
      .catch((e) => toast('Vorlagen: ' + e.message));
  }

  function vlListe(panel, filter) {
    panel.textContent = '';
    const kopf = el('div', 'igfu-vl-kopf');
    const suche = el('input', 'igfu-vl-suche');
    suche.type = 'search';
    suche.placeholder = 'Vorlagen durchsuchen';
    suche.value = filter || '';
    suche.addEventListener('input', () => {
      const pos = suche.selectionStart;
      vlListe(panel, suche.value);
      const neu = panel.querySelector('.igfu-vl-suche');
      if (neu) { neu.focus(); try { neu.setSelectionRange(pos, pos); } catch { /* egal */ } }
    });
    const neuKnopf = el('button', 'igfu-done', 'Neu');
    neuKnopf.addEventListener('click', () => vlForm(panel, null));
    kopf.append(suche, neuKnopf);

    const liste = el('div', 'igfu-vl-liste');
    // Ganz oben, vor allen Vorlagen und unabhaengig von Suche und Filter: der
    // offene KI-Entwurf zur Unterhaltung (10.4).
    const ki = kiEintrag(panel, filter);
    if (ki) { liste.appendChild(ki); liste.appendChild(el('div', 'igfu-ki-trenner')); }
    const alle = vorlagenAusCache();
    const urheber = vlUrheber(alle);
    // Ist die gefilterte Person weg - nachgeladen, umbenannt, Vorlage
    // stillgelegt -, zeigt das Panel wieder alles statt einer leeren Liste.
    if (vlWer && !urheber.some((u) => u.wer === vlWer)) vlWer = '';

    // Bei nur einem Urheber waere die Leiste eine Zeile, die nichts auswaehlt.
    const leiste = urheber.length > 1 ? el('div', 'igfu-vl-leiste') : null;
    if (leiste) {
      const knopf = (text, wert, hinweis) => button(
        'igfu-vl-wer' + (vlWer === wert ? ' igfu-vl-wer-an' : ''), text,
        () => { vlWer = wert; vlListe(panel, filter); }, hinweis,
      );
      leiste.appendChild(knopf('Alle', '', 'Vorlagen von allen anzeigen'));
      for (const u of urheber) {
        leiste.appendChild(knopf(
          u.kuerzel || u.wer, u.wer,
          u.wer + ' - ' + u.anzahl + (u.anzahl === 1 ? ' Vorlage' : ' Vorlagen'),
        ));
      }
    }

    const treffer = vorlagenSuchen(alle, filter, vlWer);
    if (!treffer.length) {
      liste.appendChild(el('p', 'igfu-empty', alle.length
        ? 'Nichts gefunden.' + (vlWer ? ' Der Urheber-Filter steht auf ' + vlWer + '.' : '')
        : 'Noch keine Vorlage. Mit „Neu" die erste anlegen — sie landet in der '
          + 'ClickUp-Liste „' + VORLAGEN_LISTE + '" und steht damit allen zur Verfügung.'));
    }
    for (const v of treffer) {
      const zeile = el('div', 'igfu-vl-eintrag');
      const mitte = el('div', 'igfu-vl-text');
      const kopfzeile = el('div', 'igfu-vl-titel', v.titel || '(ohne Titel)');
      if (v.kuerzel) {
        const k = el('span', 'igfu-vl-kuerzel', v.kuerzel);
        k.title = 'Angelegt von ' + v.wer;
        kopfzeile.appendChild(k);
      }
      mitte.append(kopfzeile, el('div', 'igfu-vl-vorschau', vlVorschau(v.text)));
      mitte.addEventListener('click', () => { vlSchliessen(); vlEinsetzen(v.text); });
      const bearbeiten = el('button', 'igfu-link', 'Bearbeiten');
      bearbeiten.addEventListener('click', (e) => { e.stopPropagation(); vlForm(panel, v); });
      zeile.append(mitte, bearbeiten);
      liste.appendChild(zeile);
    }

    const fuss = el('div', 'igfu-vl-fuss');
    fuss.append(
      button('igfu-link', 'In ClickUp öffnen', async () => {
        try {
          const id = await vorlagenListeFinden();
          const ws = await cuWorkspace();
          window.open('https://app.clickup.com/' + ws + '/v/l/li/' + id, '_blank', 'noopener');
        } catch (e) { toast('Vorlagen: ' + e.message); }
      }, 'Dort lassen sich die Vorlagen genauso bearbeiten'),
    );
    panel.append(kopf);
    if (leiste) panel.appendChild(leiste);
    panel.append(liste, fuss);
  }

  function vlForm(panel, vorhanden) {
    panel.textContent = '';
    const form = el('div', 'igfu-vl-form');
    const titel = el('input', 'igfu-vl-feld');
    titel.placeholder = 'Kurzer Titel, z. B. „Ad-Codes erklären"';
    titel.value = vorhanden ? vorhanden.titel : '';
    const text = el('textarea', 'igfu-vl-feld igfu-vl-gross');
    text.placeholder = 'Der Nachrichtentext …';
    text.value = vorhanden ? vorhanden.text : '';
    form.append(titel, text);

    const fuss = el('div', 'igfu-vl-fuss');
    const sichern = el('button', 'igfu-done', 'Sichern');
    sichern.addEventListener('click', async () => {
      const t = titel.value.trim();
      const inhalt = text.value;
      if (!t && !inhalt.trim()) { vlListe(panel, ''); return; }
      const name = t || inhalt.trim().split('\n')[0].slice(0, 40);
      sichern.disabled = true;
      try {
        if (vorhanden) await vorlageAendern(vorhanden.id, name, inhalt);
        else await vorlageAnlegen(name, inhalt);
        toast('Vorlage gesichert.');
        vlListe(panel, '');
      } catch (e) {
        sichern.disabled = false;
        toast('Vorlagen: ' + e.message);
      }
    });
    const zurueck = el('button', 'igfu-link', 'Zurück');
    zurueck.addEventListener('click', () => vlListe(panel, ''));
    fuss.append(sichern, zurueck);

    if (vorhanden) {
      const weg = el('button', 'igfu-link', 'Stilllegen');
      let sicher = false;
      weg.addEventListener('click', async () => {
        if (!sicher) { sicher = true; weg.textContent = 'Wirklich stilllegen?'; return; }
        try { await vorlageStilllegen(vorhanden.id); toast('Stillgelegt.'); vlListe(panel, ''); }
        catch (e) { toast('Vorlagen: ' + e.message); }
      });
      fuss.appendChild(weg);
    }
    panel.append(form, fuss);
    titel.focus();
  }

  // Instagram baut die Verfassen-Zeile bei jedem Gespraechswechsel neu auf,
  // deshalb regelmaessig nachsetzen statt einmalig beim Laden.
  // ---------- Die geoeffnete Unterhaltung ----------

  const igOffenerThread = () => (IG_OFFEN.exec(location.pathname) || [])[2] || '';
  // Die Adresse beweist das Partner-Postfach — und *nur* das.
  //
  // „partnerships" im Pfad kommt nur im Partner-Ordner vor, das ist ein
  // sicherer Befund und die einzige Quelle, die ohne die Zeile in der Liste
  // auskommt. Der Umkehrschluss gilt nicht: Instagram liefert eine
  // Partner-Unterhaltung auch unter /direct/t/<kennung> aus. Am 11.11.2026
  // nachgemessen an Nele Koschke (9000000000005293) — Pille „Nur Partner", unter
  // der normalen Adresse geoeffnet, und sie oeffnete sich anstandslos. Genau
  // so baut das Skript seine eigenen Links auch heute noch. Wuerde das
  // Fehlen von „partnerships" als „normal" gelernt, ueberschriebe jeder Klick
  // auf einen alten Link das richtige Postfach mit dem falschen.
  const igPostfachAusAdresse = () => {
    const m = IG_OFFEN.exec(location.pathname);
    return m && m[2] && m[1] ? 'partner' : '';
  };

  // Die Ueberschrift mit dem Namen des Gegenuebers im Kopf der Unterhaltung.
  //
  // Am 23.10.2026 an der echten Seite gemessen: es gibt drei `h2`. Das eigene
  // Konto links in der Leiste, das Gegenueber im Kopf, und eines aus dem
  // eigenen Panel. Die beiden Stoerer lassen sich benennen — das eigene Konto
  // am gelernten Handle, das Panel an seiner Kennung. Bleibt danach nicht
  // genau eines uebrig, wird nichts eingehaengt: lieber keine Leiste als eine
  // an der falschen Stelle. Dieselbe Haltung wie bei igOffeneUnterhaltung.
  const KOPF_FREMD = '#igfu-panel, #igfu-frage, .igfu-vl-panel, .igfu-ko, .igfu-kopf';

  // Der Kopf ist anklickbar: bei normalen DMs ein a[role="link"] auf das
  // Profil, in Partner-Unterhaltungen ein div[role="button"], das die
  // Profilkarte aufklappt. In beiden Faellen sitzt es vier Ebenen ueber der
  // Ueberschrift — am 28.10.2026 in beiden Postfaechern nachgemessen.
  //
  // Daran haengt die Unterscheidung. Keine Pixel: im Pruefstand hat jedes
  // Element die Groesse null, eine Regel aus gemessenen Abstaenden waere dort
  // nicht pruefbar.
  const KOPF_BEDIENBAR = 'a[href], a[role="link"], [role="button"], [role="link"]';
  function kopfAnker(h2) {
    let n = h2.parentElement;
    for (let i = 0; i < 4 && n; i++) {
      if (n.matches(KOPF_BEDIENBAR)) return n;
      n = n.parentElement;
    }
    return null;
  }

  function kopfUeberschrift() {
    const selbst = eigenerHandle();
    const treffer = [];
    for (const h of document.querySelectorAll('h2')) {
      if (h.closest(KOPF_FREMD)) continue;
      const t = String(h.textContent || '').trim();
      if (!t) continue;
      if (selbst && t.toLowerCase() === selbst.toLowerCase()) continue;
      treffer.push(h);
    }
    // In Partner-Unterhaltungen steht der Name ein zweites Mal im Verlauf, auf
    // der Profilkarte ganz oben. Bis 8.7 blieben damit zwei Kandidaten uebrig,
    // die Regel „genau einer, sonst gar nichts" griff — und die Kopfleiste
    // fehlte in *jeder* Partner-Unterhaltung. Am 28.10.2026 an lunaa_sophie
    // gefunden. Die Karte im Verlauf traegt kein bedienbares Element ueber
    // sich, der Kopf schon.
    const amKopf = treffer.filter(kopfAnker);
    if (amKopf.length === 1) return amKopf[0];
    // Bleiben mehrere mit demselben Text, meinen sie dieselbe Person — dann
    // ist die Wahl ungefaehrlich. Bei verschiedenen Namen lieber nichts:
    // genau davor schuetzt die Regel.
    const wahl = amKopf.length ? amKopf : treffer;
    const text = wahl.length ? String(wahl[0].textContent || '').trim() : '';
    if (wahl.length > 1 && !wahl.every((h) => String(h.textContent || '').trim() === text)) return null;
    return wahl[0] || null;
  }

  // Der Block, neben den die Leiste gehoert.
  //
  // Am 23.10.2026 gemessen: Bild, Name und Handle stecken gemeinsam in einem
  // a[role="link"] auf das Profil des Gegenuebers; der Kopfbalken darueber ist
  // fast fensterbreit. Also an diesem Link festmachen — und nicht an
  // Pixelbreiten. Eine Schranke aus gemessenen Breiten liesse sich im
  // Pruefstand gar nicht pruefen, weil jsdom jedem Element die Groesse null
  // gibt; genau diese Sorte ungepruefter Annahme hat hier schon zweimal
  // Schaden angerichtet.
  //
  // In Partner-Unterhaltungen ist das Gegenueber nicht immer verlinkt. Dann
  // bleibt der Block direkt ueber der Ueberschrift.
  // Der Block, neben den die Leiste gehoert: das bedienbare Element im Kopf,
  // sonst der naechste Vorfahr.
  const kopfBlock = (h2) => kopfAnker(h2) || h2.parentElement || h2;

  // Die Gegenstelle derselben Person im jeweils anderen Postfach.
  //
  // Beide Postfaecher liegen auf instagram.com und oeffnen unter derselben
  // Adressform. Zum Öffnen genuegt also die Kennung; die Art braucht es nur
  // fuer die Beschriftung. Genau daran haengt der Knopf seit 8.9 nicht mehr.
  //
  // Vorgeschichte: bis 8.8 galt die Gegenstelle nur als gefunden, wenn
  // postfaecher() zu *beiden* Kennungen eine Art kannte. Dieser Speicher lernt
  // aber ausschliesslich aus Zeilen, die gerade in der Liste gerendert sind,
  // und beide Listen halten nur rund 15 bis 20 Zeilen auf einmal vor. Am
  // 29.10.2026 an der echten Liste nachgemessen: im Partner-Ordner lagen beim
  // Öffnen 20 Kennungen vor, im normalen Postfach 15. sarahpandabaers
  // Partner-Unterhaltung stand weit darunter, ihre Art war also unbekannt —
  // und der Knopf blieb grau. Das traf nicht sie allein, sondern nahezu jeden
  // Kontakt ausserhalb der obersten Zeilen.
  //
  // Bleibt genau eine weitere Unterhaltung uebrig, ist sie die Gegenstelle.
  // Ihr *Postfach* wird deshalb aber nicht erraten: dass eine Person je
  // Postfach hoechstens eine Unterhaltung hat, klingt zwingend, ist aber nie
  // nachgewiesen worden. Am 29.10.2026 stand sarahpandabaers zweite Kennung
  // in keiner der drei vollstaendig durchgeladenen Listen — Partner (114),
  // Primary (60), General (110) — und liess sich trotzdem oeffnen. Woher sie
  // stammt, ist damit offen. Solche plausiblen Regeln haben hier schon zweimal
  // Schaden angerichtet, siehe die Laengenregel oben und den Titel aus dem
  // Seitentext. Unbekannt bleibt also unbekannt, und der Knopf sagt das.
  //
  // Ist die Art nachweislich dieselbe, gilt sie nicht als Treffer — ein
  // falsches Gruen waere immer noch schlimmer als ein Grau.
  //
  // Seit 9.2 zaehlt auch die *Welt* der Kennung. Eine Kennung aus der Business
  // Suite neben einer von instagram.com ist meist dieselbe Unterhaltung unter
  // der alten Adressform: der Marker igfu-thread entstand, als hier noch im
  // alten Postfach gearbeitet wurde, igfu-ig kam beim Umzug dazu. Am
  // 10.11.2026 an tmusterski geprueft — beide Adressen zeigten dieselben
  // Nachrichten. Bewiesen ist das aber nur fuer diesen einen Fall, also wird
  // die Kennung nicht verworfen; sie kommt nur hinter die aus derselben Welt
  // und wird anders beschriftet.
  function andereUnterhaltung(tid) {
    const task = cuTasks[tid];
    if (!task) return null;
    const art = postfachVon(tid);
    const welt = weltVon(task, tid);
    const fremde = (task.tids || []).filter((x) => x && x !== tid);
    if (!fremde.length) return null;
    // Zuerst die Kennungen aus derselben Welt: nur dort ist eine zweite
    // Kennung nachweislich eine zweite Unterhaltung.
    const gleicheWelt = welt ? fremde.filter((x) => weltVon(task, x) === welt) : [];
    const andereWelt = fremde.filter((x) => !gleicheWelt.includes(x));
    return gegenstelleAus(task, art, welt, gleicheWelt)
      || gegenstelleAus(task, art, welt, andereWelt);
  }

  function gegenstelleAus(task, art, welt, kandidaten) {
    if (!kandidaten.length) return null;
    const bauen = (fremd, fremdArt) => ({
      tid: fremd,
      art: fremdArt,
      welt: weltVon(task, fremd),
      alteForm: welt === 'ig' && weltVon(task, fremd) === 'bs',
    });
    // Der sichere Fall: die Art steht im Speicher und ist die andere.
    for (const fremd of kandidaten) {
      const fremdArt = postfachVon(fremd);
      if (art && fremdArt && fremdArt !== art) return bauen(fremd, fremdArt);
    }
    // Sonst nur, wenn keine Wahl bleibt. Bei mehreren Kennungen waere nicht
    // entscheidbar, welche gemeint ist.
    if (kandidaten.length !== 1) return null;
    const fremdArt = postfachVon(kandidaten[0]);
    if (art && fremdArt && fremdArt === art) return null;
    // Leerstring heisst: Gegenstelle ja, Postfach unbekannt. Die Beschriftung
    // behauptet dann nichts.
    return bauen(kandidaten[0], fremdArt || '');
  }

  // Ein kleines Menue unter einem Knopf. Dieselbe Mechanik fuer Status und
  // Tags — beides ist „aus einer Liste etwas auswaehlen".
  let kopfMenue = null;

  function menueSchliessen() {
    if (!kopfMenue) return;
    kopfMenue.remove();
    kopfMenue = null;
    document.removeEventListener('mousedown', menueDaneben, true);
    document.removeEventListener('keydown', menueEscape, true);
  }
  function menueDaneben(e) {
    if (kopfMenue && e.target instanceof Node && !kopfMenue.contains(e.target)) menueSchliessen();
  }
  function menueEscape(e) { if (e.key === 'Escape') { e.stopPropagation(); menueSchliessen(); } }

  function menueOeffnen(anker, eintraege) {
    const warOffen = !!kopfMenue;
    menueSchliessen();
    if (warOffen) return;
    const m = el('div', 'igfu-menue');
    for (const e of eintraege) {
      if (e.trenner) { m.appendChild(el('div', 'igfu-menue-trenner')); continue; }
      const z = button('igfu-menue-zeile', '', () => {
        if (e.aus) return;
        menueSchliessen();
        e.tun();
      }, e.hinweis || '');
      if (e.aus) z.disabled = true;
      const punkt = el('span', 'igfu-menue-punkt');
      if (e.farbe) punkt.style.background = e.farbe;
      else punkt.style.visibility = 'hidden';
      z.append(punkt, el('span', 'igfu-menue-text', e.text));
      if (e.an) z.appendChild(el('span', 'igfu-menue-haken', '\u2713'));
      m.appendChild(z);
    }
    document.body.appendChild(m);
    const r = anker.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 268)) + 'px';
    m.style.top = (r.bottom + 6) + 'px';
    kopfMenue = m;
    // Erst im naechsten Takt lauschen, sonst schliesst der Klick, der das
    // Menue gerade geoeffnet hat, es sofort wieder.
    setTimeout(() => {
      if (!kopfMenue) return;
      document.addEventListener('mousedown', menueDaneben, true);
      document.addEventListener('keydown', menueEscape, true);
    }, 0);
  }

  function setzePostfachChip(chip, tid) {
    if (!chip) return;
    const art = postfachVon(tid);
    const andere = andereUnterhaltung(tid);
    chip.dataset.ziel = andere ? andere.tid : '';
    // Die Welt der Zielkennung entscheidet die Adressform. Bis 9.1 baute der
    // Knopf immer eine instagram.com-Adresse — auch aus einer Kennung der
    // Business Suite, und die kann Instagram nicht aufloesen. Der Knopf
    // landete dann wieder im Postfach, scheinbar ohne Wirkung. Am 10.11.2026
    // an tmusterski aufgefallen.
    chip.dataset.zielIg = andere && andere.welt === 'bs' ? '' : '1';
    chip.classList.toggle('on', !!andere);
    chip.disabled = !andere;
    if (andere) {
      // Die alte Adressform bekommt eine eigene Beschriftung. „Andere
      // Unterhaltung" waere hier eine Behauptung: meist ist es dieselbe, nur
      // anders adressiert.
      if (andere.alteForm) {
        chip.textContent = 'Alte Adresse';
        chip.title = 'Dieselbe Person unter der alten Adresse der Business Suite. '
          + 'Oft ist es dieselbe Unterhaltung, nur anders adressiert — bewiesen ist '
          + 'das nicht. Öffnet einen neuen Tab im alten Postfach.';
        return;
      }
      chip.textContent = andere.art === 'partner' ? 'Partner-Postfach'
        : andere.art === 'normal' ? 'Normales Postfach' : 'Andere Unterhaltung';
      chip.title = andere.art
        ? 'Dieselbe Person im anderen Postfach — öffnet einen neuen Tab'
        : 'Dieselbe Person hat noch eine Unterhaltung — öffnet einen neuen Tab. '
          + 'In welchem Postfach sie liegt, weiß das Skript hier noch nicht.';
      return;
    }
    if (!art) {
      chip.textContent = 'Postfach?';
      chip.title = 'Noch unbekannt, in welchem Postfach diese Unterhaltung liegt. '
        + 'Beide Listen einmal öffnen, dann weiß das Skript es.';
      return;
    }
    chip.textContent = art === 'partner' ? 'Nur Partner' : 'Nur normal';
    chip.title = 'Zu dieser Person ist im anderen Postfach keine Unterhaltung bekannt';
  }

  // Status aendern, von Hand. Ohne Rangpruefung — darfSetzen() bremst die
  // Automatik, nicht Josia. Siehe die Begruendung an koStatusSetzen.
  async function statusSetzen(tid, neu) {
    const task = cuTasks[tid];
    const wert = String(neu || '').toLowerCase().trim();
    if (!task || !wert || wert === String(task.status || '').toLowerCase()) return;
    try {
      // `vonHand` ist der einzige Weg an der Endstatus-Schranke vorbei, und er
      // gehoert genau hierher: dieser Aufruf entsteht aus einem Klick von
      // Josia im Statusmenue. Nur so kommt ein Task auch wieder *aus* einem
      // Endstatus heraus — eine Automatik kann das nicht, weil sie das Kennwort
      // nicht mitgibt.
      await cuRequest('PUT', '/task/' + task.taskId, { status: wert }, { vonHand: true });
      task.status = wert;
      const treffer = stati().find((x) => x.name === wert);
      if (treffer && treffer.farbe) task.farbe = treffer.farbe;
      cuSpeichern();
      toast('Status: ' + wert);
      scanRows();
      kopfLeisteSetzen();
      koZeichnen();
    } catch (e) {
      toast('ClickUp: ' + e.message);
    }
  }

  function statusMenue(anker, tid) {
    const task = cuTasks[tid];
    if (!task) return;
    const jetzt = String(task.status || '').toLowerCase();
    const eintraege = stati().map((st) => ({
      text: st.name, farbe: st.farbe, an: st.name === jetzt,
      tun: () => statusSetzen(tid, st.name),
    }));
    eintraege.push({ trenner: true });
    eintraege.push({
      text: 'In ClickUp öffnen',
      tun: () => { if (task.url) window.open(task.url, '_blank', 'noopener'); },
    });
    menueOeffnen(anker, eintraege);
  }

  async function tagUmschalten(tid, name, an) {
    const task = cuTasks[tid];
    if (!task) return;
    try {
      const farbe = (tagsAusCache().find((t) => t.name === name) || {}).farbe || '';
      await cuTagSetzen(task.taskId, name, farbe || YELLOW, an);
      const bisher = (task.tags || []).filter((t) => t !== name);
      task.tags = an ? bisher.concat([name]) : bisher;
      if (name === CU_TAG) task.follow = an;
      cuSpeichern();
      toast(an ? 'Tag gesetzt: ' + name : 'Tag entfernt: ' + name);
      scanRows();
      kopfLeisteSetzen();
    } catch (e) {
      toast('ClickUp: ' + e.message);
    }
  }

  function tagMenue(anker, tid) {
    const task = cuTasks[tid];
    if (!task) return;
    const dran = new Set(task.tags || []);
    const liste = tagsAusCache();
    const eintraege = liste.length
      ? liste.map((t) => ({
        text: t.name, farbe: t.farbe, an: dran.has(t.name),
        aus: !!TAGS_AUTOMATIK[t.name],
        hinweis: TAGS_AUTOMATIK[t.name] || (dran.has(t.name) ? 'Entfernen' : 'Setzen'),
        tun: () => tagUmschalten(tid, t.name, !dran.has(t.name)),
      }))
      : [{ text: 'Keine Tags im Space gefunden', aus: true, tun: () => {} }];
    menueOeffnen(anker, eintraege);
  }

  // Die Leiste neben dem Namen: Status, Tags, Follow-up, anderes Postfach. Die
  // Knöpfe sind dieselben wie an den Zeilen der Liste, samt Klick-Weiche —
  // sie hängen nur an einem anderen Ort.
  function kopfLeisteSetzen() {
    const alt = document.querySelector('.igfu-kopf');
    if (!isIG() || !cuEingerichtet()) { if (alt) alt.remove(); return; }
    const tid = igOffenerThread();
    if (!tid) { if (alt) alt.remove(); return; }
    // Die offene Unterhaltung verraet ihr Postfach ueber die Adresse, auch
    // wenn ihre Zeile in keiner Liste steht. Genau der Fall von „pfosti_w".
    const ausAdresse = igPostfachAusAdresse();
    if (ausAdresse) postfachMerken(tid, ausAdresse);
    const h2 = kopfUeberschrift();
    if (!h2) { if (alt) alt.remove(); return; }

    const block = kopfBlock(h2);
    let wrap = alt;
    if (!wrap || wrap.previousElementSibling !== block) {
      if (wrap) wrap.remove();
      wrap = el('div', 'igfu-tags igfu-kopf');
      block.insertAdjacentElement('afterend', wrap);
    }
    wrap.dataset.tid = tid;
    wrap.dataset.title = String(h2.textContent || '').trim();

    const task = cuTasks[tid];
    // Die Tags im Space holen, damit das Menue sie anbieten kann — auch wenn
    // schon welche im Speicher liegen, sobald der Stand alt ist. Sonst fehlt
    // ein in ClickUp neu angelegter Tag fuer immer.
    if (task && (!tagsAusCache().length || tagsVeraltet()) && !tagsLaeuft) {
      tagsLaeuft = true;
      tagsLaden().catch(() => {}).finally(() => { tagsLaeuft = false; });
    }

    // Neu bauen nur, wenn sich etwas geaendert hat. Sonst verschwindet ein
    // gerade geoeffnetes Menue bei jedem Takt unter den Fingern.
    const eigene = (task ? task.tags || [] : []).filter((t) => !TAGS_AUTOMATIK[t]);
    const gegen = andereUnterhaltung(tid) || {};
    const sig = [tid, task ? task.status : '', eigene.join(','), !!follow[tid],
      postfachVon(tid), gegen.tid || '', gegen.alteForm ? 'alt' : ''].join('|');
    if (wrap.dataset.sig !== sig) {
      wrap.dataset.sig = sig;
      wrap.textContent = '';
      wrap.append(makeChip('crm', 'CRM'));
      // Die Tags, die Josia selbst vergibt — die drei vom Skript verwalteten
      // haben eigene Anzeigen und wuerden die Zeile nur fuellen.
      for (const name of eigene) {
        const pille = makeChip('tag', name);
        pille.classList.add('on');
        const farbe = (tagsAusCache().find((t) => t.name === name) || {}).farbe;
        if (farbe) { pille.style.background = farbe; pille.style.borderColor = farbe; }
        wrap.appendChild(pille);
      }
      if (task) wrap.appendChild(makeChip('tagmenue', eigene.length ? '+' : '+ Tag'));
      wrap.append(makeChip('followup', 'Follow-up'), makeChip('postfach', 'Postfach'));
    }

    setzeCrmChip(wrap.querySelector('[data-kind="crm"]'), tid);
    const crm = wrap.querySelector('[data-kind="crm"]');
    if (crm) {
      crm.title = task
        ? 'Status ändern. Ein Schritt zurück innerhalb der Pipeline hält nicht — '
          + 'den holt der nächste Abgleich wieder ein. Endstatus bleiben liegen.'
        : 'Task in ClickUp anlegen';
    }
    setChip(wrap.querySelector('[data-kind="followup"]'), !!follow[tid],
      'Follow-up entfernen', 'Als Follow-up markieren');
    setzePostfachChip(wrap.querySelector('[data-kind="postfach"]'), tid);
  }

  // Kopieren. Die Schreibrechte auf die Zwischenablage haengen an der Seite
  // und an einer echten Nutzergeste; faellt der moderne Weg aus, bleibt der
  // alte ueber ein kurzlebiges Textfeld.
  async function inZwischenablage(text) {
    const wert = String(text || '');
    if (!wert) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(wert);
        return true;
      }
    } catch { /* unten weiter */ }
    try {
      const hilf = document.createElement('textarea');
      hilf.value = wert;
      hilf.setAttribute('readonly', '');
      hilf.style.position = 'fixed';
      hilf.style.top = '-1000px';
      document.body.appendChild(hilf);
      // Erst den Fokus, dann die Auswahl: execCommand('copy') nimmt die
      // Auswahl des *fokussierten* Elements. Browser setzen den Fokus bei
      // select() meist gleich mit, verlassen sollte man sich darauf nicht.
      hilf.focus();
      hilf.select();
      const gut = document.execCommand('copy');
      hilf.remove();
      return gut;
    } catch { return false; }
  }

  // ---------- Notizen: die Kommentare aus ClickUp ----------
  //
  // Die Kommentare eines Tasks sind unsere Notizen zu einem Affiliate. Sie
  // standen bisher nur in ClickUp — also genau dort nicht, wo gearbeitet wird.
  //
  // Die Leiste hängt rechts am Fensterrand und startet in jeder Unterhaltung
  // zu — auch wenn es Notizen gibt. Der Griff zeigt dann die Anzahl
  // („Notizen 2"); aufgeklappt wird nur per Klick darauf. Dass sie bei jeder
  // Unterhaltung von selbst aufging, war nervig (Josia, 02.12.2026). Ohne Task
  // gibt es sie gar nicht — so entschieden, weil eine Leiste ohne Inhalt nur
  // Platz kostet.

  let koTid = '';        // Unterhaltung, zu der der Stand gehoert
  let koTaskId = '';
  let koListe = null;    // null = noch nicht geladen
  let koOffen = false;
  let koLaedt = false;
  let koFehler = '';
  let koSendet = false;
  let koEntwurf = '';    // angefangene Notiz, ueberlebt das Neuzeichnen
  let statiLaeuft = false;
  let tagsLaeuft = false;
  let koStand = '';      // woran erkannt wird, dass sich wirklich etwas geaendert hat

  async function koKommentareLaden(taskId) {
    const daten = await cuRequest('GET', '/task/' + taskId + '/comment');
    return (daten.comments || []).map((c) => ({
      id: String(c.id || ''),
      text: String(c.comment_text || '').trim(),
      wer: String((c.user && (c.user.username || c.user.email)) || '').trim(),
      wann: Number(c.date) || 0,
    })).filter((c) => c.text);
  }

  // ClickUp sortiert die Kommentare neueste zuerst. Gelesen wird von oben nach
  // unten, also wird umgedreht — der jüngste steht dann unten, wie in jedem
  // Nachrichtenverlauf.
  const koSortiert = (liste) => [...(liste || [])].sort((a, b) => a.wann - b.wann);

  function koZeitpunkt(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const heute = new Date();
    const gleich = d.toDateString() === heute.toDateString();
    return gleich
      ? d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
        + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }

  function koZustandSetzen(tid) {
    koTid = tid;
    koTaskId = '';
    koListe = null;
    koOffen = false;
    koFehler = '';
    koLaedt = false;
    koEntwurf = '';
  }

  async function koHolen(taskId) {
    if (koLaedt) return;
    koLaedt = true;
    const fuer = koTid;
    try {
      // KI-Entwuerfe gehoeren ins Vorlagen-Menue, nicht in die Notizen
      // (Josia, 30.11.2026). Sie werden hier abgezweigt.
      const alle = await koKommentareLaden(taskId);
      kiMerken(taskId, alle);
      const liste = alle.filter((k) => !istKiKommentar(k));
      if (koTid !== fuer) return;
      koListe = liste;
      koFehler = '';
    } catch (e) {
      if (koTid !== fuer) return;
      koListe = [];
      koFehler = e.message;
    } finally {
      koLaedt = false;
      koZeichnen();
    }
  }

  function koLeisteSetzen() {
    const vorhanden = document.querySelector('.igfu-ko');
    if (!isIG() || !cuEingerichtet()) { if (vorhanden) vorhanden.remove(); return; }
    const tid = igOffenerThread();
    const task = tid ? cuTasks[tid] : null;
    // Ohne Task keine Leiste.
    if (!tid || !task) {
      if (vorhanden) vorhanden.remove();
      if (koTid) koZustandSetzen('');
      return;
    }
    if (tid !== koTid) koZustandSetzen(tid);
    if (koTaskId !== task.taskId) { koTaskId = task.taskId; koListe = null; }
    if (koListe === null && !koLaedt) koHolen(task.taskId);
    // Die Status der Liste einmal holen. Sie fuellen das Menue an der
    // Status-Pille oben; ohne sie bleiben die im Skript bekannten Stufen,
    // aber ohne Farben und ohne spaeter ergaenzte.
    if (!statiAusCache().length && !statiLaeuft) {
      statiLaeuft = true;
      statiLaden().catch(() => {}).finally(() => { statiLaeuft = false; koZeichnen(); });
    }
    koZeichnen();
  }

  // Das Textfeld darf nicht unter den Fingern neu gebaut werden. Deshalb
  // zeichnet der Takt nur, wenn sich wirklich etwas geaendert hat — sonst
  // waere eine angefangene Notiz nach anderthalb Sekunden weg.
  function koSignatur() {
    const task = cuTasks[koTid];
    return [koTid, koTaskId, koOffen, koLaedt, koSendet, koFehler,
      task ? handleVonTask(task) : '',
      // Die Mail kommt oft erst mit dem UpPromote-Abgleich dazu. Ohne sie in
      // der Signatur erschiene ihre Zeile erst beim naechsten anderen Anlass.
      task ? task.mail || '' : '',
      koListe === null ? 'x' : koListe.length + ':' + koListe.map((k) => k.id).join(','),
    ].join('|');
  }

  function koZeichnen() {
    const tid = igOffenerThread();
    if (!tid || tid !== koTid) return;
    const sig = koSignatur();
    const schonDa = document.querySelector('.igfu-ko');
    if (schonDa && sig === koStand) return;
    koStand = sig;
    let huelle = schonDa;
    if (!huelle) {
      huelle = el('div', 'igfu-ko');
      document.body.appendChild(huelle);
    }
    huelle.textContent = '';
    huelle.classList.toggle('auf', koOffen);

    const anzahl = koListe ? koListe.length : 0;
    const griff = button('igfu-ko-griff', '', () => {
      koOffen = !koOffen;
      koZeichnen();
    }, koOffen ? 'Notizen zuklappen' : 'Notizen aufklappen');
    griff.append(el('span', 'igfu-ko-pfeil', koOffen ? '›' : '‹'));
    griff.append(el('span', 'igfu-ko-schrift',
      koListe === null ? 'Notizen …' : (anzahl ? 'Notizen ' + anzahl : 'Notiz schreiben')));
    huelle.appendChild(griff);
    if (!koOffen) return;

    const koerper = el('div', 'igfu-ko-koerper');
    const kopf = el('div', 'igfu-ko-kopf');
    kopf.appendChild(el('strong', '', 'Notizen'));
    if (koTaskId) {
      kopf.appendChild(button('igfu-link', 'In ClickUp', () => {
        const t = cuTasks[koTid];
        if (t && t.url) window.open(t.url, '_blank', 'noopener');
      }, 'Den Task in ClickUp öffnen'));
    }
    koerper.appendChild(kopf);

    const task = cuTasks[koTid];

    // Der Handle. Er ist der Schluessel, an dem im CRM alles haengt, und wird
    // staendig gebraucht — fuer die Suche in UpPromote, fuer Shopify, fuer
    // Ad-Codes. Deshalb steht er hier mit einem Knopf daneben.
    const handle = task ? handleVonTask(task) : '';
    const hzeile = el('div', 'igfu-ko-handle');
    if (handle) {
      const name = el('a', 'igfu-ko-at', '@' + handle);
      name.href = 'https://www.instagram.com/' + encodeURIComponent(handle) + '/';
      name.target = '_blank';
      name.rel = 'noopener';
      name.title = 'Profil in einem neuen Tab oeffnen';
      const kopieren = button('igfu-link igfu-ko-kopie', 'Kopieren', async () => {
        const gut = await inZwischenablage(handle);
        if (!gut) { toast('Kopieren hat nicht geklappt.'); return; }
        kopieren.textContent = 'Kopiert';
        setTimeout(() => { if (kopieren.isConnected) kopieren.textContent = 'Kopieren'; }, 1400);
      }, 'Den Handle in die Zwischenablage legen');
      hzeile.append(name, kopieren);
    } else {
      // Ohne Handle ist der Task fuer jede Automatik unsichtbar, und zwar
      // lautlos. Das gehoert hier hingeschrieben, nicht verschwiegen.
      hzeile.appendChild(el('span', 'igfu-ko-leer', 'Kein Handle hinterlegt'));
    }
    koerper.appendChild(hzeile);

    // Die E-Mail-Adresse. Sie ist die Bruecke zu Shopify und zu UpPromote und
    // wird genauso oft gebraucht wie der Handle — bisher musste man sie in
    // ClickUp aufschlagen und von Hand markieren. Fehlt sie, bleibt die Zeile
    // ganz weg: dass der Task da ist, sagt schon die Zeile darueber.
    const mailAdresse = task ? String(task.mail || '') : '';
    if (mailAdresse) {
      const mzeile = el('div', 'igfu-ko-handle igfu-ko-mailzeile');
      const adresse = el('a', 'igfu-ko-at igfu-ko-mail', mailAdresse);
      adresse.href = 'mailto:' + mailAdresse;
      adresse.title = 'Eine Mail an diese Adresse schreiben';
      const mkopie = button('igfu-link igfu-ko-kopie igfu-ko-kopie-mail', 'Kopieren', async () => {
        const gut = await inZwischenablage(mailAdresse);
        if (!gut) { toast('Kopieren hat nicht geklappt.'); return; }
        mkopie.textContent = 'Kopiert';
        setTimeout(() => { if (mkopie.isConnected) mkopie.textContent = 'Kopieren'; }, 1400);
      }, 'Die E-Mail-Adresse in die Zwischenablage legen');
      mzeile.append(adresse, mkopie);
      koerper.appendChild(mzeile);
    }


    const verlauf = el('div', 'igfu-ko-verlauf');
    if (koFehler) verlauf.appendChild(el('p', 'igfu-empty', 'ClickUp: ' + koFehler));
    else if (koListe === null) verlauf.appendChild(el('p', 'igfu-empty', 'Wird geladen …'));
    else if (!koListe.length) verlauf.appendChild(el('p', 'igfu-empty', 'Noch keine Notiz zu dieser Person.'));
    else {
      for (const k of koSortiert(koListe)) {
        const e = el('div', 'igfu-ko-eintrag');
        const z = el('div', 'igfu-ko-zeile');
        z.append(el('span', 'igfu-ko-wer', k.wer || 'Unbekannt'),
          el('span', 'igfu-ko-wann', koZeitpunkt(k.wann)));
        // textContent, nicht innerHTML: der Text kommt von aussen.
        e.append(z, el('div', 'igfu-ko-text', k.text));
        verlauf.appendChild(e);
      }
    }
    koerper.appendChild(verlauf);

    const feld = el('textarea', 'igfu-ko-feld');
    feld.placeholder = 'Notiz schreiben …';
    feld.value = koEntwurf;
    feld.disabled = koSendet;
    feld.addEventListener('input', () => { koEntwurf = feld.value; });
    const senden = button('igfu-done', koSendet ? 'Sendet …' : 'Notiz sichern', async () => {
      const text = feld.value.trim();
      if (!text || koSendet) return;
      koSendet = true;
      const fuer = koTid;
      const taskId = koTaskId;
      koZeichnen();
      try {
        await cuRequest('POST', '/task/' + taskId + '/comment', { comment_text: text, notify_all: false });
        if (koTid === fuer) { koEntwurf = ''; koListe = (await koKommentareLaden(taskId)).filter((k) => !istKiKommentar(k)); }
        toast('Notiz gesichert.');
      } catch (e) {
        toast('ClickUp: ' + e.message);
      } finally {
        koSendet = false;
        koZeichnen();
      }
    });
    const fuss = el('div', 'igfu-ko-fuss');
    fuss.append(feld, senden);
    koerper.appendChild(fuss);
    huelle.appendChild(koerper);

    // Nach dem Neuzeichnen dorthin, wo zuletzt gelesen wurde.
    verlauf.scrollTop = verlauf.scrollHeight;
  }

  // Das fruehere Einzelskript „Standardnachrichten für Instagram" (0.1/0.2,
  // Klassen igsn-*) ist seit 8.0 hier eingebaut. Ist es in Tampermonkey noch
  // installiert, steht ein zweiter Knopf „⚡︎ Vorlagen" daneben, dessen Liste
  // leer ist — es hat einen eigenen Speicher ohne Vorlagen. Josia am
  // 10.12.2026. Das Skript blendet ihn aus und sagt einmal je Seite, dass das
  // alte Skript geloescht werden kann (11.8).
  let altSkriptGemeldet = false;
  function vlAltSkript() {
    const alt = document.querySelectorAll('.igsn-knopf');
    if (!alt.length) return;
    for (const k of alt) k.style.setProperty('display', 'none', 'important');
    if (altSkriptGemeldet) return;
    altSkriptGemeldet = true;
    console.warn('[Markierungen] Das alte Skript „Standardnachrichten für Instagram" läuft noch.');
    toast('Das alte Skript „Standardnachrichten für Instagram" ist noch in Tampermonkey installiert. '
      + 'Seinen leeren Vorlagen-Knopf blende ich aus — lösch es in Tampermonkey, die Vorlagen sind hier eingebaut.');
  }

  function vlKnopfSetzen() {
    if (isIG()) vlAltSkript();
    if (!isIG() || !cuEingerichtet()) return;
    const zeile = vlZeile();
    if (!zeile || zeile.querySelector('.igfu-vl-knopf')) return;
    const knopf = el('button', 'igfu-vl-knopf');
    knopf.type = 'button';
    knopf.title = 'Standardnachrichten';
    knopf.setAttribute('aria-label', 'Standardnachrichten');
    knopf.textContent = '⚡︎ Vorlagen';
    knopf.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); vlOeffnen(knopf); });
    zeile.appendChild(knopf);
  }


  // ======================= KI-Antworten (10.4) =========================
  //
  // Die Nachfass-Sitzung legt Entwuerfe als ClickUp-Kommentar am Task ab
  // (Format in docs/entwicklung.md, 9f):
  //
  //   KI-Antwort · Stand 30.11.2026 · Postfach partner
  //   Angenommen: …
  //   Ton: …
  //   ⚠ Unsicher: …
  //   ---
  //   <Text, genau so, wie er eingefuegt werden soll>
  //
  // Das Skript zeigt den neuesten offenen Entwurf ganz oben im Vorlagen-Menue
  // (fett, gruen, Badge „KI-Antwort"). Ein Klick fuegt den Text ein — mehr
  // nicht. Gesendet wird nur von Josia.
  //
  // Josia am 30.11.2026: Einfuegen allein laesst den Entwurf stehen; er
  // verschwindet erst, wenn eine Nachricht wirklich abgeschickt ist. Seit
  // 10.7 zaehlt jede eigene Nachricht in der Unterhaltung, nicht nur eine dem
  // Entwurf aehnliche — erkannt beim Senden selbst oder am Verlauf (eigene
  // Nachricht *nach* dem Entwurf). „Verwerfen" blendet ihn lokal aus. Der
  // Vermerk steht im GM-Speicher; in ClickUp geht nur der Tag „ki-entwurf" ab.
  //
  // Nicht in der Notiz-Leiste — dort wird er herausgefiltert.
  const KI_KOPF = /^KI-Antwort\b/;
  const KI_ERLEDIGT = 'ki:erledigt:v1';     // { [kommentarId]: { art, wann } }
  const KI_EINGEFUEGT = 'ki:eingefuegt:v1'; // { [kommentarId]: wann }
  const KI_FRISCH = 60000;                  // so lange gilt ein geladener Stand

  const istKiKommentar = (k) => KI_KOPF.test(String((k && k.text) || '').trim());

  // Der Tag „ki-entwurf" (10.6/10.7). Die Nachfass-Sitzung setzt ihn beim
  // Posten eines Entwurfs; Josia filtert in ClickUp danach („Nachricht
  // kontrollieren und senden"). Das Skript nimmt ihn ab, sobald Josia in der
  // Unterhaltung dieses Tasks *irgendeine* Nachricht abschickt — ob den
  // Entwurf, eine Abwandlung oder einen eigenen Text (10.7; 10.6 verlangte
  // noch einen eingefuegten, aehnlichen Text und liess eigene Texte stehen).
  // Nicht beim Einfuegen allein, nicht beim naechsten Export (beides von ihm
  // abgelehnt, 30.11.2026). Ausserdem beim Verwerfen.
  //
  // Zwei Wege: beim Senden selbst (Enter / „Senden") und als Rueckfall beim
  // Oeffnen der Unterhaltung, wenn im Verlauf eine eigene Nachricht *nach*
  // dem Entwurf steht — etwa nach einem Neuladen oder vom Handy gesendet.
  const KI_TAG = 'ki-entwurf';
  // Je Unterhaltung der zuletzt eingefuegte Entwurf: { tid, taskId, id, text }.
  // Seit 11.3 je Kennung: Das Einfuegen beim Oeffnen (kiAutoTakt) fuellt
  // nacheinander mehrere Unterhaltungen, und Instagram behaelt den
  // ungesendeten Text je Unterhaltung.
  const kiEinfuegungen = new Map();
  const kiTagLaeuft = new Set();

  const kiHatTag = (task) => !!task && (task.tags || []).includes(KI_TAG);

  // Der Tag „manuell-entscheiden" (11.7). Die Nachfass-Sitzung setzt ihn bei
  // Faellen, in denen sie keinen Entwurf schreibt und Josia selbst entscheidet;
  // dazu legt sie einen Log-Eintrag als Kommentar ab. Bis 11.6 nahm nur Josia
  // ihn von Hand ab. Josia am 10.12.2026: Hat er geantwortet, soll er
  // automatisch weg. Also dieselben Wege wie bei „ki-entwurf": beim Senden
  // (instagram.com und Business Suite) und als Rueckfall, wenn im Verlauf eine
  // eigene Nachricht *nach* dem neuesten Log-Eintrag bzw. Entwurf steht.
  // Nicht beim Verwerfen eines Entwurfs — das ist keine Antwort.
  const TAG_MANUELL = 'manuell-entscheiden';
  const hatManuell = (task) => !!task && (task.tags || []).includes(TAG_MANUELL);

  // Nach einem Fehler nicht alle drei Sekunden neu versuchen (und melden).
  const kiTagFehler = new Map();   // taskId -> Zeitpunkt des Fehlers
  const KI_TAG_PAUSE = 300000;

  // Gibt ein Promise zurueck: true = abgenommen. Mit leise=true keine
  // Meldung je Task (Sammellauf, 10.8 — dort kommt eine Zusammenfassung).
  const kiTagAbnehmen = (taskId, warum, leise) => tagAbnehmen(taskId, KI_TAG, warum, leise);
  const manuellAbnehmen = (taskId, warum, leise) => tagAbnehmen(taskId, TAG_MANUELL, warum, leise);

  // Seit 11.7 fuer beide Tags; vorher hiess sie kiTagAbnehmen und kannte nur
  // „ki-entwurf". Sperre und Fehlerpause gelten je Task *und* Tag.
  function tagAbnehmen(taskId, name, warum, leise) {
    const schluessel = taskId + '|' + name;
    if (!taskId || kiTagLaeuft.has(schluessel)) return Promise.resolve(false);
    if (Date.now() - (kiTagFehler.get(schluessel) || 0) < KI_TAG_PAUSE) return Promise.resolve(false);
    kiTagLaeuft.add(schluessel);
    // Seit 11.4 direkt per DELETE und danach nachgelesen. cuTagSetzen() hat
    // Fehler ohne „wiederholbar"/„blockierend" (etwa 400 oder 404) still als
    // „war gar nicht dran" verbucht — dann stand „entfernt" da, obwohl der Tag
    // blieb. Jetzt erscheint jeder Fehler als Meldung, und haengt der Tag nach
    // dem DELETE noch am Task, ebenfalls.
    const pfad = '/task/' + encodeURIComponent(taskId);
    const hatTag = (t) => ((t && t.tags) || []).some((x) => String((x && x.name) || '').toLowerCase() === name);
    // Fehlt der Tag im lokalen Stand (der nur alle zwei Minuten erneuert
    // wird), erst bei ClickUp nachsehen — kein DELETE und keine Meldung, wenn
    // er dort auch nicht haengt.
    const lokal = alleTasks().some((x) => x.taskId === taskId && (x.tags || []).includes(name));
    const vorher = lokal ? Promise.resolve(true) : cuRequest('GET', pfad).then(hatTag);
    return vorher
      .then((dran) => {
        if (!dran) return 'nicht dran';
        return cuRequest('DELETE', pfad + '/tag/' + encodeURIComponent(name)).then(() => cuRequest('GET', pfad));
      })
      .then((t) => {
        if (t === 'nicht dran') return false;
        if (hatTag(t)) throw new Error('ClickUp hat den Tag nach dem Löschen noch am Task.');
        for (const x of alleTasks()) {
          if (x.taskId === taskId && Array.isArray(x.tags)) x.tags = x.tags.filter((y) => y !== name);
        }
        if (!leise) toast('Tag „' + name + '" entfernt (' + warum + ').');
        return true;
      })
      .catch((e) => {
        kiTagFehler.set(schluessel, Date.now());
        if (!leise) toast('Tag „' + name + '" konnte nicht entfernt werden: ' + e.message);
        return false;
      })
      .finally(() => kiTagLaeuft.delete(schluessel));
  }

  // Sammellauf (10.8): Josia oeffnet keine Unterhaltungen von Hand. Nach
  // „Fällige Verläufe holen" (Meta-API und/oder Tab-Lauf) steht der Verlauf im
  // Korb. Fuer jeden Task mit dem Tag gilt dieselbe Regel wie beim Oeffnen:
  // eine eigene Nachricht nach dem neuesten Entwurf nimmt den Tag ab.
  async function kiTagsAusKorb() {
    const korb = korbLaden();
    const letzteEigene = new Map();   // taskId -> juengste eigene Nachricht
    for (const u of Object.values(korb)) {
      if (!u || !u.taskId) continue;
      for (const n of Object.values(u.nachrichten || {})) {
        if (n && n.von === 'ich' && n.zeit > (letzteEigene.get(u.taskId) || 0)) letzteEigene.set(u.taskId, n.zeit);
      }
    }
    let ab = 0;
    for (const t of alleTasks()) {
      if (t.leiche || !(kiHatTag(t) || hatManuell(t)) || !letzteEigene.has(t.taskId)) continue;
      let kommentare;
      try { kommentare = await koKommentareLaden(t.taskId); } catch { continue; }
      kiMerken(t.taskId, kommentare);
      const neuester = (kiCache[t.taskId].entwuerfe || [])[0];
      const eigen = letzteEigene.get(t.taskId);
      if (kiHatTag(t) && neuester && eigen > neuester.wann) {
        kiErledigen(neuester.id, 'gesendet');
        if (await kiTagAbnehmen(t.taskId, 'Nachricht gesendet', true)) ab += 1;
      }
      // manuell-entscheiden (11.7): eigene Nachricht nach dem neuesten
      // Log-Eintrag bzw. Entwurf der Nachfass-Sitzung.
      const seit = kiCache[t.taskId].bezugManuell;
      if (hatManuell(t) && seit && eigen > seit) {
        if (await manuellAbnehmen(t.taskId, 'Nachricht gesendet', true)) ab += 1;
      }
      await pause(300);
    }
    return ab;
  }

  // Wird beim Druecken von Enter im Nachrichtenfeld oder beim Klick auf
  // „Senden" aufgerufen — *bevor* Instagram das Feld leert. Was im Feld
  // steht, spielt keine Rolle, nur dass etwas drinsteht.
  //
  // Seit 11.4 auch in der Business Suite (normal und Partner-Nachrichten).
  // Bis dahin lief alles ueber kiTaskJetzt(), das nur instagram.com kennt —
  // wer dort sendete, behielt den Tag. Dort gibt es weder Vorlagen-Menue noch
  // Einfuegen, also nur Tag und Vermerk, keine gesendete Fassung.
  function kiSendenErkannt() {
    const feld = vlFeld();
    const text = feld ? String(feld.innerText || feld.textContent || '') : '';
    if (!text.trim()) return;
    if (!isIG()) {
      const t = kiTaskBS();
      if (!t) return;
      const offen = kiOffen(t.taskId);
      if (offen) kiErledigen(offen.id, 'gesendet');
      if (kiHatTag(t) || offen) kiTagAbnehmen(t.taskId, 'Nachricht gesendet');
      if (hatManuell(t)) manuellAbnehmen(t.taskId, 'Nachricht gesendet');
      return;
    }
    const m = IG_OFFEN.exec(location.pathname);
    if (!m) return;
    const e = kiEinfuegungen.get(m[2]) || null;
    kiEinfuegungen.delete(m[2]);
    const task = kiTaskJetzt();
    if (!task) return;
    // Der offene Entwurf ist damit erledigt — er steht nicht mehr unter Vorlagen.
    const d = kiOffen(task.taskId);
    const eingefuegt = e && e.tid === m[2] && e.taskId === task.taskId && e.id ? e : null;
    if (d) kiErledigen(d.id, 'gesendet');
    else if (eingefuegt) kiErledigen(eingefuegt.id, 'gesendet');
    // Auch wenn der Tag im lokalen Stand (noch) fehlt, aber ein Entwurf offen
    // oder eingefuegt war: Der Stand wird nur alle zwei Minuten erneuert.
    if (kiHatTag(task) || d || eingefuegt) kiTagAbnehmen(task.taskId, 'Nachricht gesendet');
    if (hatManuell(task)) manuellAbnehmen(task.taskId, 'Nachricht gesendet');
    // Ein eingefuegter Entwurf wurde abgeschickt — so, wie er jetzt im Feld
    // steht, also mit Josias Aenderungen. Das haengt als Antwort am
    // KI-Kommentar, damit die Nachfass-Sitzung aus den Aenderungen lernt (11.0).
    if (eingefuegt) kiFassungSichern(eingefuegt.id, kiFassungText(eingefuegt.text, text));
  }

  // Die gesendete Fassung als Antwort im Thread des KI-Kommentars (11.0).
  // Format mit der Nachfass-Sitzung abgestimmt (02.12.2026), docs/entwicklung.md 9g:
  //
  //   Gesendete Fassung · 2026-12-02T11:04:00.000Z · geändert
  //   ---
  //   <der gesendete Text>
  //
  // „unverändert", wenn der Text nach Leerraum-Normalisierung dem Entwurf
  // entspricht. Nur Josias eigener Text, nichts vom Gegenueber; Steuer-ID und
  // IBAN wie im Korb ersetzt. Je Entwurf hoechstens einmal.
  const KI_FASSUNG = 'ki:fassung:v1';   // { [kommentarId]: wann }
  const kiNorm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const kiFassungText = (entwurf, gesendet) => (wann) =>
    'Gesendete Fassung · ' + new Date(wann).toISOString() + ' · '
    + (kiNorm(entwurf) === kiNorm(gesendet) ? 'unverändert' : 'geändert')
    + '\n---\n' + sammelText(String(gesendet || '').replace(/\r/g, '').trim());

  function kiFassungSichern(kommentarId, textVon) {
    const schon = GM_getValue(KI_FASSUNG, {}) || {};
    if (schon[kommentarId]) return Promise.resolve(false);
    const wann = Date.now();
    schon[kommentarId] = wann;
    GM_setValue(KI_FASSUNG, schon);
    return cuRequest('POST', '/comment/' + encodeURIComponent(kommentarId) + '/reply',
      { comment_text: textVon(wann), notify_all: false })
      .then(() => true)
      .catch((err) => {
        const n = GM_getValue(KI_FASSUNG, {}) || {};
        delete n[kommentarId];
        GM_setValue(KI_FASSUNG, n);
        toast('Gesendete Fassung konnte nicht in ClickUp abgelegt werden: ' + err.message);
        return false;
      });
  }

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    const t = ev.target;
    if (t && t.closest && t.closest('div[role="textbox"]')) kiSendenErkannt();
  }, true);
  document.addEventListener('click', (ev) => {
    const t = ev.target;
    const b = t && t.closest && t.closest('[role="button"], button');
    if (!b || b.closest('.igfu-vl-panel')) return;
    const name = String(b.getAttribute('aria-label') || b.textContent || '').trim();
    if (/^(send|senden)$/i.test(name)) kiSendenErkannt();
  }, true);

  // Zerlegt einen Kommentar. Ohne die Trennzeile „---" ist es kein
  // verwertbarer Entwurf: dann waere unklar, was eingefuegt werden soll, und
  // die Begruendung landete in der Nachricht.
  function kiZerlegen(k) {
    const zeilen = String(k.text || '').replace(/\r/g, '').split('\n');
    const trenner = zeilen.findIndex((z) => z.trim() === '---');
    if (trenner < 1) return null;
    const text = zeilen.slice(trenner + 1).join('\n').trim();
    if (!text) return null;
    const kopf = zeilen.slice(0, trenner).map((z) => z.trim()).filter(Boolean);
    return { id: k.id, wann: k.wann, kopf: kopf[0], begruendung: kopf.slice(1), text };
  }

  const kiCache = {};   // taskId -> { stand, entwuerfe: [...] }
  const kiLaedt = new Set();

  // Log-Eintraege der Nachfass-Sitzung beginnen mit „Log " (Briefing 8.1).
  const KI_LOG = /^Log\b/;
  function kiMerken(taskId, kommentare) {
    const nachfass = (kommentare || [])
      .filter((k) => KI_LOG.test(String(k.text || '').trim()) || istKiKommentar(k))
      .map((k) => Number(k.wann) || 0);
    kiCache[taskId] = {
      stand: Date.now(),
      bezugManuell: nachfass.length ? Math.max(...nachfass) : 0,
      entwuerfe: (kommentare || []).filter(istKiKommentar).map(kiZerlegen).filter(Boolean)
        .sort((a, b) => b.wann - a.wann),
    };
  }

  async function kiLaden(taskId) {
    if (!taskId || kiLaedt.has(taskId)) return;
    const c = kiCache[taskId];
    if (c && Date.now() - c.stand < KI_FRISCH) return;
    kiLaedt.add(taskId);
    try { kiMerken(taskId, await koKommentareLaden(taskId)); } catch { /* bleibt beim alten Stand */ }
    finally { kiLaedt.delete(taskId); }
  }

  const kiErledigt = () => GM_getValue(KI_ERLEDIGT, {}) || {};
  function kiErledigen(id, art) {
    const e = kiErledigt();
    e[id] = { art, wann: Date.now() };
    GM_setValue(KI_ERLEDIGT, e);
  }

  // Der neueste offene Entwurf zum Task.
  function kiOffen(taskId) {
    const c = kiCache[taskId];
    if (!c) return null;
    const e = kiErledigt();
    return c.entwuerfe.find((x) => !e[x.id]) || null;
  }

  // Der Task zur offenen Unterhaltung — derselbe Weg wie beim Sammler.
  function kiTaskJetzt() {
    if (!isIG()) return null;
    const m = IG_OFFEN.exec(location.pathname);
    if (!m) return null;
    const f = sammlerTask(m[2]);
    return f && f.task && !f.task.leiche ? f.task : null;
  }

  // Der Task zur offenen Unterhaltung in der Business Suite (11.4), nur fuer
  // das Senden: erst die Kennung aus der Adresse (selected_item_id), sonst der
  // Handle aus der Kontaktkarte — aber nur, wenn genau ein Task ihn traegt.
  function kiTaskBS() {
    if (isIG() || !isInbox()) return null;
    const tid = offenerThread();
    const direkt = tid && cuTasks[tid];
    if (direkt && !direkt.leiche) return direkt;
    const h = String(handleAusKarte() || '').toLowerCase();
    if (!h) return null;
    const treffer = alleTasks().filter((x) => !x.leiche && String(handleVonTask(x) || '').toLowerCase() === h);
    return treffer.length === 1 ? treffer[0] : null;
  }

  // Ist seit dem Entwurf etwas abgeschickt worden? Gelesen wird der sichtbare
  // Verlauf, genau wie beim Sammler. Seit 10.7 zaehlt jede eigene Nachricht
  // nach dem Entwurf, egal mit welchem Inhalt: Josia hat sich dann gekuemmert,
  // der Entwurf ist ueberholt und der Tag geht ab.
  function kiGesendetPruefen() {
    const task = kiTaskJetzt();
    if (!task) return;
    kiLaden(task.taskId);
    const d = kiOffen(task.taskId);
    // Auch ohne offenen Entwurf (hier schon erledigt), wenn der Tag noch dran
    // ist: dann zaehlt der neueste Entwurf zum Task.
    const c = kiCache[task.taskId];
    const bezug = d || (kiHatTag(task) && c && c.entwuerfe[0]) || null;
    // manuell-entscheiden (11.7): Bezug ist der neueste Log-Eintrag bzw.
    // Entwurf. Ohne den gibt es keinen Rueckfall, nur das Senden selbst.
    const seitManuell = (hatManuell(task) && c && c.bezugManuell) || 0;
    if (!bezug && !seitManuell) return;
    const selbst = eigenerHandle().toLowerCase();
    const selbstFbid = String(GM_getValue(IG_SELBST_FBID, '') || '');
    const eigene = igNachrichtenLesen()
      .filter((n) => (n.von && selbst && n.von === selbst) || (!n.von && selbstFbid && n.fbid === selbstFbid));
    const juengste = Math.max(0, ...eigene.map((n) => n.zeit || 0));
    if (seitManuell && juengste > seitManuell) manuellAbnehmen(task.taskId, 'Nachricht gesendet');
    if (!bezug || !(juengste > bezug.wann)) return;
    if (d) {
      kiErledigen(d.id, 'gesendet');
      toast('Seit der KI-Antwort hast du geschrieben — sie steht nicht mehr unter Vorlagen.');
    }
    if (kiHatTag(task)) kiTagAbnehmen(task.taskId, 'Nachricht gesendet');
  }

  // Der Eintrag ganz oben im Vorlagen-Menue.
  function kiEintrag(panel, filter) {
    const task = kiTaskJetzt();
    if (!task) return null;
    const d = kiOffen(task.taskId);
    if (!d) {
      // Noch nicht geladen: nachholen und das Menue danach neu zeichnen.
      if (!kiCache[task.taskId]) {
        kiLaden(task.taskId).then(() => { if (vlOffen === panel && kiOffen(task.taskId)) vlListe(panel, filter); });
      }
      return null;
    }
    const box = el('div', 'igfu-vl-eintrag igfu-ki');
    const mitte = el('div', 'igfu-vl-text');
    const kopfzeile = el('div', 'igfu-vl-titel igfu-ki-titel', 'Nachfass-Entwurf');
    kopfzeile.appendChild(el('span', 'igfu-ki-badge', 'KI-Antwort'));
    mitte.appendChild(kopfzeile);
    const eingefuegt = (GM_getValue(KI_EINGEFUEGT, {}) || {})[d.id];
    const info = [d.kopf.replace(KI_KOPF, '').replace(/^\s*·\s*/, '')];
    if (eingefuegt) info.push('eingefügt ' + koZeitpunkt(eingefuegt) + ', noch nicht gesendet');
    mitte.appendChild(el('div', 'igfu-ki-info', info.filter(Boolean).join(' · ')));
    for (const z of d.begruendung) mitte.appendChild(el('div', 'igfu-ki-info' + (/^⚠/.test(z) ? ' igfu-ki-warnung' : ''), z));
    mitte.appendChild(el('div', 'igfu-vl-vorschau', vlVorschau(d.text)));
    mitte.addEventListener('click', () => {
      const e = GM_getValue(KI_EINGEFUEGT, {}) || {};
      e[d.id] = Date.now();
      GM_setValue(KI_EINGEFUEGT, e);
      const m = IG_OFFEN.exec(location.pathname);
      if (m) kiEinfuegungen.set(m[2], { tid: m[2], taskId: task.taskId, id: d.id, text: d.text });
      vlSchliessen();
      vlEinsetzen(d.text);
    });
    const weg = el('button', 'igfu-link', 'Verwerfen');
    weg.title = 'Blendet den Entwurf hier aus. In ClickUp bleibt er stehen.';
    weg.addEventListener('click', (e) => {
      e.stopPropagation();
      kiErledigen(d.id, 'verworfen');
      for (const [tid, x] of kiEinfuegungen) if (x.id === d.id) kiEinfuegungen.delete(tid);
      kiTagAbnehmen(task.taskId, 'KI-Antwort verworfen');
      vlListe(panel, filter);
    });
    box.append(mitte, weg);
    return box;
  }

  // ---- KI-Entwurf beim Oeffnen gleich ins Feld (11.3) ----
  //
  // Josia am 02.12.2026: Oeffnet er eine Unterhaltung mit offenem KI-Entwurf,
  // steht der Text schon im Nachrichtenfeld — er muss nur noch pruefen und
  // senden. Zusaetzlich zum Eintrag im Vorlagen-Menue, gleicher Einfuege-Weg
  // (vlEinsetzen). Gesendet wird nie vom Skript.
  //
  // Regeln:
  //   - nur ins *leere* Feld; vorhandener Text bleibt unangetastet
  //   - je Unterhaltung und Entwurfsfassung (Kommentar) hoechstens einmal —
  //     loescht Josia den Text, kommt er nicht wieder
  //   - nicht, wenn der Entwurf schon per Menue eingefuegt war
  //   - nicht in Unterhaltungen, die der Tab-Lauf (auch der Tageslauf) in
  //     *diesem* Tab geoeffnet hat — sonst bleiben ueberall Entwuerfe in
  //     Instagram stehen. Seit 11.8 nur noch der Lauf dieses Tabs (laufHier):
  //     Seit 11.5 arbeitet nur der startende Tab den Lauf ab, „aktiv" steht
  //     aber im gemeinsamen GM-Speicher. 11.3 bis 11.7 sperrten deshalb in
  //     Josias Arbeits-Tab jede Unterhaltung, solange irgendwo ein Lauf lief
  //     oder ein abgebrochener Lauf als aktiv stehen blieb, ebenso waehrend
  //     des Meta-Abrufs („Fällige Verläufe holen") und eines Durchlaufs, die
  //     gar keine Unterhaltung oeffnen. Das war der Grund, warum der Entwurf
  //     oft nicht im Feld stand.
  //   - erst wenn der Verlauf sichtbar ist und kiGesendetPruefen gelaufen ist,
  //     damit ein schon beantworteter Entwurf nicht mehr eingefuegt wird
  // Der Vermerk und der Tag „ki-entwurf" bleiben bis zum Senden (wie beim
  // Menue); die gesendete Fassung wird wie bisher mit dem Entwurf verglichen.
  const KI_AUTO = 'ki:auto:v1';    // { [kommentarId + '|' + tid]: wann }
  const KI_AUTO_RUHE = 2500;       // so lange muss die Unterhaltung offen sein
  const kiAutoGesperrt = new Set();   // Kennungen, die ein Lauf geoeffnet hat
  let kiAutoTid = '';
  let kiAutoSeit = 0;
  let kiAutoLaeuft = false;
  {
    // Die Seite wurde vom Lauf aufgerufen (er navigiert mit Neuladen).
    const l = laufStand();
    const m = IG_OFFEN.exec(location.pathname);
    if (l && l.aktiv && laufHier(l) && m) kiAutoGesperrt.add(m[2]);
  }

  const kiFeldLeer = (feld) => !String(feld.innerText || feld.textContent || '').trim();

  // Der Senden-Knopf neben dem Feld. Instagram zeigt ihn erst, wenn Text drinsteht.
  function kiSendenKnopf() {
    let bereich = vlZeile();
    for (let i = 0; i < 3 && bereich && bereich.parentElement; i++) bereich = bereich.parentElement;
    if (!bereich) return null;
    for (const b of bereich.querySelectorAll('[role="button"], button')) {
      if (b.closest('.igfu-vl-panel, .igfu-vl-knopf')) continue;
      const name = String(b.getAttribute('aria-label') || b.textContent || '').trim();
      if (/^(send|senden)$/i.test(name)) return b;
    }
    return null;
  }
  const kiKnopfAktiv = (b) => !!b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled;

  function kiAutoTakt() {
    if (kiAutoLaeuft || !isIG()) return;
    const m = IG_OFFEN.exec(location.pathname);
    const tid = m ? m[2] : '';
    if (tid !== kiAutoTid) { kiAutoTid = tid; kiAutoSeit = Date.now(); }
    if (!tid) return;
    const l = laufStand();
    if ((l && l.aktiv && laufHier(l)) || laufUnterwegs) { kiAutoGesperrt.add(tid); return; }
    if (kiAutoGesperrt.has(tid) || document.visibilityState !== 'visible') return;
    if (Date.now() - kiAutoSeit < KI_AUTO_RUHE) return;
    const task = kiTaskJetzt();
    if (!task) return;
    let d = kiOffen(task.taskId);
    if (!d) { if (!kiCache[task.taskId]) kiLaden(task.taskId); return; }
    const schluessel = d.id + '|' + tid;
    const auto = GM_getValue(KI_AUTO, {}) || {};
    if (auto[schluessel] || (GM_getValue(KI_EINGEFUEGT, {}) || {})[d.id]) return;
    const feld = vlFeld();
    if (!feld || !kiFeldLeer(feld)) return;
    // Erst wenn der Verlauf da ist: eine eigene Nachricht nach dem Entwurf
    // erledigt ihn (kiGesendetPruefen), dann wird nichts eingefuegt.
    if (!igNachrichtenLesen().length) return;
    kiGesendetPruefen();
    d = kiOffen(task.taskId);
    if (!d || d.id + '|' + tid !== schluessel) return;
    // Vor dem Einfuegen vermerken: auch wenn es scheitert oder Josia den Text
    // gleich wieder loescht, kommt er in dieser Unterhaltung nicht noch einmal.
    auto[schluessel] = Date.now();
    GM_setValue(KI_AUTO, auto);
    const e = GM_getValue(KI_EINGEFUEGT, {}) || {};
    e[d.id] = Date.now();
    GM_setValue(KI_EINGEFUEGT, e);
    kiEinfuegungen.set(tid, { tid, taskId: task.taskId, id: d.id, text: d.text });
    kiAutoLaeuft = true;
    vlEinsetzen(d.text);
    // Lexical uebernimmt das Einfuegen asynchron — kurz warten, dann pruefen.
    setTimeout(() => {
      kiAutoLaeuft = false;
      const f = vlFeld();
      if (!f || kiFeldLeer(f)) {
        toast('KI-Entwurf konnte nicht eingefügt werden — über „⚡︎ Vorlagen" einfügen.');
        return;
      }
      toast(kiKnopfAktiv(kiSendenKnopf())
        ? 'KI-Entwurf eingefügt – prüfen und senden'
        : 'KI-Entwurf eingefügt – prüfen und senden (der Senden-Knopf ist noch nicht aktiv)');
    }, 800);
  }

  let scheduled = null;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = setTimeout(() => {
      scheduled = null;
      syncActive();
      if (isInbox()) { scanRows(); positionUI(); }
      if (isMarkt()) { scanMarkt(); scanInhalte(); }
    }, 250);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  setInterval(syncActive, 1500);
  // Alle zwei Minuten nachsehen, was in ClickUp passiert ist. cuAktualisieren
  // bremst sich selbst, haeufigere Aufrufe kosten also keine Anfragen.
  setInterval(() => { if (isInbox()) { cuAktualisieren(false); abarbeiten(); } }, 120000);
  // Die Kontaktkarte der geoeffneten Unterhaltung nebenbei auslesen. Kostet nichts
  // und fuellt die fehlenden Handles waehrend der normalen Arbeit nach.
  setInterval(karteAuslesen, 3000);
  // Der Nachfass-Sammler liest im selben Takt mit — nur bei Kandidaten.
  setInterval(sammlerTakt, SAMMLER_TAKT);
  // Der Tab-Lauf, wenn einer aktiv ist (10.3).
  setInterval(laufTakt, 1000);
  // KI-Antwort abgeschickt? Am Verlauf erkennen (10.4).
  setInterval(kiGesendetPruefen, 3000);
  // KI-Entwurf beim Oeffnen ins leere Feld (11.3).
  setInterval(kiAutoTakt, 1000);
  // Der Vorlagen-Knopf in der Verfassen-Zeile.
  setInterval(vlKnopfSetzen, 1500);
  // Die Leiste neben dem Namen und die Notizen am rechten Rand. Beide haengen
  // an der geoeffneten Unterhaltung; Instagram baut deren Kopf beim Wechsel
  // neu, deshalb im Takt statt einmalig.
  setInterval(() => { kopfLeisteSetzen(); koLeisteSetzen(); }, 1500);
  syncActive();
})();
