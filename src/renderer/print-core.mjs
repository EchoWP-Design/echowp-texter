// Druck-Logik ohne Fenster (auch in den Kern-Tests prüfbar): Seitenauswahl und Ausrichtung.

/**
 * Seitenauswahl in eine Liste von Seitennummern (1-basiert) umwandeln.
 * mode: 'all' | 'current' | 'odd' | 'even' | 'range'; text z. B. "1-3, 5, 8-".
 * Ergebnis: { pages: number[] } oder { error: string }.
 */
export function selectPages(mode, { count, current = 1, text = '' } = {}) {
  const all = Array.from({ length: count }, (_, i) => i + 1);
  if (mode === 'current') return { pages: [Math.min(Math.max(1, current), count)] };
  if (mode === 'odd') return { pages: all.filter((p) => p % 2 === 1) };
  if (mode === 'even') {
    const pages = all.filter((p) => p % 2 === 0);
    return pages.length ? { pages } : { error: 'Das Dokument hat keine geraden Seiten.' };
  }
  if (mode !== 'range') return { pages: all };
  const src = String(text).replace(/\s+/g, '');
  if (!src) return { error: 'Bitte Seiten angeben, z. B. 1-3, 5.' };
  const pages = [];
  for (const part of src.split(/[,;]/)) {
    if (!part) continue;
    const m = /^(\d*)(?:([-–])(\d*))?$/.exec(part);
    if (!m || (!m[1] && !m[3])) return { error: `„${part}“ ist keine gültige Seitenangabe.` };
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : count) : from;
    if (from < 1 || to < 1 || from > count || to > count) return { error: `Das Dokument hat nur ${count} Seite${count === 1 ? '' : 'n'}.` };
    if (from > to) return { error: `„${part}“: Die erste Seite muss vor der letzten liegen.` };
    for (let p = from; p <= to; p++) pages.push(p);
  }
  return pages.length ? { pages } : { error: 'Bitte Seiten angeben, z. B. 1-3, 5.' };
}

/**
 * Ausrichtung des Papiers und Drehung je Seite.
 * orient: 'auto' | 'portrait' | 'landscape'; sizes: [{ width, height }] der gewählten Seiten (bereits gedreht).
 * Automatisch: Papier richtet sich nach der ersten Seite, abweichende Seiten werden um 90° gedreht,
 * damit sie das Blatt füllen. Fest gewählt: keine Drehung, Seite wird eingepasst.
 */
export function layoutPages(orient, sizes) {
  const wide = (s) => s.width > s.height;
  const landscape = orient === 'landscape' || (orient === 'auto' && sizes.length > 0 && wide(sizes[0]));
  const rotate = sizes.map((s) => (orient === 'auto' && s.width !== s.height && wide(s) !== landscape ? 90 : 0));
  return { landscape, rotate };
}

/** Anzahl Blätter für die Zusammenfassung. */
export function sheetCount(pages, copies, duplex) {
  const perCopy = duplex && duplex !== 'simplex' ? Math.ceil(pages / 2) : pages;
  return perCopy * Math.max(1, copies);
}
