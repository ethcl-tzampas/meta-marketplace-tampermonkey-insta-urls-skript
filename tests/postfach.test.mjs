import { starte, warte, chip, klick, knopf, klickKnopf, beschreibungMit, macheThread, LISTE, SPACE, TAG, PAGE } from './harness.mjs';
import { readFileSync } from 'node:fs';

let fehlgeschlagen = 0, gelaufen = 0;
const pruefe = (name, bedingung, extra = '') => {
  gelaufen++;
  console.log((bedingung ? '  ok   ' : '  FEHL ') + name + (bedingung ? '' : '   → ' + extra));
  if (!bedingung) fehlgeschlagen++;
};
const gruppe = (t) => console.log('\n' + t);
const MIT_CLICKUP = { 'clickup:token:v1': 'pk_geheim_123', 'clickup:list:v1': LISTE };
// Die Status der Liste „Affiliate CRM", wie ClickUp sie am 13.11.2026 wirklich
// liefert — samt Typ. Der Vorgabesatz im Prüfstand ist absichtlich kurz und
// unsortiert; wo es auf die echten Stufen ankommt, gehört dieser hierhin.
// Bemerkenswert: `beendet` ist Typ „closed", die anderen drei Endstatus sind
// Typ „done". Ohne `include_closed=true` fiele `beendet` aus der Abfrage.
const ECHTE_STATI = [
  { status: 'recherchiert', color: '#656f7d', orderindex: 0, type: 'open' },
  { status: 'angeschrieben', color: '#87909e', orderindex: 1, type: 'custom' },
  { status: 'kommunikation', color: '#5f55ee', orderindex: 2, type: 'custom' },
  { status: 'zugesagt', color: '#30a46c', orderindex: 3, type: 'custom' },
  { status: 'ongeboardet', color: '#b660e0', orderindex: 4, type: 'custom' },
  { status: 'erste ware versendet', color: '#b660e0', orderindex: 5, type: 'custom' },
  { status: 'erster content', color: '#008844', orderindex: 6, type: 'custom' },
  { status: 'hat sales', color: '#e16b16', orderindex: 7, type: 'custom' },
  { status: 'abgesagt', color: '#e5484d', orderindex: 8, type: 'done' },
  { status: 'ignore', color: '#e5484d', orderindex: 9, type: 'done' },
  { status: 'keine antwort', color: '#8d8d8d', orderindex: 10, type: 'done' },
  { status: 'beendet', color: '#008844', orderindex: 11, type: 'closed' },
];
const angelegte = (a) => a.filter((x) => x.methode === 'POST' && /^\/list\/[^/]+\/task$/.test(x.pfad));
// Seit 9.5 gehen Markerwerte escaped nach ClickUp, damit ein Unterstrich dort
// als Zeichen und nicht als Kursivschrift ankommt. Pruefungen, denen es um den
// Wert geht und nicht um die Schreibweise, vergleichen durch diesen Filter.
const ohneEscape = (s) => String(s || '').replace(/\\([\\`*_{}\[\]()#+\-.!~>])/g, '$1');

gruppe('Ohne ClickUp bleibt alles wie vorher');
{
  const { doc, w, store, aufrufe } = await starte();
  pruefe('Knöpfe erscheinen an jeder Zeile', doc.querySelectorAll('.igfu-tag[data-kind="followup"]').length === 3);
  pruefe('CRM-Pille ist ausgeblendet', chip(doc, 0, 'crm').hidden === true);
  pruefe('Keine einzige Anfrage an ClickUp', aufrufe.length === 0, JSON.stringify(aufrufe));
  let zeileSahKlick = false;
  doc.querySelector('.row').addEventListener('click', () => { zeileSahKlick = true; });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 50);
  pruefe('Klick öffnet die Unterhaltung nicht', zeileSahKlick === false);
  pruefe('Follow-up landet im lokalen Speicher', !!store.get('igfu:v1').T1);
  pruefe('Zeile ist als Follow-up markiert', doc.querySelector('.row').hasAttribute('data-igfu-follow'));
}

gruppe('Außerhalb des Postfachs passiert nichts');
{
  const { doc, aufrufe } = await starte({ pfad: '/latest/home/', speicher: MIT_CLICKUP });
  pruefe('Keine Knöpfe', doc.querySelectorAll('.igfu-tag').length === 0);
  pruefe('Keine Anfrage an ClickUp', aufrufe.length === 0, JSON.stringify(aufrufe.map((a) => a.pfad)));
}

gruppe('Keine einzige Befüllung eines Custom Fields');
{
  const { w, doc, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 600);
  pruefe('Kein Aufruf auf einen Feld-Endpunkt', !aufrufe.some((a) => a.pfad.includes('/field')),
    JSON.stringify(aufrufe.map((a) => a.pfad)));
  pruefe('Kein custom_fields in der Nutzlast',
    !aufrufe.some((a) => a.data && Object.prototype.hasOwnProperty.call(a.data, 'custom_fields')));
}

gruppe('Status aus ClickUp erscheint in der Zeile');
{
  const { doc } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'verhandlung', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  const c = chip(doc, 0, 'crm');
  pruefe('Thread wird über die Beschreibung erkannt', c.textContent === 'verhandlung', c.textContent);
  pruefe('CRM-Pille trägt die Statusfarbe', c.style.background === 'rgb(182, 96, 224)', c.style.background);
  pruefe('Zeile ohne Task zeigt das Pluszeichen', chip(doc, 1, 'crm').textContent === 'CRM +');
  pruefe('Tag wird als Follow-up gelesen', doc.querySelectorAll('.row')[0].hasAttribute('data-igfu-follow'));
}

gruppe('Alte Tasks mit Custom Field werden weiter erkannt');
{
  const { doc } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'alt', name: 'Timo', status: 'zugesagt', farbe: '#30a46c', beschreibung: '',
              custom_fields: [{ id: 'f1', name: 'Thread-ID', value: 'T3' }] }],
  });
  pruefe('Rückfall auf das alte Feld greift', chip(doc, 2, 'crm').textContent === 'zugesagt',
    chip(doc, 2, 'crm').textContent);
}

gruppe('Follow-up-Klick legt Task an und setzt den Tag');
{
  const { doc, w, aufrufe, serverTasks } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 1, 'followup'));
  await warte(w, 600);
  const neu = angelegte(aufrufe);
  pruefe('Genau ein Task wurde angelegt', neu.length === 1, JSON.stringify(neu.map((n) => n.data.name)));
  pruefe('Task trägt den Anzeigenamen', neu[0] && neu[0].data.name === 'Rosina Bärtl');
  const b = neu[0] ? neu[0].data.markdown_description : '';
  pruefe('Markerzeile steht in der Beschreibung', /igfu-thread:\s*T2/.test(b), b);
  pruefe('Rücksprung-Link zeigt direkt auf die Unterhaltung',
    b.includes('selected_item_id=T2') && b.includes('thread_type=IG_MESSAGE'), b);
  pruefe('Tag wurde gesetzt', serverTasks[0] && serverTasks[0].tags.includes(TAG),
    JSON.stringify(serverTasks[0] && serverTasks[0].tags));
}

gruppe('Fehlender Tag wird einmalig im Space angelegt');
{
  const { doc, w, aufrufe, spaceTags } = await starte({ speicher: MIT_CLICKUP, tags: [] });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 600);
  pruefe('Tag existiert danach im Space', spaceTags.includes(TAG), JSON.stringify(spaceTags));
  klick(w, chip(doc, 1, 'followup'));
  await warte(w, 600);
  // Nur der Follow-up-Tag wird gezaehlt: „karteileiche" legt das Skript beim
  // Aktualisieren ebenfalls an, das gehoert hier nicht zur Frage.
  pruefe('Tag wird nur einmal angelegt',
    aufrufe.filter((a) => a.methode === 'POST' && /^\/space\/[^/]+\/tag$/.test(a.pfad)
      && a.data && a.data.tag && a.data.tag.name === TAG).length === 1);
}

gruppe('Follow-up abräumen entfernt den Tag');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: { ...MIT_CLICKUP, 'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '' } } },
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  pruefe('Startet als markiert', chip(doc, 0, 'followup').classList.contains('on'));
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 600);
  pruefe('Tag ist weg', !serverTasks[0].tags.includes(TAG), JSON.stringify(serverTasks[0].tags));
  pruefe('Kein neuer Task', angelegte(aufrufe).length === 0);
}

gruppe('Abräumen ohne Task legt keinen an');
{
  const { doc, w, aufrufe } = await starte({
    speicher: { ...MIT_CLICKUP, 'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '' } } },
  });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 600);
  pruefe('Kein Task wurde angelegt', angelegte(aufrufe).length === 0);
}

gruppe('CRM-Pille öffnet den vorhandenen Task');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'zugesagt', farbe: '#30a46c', beschreibung: beschreibungMit('T1') }],
  });
  klick(w, chip(doc, 0, 'crm'));
  await warte(w, 100);
  pruefe('Task wird in neuem Tab geöffnet', (w.__geoeffnet || [])[0] === 'https://app.clickup.com/t/a1');
}

gruppe('Netzwerkfehler: Änderung bleibt lokal und in der Warteschlange');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP, fehler: (m) => (m === 'POST' ? 'netz' : null) });
  klick(w, chip(doc, 2, 'followup'));
  await warte(w, 600);
  pruefe('Lokal ist die Markierung gesetzt', !!store.get('igfu:v1').T3);
  const q = store.get('clickup:queue:v1') || [];
  pruefe('Auftrag steht in der Warteschlange', q.length === 1 && q[0].tid === 'T3', JSON.stringify(q));
  pruefe('Der Versuch wurde gezählt', q[0] && q[0].versuche >= 1);
}

gruppe('Abgelehnter Token: nichts geht verloren');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP, fehler: () => 'token' });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 600);
  const q = store.get('clickup:queue:v1') || [];
  pruefe('Auftrag bleibt stehen', q.length === 1 && q[0].tid === 'T1', JSON.stringify(q));
  pruefe('Kein sinnloser Wiederholungszähler', q[0] && q[0].versuche === 0);
  pruefe('Lokale Markierung bleibt', !!store.get('igfu:v1').T1);
}

gruppe('Aussichtsloser Auftrag verstopft die Warteschlange nicht');
{
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    fehler: (m, p) => (m === 'POST' && /^\/list\/[^/]+\/task$/.test(p) ? 'ungueltig' : null),
  });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 700);
  pruefe('Auftrag wurde verworfen', (store.get('clickup:queue:v1') || []).length === 0);
  pruefe('Lokale Markierung bleibt trotzdem', !!store.get('igfu:v1').T1);
}

gruppe('Token bleibt im GM-Speicher');
{
  const { doc, w, store, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  pruefe('Nicht am window-Objekt',
    !Object.keys(w).some((k) => typeof w[k] === 'string' && w[k].includes('pk_geheim')));
  pruefe('Nicht im Seitentext', !doc.body.innerHTML.includes('pk_geheim'));
  pruefe('Nicht im Anfrageinhalt', !aufrufe.some((a) => JSON.stringify(a.data || '').includes('pk_geheim')));
  pruefe('Liegt im GM-Speicher', store.get('clickup:token:v1') === 'pk_geheim_123');
}

gruppe('Übernahme der lokalen Follow-ups');
{
  const lokal = {
    T1: { title: 'Mara Kell', flaggedAt: 1, due: '2026-10-08', note: 'Rate offen' },
    T2: { title: 'Rosina Bärtl', flaggedAt: 2, due: '', note: '' },
    T3: { title: 'Timo', flaggedAt: 3, due: '', note: '' },
  };
  const { doc, w, aufrufe, serverTasks } = await starte({
    speicher: { ...MIT_CLICKUP, 'igfu:v1': lokal },
    tasks: [{ id: 'vorhanden', name: 'Rosina Bärtl', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T2'), tags: [TAG] }],
  });
  await klickKnopf(w, doc, 'Lokale Follow-ups übernehmen');
  await warte(w, 1200);
  pruefe('Nur die zwei fehlenden werden angelegt', angelegte(aufrufe).length === 2,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data.name)));
  pruefe('Der vorhandene bleibt einmalig',
    serverTasks.filter((t) => /igfu-thread:\s*T2/.test(t.beschreibung)).length === 1);
  pruefe('Alle drei tragen den Tag', serverTasks.filter((t) => t.tags.includes(TAG)).length === 3,
    JSON.stringify(serverTasks.map((t) => [t.name, t.tags])));
  pruefe('Datum wird übertragen', aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.due_date));
  pruefe('Notiz wird Kommentar',
    aufrufe.some((a) => /\/comment$/.test(a.pfad) && a.data.comment_text === 'Rate offen'));
  const vorher = angelegte(aufrufe).length;
  await klickKnopf(w, doc, 'Lokale Follow-ups übernehmen');
  await warte(w, 1200);
  pruefe('Zweiter Durchlauf legt nichts doppelt an', angelegte(aufrufe).length === vorher,
    vorher + ' → ' + angelegte(aufrufe).length);
  pruefe('Insgesamt drei Unterhaltungen', serverTasks.length === 3, JSON.stringify(serverTasks.map((t) => t.name)));
}

gruppe('Fehlermeldungen nennen ClickUps eigenen Grund');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    fehler: (m, p) => (m === 'POST' && /^\/list\/[^/]+\/task$/.test(p) ? 'mitGrund' : null),
  });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 700);
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Der Grund steht in der Meldung',
    meldung.includes('Custom field usages exceeded for your plan'), meldung);
  pruefe('Der Statuscode steht auch drin', meldung.includes('400'), meldung);
}

gruppe('Ein Task ohne Tag löscht keine Markierung, die nie übertragen wurde');
{
  // Genau der Fall vom 29.09.2026: Klick auf die CRM-Pille legte einen Task an,
  // der Abgleich las den fehlenden Tag als "kein Follow-up" und loeschte lokal.
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '' } } },
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [] }],
  });
  pruefe('Markierung überlebt den ersten Abgleich', !!store.get('igfu:v1').T1);
  await klickKnopf(w, doc, 'Verbindung prüfen');
  await warte(w, 700);
  pruefe('Markierung überlebt auch den erzwungenen Abgleich', !!store.get('igfu:v1').T1,
    JSON.stringify(store.get('igfu:v1')));
  pruefe('Zeile bleibt markiert', doc.querySelectorAll('.row')[0].hasAttribute('data-igfu-follow'));
}

gruppe('Entfernt jemand den Tag in ClickUp, verschwindet die Markierung');
{
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP,
      'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '', inCu: true } } },
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [] }],
  });
  pruefe('Markierung ist weg', !store.get('igfu:v1').T1, JSON.stringify(store.get('igfu:v1')));
  pruefe('Zeile ist nicht mehr markiert', !doc.querySelectorAll('.row')[0].hasAttribute('data-igfu-follow'));
}

gruppe('Ein Klick auf die CRM-Pille lässt das Follow-up in Ruhe');
{
  const { doc, w, store, serverTasks } = await starte({
    speicher: { ...MIT_CLICKUP, 'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '' } } },
  });
  klick(w, chip(doc, 0, 'crm'));
  await warte(w, 600);
  pruefe('Task wurde angelegt', serverTasks.length === 1, JSON.stringify(serverTasks.map((t) => t.name)));
  await klickKnopf(w, doc, 'Verbindung prüfen');
  await warte(w, 700);
  pruefe('Markierung ist noch da', !!store.get('igfu:v1').T1, JSON.stringify(store.get('igfu:v1')));
}

gruppe('Nach der Übertragung ist die Markierung als übertragen vermerkt');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 700);
  const e = (store.get('igfu:v1') || {}).T1;
  pruefe('Merkmal inCu ist gesetzt', e && e.inCu === true, JSON.stringify(e));
}

gruppe('Handle aus der Vorschau landet im Task-Namen');
{
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 700);
  const neu = angelegte(aufrufe)[0];
  pruefe('Name ist „handle — Anzeigename"', neu && neu.data.name === 'marakell.runs — Mara Kell', neu && neu.data.name);
  pruefe('Status wird ausdrücklich gesetzt', neu && neu.data.status === 'angeschrieben', neu && neu.data.status);
  pruefe('Bild-ID steht in der Beschreibung',
    neu && /igfu-bild:\s*111111111/.test(neu.data.markdown_description), neu && neu.data.markdown_description);
  pruefe('Instagram-Link steht in der Beschreibung',
    neu && neu.data.markdown_description.includes('instagram.com/marakell.runs'));
}

gruppe('Großgeschriebener Vorname wird nicht als Handle genommen');
{
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 1, 'followup'));   // Rosina, Vorschau „Rosina: Hallo Josia"
  await warte(w, 700);
  const neu = angelegte(aufrufe)[0];
  pruefe('Name bleibt der Anzeigename', neu && neu.data.name === 'Rosina Bärtl', neu && neu.data.name);
  pruefe('Kein Handle in der Beschreibung', neu && !/Instagram: \[@/.test(neu.data.markdown_description));
}

gruppe('Ohne Handle bleibt es beim Anzeigenamen');
{
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  klick(w, chip(doc, 2, 'followup'));   // Timo, Vorschau „Du: …"
  await warte(w, 700);
  const neu = angelegte(aufrufe)[0];
  pruefe('Name ist nur der Anzeigename', neu && neu.data.name === 'Timo', neu && neu.data.name);
}

gruppe('Die Kontaktkarte schlägt die Vorschau und benennt um');
{
  const { w, serverTasks, aufrufe } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T1',
    speicher: MIT_CLICKUP,
    karte: { handle: 'die.echte.mara' },
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  await warte(w, 4000);   // der Kartenleser läuft alle drei Sekunden
  const umbenannt = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name);
  pruefe('Es wird umbenannt', umbenannt.length === 1, JSON.stringify(umbenannt.map((u) => u.data.name)));
  pruefe('Neuer Name nutzt das Handle aus der Karte',
    serverTasks[0].name === 'die.echte.mara — Mara Kell', serverTasks[0].name);
  pruefe('Kein zusätzlicher Task', angelegte(aufrufe).length === 0);
}

gruppe('Umbenennen legt keinen Task an');
{
  const { w, aufrufe } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T3',
    speicher: MIT_CLICKUP,
    karte: { handle: 'timo.unterwegs' },
  });
  await warte(w, 4000);
  pruefe('Kein Task entstanden', angelegte(aufrufe).length === 0, JSON.stringify(angelegte(aufrufe)));
  pruefe('Keine Umbenennung ins Leere', !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.name));
}

gruppe('Doppelter Task: der getaggte gewinnt');
{
  const { doc, store } = await starte({
    speicher: { ...MIT_CLICKUP,
      'igfu:v1': { T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '', inCu: true } } },
    tasks: [
      { id: 'mitTag', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e', beschreibung: beschreibungMit('T1'), tags: [TAG] },
      { id: 'ohneTag', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e', beschreibung: beschreibungMit('T1'), tags: [] },
    ],
  });
  pruefe('Markierung überlebt den Doppelgänger', !!store.get('igfu:v1').T1, JSON.stringify(store.get('igfu:v1')));
  pruefe('Zeile bleibt markiert', doc.querySelectorAll('.row')[0].hasAttribute('data-igfu-follow'));
}

gruppe('Zwei Übernahmen gleichzeitig legen nichts doppelt an');
{
  const lokal = {
    T1: { title: 'Mara Kell', flaggedAt: 1, due: '', note: '' },
    T2: { title: 'Rosina Bärtl', flaggedAt: 2, due: '', note: '' },
  };
  const { doc, w, aufrufe, serverTasks } = await starte({ speicher: { ...MIT_CLICKUP, 'igfu:v1': lokal } });
  const b = knopf(doc, 'Lokale Follow-ups übernehmen');
  klick(w, b);
  klick(w, b);      // sofort ein zweites Mal
  await warte(w, 1500);
  pruefe('Genau zwei Tasks', angelegte(aufrufe).length === 2,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data.name)));
  pruefe('Keine doppelten Unterhaltungen', serverTasks.length === 2);
}

const marktPille = (doc, handle) =>
  [...doc.querySelectorAll('.igfu-crm-pille')].find((p) => p.dataset.handle === handle);

gruppe('Marketplace: Creator erfassen');
{
  const { doc, w, aufrufe, serverTasks } = await starte({
    pfad: '/creator_marketing_hub/creator_discovery/',
    speicher: MIT_CLICKUP,
    markt: [{ handle: 'hey.mira', bild: '900000018' }, { handle: 'theveganvillage', bild: '900000084' }],
  });
  await warte(w, 600);
  pruefe('An jeder Karte eine Pille', doc.querySelectorAll('.igfu-crm-pille').length === 2,
    String(doc.querySelectorAll('.igfu-crm-pille').length));
  const p = marktPille(doc, 'hey.mira');
  pruefe('Pille lädt zum Erfassen ein', p && p.textContent === 'ins CRM +', p && p.textContent);
  klick(w, p);
  await warte(w, 600);
  const neu = angelegte(aufrufe)[0];
  pruefe('Genau ein Task', angelegte(aufrufe).length === 1);
  pruefe('Name ist das Handle', neu && neu.data.name === 'hey.mira', neu && neu.data.name);
  pruefe('Status ist recherchiert', neu && neu.data.status === 'recherchiert', neu && neu.data.status);
  pruefe('Bild-ID in der Beschreibung', neu && /igfu-bild:\s*900000018/.test(neu.data.markdown_description));
  pruefe('Noch keine Thread-Zeile', neu && !/igfu-thread:/.test(neu.data.markdown_description));
  pruefe('Pille zeigt danach den Status', p.textContent === 'recherchiert', p.textContent);
  pruefe('Die andere Karte bleibt unberührt', serverTasks.length === 1);
}

gruppe('Die eigene Pille wird nicht selbst zur Karte');
{
  const { doc, w } = await starte({
    pfad: '/creator_marketing_hub/creator_discovery/',
    speicher: MIT_CLICKUP,
    markt: [{ handle: 'hey.mira', bild: '900000018' }],
  });
  await warte(w, 600);
  const p = marktPille(doc, 'hey.mira');
  klick(w, p);
  await warte(w, 800);
  pruefe('Status steht auf der Pille', p.textContent === 'recherchiert', p.textContent);
  pruefe('Keine zweite Pille in der ersten', p.querySelectorAll('.igfu-crm-pille').length === 0);
  pruefe('Insgesamt nur eine Pille', doc.querySelectorAll('.igfu-crm-pille').length === 1,
    String(doc.querySelectorAll('.igfu-crm-pille').length));
  pruefe('Merkmal für das Marketplace-Skript ist gesetzt', p.getAttribute('data-igm-linked') === '1');
}

gruppe('Marketplace: schon erfasster Creator zeigt seinen Status');
{
  const { doc, w } = await starte({
    pfad: '/creator_marketing_hub/creator_discovery/',
    speicher: MIT_CLICKUP,
    markt: [{ handle: 'hey.mira', bild: '900000018' }],
    tasks: [{ id: 'm1', name: 'hey.mira', status: 'verhandlung', farbe: '#b660e0',
              beschreibung: 'igfu-bild: 900000018', tags: [] }],
  });
  await warte(w, 700);
  const p = marktPille(doc, 'hey.mira');
  pruefe('Status steht auf der Pille', p && p.textContent === 'verhandlung', p && p.textContent);
  klick(w, p);
  await warte(w, 300);
  pruefe('Klick öffnet den Task', (w.__geoeffnet || [])[0] === 'https://app.clickup.com/t/m1');
}

gruppe('Die Unterhaltung findet ihren Marketplace-Task über das Profilbild');
{
  // T1 traegt die Bild-ID 111111111, dazu gibt es schon einen erfassten Creator
  const { w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'm1', name: 'marakell.runs', status: 'recherchiert', farbe: '#656f7d',
              beschreibung: 'Instagram: @marakell.runs\n\nigfu-bild: 111111111', tags: [] }],
  });
  await warte(w, 1200);
  pruefe('Kein neuer Task', angelegte(aufrufe).length === 0, JSON.stringify(angelegte(aufrufe)));
  pruefe('Thread-Zeile wurde ergänzt', /igfu-thread:\s*T1/.test(serverTasks[0].beschreibung), serverTasks[0].beschreibung);
  pruefe('Handle in der Beschreibung blieb erhalten', /@marakell\.runs/.test(serverTasks[0].beschreibung));
  pruefe('Status steht jetzt auf angeschrieben', serverTasks[0].status === 'angeschrieben', serverTasks[0].status);
  pruefe('Name trägt Handle und Anzeigenamen',
    serverTasks[0].name === 'marakell.runs — Mara Kell', serverTasks[0].name);
}

gruppe('Ein bereits verbundener Task wird nicht nochmal verbunden');
{
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'm1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-bild: 111111111', tags: [] }],
  });
  await warte(w, 1200);
  pruefe('Kein neuer Task', angelegte(aufrufe).length === 0);
  pruefe('Keine zweite Verknüpfung', !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.markdown_description));
}

const MIT_UP = { ...MIT_CLICKUP, 'uppromote:token:v1': 'up_geheim_999' };
const PROG = 'TZAMPAS Affiliate Programm';
const AMBI = 'Ambassador Programm';

gruppe('UpPromote: bestätigte Affiliates werden ongeboardet');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [
      { id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T1'), tags: [TAG] },
      { id: 'a2', name: 'Rosina Bärtl', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T2'), tags: [TAG] },
    ],
    affiliates: [
      { first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'https://www.instagram.com/marakell.runs/' },
      { first_name: 'Fremd', last_name: 'Person', email: 'x@y.test', instagram: '@jemand.anders' },
    ],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1200);
  pruefe('Der passende Task wird ongeboardet', serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
  pruefe('Der Task ohne Handle bleibt unberührt', serverTasks[1].status === 'angeschrieben', serverTasks[1].status);
  pruefe('UpPromote wurde nach aktiven gefragt',
    aufrufe.some((a) => a.pfad.startsWith('UP/affiliates') && a.pfad.includes('status=active')));
  pruefe('Der UpPromote-Token steht in keiner Nutzlast',
    !aufrufe.some((a) => JSON.stringify(a.data || '').includes('up_geheim')));
}

gruppe('UpPromote: der Ambassador-Tag kommt auch an vorhandene Tasks');
{
  // Die 138 Datensaetze, die schon im CRM stehen, sieht der Import nie wieder.
  // Ihren Tag bekommen sie nur hier.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', program_name: AMBI }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Der Tag ist dran', serverTasks[0].tags.includes('ambassador'),
    JSON.stringify(serverTasks[0].tags));
}

gruppe('UpPromote: aus dem Affiliate-Programm kommt kein Tag');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', program_name: PROG }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Kein Tag gesetzt', !serverTasks[0].tags.includes('ambassador'),
    JSON.stringify(serverTasks[0].tags));
}

gruppe('UpPromote: ein vorhandener Ambassador-Tag wird nicht neu gesetzt');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: ['ambassador'] }],
    tags: [TAG, 'ambassador'],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', program_name: AMBI }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  const taggen = aufrufe.filter((a) => a.methode === 'POST' && /\/tag\/ambassador$/.test(a.pfad));
  pruefe('Keine Tag-Anfrage', taggen.length === 0, String(taggen.length));
}

gruppe('UpPromote: eine Karteileiche bleibt ohne Ambassador-Tag');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: ['karteileiche'] }],
    tags: [TAG, 'karteileiche'],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', program_name: AMBI }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Die Leiche bleibt in Ruhe', !serverTasks[0].tags.includes('ambassador'),
    JSON.stringify(serverTasks[0].tags));
}

gruppe('UpPromote: Sales heben den Status auf „hat sales"');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', approved_amount: '12.50' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1200);
  pruefe('Status ist „hat sales"', serverTasks[0].status === 'hat sales', serverTasks[0].status);
}

gruppe('UpPromote: ohne Umsatz bleibt es bei ongeboardet');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', denied_amount: '99.00' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1200);
  pruefe('Abgelehnte Provision zählt nicht als Sale',
    serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
}

gruppe('Die Leiter zieht keinen Task zurück');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [
      { id: 'a1', name: 'marakell.runs — Mara Kell', status: 'erste ware versendet', farbe: '#b660e0',
        beschreibung: beschreibungMit('T1') + '\nigfu-mail: a@b.test', tags: [TAG] },
      { id: 'a2', name: 'rosina_baertl — Rosina Bärtl', status: 'abgesagt', farbe: '#e5484d',
        beschreibung: beschreibungMit('T2') + '\nigfu-mail: c@b.test', tags: [TAG] },
    ],
    affiliates: [
      { first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' },
      { first_name: 'Rosina', last_name: 'Bäsch', email: 'c@b.test', instagram: 'rosina_baertl' },
    ],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1200);
  pruefe('„erste ware versendet" bleibt stehen',
    serverTasks[0].status === 'erste ware versendet', serverTasks[0].status);
  pruefe('„abgesagt" wird nicht angefasst',
    serverTasks[1].status === 'abgesagt', serverTasks[1].status);
  pruefe('Gar kein Statuswechsel übertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('UpPromote: die E-Mail wird als Brücke zu Shopify nachgetragen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'Mara@B.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Markerzeile steht in der Beschreibung',
    /igfu-mail:\s*mara@b\.test/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-80));
  pruefe('Der Thread-Marker bleibt erhalten',
    /igfu-thread:/.test(serverTasks[0].beschreibung || ''));
}

gruppe('Die Inhalte-Seite wird mit dem richtigen Konto geöffnet');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    pfad: '/latest/inbox/all/?asset_id=2222222222222222&business_id=1111111111111111&partnership_messages=true',
  });
  await klickKnopf(w, doc, 'Inhalte-Seite öffnen');
  const url = (w.__geoeffnet || [])[0] || '';
  pruefe('Business wird mitgegeben', /business_id=1111111111111111/.test(url), url);
  pruefe('Asset wird mitgegeben', /asset_id=2222222222222222/.test(url), url);
  pruefe('Seite wird als Asset vorausgewählt',
    /selected_business_page_id=2222222222222222/.test(url), url);
  pruefe('Nach Datum sortiert', /sort_index=upac_publish_time/.test(url), url);
}

gruppe('Fehlt das Konto in der Adresse, wird gewarnt');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP, pfad: '/latest/inbox/all/' });
  await klickKnopf(w, doc, 'Inhalte-Seite öffnen');
  await warte(w, 150);
  const url = (w.__geoeffnet || [])[0] || '';
  pruefe('Es wird trotzdem geöffnet', /ad_content/.test(url), url);
  pruefe('Kein fremdes Konto erfunden', !/business_id=/.test(url), url);
  const toastEl = doc.querySelector('#igfu-toast');
  pruefe('Hinweis auf das Konto erscheint',
    /Tzampas Food/.test((toastEl && toastEl.textContent) || ''),
    (toastEl && toastEl.textContent) || '');
}

gruppe('Eingesammelter Content hebt auf „erster content"');
{
  const { doc, w, serverTasks } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:content:v1': {
        'marakell.runs': { bereit: true, anfragen: false, stand: Date.now() },
        'rosina_baertl': { bereit: false, anfragen: true, stand: Date.now() },
      },
    },
    tasks: [
      { id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: beschreibungMit('T1'), tags: [TAG] },
      { id: 'a2', name: 'rosina_baertl — Rosina Bärtl', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T2'), tags: [TAG] },
    ],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('„Für Anzeige bereit" zählt',
    serverTasks[0].status === 'erster content', serverTasks[0].status);
  pruefe('„Handeln erforderlich" zählt auch',
    serverTasks[1].status === 'erster content', serverTasks[1].status);
}

gruppe('Content zieht niemanden von „hat sales" zurück');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:content:v1': { 'marakell.runs': { bereit: true, anfragen: false, stand: Date.now() } },
    },
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'hat sales', farbe: '#e16b16',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Status bleibt „hat sales"', serverTasks[0].status === 'hat sales', serverTasks[0].status);
  pruefe('Kein Statuswechsel übertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('Ohne eingesammelten Content passiert nichts');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Status unverändert', serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
}

gruppe('UpPromote: Handle wird aus allen Schreibweisen gelesen');
{
  const faelle = [
    ['https://www.instagram.com/marakell.runs/', 'volle URL'],
    ['@marakell.runs', 'mit At-Zeichen'],
    ['marakell.runs', 'nackt'],
  ];
  for (const [wert, name] of faelle) {
    const { doc, w, serverTasks } = await starte({
      speicher: MIT_UP,
      tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
                beschreibung: beschreibungMit('T1'), tags: [TAG] }],
      affiliates: [{ first_name: 'Mara', last_name: 'K', email: 'a@b.test', instagram: wert }],
    });
    await klickKnopf(w, doc, 'UpPromote abgleichen');
    await warte(w, 1000);
    pruefe('Erkennt ' + name, serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
  }
}

gruppe('UpPromote: Handle auch aus einem Anmeldefeld');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'K', email: 'a@b.test', instagram: '',
                   custom_fields: [{ name: 'Dein Instagram-Handle', value: 'marakell.runs' }] }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1000);
  pruefe('Anmeldefeld wird gelesen', serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
}

gruppe('UpPromote: bereits ongeboardet wird nicht erneut geschrieben');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'K', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1000);
  pruefe('Kein Statuswechsel', !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status));
}

gruppe('UpPromote: ohne Token passiert nichts');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 700);
  pruefe('Keine Anfrage an UpPromote', !aufrufe.some((a) => a.pfad.startsWith('UP/')));
  pruefe('Hinweis erscheint',
    (doc.querySelector('#igfu-toast') || {}).textContent.includes('UpPromote-Token'),
    (doc.querySelector('#igfu-toast') || {}).textContent);
}

const alsDatum = (ms) => ms ? new Date(Number(ms)).toISOString().slice(0, 10) : null;

gruppe('Fehlender Handle wird aus der Kontaktkarte geholt');
{
  // T3 = Timo. Weder Name noch Vorschautext geben einen Handle her, die
  // Kontaktkarte schon. Stufe 1: Unterhaltung öffnen, Karte lesen, nachtragen.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    karte: { handle: 'timo__47' },
  });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));   // Timo
  await warte(w, 2500);
  pruefe('Task trägt den Handle im Namen',
    serverTasks[0] && serverTasks[0].name === 'timo__47 — Timo',
    serverTasks[0] && serverTasks[0].name);
  pruefe('Markerzeile ist gesetzt',
    /igfu-handle:\s*timo__47/.test(ohneEscape((serverTasks[0] || {}).beschreibung)),
    ((serverTasks[0] || {}).beschreibung || '').slice(-80));
}

gruppe('Ohne Kontaktkarte wird der Task trotzdem angelegt');
{
  // Nichts blockieren: sonst wäre die Markierung nur noch lokal und für
  // Clea gar nicht sichtbar.
  const { doc, w, serverTasks } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));   // Timo, keine Karte vorhanden
  await warte(w, 1500);
  pruefe('Task existiert', serverTasks.length === 1, String(serverTasks.length));
  pruefe('Name bleibt vorerst ohne Handle',
    serverTasks[0] && serverTasks[0].name === 'Timo', serverTasks[0] && serverTasks[0].name);
}

gruppe('Ohne Kontaktkarte erscheint die Nachfrage');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));
  await warte(w, 6500);                 // Kartensuche läuft erst ab
  const frage = doc.querySelector('#igfu-frage');
  pruefe('Nachfrage ist da', !!frage);
  pruefe('Sie nennt den Namen', !!frage && /Timo/.test(frage.textContent || ''));
  pruefe('Sie lässt sich überspringen',
    !!frage && /Später nachtragen/.test(frage.textContent || ''));
}

gruppe('Das Panel listet Tasks ohne Handle zum Nachtragen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Timo', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T3'), tags: [TAG] }],
  });
  await warte(w, 900);
  const launcher = doc.querySelector('#igfu-launch');
  pruefe('Zähler an der Pille', /ohne Handle/.test((launcher && launcher.textContent) || ''),
    (launcher && launcher.textContent) || '');
  klick(w, launcher);
  await warte(w, 200);
  const panel = doc.querySelector('#igfu-panel');
  pruefe('Abschnitt im Panel',
    /Handles nachtragen/.test((panel && panel.textContent) || ''));
  const feld = [...doc.querySelectorAll('#igfu-panel input')].find((i) => i.placeholder === 'Handle');
  pruefe('Eingabefeld vorhanden', !!feld);
  if (feld) {
    feld.value = 'timo__47';
    const uebernehmen = [...doc.querySelectorAll('#igfu-panel button')]
      .find((b) => (b.textContent || '').trim() === 'Übernehmen');
    klick(w, uebernehmen);
    await warte(w, 1200);
    pruefe('Handle landet im Task',
      serverTasks[0].name === 'timo__47 — Timo', serverTasks[0].name);
  }
}

gruppe('Notizen aus UpPromote landen als Kommentar');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs',
                   internal_note: 'Will nur Reels machen', personal_detail: 'Läuft Ultratrails' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 2000);
  const kommentare = aufrufe.filter((a) => a.methode === 'POST' && /\/comment$/.test(a.pfad));
  pruefe('Genau ein Kommentar', kommentare.length === 1, String(kommentare.length));
  const text = kommentare[0] ? kommentare[0].data.comment_text : '';
  pruefe('Eure Notiz ist drin', /Notiz aus UpPromote:\nWill nur Reels machen/.test(text), text);
  pruefe('Angaben des Affiliates getrennt beschriftet',
    /Angaben des Affiliates:\nLäuft Ultratrails/.test(text), text);
  pruefe('Prüfsumme steht in der Beschreibung',
    /igfu-notiz:\s*\w+/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-60));
}

gruppe('Dieselbe Notiz kommt kein zweites Mal');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs',
                   internal_note: 'Will nur Reels machen' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 2000);
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 2000);
  const kommentare = aufrufe.filter((a) => a.methode === 'POST' && /\/comment$/.test(a.pfad));
  pruefe('Immer noch nur ein Kommentar', kommentare.length === 1, String(kommentare.length));
}

gruppe('Ohne Notiz passiert nichts');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 2000);
  pruefe('Kein Kommentar',
    !aufrufe.some((a) => a.methode === 'POST' && /\/comment$/.test(a.pfad)));
}

gruppe('Messenger-Unterhaltungen bekommen keine Pillen');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 600);
  const zeilen = doc.querySelectorAll('.row').length;
  const markiert = doc.querySelectorAll('[data-igfu-row]').length;
  pruefe('Vier Zeilen, aber nur drei mit Knöpfen',
    zeilen === 4 && markiert === 3, zeilen + ' Zeilen, ' + markiert + ' markiert');
}

gruppe('Der Link gilt für Partner-Nachrichten und normale DMs gleichermaßen');
{
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 600);
  klick(w, chip(doc, 1, 'followup'));   // Rosina
  await warte(w, 1200);
  const neu = aufrufe.find((a) => a.methode === 'POST' && a.data && a.data.markdown_description);
  const text = neu ? neu.data.markdown_description : '';
  pruefe('Thread steht im Link', /selected_item_id=T2/.test(text), text.slice(0, 120));
  pruefe('Kein partnership_messages mehr', !/partnership_messages/.test(text), text.slice(0, 120));
  pruefe('thread_type bleibt', /thread_type=IG_MESSAGE/.test(text));
}


gruppe('Import: erster Klick zählt nur');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    affiliates: [
      { first_name: 'Neu', last_name: 'Eins', email: 'n1@b.test', instagram: 'neu_eins', program_name: PROG },
      { first_name: 'Neu', last_name: 'Zwei', email: 'n2@b.test', instagram: 'neu_zwei', program_name: PROG },
    ],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  pruefe('Noch nichts angelegt', serverTasks.length === 0, String(serverTasks.length));
  const toastEl = doc.querySelector('#igfu-toast');
  pruefe('Zählung wird gemeldet', /2 neu/.test((toastEl && toastEl.textContent) || ''),
    (toastEl && toastEl.textContent) || '');
}

gruppe('Import: zweiter Klick legt an');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    affiliates: [
      { first_name: 'Neu', last_name: 'Eins', email: 'N1@B.test', instagram: 'neu_eins',
        program_name: PROG, approved_amount: '0' },
      { first_name: 'Mit', last_name: 'Sales', email: 'n2@b.test', instagram: 'neu_zwei',
        program_name: PROG, paid_amount: '42.00' },
    ],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 2500);
  pruefe('Zwei Tasks angelegt', serverTasks.length === 2, String(serverTasks.length));
  const eins = serverTasks.find((x) => /neu_eins/.test(x.name));
  const zwei = serverTasks.find((x) => /neu_zwei/.test(x.name));
  pruefe('Name ist handle — Name', eins && eins.name === 'neu_eins — Neu Eins', eins && eins.name);
  pruefe('Ohne Umsatz ongeboardet', eins && eins.status === 'ongeboardet', eins && eins.status);
  pruefe('Mit Umsatz hat sales', zwei && zwei.status === 'hat sales', zwei && zwei.status);
  pruefe('Handle als Marker', /igfu-handle:\s*neu_eins/.test(ohneEscape((eins || {}).beschreibung)));
  pruefe('E-Mail klein als Marker', /igfu-mail:\s*n1@b\.test/.test(ohneEscape((eins || {}).beschreibung)),
    ((eins || {}).beschreibung || '').slice(-70));
}

gruppe('Import: Vorhandene und fremde Programme bleiben aussen vor');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [
      { id: 'a1', name: 'neu_eins — Neu Eins', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: beschreibungMit('T1'), tags: [] },
      { id: 'a2', name: 'Jemand', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: beschreibungMit('T2') + '\nigfu-mail: n2@b.test', tags: [] },
    ],
    affiliates: [
      { first_name: 'Neu', last_name: 'Eins', email: 'n1@b.test', instagram: 'neu_eins', program_name: PROG },
      { first_name: 'Per', last_name: 'Mail', email: 'n2@b.test', instagram: 'per_mail', program_name: PROG },
      { first_name: 'Anderes', last_name: 'Programm', email: 'n3@b.test', instagram: 'woanders',
        program_name: 'Zweitprogramm' },
    ],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 2500);
  pruefe('Nichts Neues angelegt', serverTasks.length === 2, String(serverTasks.length));
}

gruppe('Import: das Ambassador-Programm kommt mit, die anderen nicht');
{
  // Seit 9.1 werden zwei Programme gelesen. Der Ambassador bringt seinen Tag
  // mit, die Brand-Kooperation bleibt draussen — so entschieden, nicht
  // vergessen.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    affiliates: [
      { first_name: 'Ein', last_name: 'Affiliate', email: 'af@b.test', instagram: 'ein_affiliate',
        program_name: PROG },
      { first_name: 'Eine', last_name: 'Botschafterin', email: 'am@b.test', instagram: 'die_botschafterin',
        program_name: AMBI },
      { first_name: 'Eine', last_name: 'Marke', email: 'br@b.test', instagram: 'die_marke',
        program_name: 'TZAMPAS Brand-Kooperation' },
    ],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 3000);
  pruefe('Zwei Tasks angelegt, nicht drei', serverTasks.length === 2, String(serverTasks.length));
  const bot = serverTasks.find((x) => /die_botschafterin/.test(x.name));
  const aff = serverTasks.find((x) => /ein_affiliate/.test(x.name));
  pruefe('Die Botschafterin ist dabei', !!bot, JSON.stringify(serverTasks.map((x) => x.name)));
  pruefe('Die Marke bleibt draussen', !serverTasks.some((x) => /die_marke/.test(x.name)),
    JSON.stringify(serverTasks.map((x) => x.name)));
  pruefe('Sie bekommt den Ambassador-Tag',
    bot && bot.tags.includes('ambassador'), JSON.stringify(bot && bot.tags));
  pruefe('Der normale Affiliate bekommt ihn nicht',
    aff && !aff.tags.includes('ambassador'), JSON.stringify(aff && aff.tags));
}

gruppe('Import: die Vorschau nennt jedes Programm mit Namen');
{
  // Ein in UpPromote umbenanntes Programm faellt sonst lautlos auf null. Die
  // Zahl je Programm ist die einzige Stelle, an der das auffaellt.
  const { doc, w } = await starte({
    speicher: MIT_UP,
    affiliates: [
      { first_name: 'Ein', last_name: 'Affiliate', email: 'af@b.test', instagram: 'ein_affiliate',
        program_name: PROG },
      { first_name: 'Eine', last_name: 'Botschafterin', email: 'am@b.test', instagram: 'die_botschafterin',
        program_name: AMBI },
      { first_name: 'Eine', last_name: 'Marke', email: 'br@b.test', instagram: 'die_marke',
        program_name: 'TZAMPAS Brand-Kooperation' },
    ],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  const t = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Das Affiliate-Programm steht mit Zahl da', /1 aus „TZAMPAS Affiliate Programm"/.test(t), t);
  pruefe('Das Ambassador-Programm auch', /1 aus „Ambassador Programm"/.test(t), t);
  pruefe('Das uebersprungene wird benannt',
    /Übersprungen: 1 aus „TZAMPAS Brand-Kooperation"/.test(t), t);
  pruefe('Und zwei sind neu', /2 neu/.test(t), t);
}

gruppe('Import: eine andere Schreibweise des Programms zaehlt trotzdem');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    affiliates: [{ first_name: 'Eine', last_name: 'Botschafterin', email: 'am@b.test',
                   instagram: 'die_botschafterin', program_name: '  ambassador   programm ' }],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 2500);
  pruefe('Trotz Schreibweise angelegt', serverTasks.length === 1, String(serverTasks.length));
  pruefe('Mit Ambassador-Tag',
    serverTasks[0] && serverTasks[0].tags.includes('ambassador'),
    JSON.stringify((serverTasks[0] || {}).tags));
}

gruppe('Import: ohne Handle gibt es den roten Tag');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    affiliates: [{ first_name: 'Ohne', last_name: 'Handle', email: 'oh@b.test',
                   instagram: '', program_name: PROG }],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 2500);
  pruefe('Task heißt nach der Person',
    serverTasks[0] && serverTasks[0].name === 'Ohne Handle', serverTasks[0] && serverTasks[0].name);
  pruefe('Tag handle-fehlt ist dran',
    (serverTasks[0] || {}).tags && serverTasks[0].tags.includes('handle-fehlt'),
    JSON.stringify((serverTasks[0] || {}).tags));
}

gruppe('Import: die Vorschau nennt die Tasks, die beim Zuordnen unsichtbar sind');
{
  // Der Befund vom 13.11.2026: „Mara Kell" steht auf „ignore", traegt aber
  // weder Handle noch Mail. Der Import findet sie nicht und legt die Person
  // ein zweites Mal an — fuer Josia sieht das aus, als waere ein erledigter
  // Task wieder herausgeholt worden. Geraten wird deshalb nichts; der Name
  // bleibt tabu (seit 7.5, siehe handleAusTaskname). Gesagt wird es trotzdem.
  //
  // Der zweite Task ist die Gegenprobe: er hat keinen Handle, aber eine Mail
  // und ist damit sehr wohl zuzuordnen. Er darf nicht mitgezaehlt werden.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    stati: ECHTE_STATI,
    tasks: [
      { id: 'a1', name: 'Mara Kell', status: 'ignore', farbe: '#e5484d',
        beschreibung: 'Von Hand angelegt, keine Markerzeilen.', tags: [] },
      { id: 'a2', name: 'Nur per Mail', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-mail: nm@b.test', tags: [] },
    ],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'mk@b.test',
                   instagram: 'marakell.runs', program_name: PROG }],
  });
  await klickKnopf(w, doc, 'Affiliates importieren');
  await warte(w, 1500);
  const t = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Die Vorschau nennt genau einen unsichtbaren Task',
    /1 Task\(s\) im CRM tragen weder Handle noch Mail/.test(t), t);
  pruefe('Und sagt, dass er auf einem Endstatus liegt',
    /1 davon auf Endstatus oder Karteileiche/.test(t), t);
  pruefe('Mit dem Hinweis, erst nachzutragen',
    /Erst dort Handle oder Mail nachtragen/.test(t), t);
  pruefe('Der Task mit Mail zaehlt nicht mit', !/2 Task\(s\) im CRM/.test(t), t);
  pruefe('Und angelegt wurde beim ersten Klick nichts',
    serverTasks.length === 2, String(serverTasks.length));
}

gruppe('Panel: unsichtbare Tasks auf Endstatus stehen in einer eigenen Liste');
{
  // „Handles nachtragen" laesst Endstatus und Karteileichen bewusst aus. Genau
  // die sind beim Import aber gefaehrlich, also brauchen sie eine eigene
  // Liste — sonst stehen sie nirgends.
  const { doc, w } = await starte({
    speicher: MIT_UP,
    stati: ECHTE_STATI,
    tasks: [
      { id: 'a1', name: 'Mara Kell', status: 'ignore', farbe: '#e5484d',
        beschreibung: 'Von Hand angelegt, keine Markerzeilen.', tags: [] },
      { id: 'a2', name: 'Eine Leiche', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'ohne Marker', tags: ['karteileiche'] },
      { id: 'a3', name: 'Nur per Mail', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-mail: nm@b.test', tags: [] },
      // Der entscheidende Gegenfall: weder Handle noch Mail, aber auf einem
      // offenen Status. Er gehoert nach „Handles nachtragen" und *nicht* in
      // die neue Liste — ohne ihn merkt keine Pruefung, wenn der Filter auf
      // Endstatus und Karteileiche wegfaellt.
      { id: 'a4', name: 'Noch Offen', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'ohne Marker', tags: [] },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 600);
  // Gezielt die Liste unter der Ueberschrift lesen, nicht das ganze Panel:
  // „Nur per Mail" steht zu Recht unter „Handles nachtragen", und eine
  // Suche ueber das ganze Panel koennte die beiden nicht auseinanderhalten.
  const unterTitel = (text) => {
    const h = [...doc.querySelectorAll('.igfu-section-title')].find((x) => x.textContent === text);
    let n = h && h.nextElementSibling;
    while (n && n.tagName !== 'OL') n = n.nextElementSibling;
    return (n && n.textContent) || '';
  };
  const titel = [...doc.querySelectorAll('.igfu-section-title')].map((x) => x.textContent);
  const panel = (doc.querySelector('#igfu-panel') || {}).textContent || '';
  const liste = unterTitel('Weder Handle noch Mail');
  pruefe('Der Abschnitt ist da', titel.includes('Weder Handle noch Mail'), JSON.stringify(titel));
  pruefe('Mara Kell steht darin', /Mara Kell/.test(liste), liste.slice(0, 300));
  pruefe('Die Karteileiche auch', /Eine Leiche/.test(liste), liste.slice(0, 300));
  pruefe('Der Task mit Mail nicht', !/Nur per Mail/.test(liste), liste.slice(0, 300));
  pruefe('Der offene Task ohne beides auch nicht',
    !/Noch Offen/.test(liste), liste.slice(0, 300));
  pruefe('Beide stehen weiter unter „Handles nachtragen"',
    /Nur per Mail/.test(unterTitel('Handles nachtragen'))
      && /Noch Offen/.test(unterTitel('Handles nachtragen')),
    unterTitel('Handles nachtragen').slice(0, 300));
  pruefe('Und der Hinweis sagt, dass karteileiche allein nicht reicht',
    /karteileiche-Tag allein genügt nicht/.test(panel), panel.slice(0, 400));
}

gruppe('Panel: die Standzeile nennt die unsichtbaren Tasks ohne Zähllauf');
{
  // Ohne jeden Aufruf an UpPromote: die Zahl steht im gespiegelten Stand.
  const { doc, w } = await starte({
    speicher: MIT_UP,
    stati: ECHTE_STATI,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'ignore', farbe: '#e5484d',
              beschreibung: 'Von Hand angelegt, keine Markerzeilen.', tags: [] }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 600);
  const h = doc.querySelector('.igfu-form-hinweis');
  pruefe('Die Standzeile nennt sie',
    !!h && /1 Task\(s\) ohne Handle und ohne Mail/.test(h.textContent || ''),
    h && h.textContent);
  pruefe('Mit der Begruendung, dass sie beim Zuordnen unsichtbar sind',
    !!h && /beim Zuordnen unsichtbar/.test(h.textContent || ''), h && h.textContent);
}

gruppe('Ein Task ohne Unterhaltung wird später über den Handle verbunden');
{
  // T1 = Anna, Vorschau nennt marakell.runs. Der Task kennt den Handle, aber
  // keine Unterhaltung — genau der Fall nach einem Import.
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'Instagram: @marakell.runs\n\nigfu-handle: marakell.runs', tags: [] }],
  });
  await warte(w, 2000);
  pruefe('Thread-Marker wurde nachgetragen',
    /igfu-thread:\s*T1/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(0, 120));
  pruefe('Link steht in der Beschreibung',
    /selected_item_id=T1/.test(serverTasks[0].beschreibung || ''));
}

gruppe('Handle wandert als Markerzeile in die Beschreibung');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Markerzeile wurde nachgetragen',
    /igfu-handle:\s*marakell\.runs/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-90));
  pruefe('Kein Tag „handle-fehlt"',
    !(serverTasks[0].tags || []).includes('handle-fehlt'), JSON.stringify(serverTasks[0].tags));
}

gruppe('Ohne Handle wird der Task sichtbar markiert');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Carlo Schimmel', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Tag „handle-fehlt" ist gesetzt',
    (serverTasks[0].tags || []).includes('handle-fehlt'), JSON.stringify(serverTasks[0].tags));
}

gruppe('Der Tag verschwindet, sobald der Handle da ist');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG, 'handle-fehlt'] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Tag ist wieder weg',
    !(serverTasks[0].tags || []).includes('handle-fehlt'), JSON.stringify(serverTasks[0].tags));
}

gruppe('Die Markerzeile schlägt den Namen');
{
  // Der Name trägt keinen Handle, die Beschreibung schon. UpPromote muss
  // trotzdem zuordnen können — genau dafür ist der Marker da.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs', tags: [TAG] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Trotz Namen ohne Handle zugeordnet',
    serverTasks[0].status === 'ongeboardet', serverTasks[0].status);
}

gruppe('Bei abgesagt interessiert kein fehlender Handle');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Timo', status: 'abgesagt', farbe: '#e5484d',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Kein Tag auf einem abgesagten Task',
    !(serverTasks[0].tags || []).includes('handle-fehlt'), JSON.stringify(serverTasks[0].tags));
}

gruppe('Nachfass-Frist: 14 Tage nach der letzten Nachricht');
{
  // T1 = Anna, letzte Nachricht 14.09.2026
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  await warte(w, 1500);
  pruefe('Startdatum ist die letzte Nachricht',
    alsDatum(serverTasks[0].start) === '2026-09-14', String(alsDatum(serverTasks[0].start)));
  pruefe('Frist ist 14 Tage später',
    alsDatum(serverTasks[0].due) === '2026-09-28', String(alsDatum(serverTasks[0].due)));
}

gruppe('Nachfass-Frist: Versand schlägt die 14 Tage, wenn er später liegt');
{
  // T3 = Timo, letzte Nachricht 30.08.2026 → +14 Tage = 13.09.
  // Versand Montag 14.09. + 10 Wochentage = 28.09., die spätere gilt.
  // Zugleich die Probe auf die Wochentagsrechnung: kalendarisch wären es
  // der 24.09., nur mit übersprungenen Wochenenden kommt der 28.09. heraus.
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Timo', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T3') + '\nigfu-ware: 2026-09-14', tags: [TAG] }],
  });
  await warte(w, 1500);
  pruefe('Frist richtet sich nach dem Versand',
    alsDatum(serverTasks[0].due) === '2026-09-28', String(alsDatum(serverTasks[0].due)));
}

gruppe('Startdatum liegt nie nach der Frist');
{
  // ClickUp lehnt das sonst mit Fehler 400 ab. Genau so ist es passiert:
  // eine reine Versandfrist lag bei laufender Unterhaltung irgendwann vor der
  // letzten Nachricht, und jedes weitere Schreiben scheiterte.
  const frueh = new Date(2026, 8, 1, 12, 0, 0).getTime();
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T2') + '\nigfu-ware: 2026-09-01',
              tags: [TAG], due: frueh }],
  });
  await warte(w, 1500);
  const verstoss = aufrufe.filter((a) => a.methode === 'PUT' && a.data
    && a.data.start_date && a.data.due_date && a.data.start_date > a.data.due_date);
  pruefe('Keine Nutzlast mit start nach due', verstoss.length === 0, JSON.stringify(verstoss));
  const mitBeidem = aufrufe.find((a) => a.methode === 'PUT' && a.data && a.data.start_date);
  pruefe('Frist wird gleich mitgeschickt',
    !!(mitBeidem && mitBeidem.data.due_date), JSON.stringify(mitBeidem && mitBeidem.data));
}

gruppe('Der Tag „ad-code" wird gesetzt und bleibt');
{
  const { doc, w, serverTasks } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:content:v1': { 'marakell.runs': { bereit: true, anfragen: false, stand: Date.now() } },
    },
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'hat sales', farbe: '#e16b16',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Tag ist dran', (serverTasks[0].tags || []).includes('ad-code'),
    JSON.stringify(serverTasks[0].tags));
  pruefe('Status bleibt trotzdem „hat sales"',
    serverTasks[0].status === 'hat sales', serverTasks[0].status);
}


gruppe('Datum der letzten Nachricht landet im Startdatum');
{
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  await warte(w, 1200);
  pruefe('Startdatum entspricht der letzten Nachricht',
    alsDatum(serverTasks[0].start) === '2026-09-14', String(serverTasks[0].start) + ' -> ' + alsDatum(serverTasks[0].start));
}

gruppe('Stimmt das Startdatum schon, wird nicht geschrieben');
{
  const passend = new Date(2026, 8, 14, 12, 0, 0).getTime();
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG], start: passend }],
  });
  await warte(w, 1200);
  pruefe('Kein überflüssiger Schreibvorgang',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && 'start_date' in a.data),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('Neuer Task bekommt das Datum gleich mit');
{
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 600);
  klick(w, chip(doc, 1, 'followup'));   // Rosina, letzte Nachricht 20.09.2026
  await warte(w, 900);
  const neu = angelegte(aufrufe)[0];
  pruefe('Startdatum ist beim Anlegen dabei',
    neu && alsDatum(neu.data.start_date) === '2026-09-20',
    neu && String(neu.data.start_date));
}

gruppe('Liegt die Antwort bei uns, wird der Task dringend');
{
  // T2 = Rosina, Vorschau „Rosina: Hallo Josia, danke dir!" — sie hat zuletzt geschrieben
  const { w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T2'), tags: [TAG] }],
  });
  await warte(w, 1200);
  pruefe('Prioritaet wird auf urgent gesetzt', serverTasks[0].prio === 'urgent', String(serverTasks[0].prio));
  pruefe('Als urgent uebertragen',
    aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.priority === 1));
}

gruppe('Haben wir zuletzt geschrieben, faellt urgent wieder weg');
{
  // T3 = Timo, Vorschau „Du: Melde dich gern nochmal"
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Timo', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T3'), tags: [TAG], prio: 'urgent' }],
  });
  await warte(w, 1200);
  pruefe('Prioritaet ist wieder leer', !serverTasks[0].prio, String(serverTasks[0].prio));
}

gruppe('Eine blosse Reaktion aendert die Prioritaet nicht');
{
  // T1 = Anna, Vorschau „marakell.runs gefällt eine Nachricht" — keine offene Nachricht
  const { w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG], prio: 'urgent' }],
  });
  await warte(w, 1200);
  pruefe('urgent bleibt unangetastet', serverTasks[0].prio === 'urgent', String(serverTasks[0].prio));
  pruefe('Keine Prioritaets-Uebertragung',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && 'priority' in a.data),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('Hat Josia den Task schon einsortiert, bleibt die Prioritaet seine');
{
  // T2 = Rosina, Gegenueber zuletzt. Status ist aber nicht mehr angeschrieben,
  // also hat Josia den Fall selbst in der Hand.
  const { w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'kommunikation', farbe: '#7b68ee',
              beschreibung: beschreibungMit('T2'), tags: [TAG] }],
  });
  await warte(w, 1200);
  pruefe('Keine Prioritaet gesetzt', !serverTasks[0].prio, String(serverTasks[0].prio));
  pruefe('Nichts uebertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && 'priority' in a.data),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('Ohne Task legt die Prioritaet nichts an');
{
  const { w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 1200);
  pruefe('Kein Task nur wegen der Prioritaet',
    !aufrufe.some((a) => a.methode === 'POST' && a.data && a.data.name));
}

gruppe('Der Aktualisieren-Knopf und sein Tooltip');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  const b = doc.querySelector('#igfu-refresh');
  pruefe('Knopf ist da und sichtbar', !!b && b.hidden === false);
  pruefe('Knopf ist beschriftet', b && b.textContent === 'Aktualisieren', b && b.textContent);
  const tipp = doc.querySelector('#igfu-tipp');
  pruefe('Tooltip existiert', !!tipp);
  pruefe('Tooltip ist zunächst unsichtbar', tipp && !tipp.classList.contains('show'));
  b.dispatchEvent(new w.MouseEvent('mouseenter', { bubbles: false }));
  pruefe('Tooltip erscheint beim Überfahren', tipp.classList.contains('show'));
  pruefe('Tooltip nennt das Startdatum', /Startdatum/.test(tipp.textContent));
  pruefe('Tooltip nennt die Handles', /Handles/.test(tipp.textContent));
  pruefe('Tooltip sagt, was er nicht tut', /Legt keine neuen Tasks an/.test(tipp.textContent));
  pruefe('Tooltip nennt das Abschichten', /letzten Lauf/.test(tipp.textContent), tipp.textContent.slice(0, 120));
  pruefe('Tooltip nennt beide Richtungen', /beide Richtungen/.test(tipp.textContent));
  pruefe('Tooltip nennt urgent', /urgent/.test(tipp.textContent));
  pruefe('Tooltip nennt UpPromote', /UpPromote/.test(tipp.textContent));
  pruefe('Tooltip verweist auf den vollen Durchlauf', /vollständigen Durchlauf/.test(tipp.textContent));
  b.dispatchEvent(new w.MouseEvent('mouseleave', { bubbles: false }));
  pruefe('Tooltip verschwindet wieder', !tipp.classList.contains('show'));
}

gruppe('Unsichtbare Knöpfe fangen keine Klicks ab');
{
  const { doc } = await starte({ speicher: MIT_CLICKUP });
  const stil = doc.getElementById('igfu-style').textContent;
  pruefe('Der Knopfstreifen ist klickdurchlässig',
    /\.igfu-tags \{[^}]*pointer-events: none/s.test(stil));
  pruefe('Unsichtbare Knöpfe nehmen keine Klicks an',
    /\.igfu-tags > \.igfu-tag \{[^}]*pointer-events: none/s.test(stil));
  pruefe('Beim Überfahren nehmen sie wieder Klicks an',
    /:hover \.igfu-tag[^{]*\{[^}]*pointer-events: auto/.test(stil));
  pruefe('Aktive Knöpfe bleiben klickbar',
    /\.igfu-tag\.on \{[^}]*pointer-events: auto/.test(stil));
}

gruppe('Rücksprung aus ClickUp öffnet die richtige Unterhaltung');
{
  const { w } = await starte({ pfad: '/latest/inbox/all/#igfu=T2', speicher: MIT_CLICKUP });
  await warte(w, 1600);
  pruefe('Genau eine Zeile wurde angeklickt', w.__zeilenKlicks.length === 1, JSON.stringify(w.__zeilenKlicks));
  pruefe('Es ist die aus dem Link', w.__zeilenKlicks[0] === 1, JSON.stringify(w.__zeilenKlicks));
  pruefe('Die Zeile wird hervorgehoben', w.__flashGesehen.includes(1), JSON.stringify(w.__flashGesehen));
  pruefe('Das Fragment ist danach weg', !w.location.hash, w.location.hash);
}

gruppe('Ohne Rücksprung-Link wird nichts geöffnet');
{
  const { w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 1600);
  pruefe('Keine Zeile angeklickt', w.__zeilenKlicks.length === 0, JSON.stringify(w.__zeilenKlicks));
}

gruppe('Speicher übersteht ein Neuladen');
{
  const erst = await starte({ speicher: MIT_CLICKUP });
  klick(erst.w, chip(erst.doc, 0, 'followup'));
  await warte(erst.w, 600);
  const zweit = await starte({ speicher: Object.fromEntries(erst.store) });
  pruefe('Markierung ist noch da', zweit.doc.querySelectorAll('.row')[0].hasAttribute('data-igfu-follow'));
  pruefe('Knopf ist aktiv', chip(zweit.doc, 0, 'followup').classList.contains('on'));
}

gruppe('Token löschen schaltet ClickUp sauber ab');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP });
  pruefe('CRM-Pille ist sichtbar', chip(doc, 0, 'crm').hidden === false);
  await klickKnopf(w, doc, 'Token löschen');
  await warte(w, 200);
  pruefe('Token ist weg', !store.get('clickup:token:v1'));
  pruefe('CRM-Pille verschwindet', chip(doc, 0, 'crm').hidden === true);
  pruefe('Follow-up läuft weiter lokal', (klick(w, chip(doc, 1, 'followup')), !!store.get('igfu:v1').T2));
}

gruppe('Eine Karteileiche wird nicht mehr angefasst');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Samira Rossberg', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'Testkonto, bleibt stehen.', tags: ['karteileiche'] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Kein Tag „handle-fehlt", obwohl kein Handle da ist',
    !(serverTasks[0].tags || []).includes('handle-fehlt'), JSON.stringify(serverTasks[0].tags));
  pruefe('Die Beschreibung bleibt unverändert',
    serverTasks[0].beschreibung === 'Testkonto, bleibt stehen.', serverTasks[0].beschreibung);
}

gruppe('Der Tag karteileiche wird im Space angelegt');
{
  const { doc, w, spaceTags } = await starte({ speicher: MIT_CLICKUP });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 1500);
  pruefe('Der Tag liegt im Space, damit er sich anhängen lässt',
    spaceTags.includes('karteileiche'), JSON.stringify(spaceTags));
}

gruppe('Die Karteileiche bleibt beim UpPromote-Abgleich stehen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG, 'karteileiche'] }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1200);
  pruefe('Der Status wandert nicht auf ongeboardet',
    serverTasks[0].status === 'angeschrieben', serverTasks[0].status);
}

gruppe('Eine Unterhaltung wird über den Anzeigenamen vorgeschlagen');
{
  // Seit 7.5 verknuepft der Namensvergleich nicht mehr von selbst — er legt
  // vor, verbunden wird per Klick. Der Vergleich selbst ist unveraendert; was
  // sich geaendert hat, ist nur, wer die Entscheidung trifft.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'Aus UpPromote übernommen.\nigfu-mail: c@b.test' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Nicht von selbst verbunden',
    !/igfu-thread/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-120));
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Treffer steht im Panel', /Treffer: Rosina Bärtl/.test(panel), panel.slice(0, 400));
  // Die Zeilen stehen in der Reihenfolge der Unterhaltungen: Anna, Rosina, Timo.
  const auswahl = doc.querySelectorAll('.igfu-auswahl')[1];
  pruefe('Es gibt eine Auswahl zum Verbinden', !!auswahl);
  if (auswahl) {
    auswahl.value = 'a1';
    auswahl.dispatchEvent(new w.Event('change', { bubbles: true }));
    await warte(w, 2000);
  }
  pruefe('Nach dem Verbinden steht die Markerzeile igfu-thread da',
    /igfu-thread:\s*T2/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-120));
  pruefe('Der Link ins Postfach steht in der Beschreibung',
    /selected_item_id=T2/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(0, 120));
}

gruppe('Zwei gleich benannte Tasks bleiben unverbunden');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'eine' },
      { id: 'a2', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'andere' },
    ],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Keiner der beiden bekommt die Unterhaltung',
    !/igfu-thread/.test(serverTasks[0].beschreibung || '')
    && !/igfu-thread/.test(serverTasks[1].beschreibung || ''),
    JSON.stringify([serverTasks[0].beschreibung, serverTasks[1].beschreibung]));
}

gruppe('Ein einzelner Vorname verbindet nicht');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Timo', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'nur Vorname' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Kein Thread angehängt',
    !/igfu-thread/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Eine Karteileiche wird nicht über den Namen verbunden');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'altes Konto', tags: ['karteileiche'] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Kein Thread angehängt',
    !/igfu-thread/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Dieselbe Person in zwei Unterhaltungen landet in einem Task');
{
  // T5 ist dieselbe Person wie T1: der Vorschautext nennt denselben Handle.
  const spaeter = macheThread({ id: 'T5', titel: 'Mara Kell', zeit: new Date(2026, 9, 1, 10, 0, 0).getTime(),
    vorschau: 'marakell.runs gefällt eine Nachricht' });
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [spaeter],
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  klick(w, chip(doc, 4, 'crm'));
  await warte(w, 2500);
  pruefe('Es entsteht kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Immer noch genau ein Task', serverTasks.length === 1, String(serverTasks.length));
  pruefe('Die zweite Unterhaltung steht als Markerzeile dabei',
    /igfu-thread:\s*T5/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-140));
  pruefe('Die erste Markerzeile bleibt stehen',
    /igfu-thread:\s*T1/.test(serverTasks[0].beschreibung || ''));
  pruefe('Der zweite Link ist als weitere Unterhaltung benannt',
    /Weitere Unterhaltung im Postfach öffnen/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-140));
}

gruppe('Bei zwei Unterhaltungen zählt die spätere für das Startdatum');
{
  const spaeter = macheThread({ id: 'T5', titel: 'Mara Kell', zeit: new Date(2026, 9, 1, 10, 0, 0).getTime(),
    vorschau: 'marakell.runs gefällt eine Nachricht' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [spaeter],
    // Die Beschreibung traegt beide Unterhaltungen von Anfang an.
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-thread: T5', tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  const gesetzt = new Date(Number(serverTasks[0].start)).toISOString().slice(0, 10);
  pruefe('Das Startdatum ist das der späteren Unterhaltung', gesetzt === '2026-10-01', gesetzt);
}

gruppe('Eine Karteileiche fängt die zweite Unterhaltung nicht ab');
{
  const spaeter = macheThread({ id: 'T5', titel: 'Mara Kell', zeit: new Date(2026, 9, 1, 10, 0, 0).getTime(),
    vorschau: 'marakell.runs gefällt eine Nachricht' });
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [spaeter],
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG, 'karteileiche'] }],
  });
  klick(w, chip(doc, 4, 'crm'));
  await warte(w, 2500);
  pruefe('Ein neuer Task entsteht', angelegte(aufrufe).length === 1,
    JSON.stringify(angelegte(aufrufe).length));
  pruefe('Die Karteileiche bleibt unangetastet',
    !/igfu-thread:\s*T5/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-120));
}

gruppe('Das Panel sagt, was das Skript gerade sieht');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const d = doc.querySelector('#igfu-diagnose');
  pruefe('Die Diagnosezeile ist da', !!d);
  pruefe('Sie nennt die drei erkannten Instagram-Unterhaltungen',
    !!d && /3 Unterhaltungen gerade im Dokument/.test(d.textContent || ''), d && d.textContent);
  pruefe('Sie nennt, wie viele einen Task haben',
    !!d && /0 mit Task/.test(d.textContent || ''), d && d.textContent);
}

gruppe('Die Diagnosezeile zählt Tasks und Handles mit');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG] }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const d = doc.querySelector('#igfu-diagnose');
  pruefe('Ein Task wird gezählt', !!d && /1 mit Task/.test(d.textContent || ''), d && d.textContent);
  pruefe('Ein bekannter Handle wird gezählt',
    !!d && /1 mit bekanntem Handle/.test(d.textContent || ''), d && d.textContent);
}

gruppe('Außerhalb der Unterhaltungsliste sagt sie Bescheid');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP, markt: [{ handle: 'jemand', bild: '555' }] });
  pruefe('Im Marketplace steht keine Diagnosezeile', !doc.querySelector('#igfu-diagnose'));
}

gruppe('Das Panel zeigt die Unterhaltungen ohne Task');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'ohne Thread' }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const text = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Abschnitt ist da', /Unterhaltungen ohne Task/.test(text));
  pruefe('Für Anna steht kein Treffer', /kein Treffer/.test(text));
  pruefe('Die gelesene Form wird gezeigt', /gelesen als „mara kell"/.test(text), text.slice(0, 400));
  // Rosina bleibt seit 7.5 in dieser Liste stehen: der Namensvergleich findet
  // sie, verbindet aber nicht mehr von selbst. Statt stillschweigend zu
  // verschwinden, steht sie hier mit ihrem Vorschlag — das ist zugleich das
  // Protokoll dessen, was frueher ungefragt passiert waere.
  const abschnitt = (text.split('Unterhaltungen ohne Task')[1] || '')
    .split(/Tasks ohne Unterhaltung|Handles nachtragen|Follow-ups/)[0];
  pruefe('Die erkannte Unterhaltung steht mit ihrem Treffer drin',
    /Treffer: Rosina Bärtl/.test(abschnitt), abschnitt.slice(0, 300));
}

gruppe('Dasselbe Profilbild führt zwei Unterhaltungen zusammen');
{
  // T5 ist dieselbe Person wie T1: gleiche Bild-ID, aber der Vorschautext nennt
  // keinen Handle — so sehen normale DMs aus.
  const zweite = macheThread({ id: 'T5', titel: 'Mara K. 🏃', bild: '111111111',
    zeit: new Date(2026, 9, 2, 8, 0, 0).getTime(), vorschau: 'Mara: Hey, schau mal' });
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [zweite],
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-bild: 111111111', tags: [TAG] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  pruefe('Es entsteht kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Die zweite Unterhaltung hängt am selben Task',
    /igfu-thread:\s*T5/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-160));
  pruefe('Die erste bleibt stehen', /igfu-thread:\s*T1/.test(serverTasks[0].beschreibung || ''));
}

gruppe('Die Bild-ID wird nachgetragen, wenn sie noch fehlt');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    // Task ohne Unterhaltung und ohne Bild-ID, Name passt auf T2.
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'aus UpPromote' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  // Verbunden wird seit 7.5 per Klick. Die Bild-ID wird beim Verbinden
  // nachgetragen — darum geht es hier.
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const auswahl = doc.querySelectorAll('.igfu-auswahl')[1];
  pruefe('Es gibt eine Auswahl zum Verbinden', !!auswahl);
  if (auswahl) {
    auswahl.value = 'a1';
    auswahl.dispatchEvent(new w.Event('change', { bubbles: true }));
    await warte(w, 2000);
  }
  pruefe('Die Unterhaltung ist verbunden',
    /igfu-thread:\s*T2/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Die Bild-ID steht jetzt dabei',
    /igfu-bild:\s*222222222/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-160));
}

gruppe('Eine Karteileiche fängt das Zusammenführen über das Bild nicht ab');
{
  const zweite = macheThread({ id: 'T5', titel: 'Mara K. 🏃', bild: '111111111',
    zeit: new Date(2026, 9, 2, 8, 0, 0).getTime(), vorschau: 'Mara: Hey, schau mal' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [zweite],
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-bild: 111111111', tags: [TAG, 'karteileiche'] }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  pruefe('Die Karteileiche bleibt unangetastet',
    !/igfu-thread:\s*T5/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-160));
}

gruppe('Schmuckschrift im Anzeigenamen wird aufgelöst');
{
  // Meta zeigt den Namen in fetter Schmuckschrift, ClickUp schlicht. Das sind
  // eigene Unicode-Zeichen, kein Formatierungs-Beiwerk.
  const schmuck = macheThread({ id: 'T5', titel: '𝗟𝗶𝘀𝗮 𝗙𝗲𝗹𝗯𝗲𝗿',
    bild: '777777777', zeit: new Date(2026, 9, 2, 9, 0, 0).getTime(), vorschau: 'Hey, schau mal' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [schmuck],
    tasks: [{ id: 'a1', name: 'lisa_felber — Lisa Felber', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'aus UpPromote\nigfu-handle: lisa_felber' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der schlicht geschriebene Task wird gefunden',
    /Treffer: Lisa Felber/.test(panel), panel.slice(0, 800));
  pruefe('Von selbst verbunden wird nichts',
    !/igfu-thread:\s*T5/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Ein einzelner Vorname bleibt unverbunden, auch in Schmuckschrift');
{
  // „Doretta" ist ein Vorname und passt auf zu viele. Dass er hübsch gesetzt
  // ist, macht ihn nicht eindeutiger.
  const schmuck = macheThread({ id: 'T5', titel: '\u{1D49F}ℴ\u{1D4C7}ℯ\u{1D4C9}\u{1D4C9}\u{1D4B6}',
    bild: '777777777', zeit: new Date(2026, 9, 2, 9, 0, 0).getTime(), vorschau: 'Hey, schau mal' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [schmuck],
    tasks: [{ id: 'a1', name: 'Doretta', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'aus UpPromote' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  pruefe('Kein Thread angehängt',
    !/igfu-thread/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Beiwerk im Instagram-Namen stört nicht');
{
  const mitBeiwerk = macheThread({ id: 'T5', titel: 'N o R d | Nordin Makuba', bild: '777777777',
    zeit: new Date(2026, 9, 2, 9, 0, 0).getTime(), vorschau: 'Nordin: Hallo' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [mitBeiwerk],
    tasks: [{ id: 'a1', name: 'nordfit_ — Nordin Makuba', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'aus UpPromote\nigfu-handle: nordfit_' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Task wird trotz Beiwerk gefunden',
    /Treffer: Nordin Makuba/.test(panel), panel.slice(0, 800));
}

gruppe('Ein einzelnes Wort zählt nur als Handle');
{
  const alsHandle = macheThread({ id: 'T5', titel: 'stadtpedal', bild: '777777777',
    zeit: new Date(2026, 9, 2, 9, 0, 0).getTime(), vorschau: 'Hallo' });
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [alsHandle],
    tasks: [{ id: 'a1', name: 'stadtpedal', status: 'hat sales', farbe: '#008844', beschreibung: 'alt' },
            { id: 'a2', name: 'Timo', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'alt' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Handle-Task wird als Treffer erkannt',
    /Treffer: stadtpedal/.test(panel), panel.slice(0, 800));
  // „Timo" darf als schwacher Vorschlag erscheinen — ein Klick ist in Ordnung,
  // ein Treffer waere es nicht.
  pruefe('Der Vorname-Task ist kein Treffer',
    !/Treffer: Timo/.test(panel), panel.slice(0, 800));
  pruefe('Der Vorname-Task bleibt unverbunden',
    !/igfu-thread/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
}

gruppe('Die zweite Unterhaltung findet den Task auch über den Namen');
{
  // Der Task hat schon eine Unterhaltung. Trotzdem gehört die zweite dorthin.
  const zweite = macheThread({ id: 'T5', titel: 'Rosina Bärtl', bild: '777777777',
    zeit: new Date(2026, 9, 3, 9, 0, 0).getTime(), vorschau: 'Rosina: noch was' });
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    zusatz: [zweite],
    tasks: [{ id: 'a1', name: 'Rosina Bärtl', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T2') }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  pruefe('Es entsteht kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Die erste Unterhaltung bleibt am Task',
    /igfu-thread:\s*T2/.test(serverTasks[0].beschreibung || ''),
    (serverTasks[0].beschreibung || '').slice(-180));
  // Das Zusammenfuehren traegt seit 7.5 die Benutzer-ID, nicht der Name. Fuer
  // Unterhaltungen ohne ID bleibt der Vorschlag.
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die zweite wird zum selben Task gefunden',
    /Treffer: Rosina Bärtl/.test(panel), panel.slice(0, 800));
}

gruppe('Fehlende Fristen nachtragen: Warenversand');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'erste ware versendet', farbe: '#b660e0',
              beschreibung: 'aus UpPromote\nigfu-handle: zzz.niemand\nigfu-ware: 2026-09-21' }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 1500);
  // 21.09.2026 ist ein Montag. Zehn Wochentage weiter, Wochenenden
  // uebersprungen, ist Montag der 05.10.
  const gesetzt = new Date(Number(serverTasks[0].due)).toISOString().slice(0, 10);
  pruefe('Versand plus 10 Wochentage', gesetzt === '2026-10-05', gesetzt);
}

gruppe('Fehlende Fristen nachtragen: Onboarding-Datum');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'aus UpPromote\nigfu-handle: zzz.niemand' }],
    affiliates: [{ first_name: 'Zzz', last_name: 'Niemand', email: 'a@b.test', instagram: 'zzz.niemand',
                   approved_at: '2026-09-01T10:00:00Z' }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 2000);
  const gesetzt = new Date(Number(serverTasks[0].due)).toISOString().slice(0, 10);
  pruefe('Onboarding plus 14 Tage', gesetzt === '2026-09-15', gesetzt);
}

gruppe('Fehlende Fristen nachtragen: letzte Nachricht');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'aus UpPromote\nigfu-handle: zzz.niemand',
              start: new Date(2026, 8, 1, 12, 0, 0).getTime() }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 1500);
  const gesetzt = new Date(Number(serverTasks[0].due)).toISOString().slice(0, 10);
  pruefe('Letzte Nachricht plus 14 Tage', gesetzt === '2026-09-15', gesetzt);
}

gruppe('Fehlende Fristen nachtragen: vorhandene bleiben unangetastet');
{
  const vorhanden = new Date(2026, 0, 5, 12, 0, 0).getTime();
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'erste ware versendet', farbe: '#b660e0',
              beschreibung: 'aus UpPromote\nigfu-handle: zzz.niemand\nigfu-ware: 2026-09-21',
              due: vorhanden }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 1500);
  pruefe('Die Frist ist unverändert', Number(serverTasks[0].due) === vorhanden, String(serverTasks[0].due));
}

gruppe('Fehlende Fristen nachtragen: Endstatus und Karteileichen bleiben außen vor');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'abgesagt', farbe: '#87909e',
              beschreibung: 'x\nigfu-handle: zzz.niemand\nigfu-ware: 2026-09-21' },
            { id: 'a2', name: 'yyy.niemand — Yyy Niemand', status: 'erste ware versendet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: yyy.niemand\nigfu-ware: 2026-09-21', tags: ['karteileiche'] }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 1500);
  pruefe('Abgesagt bekommt keine Frist', !serverTasks[0].due, String(serverTasks[0].due));
  pruefe('Die Karteileiche bekommt keine Frist', !serverTasks[1].due, String(serverTasks[1].due));
}

gruppe('Fehlende Fristen nachtragen: nie vor das Startdatum');
{
  // Ware vom Mai, Gespräch vom Oktober. Die Warenregel allein ergäbe eine Frist
  // vor dem Startdatum, und die lehnt ClickUp ab.
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'zzz.niemand — Zzz Niemand', status: 'erste ware versendet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: zzz.niemand\nigfu-ware: 2026-05-12',
              start: new Date(2026, 9, 1, 12, 0, 0).getTime() }],
  });
  await klickKnopf(w, doc, 'Fehlende Fristen nachtragen');
  await warte(w, 1500);
  const gesetzt = new Date(Number(serverTasks[0].due)).toISOString().slice(0, 10);
  pruefe('Es gilt die spätere Regel', gesetzt === '2026-10-15', gesetzt);
  pruefe('Die Frist liegt nach dem Startdatum',
    Number(serverTasks[0].due) > Number(serverTasks[0].start), gesetzt);
  pruefe('Kein Startdatum mitgeschickt',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && 'start_date' in a.data),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
}

gruppe('Die Versionsnummer steht im Panel und stimmt mit dem Kopf überein');
{
  const quelle = readFileSync(new URL('../postfach-markierungen.user.js', import.meta.url), 'utf8');
  const imKopf = (quelle.match(/@version\s+([0-9.]+)/) || [])[1];
  const alsKonstante = (quelle.match(/const VERSION = '([0-9.]+)'/) || [])[1];
  pruefe('Kopf und Konstante sind gleich', imKopf === alsKonstante, imKopf + ' vs ' + alsKonstante);

  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const d = doc.querySelector('#igfu-diagnose');
  pruefe('Die Version steht in der Diagnosezeile',
    !!d && d.textContent.includes('Version ' + imKopf), d && d.textContent);
}

gruppe('Die Bilanz des letzten Durchlaufs steht im Panel');
{
  const { doc, w, store } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'igfu:durchlauf:v1': { stand: Date.now(), voll: true, gesehen: 128, mitTask: 41, mitHandle: 12 },
    },
  });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = (doc.querySelector('#igfu-diagnose') || {}).textContent || '';
  pruefe('Sie nennt die Zahl der gesehenen Unterhaltungen', /128 Unterhaltungen gesehen/.test(t), t);
  pruefe('Sie nennt, wie viele einen Task haben', /41 mit Task/.test(t), t);
  pruefe('Sie unterscheidet vom Dokument-Stand', /gerade im Dokument/.test(t), t);
  pruefe('Der Speicher bleibt unangetastet', !!store.get('igfu:durchlauf:v1'));
}

gruppe('Ohne Durchlauf steht dort nichts davon');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = (doc.querySelector('#igfu-diagnose') || {}).textContent || '';
  pruefe('Keine erfundene Bilanz', !/Durchlauf/.test(t), t);
}

gruppe('Tasks ohne Unterhaltung stehen im Panel');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'lauf_kalti_lauf — Bernard Kaltrapp', status: 'hat sales', farbe: '#e16b16',
        beschreibung: 'aus UpPromote\nigfu-handle: lauf_kalti_lauf' },
      { id: 'a2', name: 'abgesagt.person — Weg Damit', status: 'abgesagt', farbe: '#87909e',
        beschreibung: 'aus UpPromote\nigfu-handle: abgesagt.person' },
      { id: 'a3', name: 'leiche.person — Alt Konto', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'aus UpPromote\nigfu-handle: leiche.person', tags: ['karteileiche'] },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Abschnitt nennt die Zahl', /Tasks ohne Unterhaltung \(1\)/.test(t), t.slice(0, 500));
  pruefe('Der offene Task steht drin', /Bernard Kaltrapp/.test(t));
  pruefe('Ein Endstatus steht nicht drin', !/Weg Damit/.test(t));
  pruefe('Eine Karteileiche steht nicht drin', !/Alt Konto/.test(t));
  // Auf den Knopf pruefen, nicht auf den Text: der Hinweissatz nennt das Wort
  // „Verbinden" ebenfalls.
  pruefe('Ohne offene Unterhaltung kein Verbinden-Knopf',
    ![...doc.querySelectorAll('.igfu-link')].some((b) => b.textContent === 'Verbinden'));
}

gruppe('Die offene Unterhaltung lässt sich von Hand verbinden');
{
  const { doc, w, serverTasks } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T3',
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'lauf_kalti_lauf — Bernard Kaltrapp', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'aus UpPromote\nigfu-handle: lauf_kalti_lauf' }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const verbinden = [...doc.querySelectorAll('.igfu-link')].find((b) => b.textContent === 'Verbinden');
  pruefe('Der Knopf ist da', !!verbinden);
  if (verbinden) {
    klick(w, verbinden);
    await warte(w, 1200);
  }
  pruefe('Die Unterhaltung hängt am Task',
    /igfu-thread:\s*T3/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Der Link ins Postfach steht dabei',
    /selected_item_id=T3/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Die Bild-ID wurde gelernt',
    /igfu-bild:\s*333333333/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('CRM-Pille legt keine Dublette an, wenn der Handle passt');
{
  // Die Kontaktkarte nennt den Handle. In ClickUp gibt es dazu schon einen
  // Task ohne Unterhaltung — es darf kein zweiter entstehen.
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    karte: { handle: 'lauf_kalti_lauf' },
    pfad: '/latest/inbox/all/?selected_item_id=T3',
    tasks: [{ id: 'a1', name: 'lauf_kalti_lauf — Bernard Kaltrapp', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'aus UpPromote\nigfu-handle: lauf_kalti_lauf' }],
  });
  klick(w, chip(doc, 2, 'crm'));
  await warte(w, 3000);
  pruefe('Kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Die Unterhaltung hängt am vorhandenen Task',
    /igfu-thread:\s*T3/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Die Auswahl zum Verbinden steht an der Unterhaltung');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'lauf_kalti_lauf — Bernard Kaltrapp', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'aus UpPromote\nigfu-handle: lauf_kalti_lauf' }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const auswahl = doc.querySelector('.igfu-auswahl');
  pruefe('Es gibt eine Auswahl', !!auswahl);
  pruefe('Der Task steht zur Wahl',
    !!auswahl && /Bernard Kaltrapp/.test(auswahl.textContent || ''), auswahl && auswahl.textContent);
  if (auswahl) {
    auswahl.value = 'a1';
    auswahl.dispatchEvent(new w.Event('change', { bubbles: true }));
    await warte(w, 1500);
  }
  pruefe('Die gewählte Unterhaltung hängt am Task',
    /igfu-thread:\s*T/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Der Link ins Postfach steht dabei',
    /selected_item_id=T/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

const MIT_META = { ...MIT_CLICKUP, 'meta:token:v1': 'EAAG_geheim_meta' };
// Die Seiten-ID steht als asset_id in der Postfach-Adresse.
const META_PFAD = '/latest/inbox/all/?asset_id=' + PAGE;
// T2 ist „Rosina Bärtl", Zeitstempel 20.09.2026 09:30.
const T2_ZEIT = new Date(2026, 8, 20, 9, 30, 0).getTime();

gruppe('Die Meta-API liefert den Handle, den das Postfach nicht nennt');
{
  const { doc, w, store, aufrufe } = await starte({
    pfad: META_PFAD,
    speicher: MIT_META,
    metaUnterhaltungen: [{ id: 't_111', username: 'rosina_baertl', zeit: T2_ZEIT }],
  });
  await klickKnopf(w, doc, 'Handles über die Meta-API holen');
  await warte(w, 1500);
  pruefe('Die Conversations-Abfrage ging raus',
    aufrufe.some((a) => a.pfad.startsWith('META/') && a.pfad.includes('platform=instagram')),
    JSON.stringify(aufrufe.filter((a) => a.pfad.startsWith('META')).map((a) => a.pfad)));
  pruefe('Die Seiten-ID stammt aus der Adresse',
    aufrufe.some((a) => a.pfad.includes(PAGE)),
    JSON.stringify(aufrufe.filter((a) => a.pfad.startsWith('META')).map((a) => a.pfad)));
  const funde = store.get('meta:funde:v1');
  pruefe('Ein Handle wurde abgelegt', !!funde && funde.liste.length === 1, JSON.stringify(funde));
  pruefe('Die eigene Seite zählt nicht als Gegenüber',
    !!funde && funde.liste[0].handle === 'rosina_baertl', JSON.stringify(funde));
  // Der Scan ordnet ueber den Zeitpunkt zu.
  await warte(w, 700);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Die Unterhaltung kennt jetzt ihren Handle',
    (handles.T2 || {}).handle === 'rosina_baertl', JSON.stringify(handles.T2));
  pruefe('Die Quelle ist die API', (handles.T2 || {}).quelle === 'api', JSON.stringify(handles.T2));
}

gruppe('Der Meta-Token steht in keiner Adresse');
{
  const { doc, w, aufrufe } = await starte({
    pfad: META_PFAD,
    speicher: MIT_META,
    metaUnterhaltungen: [{ id: 't_111', username: 'rosina_baertl', zeit: T2_ZEIT }],
  });
  await klickKnopf(w, doc, 'Handles über die Meta-API holen');
  await warte(w, 1500);
  pruefe('Kein Token im Pfad',
    !aufrufe.some((a) => String(a.pfad).includes('EAAG_geheim_meta')),
    JSON.stringify(aufrufe.map((a) => a.pfad)));
  pruefe('Kein Token in einer Nutzlast',
    !aufrufe.some((a) => JSON.stringify(a.data || '').includes('EAAG_geheim_meta')));
}

gruppe('Zwei Unterhaltungen zur selben Zeit bleiben unzugeordnet');
{
  const { doc, w, store } = await starte({
    pfad: META_PFAD,
    speicher: MIT_META,
    metaUnterhaltungen: [
      { id: 't_111', username: 'rosina_baertl', zeit: T2_ZEIT },
      { id: 't_222', username: 'jemand_anders', zeit: T2_ZEIT + 1000 },
    ],
  });
  await klickKnopf(w, doc, 'Handles über die Meta-API holen');
  await warte(w, 2000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Kein geratener Handle', !(handles.T2 || {}).handle, JSON.stringify(handles.T2));
}

gruppe('Ohne Meta-Token passiert nichts');
{
  const { doc, w, aufrufe } = await starte({ pfad: META_PFAD, speicher: MIT_CLICKUP });
  await klickKnopf(w, doc, 'Handles über die Meta-API holen');
  await warte(w, 800);
  pruefe('Keine Anfrage an Meta', !aufrufe.some((a) => String(a.pfad).startsWith('META')),
    JSON.stringify(aufrufe.map((a) => a.pfad)));
}

gruppe('Auf instagram.com wird die Liste gelesen');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '90000000000007278', titel: 'stadtpedal', vorschau: '3 new messages', zeit: '10m', ungelesen: true, bild: '900000074' },
      { id: '900000000003704', titel: 'Svenja | Vegan Food Inspo', vorschau: 'You: habe dir geantwortet ;)', zeit: '59m' },
      { id: '90000000000008439', titel: 'Bernhard | Laufen & Trailrunning', vorschau: 'Liked a message', zeit: '19h' },
    ],
  });
  pruefe('Knöpfe erscheinen an jeder Zeile',
    doc.querySelectorAll('.igfu-tag[data-kind="followup"]').length === 3,
    String(doc.querySelectorAll('.igfu-tag[data-kind="followup"]').length));
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const d = doc.querySelector('#igfu-diagnose');
  pruefe('Die Diagnose zählt drei Unterhaltungen',
    !!d && /3 Unterhaltungen gerade im Dokument/.test(d.textContent || ''), d && d.textContent);
}

gruppe('Der Link zeigt auf instagram.com');
{
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000008439', titel: 'stadtpedal', vorschau: 'Hallo', zeit: '2h' }],
  });
  klick(w, chip(doc, 0, 'crm'));
  await warte(w, 2500);
  const angelegt = angelegte(aufrufe)[0];
  pruefe('Ein Task entsteht', !!angelegt, JSON.stringify(aufrufe.map((a) => a.pfad)));
  const text = (angelegt && angelegt.data && angelegt.data.markdown_description) || '';
  pruefe('Der Link geht nach instagram.com',
    text.includes('https://www.instagram.com/direct/t/90000000000008439/'), text.slice(0, 180));
  pruefe('Kein Link in die Business Suite', !/business\.facebook\.com/.test(text), text.slice(0, 180));
  pruefe('Die Markerzeile trägt den thread_key',
    /igfu-ig:\s*90000000000008439/.test(text), text.slice(-120));
}

gruppe('Alte Kennungen behalten ihren alten Link');
{
  // Die 39-stelligen Kennungen aus dem Postfach gibt es auf instagram.com
  // nicht. Ihre Links muessen weiter in die Business Suite zeigen, sonst
  // laufen die Altbestaende ins Leere.
  const alt = macheThread({ id: '900000000000000000000000840012452280991', titel: 'Alte Person',
    zeit: new Date(2026, 9, 1, 9, 0, 0).getTime(), vorschau: 'Hallo' });
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP, zusatz: [alt], karte: { handle: 'alte.person' },
  });
  klick(w, chip(doc, 4, 'crm'));
  await warte(w, 2500);
  const text = ((angelegte(aufrufe)[0] || {}).data || {}).markdown_description || '';
  pruefe('Der Link geht in die Business Suite',
    text.includes('business.facebook.com/latest/inbox/all/'), text.slice(0, 160));
  pruefe('Nicht nach instagram.com', !/instagram\.com\/direct\/t\//.test(text), text.slice(0, 160));
}

gruppe('Ungelesen heißt: das Gegenüber hat geschrieben');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007278', titel: 'stadtpedal', vorschau: '3 new messages', zeit: '10m', ungelesen: true }],
    tasks: [{ id: 'a1', name: 'stadtpedal', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-thread: 90000000000007278\nigfu-handle: stadtpedal' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Die Priorität steht auf urgent', serverTasks[0].prio === 'urgent', String(serverTasks[0].prio));
}

gruppe('Eine Reaktion ist keine offene Nachricht');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000008439', titel: 'Bernhard', vorschau: 'Liked a message', zeit: '19h' }],
    tasks: [{ id: 'a1', name: 'bernhard.b — Bernhard', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-thread: 90000000000008439\nigfu-handle: bernhard.b' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Keine Priorität gesetzt', !serverTasks[0].prio, String(serverTasks[0].prio));
}

gruppe('Der Umzug: ein Altbestand bekommt seine Instagram-Unterhaltung');
{
  // Der Task haengt an der alten 39-stelligen Kennung. Auf instagram.com steht
  // seine Unterhaltung unter einer ganz anderen — zugeordnet wird ueber den
  // Handle, den Instagram als Zeilentitel zeigt.
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007278', titel: 'stadtpedal', vorschau: 'Hallo', zeit: '2h' }],
    tasks: [{ id: 'a1', name: 'stadtpedal', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'x\nigfu-thread: 900000000000000000000000840012452280991\nigfu-handle: stadtpedal' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  const text = serverTasks[0].beschreibung || '';
  pruefe('Es entsteht kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Die Instagram-Kennung kam dazu', /igfu-ig:\s*90000000000007278/.test(text), text.slice(-200));
  pruefe('Die alte Kennung bleibt stehen',
    /igfu-thread:\s*900000000000000000000000840012452280991/.test(text), text.slice(-200));
  pruefe('Der neue Link geht nach instagram.com',
    text.includes('https://www.instagram.com/direct/t/90000000000007278/'), text.slice(-200));
  pruefe('Er ist als Instagram-Link benannt', /auf Instagram öffnen/.test(text), text.slice(-200));
}

gruppe('Das Panel zeigt, was noch am alten Postfach hängt');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'alt.person — Alte Person', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-thread: 900000000000000000000000840012452280991\nigfu-handle: alt.person' },
      { id: 'a2', name: 'neu.person — Neue Person', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-ig: 90000000000007278\nigfu-handle: neu.person' },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die Zahl stimmt', /Noch am alten Postfach \(1\)/.test(t), t.slice(0, 400));
  pruefe('Der Altbestand steht drin', /Alte Person/.test(t));
  pruefe('Der umgezogene nicht',
    !/Neue Person/.test(t.split('Noch am alten Postfach')[1] || ''), t.slice(0, 400));
}

gruppe('Der volle Durchlauf hört auf, wenn nur noch Fremdes kommt');
{
  // Vier Unterhaltungen, keine davon gehört zu einem Task. Der Lauf darf nicht
  // endlos weiterscrollen — auf instagram.com liegen tausende private Chats.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: Array.from({ length: 4 }, (_, i) => ({
      id: '9000000000000727' + i, titel: 'Fremde Person ' + i, vorschau: 'Hallo', zeit: (i + 1) + 'h',
    })),
  });
  await klickKnopf(w, doc, 'Ganze Liste durchgehen');
  await warte(w, 4000);
  const knopfText = (doc.querySelector('#igfu-refresh') || {}).textContent || '';
  pruefe('Der Lauf ist beendet', !/abbrechen/.test(knopfText), knopfText);
}

gruppe('Ein zweiter Klick bricht den Durchlauf ab');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: Array.from({ length: 3 }, (_, i) => ({
      id: '9000000000000728' + i, titel: 'Person ' + i, vorschau: 'Hallo', zeit: (i + 1) + 'h',
    })),
  });
  const refresh = doc.querySelector('#igfu-refresh');
  pruefe('Der Knopf ist da', !!refresh);
  klick(w, refresh);
  await warte(w, 200);
  // Waehrend des Laufs ist der Knopf nicht gesperrt, sondern der Abbrecher.
  pruefe('Der Knopf bleibt klickbar', refresh.disabled !== true, String(refresh.disabled));
  klick(w, refresh);
  await warte(w, 4000);
  pruefe('Danach steht er wieder normal da',
    !/abbrechen/.test(refresh.textContent || ''), refresh.textContent);
}

const ALT_UND_NEU = [
  '[Unterhaltung im Postfach öffnen](https://business.facebook.com/latest/inbox/all/?asset_id=1&selected_item_id=900000000000000000000000840012452280991&thread_type=IG_MESSAGE)',
  '',
  'Instagram: [@stadtpedal](https://www.instagram.com/stadtpedal/)',
  '',
  'Link zu Nachrichten: https://business.facebook.com/latest/inbox/all/?ir_qe_exposed=1',
  '',
  '* * *',
  '',
  'Vom Postfach-Skript verwaltet. Die folgende Zeile bitte nicht ändern.',
  'igfu-thread: 900000000000000000000000840012452280991',
  'igfu-handle: stadtpedal',
  'igfu-ware: 2026-09-24',
  '',
  '[Weitere Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/90000000000007278/)',
  'igfu-ig: 90000000000007278',
].join('\n');

gruppe('Alte Postfach-Links werden entfernt, wo ein Instagram-Link da ist');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'stadtpedal', status: 'hat sales', farbe: '#e16b16', beschreibung: ALT_UND_NEU }],
  });
  await klickKnopf(w, doc, 'Alte Postfach-Links entfernen');
  await warte(w, 2000);
  const t = serverTasks[0].beschreibung || '';
  pruefe('Der Link ins alte Postfach ist weg', !/business\.facebook\.com/.test(t), t);
  pruefe('Die Zeile „Link zu Nachrichten" ist weg', !/Link zu Nachrichten/.test(t), t);
  pruefe('Die alte Markerzeile ist weg', !/igfu-thread:\s*90{23}/.test(t), t);
  pruefe('Die Instagram-Kennung bleibt', /igfu-ig:\s*90000000000007278/.test(t), t);
  pruefe('Das Profil bleibt', /Instagram: \[@stadtpedal\]/.test(t), t);
  pruefe('Handle und Ware bleiben', /igfu-handle: stadtpedal/.test(t) && /igfu-ware: 2026-09-24/.test(t), t);
  pruefe('Der Instagram-Link steht jetzt oben',
    t.startsWith('[Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/90000000000007278/)'),
    t.slice(0, 120));
  pruefe('Nicht mehr „Weitere"', !/Weitere Unterhaltung/.test(t), t);
}

gruppe('Ohne Instagram-Link bleibt der alte stehen');
{
  // Sonst bliebe der Task ganz ohne Verlinkung zurueck.
  const nurAlt = [
    '[Unterhaltung im Postfach öffnen](https://business.facebook.com/latest/inbox/all/?selected_item_id=900000000000000000000000840012452280991&thread_type=IG_MESSAGE)',
    '',
    'igfu-thread: 900000000000000000000000840012452280991',
    'igfu-handle: altperson',
  ].join('\n');
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'altperson — Alte Person', status: 'ongeboardet', farbe: '#b660e0', beschreibung: nurAlt }],
  });
  await klickKnopf(w, doc, 'Alte Postfach-Links entfernen');
  await warte(w, 1500);
  const t = serverTasks[0].beschreibung || '';
  pruefe('Der alte Link bleibt', /business\.facebook\.com/.test(t), t);
  pruefe('Die alte Markerzeile bleibt', /igfu-thread:\s*90{23}/.test(t), t);
}

gruppe('Zwei Instagram-Unterhaltungen bleiben beide erhalten');
{
  const zwei = [
    '[Unterhaltung im Postfach öffnen](https://business.facebook.com/latest/inbox/all/?selected_item_id=900000000000000000000000840012452280991)',
    'igfu-thread: 900000000000000000000000840012452280991',
    'igfu-handle: doppelt',
    '',
    '[Weitere Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/90000000000007278/)',
    'igfu-ig: 90000000000007278',
    '',
    '[Weitere Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/9000000000008448/)',
    'igfu-ig: 9000000000008448',
  ].join('\n');
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'doppelt — Zwei Chats', status: 'ongeboardet', farbe: '#b660e0', beschreibung: zwei }],
  });
  await klickKnopf(w, doc, 'Alte Postfach-Links entfernen');
  await warte(w, 1500);
  const t = serverTasks[0].beschreibung || '';
  pruefe('Beide Instagram-Kennungen bleiben',
    /igfu-ig:\s*90000000000007278/.test(t) && /igfu-ig:\s*9000000000008448/.test(t), t);
  pruefe('Beide Instagram-Links bleiben',
    (t.match(/instagram\.com\/direct\/t\//g) || []).length === 2, t);
  pruefe('Das alte Postfach ist raus', !/business\.facebook\.com/.test(t), t);
}

gruppe('Status „ignore" wird nicht mehr angefasst');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ignore', farbe: '#e5484d',
              beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs' }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs',
                   approved_amount: '120.00' }],
  });
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 1500);
  pruefe('Der Status bleibt auf ignore', serverTasks[0].status === 'ignore', serverTasks[0].status);
}

gruppe('Der Filter blendet gelesene Unterhaltungen aus');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '90000000000007278', titel: 'stadtpedal', vorschau: '2 new messages', zeit: '10m', ungelesen: true },
      { id: '900000000003704', titel: 'Svenja', vorschau: 'You: hallo', zeit: '59m' },
      { id: '90000000000008439', titel: 'Bernhard', vorschau: 'Liked a message', zeit: '19h' },
    ],
  });
  const zeilen = () => [...doc.querySelectorAll('.igrow')].filter((r) => r.style.display !== 'none').length;
  pruefe('Zuerst sind alle drei zu sehen', zeilen() === 3, String(zeilen()));
  const f = doc.querySelector('#igfu-filter');
  pruefe('Der Filterknopf ist da', !!f);
  klick(w, f);
  await warte(w, 400);
  pruefe('Nur die ungelesene bleibt', zeilen() === 1, String(zeilen()));
  pruefe('Der Knopf zeigt den Zustand', /✓/.test(f.textContent || ''), f.textContent);
  klick(w, f);
  await warte(w, 400);
  pruefe('Danach wieder alle', zeilen() === 3, String(zeilen()));
}

gruppe('Im alten Postfach gibt es den Filter nicht');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 300);
  const f = doc.querySelector('#igfu-filter');
  pruefe('Der Filterknopf ist ausgeblendet', !f || f.hidden === true, String(f && f.hidden));
}

gruppe('Ein langer Einzelname wird zugeordnet, ein kurzer Vorname nicht');
{
  // „HildaLarissa" ist ein Wort, aber kein Handle — Grossbuchstaben. Zwoelf
  // Zeichen reichen trotzdem, um dafuer geradezustehen. „Timo" nicht.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '90000000000007280', titel: 'HildaLarissa', vorschau: 'Hallo', zeit: '3h' },
      { id: '90000000000007281', titel: 'Timo', vorschau: 'Hallo', zeit: '4h' },
    ],
    tasks: [
      { id: 'a1', name: 'hildakiefler — HildaLarissa', status: 'erste ware versendet', farbe: '#b660e0',
        beschreibung: 'aus UpPromote\nigfu-handle: hildakiefler' },
      { id: 'a2', name: 'timo__47 — Timo', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'aus UpPromote\nigfu-handle: timo__47' },
    ],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('HildaLarissa wird als Treffer erkannt',
    /Treffer: HildaLarissa/.test(panel), panel.slice(0, 800));
  // Der kurze Vorname darf vorgeschlagen werden, aber nie als Treffer gelten.
  pruefe('Timo ist kein Treffer',
    !/Treffer: Timo/.test(panel), panel.slice(0, 800));
  pruefe('Timo bleibt unverbunden',
    !/igfu-thread/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
}

gruppe('Zwei gleich lange Einzelnamen bleiben unzugeordnet');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007282', titel: 'Sonnenschein', vorschau: 'Hallo', zeit: '3h' }],
    tasks: [
      { id: 'a1', name: 'erste.person — Sonnenschein', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-handle: erste.person' },
      { id: 'a2', name: 'zweite.person — Sonnenschein', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-handle: zweite.person' },
    ],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 3000);
  pruefe('Keiner der beiden wird verbunden',
    !/igfu-thread/.test(serverTasks[0].beschreibung || '') && !/igfu-thread/.test(serverTasks[1].beschreibung || ''),
    JSON.stringify([serverTasks[0].beschreibung, serverTasks[1].beschreibung]));
}

gruppe('Alle Endstatus bleiben stehen');
{
  // Nicht nur ignore: abgesagt, keine antwort und beendet gehoeren genauso
  // dazu. Josia hat dort von Hand einsortiert.
  for (const status of ['abgesagt', 'ignore', 'keine antwort', 'beendet']) {
    const { doc, w, serverTasks } = await starte({
      speicher: MIT_UP,
      tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status, farbe: '#e5484d',
                beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs' }],
      affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                     instagram: 'marakell.runs', approved_amount: '120.00' }],
    });
    await klickKnopf(w, doc, 'UpPromote abgleichen');
    await warte(w, 1200);
    pruefe('„' + status + '" bleibt stehen', serverTasks[0].status === status, serverTasks[0].status);
  }
}

gruppe('Ein Endstatus hält auch gegen einen veralteten Spiegel');
{
  // Das ist das Loch, das Josia mehrfach gemeldet hat — und der
  // UpPromote-Abgleich war es nicht, der prüft seit 3.4 richtig. Die Schranke
  // stand bei den Aufrufern und las `t.status` aus dem GM-Spiegel. Der
  // überlebt das Neuladen: beim ersten Scan nach dem Öffnen stand dort noch
  // „recherchiert", während Josia in ClickUp längst „ignore" gesetzt hatte.
  // Der Auftrag „verbinden" lief gegen den alten Stand, darfSetzen sagte ja,
  // und der Task stand wieder auf „angeschrieben".
  const BILD = '900000777';
  const IGID = '90000000000007280';
  const imSpiegel = {
    tid: '', tids: [], tidsIG: [], tidsBS: [], bild: BILD, nutzer: '', mail: '', ware: '',
    handle: 'marakell.runs', notiz: '', taskId: 'a1', titel: 'marakell.runs',
    status: 'recherchiert', farbe: '#87909e', tags: [], follow: false, adcode: false,
    ohneHandle: false, leiche: false, prio: '', due: '', letzte: '',
    url: 'https://app.clickup.com/t/a1',
  };
  const { w, serverTasks, aufrufe, store } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:tasks:v1': {
        stand: Date.now(), geladen: Date.now(),
        tasks: {}, bilder: { [BILD]: imSpiegel }, nutzer: {}, ohneThread: [imSpiegel],
      },
    },
    tasks: [{ id: 'a1', name: 'marakell.runs', status: 'ignore', farbe: '#e5484d',
              beschreibung: 'Instagram: @marakell.runs\nigfu-bild: ' + BILD + '\nigfu-handle: marakell.runs' }],
    ig: [{ id: IGID, titel: 'Mara Kell', vorschau: 'Hallo', zeit: '5m', bild: BILD }],
  });
  await warte(w, 4000);
  pruefe('Der Status bleibt auf „ignore"', serverTasks[0].status === 'ignore', serverTasks[0].status);
  pruefe('Kein Statuswechsel übertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
  // Die Verknüpfung selbst muss trotzdem durchlaufen: ein Auftrag, der
  // scheitert, wird von scanRows sofort wieder vorgemerkt und dreht im Kreis.
  pruefe('Die Unterhaltung wird trotzdem verknüpft',
    new RegExp('igfu-ig:\\s*' + IGID).test(serverTasks[0].beschreibung || ''),
    serverTasks[0].beschreibung);
  pruefe('Die Warteschlange dreht nicht im Kreis',
    (store.get('clickup:queue:v1') || []).length === 0,
    JSON.stringify(store.get('clickup:queue:v1')));
  // Und der Spiegel wird berichtigt, in jedem Register. Sonst fragt die
  // nächste Runde mit demselben alten Status wieder an.
  const gespiegelt = ((store.get('clickup:tasks:v1') || {}).tasks || {})[IGID] || {};
  pruefe('Der Spiegel wird auf „ignore" berichtigt', gespiegelt.status === 'ignore', gespiegelt.status);
}

gruppe('Sortiert Josia während des Abgleichs ein, hält die Schranke trotzdem');
{
  // Der UpPromote-Abgleich liest die Liste zu Beginn und schreibt Sekunden
  // später — bei fünfzig Tasks auch Minuten. Dazwischen passt eine Hand. Der
  // Prüfstand bremst deshalb die Listen-Abfrage und stellt den Task um,
  // nachdem sie beantwortet war: der Abgleich rechnet mit „ongeboardet",
  // in ClickUp steht „ignore". Nur die Schranke in cuRequest kann das noch
  // sehen, weil sie unmittelbar vor dem Schreiben ClickUp selbst fragt.
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_UP,
    verzoegerung: (methode, pfad) => (/^\/list\/[^/]+\/task\?/.test(pfad) ? 400 : 0),
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs\nigfu-mail: a@b.test' }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test',
                   instagram: 'marakell.runs', approved_amount: '120.00' }],
  });
  // Erst den Start abwarten: dessen Listenabruf ist genauso gebremst, und
  // solange er laeuft, lehnt upAbgleichen mit „Es läuft gerade eine
  // Übertragung" ab — die Prüfung liefe dann leer durch.
  await warte(w, 1500);
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 200);
  serverTasks[0].status = 'ignore';     // Josia sortiert von Hand ein
  await warte(w, 2500);
  pruefe('„ignore" bleibt stehen', serverTasks[0].status === 'ignore', serverTasks[0].status);
  pruefe('Kein Statuswechsel übertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Die Meldung nennt den liegen gebliebenen Endstatus',
    /Endstatus unangetastet/.test(meldung), meldung);
}

gruppe('Auch die Leiter hält gegen einen veralteten Spiegel');
{
  // Dieselbe Schranke, dieselbe Ursache, eine Stufe weniger schlimm: der
  // Abgleich rechnet mit „angeschrieben" und will auf „ongeboardet", während
  // in ClickUp inzwischen „hat sales" steht. Ohne die Prüfung gegen ClickUp
  // zieht er den Task zwei Stufen zurück — genau das, was „Automatik schiebt
  // nur nach vorn" verhindern soll.
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: MIT_UP,
    verzoegerung: (methode, pfad) => (/^\/list\/[^/]+\/task\?/.test(pfad) ? 400 : 0),
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs\nigfu-mail: a@b.test' }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await warte(w, 1500);
  await klickKnopf(w, doc, 'UpPromote abgleichen');
  await warte(w, 200);
  serverTasks[0].status = 'hat sales';   // Josia sortiert von Hand nach vorn
  await warte(w, 2500);
  pruefe('„hat sales" bleibt stehen', serverTasks[0].status === 'hat sales', serverTasks[0].status);
  pruefe('Kein Statuswechsel übertragen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && a.data.status),
    JSON.stringify(aufrufe.filter((a) => a.methode === 'PUT').map((a) => a.data)));
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Die Meldung sagt, dass er schon weiter stand',
    /stand(en)? schon weiter/.test(meldung), meldung);
}

gruppe('Von Hand kommt ein Task auch aus einem Endstatus heraus');
{
  // Die Schranke bremst die Automatik, nicht Josia. Ohne diesen Weg wäre die
  // Regel ein Gefängnis: „ignore" ließe sich nur noch in ClickUp selbst
  // auflösen, und das Statusmenü in der Kopfleiste wäre eine Falle.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    stati: ECHTE_STATI,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'ignore', farbe: '#e5484d',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Die Pille steht auf „ignore"', pille && pille.textContent === 'ignore', pille && pille.textContent);
  if (pille) klick(w, pille);
  await warte(w, 300);
  const menue = doc.querySelector('.igfu-menue');
  const ziel = menue && [...menue.querySelectorAll('.igfu-menue-zeile')]
    .find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'kommunikation');
  if (ziel) klick(w, ziel);
  await warte(w, 1200);
  pruefe('Josia holt den Task wieder heraus',
    serverTasks[0].status === 'kommunikation', serverTasks[0].status);
}

gruppe('Eine Vorschau mit Adresse ergibt keinen Handle');
{
  // So sind Tasks namens „https — Erste Zeile" entstanden: die Vorschau begann mit
  // einer Adresse, und das Muster „wort:" griff auf „https:". Geprüft wird am
  // Handle-Speicher, nicht am Task — ein Task entstünde hier gar nicht, weil
  // ohne Handle die Nachfrage aufgeht.
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007290', titel: 'Erste Zeile', vorschau: 'https://cdn.uppromote.com/anleitung.pdf', zeit: '2h' }],
  });
  await warte(w, 900);
  const handles = store.get('clickup:handles:v1') || {};
  const eintrag = handles['90000000000007290'] || {};
  pruefe('Kein Handle „https" gemerkt', eintrag.handle !== 'https', JSON.stringify(eintrag));
  pruefe('Überhaupt kein geratener Handle', !eintrag.handle, JSON.stringify(eintrag));
}

gruppe('Rutscht die Vorschau in den Namen, wird sie abgeschnitten');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007291', titel: 'Hanne | Trailrun | RadelnYou: Hi Hanne,', vorschau: 'egal', zeit: '2h' }],
  });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die Vorschau ist raus', !/Hi Hanne/.test(t), t.slice(0, 300));
  pruefe('Der Name bleibt stehen', /Hanne \| Trailrun \| Radeln/.test(t), t.slice(0, 300));
}

gruppe('Anschreib-Links aus dem Handle');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'hey.mira — Mira', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'aus UpPromote\nigfu-handle: hey.mira' },
      { id: 'a2', name: 'mit.chat — Hat schon', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: '[Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/90000000000007278/)\nigfu-ig: 90000000000007278\nigfu-handle: mit.chat' },
      { id: 'a3', name: 'Ohne Handle', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'nichts' },
      { id: 'a4', name: 'weg.damit — Weg', status: 'abgesagt', farbe: '#e5484d',
        beschreibung: 'x\nigfu-handle: weg.damit' },
    ],
  });
  await klickKnopf(w, doc, 'Anschreib-Links nachtragen');
  await warte(w, 2500);
  pruefe('Der Task ohne Link bekommt einen',
    (serverTasks[0].beschreibung || '').includes('https://ig.me/m/hey.mira'), serverTasks[0].beschreibung);
  pruefe('Er steht ganz oben',
    (serverTasks[0].beschreibung || '').startsWith('[Auf Instagram anschreiben]'), serverTasks[0].beschreibung);
  pruefe('Wer schon eine Unterhaltung hat, bleibt unberührt',
    !/ig\.me/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
  pruefe('Ohne Handle passiert nichts',
    !/ig\.me/.test(serverTasks[2].beschreibung || ''), serverTasks[2].beschreibung);
  pruefe('Endstatus bleibt außen vor',
    !/ig\.me/.test(serverTasks[3].beschreibung || ''), serverTasks[3].beschreibung);
}

gruppe('Kennungen richtigstellen: der Link entscheidet, nicht die Länge');
{
  // 9000000000007942 ist 16-stellig und stammt trotzdem aus dem Postfach —
  // genau daran ist die alte Annahme gescheitert.
  const ausPostfach = [
    '[Unterhaltung im Postfach öffnen](https://business.facebook.com/latest/inbox/all/?selected_item_id=9000000000007942&thread_type=IG_MESSAGE)',
    'igfu-thread: 9000000000007942',
    'igfu-handle: nachtruhe_',
  ].join('\n');
  const vonInstagram = [
    '[Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/t/9000000000003413/)',
    'igfu-thread: 9000000000003413',
    'igfu-handle: clara.kehl',
  ].join('\n');
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'nachtruhe_ — Nordlicht', status: 'ongeboardet', farbe: '#b660e0', beschreibung: ausPostfach },
      { id: 'a2', name: 'clara.kehl — Flora', status: 'ongeboardet', farbe: '#b660e0', beschreibung: vonInstagram },
    ],
  });
  await klickKnopf(w, doc, 'Kennungen richtigstellen');
  await warte(w, 2000);
  pruefe('Die Postfach-Kennung bleibt igfu-thread',
    /igfu-thread:\s*9000000000007942/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Sie wird nicht zu Instagram umgedeutet',
    !/igfu-ig:/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Die Instagram-Kennung wird umgestellt',
    /igfu-ig:\s*9000000000003413/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
  pruefe('Und steht nicht mehr als igfu-thread',
    !/igfu-thread:\s*9000000000003413/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
}

gruppe('„Noch am alten Postfach" zählt jetzt richtig');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'nachtruhe_ — Aus dem Postfach', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-thread: 9000000000007942\nigfu-handle: nachtruhe_' },
      { id: 'a2', name: 'clara.kehl — Von Instagram', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-ig: 9000000000003413\nigfu-handle: clara.kehl' },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die kurze Postfach-Kennung zählt als offen',
    /Noch am alten Postfach \(1\)/.test(t), t.slice(0, 300));
  pruefe('Der Instagram-Task nicht',
    !/Von Instagram/.test((t.split('Noch am alten Postfach')[1] || '').split(/Unterhaltungen ohne Task|Tasks ohne/)[0] || ''), t.slice(0, 400));
}

gruppe('Namen richtigstellen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'beispiel.strkl — Beispiel PersonYou: Hi Beispiel,', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: beispiel.strkl' },
      { id: 'a2', name: 'https — Erste Zeile', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: https' },
      { id: 'a3', name: 'sauber.person — Alles gut', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: sauber.person' },
    ],
  });
  await klickKnopf(w, doc, 'Namen richtigstellen');
  await warte(w, 2500);
  pruefe('Die Vorschau ist aus dem Namen raus',
    serverTasks[0].name === 'beispiel.strkl — Beispiel Person', serverTasks[0].name);
  pruefe('Der falsche Handle ist aus dem Namen raus',
    serverTasks[1].name === 'Erste Zeile', serverTasks[1].name);
  pruefe('Und auch aus der Beschreibung',
    !/igfu-handle:\s*https/.test(serverTasks[1].beschreibung || ''), serverTasks[1].beschreibung);
  pruefe('Ein sauberer Name bleibt unangetastet',
    serverTasks[2].name === 'sauber.person — Alles gut', serverTasks[2].name);
}

gruppe('Handles gegen UpPromote prüfen');
{
  const { doc, w, store } = await starte({
    speicher: MIT_UP,
    tasks: [
      // Handle im Task weicht ab — UpPromote kennt hey.mira
      { id: 'a1', name: 'falsch.geraten — Anka', status: 'hat sales', farbe: '#e16b16',
        beschreibung: 'x\nigfu-handle: falsch.geraten\nigfu-mail: anka.engl@example.test' },
      // Stimmt überein
      { id: 'a2', name: 'marakell.runs — Mara', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-handle: marakell.runs\nigfu-mail: a@b.test' },
      // Ohne Mailadresse nicht prüfbar
      { id: 'a3', name: 'ohne.mail — Niemand', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-handle: ohne.mail' },
    ],
    affiliates: [
      { first_name: 'Anka', last_name: 'Engl', email: 'anka.engl@example.test', instagram: 'hey.mira' },
      { first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' },
    ],
  });
  await klickKnopf(w, doc, 'Handles gegen UpPromote prüfen');
  await warte(w, 2000);
  const d = store.get('clickup:handle-zweifel:v1') || { liste: [] };
  pruefe('Genau eine Abweichung', d.liste.length === 1, JSON.stringify(d.liste));
  pruefe('Es ist die richtige',
    (d.liste[0] || {}).hier === 'falsch.geraten' && (d.liste[0] || {}).beiUp === 'hey.mira',
    JSON.stringify(d.liste[0]));
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die Liste steht im Panel', /Handle weicht von UpPromote ab \(1\)/.test(t), t.slice(0, 300));
  pruefe('Beide Handles werden genannt', /@falsch\.geraten/.test(t) && /@hey\.mira/.test(t), t.slice(0, 400));
}

gruppe('Ohne Abweichung steht im Panel nichts davon');
{
  const { doc, w } = await starte({
    speicher: MIT_UP,
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: marakell.runs\nigfu-mail: a@b.test' }],
    affiliates: [{ first_name: 'Mara', last_name: 'Kell', email: 'a@b.test', instagram: 'marakell.runs' }],
  });
  await klickKnopf(w, doc, 'Handles gegen UpPromote prüfen');
  await warte(w, 1800);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  pruefe('Kein Abschnitt', !/Handle weicht von UpPromote ab/.test(doc.querySelector('.igfu-body').textContent || ''));
}

// Der Prueflauf aus 9.6. Der Bestand hier bildet die drei belegten Faelle nach:
// a3 ist die Unterhaltung von Person A am Task von Person B (Handle aus der Kontaktkarte),
// a2 ist tilda_gerold_on_tour an Berits Task (Handle nur aus dem Zeilentitel,
// also schwach — und doch ein Befund, weil ClickUp den Handle als Markerzeile
// von a9 kennt), a5 ist die abweichende Benutzer-ID wie bei branded_content_ad
// an Opel. a1 und a10 sind die Gegenprobe: geratene Handles, die nichts belegt.
const WIDER_TASKS = [
  // Schwach geraten, und ClickUp kennt den Handle nirgends: kein Befund.
  { id: 'a1', name: 'nora.schmied — Nora', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-ig: W1\nigfu-handle: nora.schmied' },
  { id: 'a2', name: 'berit.ohnegrenzen — Berit', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-ig: W2\nigfu-handle: berit.ohnegrenzen' },
  // Traegt den Handle, der a2 ueberfuehrt — ohne eigene Unterhaltung.
  { id: 'a9', name: 'tilda_gerold_on_tour — Tilda', status: 'angeschrieben', farbe: '#87909e',
    beschreibung: 'x\nigfu-handle: tilda_gerold_on_tour' },
  { id: 'a3', name: 'lebenmitkatzenbande — Mirella Mertens', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W3\nigfu-handle: lebenmitkatzenbande' },
  // Stimmt ueberein. Der Handle ist absichtlich keiner aus THREADS, sonst
  // haengt die normale Zuordnungsautomatik hier eine Unterhaltung an.
  { id: 'a4', name: 'zoe.rollt — Zoe', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W4\nigfu-handle: zoe.rollt' },
  { id: 'a5', name: 'opel — Opel', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W5\nigfu-handle: opel\nigfu-iguser: 100000000001' },
  { id: 'a6', name: 'alt.konto — Alt', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W6\nigfu-handle: alt.konto', tags: ['karteileiche'] },
  { id: 'a7', name: 'eins.person — Eins', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W7\nigfu-handle: eins.person\nigfu-iguser: 100000000009' },
  { id: 'a8', name: 'zwei.person — Zwei', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-thread: W8\nigfu-handle: zwei.person\nigfu-iguser: 100000000009' },
  // Der geratene Handle steht nur an einer Karteileiche: kein Befund.
  { id: 'a10', name: 'rita.kls — Rita', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-ig: W10\nigfu-handle: rita.kls' },
  { id: 'a11', name: 'geist.konto — Geist', status: 'ongeboardet', farbe: '#87909e',
    beschreibung: 'x\nigfu-handle: geist.konto', tags: ['karteileiche'] },
];
const WIDER_HANDLES = {
  W1: { handle: 'nowhere.person', quelle: 'titel' },
  W2: { handle: 'tilda_gerold_on_tour', quelle: 'titel' },
  W3: { handle: 'limes_dore', quelle: 'karte' },
  W4: { handle: 'zoe.rollt', quelle: 'karte' },
  W5: { nutzer: '900000000004067' },
  W6: { handle: 'limes_dore', quelle: 'karte' },
  W10: { handle: 'geist.konto', quelle: 'titel' },
};

gruppe('Falsch verbundene Unterhaltungen finden');
{
  const { doc, w, store, aufrufe } = await starte({
    speicher: { ...MIT_CLICKUP, 'clickup:handles:v1': WIDER_HANDLES },
    tasks: WIDER_TASKS,
  });
  // Nur was dieser Knopf selbst ausloest, zaehlt. Vorher laeuft die normale
  // Zuordnung, und die darf schreiben.
  const vorher = aufrufe.length;
  await klickKnopf(w, doc, 'Falsch verbundene Unterhaltungen finden');
  await warte(w, 2000);
  const d = store.get('clickup:widersprueche:v1') || { liste: [] };
  const art = (g) => d.liste.filter((x) => x.grund === g);
  pruefe('Vier Befunde', d.liste.length === 4,
    JSON.stringify(d.liste.map((x) => x.grund + ':' + x.taskId)));
  pruefe('Der starke Handle-Widerspruch wird gefunden',
    art('handle').some((x) => x.taskId === 'a3' && x.imPostfach === 'limes_dore'
      && x.imTask === 'lebenmitkatzenbande'), JSON.stringify(art('handle')));
  pruefe('tilda_gerold_on_tour wird gefunden, obwohl der Handle nur aus dem Zeilentitel stammt',
    art('handle').some((x) => x.taskId === 'a2' && x.imPostfach === 'tilda_gerold_on_tour'),
    JSON.stringify(art('handle')));
  pruefe('Ein geratener Handle, den ClickUp nicht kennt, löst keinen Fehlalarm aus',
    !d.liste.some((x) => x.taskId === 'a1'), JSON.stringify(d.liste.map((x) => x.taskId)));
  pruefe('Die abweichende Benutzer-ID wird gefunden',
    art('nutzer').length === 1 && art('nutzer')[0].taskId === 'a5'
    && art('nutzer')[0].imPostfach === '900000000004067', JSON.stringify(art('nutzer')));
  pruefe('Zwei Tasks mit derselben Benutzer-ID werden gemeldet',
    art('doppelt').length === 1 && art('doppelt')[0].imPostfach === '100000000009'
    && [art('doppelt')[0].taskId, art('doppelt')[0].andere.taskId].sort().join(',') === 'a7,a8',
    JSON.stringify(art('doppelt')));
  pruefe('Der übereinstimmende Task bleibt außen vor', !d.liste.some((x) => x.taskId === 'a4'));
  pruefe('Die Karteileiche bleibt außen vor', !d.liste.some((x) => x.taskId === 'a6'));
  pruefe('Eine Karteileiche belegt keinen geratenen Handle',
    !d.liste.some((x) => x.taskId === 'a10'), JSON.stringify(d.liste.map((x) => x.taskId)));
  const link = (art('handle').find((x) => x.taskId === 'a2') || {}).link || '';
  pruefe('Der Link einer igfu-ig-Unterhaltung zeigt auf instagram.com',
    link === 'https://www.instagram.com/direct/t/W2/', link);
  const schreibend = aufrufe.slice(vorher)
    .filter((a) => a.methode === 'PUT' || a.methode === 'POST');
  pruefe('Der Prüflauf schreibt nichts nach ClickUp', schreibend.length === 0,
    JSON.stringify(schreibend.map((a) => a.methode + ' ' + a.pfad)));
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Die Liste steht im Panel', /Unterhaltung passt nicht zum Task \(4\)/.test(t), t.slice(0, 300));
  const ab = t.split('Unterhaltung passt nicht zum Task')[1] || '';
  pruefe('Beide Handles werden genannt',
    /@limes_dore/.test(ab) && /@lebenmitkatzenbande/.test(ab), ab.slice(0, 600));
  pruefe('Kein Knopf repariert etwas',
    ![...doc.querySelectorAll('.igfu-body button')]
      .some((b) => /Reparieren|Richtigstellen|Abhängen|Lösen|Trennen/i.test(b.textContent)),
    [...doc.querySelectorAll('.igfu-body button')].map((b) => b.textContent).join('|'));
}

gruppe('Ohne falsche Verbindung steht im Panel nichts davon');
{
  const { doc, w } = await starte({
    speicher: { ...MIT_CLICKUP, 'clickup:handles:v1': { W4: { handle: 'zoe.rollt', quelle: 'karte' } } },
    tasks: [WIDER_TASKS[4]],
  });
  await klickKnopf(w, doc, 'Falsch verbundene Unterhaltungen finden');
  await warte(w, 1800);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  pruefe('Kein Abschnitt',
    !/Unterhaltung passt nicht zum Task/.test(doc.querySelector('.igfu-body').textContent || ''));
}

gruppe('Kurze Namen werden vorgeschlagen, nicht verbunden');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007295', titel: 'Anka', vorschau: 'You: Hi Anka,', zeit: '2h' }],
    tasks: [{ id: 'a1', name: 'hey.mira — Anka', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'x\nigfu-handle: hey.mira' }],
  });
  klick(w, doc.querySelector('#igfu-refresh'));
  await warte(w, 2500);
  pruefe('Nicht von selbst verbunden',
    !/igfu-ig/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Vorschlag steht im Panel', /Vorschlag: Anka/.test(t), t.slice(0, 400));
  const uebernehmen = [...doc.querySelectorAll('.igfu-link')].find((b) => b.textContent === 'Übernehmen');
  pruefe('Es gibt einen Übernehmen-Knopf', !!uebernehmen);
  if (uebernehmen) {
    klick(w, uebernehmen);
    await warte(w, 1500);
  }
  pruefe('Nach dem Klick ist sie verbunden',
    /igfu-ig:\s*90000000000007295/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Mit Instagram-Link',
    /instagram\.com\/direct\/t\/90000000000007295/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Bei zwei gleichnamigen Tasks gibt es keinen Vorschlag');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007296', titel: 'Anka', vorschau: 'Hallo', zeit: '2h' }],
    tasks: [
      { id: 'a1', name: 'eine.anka — Anka', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'x\nigfu-handle: eine.anka' },
      { id: 'a2', name: 'andere.anka — Anka', status: 'ongeboardet', farbe: '#b660e0', beschreibung: 'x\nigfu-handle: andere.anka' },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Kein Vorschlag', !/Vorschlag:/.test(t), t.slice(0, 400));
  pruefe('Kein Übernehmen-Knopf',
    ![...doc.querySelectorAll('.igfu-link')].some((b) => b.textContent === 'Übernehmen'));
}

gruppe('Die geöffnete Unterhaltung verrät den Handle');
{
  // In der Liste heisst die Zeile nur „Anka" — zu kurz zum Zuordnen. Im
  // Gespraechskopf steht dagegen der Profillink mit dem echten Handle.
  const { doc, w, store, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000006652', titel: 'Anka', vorschau: 'You: Hi Anka,', zeit: '2h' }],
    igOffen: { tid: '900000000006652', handle: 'hey.mira', titel: 'Anka' },
    tasks: [{ id: 'a1', name: 'hey.mira — Anka', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'x\nigfu-handle: hey.mira' }],
  });
  await warte(w, 4000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Der Handle wurde gelesen',
    (handles['900000000006652'] || {}).handle === 'hey.mira', JSON.stringify(handles['900000000006652']));
  pruefe('Die Quelle ist die Kontaktkarte',
    (handles['900000000006652'] || {}).quelle === 'karte', JSON.stringify(handles['900000000006652']));
  pruefe('Der Task wurde verbunden',
    /igfu-ig:\s*900000000006652/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Mit Instagram-Link',
    /instagram\.com\/direct\/t\/900000000006652/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Das eigene Konto wird nicht für das Gegenüber gehalten');
{
  // Ohne Gegenueber bleibt nur der Link auf das eigene Konto in der Leiste —
  // und der traegt keinen Text.
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000006652', titel: 'Anka', vorschau: 'Hallo', zeit: '2h' }],
  });
  await warte(w, 2000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Kein Handle aus der Navigationsleiste',
    !(handles['900000000006652'] || {}).handle, JSON.stringify(handles['900000000006652']));
}

gruppe('Eine Zeile ohne eigenen Text borgt sich keinen fremden Namen');
{
  // Die zweite Zeile traegt ihren Namen nicht selbst. Ohne Schranke klettert
  // das Skript auf der Suche nach Text bis in den Behaelter, der alle Zeilen
  // enthaelt, und nimmt den Namen der ersten. Genau so bekam der Task von
  // am 14.10.2026 mehrere Tasks den Namen einer fremden Zeile — einer sogar
  // den Handle einer wildfremden Person.
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '111000111', titel: 'Erste Zeile', vorschau: 'Hallo', zeit: '2h' },
      { id: '222000222', titel: 'Zweite Zeile', ohneText: true },
    ],
  });
  await warte(w, 2500);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Die textlose Zeile wird übersprungen',
    !handles['222000222'], JSON.stringify(handles['222000222']));
  pruefe('Die Zeile mit Text wird normal versorgt',
    doc.querySelectorAll('.igfu-tags').length === 1,
    String(doc.querySelectorAll('.igfu-tags').length));
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const panel = doc.querySelector('.igfu-body').textContent || '';
  pruefe('Der Name der ersten Zeile taucht nicht zweimal auf',
    (panel.match(/Erste Zeile/g) || []).length <= 1, panel.slice(0, 400));
}

gruppe('Die Benutzer-ID wird am Task verankert');
{
  const { w, store, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '333000333', titel: 'Zweitname', vorschau: 'Hallo', zeit: '2h', nutzer: '4100000044' }],
    igOffen: { tid: '333000333', handle: 'zzz.zweitname', titel: 'Zweitname' },
    tasks: [{ id: 'c1', name: 'zzz.zweitname — Zweitname', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'x\nigfu-handle: zzz.zweitname' }],
  });
  await warte(w, 4000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Die ID steht im Speicher',
    (handles['333000333'] || {}).nutzer === '4100000044', JSON.stringify(handles['333000333']));
  pruefe('Die ID steht als Markerzeile am Task',
    /igfu-iguser:\s*4100000044/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Dieselbe Person in zwei Postfächern bleibt ein Task');
{
  // Am 14.10.2026 an der echten Liste gemessen: dieselbe Person als
  // Partner-Nachricht und als normale DM —
  // zwei Kennungen, aber dieselbe Benutzer-ID. Ueber den Namen waere das nicht
  // zu entscheiden, ueber die ID schon.
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '100000000000002', titel: 'Zweitname', vorschau: 'Hallo', zeit: '2h', nutzer: '4100000044' }],
    tasks: [{ id: 'c1', name: 'zzz.zweitname — Zweitname', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'Unterhaltung\nigfu-ig: 2100000000000001\nigfu-handle: zzz.zweitname\nigfu-iguser: 4100000044' }],
  });
  await warte(w, 4000);
  pruefe('Kein zweiter Task', serverTasks.length === 1, String(serverTasks.length));
  pruefe('Die zweite Unterhaltung hängt am selben Task',
    /igfu-ig:\s*100000000000002/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Die erste bleibt stehen',
    /igfu-ig:\s*2100000000000001/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Ein schon verbundener Task bekommt die Benutzer-ID nachgetragen');
{
  // Geschrieben wird die ID sonst allein beim Verknüpfen. Ohne dieses
  // Nachtragen bekäme nur Neues einen Schlüssel, und der ganze Bestand — rund
  // zweihundert Tasks, die ihre Unterhaltung längst haben — bliebe ohne.
  const { w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '444000444', titel: 'Schon verbunden', vorschau: 'Hallo', zeit: '2h', nutzer: '4100000011' }],
    tasks: [{ id: 'a1', name: 'zzz.verbunden — Schon Verbunden', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'Unterhaltung\nigfu-ig: 444000444\nigfu-handle: zzz.verbunden' }],
  });
  await warte(w, 3000);
  pruefe('Die Markerzeile wurde nachgetragen',
    /igfu-iguser:\s*4100000011/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Die bestehende Unterhaltung bleibt stehen',
    /igfu-ig:\s*444000444/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Auch in einer Partner-Unterhaltung wird der Handle gelesen');
{
  // Dort trägt kein Profillink Text, und der Schrägstrich am Ende fehlt. Bis
  // 7.6 fand der Leser deshalb nichts, und Partner ohne sprechenden
  // Anzeigenamen blieben dauerhaft unverbunden.
  const { w, store, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '9000000000007831', titel: 'zzz', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: '9000000000007831', handle: 'zzz.auf.zeit', partner: true },
    tasks: [{ id: 'a1', name: 'zzz.auf.zeit — Zzz Aufzeit', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: zzz.auf.zeit' }],
  });
  await warte(w, 4000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Der Handle wurde gelesen',
    (handles['9000000000007831'] || {}).handle === 'zzz.auf.zeit',
    JSON.stringify(handles['9000000000007831']));
  pruefe('Der Task wurde darüber verbunden',
    /igfu-ig:\s*9000000000007831/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Ein geratener Handle blockiert den richtigen nicht');
{
  // „zzz" ist handle-förmig, aber nur der Anzeigename von zzz.auf.zeit. Er
  // darf gemerkt werden — er darf nur nicht verhindern, dass die geöffnete
  // Unterhaltung den echten Handle nachliefert. Bis 7.7 tat er genau das.
  const { w, store, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '990000990', titel: 'zzz', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: '990000990', handle: 'zzz.auf.zeit', partner: true },
    tasks: [{ id: 'a1', name: 'zzz.auf.zeit — Zzz Aufzeit', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: zzz.auf.zeit' }],
  });
  await warte(w, 4000);
  const handles = store.get('clickup:handles:v1') || {};
  pruefe('Der echte Handle setzt sich durch',
    (handles['990000990'] || {}).handle === 'zzz.auf.zeit', JSON.stringify(handles['990000990']));
  pruefe('Und der Task wird verbunden',
    /igfu-ig:\s*990000990/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
}

gruppe('Das eigene Konto wird nie für das Gegenüber gehalten');
{
  // In manchen Partner-Unterhaltungen ist das Gegenüber gar nicht verlinkt.
  // Dann bleibt nur die Navigationsleiste übrig — und die gehört dir. In 7.7
  // galt „bleibt genau einer übrig, nimm ihn", und so bekamen vier
  // Creator-Tasks „tzampasfood" als Handle eingetragen.
  const { w, store, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '550000550', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: '550000550', handle: 'egal', nurLeiste: true },
    tasks: [{ id: 'a1', name: 'zzz.jemand — Zzz Jemand', status: 'ongeboardet', farbe: '#b660e0',
              beschreibung: 'x\nigfu-handle: zzz.jemand' }],
  });
  await warte(w, 4000);
  const eintrag = (store.get('clickup:handles:v1') || {})['550000550'] || {};
  pruefe('Kein Handle gemerkt', !eintrag.handle, JSON.stringify(eintrag));
  pruefe('Erst recht nicht das eigene Konto',
    eintrag.handle !== 'tzampasfood', JSON.stringify(eintrag));
  pruefe('Kein Task wurde umbenannt',
    serverTasks[0].name === 'zzz.jemand — Zzz Jemand', serverTasks[0].name);
}

gruppe('Ein früher falsch gelesener Handle wird entgiftet');
{
  // Nach dem Fehler aus 7.7 steht in manchen Einträgen das eigene Konto als
  // Handle, mit Güte „karte". Gleiche Güte überschreibt nicht, also bliebe er
  // für immer stehen und würde jede bessere Quelle blockieren.
  const { w, store } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'ig:selbst:v1': 'tzampasfood',
      'clickup:handles:v1': {
        '660000660': { handle: 'tzampasfood', quelle: 'karte', bild: '900000001' },
        '660000661': { handle: 'echt.person', quelle: 'karte', bild: '900000002' },
      },
    },
    ig: [{ id: '660000660', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
  });
  await warte(w, 3000);
  const alle = store.get('clickup:handles:v1') || {};
  pruefe('Das eigene Konto ist aus dem Speicher raus',
    !(alle['660000660'] || {}).handle, JSON.stringify(alle['660000660']));
  pruefe('Fremde Handles bleiben unangetastet',
    (alle['660000661'] || {}).handle === 'echt.person', JSON.stringify(alle['660000661']));
}

gruppe('Beim Abgleich entsteht kein Tag ohne Namen');
{
  // Zwei Aufrufe von cuTagSichern() hatten das Argument vergessen. Der Tag
  // hieß dadurch „undefined", ClickUp lehnt das mit Fehler 400 ab — und auf
  // einem frisch eingerichteten Arbeitsplatz scheiterte jeder Abgleich daran.
  // Bei Josia fiel es nicht auf, weil in seinem Space irgendwann ein Tag
  // dieses Namens entstanden war und die Prüfung ihn fand.
  const { doc, w, spaceTags } = await starte({
    speicher: MIT_CLICKUP,
    tags: [],
    tasks: [],
  });
  await klickKnopf(w, doc, 'Lokale Follow-ups übernehmen');
  await warte(w, 1500);
  pruefe('Kein Tag „undefined" angelegt',
    !spaceTags.some((t) => String(t) === 'undefined'), JSON.stringify(spaceTags));
  pruefe('Der Follow-up-Tag wurde angelegt', spaceTags.includes(TAG), JSON.stringify(spaceTags));
}

gruppe('Auch „Verbindung prüfen" legt keinen Tag ohne Namen an');
{
  const { doc, w, spaceTags } = await starte({ speicher: MIT_CLICKUP, tags: [], tasks: [] });
  await klickKnopf(w, doc, 'Verbindung prüfen');
  await warte(w, 1500);
  pruefe('Kein Tag „undefined" angelegt',
    !spaceTags.some((t) => String(t) === 'undefined'), JSON.stringify(spaceTags));
  pruefe('Der Follow-up-Tag wurde angelegt', spaceTags.includes(TAG), JSON.stringify(spaceTags));
}

gruppe('„Handles nachtragen" steht ganz oben');
{
  // Nach jedem „Übernehmen" wird das Panel neu aufgebaut und springt an den
  // Anfang. Stand der Abschnitt unten, musste man sich nach jedem einzelnen
  // Handle wieder hinunterscrollen — bei mehreren Dutzend Lücken ist das die
  // eigentliche Arbeit.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'Ohne Handle Jemand', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: 'aus UpPromote', tags: ['handle-fehlt'] },
      { id: 'a2', name: 'zzz.wer — Zzz Wer', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'x\nigfu-handle: zzz.wer' },
    ],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = doc.querySelector('.igfu-body').textContent || '';
  const handles = t.indexOf('Handles nachtragen');
  pruefe('Der Abschnitt ist da', handles >= 0, t.slice(0, 200));
  for (const spaeter of ['Unterhaltungen ohne Task', 'Tasks ohne Unterhaltung', 'Follow-ups']) {
    const i = t.indexOf(spaeter);
    pruefe('Vor „' + spaeter + '"', i < 0 || handles < i, 'Handles bei ' + handles + ', ' + spaeter + ' bei ' + i);
  }
  pruefe('Nur die Diagnosezeile steht davor',
    t.slice(0, handles).includes('Unterhaltungen gerade im Dokument'), t.slice(0, handles).slice(0, 160));
}

gruppe('Vorlagen: der Knopf sitzt in der Verfassen-Zeile');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [{ id: 'v1', titel: 'Ad-Codes', text: 'So geht das.' }],
  });
  await warte(w, 2000);
  pruefe('Der Knopf ist da', !!doc.querySelector('.igfu-vl-knopf'));
  pruefe('Und zwar in der Verfassen-Zeile',
    !!doc.getElementById('vzeile') && !!doc.getElementById('vzeile').querySelector('.igfu-vl-knopf'));
  pruefe('Nicht doppelt', doc.querySelectorAll('.igfu-vl-knopf').length === 1,
    String(doc.querySelectorAll('.igfu-vl-knopf').length));
}

gruppe('Vorlagen kommen aus ClickUp, nicht aus dem lokalen Speicher');
{
  // Der Grund für den Umbau: Josia arbeitet an zwei Rechnern, Clea an einem
  // dritten. Der GM-Speicher liegt pro Browser — ClickUp haben alle.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Ad-Codes', text: 'Schau dir die Anleitung an.' },
      { id: 'v2', titel: 'Versand', text: 'Die Box ist raus.' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  const t = doc.querySelector('.igfu-vl-panel').textContent || '';
  pruefe('Beide Vorlagen stehen im Panel', /Ad-Codes/.test(t) && /Versand/.test(t), t.slice(0, 200));
}

gruppe('Vorlagen: Klick setzt den Text mehrzeilig ein');
{
  const text = 'Hi,\n\nschau mal hier:\nhttps://example.invalid\n\nGruß\nJosia';
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [{ id: 'v1', titel: 'Lang', text }],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  // Nicht blind klicken: Fehlt der Eintrag, soll die Prüfung rot werden und
  // nicht die ganze Suite abbrechen — sonst ist jeder Folgefehler unlesbar.
  const eintrag = doc.querySelector('.igfu-vl-text');
  pruefe('Die Vorlage steht im Panel', !!eintrag,
    (doc.querySelector('.igfu-vl-panel') || {}).textContent);
  if (eintrag) { klick(w, eintrag); await warte(w, 300); }
  const drin = doc.querySelector('div[role="textbox"]').textContent;
  pruefe('Der Text steht vollständig im Feld', drin === text, JSON.stringify(drin));
  pruefe('Die Leerzeilen sind erhalten', /\n\n/.test(drin), JSON.stringify(drin));
  pruefe('Das Panel ist zu', !doc.querySelector('.igfu-vl-panel'));
}

gruppe('Vorlagen: Neuanlegen schreibt nach ClickUp');
{
  const { doc, w, vorlagenTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  klick(w, [...doc.querySelectorAll('.igfu-done')].find((b) => b.textContent === 'Neu'));
  const felder = doc.querySelectorAll('.igfu-vl-form .igfu-vl-feld');
  felder[0].value = 'Begrüßung';
  felder[1].value = 'Hallo und willkommen!';
  klick(w, [...doc.querySelectorAll('.igfu-done')].find((b) => b.textContent === 'Sichern'));
  await warte(w, 1500);
  pruefe('Die Vorlage liegt in ClickUp', vorlagenTasks.length === 1, JSON.stringify(vorlagenTasks));
  pruefe('Mit Titel und Text',
    (vorlagenTasks[0] || {}).titel === 'Begrüßung' && (vorlagenTasks[0] || {}).text === 'Hallo und willkommen!',
    JSON.stringify(vorlagenTasks[0]));
}

gruppe('Vorlagen: „In ClickUp öffnen" trifft die richtige Adresse');
{
  // Die Adresse braucht die Workspace-Kennung. Ohne sie antwortet ClickUp mit
  // 404 — am 22.10.2026 gemeldet, nachdem ich die Kennung entfernt hatte, um
  // sie nicht ins öffentliche Repo zu schreiben. Sie wird jetzt zur Laufzeit
  // geholt.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [{ id: 'v1', titel: 'Eins', text: 'Text' }],
  });
  await warte(w, 2000);
  let geoeffnet = '';
  w.open = (u) => { geoeffnet = String(u); return null; };
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  const knopf = [...doc.querySelectorAll('.igfu-link')].find((b) => b.textContent === 'In ClickUp öffnen');
  pruefe('Der Knopf ist da', !!knopf);
  if (knopf) { klick(w, knopf); await warte(w, 1200); }
  pruefe('Die Workspace-Kennung steht in der Adresse',
    /app\.clickup\.com\/900000009\//.test(geoeffnet), geoeffnet || '(nichts geöffnet)');
  pruefe('Und die Listen-Kennung',
    /\/v\/l\/li\/900000000002$/.test(geoeffnet), geoeffnet || '(nichts geöffnet)');
}

gruppe('Vorlagen: die Farben folgen Instagram, nicht festen Werten');
{
  // Bis 8.1 standen hier feste Farben. Im dunklen Modus war der Knopf dadurch
  // kaum zu sehen und die Schrift im Formular hell auf hell. Instagram liefert
  // seine Farben als CSS-Variablen; wer die benutzt, folgt dem Modus von
  // allein — auch wenn in der Oberfläche umgeschaltet wird.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [{ id: 'v1', titel: 'Eins', text: 'Text' }],
  });
  await warte(w, 1500);
  const stil = doc.getElementById('igfu-style');
  pruefe('Der Stilblock ist da', !!stil);
  const css = (stil && stil.textContent) || '';
  // Nur der Vorlagen-Teil, sonst erwischt die Prüfung fremde Regeln, die
  // feste Farben haben dürfen.
  const vonHier = css.indexOf('.igfu-vl-knopf');
  const bisHier = css.indexOf('.igfu-vl-gross');
  const vlTeil = css.slice(vonHier, bisHier >= 0 ? css.indexOf('}', bisHier) + 1 : undefined);
  pruefe('Die Schriftfarbe kommt von Instagram',
    /color:\s*rgb\(var\(--ig-primary-text/.test(vlTeil), vlTeil.slice(0, 200));
  pruefe('Der Hintergrund des Panels auch',
    /background:\s*rgb\(var\(--ig-elevated-background/.test(vlTeil), vlTeil.slice(0, 400));
  pruefe('Die Eingabefelder auch',
    /\.igfu-vl-feld[^}]*color:\s*rgb\(var\(--ig-primary-text/.test(vlTeil), vlTeil.slice(-500));
  pruefe('Keine festen Hex-Farben mehr im Vorlagen-Teil',
    !/#[0-9a-fA-F]{3,6}/.test(vlTeil), (vlTeil.match(/#[0-9a-fA-F]{3,6}/g) || []).join(' '));
}

gruppe('Vorlagen: fehlende Liste erklärt sich');
{
  // Ohne die Liste darf es keine stumme Fehlfunktion geben — die Meldung muss
  // sagen, was zu tun ist.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: null,
  });
  await warte(w, 2000);
  pruefe('Der Knopf ist trotzdem da', !!doc.querySelector('.igfu-vl-knopf'));
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1500);
  const meldung = doc.body.textContent || '';
  pruefe('Es gibt einen Hinweis auf die fehlende Liste',
    /Standardnachrichten/.test(meldung), meldung.slice(-300));
}

gruppe('Vorlagen: die Vorschauzeile zeigt nicht nur die Anrede');
{
  // Vorher nahm die Vorschau die erste nicht leere Zeile. Unsere Vorlagen
  // beginnen fast alle mit „Hi," auf eigener Zeile — es stand also bei jeder
  // Vorlage dasselbe da und man musste raten. Jetzt werden die Umbrueche zu
  // Leerzeichen, abgeschnitten wird per CSS.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Probeware', text: 'Hi,\nklar! Probieren kommt zuerst.\n\nGruß\nJosia' },
      { id: 'v2', titel: 'Bedingungen', text: 'Hi,\ngibt keine Bedingungen.' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  const vorschauen = [...doc.querySelectorAll('.igfu-vl-vorschau')].map((e) => e.textContent);
  pruefe('Zwei Vorschauzeilen', vorschauen.length === 2, JSON.stringify(vorschauen));
  pruefe('Keine steht nur auf der Anrede',
    vorschauen.every((t) => t !== 'Hi,'), JSON.stringify(vorschauen));
  pruefe('Die erste zeigt den Satz dahinter',
    (vorschauen[0] || '').startsWith('Hi, klar! Probieren kommt zuerst.'), JSON.stringify(vorschauen[0]));
  pruefe('Kein Umbruch mehr drin',
    vorschauen.every((t) => !/\n/.test(t)), JSON.stringify(vorschauen));
  pruefe('Die beiden sind unterscheidbar', vorschauen[0] !== vorschauen[1], JSON.stringify(vorschauen));
}

gruppe('Vorlagen: Kuerzel des Urhebers und Filter danach');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Probeware', text: 'Von Josia.', wer: 'Josia Loos' },
      { id: 'v2', titel: 'Bedingungen', text: 'Auch von Josia.', wer: 'Josia Loos' },
      { id: 'v3', titel: 'Versand', text: 'Von Clea.', wer: 'Clea Wendt' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);

  const kuerzel = [...doc.querySelectorAll('.igfu-vl-kuerzel')].map((e) => e.textContent);
  pruefe('Jede Vorlage traegt ein Kuerzel', kuerzel.length === 3, JSON.stringify(kuerzel));
  pruefe('Die Kuerzel sind richtig gebildet',
    kuerzel.filter((k) => k === 'JL').length === 2 && kuerzel.includes('CW'), JSON.stringify(kuerzel));
  const hinweis = [...doc.querySelectorAll('.igfu-vl-kuerzel')].map((e) => e.title);
  pruefe('Der vollstaendige Name steht im Hinweis',
    hinweis.some((h) => h === 'Angelegt von Clea Wendt'), JSON.stringify(hinweis));

  const knoepfe = [...doc.querySelectorAll('.igfu-vl-wer')];
  pruefe('Die Filterleiste hat Alle plus zwei Personen', knoepfe.length === 3,
    JSON.stringify(knoepfe.map((b) => b.textContent)));
  pruefe('Zu Beginn steht sie auf Alle',
    (knoepfe[0] || {}).className && knoepfe[0].className.includes('igfu-vl-wer-an'),
    (knoepfe[0] || {}).className);

  const cw = knoepfe.find((b) => b.textContent === 'CW');
  pruefe('Cleas Knopf ist da', !!cw);
  if (cw) { klick(w, cw); await warte(w, 300); }
  let titel = [...doc.querySelectorAll('.igfu-vl-titel')].map((e) => e.textContent);
  pruefe('Jetzt steht nur Cleas Vorlage da',
    titel.length === 1 && /Versand/.test(titel[0]), JSON.stringify(titel));

  const jl = [...doc.querySelectorAll('.igfu-vl-wer')].find((b) => b.textContent === 'JL');
  if (jl) { klick(w, jl); await warte(w, 300); }
  titel = [...doc.querySelectorAll('.igfu-vl-titel')].map((e) => e.textContent);
  pruefe('Und auf JL gestellt die beiden von Josia', titel.length === 2, JSON.stringify(titel));

  const alle = [...doc.querySelectorAll('.igfu-vl-wer')].find((b) => b.textContent === 'Alle');
  if (alle) { klick(w, alle); await warte(w, 300); }
  pruefe('Zurueck auf Alle sind wieder drei da',
    doc.querySelectorAll('.igfu-vl-titel').length === 3);
}

gruppe('Vorlagen: der Filter wirkt nicht still weiter');
{
  // Ein Filter, der das naechste Oeffnen ueberlebt, laesst einen Text
  // vermissen, den es sehr wohl gibt. Darum: beim Oeffnen immer alles.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Probeware', text: 'Von Josia.', wer: 'Josia Loos' },
      { id: 'v3', titel: 'Versand', text: 'Von Clea.', wer: 'Clea Wendt' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  const cw = [...doc.querySelectorAll('.igfu-vl-wer')].find((b) => b.textContent === 'CW');
  pruefe('Cleas Knopf ist da', !!cw);
  if (cw) { klick(w, cw); await warte(w, 300); }
  pruefe('Gefiltert ist es eine', doc.querySelectorAll('.igfu-vl-titel').length === 1);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 300);
  pruefe('Das Panel ist zu', !doc.querySelector('.igfu-vl-panel'));
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  pruefe('Beim naechsten Oeffnen stehen wieder beide da',
    doc.querySelectorAll('.igfu-vl-titel').length === 2,
    JSON.stringify([...doc.querySelectorAll('.igfu-vl-titel')].map((e) => e.textContent)));
}

gruppe('Vorlagen: bei einem Urheber gibt es keine Filterleiste');
{
  // Eine Leiste mit genau einer Person waehlt nichts aus und kostet nur Platz.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Probeware', text: 'Von Josia.', wer: 'Josia Loos' },
      { id: 'v2', titel: 'Bedingungen', text: 'Auch von Josia.', wer: 'Josia Loos' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  pruefe('Keine Leiste', !doc.querySelector('.igfu-vl-leiste'));
  pruefe('Die Kuerzel stehen trotzdem da',
    doc.querySelectorAll('.igfu-vl-kuerzel').length === 2);
}

gruppe('Vorlagen: ohne Urheber bleibt das Kuerzel weg');
{
  // ClickUp liefert den creator nicht immer. Dann steht lieber nichts da als
  // etwas Erfundenes — und die Vorlage darf nicht unauffindbar werden.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [
      { id: 'v1', titel: 'Namenlos', text: 'Ohne Urheber.' },
      { id: 'v2', titel: 'Von Clea', text: 'Mit Urheber.', wer: 'Clea Wendt' },
    ],
  });
  await warte(w, 2000);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  pruefe('Nur eine traegt ein Kuerzel',
    doc.querySelectorAll('.igfu-vl-kuerzel').length === 1);
  pruefe('Beide stehen unter Alle in der Liste',
    doc.querySelectorAll('.igfu-vl-titel').length === 2);
  pruefe('Keine Leiste, weil nur ein Urheber bekannt ist',
    !doc.querySelector('.igfu-vl-leiste'));
}

gruppe('Benutzer-ID: auch als Relay-Referenz lesbar');
{
  // Bis Oktober 2026 stand die ID als `id` am Nutzerobjekt. Seit einem Umbau
  // liefert Instagram dort nur noch { __id: 'XDTUserDict:<id>' } und kein `id`
  // mehr — gemessen am 23.10.2026. Dadurch lief die ID still auf den
  // Leerstring, und neue Tasks bekamen keine `igfu-iguser:`-Zeile mehr.
  // Dieselbe ID-Welt wie vorher: in ClickUp steht bei reimann_floris
  // `igfu-iguser: 900000085`, im DOM `XDTUserDict:900000085`.
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris Reimann', vorschau: 'Hallo', zeit: '2h',
           nutzerRef: '900000085' }],
  });
  await warte(w, 2500);
  const h = (store.get('clickup:handles:v1') || {})['900000000001472'] || {};
  pruefe('Die ID wurde gelesen', h.nutzer === '900000085', JSON.stringify(h));
}

gruppe('Benutzer-ID: die alte Form zaehlt weiter');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'Hallo', zeit: '2h', nutzer: '900000085' }],
  });
  await warte(w, 2500);
  const h = (store.get('clickup:handles:v1') || {})['900000000001472'] || {};
  pruefe('Auch mit id am Objekt', h.nutzer === '900000085', JSON.stringify(h));
}

gruppe('Postfach-Art wird gemerkt, nicht geraten');
{
  // An der Kennung ist die Herkunft nicht abzulesen: am 23.10.2026 gemessen
  // tragen normale DMs 15- bis 17-stellige Kennungen, Partner-Unterhaltungen
  // 16- bis 17-stellige. Deshalb kommt die Art aus thread_subtype.
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h', postfach: 'normal' },
      { id: '9000000000008926', titel: 'Luna', vorschau: 'b', zeit: '3h', postfach: 'partner' },
      { id: '999000999', titel: 'Ohne', vorschau: 'c', zeit: '4h' },
    ],
  });
  await warte(w, 2500);
  const arten = store.get('igfu:postfachart:v1') || {};
  pruefe('Normale DM erkannt', arten['900000000001472'] === 'normal', JSON.stringify(arten));
  pruefe('Partner-Unterhaltung erkannt', arten['9000000000008926'] === 'partner', JSON.stringify(arten));
  pruefe('Ohne Untertyp wird nichts eingetragen', !arten['999000999'], JSON.stringify(arten));
}

gruppe('Kopfleiste: Status und Follow-up neben dem Namen');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris Reimann', vorschau: 'a', zeit: '2h', postfach: 'normal' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'erster content',
              farbe: '#008844', beschreibung: 'x\nigfu-ig: 900000000001472' }],
  });
  await warte(w, 3000);
  const leiste = doc.querySelector('.igfu-kopf');
  pruefe('Die Leiste ist da', !!leiste);
  pruefe('Sie haengt an der Unterhaltung', leiste && leiste.dataset.tid === '900000000001472',
    leiste && leiste.dataset.tid);
  pruefe('Sie steht neben dem Namensblock, nicht irgendwo',
    !!(leiste && leiste.previousElementSibling && leiste.previousElementSibling.querySelector('h2')),
    leiste && leiste.previousElementSibling && leiste.previousElementSibling.tagName);
  const crm = leiste && leiste.querySelector('[data-kind="crm"]');
  pruefe('Der Status steht dran', crm && crm.textContent === 'erster content', crm && crm.textContent);
  pruefe('In der Farbe des Status',
    crm && /(#008844|rgb\(0,\s*136,\s*68\))/i.test(crm.style.background || ''),
    crm && crm.style.background);
  pruefe('Der Follow-up-Knopf ist auch da', !!(leiste && leiste.querySelector('[data-kind="followup"]')));
}

gruppe('Kopfleiste: ohne Task steht dort CRM +');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris Reimann', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
  });
  await warte(w, 3000);
  const crm = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Der Anlegen-Knopf steht da', crm && crm.textContent === 'CRM +', crm && crm.textContent);
}

gruppe('Kopfleiste: das eigene Konto wird nicht fuer das Gegenueber gehalten');
{
  // Auf der Seite stehen mehrere h2: das eigene Konto links, das Gegenueber im
  // Kopf, dazu das eigene Panel. Bleibt nicht genau eines uebrig, wird nichts
  // eingehaengt — lieber keine Leiste als eine an der falschen Stelle.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
  });
  await warte(w, 3000);
  const leiste = doc.querySelector('.igfu-kopf');
  pruefe('Genau eine Leiste', doc.querySelectorAll('.igfu-kopf').length === 1,
    String(doc.querySelectorAll('.igfu-kopf').length));
  pruefe('Nicht am eigenen Konto',
    !!(leiste && !/tzampasfood/.test(leiste.previousElementSibling.textContent || '')),
    leiste && leiste.previousElementSibling.textContent);
}

gruppe('Postfach-Knopf: gruen und klickbar, wenn es die Person zweimal gibt');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '900000000001472', titel: 'Luna', vorschau: 'a', zeit: '2h', postfach: 'normal' },
      { id: '9000000000008926', titel: 'Luna', vorschau: 'b', zeit: '3h', postfach: 'partner' },
    ],
    igOffen: { tid: '900000000001472', handle: 'lunaa_sophie', titel: 'Luna' },
    tasks: [{ id: 'a1', name: 'lunaa_sophie — LUNA', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-ig: 9000000000008926' }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Der Knopf ist da', !!k);
  pruefe('Er steht auf gruen', k && k.classList.contains('on'), k && k.className);
  pruefe('Er ist klickbar', k && !k.disabled);
  pruefe('Er nennt das andere Postfach', k && k.textContent === 'Partner-Postfach', k && k.textContent);
  pruefe('Und kennt die Gegenstelle', k && k.dataset.ziel === '9000000000008926', k && k.dataset.ziel);
}

gruppe('Postfach-Knopf: rot und tot, wenn es die Person nur einmal gibt');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h', postfach: 'normal' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Nicht gruen', k && !k.classList.contains('on'), k && k.className);
  pruefe('Nicht klickbar', k && k.disabled === true);
  pruefe('Und sagt, dass es nur eines gibt', k && k.textContent === 'Nur normal', k && k.textContent);
}

gruppe('Postfach-Knopf: ungesehene Gegenstelle ist trotzdem klickbar');
{
  // Der Regelfall, nicht die Ausnahme. Die zweite Unterhaltung des Tasks hat
  // dieses Geraet noch nie in einer Liste gesehen — beide Listen halten nur
  // rund 15 bis 20 Zeilen vor, alles darunter bleibt ungesehen. Bis 8.8 blieb
  // der Knopf deshalb bei fast jedem Kontakt grau.
  //
  // Zum Oeffnen genuegt die Kennung: beide Postfaecher liegen unter derselben
  // Adressform. Welches es ist, wird *nicht* erraten.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Luna', vorschau: 'a', zeit: '2h', postfach: 'normal' }],
    igOffen: { tid: '900000000001472', handle: 'lunaa_sophie', titel: 'Luna' },
    tasks: [{ id: 'a1', name: 'lunaa_sophie — LUNA', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-ig: 9000000000008926' }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Steht auf gruen', k && k.classList.contains('on'), k && k.className);
  pruefe('Ist klickbar', k && !k.disabled);
  pruefe('Mit der ungesehenen Kennung als Ziel',
    k && k.dataset.ziel === '9000000000008926', k && k.dataset.ziel);
  pruefe('Behauptet aber kein Postfach, obwohl diese hier normal ist',
    k && k.textContent === 'Andere Unterhaltung', k && k.textContent);
}

gruppe('Postfach-Knopf: zwei nachweislich gleiche Arten sind keine Gegenstelle');
{
  // Beide Kennungen sind gesehen worden und liegen im selben Postfach. Dann
  // ist die Gegenstelle nicht erschlossen, sondern widerlegt.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [
      { id: '900000000001472', titel: 'Luna', vorschau: 'a', zeit: '2h', postfach: 'normal' },
      { id: '900000000001070', titel: 'Luna', vorschau: 'b', zeit: '3h', postfach: 'normal' },
    ],
    igOffen: { tid: '900000000001472', handle: 'lunaa_sophie', titel: 'Luna' },
    tasks: [{ id: 'a1', name: 'lunaa_sophie — LUNA', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-ig: 900000000001070' }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Bleibt rot', k && !k.classList.contains('on'), k && k.className);
  pruefe('Ohne Ziel', k && !k.dataset.ziel, k && k.dataset.ziel);
}

gruppe('Notizen: auch mit Notizen zu, bis man auf den Griff klickt');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
    kommentare: { a1: [
      { text: 'Hat Ware bekommen, wartet auf Content.', wer: 'Josia Loos', wann: 1700000000000 },
      { text: 'Nachgefasst am Montag.', wer: 'Clea Wendt', wann: 1700000000000 + 86400000 },
    ] },
  });
  await warte(w, 3500);
  const leiste = doc.querySelector('.igfu-ko');
  pruefe('Die Leiste ist da', !!leiste);
  // Seit 11.1 geht sie nie mehr von selbst auf (Josia, 02.12.2026). Der
  // Griff zeigt die Anzahl, erst der Klick klappt auf.
  pruefe('Aber zugeklappt', leiste && !leiste.classList.contains('auf'), leiste && leiste.className);
  pruefe('Kein Textfeld', !doc.querySelector('.igfu-ko-feld'));
  const griff = doc.querySelector('.igfu-ko-griff');
  pruefe('Der Griff zeigt die Anzahl',
    griff && /Notizen 2/.test(griff.textContent || ''), griff && griff.textContent);
  await warte(w, 3000);
  pruefe('Bleibt auch nach weiteren Takten zu', !doc.querySelector('.igfu-ko.auf'));
  if (griff) { klick(w, doc.querySelector('.igfu-ko-griff')); await warte(w, 300); }
  pruefe('Nach dem Klick offen', !!doc.querySelector('.igfu-ko.auf'));
  const texte = [...doc.querySelectorAll('.igfu-ko-text')].map((e) => e.textContent);
  pruefe('Beide Notizen stehen da', texte.length === 2, JSON.stringify(texte));
  pruefe('Die aelteste zuerst', texte[0] === 'Hat Ware bekommen, wartet auf Content.', JSON.stringify(texte));
  const wer = [...doc.querySelectorAll('.igfu-ko-wer')].map((e) => e.textContent);
  pruefe('Mit Urheber', wer.includes('Clea Wendt'), JSON.stringify(wer));
}

gruppe('Notizen: zu, wenn es keine gibt');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
    kommentare: { a1: [] },
  });
  await warte(w, 3500);
  const leiste = doc.querySelector('.igfu-ko');
  pruefe('Die Leiste ist da', !!leiste);
  pruefe('Aber zugeklappt', leiste && !leiste.classList.contains('auf'), leiste && leiste.className);
  pruefe('Kein Textfeld', !doc.querySelector('.igfu-ko-feld'));
  const griff = doc.querySelector('.igfu-ko-griff');
  pruefe('Der Griff laedt zum Schreiben ein',
    griff && /Notiz schreiben/.test(griff.textContent || ''), griff && griff.textContent);
  if (griff) { klick(w, griff); await warte(w, 300); }
  pruefe('Nach dem Klick offen',
    !!doc.querySelector('.igfu-ko.auf') && !!doc.querySelector('.igfu-ko-feld'));
}

gruppe('Notizen: ohne Task gibt es die Leiste nicht');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
  });
  await warte(w, 3500);
  pruefe('Keine Leiste', !doc.querySelector('.igfu-ko'));
}

gruppe('Notizen: schreiben landet in ClickUp');
{
  const { doc, w, kommentarListen } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  // Die Leiste startet zu; aufklappen wie von Hand.
  klick(w, doc.querySelector('.igfu-ko-griff'));
  await warte(w, 300);
  const feld = doc.querySelector('.igfu-ko-feld');
  pruefe('Das Textfeld ist da', !!feld);
  if (feld) {
    feld.value = 'Hat heute geantwortet.';
    feld.dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  const sichern = [...doc.querySelectorAll('.igfu-ko-fuss button')]
    .find((b) => b.textContent === 'Notiz sichern');
  pruefe('Der Sichern-Knopf ist da', !!sichern);
  if (sichern) klick(w, sichern);
  await warte(w, 1500);
  const liste = kommentarListen.a1 || [];
  pruefe('Die Notiz liegt in ClickUp', liste.length === 2, JSON.stringify(liste.map((k) => k.comment_text)));
  pruefe('Mit dem geschriebenen Text',
    liste.some((k) => k.comment_text === 'Hat heute geantwortet.'),
    JSON.stringify(liste.map((k) => k.comment_text)));
  pruefe('Und steht danach in der Leiste',
    [...doc.querySelectorAll('.igfu-ko-text')].some((e) => e.textContent === 'Hat heute geantwortet.'),
    JSON.stringify([...doc.querySelectorAll('.igfu-ko-text')].map((e) => e.textContent)));
  const feld2 = doc.querySelector('.igfu-ko-feld');
  pruefe('Das Feld ist wieder leer', feld2 && feld2.value === '', feld2 && feld2.value);
}

gruppe('Notizen: das Textfeld wird beim Takt nicht neu gebaut');
{
  // Der Takt zeichnet alle anderthalb Sekunden. Wuerde dabei das Textfeld neu
  // entstehen, waeren Fokus, Schreibmarke und Scrollstand jedes Mal weg —
  // beim Tippen unbrauchbar. Der Text allein beweist das nicht: den schreibt
  // koEntwurf ohnehin zurueck. Gemessen wird deshalb, ob es *dasselbe*
  // Element ist. Ein Mutationstest ohne diese Pruefung lief gruen durch.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  // Die Leiste startet zu; aufklappen wie von Hand.
  klick(w, doc.querySelector('.igfu-ko-griff'));
  await warte(w, 300);
  const feld = doc.querySelector('.igfu-ko-feld');
  pruefe('Das Textfeld ist da', !!feld);
  if (feld) {
    feld.value = 'Halb getippt';
    feld.dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  if (feld) { feld.focus(); feld.selectionStart = 4; feld.selectionEnd = 4; }
  await warte(w, 4000);
  const spaeter = doc.querySelector('.igfu-ko-feld');
  pruefe('Es ist dasselbe Feld geblieben', spaeter === feld);
  pruefe('Der Text steht noch da', spaeter && spaeter.value === 'Halb getippt', spaeter && spaeter.value);
  pruefe('Die Schreibmarke steht noch, wo sie stand',
    spaeter && spaeter.selectionStart === 4, spaeter && String(spaeter.selectionStart));
  pruefe('Und der Fokus ist noch drin', doc.activeElement === feld,
    doc.activeElement && doc.activeElement.className);
}

gruppe('Notizen: der Handle steht in der Leiste');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  const at = doc.querySelector('.igfu-ko-at');
  pruefe('Der Handle steht da', at && at.textContent === '@reimann_floris', at && at.textContent);
  pruefe('Und verlinkt das Profil',
    at && /instagram\.com\/reimann_floris/.test(at.getAttribute('href') || ''),
    at && at.getAttribute('href'));
  pruefe('Der Kopier-Knopf ist da', !!doc.querySelector('.igfu-ko-kopie'));
}

gruppe('Notizen: Kopieren legt den Handle in die Zwischenablage');
{
  const { doc, w, ablage } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  const k = doc.querySelector('.igfu-ko-kopie');
  pruefe('Der Knopf ist da', !!k);
  if (k) klick(w, k);
  await warte(w, 400);
  pruefe('Der Handle liegt drin', ablage.inhalt === 'reimann_floris', ablage.inhalt);
  pruefe('Ohne @ davor', !/@/.test(ablage.inhalt), ablage.inhalt);
  pruefe('Der Knopf sagt Bescheid', k && k.textContent === 'Kopiert', k && k.textContent);
}

gruppe('Notizen: die E-Mail steht in der Leiste und laesst sich kopieren');
{
  const { doc, w, ablage } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-handle: reimann_floris'
                + '\nigfu-mail: floris@beispiel.test' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  const mail = doc.querySelector('.igfu-ko-mail');
  pruefe('Die Adresse steht da', mail && mail.textContent === 'floris@beispiel.test',
    mail && mail.textContent);
  pruefe('Und haengt an mailto',
    mail && mail.getAttribute('href') === 'mailto:floris@beispiel.test',
    mail && mail.getAttribute('href'));
  const k = doc.querySelector('.igfu-ko-kopie-mail');
  pruefe('Mit eigenem Kopier-Knopf', !!k);
  if (k) klick(w, k);
  await warte(w, 400);
  pruefe('Die Adresse liegt in der Ablage', ablage.inhalt === 'floris@beispiel.test', ablage.inhalt);
  pruefe('Der Knopf sagt Bescheid', k && k.textContent === 'Kopiert', k && k.textContent);
  const handleKnopf = doc.querySelector('.igfu-ko-kopie:not(.igfu-ko-kopie-mail)');
  pruefe('Der Handle-Knopf steht unberuehrt daneben',
    handleKnopf && handleKnopf.textContent === 'Kopieren', handleKnopf && handleKnopf.textContent);
}

gruppe('Notizen: ohne hinterlegte E-Mail bleibt die Zeile weg');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-handle: reimann_floris' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  pruefe('Keine Mailzeile', !doc.querySelector('.igfu-ko-mailzeile'));
  pruefe('Kein Mail-Kopierknopf', !doc.querySelector('.igfu-ko-kopie-mail'));
  pruefe('Der Handle steht trotzdem da',
    !!doc.querySelector('.igfu-ko-at'), 'Handle-Zeile fehlt');
}

gruppe('Notizen: Kopieren faellt zurueck, wenn die Seite es verbietet');
{
  // Das Schreiben in die Zwischenablage kann an der Seite scheitern. Dann muss
  // der alte Weg greifen, sonst stuende der Knopf nur sinnlos da.
  const { doc, w, ablage } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
    kommentare: { a1: [{ text: 'Erste Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  ablage.frei = false;
  const k = doc.querySelector('.igfu-ko-kopie');
  if (k) klick(w, k);
  await warte(w, 400);
  pruefe('Trotzdem kopiert', ablage.inhalt === 'reimann_floris', ablage.inhalt);
  pruefe('Ueber den Rueckfall', ablage.weg === 'alt', ablage.weg);
}

gruppe('Notizen: ohne Handle steht das auch da');
{
  // Ohne Handle ist der Task fuer jede Automatik unsichtbar, und zwar lautlos.
  //
  // nurLeiste: eine Unterhaltung, in der das Gegenueber nicht verlinkt ist —
  // so sehen Partner-Unterhaltungen aus. Mit Profillink waere der Test
  // wertlos: dann liest das Skript den Handle aus der Kontaktkarte und traegt
  // ihn am Task nach, und es gaebe sehr wohl einen.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Larissa', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', nurLeiste: true },
    tasks: [{ id: 'a1', name: 'Larissa', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472' }],
    kommentare: { a1: [{ text: 'Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  pruefe('Kein Handle-Link', !doc.querySelector('.igfu-ko-at'));
  const leer = doc.querySelector('.igfu-ko-leer');
  pruefe('Dafuer der Hinweis', leer && /Kein Handle/.test(leer.textContent || ''), leer && leer.textContent);
}

gruppe('Kopfleiste: die Stufen kommen aus ClickUp, in der richtigen Reihenfolge');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  if (pille) klick(w, pille);
  await warte(w, 300);
  const menue = doc.querySelector('.igfu-menue');
  pruefe('Das Menue ist offen', !!menue);
  const zeilen = menue
    ? [...menue.querySelectorAll('.igfu-menue-text')].map((e) => e.textContent)
      .filter((t) => t !== 'In ClickUp öffnen')
    : [];
  pruefe('Nach orderindex sortiert, nicht wie geliefert',
    zeilen.join(',') === 'recherchiert,angeschrieben,hat sales,abgesagt', JSON.stringify(zeilen));
  const haken = menue && [...menue.querySelectorAll('.igfu-menue-zeile')]
    .find((z) => z.querySelector('.igfu-menue-haken'));
  pruefe('Der aktuelle traegt den Haken',
    haken && /angeschrieben/.test(haken.textContent || ''), haken && haken.textContent);
}

gruppe('Kopfleiste: von Hand darf auch zurueck und in einen Endstatus');
{
  // darfSetzen() bremst die Automatik, nicht die Hand. Sobald Josia selbst
  // einsortiert, entscheidet er — dieselbe Haltung wie bei der Prioritaet.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'hat sales', farbe: '#e16b16',
              beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Steht auf hat sales', pille && pille.textContent === 'hat sales', pille && pille.textContent);
  if (pille) klick(w, pille);
  await warte(w, 300);
  const menue = doc.querySelector('.igfu-menue');
  const ziel = menue && [...menue.querySelectorAll('.igfu-menue-zeile')]
    .find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'abgesagt');
  if (ziel) klick(w, ziel);
  await warte(w, 1200);
  pruefe('Der Endstatus wurde gesetzt', serverTasks[0].status === 'abgesagt', serverTasks[0].status);
}

gruppe('Kopfleiste: ein unbekannter Status wird nicht stillschweigend ersetzt');
{
  // Steht am Task etwas, das die Liste nicht mehr fuehrt, darf allein das
  // Hinsehen ihn nicht umstellen.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris', status: 'altlast', farbe: '#87909e',
              beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Die Pille zeigt ihn an', pille && pille.textContent === 'altlast', pille && pille.textContent);
  if (pille) klick(w, pille);
  await warte(w, 300);
  pruefe('Das Menue ist offen', !!doc.querySelector('.igfu-menue'));
  await warte(w, 2000);
  pruefe('Ungefragt wird nichts umgestellt', serverTasks[0].status === 'altlast', serverTasks[0].status);
}

gruppe('Dark Mode: die Knoepfe in den Panels sind auch ungehovert sichtbar');
{
  // .igfu-link und .igfu-close tragen global color: #1c2b33 auf durchsichtigem
  // Grund. Im Dark Mode war das fast schwarz auf dunkel — unsichtbar, bis man
  // mit der Maus darueberfuhr und ein heller Hintergrund dazukam. Am
  // 26.10.2026 im Vorlagen-Widget aufgefallen.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '90000000000007111', titel: 'Jemand', vorschau: 'Hallo', zeit: '2h' }],
    vorlagen: [{ id: 'v1', titel: 'Eins', text: 'Text' }],
  });
  await warte(w, 1500);
  const css = (doc.getElementById('igfu-style') || {}).textContent || '';
  const von = css.indexOf('Knoepfe in den beiden hellen/dunklen Panels (Anfang)');
  const bis = css.indexOf('Knoepfe in den beiden Panels (Ende)');
  pruefe('Der Block ist da', von >= 0 && bis > von, von + '/' + bis);
  const teil = von >= 0 && bis > von ? css.slice(von, bis) : '';
  // Am 27.10.2026 im Dark Mode gegengemessen:
  //   --ig-elevated-background  hell 255,255,255   dunkel  33, 35, 40
  //   --ig-primary-text         hell  12, 16, 20   dunkel 245,245,245
  //   --ig-primary-button       in BEIDEN Modi     74, 93, 249
  // Die alte Knopffarbe #1c2b33 = rgb(28,43,51) lag im Dark Mode praktisch
  // auf dem Panel-Grund rgb(33,35,40) — Kontrast rund 1:1.
  pruefe('Die Knopffarbe kommt aus Instagrams Button-Token',
    /color:\s*rgb\(var\(--ig-primary-button/.test(teil), teil.slice(0, 400));
  pruefe('Das Vorlagen-Panel ist abgedeckt', /\.igfu-vl-panel\s+\.igfu-link/.test(teil));
  pruefe('Die Notiz-Leiste auch', /\.igfu-ko\s+\.igfu-link/.test(teil));
  pruefe('Der Sichern-Knopf ist gefuellt, mit Schrift fuer farbigen Grund',
    /\.igfu-done[^{]*\{[^}]*background:\s*rgb\(var\(--ig-primary-button/.test(teil)
    && /color:\s*rgb\(var\(--ig-text-on-color/.test(teil), teil.slice(-600));
  pruefe('Was keine eigene Farbe braucht, erbt sie vom Panel',
    /\.igfu-empty[^{]*\{[^}]*color:\s*inherit/.test(teil), teil.slice(-400));
  // Ohne Kommentare: dort steht die alte Farbe absichtlich zum Nachlesen, und
  // eine Farbe in der Erklaerung ist keine fest verdrahtete Farbe.
  // Der Schnitt beginnt *innerhalb* des Kommentars — der Marker steht ja
  // darin. Das oeffnende /* liegt also davor und fehlt im Ausschnitt, deshalb
  // erst alles bis zum ersten */ weg und dann die vollstaendigen Kommentare.
  const regeln = teil.replace(/^[\s\S]*?\*\//, '').replace(/\/\*[\s\S]*?\*\//g, '');
  pruefe('Keine festen Hex-Farben in den Regeln',
    !/#[0-9a-fA-F]{3,6}/.test(regeln), (regeln.match(/#[0-9a-fA-F]{3,6}/g) || []).join(' '));

  // Die Gegenprobe: im grossen Panel darf die Schrift *nicht* dem Theme
  // folgen. Dort steht noch ein fest eingebauter weisser Grund, helle Schrift
  // waere dann genauso unlesbar, nur andersherum.
  const panel = css.slice(css.indexOf('#igfu-panel {'), css.indexOf('.igfu-head '));
  pruefe('Das grosse Panel bleibt vorerst fest',
    /background:\s*#fff/.test(panel) && !/--ig-elevated-background/.test(panel),
    panel.slice(0, 300));
}

gruppe('Kopfleiste: Status und Tags stehen in einer Zeile, nicht untereinander');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', tags: ['ambassador', 'ad-code'],
              beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const leiste = doc.querySelector('.igfu-kopf');
  pruefe('Die Leiste ist da', !!leiste);
  const css = (doc.getElementById('igfu-style') || {}).textContent || '';
  const regel = css.slice(css.indexOf('.igfu-kopf {'), css.indexOf('.igfu-kopf::-webkit-scrollbar'));
  pruefe('Sie bricht nicht um', /flex-wrap:\s*nowrap/.test(regel), regel);
  pruefe('Und wird bei Enge seitlich schiebbar', /overflow-x:\s*auto/.test(regel), regel);
}

gruppe('Kopfleiste: nur die selbst vergebenen Tags stehen als Pille da');
{
  // follow-up, ad-code und handle-fehlt verwaltet das Skript. Als Pille
  // wuerden sie die Zeile fuellen, und umschalten soll man sie hier nicht.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', tags: ['ambassador', 'ad-code', 'big'],
              beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pillen = [...doc.querySelectorAll('.igfu-kopf [data-kind="tag"]')].map((e) => e.textContent);
  pruefe('ambassador steht da', pillen.includes('ambassador'), JSON.stringify(pillen));
  pruefe('big auch', pillen.includes('big'), JSON.stringify(pillen));
  pruefe('ad-code nicht', !pillen.includes('ad-code'), JSON.stringify(pillen));
  pruefe('Der Knopf zum Verwalten ist da', !!doc.querySelector('.igfu-kopf [data-kind="tagmenue"]'));
}

gruppe('Kopfleiste: die Status-Pille oeffnet die Auswahl und setzt den Status');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Die Status-Pille ist da', pille && pille.textContent === 'angeschrieben', pille && pille.textContent);
  if (pille) klick(w, pille);
  await warte(w, 300);
  const menue = doc.querySelector('.igfu-menue');
  pruefe('Das Menue ist offen', !!menue);
  const zeilen = menue ? [...menue.querySelectorAll('.igfu-menue-text')].map((e) => e.textContent) : [];
  pruefe('Die Stufen stehen drin', zeilen.includes('hat sales'), JSON.stringify(zeilen));
  pruefe('Und der Weg nach ClickUp', zeilen.includes('In ClickUp öffnen'), JSON.stringify(zeilen));
  const ziel = menue && [...menue.querySelectorAll('.igfu-menue-zeile')]
    .find((z) => (z.textContent || '').indexOf('hat sales') >= 0);
  if (ziel) klick(w, ziel);
  await warte(w, 1200);
  pruefe('Der Status steht in ClickUp', serverTasks[0].status === 'hat sales', serverTasks[0].status);
  pruefe('Das Menue ist wieder zu', !doc.querySelector('.igfu-menue'));
  const neuePille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Die Pille zieht mit', neuePille && neuePille.textContent === 'hat sales', neuePille && neuePille.textContent);
}

gruppe('Kopfleiste: ohne Task legt die Pille einen an, statt ein Menue zu oeffnen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
  });
  // Seit 9.2 uebernimmt der Kartenleser einen Handle erst, wenn er ihn zweimal
  // gleich gelesen hat — Takt bei 3000, Bestaetigung 500 ms spaeter. Wird hier
  // zu früh geklickt, kennt das Anlegen den Handle noch nicht und geht den
  // langsamen Weg ueber die Nachfrage.
  await warte(w, 3800);
  const pille = doc.querySelector('.igfu-kopf [data-kind="crm"]');
  pruefe('Sie laedt zum Anlegen ein', pille && pille.textContent === 'CRM +', pille && pille.textContent);
  if (pille) klick(w, pille);
  await warte(w, 2500);
  pruefe('Kein Menue', !doc.querySelector('.igfu-menue'));
  pruefe('Dafuer ein Task', serverTasks.length === 1, String(serverTasks.length));
}

gruppe('Kopfleiste: Tags setzen und entfernen');
{
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', tags: ['ambassador'],
              beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
  });
  await warte(w, 3500);
  const knopf = doc.querySelector('.igfu-kopf [data-kind="tagmenue"]');
  pruefe('Der Verwalten-Knopf ist da', !!knopf);
  if (knopf) klick(w, knopf);
  await warte(w, 400);
  let menue = doc.querySelector('.igfu-menue');
  pruefe('Das Menue ist offen', !!menue);
  const zeilen = menue ? [...menue.querySelectorAll('.igfu-menue-zeile')] : [];
  const texte = zeilen.map((z) => (z.querySelector('.igfu-menue-text') || {}).textContent);
  pruefe('Die Tags aus dem Space stehen drin',
    texte.includes('ambassador') && texte.includes('ignore'), JSON.stringify(texte));
  const vomSkript = zeilen.find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'ad-code');
  pruefe('Vom Skript verwaltete sind gesperrt', vomSkript && vomSkript.disabled === true);
  const haken = zeilen.find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'ambassador');
  pruefe('Der gesetzte traegt einen Haken', !!(haken && haken.querySelector('.igfu-menue-haken')));

  const neuerTag = zeilen.find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'big');
  if (neuerTag) klick(w, neuerTag);
  await warte(w, 1200);
  pruefe('Der Tag liegt am Task', (serverTasks[0].tags || []).includes('big'),
    JSON.stringify(serverTasks[0].tags));

  const weg = doc.querySelector('.igfu-kopf [data-kind="tagmenue"]');
  if (weg) klick(w, weg);
  await warte(w, 400);
  menue = doc.querySelector('.igfu-menue');
  const raus = menue && [...menue.querySelectorAll('.igfu-menue-zeile')]
    .find((z) => ((z.querySelector('.igfu-menue-text') || {}).textContent) === 'ambassador');
  if (raus) klick(w, raus);
  await warte(w, 1200);
  pruefe('Und laesst sich wieder entfernen', !(serverTasks[0].tags || []).includes('ambassador'),
    JSON.stringify(serverTasks[0].tags));
}

gruppe('Notizen: der Status ist dort nicht mehr doppelt');
{
  // Zwei Bedienstellen fuer dieselbe Sache waeren nur verwirrend. Der Status
  // sitzt jetzt oben neben dem Namen.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ad-code', 'handle-fehlt', 'ambassador', 'big', 'ignore'],
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
    tasks: [{ id: 'a1', name: 'reimann_floris — Floris Reimann', status: 'angeschrieben',
              farbe: '#87909e', beschreibung: 'x\\nigfu-ig: 900000000001472\\nigfu-handle: reimann_floris' }],
    kommentare: { a1: [{ text: 'Notiz.', wer: 'Josia Loos', wann: 1700000000000 }] },
  });
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // startet zu, seit 11.1
  await warte(w, 300);
  pruefe('Kein Auswahlfeld in der Leiste', !doc.querySelector('.igfu-ko-wahl'));
  pruefe('Der Handle steht weiter da', !!doc.querySelector('.igfu-ko-at'));
  pruefe('Und die Notizen auch', doc.querySelectorAll('.igfu-ko-text').length === 1);
  pruefe('Oben gibt es den Status', !!doc.querySelector('.igfu-kopf [data-kind="crm"]'));
}

gruppe('Kopfleiste: auch in einer Partner-Unterhaltung');
{
  // Am 28.10.2026 an lunaa_sophie gefunden und als systematisch bestaetigt:
  // in Partner-Unterhaltungen steht der Name ein zweites Mal im Verlauf, auf
  // der Profilkarte ganz oben. Damit blieben zwei Kandidaten uebrig, die
  // Regel „genau einer, sonst gar nichts" griff, und die Kopfleiste fehlte in
  // *jeder* Partner-Unterhaltung. Notizen und Handle waren da — deshalb fiel
  // es als „wird nicht erkannt" auf.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tags: ['follow-up', 'ambassador'],
    ig: [{ id: '9000000000008926', titel: 'LUNA', vorschau: 'a', zeit: '2h', postfach: 'partner' }],
    igOffen: { tid: '9000000000008926', handle: 'lunaa_sophie', titel: 'LUNA', partner: true },
    tasks: [{ id: 'a1', name: 'lunaa_sophie — LUNA', status: 'erste ware versendet',
              farbe: '#b660e0', tags: ['ambassador'],
              beschreibung: 'x\nigfu-ig: 9000000000008926\nigfu-handle: lunaa_sophie' }],
  });
  await warte(w, 3500);
  const leiste = doc.querySelector('.igfu-kopf');
  pruefe('Die Leiste ist da', !!leiste);
  pruefe('Genau eine', doc.querySelectorAll('.igfu-kopf').length === 1,
    String(doc.querySelectorAll('.igfu-kopf').length));
  pruefe('Sie haengt an der Unterhaltung', leiste && leiste.dataset.tid === '9000000000008926',
    leiste && leiste.dataset.tid);
  pruefe('Sie sitzt am Kopf, nicht an der Karte im Verlauf',
    !!(leiste && leiste.previousElementSibling
      && leiste.previousElementSibling.getAttribute('role') === 'button'),
    leiste && leiste.previousElementSibling && leiste.previousElementSibling.getAttribute('role'));
  const crm = leiste && leiste.querySelector('[data-kind="crm"]');
  pruefe('Mit dem Status', crm && crm.textContent === 'erste ware versendet', crm && crm.textContent);
  pruefe('Und den Tags', !!(leiste && leiste.querySelector('[data-kind="tag"]')));
}

gruppe('Kopfleiste: zwei verschiedene Namen bleiben eine Absage');
{
  // Die Schranke darf nicht aufweichen. Haben die Kandidaten verschiedene
  // Namen, ist nicht entscheidbar, wer gemeint ist — dann lieber keine
  // Leiste als eine an der falschen Person.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Floris', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: '900000000001472', handle: 'reimann_floris', titel: 'Floris Reimann' },
  });
  await warte(w, 2500);
  // Eine zweite Ueberschrift mit *anderem* Namen, ebenfalls unter einem
  // bedienbaren Element — so wie es der Kopf waere.
  const stoerer = doc.createElement('div');
  stoerer.setAttribute('role', 'button');
  stoerer.innerHTML = '<div><div><h2><span>Jemand Anderes</span></h2></div></div>';
  doc.body.appendChild(stoerer);
  const vorher = doc.querySelectorAll('.igfu-kopf').length;
  pruefe('Vorher war die Leiste da', vorher === 1, String(vorher));
  await warte(w, 2500);
  pruefe('Mit zwei verschiedenen Namen wird nichts eingehaengt',
    doc.querySelectorAll('.igfu-kopf').length === 0,
    String(doc.querySelectorAll('.igfu-kopf').length));
}

gruppe('Zwei Läufe legen für dieselbe Unterhaltung nur einen Task an');
{
  // Der Fall aus dem CRM: zwei Tasks „Maria", 1,8 Sekunden auseinander,
  // gleiche Thread-Kennung. Entstanden ist das, weil zwischen der Pruefung
  // „gibt es schon einen?" und dem Eintrag in den Spiegel das Anlegen selbst
  // liegt. Hier laufen die Warteschlange (Klick auf Follow-up) und die
  // CRM-Pille absichtlich gleichzeitig, und das Anlegen ist gebremst.
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    karte: { handle: 'maria_laeuft' },
    pfad: '/latest/inbox/all/?selected_item_id=T3',
    verzoegerung: (methode, pfad) => (methode === 'POST' && /^\/list\/[^/]+\/task$/.test(pfad) ? 400 : 0),
  });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));
  klick(w, chip(doc, 2, 'crm'));
  await warte(w, 3000);
  pruefe('Genau ein Task angelegt', angelegte(aufrufe).length === 1,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
}

gruppe('Vor dem Anlegen wird der Stand aus ClickUp erneuert');
{
  // Der Fall „saskia.balder": acht Minuten auseinander, gleiche
  // Thread-Kennung *und* gleicher Handle. Beide Sperren im Skript sind blind,
  // wenn der lokale Spiegel den ersten Task nicht kennt — etwa aus einem
  // zweiten Tab, von einem zweiten Rechner, oder weil die Antwort auf das
  // Anlegen unterwegs verloren ging.
  //
  // Nachgestellt wird das so: der Spiegel im Speicher kennt nichts, und der
  // erste Abruf beim Laden scheitert am Netz. Damit bleibt der Spiegel leer,
  // obwohl in ClickUp ein Task fuer T3 liegt.
  let ersterAbruf = true;
  const { doc, w, serverTasks, aufrufe } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:tasks:v1': { stand: 1, geladen: 1, tasks: {}, bilder: {}, nutzer: {}, ohneThread: [] },
    },
    karte: { handle: 'timo__47' },
    pfad: '/latest/inbox/all/?selected_item_id=T3',
    fehler: (methode, pfad) => {
      if (methode === 'GET' && /^\/list\/[^/]+\/task\?/.test(pfad) && ersterAbruf) {
        ersterAbruf = false;
        return 'netz';
      }
      return null;
    },
    tasks: [{ id: 'a1', name: 'timo__47 — Timo', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T3') }],
  });
  await warte(w, 900);
  pruefe('Der Spiegel kennt die Unterhaltung nicht', chip(doc, 2, 'crm').textContent === 'CRM +',
    chip(doc, 2, 'crm').textContent);
  klick(w, chip(doc, 2, 'crm'));
  await warte(w, 3000);
  pruefe('Kein zweiter Task', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
  pruefe('Der vorhandene Task wird erkannt', serverTasks.length === 1, String(serverTasks.length));
}

gruppe('Übernehmen gibt die Sperre frei, wenn in ClickUp nichts fehlt');
{
  // Bis 8.9 blieb cuLaeuft auf diesem Weg stehen. Danach lief die
  // Warteschlange nicht mehr und der Stand wurde nie wieder gelesen — der
  // Spiegel konnte also gar nicht mehr aktuell werden.
  const { doc, w, aufrufe } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 200);
  await klickKnopf(w, doc, 'Lokale Follow-ups übernehmen');
  await warte(w, 1500);
  pruefe('Noch wurde nichts angelegt', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe).map((a) => a.pfad)));
  klick(w, chip(doc, 0, 'followup'));
  await warte(w, 2500);
  pruefe('Die Warteschlange läuft weiter', angelegte(aufrufe).length === 1,
    JSON.stringify(angelegte(aufrufe).map((a) => a.data && a.data.name)));
}

gruppe('Zwei Tasks zu einer Person stehen als Dublette im Panel');
{
  // cuTasksLaden muss sich beim Index fuer einen der beiden entscheiden. Der
  // andere darf dabei nicht lautlos verschwinden, sonst versteckt sich eine
  // Dublette selbst — genau deshalb sind die beiden „Maria"-Tasks zwei Wochen
  // unentdeckt geblieben.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      // Dasselbe T1 in zwei Tasks, aber verschiedene Handles: das ist eine
      // Dublette an der Unterhaltung.
      { id: 'a1', name: 'mara.eins — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T1') },
      { id: 'a2', name: 'mara.zwei — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T1') },
      // Derselbe Handle in zwei Tasks, verschiedene Unterhaltungen: das ist
      // eine Dublette an der Person. Einer der beiden hat gar keine.
      { id: 'a3', name: 'timo__47 — Timo', status: 'recherchiert', farbe: '#87909e',
        beschreibung: 'aus UpPromote\nigfu-handle: timo__47' },
      { id: 'a4', name: 'timo__47 — Timo', status: 'angeschrieben', farbe: '#87909e',
        beschreibung: beschreibungMit('T3') },
      // Eine Karteileiche zaehlt nicht mit: die ist absichtlich stillgelegt.
      // Sonst waere jede bewusst abgehaengte Dopplung taeglich wieder im Panel.
      { id: 'a5', name: 'timo__47 — Timo (alter Account)', status: 'ignore', farbe: '#87909e',
        beschreibung: 'stillgelegt\nigfu-handle: timo__47', tags: ['karteileiche'] },
    ],
  });
  await warte(w, 1200);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 300);
  const t = (doc.querySelector('.igfu-body') || {}).textContent || '';
  pruefe('Der Abschnitt steht im Panel', /Mögliche Dubletten/.test(t), t.slice(0, 500));
  pruefe('Die doppelte Unterhaltung wird genannt', /Unterhaltung T1/.test(t), t.slice(0, 900));
  pruefe('Der doppelte Handle wird genannt', /@timo__47/.test(t), t.slice(0, 900));
  // Zwei Paare, nicht drei: a5 ist stillgelegt und darf kein Paar mit a3 oder
  // a4 bilden.
  pruefe('Genau zwei Paare', /Mögliche Dubletten \(2\)/.test(t), t.slice(0, 500));
  pruefe('Die Karteileiche wird nicht verlinkt', !/alter Account/.test(t), t.slice(0, 900));
}


gruppe('Postfach-Knopf: eine Kennung aus der Business Suite oeffnet die alte Adresse');
{
  // tmusterski, 10.11.2026: der Task traegt eine Instagram-Kennung und eine
  // aus der alten Business Suite. Bis 9.1 baute der Knopf aus beiden eine
  // instagram.com-Adresse — Instagram kann die alte Kennung nicht aufloesen
  // und zeigte wieder die Liste.
  const BS = '900000000000000000000000317334215410655';
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000003277', titel: 'Tom', vorschau: 'a', zeit: '2h', postfach: 'normal' }],
    igOffen: { tid: '900000000003277', handle: 'tmusterski', titel: 'Tom' },
    tasks: [{ id: 'a1', name: 'tmusterski — Tom', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000003277\nigfu-thread: ' + BS }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Der Knopf kennt die alte Kennung als Ziel', k && k.dataset.ziel === BS, k && k.dataset.ziel);
  pruefe('Und merkt sich, dass sie nicht auf Instagram liegt',
    k && k.dataset.zielIg === '', k && k.dataset.zielIg);
  pruefe('Er behauptet keine andere Unterhaltung',
    k && k.textContent === 'Alte Adresse', k && k.textContent);
  klick(w, k);
  await warte(w, 50);
  const auf = (w.__geoeffnet || []).join(' ');
  pruefe('Der Klick fuehrt ins alte Postfach', /business\.facebook\.com/.test(auf), auf);
  pruefe('Mit der Kennung als selected_item_id',
    auf.includes('selected_item_id=' + BS), auf);
  pruefe('Und nicht nach instagram.com', !/instagram\.com\/direct\/t/.test(auf), auf);
}

gruppe('Postfach-Knopf: eine zweite Instagram-Kennung schlaegt die alte Adresse');
{
  // Drei Kennungen: die offene, eine zweite auf Instagram, eine alte aus der
  // Business Suite. Gemeint ist die zweite Instagram-Kennung — nur dort ist
  // nachweislich eine zweite Unterhaltung. Bis 9.1 gab es bei mehr als einer
  // fremden Kennung gar keinen Knopf.
  const BS = '900000000000000000000000317334215410655';
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: '900000000001472', titel: 'Luna', vorschau: 'a', zeit: '2h', postfach: 'normal' }],
    igOffen: { tid: '900000000001472', handle: 'lunaa_sophie', titel: 'Luna' },
    tasks: [{ id: 'a1', name: 'lunaa_sophie — LUNA', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: 900000000001472\nigfu-ig: 9000000000008926\n'
                + 'igfu-thread: ' + BS }],
  });
  await warte(w, 3500);
  const k = doc.querySelector('.igfu-kopf [data-kind="postfach"]');
  pruefe('Die Instagram-Kennung ist das Ziel',
    k && k.dataset.ziel === '9000000000008926', k && k.dataset.ziel);
  pruefe('Sie gilt als Instagram-Kennung', k && k.dataset.zielIg === '1', k && k.dataset.zielIg);
  klick(w, k);
  await warte(w, 50);
  const auf = (w.__geoeffnet || []).join(' ');
  pruefe('Der Klick fuehrt nach Instagram',
    auf.includes('instagram.com/direct/t/9000000000008926'), auf);
}

gruppe('Name: ein fremder Handle aus dem Seitenspeicher kommt nicht in den Titel');
{
  // Der Schaden vom 10.11.2026: handleMerken() lernte einen Handle an der
  // falschen Kennung, und der Namensauftrag trug ihn in den Task-Namen —
  // waehrend igfu-handle richtig stehen blieb.
  //
  // Entscheidend an dieser Lage: der Seitenspeicher traegt ein *anderes*
  // Handle als die Markerzeile, und der Name braucht ohnehin eine Korrektur
  // (er hat noch keinen Handle vorne). Nur so faellt auf, aus welcher der
  // beiden Quellen der Auftrag seinen Wert nimmt. Stimmten beide ueberein,
  // wuerde die Pruefung nichts pruefen.
  const { doc, w, aufrufe } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:handles:v1': { IG7: { handle: 'fremde.person', quelle: 'karte' } },
    },
    ig: [{ id: 'IG7', titel: 'Leona', vorschau: 'Hallo', zeit: '2h' }],
    tasks: [{ id: 'a1', name: 'Leona', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG7\nigfu-handle: leona_qrs' }],
  });
  await warte(w, 2000);
  const umbenannt = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name)
    .map((a) => a.data.name);
  pruefe('Der Name wird nach dem Marker gesetzt',
    umbenannt.includes('leona_qrs — Leona'), JSON.stringify(umbenannt));
  pruefe('Nicht nach dem Seitenspeicher',
    !umbenannt.some((n) => /fremde\.person/.test(n)), JSON.stringify(umbenannt));
  pruefe('Der Marker bleibt unberuehrt',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && /fremde\.person/
      .test(a.data.markdown_description || '')),
    JSON.stringify(aufrufe.filter((a) => a.data && a.data.markdown_description).length));
}

gruppe('Name: ein beschaedigter Titel wird nach dem Marker geheilt');
{
  // Dieselbe Lage, nur ist der Schaden schon da: der Name traegt den fremden
  // Handle, der Marker den richtigen. Der Namensauftrag richtet den Namen am
  // Marker aus und heilt ihn damit von allein.
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: 'IG1', titel: 'Leona', vorschau: 'hallo', zeit: '2h' }],
    igOffen: { tid: 'IG1', handle: 'leona_qrs', titel: 'Leona' },
    tasks: [{ id: 'a1', name: 'vreni.weise — Leona', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG1\nigfu-handle: leona_qrs' }],
  });
  await warte(w, 4000);
  const umbenannt = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name);
  pruefe('Der Name wird auf den Marker zurueckgesetzt',
    umbenannt.some((a) => a.data.name === 'leona_qrs — Leona'),
    JSON.stringify(umbenannt.map((a) => a.data.name)));
}

gruppe('Namen richtigstellen: ein Handle, der dem Marker widerspricht, weicht');
{
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'a1', name: 'tilda_gerold_on_tour — Berit', status: 'ongeboardet', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: berit.ohnegrenzen' },
      // Stimmt ueberein: bleibt unangetastet.
      { id: 'a2', name: 'leona_qrs — Leona', status: 'ongeboardet', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: leona_qrs' },
      // Kein Handle im Namen: wird nicht ergaenzt, das ist kein Schaden.
      { id: 'a3', name: 'Sophie', status: 'ongeboardet', farbe: '#87909e',
        beschreibung: 'x\nigfu-handle: sophie_1' },
    ],
  });
  await warte(w, 900);
  await klickKnopf(w, doc, 'Namen richtigstellen');
  await warte(w, 2500);
  const namen = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name)
    .map((a) => a.pfad + ' → ' + a.data.name);
  pruefe('Der widersprechende Name wird ersetzt',
    namen.some((x) => /a1/.test(x) && /berit\.ohnegrenzen — Berit/.test(x)),
    JSON.stringify(namen));
  pruefe('Der stimmige Name bleibt', !namen.some((x) => /a2/.test(x)), JSON.stringify(namen));
  pruefe('Ein fehlender Handle wird nicht ergaenzt',
    !namen.some((x) => /a3/.test(x)), JSON.stringify(namen));
  pruefe('Die Markerzeile wird nicht angefasst',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data
      && /igfu-handle/.test(a.data.markdown_description || '')
      && !/berit\.ohnegrenzen/.test(a.data.markdown_description || '')),
    'Marker verändert');
}

gruppe('Kontaktkarte: ein Handle wird erst beim zweiten gleichen Takt uebernommen');
{
  // Beim Wechsel der Unterhaltung aendert sich die Adresszeile vor dem
  // Profillink im Kopf. Fuer einen Takt stand die neue Kennung neben dem
  // alten Handle — so kam am 10.11.2026 ein fremder Handle an eine
  // Unterhaltung. Nach einem Takt darf noch nichts gespeichert sein.
  //
  // Gemessen wird *zwischen* dem ersten Takt des Kartenlesers (3000 ms) und
  // seiner Nachprobe (500 ms spaeter). Eine Messung vor 3000 ms wuerde nichts
  // beweisen: dann hat der Leser ueberhaupt nicht gelaufen, und die Pruefung
  // waere auch ohne Bestaetigung gruen.
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: 'IG9', titel: 'Nora', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: 'IG9', handle: 'nora_kloe', titel: 'Nora' },
  });
  await warte(w, 3200);
  const frueh = store.get('clickup:handles:v1') || {};
  pruefe('Nach dem ersten Lesen ist der Handle noch nicht uebernommen',
    !(frueh.IG9 && frueh.IG9.handle), JSON.stringify(frueh.IG9 || null));
  await warte(w, 700);
  const spaet = store.get('clickup:handles:v1') || {};
  pruefe('Nach der Bestaetigung steht er da',
    spaet.IG9 && spaet.IG9.handle === 'nora_kloe', JSON.stringify(spaet.IG9 || null));
}

gruppe('Handle-Auftrag: ein Widerspruch zum Marker aendert nichts');
{
  // Der Auftrag entsteht aus der Kontaktkarte und aus Josias Eingabe. Steht
  // im Marker schon ein anderer Handle, waere eine der beiden Quellen falsch
  // — und welche, kann das Skript nicht wissen. Also wird gemeldet, nicht
  // entschieden.
  const { doc, w, aufrufe } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:queue:v1': [{ art: 'handle', tid: 'T1', titel: 'Mara',
                             wert: 'fremde.person', zeit: Date.now(), versuche: 0 }],
    },
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1') + '\nigfu-handle: marakell.runs' }],
  });
  await warte(w, 2000);
  pruefe('Kein Umbenennen',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data && /fremde\.person/.test(a.data.name || '')),
    JSON.stringify(aufrufe.filter((a) => a.data && a.data.name).map((a) => a.data.name)));
  pruefe('Keine zweite Markerzeile',
    !aufrufe.some((a) => a.methode === 'PUT' && a.data
      && /fremde\.person/.test(a.data.markdown_description || '')), 'Marker geschrieben');
}

gruppe('Tag-Liste: ein in ClickUp neu angelegter Tag taucht auf');
{
  // „low potential", 10.11.2026: die Liste wurde nur geholt, *solange sie
  // leer war*. Ein neuer Tag in ClickUp erschien danach nie. Hier liegt ein
  // alter Stand im Speicher, und der Space kennt einen Tag mehr.
  const { doc, w } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:tagliste:v1': [{ name: 'follow-up', farbe: '#f5d90a' }],
      'clickup:tagliste:stand:v1': Date.now() - 7200000,
    },
    tags: [TAG, 'low potential'],
    ig: [{ id: 'IG1', titel: 'Nora', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: 'IG1', handle: 'nora_kloe', titel: 'Nora' },
    tasks: [{ id: 'a1', name: 'nora_kloe — Nora', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG1' }],
  });
  await warte(w, 4000);
  const menue = doc.querySelector('.igfu-kopf [data-kind="tagmenue"]');
  pruefe('Das Tag-Menue ist da', !!menue);
  if (menue) {
    klick(w, menue);
    await warte(w, 200);
    const t = [...doc.querySelectorAll('.igfu-menue-text')].map((e) => e.textContent);
    pruefe('Der neue Tag steht zur Auswahl', t.includes('low potential'), JSON.stringify(t));
  }
}

gruppe('Tag-Liste: ein frischer Stand loest keine Abfrage aus');
{
  const stand = Date.now();
  const { w, store } = await starte({
    speicher: {
      ...MIT_CLICKUP,
      'clickup:tagliste:v1': [{ name: 'follow-up', farbe: '#f5d90a' }],
      'clickup:tagliste:stand:v1': stand,
    },
    ig: [{ id: 'IG1', titel: 'Nora', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: 'IG1', handle: 'nora_kloe', titel: 'Nora' },
    tasks: [{ id: 'a1', name: 'nora_kloe — Nora', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG1' }],
  });
  await warte(w, 4000);
  // Nicht an den Anfragen gemessen: cuTagSichern() fragt denselben Endpunkt
  // ab, um den Follow-up-Tag anzulegen. Der gespeicherte Stand aendert sich
  // nur, wenn tagsLaden() gelaufen ist.
  pruefe('Der Stand bleibt unberuehrt',
    store.get('clickup:tagliste:stand:v1') === stand,
    String(store.get('clickup:tagliste:stand:v1')) + ' statt ' + String(stand));
  pruefe('Und die Liste im Speicher auch',
    (store.get('clickup:tagliste:v1') || []).length === 1,
    JSON.stringify(store.get('clickup:tagliste:v1')));
}

gruppe('Panel: die Zahl der Affiliates ohne Task steht dauerhaft da');
{
  // Der Import kann die Luecke nur nennen, wenn jemand ihn anstoesst — und
  // das tat ein halbes Jahr niemand, waehrend 20 aktive Affiliates fehlten.
  // Jetzt steht die Zahl im Panel, mit dem Datum ihrer Messung.
  const { doc, w } = await starte({
    speicher: { ...MIT_UP, 'uppromote:luecke:v1': { stand: Date.now(), anzahl: 7, ohneHandle: 2 } },
  });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 400);
  const h = doc.querySelector('.igfu-form-hinweis');
  pruefe('Die Standzeile ist da', !!h);
  pruefe('Sie nennt die Zahl', !!h && /7 Affiliate\(s\) ohne Task/.test(h.textContent || ''),
    h && h.textContent);
  pruefe('Und die ohne Handle darunter',
    !!h && /davon 2 ohne Handle/.test(h.textContent || ''), h && h.textContent);
}

gruppe('Panel: keine Luecke ist auch eine Auskunft');
{
  const { doc, w } = await starte({
    speicher: { ...MIT_UP, 'uppromote:luecke:v1': { stand: Date.now(), anzahl: 0, ohneHandle: 0 } },
  });
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 400);
  const h = doc.querySelector('.igfu-form-hinweis');
  pruefe('Sie sagt, dass nichts offen ist',
    !!h && /Alle aktiven Affiliates haben einen Task/.test(h.textContent || ''),
    h && h.textContent);
}

gruppe('Panel: ein alter Stand wird im Hintergrund nachgezaehlt');
{
  // Zwoelf Stunden alt: beim Oeffnen des Panels wird gezaehlt, ohne dass
  // etwas angelegt wird.
  const { doc, w, serverTasks } = await starte({
    speicher: { ...MIT_UP, 'uppromote:luecke:v1': { stand: 1, anzahl: 99, ohneHandle: 0 } },
    affiliates: [
      { first_name: 'Ein', last_name: 'Affiliate', email: 'af@b.test', instagram: 'ein_affiliate',
        program_name: PROG },
      { first_name: 'Zwei', last_name: 'Affiliate', email: 'zw@b.test', instagram: 'zwei_affiliate',
        program_name: PROG },
    ],
    tasks: [{ id: 'a1', name: 'ein_affiliate — Ein Affiliate', status: 'ongeboardet',
              farbe: '#87909e', beschreibung: 'x\nigfu-handle: ein_affiliate' }],
  });
  await warte(w, 900);
  klick(w, doc.querySelector('#igfu-launch'));
  await warte(w, 3000);
  const h = doc.querySelector('.igfu-form-hinweis');
  pruefe('Der Zaehler ist auf dem Stand von jetzt',
    !!h && /1 Affiliate\(s\) ohne Task/.test(h.textContent || ''), h && h.textContent);
  pruefe('Und es wurde nichts angelegt', serverTasks.length === 1, String(serverTasks.length));
}

gruppe('Karteileiche: der gueltige Task behaelt die Unterhaltung');
{
  // Beide Tasks tragen T1. Bis 9.3 entschied allein der Follow-Tag, sonst der
  // zuletzt gefundene — eine stillgelegte Dublette konnte den gueltigen Task
  // also aus dem Register draengen. Danach merkt vormerken() fuer diese
  // Unterhaltung nichts mehr vor, und die Person faellt still aus dem CRM,
  // obwohl ihr gueltiger Task daneben steht.
  const leiche = { id: 'a1', name: 'mara.alt — Mara Kell (alter Account)', status: 'ignore',
                   farbe: '#87909e', beschreibung: beschreibungMit('T1'), tags: ['karteileiche'] };
  const gueltig = { id: 'a2', name: 'marakell.runs — Mara Kell', status: 'angeschrieben',
                    farbe: '#87909e', beschreibung: beschreibungMit('T1') };
  {
    const { doc, w } = await starte({ speicher: MIT_CLICKUP, tasks: [leiche, gueltig] });
    await warte(w, 1200);
    pruefe('Leiche zuerst gelesen: die Zeile zeigt den gueltigen Task',
      chip(doc, 0, 'crm').textContent === 'angeschrieben', chip(doc, 0, 'crm').textContent);
  }
  {
    // Andere Reihenfolge, gleiches Ergebnis. In welcher Reihenfolge ClickUp
    // die Liste ausliefert, ist nicht zugesagt und nichts, worauf sich die
    // Regel stuetzen darf — bis 9.3 entschied genau das mit.
    const { doc, w } = await starte({ speicher: MIT_CLICKUP, tasks: [gueltig, leiche] });
    await warte(w, 1200);
    pruefe('Leiche zuletzt gelesen: ebenso',
      chip(doc, 0, 'crm').textContent === 'angeschrieben', chip(doc, 0, 'crm').textContent);
  }
}


gruppe('Karteileiche: steht sie allein, bleibt sie im Register');
{
  // Leichen ganz aussperren waere der naheliegende Fix — und falsch. cuTasks
  // beantwortet auch „gibt es zu dieser Unterhaltung ueberhaupt einen Task",
  // und uebernehmen() legt fuer jede Unterhaltung ohne Eintrag einen an. Eine
  // ausgesperrte Leiche waere damit eine Wiederbelebungsmaschine.
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'mara.alt — Mara Kell (alter Account)', status: 'ignore',
              farbe: '#87909e', beschreibung: beschreibungMit('T1'), tags: ['karteileiche'] }],
  });
  await warte(w, 1200);
  pruefe('Die Zeile zeigt die Leiche, nicht das Pluszeichen',
    chip(doc, 0, 'crm').textContent === 'ignore', chip(doc, 0, 'crm').textContent);
  pruefe('Und es wurde nichts angelegt', angelegte(aufrufe).length === 0,
    JSON.stringify(angelegte(aufrufe)));
}


gruppe('Bild-Register: die Pille zeigt den gueltigen Task, nicht die Leiche');
{
  // Dasselbe Profilbild an einer Leiche und am gueltigen Task, die Leiche
  // zuerst. Im Bild-Register gewann bis 9.3 der erste Fund.
  const BILD = '707070707';
  const { doc, w } = await starte({
    pfad: '/creator_marketing_hub/creator_discovery/',
    speicher: MIT_CLICKUP,
    markt: [{ handle: 'mara.kell', bild: BILD }],
    tasks: [
      { id: 'a1', name: 'mara.alt — Mara (alter Account)', status: 'ignore', farbe: '#87909e',
        beschreibung: 'stillgelegt\nigfu-bild: ' + BILD, tags: ['karteileiche'] },
      { id: 'a2', name: 'mara.kell — Mara Kell', status: 'zugesagt', farbe: '#87909e',
        beschreibung: 'x\nigfu-bild: ' + BILD },
    ],
  });
  await warte(w, 1500);
  const p = [...doc.querySelectorAll('.igfu-crm-pille')].find((x) => x.dataset.handle === 'mara.kell');
  pruefe('Die Pille nennt den Status des gueltigen Tasks',
    !!p && p.textContent === 'zugesagt', p && p.textContent);
}


gruppe('An eine Karteileiche wird keine Unterhaltung gehaengt');
{
  // Das dritte Loch, am 11.11.2026 gefunden: scanRows merkte 'verbinden' vor,
  // sobald im Bild-Register ein Task ohne Unterhaltung stand — ohne zu schauen,
  // ob er stillgelegt ist. Die Nachbarzeile fuer verbinden-handle prueft das
  // seit laengerem, diese nicht. Die Leiche haette die Unterhaltung bekommen
  // und mit ihr den Platz im Thread-Register.
  //
  // 111111111 ist das Profilbild der ersten Zeile im Pruefstand.
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'alt.konto — Mara (alter Account)', status: 'ignore',
              farbe: '#87909e', beschreibung: 'stillgelegt\nigfu-bild: 111111111',
              tags: ['karteileiche'] }],
  });
  await warte(w, 2500);
  const ana1 = aufrufe.filter((x) => String(x.pfad).startsWith('/task/a1'));
  pruefe('Keine einzige Anfrage an die Leiche', ana1.length === 0, JSON.stringify(ana1));
}


gruppe('Ein alter verbinden-Auftrag laeuft nicht gegen eine Leiche');
{
  // Auftraege liegen im GM-Speicher und ueberleben den Versionswechsel.
  // Deshalb steht der Schutz auch hinten, in ausfuehren(), nicht nur beim
  // Vormerken: einer, der unter 9.3 noch auf eine Leiche zeigte, laeuft sonst
  // gleich nach dem Update los.
  // Der Spiegel muss mit im Speicher liegen, nicht erst geladen werden.
  // Sonst ist das Bild-Register leer, wenn die Warteschlange anlaeuft, der
  // Auftrag faellt wegen „kein Ziel" heraus — und die Pruefung ginge durch,
  // ohne die Leichen-Regel ueberhaupt zu beruehren. Genau so ist sie beim
  // ersten Versuch durchgegangen, obwohl die Regel ausgebaut war.
  const LEICHE = {
    taskId: 'a1', titel: 'alt.konto — Mara (alter Account)', status: 'ignore',
    farbe: '#87909e', tids: [], bild: '111111111', nutzer: '', handle: 'alt.konto',
    leiche: true, tags: ['karteileiche'], url: 'https://app.clickup.com/t/a1',
  };
  const { w, store, aufrufe } = await starte({
    speicher: Object.assign({}, MIT_CLICKUP, {
      'clickup:tasks:v1': {
        stand: Date.now(), geladen: Date.now(),
        tasks: {}, bilder: { 111111111: LEICHE }, nutzer: {}, ohneThread: [LEICHE],
      },
      'clickup:queue:v1': [{ art: 'verbinden', tid: 'T1', titel: 'Mara Kell',
                             bild: '111111111', zeit: Date.now(), versuche: 0 }],
    }),
    tasks: [{ id: 'a1', name: 'alt.konto — Mara (alter Account)', status: 'ignore',
              farbe: '#87909e', beschreibung: 'stillgelegt\nigfu-bild: 111111111',
              tags: ['karteileiche'] }],
  });
  await warte(w, 2500);
  const ana1 = aufrufe.filter((x) => String(x.pfad).startsWith('/task/a1'));
  pruefe('Die Leiche bleibt unberuehrt', ana1.length === 0, JSON.stringify(ana1));
  // Verworfen, nicht liegengelassen: ein Auftrag, der stehen bleibt, blockiert
  // die ganze Warteschlange.
  pruefe('Und der Auftrag ist verworfen',
    (store.get('clickup:queue:v1') || []).length === 0,
    JSON.stringify(store.get('clickup:queue:v1')));
}


gruppe('Marker: ein Handle mit Unterstrichen uebersteht den Weg durch ClickUp');
{
  // Der Schaden vom 11.11.2026: „_mondkalb_ wird nicht erkannt".
  //
  // ClickUp speichert die Beschreibung als Markdown. „_mondkalb_" ist dort
  // Kursivschrift, also liefert die gerenderte Fassung „igfu-handle: mondkalb"
  // — die Unterstriche sind weg. taskAufbereiten() las diese Fassung zuerst
  // und lernte den verstuemmelten Handle. Damit findet der Handle-Schluessel
  // die Unterhaltung nicht mehr, und weil seit 9.2 der Name dem Marker folgt,
  // wandert der Schaden zusaetzlich in den Task-Namen.
  //
  // Der Pruefstand liefert die drei Fassungen jetzt so, wie ClickUp sie
  // liefert; „beschreibung" ist das Markdown, die gerenderte Fassung wird
  // daraus gebildet.
  // Genommen wird die Fassung, die ClickUp am 11.11.2026 fuer „_jul_bananas_"
  // wirklich geliefert hat — da steckt in *beiden* Feldern ein Schaden, und
  // zwar ein verschiedener:
  //
  //   markdown_description  igfu-handle: _jul\_bananas_   (teils escaped)
  //   text_content          igfu-handle: jul_bananas      (kursiv gefressen)
  //
  // Die markdown-Fassung ist nur dann die richtige, wenn der Backslash vorher
  // aufgeloest wird. Ohne das liest die Zeichenklasse [a-z0-9._] bis zum
  // Backslash und bricht bei „_jul" ab — also nicht der gefressene, sondern
  // ein abgeschnittener Handle. Beide Wege sind falsch, auf verschiedene Art.
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: 'IG1', titel: 'Julia', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IG1', handle: '_jul_bananas_', titel: 'Julia' },
    tasks: [{ id: 'a1', name: 'Julia', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG1\nigfu-handle: _jul\\_bananas_',
              beschreibungRoh: 'x\nigfu-ig: IG1\nigfu-handle: jul_bananas' }],
  });
  await warte(w, 4000);
  const namen = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name)
    .map((a) => a.data.name);
  pruefe('Der Name traegt den vollstaendigen Handle',
    namen.includes('_jul_bananas_ — Julia'), JSON.stringify(namen));
  pruefe('Nicht den kursiv gefressenen',
    !namen.some((n) => /^jul_bananas —/.test(n)), JSON.stringify(namen));
  pruefe('Und nicht den am Backslash abgeschnittenen',
    !namen.some((n) => /^_jul —/.test(n)), JSON.stringify(namen));
}

gruppe('Marker: die gerenderte Fassung allein verstuemmelt den Handle nicht mehr');
{
  // Gegenprobe zur Lage oben, diesmal mit der Fassung, die ClickUp heute im
  // Bestand hat: markdown traegt „_selma.k_", die gerenderte Fassung traegt
  // „selma.k". Gelesen werden muss die erste.
  const { w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: 'IG2', titel: 'Selma', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IG2', handle: '_selma.k_', titel: 'Selma' },
    tasks: [{ id: 'a1', name: 'Selma', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IG2\nigfu-handle: _selma.k_',
              beschreibungRoh: 'x\nigfu-ig: IG2\nigfu-handle: selma.k' }],
  });
  await warte(w, 4000);
  const namen = aufrufe.filter((a) => a.methode === 'PUT' && a.data && a.data.name)
    .map((a) => a.data.name);
  pruefe('Der Marker schlaegt die gerenderte Fassung',
    namen.includes('_selma.k_ — Selma'), JSON.stringify(namen));
}

gruppe('Marker: beim Schreiben wird der Unterstrich escaped');
{
  // Die andere Haelfte: schreibt das Skript „igfu-handle: _mondkalb_" roh,
  // macht ClickUp daraus wieder Kursivschrift und der naechste Lauf liest
  // erneut einen verstuemmelten Handle. Der Marker muss escaped rausgehen.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    karte: { handle: '_mondkalb_' },
  });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));   // Timo, der Thread ohne Handle
  await warte(w, 2500);
  const b = (serverTasks[0] || {}).beschreibung || '';
  pruefe('Der angelegte Task traegt den escapten Marker',
    /igfu-handle:\s*\\_mondkalb\\_/.test(b), b.slice(-90));
  pruefe('Roh steht er nirgends',
    !/igfu-handle:\s*_mondkalb_/.test(b), b.slice(-90));
  // Entscheidend ist nicht die Schreibweise, sondern dass der Wert den
  // Rundlauf uebersteht: zurueckgefuehrt muss wieder der ganze Handle dastehen.
  pruefe('Zurueckgefuehrt steht der ganze Handle da',
    /igfu-handle:\s*_mondkalb_/.test(ohneEscape(b)), ohneEscape(b).slice(-90));
}

gruppe('Handle: die Markerzeile geht vor dem Namen raus');
{
  // Name und Marker sind zwei Anfragen. Bricht es dazwischen ab, bleibt einer
  // der beiden Halbzustaende stehen — und nur einer davon heilt wieder:
  //
  //   Marker ohne Namen  heilt, der Namensauftrag liest den Marker.
  //   Name ohne Marker   bleibt. Der Namensauftrag steigt bei fehlendem
  //                      task.handle sofort aus, „handle-fehlt" bleibt dran,
  //                      und die Zusammenfuehrung mit dem UpPromote-Zwilling
  //                      laeuft ueber den Marker, findet also nichts.
  //
  // So stand „schonachselin — Selin🧊" (Task F) am 11.11.2026 da, mit
  // einem zweiten Task derselben Person daneben. Deshalb zuerst der Marker.
  const { doc, w, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    karte: { handle: 'timo__47' },
  });
  await warte(w, 600);
  klick(w, chip(doc, 2, 'followup'));   // Timo, der Thread ohne Handle
  await warte(w, 2500);
  const puts = aufrufe
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => a.methode === 'PUT' && a.data);
  const marker = puts.find(({ a }) => /igfu-handle/.test(a.data.markdown_description || ''));
  const name = puts.find(({ a }) => a.data.name);
  pruefe('Beide Anfragen gehen raus', !!marker && !!name,
    JSON.stringify(puts.map(({ a }) => Object.keys(a.data))));
  pruefe('Der Marker zuerst', marker && name && marker.i < name.i,
    JSON.stringify({ marker: marker && marker.i, name: name && name.i }));
}

gruppe('Partner-Ordner: eine dort geoeffnete Unterhaltung wird erkannt');
{
  // Der Partner-Ordner hat eine eigene Adressform, /direct/partnerships/t/…
  // Das Muster in igOffenerThread() kannte bis 9.5 nur /direct/t/… — damit
  // galt jede aus dem Partner-Ordner geoeffnete Unterhaltung als „keine
  // offen": keine Kopfleiste, keine ClickUp-Karte, kein Handle aus der Karte,
  // und das Postfach wurde nicht festgehalten.
  //
  // Am 11.11.2026 an „pfosti_w" (9000000000000747) aufgefallen: die
  // Unterhaltung war offen und hatte als einzige von zwoelf keinen
  // Kopf-Eintrag.
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: 'IGP', titel: 'Pfosti', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IGP', handle: 'pfosti_w', titel: 'Pfosti', partner: true },
    tasks: [{ id: 'a1', name: 'pfosti_w — Pfosti', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IGP\nigfu-handle: pfosti_w' }],
  });
  await warte(w, 2500);
  pruefe('Die Adresse des Partner-Ordners zaehlt als geoeffnet',
    /\/direct\/partnerships\/t\//.test(w.location.pathname), w.location.pathname);
  pruefe('Die Kopfleiste steht da',
    !!doc.querySelector('.igfu-kopf'),
    [...doc.querySelectorAll('.igfu-tags')].map((e) => e.dataset.tid).join(','));
  // Die Adresse ist die einzige Quelle, die ohne die Zeile in der Liste
  // auskommt — genau darum ging es bei pfosti_w.
  pruefe('Das Partner-Postfach ist hinterlegt',
    (store.get('igfu:postfachart:v1') || {}).IGP === 'partner',
    JSON.stringify(store.get('igfu:postfachart:v1') || {}));
}

gruppe('Partner-Ordner: die normale Adresse laesst das Postfach in Ruhe');
{
  // Der Umkehrschluss gilt nicht. Instagram liefert eine Partner-Unterhaltung
  // auch unter /direct/t/<kennung> aus — und genau so baut das Skript seine
  // eigenen Links, solange das Postfach unbekannt ist. Wuerde daraus „normal"
  // gelernt, machte jeder Klick auf einen solchen Link den richtigen Eintrag
  // kaputt.
  const { w, store } = await starte({
    speicher: Object.assign({}, MIT_CLICKUP, { 'igfu:postfachart:v1': { IGQ: 'partner' } }),
    ig: [{ id: 'IGQ', titel: 'Pfosti', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IGQ', handle: 'pfosti_w', titel: 'Pfosti' },   // normale Adresse
    tasks: [{ id: 'a1', name: 'pfosti_w — Pfosti', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-ig: IGQ\nigfu-handle: pfosti_w' }],
  });
  await warte(w, 2500);
  pruefe('„partner" bleibt stehen',
    (store.get('igfu:postfachart:v1') || {}).IGQ === 'partner',
    JSON.stringify(store.get('igfu:postfachart:v1') || {}));
}

gruppe('Partner-Ordner: der geschriebene Link zeigt in den Partner-Ordner');
{
  // Gemeldet am 11.11.2026 an wander_cora (Task G): in der Beschreibung
  // stand fuer jede Unterhaltung die normale Adresse, auch fuer die im
  // Partner-Ordner. Das Postfach war dem Skript bekannt — es wurde beim
  // Schreiben des Links nur nicht gefragt.
  const { w, aufrufe } = await starte({
    speicher: Object.assign({}, MIT_CLICKUP, { 'igfu:postfachart:v1': { IGR: 'partner' } }),
    ig: [{ id: 'IGR', titel: 'Pfosti', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IGR', handle: 'pfosti_w', titel: 'Pfosti', partner: true },
    // Handle ja, Unterhaltung nein — das Skript haengt sie ueber den Handle an
    // und schreibt dabei den Link.
    tasks: [{ id: 'a1', name: 'pfosti_w — Pfosti', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'x\nigfu-handle: pfosti_w' }],
  });
  await warte(w, 4000);
  const texte = aufrufe
    .filter((a) => a.methode === 'PUT' && a.data && a.data.markdown_description)
    .map((a) => a.data.markdown_description);
  const mitLink = texte.filter((t) => /instagram\.com\/direct\/[^)]*t\/IGR/.test(t));
  pruefe('Ein Link auf die Unterhaltung wird geschrieben', mitLink.length > 0,
    JSON.stringify(texte).slice(0, 200));
  pruefe('Und er zeigt in den Partner-Ordner',
    mitLink.every((t) => /direct\/partnerships\/t\/IGR/.test(t)),
    JSON.stringify(mitLink).slice(0, 200));
}

// ---------- 9.9: Einstellungs-Formular und Tag-Abgleich ----------

gruppe('Tag-Abgleich nimmt Tags auf, die nur an Tasks hängen');
{
  // Der Kern der Sache. Bis 9.8 war die Space-Liste die einzige Quelle fuer
  // das Tag-Menue. Haengt ein Tag an einem Task, ohne im Space gemeldet zu
  // sein — was ClickUp beim Verschieben eines Tasks zwischen Spaces erzeugt —,
  // war er im Menue fuer immer unsichtbar.
  //
  // Der Pruefstand kann den Fall abbilden: `tags` ist die Space-Liste,
  // `tasks[].tags` sind die am Task haengenden. Hier melden sie absichtlich
  // Verschiedenes.
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    tags: [TAG],
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [TAG, 'aus-anderem-space'] }],
  });
  await klickKnopf(w, doc, 'Tags mit ClickUp abgleichen');
  await warte(w, 3000);
  const liste = (store.get('clickup:tagliste:v1') || []).map((t) => t.name);
  pruefe('Der Tag aus dem Space steht zur Auswahl', liste.includes(TAG), JSON.stringify(liste));
  pruefe('Der Tag, der nur am Task hängt, steht auch zur Auswahl',
    liste.includes('aus-anderem-space'), JSON.stringify(liste));
  // Ein gepufferter Stand ohne Zeitpunkt veraltet stumm — dieselbe Falle, die
  // am 10.11.2026 „low potential" verschluckt hat.
  pruefe('Die Liste bekommt einen Stand',
    Number(store.get('clickup:tagliste:stand:v1')) > 0,
    String(store.get('clickup:tagliste:stand:v1')));
}

gruppe('Tag-Abgleich: der Tag taucht danach im Menü der Unterhaltung auf');
{
  // Die Gegenprobe am sichtbaren Ende: nicht nur im Speicher, sondern in dem
  // Menue, aus dem Josia auswaehlt.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tags: [TAG],
    ig: [{ id: 'IG1', titel: 'Mara Kell', vorschau: 'Hallo', zeit: '2h' }],
    igOffen: { tid: 'IG1', handle: 'marakell.runs', titel: 'Mara Kell' },
    tasks: [{ id: 'a1', name: 'marakell.runs — Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: 'igfu-ig: IG1\nigfu-handle: marakell.runs', tags: ['nur-am-task'] }],
  });
  await warte(w, 4000);
  const plus = doc.querySelector('.igfu-kopf .igfu-tag[data-kind="tagmenue"]');
  pruefe('Das Tag-Menü ist da', !!plus);
  if (plus) {
    klick(w, plus);
    await warte(w, 300);
    const eintraege = [...doc.querySelectorAll('.igfu-menue-text')].map((e) => e.textContent);
    pruefe('Der nur am Task hängende Tag steht im Menü',
      eintraege.includes('nur-am-task'), JSON.stringify(eintraege));
  }
}

gruppe('Tag-Abgleich meldet einen Fehler, statt ihn zu verschlucken');
{
  // Bis 9.8 hing der einzige Aufruf an einem .catch(() => {}). Ein abgelaufener
  // Token blieb damit stumm, und die alte Liste sah aus wie eine frische.
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [{ id: 'a1', name: 'Mara Kell', status: 'angeschrieben', farbe: '#87909e',
              beschreibung: beschreibungMit('T1'), tags: [] }],
    fehler: (methode, pfad) =>
      (methode === 'GET' && /^\/space\/[^/]+\/tag$/.test(pfad) ? 'token' : null),
  });
  await klickKnopf(w, doc, 'Tags mit ClickUp abgleichen');
  await warte(w, 3000);
  const t = doc.querySelector('#igfu-toast');
  pruefe('Der Fehler steht im Hinweis', /^Tags: /.test(t.textContent), t.textContent);
}

gruppe('Das Einstellungs-Formular ist geordnet und vollständig');
{
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 1500);
  const form = doc.querySelector('.igfu-form');
  const gruppen = [...form.querySelectorAll('.igfu-form-gruppe')];
  pruefe('Es gibt sechs Abschnitte (seit 10.1 mit dem Nachfass-Sammler)', gruppen.length === 6,
    gruppen.map((g) => g.querySelector('.igfu-form-gruppe-titel, summary').textContent).join(' | '));
  const alle = [...form.querySelectorAll('button')];
  const heimatlos = alle.filter((b) => !b.closest('.igfu-form-gruppe'));
  pruefe('Kein Knopf steht ausserhalb eines Abschnitts', heimatlos.length === 0,
    heimatlos.map((b) => b.textContent).join(', '));
  // Jeder Knopf genau einmal: beim Umsortieren ist genau das die Gefahr.
  const namen = alle.map((b) => b.textContent);
  pruefe('Kein Knopf doppelt', new Set(namen).size === namen.length, JSON.stringify(namen));
  const klappe = form.querySelector('.igfu-form-klappe');
  pruefe('Die einmaligen Reparaturen stehen zugeklappt', !!klappe && !klappe.open);
  const drin = klappe ? [...klappe.querySelectorAll('button')].map((b) => b.textContent) : [];
  pruefe('Hinter der Klappe stehen genau die drei Altlasten',
    drin.length === 3
    && drin.includes('Kennungen richtigstellen')
    && drin.includes('Alte Postfach-Links entfernen')
    && drin.includes('Anschreib-Links nachtragen'),
    JSON.stringify(drin));
  // „Schreibt in ClickUp" muss am Abschnitt ablesbar sein, nicht nur im
  // Hilfetext des einzelnen Knopfes.
  const schreibt = [...form.querySelectorAll('.igfu-form-gruppe[data-art="schreibt"] button')]
    .map((b) => b.textContent);
  pruefe('Die schreibende Gruppe ist als solche markiert',
    schreibt.includes('Namen richtigstellen') && schreibt.includes('Fehlende Fristen nachtragen'),
    JSON.stringify(schreibt));
  pruefe('Und der Knopf im Kopf heisst nicht mehr „ClickUp"',
    [...doc.querySelectorAll('.igfu-head-actions button')].some((b) => b.textContent === 'Einstellungen')
    && ![...doc.querySelectorAll('.igfu-head-actions button')].some((b) => b.textContent === 'ClickUp'));
}

gruppe('Formular und Liste scrollen in sich, das Panel schneidet nichts ab');
{
  // jsdom rechnet kein Layout — pruefbar ist deshalb die Zusage, nicht das
  // Ergebnis. Genau diese drei Regeln waren am 25.11.2026 die Ursache: das
  // Panel stand auf overflow: visible, und beide Kinder hatten das
  // voreingestellte min-height: auto, konnten also nicht schrumpfen. Das
  // 706 px hohe Formular hing aus dem 596 px hohen Panel heraus, 104 px davon
  // unter dem Fensterrand.
  const { doc, w } = await starte({ speicher: MIT_CLICKUP });
  await warte(w, 1200);
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    .replace(/\s+/g, ' ');
  pruefe('Das Panel klippt seinen Inhalt',
    /#igfu-panel \{[^}]*overflow: hidden/.test(css));
  pruefe('Das Formular scrollt in sich',
    /\.igfu-form \{[^}]*overflow-y: auto/.test(css) && /\.igfu-form \{[^}]*min-height: 0/.test(css));
  pruefe('Die Liste scrollt in sich',
    /\.igfu-body \{[^}]*overflow-y: auto[^}]*min-height: 0/.test(css));
  // Ohne diesen Faktor schrumpfen Liste und Formular im Verhaeltnis ihrer
  // Hoehen — das Formular landete dabei bei 48 px.
  pruefe('Beim Schrumpfen weicht die Liste, nicht das Formular',
    /\.igfu-body \{[^}]*flex-shrink: 100/.test(css));
}

gruppe('Anschreib-Links: die Partner-Adressform gilt als vorhandener Link');
{
  // Am 25.11.2026 im Bestand gefunden: nelly.schulte.1111 und theveganvillage
  // galten als „ohne Link", weil ihre Unterhaltung im Partner-Ordner liegt und
  // die Adresse dort „/direct/partnerships/t/" lautet. Der Knopf haette ihnen
  // einen ig.me-Link neben den laengst funktionierenden gesetzt.
  const { doc, w, serverTasks } = await starte({
    speicher: MIT_CLICKUP,
    tasks: [
      { id: 'p1', name: 'im.partner — Partner', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: '[Unterhaltung auf Instagram öffnen](https://www.instagram.com/direct/partnerships/t/90000000000007278/)\nigfu-handle: im.partner' },
      { id: 'p2', name: 'ganz.ohne — Ohne', status: 'ongeboardet', farbe: '#b660e0',
        beschreibung: 'nichts weiter\nigfu-handle: ganz.ohne' },
    ],
  });
  await klickKnopf(w, doc, 'Anschreib-Links nachtragen');
  await warte(w, 2500);
  pruefe('Der Partner-Task bleibt unberührt',
    !/ig\.me/.test(serverTasks[0].beschreibung || ''), serverTasks[0].beschreibung);
  pruefe('Der Task ganz ohne Link bekommt trotzdem einen',
    (serverTasks[1].beschreibung || '').includes('https://ig.me/m/ganz.ohne'),
    serverTasks[1].beschreibung);
}

// ======================= Nachfass-Sammler (10.1) =========================
// Alle Namen, Handles und Kennungen hier sind erfunden.
const SAMMEL_TID = '900000000003311';
const TAG_MS = 86400000;
const T0 = 1700000000000;   // Zeitstempel der Testnachrichten
const sammelTask = (extra = {}) => ({
  id: 's1', name: 'zzz.sammel — Sammel', status: 'erste ware versendet', farbe: '#b660e0',
  due: Date.now() - 3 * TAG_MS,
  beschreibung: 'x\nigfu-ig: ' + SAMMEL_TID + '\nigfu-handle: zzz.sammel',
  ...extra,
});
// Die Listenzeile meldet die letzte Nachricht vor 20 Wochen. Sonst setzt das
// Skript beim Lesen der Liste eine neue Frist ab heute, und der Task waere
// kein Kandidat mehr — so verhaelt es sich auch im Browser.
const SAMMEL_ZEILE = { id: SAMMEL_TID, titel: 'Sammel', vorschau: 'a', zeit: '20w' };
const sammelVerlauf = [
  { id: 'n1', zeit: T0, fbid: '900000000000111', von: 'zzz.sammel', text: 'Paket ist da, danke!' },
  { id: 'n2', zeit: T0 + 1 * 100000, fbid: '900000000000222', von: 'tzampasfood', text: 'Freut mich. Meine Nummer ist 11100011100 wie besprochen' },
  { id: 'n3', zeit: T0 + 2 * 100000, fbid: '900000000000111', von: 'zzz.sammel', typ: 'SlideMessageImage', bild: true },
  { id: 'n4', zeit: T0 + 3 * 100000, fbid: '900000000000111', leer: true },
  { id: 'n5', zeit: T0 + 4 * 100000, fbid: '900000000000111', von: 'zzz.sammel', text: 'zurückgezogen', geloescht: true },
  { id: 'n6', zeit: T0 + 5 * 100000, fbid: '900000000000111', von: 'zzz.sammel', typ: 'SlideMessageXMAContent' },
];
const korbVon = (store) => ((store.get('nachfass:korb:v1') || {}).unterhaltungen) || {};

// 11.6: Auch der Tab-Weg kennzeichnet gekürzte Verläufe.
gruppe('Sammler: 20 sichtbare Nachrichten gelten als gekürzt, weniger nicht (11.6)');
{
  const zwanzig = Array.from({ length: 20 }, (_, i) => ({ id: 'z' + i, zeit: T0 + i * 100000,
    fbid: '900000000000111', von: 'zzz.sammel', text: 'Nachricht ' + i }));
  const a = await starte({
    speicher: MIT_CLICKUP, ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: zwanzig, tasks: [sammelTask()],
  });
  await warte(a.w, 4600);
  const u = korbVon(a.store)[SAMMEL_TID];
  pruefe('20 sichtbar: abgeschnitten true', u && u.abgeschnitten === true, JSON.stringify(u && { ...u, nachrichten: Object.keys(u.nachrichten || {}).length }));
  const b = await starte({
    speicher: MIT_CLICKUP, ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf, tasks: [sammelTask()],
  });
  await warte(b.w, 4600);
  const v = korbVon(b.store)[SAMMEL_TID];
  pruefe('6 sichtbar: abgeschnitten false', v && v.abgeschnitten === false, JSON.stringify(v && v.abgeschnitten));
}

gruppe('Sammler: liest bei einem Nachfass-Kandidaten den sichtbaren Verlauf mit');
{
  const { doc, w, store, aufrufe } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
  });
  await warte(w, 4600);
  const u = korbVon(store)[SAMMEL_TID];
  pruefe('Die Unterhaltung liegt im Korb', !!u, JSON.stringify(korbVon(store)).slice(0, 200));
  const n = (u && u.nachrichten) || {};
  pruefe('Vier Nachrichten: ohne die ungezeichnete und ohne die gelöschte',
    Object.keys(n).sort().join(',') === 'n1,n2,n3,n6', Object.keys(n).join(','));
  pruefe('Richtung des Gegenübers erkannt', n.n1 && n.n1.von === 'gegenueber', JSON.stringify(n.n1));
  pruefe('Eigene Nachricht erkannt', n.n2 && n.n2.von === 'ich', JSON.stringify(n.n2));
  pruefe('Nur der Inhalt, ohne Datumstrenner und Reaktion',
    n.n1 && n.n1.text === 'Paket ist da, danke!', JSON.stringify(n.n1));
  pruefe('Elfstellige Zahl (Steuer-ID) wird nicht gesammelt',
    n.n2 && !/11100011100/.test(n.n2.text) && /entfernt/.test(n.n2.text), n.n2 && n.n2.text);
  pruefe('Bild nur als Art, ohne Inhalt', n.n3 && n.n3.art === 'bild' && !n.n3.text, JSON.stringify(n.n3));
  pruefe('Geteilter Inhalt als Art', n.n6 && n.n6.art === 'geteilt', JSON.stringify(n.n6));
  pruefe('Task, Handle und Status stehen am Korb-Eintrag',
    u && u.taskId === 's1' && u.handle === 'zzz.sammel' && u.status === 'erste ware versendet', JSON.stringify(u && { ...u, nachrichten: 0 }));
  pruefe('Der Sammler schreibt nichts nach ClickUp',
    !aufrufe.some((a) => a.methode === 'POST' && /comment/.test(a.pfad)), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Eine Meldung sagt, dass mitgelesen wurde', /Sammler/.test(meldung), meldung);
}

gruppe('Sammler: Nicht-Kandidaten bleiben unberührt');
for (const [fall, extra] of [
  ['Frist in der Zukunft', { due: Date.now() + 5 * TAG_MS }],
  ['ohne Frist', { due: null }],
  ['Endstatus', { status: 'abgesagt', farbe: '#e5484d' }],
  ['Karteileiche', { tags: ['karteileiche'] }],
]) {
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: SAMMEL_TID, titel: 'Sammel', vorschau: 'a', zeit: '2h' }],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask(extra)],
  });
  await warte(w, 4600);
  pruefe('Nichts gesammelt: ' + fall, !korbVon(store)[SAMMEL_TID], JSON.stringify(korbVon(store)).slice(0, 120));
}

gruppe('Sammler: ein fremder Verlauf unter der Adresse wird verworfen');
{
  // Beim Wechsel steht kurz die neue Adresse über dem alten Verlauf. Nennt
  // ein Absender den Handle eines *anderen* Tasks im CRM, wird nichts genommen.
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: [{ id: 'f1', zeit: T0, fbid: '900000000000333', von: 'zzz.jemand.anders', text: 'Hallo' }],
    tasks: [sammelTask(), sammelTask({ id: 's9', name: 'zzz.jemand.anders — Anders', due: null,
      beschreibung: 'x\nigfu-handle: zzz.jemand.anders' })],
  });
  await warte(w, 4600);
  pruefe('Korb bleibt leer', !korbVon(store)[SAMMEL_TID], JSON.stringify(korbVon(store)).slice(0, 120));
}

gruppe('Sammler: zwei verschiedene fremde Absender in einer 1:1-Unterhaltung — verworfen');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: [
      { id: 'x1', zeit: T0, fbid: '900000000000111', von: 'zzz.sammel', text: 'Eins' },
      { id: 'x2', zeit: T0 + 100000, fbid: '900000000000444', von: 'zzz.sammel', text: 'Zwei' },
      { id: 'x3', zeit: T0 + 200000, fbid: '900000000000222', von: 'tzampasfood', text: 'Drei' },
    ],
    tasks: [sammelTask()],
  });
  await warte(w, 4600);
  pruefe('Korb bleibt leer', !korbVon(store)[SAMMEL_TID], JSON.stringify(korbVon(store)).slice(0, 120));
}

// 10.5: Bis 10.4 fiel eine Unterhaltung weg, sobald im aria-label ein anderer
// Name stand als der Handle des Tasks — etwa ein Anzeigename oder ein
// geänderter Handle. Im ersten echten Tab-Lauf kamen so nur 28 von 234 an.
gruppe('Sammler: ein Label mit unbekanntem Namen verwirft die Unterhaltung nicht mehr');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: [
      { id: 'y1', zeit: T0, fbid: '900000000000111', von: 'sammelanzeige', text: 'Paket ist da' },
      { id: 'y2', zeit: T0 + 100000, fbid: '900000000000222', von: 'tzampasfood', text: 'Super!' },
    ],
    tasks: [sammelTask()],
  });
  await warte(w, 4600);
  const u = korbVon(store)[SAMMEL_TID];
  pruefe('Gelesen', !!u, JSON.stringify(korbVon(store)).slice(0, 120));
  pruefe('Richtung trotzdem richtig', u && u.nachrichten.y1.von === 'gegenueber' && u.nachrichten.y2.von === 'ich',
    JSON.stringify(u && u.nachrichten));
}

gruppe('Sammler: merkt sich, dass die Unterhaltung vor dem Öffnen ungelesen war');
{
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: SAMMEL_TID, titel: 'Sammel', vorschau: '2 new messages', zeit: '20w', ungelesen: true }],
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
  });
  await warte(w, 600);
  w.history.pushState({}, '', '/direct/t/' + SAMMEL_TID + '/');
  await warte(w, 4600);
  const u = korbVon(store)[SAMMEL_TID];
  pruefe('Im Korb als vorher ungelesen vermerkt', u && u.warUngelesen === true, JSON.stringify(u && u.warUngelesen));
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Hinweis zum Wieder-ungelesen-Setzen', /wieder auf ungelesen/.test(meldung), meldung);
}

gruppe('Sammler: Export als Datei, danach ist der Korb leer');
{
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
  });
  await warte(w, 4600);
  let datei = null;
  doc.addEventListener('click', (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[download]');
    if (a) { e.preventDefault(); datei = { name: a.download, href: a.getAttribute('href') }; }
  }, true);
  await klickKnopf(w, doc, 'Korb exportieren');
  await warte(w, 200);
  pruefe('Eine Datei wird angeboten', datei && /^nachfass-korb-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(datei.name), JSON.stringify(datei && datei.name));
  let inhalt = null;
  try { inhalt = JSON.parse(decodeURIComponent(datei.href.replace(/^data:[^,]*,/, ''))); } catch { /* bleibt null */ }
  pruefe('Format ist gekennzeichnet', inhalt && inhalt.format === 'nachfass-korb' && inhalt.formatVersion === 1, JSON.stringify(inhalt && inhalt.format));
  const u = inhalt && inhalt.unterhaltungen && inhalt.unterhaltungen[0];
  pruefe('Nachrichten in zeitlicher Reihenfolge',
    u && u.nachrichten.map((x) => x.id).join(',') === 'n1,n2,n3,n6', JSON.stringify(u && u.nachrichten.map((x) => x.id)));
  pruefe('Medien tragen einen Platzhalter', u && u.nachrichten[2].text === '[Bild]', JSON.stringify(u && u.nachrichten[2]));
  pruefe('Kein Token in der Datei', datei && !/pk_geheim/.test(decodeURIComponent(datei.href)), '');
  // Der Takt läuft weiter und würde die offene Unterhaltung gleich wieder
  // einsammeln — geprüft wird deshalb direkt nach dem Klick.
  pruefe('Der Korb ist danach leer', Object.keys(korbVon(store)).length === 0, JSON.stringify(korbVon(store)).slice(0, 120));
}

// 10.2: Partner-Unterhaltung und normale DM derselben Person haben
// verschiedene Kennungen (am 30.11.2026 an der echten Liste gemessen: gleiche
// Benutzer-ID, zwei Kennungen). Am Task steht oft nur die Partner-Kennung.
// Bis 10.1 fand der Sammler den Task im normalen Postfach deshalb nicht.
const SAMMEL_DM = '900000000003322';
const SAMMEL_NUTZER = '900000000077';
gruppe('Sammler: findet den Task im normalen Postfach über die Benutzer-ID');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    // Das Anhaengen der zweiten Kennung schlaegt hier fehl — so wie im
    // Browser, wenn die Warteschlange noch nicht dran war. Sonst fände der
    // Sammler den Task über die Kennung, und der neue Weg bliebe ungeprüft.
    fehler: (m) => (m === 'PUT' ? 'netz' : null),
    ig: [{ id: SAMMEL_DM, titel: 'Sammel', vorschau: 'a', zeit: '20w', nutzer: SAMMEL_NUTZER, postfach: 'normal' }],
    igOffen: { tid: SAMMEL_DM, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    // Am Task nur die Partner-Kennung, dazu die Benutzer-ID.
    tasks: [sammelTask({ beschreibung: 'x\nigfu-ig: ' + SAMMEL_TID + '\nigfu-handle: zzz.sammel\nigfu-iguser: ' + SAMMEL_NUTZER })],
  });
  await warte(w, 4600);
  const u = korbVon(store)[SAMMEL_DM];
  pruefe('Die normale DM landet im Korb', !!u, JSON.stringify(korbVon(store)).slice(0, 160));
  pruefe('Am richtigen Task', u && u.taskId === 's1', JSON.stringify(u && u.taskId));
  pruefe('Mit vermerktem Weg der Zuordnung', u && u.zuordnung === 'nutzer', JSON.stringify(u && u.zuordnung));
}

gruppe('Sammler: ohne passende Benutzer-ID bleibt die normale DM unberührt');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: SAMMEL_DM, titel: 'Sammel', vorschau: 'a', zeit: '20w', nutzer: '900000000088', postfach: 'normal' }],
    igOffen: { tid: SAMMEL_DM, handle: 'zzz.anders', titel: 'Anders' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask({ beschreibung: 'x\nigfu-ig: ' + SAMMEL_TID + '\nigfu-handle: zzz.sammel\nigfu-iguser: ' + SAMMEL_NUTZER })],
  });
  await warte(w, 4600);
  pruefe('Nichts gesammelt', !korbVon(store)[SAMMEL_DM], JSON.stringify(korbVon(store)).slice(0, 160));
}

gruppe('Sammler: eine Karteileiche mit derselben Benutzer-ID zählt nicht');
{
  const { w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [{ id: SAMMEL_DM, titel: 'Sammel', vorschau: 'a', zeit: '20w', nutzer: SAMMEL_NUTZER, postfach: 'normal' }],
    igOffen: { tid: SAMMEL_DM, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask({ tags: ['karteileiche'],
      beschreibung: 'x\nigfu-ig: ' + SAMMEL_TID + '\nigfu-handle: zzz.sammel\nigfu-iguser: ' + SAMMEL_NUTZER })],
  });
  await warte(w, 4600);
  pruefe('Nichts gesammelt', !korbVon(store)[SAMMEL_DM], JSON.stringify(korbVon(store)).slice(0, 160));
}

// ======================= Verläufe holen ohne Klicken (10.3) ==============
const MIT_META_SEITE = { ...MIT_CLICKUP, 'meta:token:v1': 'EAAG_geheim_meta', 'meta:page:v1': PAGE };
const laufVon = (store) => store.get('nachfass:lauf:v1') || null;
const apiNachrichten = (n, start = 0) => Array.from({ length: n }, (_, i) => ({
  id: 'mm' + (start + i), zeit: T0 + (start + i) * 100000, von: i % 2 ? 'ich' : 'gegenueber', text: 'Nachricht ' + (start + i),
}));
const standzeile = (doc) => [...doc.querySelectorAll('.igfu-form *')].map((e) => e.textContent).join(' ');

gruppe('Verläufe holen: ohne Meta-Token geht alles in den Tab-Lauf');
{
  const { doc, w, store } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    tasks: [sammelTask()],
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 600);
  const frage = (w.__fragen || [])[0] || '';
  pruefe('Vorher wird gefragt', /gelten danach bei Instagram als gelesen/.test(frage), frage);
  pruefe('Die Frage nennt den Grund', /kein Meta-Token/.test(frage), frage);
  const l = laufVon(store);
  pruefe('Der Lauf ist angelegt und aktiv', l && l.aktiv && l.ziele.length === 1 && l.ziele[0].tid === SAMMEL_TID,
    JSON.stringify(l));
  pruefe('Die Standzeile erklärt den fehlenden Token', /Kein Meta-Token — Verläufe kommen nur über den Tab-Lauf/.test(standzeile(doc)),
    standzeile(doc).slice(0, 300));
}

gruppe('Verläufe holen: nach „Nein" startet kein Lauf');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP, ig: [SAMMEL_ZEILE], tasks: [sammelTask()] });
  w.__antwort = false;
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 600);
  pruefe('Kein Lauf', !laufVon(store), JSON.stringify(laufVon(store)));
}

// 10.9: Der letzte Druck auf den Knopf wird festgehalten.
gruppe('Verläufe holen: „Nein" wird als abgelehnt festgehalten und in der Standzeile genannt');
{
  const { doc, w, store } = await starte({ speicher: MIT_CLICKUP, ig: [SAMMEL_ZEILE], tasks: [sammelTask()] });
  await warte(w, 300);
  pruefe('Vorher: noch nicht gedrückt', /noch nicht gedrückt/.test(standzeile(doc)), standzeile(doc).slice(0, 400));
  w.__antwort = false;
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 600);
  const a = store.get('nachfass:abruf:v1') || {};
  pruefe('Abruf vermerkt', a.kandidaten === 1 && a.tabLauf === 'abgelehnt' && a.metaGrund === 'kein Meta-Token', JSON.stringify(a));
}

gruppe('Verläufe holen: der Export enthält den letzten Abruf, ohne Token');
{
  const { doc, w } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    metaVerlaeufe: { normal: [{ id: 'k_4', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  let datei = null;
  doc.addEventListener('click', (e) => {
    const x = e.target && e.target.closest && e.target.closest('a[download]');
    if (x) { e.preventDefault(); datei = x.getAttribute('href'); }
  }, true);
  await klickKnopf(w, doc, 'Korb exportieren');
  await warte(w, 200);
  let inhalt = null;
  try { inhalt = JSON.parse(decodeURIComponent(datei.replace(/^data:[^,]*,/, ''))); } catch { /* bleibt null */ }
  const a = inhalt && inhalt.letzterAbruf;
  pruefe('letzterAbruf steht drin', a && a.kandidaten === 1 && a.metaGeholt === 1 && a.tabLauf === 'nicht nötig', JSON.stringify(a));
  pruefe('Meta-Status steht drin', inhalt && inhalt.metaTokenHinterlegt === true && inhalt.metaStatus && inhalt.metaStatus.ok === true,
    JSON.stringify(inhalt && inhalt.metaStatus));
  pruefe('Kein Meta-Token in der Datei', datei && !/EAAG_geheim/.test(decodeURIComponent(datei)), '');
}

gruppe('Verläufe holen: über die Meta-API, Partner-Ordner ohne Berechtigung');
{
  const { doc, w, store, aufrufe } = await starte({
    speicher: MIT_META_SEITE,
    ig: [SAMMEL_ZEILE],
    tasks: [sammelTask()],
    metaVerlaeufe: { normal: [{ id: 'k_1', username: 'zzz.sammel', nachrichten: [
      { id: 'a1', zeit: T0, von: 'gegenueber', text: 'Paket kam an' },
      { id: 'a2', zeit: T0 + 100000, von: 'ich', text: 'Schön! Meine Nummer ist 11100011100' },
      { id: 'a3', zeit: T0 + 200000, von: 'gegenueber', bild: true },
    ] }] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  const u = korbVon(store)['api:normal:k_1'];
  pruefe('Der Verlauf liegt im Korb', !!u, JSON.stringify(Object.keys(korbVon(store))));
  const n = (u && u.nachrichten) || {};
  pruefe('Richtung Gegenüber', n.a1 && n.a1.von === 'gegenueber', JSON.stringify(n.a1));
  pruefe('Richtung eigenes Konto', n.a2 && n.a2.von === 'ich', JSON.stringify(n.a2));
  pruefe('Steuer-ID auch hier entfernt', n.a2 && !/11100011100/.test(n.a2.text), n.a2 && n.a2.text);
  pruefe('Bild nur als Art', n.a3 && n.a3.art === 'bild' && !n.a3.text, JSON.stringify(n.a3));
  pruefe('Zuordnung „api" am richtigen Task', u && u.zuordnung === 'api' && u.taskId === 's1', JSON.stringify(u && { z: u.zuordnung, t: u.taskId }));
  pruefe('Nicht als gekürzt markiert', u && u.abgeschnitten === false, JSON.stringify(u && u.abgeschnitten));
  pruefe('Kein Tab-Lauf nötig', !laufVon(store) && !(w.__fragen || []).length, JSON.stringify(laufVon(store)));
  pruefe('Der Partner-Ordner wurde versucht', aufrufe.some((a) => /folder=partnership/.test(a.pfad)), '');
  const status = store.get('meta:status:v1') || {};
  pruefe('Token gilt als funktionierend, Partner als nicht verfügbar',
    status.ok === true && /nicht verfügbar/.test(status.partner), JSON.stringify(status));
  pruefe('Nur lesende Abrufe bei Meta', aufrufe.filter((a) => /^META/.test(a.pfad)).every((a) => a.methode === 'GET'), '');
  pruefe('Kein Token in einer Adresse', !aufrufe.some((a) => /EAAG_geheim/.test(a.pfad)), '');
}

gruppe('Verläufe holen: Meta ist einmal zu langsam — der zweite Versuch klappt');
{
  let zahl = 0;
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    fehler: (m, p) => (p === 'META' && zahl++ === 0 ? 'netz' : null),
    metaVerlaeufe: { normal: [{ id: 'k_5', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 8000);
  pruefe('Verlauf trotzdem über die API', !!korbVon(store)['api:normal:k_5'], JSON.stringify(Object.keys(korbVon(store))));
}

// 10.9: Meta bricht die Liste mit „Timeout" (400) ab — kleinere Seiten.
gruppe('Verläufe holen: „Timeout" von Meta führt zu kleineren Seiten statt zum Abbruch');
{
  const { doc, w, store, aufrufe } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    fehler: (m, p, url) => (p === 'META' && /conversations/.test(url || '') && /limit=(10|25)/.test(url) ? 'zeit400' : null),
    metaVerlaeufe: { normal: [{ id: 'k_10', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 12000);
  pruefe('Verlauf trotzdem über die API', !!korbVon(store)['api:normal:k_10'], JSON.stringify(Object.keys(korbVon(store))));
  pruefe('Mit kleinerer Seite abgefragt', aufrufe.some((a) => /conversations.*limit=5/.test(a.pfad)), '');
  const st = store.get('meta:status:v1') || {};
  pruefe('Token gilt als funktionierend', st.ok === true, JSON.stringify(st));
}

gruppe('Verläufe holen: „Timeout" bei Code 190 bleibt ein Token-Fehler');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    fehler: (m, p) => (p === 'META' ? 'abgelaufen' : null),
    metaVerlaeufe: { normal: [{ id: 'k_11', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  w.__antwort = false;
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 3000);
  const st = store.get('meta:status:v1') || {};
  pruefe('Als ungültig gemeldet', st.ok === false && /ungültig oder abgelaufen/.test(st.grund), JSON.stringify(st));
}

gruppe('Verläufe holen: mehr als 20 Nachrichten werden als gekürzt markiert');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    metaVerlaeufe: { normal: [{ id: 'k_2', username: 'zzz.sammel', nachrichten: apiNachrichten(25) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  const u = korbVon(store)['api:normal:k_2'];
  pruefe('Genau 20 Nachrichten', u && Object.keys(u.nachrichten).length === 20, u && Object.keys(u.nachrichten).length);
  pruefe('Als gekürzt markiert', u && u.abgeschnitten === true, JSON.stringify(u && u.abgeschnitten));
}

gruppe('Verläufe holen: Partner-Unterhaltung über die API, wenn Meta sie herausgibt');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    metaVerlaeufe: { normal: [], partner: [{ id: 'k_3', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  const u = korbVon(store)['api:partner:k_3'];
  pruefe('Partner-Verlauf im Korb', u && u.postfach === 'partner', JSON.stringify(Object.keys(korbVon(store))));
}

// 10.8: Tag „verlauf-holen" holt einen Task unabhängig von der Frist.
gruppe('Verläufe holen: Tag „verlauf-holen" holt auch einen Task mit späterer Frist');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE],
    tasks: [sammelTask({ due: Date.now() + 14 * TAG_MS, tags: ['verlauf-holen'] })],
    metaVerlaeufe: { normal: [{ id: 'k_7', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  pruefe('Verlauf im Korb', !!korbVon(store)['api:normal:k_7'], JSON.stringify(Object.keys(korbVon(store))));
}

gruppe('Verläufe holen: spätere Frist ohne Tag bleibt draußen');
{
  // Ohne Listenzeile: aus ihr leitet die Automatik sonst eine frühere Frist ab.
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [],
    tasks: [sammelTask({ due: Date.now() + 14 * TAG_MS })],
    metaVerlaeufe: { normal: [{ id: 'k_8', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  pruefe('Nichts im Korb', !korbVon(store)['api:normal:k_8'], JSON.stringify(Object.keys(korbVon(store))));
}

gruppe('Verläufe holen: Tag „verlauf-holen" übergeht keinen Endstatus');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE],
    tasks: [sammelTask({ status: 'abgesagt', tags: ['verlauf-holen'] })],
    metaVerlaeufe: { normal: [{ id: 'k_6', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  pruefe('Nichts im Korb', !korbVon(store)['api:normal:k_6'], JSON.stringify(Object.keys(korbVon(store))));
}

gruppe('Verläufe holen: abgelaufener Token fällt auf den Tab-Lauf zurück und steht in der Standzeile');
{
  const { doc, w, store } = await starte({
    speicher: MIT_META_SEITE, ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    fehler: (m, p) => (p === 'META' ? 'abgelaufen' : null),
    metaVerlaeufe: { normal: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 1500);
  const frage = (w.__fragen || [])[0] || '';
  pruefe('Die Frage nennt den Token-Fehler', /ungültig oder abgelaufen/.test(frage), frage);
  pruefe('Der Lauf ist angelegt', laufVon(store) && laufVon(store).aktiv, JSON.stringify(laufVon(store)));
  const status = store.get('meta:status:v1') || {};
  pruefe('Status: Token funktioniert nicht', status.ok === false && /abgelaufen/.test(status.grund), JSON.stringify(status));
  const zeile = standzeile(doc);
  pruefe('Standzeile sagt es verständlich', /Meta-Token funktioniert nicht/.test(zeile), zeile.slice(0, 300));
  pruefe('Mit Metas eigenem Fehlertext', /Session has expired/.test(zeile) && /Session has expired/.test(frage), zeile.slice(0, 300));
  pruefe('Kein Token im Text', !/EAAG_geheim/.test(zeile + frage), '');
}

// 10.4: Auf instagram.com gibt es keine asset_id in der Adresse. Bis 10.3
// fehlte die Seiten-ID dann, und der API-Weg brach ab.
gruppe('Verläufe holen: ohne gespeicherte Seiten-ID holt das Skript sie über /me');
{
  const { doc, w, store, aufrufe } = await starte({
    speicher: { ...MIT_CLICKUP, 'meta:token:v1': 'EAAG_geheim_meta' },
    ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
    metaVerlaeufe: { normal: [{ id: 'k_4', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  pruefe('/me wurde gefragt', aufrufe.some((a) => /^META\/me\?/.test(a.pfad)), JSON.stringify(aufrufe.filter((a) => /^META/.test(a.pfad)).map((a) => a.pfad)));
  pruefe('Seiten-ID gespeichert', store.get('meta:page:v1') === PAGE, JSON.stringify(store.get('meta:page:v1')));
  pruefe('Und der Verlauf kam über die API', !!korbVon(store)['api:normal:k_4'], JSON.stringify(Object.keys(korbVon(store))));
}

gruppe('Verläufe holen: die Frage vor dem Start nennt Auswahl und Anzahl');
{
  const { doc, w } = await starte({
    speicher: MIT_CLICKUP,
    ig: [SAMMEL_ZEILE],
    tasks: [
      sammelTask(),
      sammelTask({ id: 's2', name: 'zzz.zwei — Zwei', beschreibung: 'x\nigfu-handle: zzz.zwei' }),
    ],
  });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 600);
  const frage = (w.__fragen || [])[0] || '';
  pruefe('Nennt die Auswahl', /Frist heute oder früher oder Tag „verlauf-holen", kein Endstatus, keine Karteileiche/.test(frage), frage);
  pruefe('Nennt die Zahl der fälligen Tasks', /Fällig sind 2 Task/.test(frage), frage);
  pruefe('Nennt die Zahl der Unterhaltungen', /Es werden 1 Unterhaltung\(en\) von 2 Task/.test(frage), frage);
  pruefe('Nennt die übersprungenen', /1 Task\(s\) ohne Instagram-Kennung/.test(frage), frage);
  pruefe('Nennt die Dauer', /etwa \d+ Minuten/.test(frage), frage);
}

gruppe('Tab-Lauf: liest mit und geht zur nächsten Unterhaltung');
{
  const zweite = '900000000003344';
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0,
      ziele: [{ tid: SAMMEL_TID, taskId: 's1' }, { tid: zweite, taskId: 's1' }] } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
  });
  await warte(w, 5600);
  const l = laufVon(store);
  pruefe('Verlauf mitgelesen', !!korbVon(store)[SAMMEL_TID], '');
  pruefe('Der Lauf steht auf der zweiten Unterhaltung', l && l.aktiv && l.i === 1 && l.gesammelt === 1, JSON.stringify(l));
}

// 11.5: Nur der startende Tab arbeitet den Lauf ab.
gruppe('Tab-Lauf: ein anderer Tab mit anderer Unterhaltung bricht den Lauf nicht ab (11.5)');
{
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, auto: true, tab: 'tab-anderer', i: 3, start: Date.now(), ohne: 0,
      gesammelt: 3, leer: 0, ziele: [1, 2, 3, 4].map((n) => ({ tid: '90000000000330' + n, taskId: 's1' })) },
      // Der andere Tab lebt noch (11.9).
      'nachfass:lauf:puls:v1': { tab: 'tab-anderer', wann: Date.now() } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
    tabKennung: 'tab-dieser',
    download: 'ok',
  });
  await warte(w, 6000);
  const l = laufVon(store);
  pruefe('Lauf läuft weiter, unverändert', l && l.aktiv === true && l.i === 3, JSON.stringify(l));
  pruefe('Keine Ablage aus diesem Tab', !(w.__downloads || []).length, '');
  pruefe('Die Stopp-Anzeige steht trotzdem da', !!w.document.querySelector('.igfu-lauf:not([hidden])'), '');
}

// 11.9: Ist der arbeitende Tab weg, übernimmt ein anderer.
gruppe('Tab-Lauf: verwaister Lauf von heute wird übernommen (11.9)');
{
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, auto: true, tab: 'tab-weg', i: 1, start: Date.now(), ohne: 0,
      gesammelt: 1, leer: 0, ziele: [1, 2, 3].map((n) => ({ tid: '90000000000330' + n, taskId: 's1' })) },
      'nachfass:lauf:puls:v1': { tab: 'tab-weg', wann: Date.now() - 120000 } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
    tabKennung: 'tab-dieser',
    download: 'ok',
  });
  await warte(w, 4000);
  const l = laufVon(store);
  pruefe('Dieser Tab hat übernommen', l && l.tab === 'tab-dieser', JSON.stringify(l && l.tab));
  pruefe('Lauf läuft weiter, nicht abgebrochen', l && l.aktiv === true && l.i === 1, JSON.stringify(l && { aktiv: l.aktiv, i: l.i }));
  const p = store.get('nachfass:lauf:puls:v1');
  pruefe('Lebenszeichen kommt jetzt von hier', p && p.tab === 'tab-dieser' && Date.now() - p.wann < 10000, JSON.stringify(p));
  pruefe('Keine Ablage', !(w.__downloads || []).length, '');
}

gruppe('Tab-Lauf: verwaister Tageslauf von gestern wird beendet und abgelegt (11.9)');
{
  const gestern = Date.now() - 26 * 3600 * 1000;
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, auto: true, tab: 'tab-weg', i: 2, start: gestern, ohne: 0,
      gesammelt: 2, leer: 0, ziele: [1, 2, 3, 4, 5].map((n) => ({ tid: '90000000000330' + n, taskId: 's1' })) },
      'nachfass:korb:v1': { unterhaltungen: { [SAMMEL_TID]: { tid: SAMMEL_TID, erfasst: gestern, nachrichten: { a: { zeit: 1, von: 'ich', art: 'text', text: 'x' } } } } } },
    ig: [SAMMEL_ZEILE],
    tasks: [sammelTask()],
    tabKennung: 'tab-dieser',
    download: 'ok',
  });
  await warte(w, 6000);
  const l = laufVon(store);
  pruefe('Lauf beendet', l && l.aktiv === false, JSON.stringify(l && { aktiv: l.aktiv, tab: l.tab }));
  pruefe('Genau eine Datei abgelegt', (w.__downloads || []).length === 1, JSON.stringify((w.__downloads || []).map((d) => d.name)));
}

gruppe('Tab-Lauf: der startende Tab arbeitet weiter (11.5)');
{
  const zweite = '900000000003344';
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, tab: 'tab-dieser', i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0,
      ziele: [{ tid: SAMMEL_TID, taskId: 's1' }, { tid: zweite, taskId: 's1' }] } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    tasks: [sammelTask()],
    tabKennung: 'tab-dieser',
  });
  await warte(w, 5600);
  const l = laufVon(store);
  pruefe('Weiter zur zweiten Unterhaltung', l && l.aktiv && l.i === 1, JSON.stringify(l));
}

gruppe('Ablage: liegt die Sperre bei einem anderen Tab, legt dieser Tab nicht ab (11.5)');
{
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:ablage:sperre:v1': { tab: 'tab-anderer', wann: Date.now() },
      'nachfass:korb:v1': { unterhaltungen: { [SAMMEL_TID]: { tid: SAMMEL_TID, erfasst: Date.now(), nachrichten: { a: { zeit: 1, von: 'ich', art: 'text', text: 'x' } } } } } },
    ig: [SAMMEL_ZEILE], tasks: [sammelTask()], download: 'ok', tabKennung: 'tab-dieser',
  });
  await warte(w, 300);
  let anker = false;
  doc.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('a[download]')) { e.preventDefault(); anker = true; } }, true);
  await klickKnopf(w, doc, 'Korb exportieren');
  await warte(w, 1500);
  pruefe('Kein Download', !(w.__downloads || []).length && !anker, '');
  pruefe('Korb erhalten', !!korbVon(store)[SAMMEL_TID], '');
}

gruppe('Ablage: zweimal kurz nacheinander ergibt genau eine Datei (11.5)');
{
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP,
      'nachfass:korb:v1': { unterhaltungen: { [SAMMEL_TID]: { tid: SAMMEL_TID, erfasst: Date.now(), nachrichten: { a: { zeit: 1, von: 'ich', art: 'text', text: 'x' } } } } } },
    ig: [SAMMEL_ZEILE], tasks: [sammelTask()], download: 'ok',
  });
  await warte(w, 300);
  await klickKnopf(w, doc, 'Korb exportieren');
  await klickKnopf(w, doc, 'Korb exportieren');
  await warte(w, 2000);
  pruefe('Genau ein Download', (w.__downloads || []).length === 1, JSON.stringify((w.__downloads || []).map((d) => d.name)));
  pruefe('Sperre wieder frei', !store.get('nachfass:ablage:sperre:v1'), JSON.stringify(store.get('nachfass:ablage:sperre:v1')));
}

gruppe('Tab-Lauf: am Ende eine Zusammenfassung mit Gründen');
{
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, i: 0, start: Date.now(), ohne: 2, gesammelt: 0, leer: 0,
      ziele: [{ tid: SAMMEL_TID, taskId: 's1' }] } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    igVerlauf: sammelVerlauf,
    // Endstatus: der Sammler liest nicht, der Lauf geht ohne Wartezeit weiter.
    tasks: [sammelTask({ status: 'abgesagt', farbe: '#e5484d' })],
  });
  await warte(w, 4000);
  const l = laufVon(store);
  pruefe('Lauf beendet', l && l.aktiv === false && l.i === 1, JSON.stringify(l));
  pruefe('Grund steht im Lauf', l && l.gruende && l.gruende.Endstatus === 1, JSON.stringify(l && l.gruende));
  const meldung = (doc.querySelector('#igfu-toast') || {}).textContent || '';
  pruefe('Die Meldung nennt Grund und Übersprungene', /1 Endstatus/.test(meldung) && /2 Task\(s\) ohne Instagram-Kennung/.test(meldung), meldung);
  pruefe('Die Standzeile auch', /Letzter Tab-Lauf/.test(standzeile(doc)) && /1 Endstatus/.test(standzeile(doc)), standzeile(doc).slice(0, 400));
}

gruppe('Tab-Lauf: Stopp hält ihn an');
{
  const { doc, w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0,
      ziele: [{ tid: SAMMEL_TID, taskId: 's1' }] } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
    tasks: [sammelTask()],
  });
  await warte(w, 1300);
  const anzeige = doc.querySelector('.igfu-lauf');
  pruefe('Die Laufanzeige ist sichtbar', anzeige && !anzeige.hidden && /1 von 1/.test(anzeige.textContent), anzeige && anzeige.outerHTML.slice(0, 200));
  const stopp = anzeige && [...anzeige.querySelectorAll('button')].find((b) => b.textContent === 'Stopp');
  if (stopp) klick(w, stopp);
  await warte(w, 300);
  pruefe('Der Lauf ist aus', laufVon(store) && laufVon(store).aktiv === false, JSON.stringify(laufVon(store)));
}

gruppe('Tab-Lauf: steht die Seite woanders, hält er an statt zurückzuspringen');
{
  const { w, store } = await starte({
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0,
      ziele: [{ tid: SAMMEL_TID, taskId: 's1' }] } },
    ig: [SAMMEL_ZEILE],
    igOffen: { tid: '900000000003355', handle: 'zzz.wer.anders', titel: 'Anders' },
    tasks: [sammelTask()],
  });
  await warte(w, 1500);
  pruefe('Lauf angehalten', laufVon(store) && laufVon(store).aktiv === false, JSON.stringify(laufVon(store)));
}

// ======================= KI-Antwort unter Vorlagen (10.4) ==============
const KI_ZEIT = T0;   // Zeitpunkt des Entwurfs-Kommentars
const KI_TEXT = 'Hey, wie gefällt dir das Paket? Magst du mir kurz sagen, wann der Content kommt?';
const kiKommentar = 'KI-Antwort · Stand 30.11.2026 · Postfach partner\n'
  + 'Angenommen: Ware ist da, Content offen.\nTon: kurz, du.\n⚠ Unsicher: nichts\n---\n' + KI_TEXT;
const kiStart = (extra = {}) => starte({
  speicher: MIT_CLICKUP,
  ig: [SAMMEL_ZEILE],
  igOffen: { tid: SAMMEL_TID, handle: 'zzz.sammel', titel: 'Sammel' },
  tasks: [sammelTask()],
  vorlagen: [{ id: 'v1', titel: 'Ad-Codes', text: 'So geht das.' }],
  kommentare: { s1: [
    { text: kiKommentar, wer: 'Josias Claude', wann: KI_ZEIT },
    { text: 'Normale Notiz.', wer: 'Josia', wann: KI_ZEIT - 1000 },
  ] },
  ...extra,
});
const vlAuf = async (w, doc) => {
  if (doc.querySelector('.igfu-vl-panel')) klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 100);
  klick(w, doc.querySelector('.igfu-vl-knopf'));
  await warte(w, 1200);
  return doc.querySelector('.igfu-vl-panel');
};
const erledigt = (store) => store.get('ki:erledigt:v1') || {};

gruppe('KI-Antwort: steht ganz oben unter Vorlagen, grün und mit Badge');
{
  const { doc, w } = await kiStart();
  await warte(w, 3500);
  klick(w, doc.querySelector('.igfu-ko-griff')); // Notizen starten zu, seit 11.1
  await warte(w, 300);
  const panel = await vlAuf(w, doc);
  const eintraege = panel ? [...panel.querySelectorAll('.igfu-vl-eintrag')] : [];
  pruefe('Erster Eintrag ist die KI-Antwort', eintraege[0] && eintraege[0].classList.contains('igfu-ki'),
    panel && panel.textContent.slice(0, 200));
  pruefe('Mit Badge „KI-Antwort"', eintraege[0] && (eintraege[0].querySelector('.igfu-ki-badge') || {}).textContent === 'KI-Antwort', '');
  pruefe('Danach die normale Vorlage', eintraege[1] && /Ad-Codes/.test(eintraege[1].textContent), '');
  pruefe('Begründung sichtbar', eintraege[0] && /Unsicher/.test(eintraege[0].textContent), '');
  pruefe('Nicht in der Notiz-Leiste',
    ![...doc.querySelectorAll('.igfu-ko-text')].some((e) => /KI-Antwort|Paket/.test(e.textContent))
    && [...doc.querySelectorAll('.igfu-ko-text')].some((e) => /Normale Notiz/.test(e.textContent)),
    JSON.stringify([...doc.querySelectorAll('.igfu-ko-text')].map((e) => e.textContent)));
  // Einfügen: nur der Text unter „---", nichts gesendet, Entwurf bleibt.
  const mitte = eintraege[0] && eintraege[0].querySelector('.igfu-vl-text');
  if (mitte) { klick(w, mitte); await warte(w, 300); }
  const drin = doc.querySelector('div[role="textbox"]').textContent;
  pruefe('Genau der Entwurfstext steht im Feld', drin === KI_TEXT, JSON.stringify(drin));
  const panel2 = await vlAuf(w, doc);
  const ki2 = panel2 && panel2.querySelector('.igfu-ki');
  pruefe('Nach dem Einfügen steht er weiter da', !!ki2, panel2 && panel2.textContent.slice(0, 120));
  pruefe('Mit Vermerk „eingefügt"', ki2 && /eingefügt/.test(ki2.textContent), ki2 && ki2.textContent);
}

gruppe('KI-Antwort: verschwindet, wenn eine eigene, ähnliche Nachricht danach im Verlauf steht');
{
  const { doc, w, store } = await kiStart({
    igVerlauf: [
      { id: 'g1', zeit: KI_ZEIT - 500000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Paket ist da!' },
      // Leicht angepasst gesendet:
      { id: 'g2', zeit: KI_ZEIT + 600000, fbid: '900000000000222', von: 'tzampasfood',
        text: 'Hey, wie gefällt dir das Paket? Sag mir kurz, wann der Content kommt 🙂' },
    ],
  });
  await warte(w, 5000);
  const e = Object.values(erledigt(store));
  pruefe('Als gesendet vermerkt', e.length === 1 && e[0].art === 'gesendet', JSON.stringify(erledigt(store)));
  const panel = await vlAuf(w, doc);
  pruefe('Nicht mehr unter Vorlagen', panel && !panel.querySelector('.igfu-ki'), panel && panel.textContent.slice(0, 120));
}

gruppe('KI-Antwort: bleibt bei fremdem oder älterem Text stehen');
{
  const { w, store } = await kiStart({
    igVerlauf: [
      // gleicher Text, aber VOR dem Entwurf geschrieben
      { id: 'h1', zeit: KI_ZEIT - 600000, fbid: '900000000000222', von: 'tzampasfood', text: KI_TEXT },
      // das Gegenüber zitiert den Text
      { id: 'h3', zeit: KI_ZEIT + 700000, fbid: '900000000000111', von: 'zzz.sammel', text: KI_TEXT },
    ],
  });
  await warte(w, 5000);
  pruefe('Nicht als gesendet vermerkt', Object.keys(erledigt(store)).length === 0, JSON.stringify(erledigt(store)));
}

gruppe('KI-Antwort: „Verwerfen" blendet sie aus');
{
  const { doc, w, store } = await kiStart();
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  const weg = panel && [...panel.querySelectorAll('.igfu-ki button')].find((b) => b.textContent === 'Verwerfen');
  if (weg) { klick(w, weg); await warte(w, 200); }
  const e = Object.values(erledigt(store));
  pruefe('Als verworfen vermerkt', e.length === 1 && e[0].art === 'verworfen', JSON.stringify(erledigt(store)));
  pruefe('Nicht mehr im Menü', panel && !panel.querySelector('.igfu-ki'), panel && panel.textContent.slice(0, 120));
  pruefe('Die Vorlage steht noch da', panel && /Ad-Codes/.test(panel.textContent), '');
}

// 10.6: der Tag „ki-entwurf" geht beim Senden eines eingefügten Entwurfs ab.
const kiMitTag = () => kiStart({ tasks: [sammelTask({ tags: ['ki-entwurf'] })] });
const kiEinfuegen = async (w, doc) => {
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  const mitte = panel && panel.querySelector('.igfu-ki .igfu-vl-text');
  if (mitte) { klick(w, mitte); await warte(w, 300); }
  return !!mitte;
};
const enter = (w, doc) => doc.querySelector('div[role="textbox"]')
  .dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
const tagWeg = (aufrufe) => aufrufe.some((a) => a.methode === 'DELETE' && a.pfad === '/task/s1/tag/ki-entwurf');

// 11.3: der offene Entwurf steht beim Oeffnen schon im Feld — nur ins leere
// Feld, je Unterhaltung und Fassung einmal, nie waehrend eines Laufs.
const KI_VERLAUF_ALT = [
  { id: 'a1', zeit: KI_ZEIT - 500000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Paket ist da!' },
];
const kiFeld = (doc) => doc.querySelector('div[role="textbox"]').textContent;
const kiAuto = (store) => store.get('ki:auto:v1') || {};

gruppe('KI-Antwort: steht beim Öffnen schon im leeren Feld (11.3)');
{
  const { doc, w, store, aufrufe } = await kiStart({ tasks: [sammelTask({ tags: ['ki-entwurf'] })], igVerlauf: KI_VERLAUF_ALT });
  await warte(w, 6000);
  pruefe('Genau der Entwurfstext steht im Feld', kiFeld(doc) === KI_TEXT, JSON.stringify(kiFeld(doc)));
  pruefe('Hinweis „prüfen und senden"', /KI-Entwurf eingefügt – prüfen und senden/.test(doc.getElementById('igfu-toast')?.textContent || ''),
    doc.getElementById('igfu-toast')?.textContent);
  pruefe('Je Unterhaltung und Fassung vermerkt', Object.keys(kiAuto(store)).length === 1, JSON.stringify(kiAuto(store)));
  pruefe('Tag bleibt beim Einfügen', !tagWeg(aufrufe), '');
  pruefe('Entwurf nicht erledigt', Object.keys(erledigt(store)).length === 0, JSON.stringify(erledigt(store)));
  pruefe('Kein Kommentar und keine Tag-Änderung am Task',
    !aufrufe.some((a) => a.methode !== 'GET' && /comment|^\/task\/s1\/tag\//.test(a.pfad)),
    JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  // Gelöscht bleibt gelöscht.
  doc.querySelector('div[role="textbox"]').textContent = '';
  await warte(w, 4000);
  pruefe('Nach dem Löschen nicht wieder eingefügt', kiFeld(doc) === '', JSON.stringify(kiFeld(doc)));
  // Senden vergleicht weiter mit dem Entwurf (Lern-Erfassung).
  doc.querySelector('div[role="textbox"]').textContent = KI_TEXT;
  enter(w, doc);
  await warte(w, 800);
  const antwort = aufrufe.find((a) => a.methode === 'POST' && /\/reply$/.test(a.pfad));
  const fassung = (antwort && antwort.data && antwort.data.comment_text) || '';
  pruefe('Gesendete Fassung „unverändert" abgelegt', /^Gesendete Fassung · \S+ · unverändert\n---\n/.test(fassung), JSON.stringify(fassung));
  pruefe('Tag nach dem Senden weg', tagWeg(aufrufe), '');
}

gruppe('KI-Antwort: angefangener Text im Feld bleibt unangetastet (11.3)');
{
  const { doc, w, store } = await kiStart({ igVerlauf: KI_VERLAUF_ALT });
  doc.querySelector('div[role="textbox"]').textContent = 'Mein eigener Anfang';
  await warte(w, 6000);
  pruefe('Feld unverändert', kiFeld(doc) === 'Mein eigener Anfang', JSON.stringify(kiFeld(doc)));
  pruefe('Nichts vermerkt', Object.keys(kiAuto(store)).length === 0, JSON.stringify(kiAuto(store)));
}

gruppe('KI-Antwort: schon beantwortet — nichts eingefügt (11.3)');
{
  const { doc, w } = await kiStart({ igVerlauf: [...KI_VERLAUF_ALT,
    { id: 'a2', zeit: KI_ZEIT + 600000, fbid: '900000000000222', von: 'tzampasfood', text: 'Schon erledigt.' }] });
  await warte(w, 6000);
  pruefe('Feld leer', kiFeld(doc) === '', JSON.stringify(kiFeld(doc)));
}

gruppe('KI-Antwort: vom Nachfass-Lauf geöffnet — nichts eingefügt (11.3)');
{
  const { doc, w, store } = await kiStart({
    igVerlauf: KI_VERLAUF_ALT,
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, auto: true, ziele: [{ tid: SAMMEL_TID, taskId: 's1' }], i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0 } },
  });
  await warte(w, 8000);
  pruefe('Feld leer', kiFeld(doc) === '', JSON.stringify(kiFeld(doc)));
  pruefe('Nichts vermerkt', Object.keys(kiAuto(store)).length === 0, JSON.stringify(kiAuto(store)));
}

gruppe('KI-Antwort: ein Lauf in einem anderen Tab sperrt das Einfügen hier nicht (11.8)');
{
  const { doc, w, store } = await kiStart({
    igVerlauf: KI_VERLAUF_ALT,
    speicher: { ...MIT_CLICKUP, 'nachfass:lauf:v1': { aktiv: true, auto: true, tab: 'tab-anderer', ziele: [{ tid: '900000000009999', taskId: 'x9' }], i: 0, start: Date.now(), ohne: 0, gesammelt: 0, leer: 0 },
      // Der andere Tab lebt (seit 11.9 noetig, sonst uebernimmt dieser Tab den Lauf).
      'nachfass:lauf:puls:v1': { tab: 'tab-anderer', wann: Date.now() } },
  });
  await warte(w, 6000);
  pruefe('Genau der Entwurfstext steht im Feld', kiFeld(doc) === KI_TEXT, JSON.stringify(kiFeld(doc)));
  pruefe('Je Unterhaltung und Fassung vermerkt', Object.keys(kiAuto(store)).length === 1, JSON.stringify(kiAuto(store)));
}

gruppe('Vorlagen: der Knopf des alten Einzelskripts wird ausgeblendet und gemeldet (11.8)');
{
  const { doc, w } = await kiStart();
  const alt = doc.createElement('button');
  alt.className = 'igsn-knopf';
  alt.textContent = '⚡︎ Vorlagen';
  doc.getElementById('vzeile').appendChild(alt);
  await warte(w, 2500);
  pruefe('Alter Knopf ausgeblendet', alt.style.display === 'none', alt.getAttribute('style'));
  pruefe('Eigener Knopf steht da', !!doc.querySelector('.igfu-vl-knopf'), '');
  pruefe('Hinweis auf das alte Skript', /Standardnachrichten für Instagram/.test(doc.getElementById('igfu-toast')?.textContent || ''),
    doc.getElementById('igfu-toast')?.textContent);
}

gruppe('KI-Antwort: per Menü schon eingefügt — kein zweites Mal (11.3)');
{
  const { doc, w, store } = await kiStart({ igVerlauf: KI_VERLAUF_ALT });
  await warte(w, 6000);
  const eingefuegt = store.get('ki:eingefuegt:v1') || {};
  pruefe('Als eingefügt vermerkt (Menü zeigt „eingefügt")', Object.keys(eingefuegt).length === 1, JSON.stringify(eingefuegt));
  const panel = await vlAuf(w, doc);
  const ki = panel && panel.querySelector('.igfu-ki');
  pruefe('Menü-Eintrag sagt „eingefügt"', ki && /eingefügt/.test(ki.textContent), ki && ki.textContent);
}


gruppe('KI-Antwort: Senden mit Enter nimmt den Tag „ki-entwurf" ab');
{
  const { doc, w, aufrufe, serverTasks } = await kiMitTag();
  pruefe('Entwurf eingefügt', await kiEinfuegen(w, doc), '');
  pruefe('Nach dem Einfügen allein bleibt der Tag', !tagWeg(aufrufe), '');
  // Josia passt den Text etwas an und sendet.
  const feld = doc.querySelector('div[role="textbox"]');
  feld.textContent = feld.textContent.replace('Magst du mir kurz sagen', 'Sag mir gern') + ' Danke!';
  enter(w, doc);
  await warte(w, 600);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), JSON.stringify(aufrufe.filter((a) => a.methode === 'DELETE')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
}

gruppe('KI-Antwort: Klick auf „Senden" nimmt den Tag ebenfalls ab');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await kiEinfuegen(w, doc);
  const knopf = doc.createElement('div');
  knopf.setAttribute('role', 'button');
  knopf.textContent = 'Send';
  doc.getElementById('vzeile').appendChild(knopf);
  klick(w, knopf);
  await warte(w, 600);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), '');
}

// 10.7: jede gesendete Nachricht zählt, nicht nur der Entwurf.
gruppe('KI-Antwort: wer etwas ganz anderes sendet, verliert den Tag auch (10.7)');
{
  const { doc, w, aufrufe, store } = await kiMitTag();
  await kiEinfuegen(w, doc);
  doc.querySelector('div[role="textbox"]').textContent = 'Schönes Wochenende!';
  enter(w, doc);
  await warte(w, 600);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), '');
  const e = Object.values(erledigt(store));
  pruefe('Entwurf als gesendet vermerkt', e.length === 1 && e[0].art === 'gesendet', JSON.stringify(erledigt(store)));
}

gruppe('KI-Antwort: eigener Text ohne Einfügen nimmt den Tag ab (10.7)');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await warte(w, 3500);
  doc.querySelector('div[role="textbox"]').textContent = 'Hi, kurze Frage zum Paket.';
  enter(w, doc);
  await warte(w, 600);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), '');
  const n = aufrufe.filter((a) => a.methode === 'DELETE').length;
  enter(w, doc);
  await warte(w, 600);
  pruefe('Kein zweites DELETE, wenn der Tag schon weg ist',
    aufrufe.filter((a) => a.methode === 'DELETE').length === n, '');
}

gruppe('KI-Antwort: Enter mit leerem Feld lässt den Tag stehen');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await warte(w, 3500);
  doc.querySelector('div[role="textbox"]').textContent = '   ';
  enter(w, doc);
  await warte(w, 600);
  pruefe('Kein DELETE', !tagWeg(aufrufe), '');
}

gruppe('KI-Antwort: ohne Tag am Task wird beim Senden nichts entfernt');
{
  const { doc, w, aufrufe } = await kiStart();
  await warte(w, 3500);
  doc.querySelector('div[role="textbox"]').textContent = 'Hallo!';
  enter(w, doc);
  await warte(w, 600);
  pruefe('Kein DELETE', !aufrufe.some((a) => a.methode === 'DELETE'), '');
}

// 11.4: Senden in der Business Suite nimmt den Tag ab; Fehler werden gemeldet;
// ein lokal veralteter Stand ohne Tag verhindert das Abnehmen nicht mehr.
const bsKiTask = (extra = {}) => ({ id: 'b1', name: 'zzz.bs — BS', status: 'erste ware versendet', farbe: '#b660e0',
  beschreibung: beschreibungMit('T1'), tags: ['ki-entwurf'], ...extra });
const bsSenden = async (w, doc, wie) => {
  doc.querySelector('div[role="textbox"]').textContent = 'Hallo aus der Business Suite';
  if (wie === 'knopf') klick(w, doc.querySelector('#bsfeld [aria-label="Senden"]'));
  else enter(w, doc);
  await warte(w, 800);
};
const tagWegBei = (aufrufe, id) => aufrufe.some((a) => a.methode === 'DELETE' && a.pfad === '/task/' + id + '/tag/ki-entwurf');

gruppe('KI-Tag: Senden in der Business Suite per Enter nimmt ihn ab (11.4)');
{
  const { doc, w, aufrufe, serverTasks } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T1', speicher: MIT_CLICKUP, bsFeld: true, tasks: [bsKiTask()],
  });
  await warte(w, 3000);
  await bsSenden(w, doc, 'enter');
  pruefe('DELETE auf den Tag', tagWegBei(aufrufe, 'b1'), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
  pruefe('Danach nachgelesen', aufrufe.some((a) => a.methode === 'GET' && a.pfad === '/task/b1'), '');
  pruefe('Meldung „entfernt"', /entfernt/.test(doc.getElementById('igfu-toast')?.textContent || ''), doc.getElementById('igfu-toast')?.textContent);
}

gruppe('KI-Tag: Senden in der Business Suite per Knopf, Task über die Kontaktkarte (11.4)');
{
  const { doc, w, aufrufe, serverTasks } = await starte({
    pfad: '/latest/inbox/all/', speicher: MIT_CLICKUP, bsFeld: true, karte: { handle: 'zzz.bs' },
    tasks: [bsKiTask({ beschreibung: beschreibungMit('T9') + '\nigfu-handle: zzz.bs' })],
  });
  await warte(w, 3000);
  await bsSenden(w, doc, 'knopf');
  pruefe('DELETE auf den Tag', tagWegBei(aufrufe, 'b1'), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
}

gruppe('KI-Tag: Business Suite ohne Tag am Task — nichts gelöscht (11.4)');
{
  const { doc, w, aufrufe } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T1', speicher: MIT_CLICKUP, bsFeld: true, tasks: [bsKiTask({ tags: [] })],
  });
  await warte(w, 3000);
  await bsSenden(w, doc, 'enter');
  pruefe('Kein DELETE', !aufrufe.some((a) => a.methode === 'DELETE'), '');
}

gruppe('KI-Tag: ein Fehler beim Entfernen erscheint als Meldung (11.4)');
{
  const { doc, w, serverTasks } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T1', speicher: MIT_CLICKUP, bsFeld: true, tasks: [bsKiTask()], tagFehler: 400,
  });
  await warte(w, 3000);
  await bsSenden(w, doc, 'enter');
  const t = doc.getElementById('igfu-toast')?.textContent || '';
  pruefe('Meldung „konnte nicht entfernt werden" mit Grund', /konnte nicht entfernt werden.*400.*Testfehler/.test(t), t);
  pruefe('Tag noch dran', serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
}

gruppe('KI-Tag: lokaler Stand ohne Tag, in ClickUp aber dran — wird trotzdem abgenommen (11.4)');
{
  const { doc, w, aufrufe, serverTasks } = await kiStart();
  await warte(w, 3500);
  // Die Nachfass-Sitzung setzt den Tag erst nach dem Laden der Seite.
  serverTasks[0].tags.push('ki-entwurf');
  doc.querySelector('div[role="textbox"]').textContent = 'Hallo!';
  enter(w, doc);
  await warte(w, 800);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
}

// 11.7: „manuell-entscheiden" geht ab, sobald Josia geantwortet hat.
const MAN = 'manuell-entscheiden';
const manWeg = (aufrufe, id) => aufrufe.some((a) => a.methode === 'DELETE' && a.pfad === '/task/' + id + '/tag/' + MAN);
const manLog = { s1: [{ text: 'Log 01.12.2026 · gelesen: Verlauf. Honorarfrage, Josia entscheidet.', wer: 'Josias Claude', wann: KI_ZEIT }] };

gruppe('manuell-entscheiden: Senden auf instagram.com nimmt ihn ab (11.7)');
{
  const { doc, w, aufrufe, serverTasks } = await kiStart({ tasks: [sammelTask({ tags: [MAN] })], kommentare: manLog });
  await warte(w, 3500);
  doc.querySelector('div[role="textbox"]').textContent = 'Ich melde mich dazu morgen.';
  enter(w, doc);
  await warte(w, 800);
  pruefe('DELETE auf den Tag', manWeg(aufrufe, 's1'), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes(MAN), JSON.stringify(serverTasks[0].tags));
  pruefe('Meldung nennt den Tag', /manuell-entscheiden" entfernt/.test(doc.getElementById('igfu-toast')?.textContent || ''),
    doc.getElementById('igfu-toast')?.textContent);
}

gruppe('manuell-entscheiden: Senden in der Business Suite nimmt ihn ab (11.7)');
{
  const { doc, w, aufrufe, serverTasks } = await starte({
    pfad: '/latest/inbox/all/?selected_item_id=T1', speicher: MIT_CLICKUP, bsFeld: true,
    tasks: [bsKiTask({ tags: [MAN] })],
  });
  await warte(w, 3000);
  await bsSenden(w, doc, 'knopf');
  pruefe('DELETE auf den Tag', manWeg(aufrufe, 'b1'), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes(MAN), JSON.stringify(serverTasks[0].tags));
}

gruppe('manuell-entscheiden: Rückfall — eigene Nachricht nach dem Log-Eintrag im Verlauf (11.7)');
{
  const { w, aufrufe, serverTasks } = await kiStart({
    tasks: [sammelTask({ tags: [MAN] })], kommentare: manLog,
    igVerlauf: [
      { id: 'm1', zeit: KI_ZEIT - 500000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Was zahlt ihr?' },
      { id: 'm2', zeit: KI_ZEIT + 600000, fbid: '900000000000222', von: 'tzampasfood', text: 'Melde mich morgen.' },
    ],
  });
  await warte(w, 6000);
  pruefe('DELETE auf den Tag', manWeg(aufrufe, 's1'), JSON.stringify(aufrufe.filter((a) => a.methode !== 'GET')));
  pruefe('Tag am Task weg', !serverTasks[0].tags.includes(MAN), JSON.stringify(serverTasks[0].tags));
}

gruppe('manuell-entscheiden: bleibt, wenn die eigene Nachricht älter ist als der Log-Eintrag (11.7)');
{
  const { w, aufrufe, serverTasks } = await kiStart({
    tasks: [sammelTask({ tags: [MAN] })], kommentare: manLog,
    igVerlauf: [
      { id: 'm2', zeit: KI_ZEIT - 600000, fbid: '900000000000222', von: 'tzampasfood', text: 'Alte Nachricht.' },
      { id: 'm1', zeit: KI_ZEIT - 500000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Was zahlt ihr?' },
    ],
  });
  await warte(w, 6000);
  pruefe('Kein DELETE', !manWeg(aufrufe, 's1'), '');
  pruefe('Tag noch dran', serverTasks[0].tags.includes(MAN), JSON.stringify(serverTasks[0].tags));
}

gruppe('manuell-entscheiden: „Verwerfen" eines Entwurfs lässt ihn stehen (11.7)');
{
  const { doc, w, aufrufe, serverTasks } = await kiStart({ tasks: [sammelTask({ tags: ['ki-entwurf', MAN] })] });
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  const weg = panel && [...panel.querySelectorAll('.igfu-ki button')].find((b) => b.textContent === 'Verwerfen');
  if (weg) { klick(w, weg); await warte(w, 600); }
  pruefe('ki-entwurf weg', !serverTasks[0].tags.includes('ki-entwurf'), JSON.stringify(serverTasks[0].tags));
  pruefe('manuell-entscheiden bleibt', serverTasks[0].tags.includes(MAN) && !manWeg(aufrufe, 's1'), JSON.stringify(serverTasks[0].tags));
}

gruppe('KI-Antwort: Rückfall — eigene Nachricht nach dem Entwurf im Verlauf nimmt den Tag ab (10.7)');
{
  const { w, aufrufe, store } = await kiStart({
    tasks: [sammelTask({ tags: ['ki-entwurf'] })],
    igVerlauf: [
      { id: 'r1', zeit: KI_ZEIT - 500000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Paket ist da!' },
      // z. B. vom Handy gesendet, ganz eigener Text
      { id: 'r2', zeit: KI_ZEIT + 600000, fbid: '900000000000222', von: 'tzampasfood', text: 'Schönes Wochenende!' },
    ],
  });
  await warte(w, 5000);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), JSON.stringify(aufrufe.filter((a) => a.methode === 'DELETE')));
  const e = Object.values(erledigt(store));
  pruefe('Entwurf als gesendet vermerkt', e.length === 1 && e[0].art === 'gesendet', JSON.stringify(erledigt(store)));
}

gruppe('KI-Antwort: Rückfall — nur fremde Nachrichten danach lassen den Tag stehen');
{
  const { w, aufrufe } = await kiStart({
    tasks: [sammelTask({ tags: ['ki-entwurf'] })],
    igVerlauf: [
      { id: 'r3', zeit: KI_ZEIT - 600000, fbid: '900000000000222', von: 'tzampasfood', text: 'Vorher geschrieben' },
      { id: 'r4', zeit: KI_ZEIT + 600000, fbid: '900000000000111', von: 'zzz.sammel', text: 'Danke!' },
    ],
  });
  await warte(w, 5000);
  pruefe('Kein DELETE', !tagWeg(aufrufe), '');
}

gruppe('KI-Antwort: „Verwerfen" nimmt den Tag ab');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  const weg = panel && [...panel.querySelectorAll('.igfu-ki button')].find((b) => b.textContent === 'Verwerfen');
  if (weg) { klick(w, weg); await warte(w, 600); }
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), '');
}

// 10.8: „Fällige Verläufe holen" räumt den Tag ab, ohne dass Josia etwas öffnet.
const kiMeta = (nachrichten) => starte({
  speicher: MIT_META_SEITE,
  ig: [SAMMEL_ZEILE],
  tasks: [sammelTask({ tags: ['ki-entwurf'] })],
  kommentare: { s1: [{ text: kiKommentar, wer: 'Josias Claude', wann: KI_ZEIT }] },
  metaVerlaeufe: { normal: [{ id: 'k_9', username: 'zzz.sammel', nachrichten }], partner: [] },
});

gruppe('KI-Antwort: Verläufe holen über Meta nimmt den Tag ab, wenn danach geschrieben wurde (10.8)');
{
  const { doc, w, aufrufe, store } = await kiMeta([
    { id: 'b1', zeit: KI_ZEIT - 100000, von: 'gegenueber', text: 'Paket ist da' },
    { id: 'b2', zeit: KI_ZEIT + 100000, von: 'ich', text: 'Ganz eigener Text' },
  ]);
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 5000);
  pruefe('DELETE auf den Tag', tagWeg(aufrufe), JSON.stringify(aufrufe.filter((a) => a.methode === 'DELETE')));
  const e = Object.values(erledigt(store));
  pruefe('Entwurf als gesendet vermerkt', e.length === 1 && e[0].art === 'gesendet', JSON.stringify(erledigt(store)));
  pruefe('Kein Tab-Lauf', !laufVon(store), JSON.stringify(laufVon(store)));
}

gruppe('KI-Antwort: Verläufe holen lässt den Tag stehen, wenn nur vorher geschrieben wurde');
{
  const { doc, w, aufrufe } = await kiMeta([
    { id: 'b3', zeit: KI_ZEIT - 200000, von: 'ich', text: 'Vorher' },
    { id: 'b4', zeit: KI_ZEIT + 100000, von: 'gegenueber', text: 'Danke!' },
  ]);
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 5000);
  pruefe('Kein DELETE', !tagWeg(aufrufe), '');
}

// 11.0: Die gesendete Fassung hängt als Antwort am KI-Kommentar.
const antworten = (aufrufe) => aufrufe.filter((a) => a.methode === 'POST' && /^\/comment\/[^/]+\/reply$/.test(a.pfad));

gruppe('KI-Antwort: gesendete, geänderte Fassung hängt als Antwort am Kommentar (11.0)');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await kiEinfuegen(w, doc);
  const feld = doc.querySelector('div[role="textbox"]');
  feld.textContent = 'Hey! Wie gefällt dir das Paket? Sag mir gern, wann der Content kommt.';
  enter(w, doc);
  await warte(w, 600);
  const r = antworten(aufrufe);
  pruefe('Genau eine Antwort', r.length === 1, JSON.stringify(r.map((a) => a.pfad)));
  const t = (r[0] && r[0].data && r[0].data.comment_text) || '';
  pruefe('Kopfzeile mit Zeitpunkt und „geändert"', /^Gesendete Fassung · \d{4}-\d{2}-\d{2}T[\d:.]+Z · geändert\n---\n/.test(t), JSON.stringify(t));
  pruefe('Darunter der gesendete Text', t.endsWith('Hey! Wie gefällt dir das Paket? Sag mir gern, wann der Content kommt.'), JSON.stringify(t));
  pruefe('Ohne Benachrichtigung', r[0] && r[0].data.notify_all === false, '');
  enter(w, doc);
  await warte(w, 600);
  pruefe('Kein zweites Mal', antworten(aufrufe).length === 1, '');
}

gruppe('KI-Antwort: unverändert gesendet wird als „unverändert" vermerkt, Steuer-ID entfernt');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await kiEinfuegen(w, doc);
  enter(w, doc);
  await warte(w, 600);
  const t = ((antworten(aufrufe)[0] || {}).data || {}).comment_text || '';
  pruefe('„unverändert"', / · unverändert\n---\n/.test(t) && t.endsWith(KI_TEXT), JSON.stringify(t));
}
{
  const { doc, w, aufrufe } = await kiMitTag();
  await kiEinfuegen(w, doc);
  const feld = doc.querySelector('div[role="textbox"]');
  feld.textContent = feld.textContent + ' Meine Nummer: 11100011100';
  enter(w, doc);
  await warte(w, 600);
  const t = ((antworten(aufrufe)[0] || {}).data || {}).comment_text || '';
  pruefe('Elfstellige Zahl nicht in ClickUp', t && !/11100011100/.test(t), JSON.stringify(t));
}

gruppe('KI-Antwort: ohne Einfügen keine Fassung in ClickUp');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await warte(w, 3500);
  doc.querySelector('div[role="textbox"]').textContent = 'Ganz eigener Text';
  enter(w, doc);
  await warte(w, 600);
  pruefe('Keine Antwort am Kommentar', antworten(aufrufe).length === 0, '');
}

gruppe('KI-Antwort: „Verwerfen" schreibt keine Antwort');
{
  const { doc, w, aufrufe } = await kiMitTag();
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  const weg = panel && [...panel.querySelectorAll('.igfu-ki button')].find((b) => b.textContent === 'Verwerfen');
  if (weg) { klick(w, weg); await warte(w, 600); }
  pruefe('Keine Antwort', antworten(aufrufe).length === 0, '');
}

// 11.0: der tägliche Lauf.
const heuteIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const autoStart = (extra = {}, speicher = {}) => starte({
  speicher: { ...MIT_META_SEITE, 'nachfass:auto:an:v1': true, 'nachfass:auto:stunde:v1': 0, ...speicher },
  pfad: '/direct/inbox/',
  ig: [SAMMEL_ZEILE], tasks: [sammelTask()],
  metaVerlaeufe: { normal: [{ id: 'k_20', username: 'zzz.sammel', nachrichten: apiNachrichten(2) }], partner: [] },
  download: 'ok',
  ...extra,
});

gruppe('Täglicher Lauf: holt ohne Rückfrage und legt die Datei im Ordner ab (11.0)');
{
  const { w, store } = await autoStart();
  await warte(w, 10000);
  const dl = w.__downloads || [];
  pruefe('Ein Download', dl.length === 1, JSON.stringify(dl.map((d) => d.name)));
  pruefe('Im Unterordner, mit Datum und Uhrzeit',
    dl[0] && /^tzampas-nachfass\/nachfass-korb-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(dl[0].name) && dl[0].name.includes(heuteIso()),
    dl[0] && dl[0].name);
  pruefe('Ohne Speichern-Dialog', dl[0] && dl[0].saveAs === false, '');
  pruefe('Keine Rückfrage', !(w.__fragen || []).length, JSON.stringify(w.__fragen));
  pruefe('Korb danach leer', Object.keys(korbVon(store)).length === 0, JSON.stringify(Object.keys(korbVon(store))));
  const t = store.get('nachfass:auto:tag:v1') || {};
  pruefe('Für heute gesperrt', t.tag === heuteIso(), JSON.stringify(t));
  const a = store.get('nachfass:ablage:v1') || {};
  pruefe('Ablage vermerkt', a.ok === true && a.unterhaltungen === 1 && a.art === 'auto', JSON.stringify(a));
  const ab = store.get('nachfass:abruf:v1') || {};
  pruefe('Abruf als automatisch vermerkt', ab.auto === true, JSON.stringify(ab));
}

gruppe('Täglicher Lauf: vor der Startzeit, schon gelaufen oder ausgeschaltet passiert nichts');
for (const [name, speicher] of [
  ['vor der Startzeit', { 'nachfass:auto:stunde:v1': 24 }],
  ['heute schon gelaufen', { 'nachfass:auto:tag:v1': { tag: heuteIso(), tab: 'anderer', wann: 1 } }],
  ['ausgeschaltet', { 'nachfass:auto:an:v1': false }],
]) {
  const { w, aufrufe } = await autoStart({}, speicher);
  await warte(w, 8000);
  pruefe(name + ': keine Meta-Abfrage, kein Download',
    !aufrufe.some((a) => /^META/.test(a.pfad)) && !(w.__downloads || []).length, '');
}

gruppe('Täglicher Lauf: Tab-Lauf startet ohne Rückfrage, wenn Meta nichts liefert');
{
  const { w, store } = await autoStart({ metaVerlaeufe: null }, { 'meta:token:v1': '' });
  await warte(w, 8000);
  const l = store.get('nachfass:lauf:v1') || {};
  pruefe('Lauf aktiv und als automatisch markiert', l.aktiv === true && l.auto === true, JSON.stringify(l).slice(0, 200));
  pruefe('Keine Rückfrage', !(w.__fragen || []).length, JSON.stringify(w.__fragen));
}

gruppe('Täglicher Lauf: lässt sich die Datei nicht ablegen, bleibt der Korb');
{
  const { w, store } = await autoStart({ download: 'not_whitelisted' });
  await warte(w, 10000);
  pruefe('Korb erhalten', !!korbVon(store)['api:normal:k_20'], JSON.stringify(Object.keys(korbVon(store))));
  const a = store.get('nachfass:ablage:v1') || {};
  pruefe('Fehler vermerkt', a.ok === false && a.fehler === 'not_whitelisted', JSON.stringify(a));
}

gruppe('Korb exportieren: mit GM_download in den Ordner, ohne normalen Download');
{
  const { doc, w, store } = await autoStart({}, { 'nachfass:auto:an:v1': false });
  await klickKnopf(w, doc, 'Fällige Verläufe holen');
  await warte(w, 4000);
  let anker = false;
  doc.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('a[download]')) { e.preventDefault(); anker = true; } }, true);
  await klickKnopf(w, doc, 'Korb exportieren');
  await warte(w, 1500);
  const dl = w.__downloads || [];
  pruefe('In den Ordner', dl.length === 1 && /^tzampas-nachfass\//.test(dl[0].name), JSON.stringify(dl.map((d) => d.name)));
  pruefe('Kein zusätzlicher normaler Download', !anker, '');
  pruefe('Korb leer', Object.keys(korbVon(store)).length === 0, '');
}

gruppe('KI-Antwort: ohne Trennzeile kein Entwurf');
{
  const { doc, w } = await kiStart({ kommentare: { s1: [{ text: 'KI-Antwort · Stand 30.11.2026\nNur Begründung', wer: 'x', wann: KI_ZEIT }] } });
  await warte(w, 3500);
  const panel = await vlAuf(w, doc);
  pruefe('Kein KI-Eintrag', panel && !panel.querySelector('.igfu-ki'), panel && panel.textContent.slice(0, 120));
}

gruppe('Sammler: der Korb verfällt nach sieben Tagen');
{
  const alt = { unterhaltungen: { '900000000003399': {
    tid: '900000000003399', erfasst: Date.now() - 8 * TAG_MS, nachrichten: { a: { zeit: 1, von: 'ich', art: 'text', text: 'x' } } } } };
  const { doc, w, store } = await starte({ speicher: { ...MIT_CLICKUP, 'nachfass:korb:v1': alt } });
  await warte(w, 300);
  // Das Einstellungs-Panel liest den Korb und verwirft dabei Abgelaufenes.
  const hinweis = [...doc.querySelectorAll('.igfu-form *')].map((e) => e.textContent).join(' ');
  pruefe('Abgelaufene Unterhaltung ist weg', !korbVon(store)['900000000003399'], JSON.stringify(korbVon(store)));
  pruefe('Das Panel meldet einen leeren Korb', /Sammler-Korb: leer/.test(hinweis), hinweis.slice(0, 200));
}

console.log('\n' + (fehlgeschlagen
  ? `${fehlgeschlagen} von ${gelaufen} Prüfungen fehlgeschlagen`
  : `Alle ${gelaufen} Prüfungen bestanden`));
process.exit(fehlgeschlagen ? 1 : 0);
