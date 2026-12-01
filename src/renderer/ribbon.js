// Menüband im Office-Stil: Registerkarten, Gruppen, große und kleine Schaltflächen.
import { icon } from './icons.js';

const COLORS = [
  ['#E11D48', 'Rot'],
  ['#FFD400', 'Gelb'],
  ['#16A34A', 'Grün'],
  ['#2563EB', 'Blau'],
  ['#0A0A0A', 'Schwarz'],
];

// b = groß, s = klein
export const TABS = [
  { id: 'datei', label: 'Datei', backstage: true },
  {
    id: 'start',
    label: 'Start',
    groups: [
      { label: 'Datei', items: [['b', 'open', 'Öffnen', 'open', 'Strg+O'], ['b', 'save', 'Speichern', 'save', 'Strg+S'], ['s', 'saveas', 'Speichern unter', 'saveas', 'Strg+Umschalt+S'], ['s', 'print', 'Drucken', 'print', 'Strg+P'], ['s', 'props', 'Eigenschaften', 'props']] },
      { label: 'Bearbeiten', items: [['b', 'undo', 'Rückgängig', 'undo', 'Strg+Z'], ['b', 'redo', 'Wiederholen', 'redo', 'Strg+Y']] },
      { label: 'Werkzeug', items: [['b', 'select', 'Auswählen', 'cursor', 'Text markieren, Formulare ausfüllen'], ['b', 'hand', 'Hand', 'hand', 'Ansicht verschieben']] },
      { label: 'Zoom', items: [['s', 'zoomin', 'Vergrößern', 'zoomin', 'Strg +'], ['s', 'zoomout', 'Verkleinern', 'zoomout', 'Strg −'], ['s', 'fitwidth', 'Seitenbreite', 'fitwidth'], ['s', 'fitpage', 'Ganze Seite', 'fitpage']] },
      { label: 'Suchen', items: [['b', 'find', 'Suchen', 'search', 'Strg+F']] },
      { label: 'KI', items: [['b', 'aisummary', 'Zusammen­fassen', 'summary', 'Claude fasst das Dokument zusammen'], ['b', 'aipanel', 'KI-Hilfe', 'ai', 'Fragen zum Dokument stellen']] },
    ],
  },
  {
    id: 'kommentieren',
    label: 'Kommentieren',
    groups: [
      {
        label: 'Markieren & Zeichnen',
        items: [['b', 'highlight', 'Text­marker', 'highlight', 'Text farbig markieren'], ['b', 'ink', 'Freihand', 'ink', 'Zeichnen oder Unterstreichen'], ['b', 'freetext', 'Textfeld', 'freetext', 'Kommentar-Text auf die Seite schreiben'], ['b', 'stamp', 'Bild-Stempel', 'stamp', 'Bild als Kommentar einfügen']],
      },
      { label: 'Farbe', colors: true },
      { label: 'Unterschreiben', items: [['b', 'signature', 'Unter­schrift', 'signature', 'Unterschrift zeichnen und einfügen'], ['b', 'certsign', 'Digital signieren', 'certsign', 'Mit Zertifikat rechtssicher signieren']] },
      { label: 'Übersicht', items: [['b', 'commentlist', 'Kommentar­liste', 'comments', 'Alle Kommentare in der Seitenleiste']] },
      { label: 'Abschließen', items: [['b', 'flatten', 'Einbrennen', 'flatten', 'Kommentare und Formulare fest in die Seiten übernehmen']] },
    ],
  },
  {
    id: 'bearbeiten',
    label: 'Bearbeiten',
    groups: [
      {
        label: 'Text',
        items: [
          ['b', 'edittext', 'Text bearbeiten', 'textblock', 'Vorhandenen Text direkt im Absatz ändern'],
          ['s', 'addtext', 'Text einfügen', 'addtext', 'Neuen Text fest in die Seite schreiben'],
          ['s', 'replacetext', 'Bereich ersetzen', 'edittext', 'Bereich entfernen und neuen Text schreiben'],
        ],
      },
      { label: 'Bilder', items: [['b', 'image', 'Bild einfügen', 'image', 'PNG oder JPEG in die Seite einfügen']] },
      {
        label: 'Formulare',
        items: [
          ['b', 'formfield', 'Feld anlegen', 'formfield', 'Textfeld, Kontrollkästchen, Auswahlliste oder Optionsfeld aufziehen'],
          ['b', 'aiformfill', 'Mit KI ausfüllen', 'aiform', 'Claude schlägt Werte für alle Felder vor'],
          ['s', 'select', 'Ausfüllen', 'form', 'Formularfelder anklicken und ausfüllen'],
          ['s', 'fieldlist', 'Felder verwalten', 'fieldlist', 'Alle Felder anzeigen, ansteuern, löschen'],
          ['s', 'flatten', 'Einbrennen', 'flatten'],
        ],
      },
      { label: 'Scan', items: [['b', 'ocr', 'Text erkennen', 'ocr', 'Gescannte Seiten durchsuchbar machen (OCR, offline)']] },
      { label: 'Gliederung', items: [['b', 'bookmarks', 'Lesezeichen', 'bookmark', 'Inhaltsverzeichnis anzeigen und bearbeiten']] },
      {
        label: 'Export',
        items: [
          ['b', 'exportword', 'Als Word', 'word', 'Als bearbeitbare Word-Datei (.docx) speichern'],
          ['s', 'exportimages', 'Als Bild', 'imageexport', 'Seiten als PNG oder JPEG speichern'],
          ['s', 'exporttext', 'Als Text', 'text', 'Text als .txt speichern'],
        ],
      },
      { label: 'Prüfen', items: [['b', 'compare', 'Vergleichen', 'compare', 'Zwei Fassungen vergleichen: Änderungen markiert nebeneinander']] },
    ],
  },
  {
    id: 'seiten',
    label: 'Seiten',
    groups: [
      { label: 'Drehen', items: [['b', 'rotl', 'Links drehen', 'rotl'], ['b', 'rotr', 'Rechts drehen', 'rotr']] },
      { label: 'Seiten', items: [['b', 'pagedel', 'Löschen', 'pagedel', 'Ausgewählte Seiten löschen'], ['b', 'pageadd', 'Leere Seite', 'pageadd', 'Leere Seite nach der aktuellen'], ['b', 'pageinsert', 'Aus Datei', 'pageinsert', 'Seiten aus anderer PDF einfügen']] },
      { label: 'Dokumente', items: [['b', 'extract', 'Extrahieren', 'extract'], ['b', 'split', 'Teilen', 'split'], ['b', 'merge', 'Zusammen­führen', 'merge', 'Weitere PDFs anhängen'], ['b', 'images', 'Bilder → PDF', 'images'], ['b', 'compare', 'Vergleichen', 'compare', 'Zwei Fassungen vergleichen']] },
    ],
  },
  {
    id: 'schuetzen',
    label: 'Schützen',
    groups: [
      {
        label: 'Schwärzen',
        items: [
          ['b', 'redact', 'Bereich schwärzen', 'redact', 'Bereich aufziehen'],
          ['s', 'redactsel', 'Auswahl schwärzen', 'highlight', 'Markierten Text zum Schwärzen vormerken'],
          ['s', 'redactsearch', 'Suchen & schwärzen', 'search', 'Alle Fundstellen eines Begriffs'],
          ['s', 'redactclear', 'Markierungen verwerfen', 'close'],
          ['b', 'redactapply', 'Schwärzungen anwenden', 'redactapply', 'Inhalte endgültig entfernen'],
        ],
      },
      {
        label: 'Digitale Signatur',
        items: [
          ['b', 'certsign', 'Digital signieren', 'certsign', 'Sichtbare Signatur: Bereich aufziehen'],
          ['s', 'certsigninv', 'Unsichtbar signieren', 'certsign', 'Signatur ohne Stempel auf der Seite'],
          ['s', 'certverify', 'Signaturen prüfen', 'shield'],
          ['s', 'certmanage', 'Zertifikat', 'key', 'Zertifikat auswählen oder eigenes erstellen'],
        ],
      },
      { label: 'Passwort', items: [['b', 'protect', 'Mit Passwort schützen', 'lock'], ['b', 'unprotect', 'Schutz entfernen', 'unlock']] },
      { label: 'Dokument', items: [['b', 'props', 'Eigen­schaften', 'props', 'Titel, Autor, Metadaten']] },
    ],
  },
  {
    id: 'ki',
    label: 'KI',
    groups: [
      { label: 'Dokument verstehen', items: [['b', 'aisummary', 'Zusammen­fassen', 'summary'], ['b', 'aikeypoints', 'Fristen & Beträge', 'props'], ['b', 'aisimplify', 'Einfach erklärt', 'info'], ['b', 'aipanel', 'Fragen stellen', 'chat']] },
      { label: 'Formulare', items: [['b', 'aiformfill', 'Formular ausfüllen', 'aiform', 'Claude schlägt Werte für alle Felder vor']] },
      { label: 'Markierten Text', items: [['b', 'rewrite', 'Umformulieren', 'rewrite'], ['s', 'formal', 'Formeller', 'rewrite'], ['s', 'correct', 'Korrigieren', 'edittext'], ['s', 'translate', 'Ins Englische', 'translate']] },
      { label: 'Einrichtung', items: [['b', 'apikey', 'API-Schlüssel', 'key', 'Eigenen Claude-API-Schlüssel hinterlegen']] },
    ],
  },
  {
    id: 'ansicht',
    label: 'Ansicht',
    groups: [
      { label: 'Bereiche', items: [['b', 'sidebar', 'Seitenleiste', 'sidebar'], ['s', 'pages', 'Seiten', 'single'], ['s', 'bookmarks', 'Lesezeichen', 'bookmark'], ['s', 'commentlist', 'Kommentare', 'comments'], ['b', 'aipanel', 'KI-Hilfe', 'ai']] },
      { label: 'Seitenanzeige', items: [['b', 'single', 'Einzelseite', 'single'], ['b', 'double', 'Doppelseite', 'double'], ['b', 'wrapped', 'Nebeneinander', 'scroll']] },
      { label: 'Zoom', items: [['s', 'zoomin', 'Vergrößern', 'zoomin'], ['s', 'zoomout', 'Verkleinern', 'zoomout'], ['s', 'fitwidth', 'Seitenbreite', 'fitwidth'], ['s', 'fitpage', 'Ganze Seite', 'fitpage']] },
      { label: 'Fenster', items: [['b', 'theme', 'Hell / Dunkel', 'dark'], ['b', 'fullscreen', 'Vollbild', 'fullscreen', 'F11'], ['b', 'newwindow', 'Neues Fenster', 'window', 'Strg+N'], ['b', 'defaultapp', 'Als Standard', 'default', 'Als Standard-PDF-Programm festlegen']] },
    ],
  },
];

