// Eigene Linien-Symbole (24×24, Strich), passend zum EchoWP-Stil.
const P = {
  open: '<path d="M3 7h6l2 2h10v10H3z"/><path d="M3 7V5h6l2 2"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3"/><rect x="8" y="13" width="8" height="6"/>',
  saveas: '<path d="M5 3h11l3 3v7"/><path d="M5 3v18h7"/><path d="M8 3v5h7V3"/><path d="M15 21l6-6-2-2-6 6v2z"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M7 14h10v7H7z"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h3"/>',
  zoomin: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L20 20M7 10h6M10 7v6"/>',
  zoomout: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L20 20M7 10h6"/>',
  fitwidth: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M7 12h10M7 12l2-2M7 12l2 2M17 12l-2-2M17 12l-2 2"/>',
  fitpage: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M12 7v10M12 7l-2 2M12 7l2 2M12 17l-2-2M12 17l2-2"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L20 20"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.7-2.3L3 16l1.2-1.2a2 2 0 0 1 2.8 0L8 16"/>',
  cursor: '<path d="M5 3l14 8-6 2-2 6z"/>',
  highlight: '<path d="M4 20h16"/><path d="M7 16l1-4 8-8 3 3-8 8z"/>',
  ink: '<path d="M3 17c3-6 5-6 6-3s3 3 5-2 4-5 7-1"/>',
  freetext: '<path d="M5 5h14M12 5v14M9 19h6"/>',
  note: '<path d="M4 4h16v12H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  stamp: '<path d="M9 3h6l-1 7h4l1 5H5l1-5h4z"/><path d="M5 19h14"/>',
  signature: '<path d="M3 17c2-4 4-9 6-9s-1 9 1 9 2-5 4-5 1 4 3 4 2-2 4-2"/><path d="M3 21h18"/>',
  addtext: '<path d="M4 6V4h12v2M10 4v13M7 17h6"/><path d="M18 13v8M14 17h8"/>',
  edittext: '<path d="M4 6V4h10v2M9 4v12M6 16h6"/><path d="M14 20l6-6-2-2-6 6v2z"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>',
  redact: '<rect x="3" y="6" width="18" height="5" fill="currentColor"/><path d="M3 15h7M14 15h7M3 19h18"/>',
  redactapply: '<rect x="3" y="5" width="14" height="5" fill="currentColor"/><path d="M3 14h8M3 18h6"/><path d="M14 17l3 3 5-6"/>',
  flatten: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  form: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M6 9h4M12 9h6M6 14h4"/><rect x="12" y="12.5" width="6" height="3"/>',
  rotl: '<path d="M4 10a8 8 0 1 1 2 6"/><path d="M4 4v6h6"/>',
  rotr: '<path d="M20 10a8 8 0 1 0-2 6"/><path d="M20 4v6h-6"/>',
  pagedel: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 12l6 6M15 12l-6 6"/>',
  pageadd: '<path d="M6 3h8l4 4v14H6z"/><path d="M12 11v7M8.5 14.5h7"/>',
  pageinsert: '<path d="M8 3h8l4 4v14H8"/><path d="M2 14h9M8 11l3 3-3 3"/>',
  extract: '<path d="M4 3h8l4 4v6"/><path d="M4 3v18h8"/><path d="M15 15h7M19 12l3 3-3 3"/>',
  split: '<path d="M5 3h5v18H5zM14 3h5v18h-5z"/><path d="M12 2v20" stroke-dasharray="2 2"/>',
  merge: '<path d="M4 4h6v7H4zM14 4h6v7h-6z"/><path d="M7 11v3h10v-3M12 14v6M9 17l3 3 3-3"/>',
  images: '<rect x="3" y="7" width="14" height="12" rx="1"/><path d="M7 4h14v12"/><circle cx="8" cy="11" r="1.5"/><path d="M17 16l-4-4-7 7"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z"/>',
  summary: '<path d="M6 3h12v18H6z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  rewrite: '<path d="M4 7h10M4 11h7M4 15h5"/><path d="M14 20l6-6-2-2-6 6v2z"/>',
  translate: '<path d="M4 5h9M8.5 3v2M11 5c-1 4-4 7-7 8M7 9c1 2 3 4 6 4"/><path d="M13 21l4-9 4 9M14.5 18h5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16"/>',
  single: '<rect x="7" y="3" width="10" height="18" rx="1"/>',
  double: '<rect x="2" y="4" width="9" height="16" rx="1"/><rect x="13" y="4" width="9" height="16" rx="1"/>',
  scroll: '<rect x="7" y="2" width="10" height="8" rx="1"/><rect x="7" y="14" width="10" height="8" rx="1"/>',
  dark: '<path d="M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  default: '<path d="M12 3l2.6 5.5 6 .8-4.4 4.2 1 6L12 16.6 6.8 19.5l1-6L3.4 9.3l6-.8z"/>',
  text: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 11h6M9 14h6M9 17h4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 8h18M12 12v6M9 15h6"/>',
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>',
  bookmark: '<path d="M6 3h12v18l-6-5-6 5z"/>',
  bookmarkadd: '<path d="M5 3h9v4M5 3v18l5-4.5 5 4.5v-8"/><path d="M18 7v8M14 11h8"/>',
  certsign: '<circle cx="10" cy="9" r="6"/><path d="M10 6v6M7 9h6"/><path d="M6.5 14L5 22l5-3 5 3-1.5-8"/><path d="M15 13l6-6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  ocr: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 8h8M12 8v8"/>',
  comments: '<path d="M3 5h13v9H8l-4 3v-3H3z"/><path d="M18 9h3v9h-1v3l-3-3h-6v-2"/>',
  update: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/><path d="M12 8v5l3 2"/>',
  textblock: '<rect x="3" y="4" width="18" height="16" rx="1" stroke-dasharray="3 2"/><path d="M7 9h10M7 12h10M7 15h6"/><path d="M17 14l3 3-3 3"/>',
  formfield: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M10 12h7"/><path d="M19 2v4M17 4h4"/>',
  fieldlist: '<rect x="3" y="4" width="8" height="5" rx="1"/><rect x="3" y="14" width="8" height="5" rx="1"/><path d="M14 6.5h7M14 16.5h7"/>',
  aiform: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M6 12h6"/><path d="M19 3l.8 1.7L21.5 5.5l-1.7.8L19 8l-.8-1.7-1.7-.8 1.7-.8zM19 12l.6 1.3 1.4.7-1.4.6L19 16l-.6-1.4-1.4-.6 1.4-.7z"/>',
  compare: '<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M5 9h3M5 12h3M16 9h3M16 12h3"/><path d="M5 15h3" stroke="#E11D48"/><path d="M16 15h3" stroke="#16A34A"/>',
  word: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M8.5 11l1.5 6 2-4.5 2 4.5 1.5-6"/>',
  imageexport: '<rect x="3" y="5" width="14" height="12" rx="1"/><circle cx="8" cy="9" r="1.5"/><path d="M3 15l4-4 3 3 2-2 5 5"/><path d="M20 10v9M17 16l3 3 3-3"/>',
  props: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 11h2M13 11h2M9 15h2M13 15h2"/>',
};