const TOGGLES = new Set(['edittext', 'formfield', 'select', 'hand', 'highlight', 'ink', 'freetext', 'stamp', 'redact', 'replacetext', 'addtext', 'image', 'signature', 'certsign']);
let buttons = [];

export function buildRibbon(tabsEl, ribbonEl, qatEl, commands) {
  const run = (id, arg) => {
    try {
      const r = commands[id]?.(arg);
      if (r?.catch) r.catch((e) => console.error(e));
    } catch (e) {
      console.error(e);
    }
  };
  // Schnellzugriff
  for (const [id, ic, tip] of [['save', 'save', 'Speichern (Strg+S)'], ['undo', 'undo', 'Rückgängig (Strg+Z)'], ['redo', 'redo', 'Wiederholen (Strg+Y)'], ['print', 'print', 'Drucken (Strg+P)']]) {
    const b = document.createElement('button');
    b.className = 'ib qat';
    b.dataset.cmd = id;
    b.title = tip;
    b.innerHTML = icon(ic, 18);
    b.onclick = () => run(id);
    qatEl.append(b);
  }

  const panels = {};
  for (const tab of TABS) {
    const t = document.createElement('button');
    t.className = 'tab';
    t.textContent = tab.label;
    t.dataset.tab = tab.id;
    t.setAttribute('role', 'tab');
    tabsEl.append(t);
    if (tab.backstage) {
      t.classList.add('filetab');
      t.onclick = () => run('backstage');
      continue;
    }
    const panel = document.createElement('div');
    panel.className = 'rpanel';
    panel.hidden = true;
    for (const g of tab.groups) {
      const grp = document.createElement('div');
      grp.className = 'rgroup';
      const body = document.createElement('div');
      body.className = 'rbody';
      if (g.colors) {
        body.classList.add('colors');
        for (const [c, name] of COLORS) {
          const sw = document.createElement('button');
          sw.className = 'swatch';
          sw.style.background = c;
          sw.title = name;
          sw.onclick = () => {
            body.querySelectorAll('.swatch').forEach((x) => x.classList.remove('on'));
            sw.classList.add('on');
            run('color', c);
          };
          if (c === '#E11D48') sw.classList.add('on');
          body.append(sw);
        }
      } else {
        let stack = null;
        for (const [size, id, label, ic, tip] of g.items) {
          const b = document.createElement('button');
          b.className = size === 'b' ? 'rbtn big' : 'rbtn small';
          b.dataset.cmd = id;
          b.innerHTML = `${icon(ic, size === 'b' ? 28 : 18)}<span>${label}</span>`;
          b.title = tip ? `${label.replace(/­/g, '')} – ${tip}` : label.replace(/­/g, '');
          b.onclick = () => run(id);
          if (size === 's') {
            if (!stack || stack.children.length >= 3) {
              stack = document.createElement('div');
              stack.className = 'rstack';
              body.append(stack);
            }
            stack.append(b);
          } else {
            stack = null;
            body.append(b);
          }
        }
      }
      grp.append(body);
      const lab = document.createElement('div');
      lab.className = 'rlabel';
      lab.textContent = g.label;
      grp.append(lab);
      panel.append(grp);
    }
    ribbonEl.append(panel);
    panels[tab.id] = { t, panel };
    t.onclick = () => {
      for (const p of Object.values(panels)) {
        p.panel.hidden = true;
        p.t.classList.remove('on');
      }
      panel.hidden = false;
      t.classList.add('on');
    };
  }
  panels.start.t.click();
  buttons = [...document.querySelectorAll('[data-cmd]')];
}

export function setActive(tool) {
  for (const b of buttons) if (TOGGLES.has(b.dataset.cmd)) b.classList.toggle('active', b.dataset.cmd === tool);
}

export function setEnabled(pred) {
  for (const b of buttons) b.disabled = !pred(b.dataset.cmd);
}