export function icon(name, size = 24) {
  const body = P[name] || P.info;
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// Elefanten-Logo (aus dem EchoWP Corporate Design, rund-elefant) mit Seiten-Zeichen für „Texter“.
export function logo(size = 28) {
  return `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 512 512" aria-label="EchoWP-Texter">
<circle cx="256" cy="256" r="256" fill="#0A0A0A"/>
<g transform="${size >= 40 ? 'translate(52,72) scale(1.3)' : 'translate(53,59) scale(1.6)'}"><g fill="none" stroke="#FFD400" stroke-width="22" stroke-linecap="round" stroke-linejoin="round">
<path d="M104 62 C 60 34, 18 80, 34 130 C 44 160, 74 170, 98 150"/>
<path d="M104 62 C 132 40, 176 50, 182 92 C 186 120, 172 140, 160 160 C 150 178, 156 198, 176 196 C 192 194, 198 178, 194 164"/>
<path d="M216 180 A 32 32 0 0 0 220 138" stroke-width="14"/></g><circle cx="150" cy="90" r="11" fill="#FFD400"/></g>
${size >= 40 ? `<g transform="translate(300,300)"><path d="M0 8 Q0 0 8 0 H58 L86 28 V112 Q86 120 78 120 H8 Q0 120 0 112 Z" fill="#FFD400" stroke="#0A0A0A" stroke-width="14" stroke-linejoin="round" paint-order="stroke"/><path d="M58 0 V22 Q58 28 64 28 H86" fill="none" stroke="#0A0A0A" stroke-width="7" stroke-linejoin="round"/><g stroke="#0A0A0A" stroke-width="9" stroke-linecap="round"><path d="M16 52 H68"/><path d="M16 74 H68"/><path d="M16 96 H48"/></g></g>` : ''}
</svg>`;
}
