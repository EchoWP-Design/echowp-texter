'use strict';
// Digitale Signatur mit Zertifikat (PAdES Baseline B, ETSI.CAdES.detached).
//
// Ablauf beim Signieren:
//  1. Zertifikat + privaten Schlüssel aus einer .pfx/.p12-Datei lesen (node-forge).
//  2. PDF per *inkrementeller Aktualisierung* ergänzen: Signaturfeld, Signatur-Objekt
//     mit Platzhalter, ggf. sichtbares Erscheinungsbild. Der Originalinhalt bleibt
//     byte-genau erhalten (frühere Signaturen bleiben gültig).
//  3. SHA-256 über alle Bytes außer dem Platzhalter, CMS-SignedData bauen und einsetzen.
//
// Prüfen: Alle /ByteRange-Einträge suchen, Prüfsumme und Signatur nachrechnen.

const crypto = require('node:crypto');
const forge = require('node-forge');
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFNumber, PDFHexString, PDFString } = require('pdf-lib');

class SignError extends Error {}

const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertV2: '1.2.840.113549.1.9.16.2.47',
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
  rsa: '1.2.840.113549.1.1.1',
  sha256WithRSA: '1.2.840.113549.1.1.11',
};
const HASH_BY_OID = { [OID.sha1]: 'sha1', [OID.sha256]: 'sha256', [OID.sha384]: 'sha384', [OID.sha512]: 'sha512' };

const SIG_BYTES = 12000; // Platz für die CMS-Struktur (hex doppelt so lang)
const BR_PLACEHOLDER = '/ByteRange [0 /********** /********** /**********]';

// ---------- Zertifikat ----------

const { asn1 } = forge;

/** .pfx/.p12 lesen → { keyPem, certs: [forge-Zertifikat], cert, name, ... } */
function loadP12(data, password) {
  let p12;
  try {
    const der = forge.util.createBuffer(Buffer.from(data).toString('binary'));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(der), false, password || '');
  } catch (e) {
    if (/mac|password|invalid/i.test(e.message)) throw new SignError('Das Zertifikat-Passwort ist falsch oder die Datei ist keine .pfx/.p12-Datei.');
    throw new SignError(`Zertifikat kann nicht gelesen werden: ${e.message}`);
  }
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const keyBag = keyBags.find((b) => b.key);
  if (!keyBag) throw new SignError('In der Datei ist kein privater Schlüssel (nur RSA-Schlüssel werden unterstützt).');
  const certs = certBags.map((b) => b.cert).filter(Boolean);
  // Zertifikat, das zum Schlüssel passt
  const key = keyBag.key;
  const cert = certs.find((c) => c.publicKey.n && c.publicKey.n.equals(key.n));
  if (!cert) throw new SignError('Zum Schlüssel wurde kein passendes Zertifikat gefunden.');
  const chain = [cert, ...certs.filter((c) => c !== cert)];
  return { keyPem: forge.pki.privateKeyToPem(key), cert, chain, ...certInfo(cert) };
}

function attr(name, field) {
  const a = name.getField(field);
  if (!a) return '';
  if (a.valueTagClass === asn1.Type.UTF8) {
    try {
      return forge.util.decodeUtf8(a.value);
    } catch {
      return String(a.value);
    }
  }
  return String(a.value);
}

function certInfo(cert) {
  return {
    name: attr(cert.subject, 'CN') || attr(cert.subject, 'O') || 'Unbekannt',
    email: attr(cert.subject, 'E'),
    issuer: attr(cert.issuer, 'CN') || attr(cert.issuer, 'O') || '',
    selfSigned: cert.isIssuer(cert),
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
  };
}

/**
 * Eigenes (selbst ausgestelltes) Zertifikat erzeugen. Ergebnis: .pfx-Bytes.
 * Für die Familie ausreichend; Behörden verlangen ein Zertifikat einer Vertrauensstelle.
 */
function createSelfSigned({ name, email = '', password, years = 5 }) {
  if (!name || !String(name).trim()) throw new SignError('Bitte einen Namen angeben.');
  if (!password || String(password).length < 6) throw new SignError('Das Passwort muss mindestens 6 Zeichen haben.');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  const key = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }));
  const pub = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }));
  const cert = forge.pki.createCertificate();
  cert.publicKey = pub;
  cert.serialNumber = `01${crypto.randomBytes(15).toString('hex')}`;
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 60_000);
  cert.validity.notAfter = new Date(now);
  cert.validity.notAfter.setFullYear(now.getFullYear() + years);
  const utf8 = (v) => ({ value: String(v).trim(), valueTagClass: asn1.Type.UTF8 }); // forge kodiert UTF-8 selbst
  const attrs = [{ name: 'commonName', ...utf8(name) }];
  if (email) attrs.push({ name: 'emailAddress', value: String(email).trim() });
  attrs.push({ name: 'organizationName', ...utf8('EchoWP-Texter (selbst ausgestellt)') });
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(key, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert], String(password), { algorithm: 'aes256', friendlyName: forge.util.encodeUtf8(String(name).trim()) });
  return Buffer.from(asn1.toDer(p12).getBytes(), 'binary');
}

// ---------- CMS (PKCS#7 SignedData, CAdES) ----------

const A = {
  seq: (v) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, v),
  set: (v) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, v),
  oid: (o) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(o).getBytes()),
  int: (n) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(n).getBytes()),
  octets: (buf) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, Buffer.from(buf).toString('binary')),
  nul: () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, ''),
  ctx: (n, v, constructed = true) => asn1.create(asn1.Class.CONTEXT_SPECIFIC, n, constructed, v),
};
const der = (node) => Buffer.from(asn1.toDer(node).getBytes(), 'binary');
const fromDer = (buf) => asn1.fromDer(forge.util.createBuffer(Buffer.from(buf).toString('binary')), { parseAllBytes: false });
const algId = (o, withNull = true) => A.seq(withNull ? [A.oid(o), A.nul()] : [A.oid(o)]);

/** Aussteller und Seriennummer roh aus dem Zertifikat (byte-genau, nicht neu kodiert). */
function issuerAndSerial(cert) {
  const tbs = forge.pki.certificateToAsn1(cert).value[0];
  const o = tbs.value[0].tagClass === asn1.Class.CONTEXT_SPECIFIC ? 1 : 0;
  return { serial: tbs.value[o], issuer: tbs.value[o + 2] };
}

/** DER-SET OF: Elemente nach Kodierung sortieren (X.690). */
function derSetOf(nodes) {
  const enc = nodes.map(der).sort(Buffer.compare);
  const body = Buffer.concat(enc);
  return Buffer.concat([Buffer.from([0x31]), derLength(body.length), body]);
}

function derLength(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function buildCms(digest, signer) {
  const certDer = der(forge.pki.certificateToAsn1(signer.cert));
  const { serial, issuer } = issuerAndSerial(signer.cert);
  const essCertIdV2 = A.seq([
    // hashAlgorithm = SHA-256 ist Standard und wird deshalb weggelassen
    A.octets(crypto.createHash('sha256').update(certDer).digest()),
    A.seq([A.seq([A.ctx(4, [issuer])]), serial]),
  ]);
  const attrs = [
    A.seq([A.oid(OID.contentType), A.set([A.oid(OID.data)])]),
    A.seq([A.oid(OID.messageDigest), A.set([A.octets(digest)])]),
    A.seq([A.oid(OID.signingCertV2), A.set([A.seq([A.seq([essCertIdV2])])])]),
  ];
  const signedAttrsSet = derSetOf(attrs); // Tag 0x31 – darüber wird signiert
  const signature = crypto.sign('sha256', signedAttrsSet, signer.keyPem);
  // Im SignerInfo steht dieselbe Menge mit Tag [0] IMPLICIT
  const signedAttrsImplicit = fromDer(Buffer.concat([Buffer.from([0xa0]), signedAttrsSet.subarray(1)]));
  const signerInfo = A.seq([
    A.int(1),
    A.seq([issuer, serial]),
    algId(OID.sha256),
    signedAttrsImplicit,
    algId(OID.rsa),
    A.octets(signature),
  ]);
  const signedData = A.seq([
    A.int(1),
    A.set([algId(OID.sha256)]),
    A.seq([A.oid(OID.data)]),
    A.ctx(0, signer.chain.map((c) => forge.pki.certificateToAsn1(c))),
    A.set([signerInfo]),
  ]);
  return der(A.seq([A.oid(OID.signedData), A.ctx(0, [signedData])]));
}

// ---------- PDF: inkrementelle Aktualisierung ----------

function pdfDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${sign}${p(Math.floor(a / 60))}'${p(a % 60)}'`;
}

function latin1Literal(s) {
  const t = String(s)
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
    .replace(/[\\()]/g, (c) => `\\${c}`);
  return `(${t})`;
}

function findStartXref(bytes) {
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 2048))).toString('latin1');
  const m = /startxref\s+(\d+)\s*%%EOF\s*$/.exec(tail) || [...tail.matchAll(/startxref\s+(\d+)/g)].pop();
  if (!m) throw new SignError('Die PDF-Datei ist unvollständig (kein „startxref“).');
  return Number(m[1]);
}

/** Text des sichtbaren Signaturfelds. */
function appearanceLines(info, when, reason) {
  const d = when.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const lines = [
    { t: 'Digital signiert von', s: 0.8 },
    { t: info.name, s: 1.15, bold: true },
    { t: `Datum: ${d}`, s: 0.8 },
  ];
  if (reason) lines.push({ t: `Grund: ${reason}`, s: 0.8 });
  return lines;
}

function appearanceStream(w, h, lines) {
  const pad = Math.min(6, w * 0.05);
  const units = lines.reduce((a, l) => a + l.s * 1.25, 0);
  const longest = Math.max(...lines.map((l) => l.t.length * l.s * (l.bold ? 0.58 : 0.52)));
  const base = Math.max(3, Math.min((h - 2 * pad) / units, (w - 2 * pad - 4) / Math.max(1, longest), 14));
  let y = h - pad;
  let out = `q 0.04 0.04 0.04 RG 0.8 w 0.4 0.4 ${(w - 0.8).toFixed(2)} ${(h - 0.8).toFixed(2)} re S Q\n`;
  out += `q 1 0.831 0 rg 0 0 ${Math.min(3, w * 0.03).toFixed(2)} ${h.toFixed(2)} re f Q\n`; // gelber EchoWP-Balken
  out += 'BT 0.04 0.04 0.04 rg\n';
  for (const l of lines) {
    const size = base * l.s;
    y -= size * 1.25;
    out += `/${l.bold ? 'HelvB' : 'Helv'} ${size.toFixed(2)} Tf 1 0 0 1 ${(pad + 4).toFixed(2)} ${(y + size * 0.25).toFixed(2)} Tm ${latin1Literal(l.t)} Tj\n`;
  }
  return `${out}ET\n`;
}

/**
 * PDF signieren. opts: { p12, password, page, rect:{x,y,width,height} (optional = unsichtbar),
 *   reason, location, contact, now }
 * Ergebnis: neue Bytes (Original + inkrementelle Aktualisierung).
 */
async function signPdf(bytes, opts) {
  const input = Buffer.from(bytes);
  const signer = loadP12(opts.p12, opts.password);
  const now = opts.now || new Date();
  const notAfter = new Date(signer.validTo);
  if (now > notAfter) throw new SignError(`Das Zertifikat ist am ${notAfter.toLocaleDateString('de-DE')} abgelaufen.`);

  let doc;
  try {
    doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch (e) {
    throw new SignError(`PDF kann nicht gelesen werden: ${e.message}`);
  }
  const ctx = doc.context;
  if (ctx.trailerInfo.Encrypt) throw new SignError('Geschützte PDFs können nicht signiert werden. Bitte zuerst den Passwortschutz entfernen.');
  const pageIndex = Math.max(0, Math.min(doc.getPageCount() - 1, opts.page || 0));
  const page = doc.getPage(pageIndex);

  // Neue Objektnummern hinter allem, was es gibt – auch hinter Objekt- und
  // Querverweis-Datenströmen, die pdf-lib nicht als eigene Objekte zählt.
  const prevXref = findStartXref(input);
  const xrefEnd = input.indexOf('startxref', prevXref);
  const sizeMatch = /\/Size\s+(\d+)/.exec(Buffer.from(input.subarray(prevXref, xrefEnd > prevXref ? xrefEnd : prevXref + 4096)).toString('latin1'));
  let next = Math.max(ctx.largestObjectNumber + 1, sizeMatch ? Number(sizeMatch[1]) : 0);
  const alloc = () => PDFRef.of(next++);
  const sigRef = alloc();
  const widgetRef = alloc();
  const apRef = alloc();
  const changed = new Map(); // Ref → PDFObject (geändert)

  // Namen des Feldes eindeutig wählen
  const catalog = doc.catalog;
  let acroRef = catalog.get(PDFName.of('AcroForm'));
  let acro = acroRef instanceof PDFRef ? ctx.lookup(acroRef, PDFDict).clone() : acroRef instanceof PDFDict ? acroRef.clone() : PDFDict.withContext(ctx);
  const fieldsObj = acro.get(PDFName.of('Fields'));
  let fields = fieldsObj instanceof PDFRef ? ctx.lookup(fieldsObj, PDFArray).clone() : fieldsObj instanceof PDFArray ? fieldsObj.clone() : PDFArray.withContext(ctx);
  const existingNames = new Set();
  for (let i = 0; i < fields.size(); i++) {
    const f = ctx.lookup(fields.get(i));
    const t = f instanceof PDFDict ? f.get(PDFName.of('T')) : null;
    if (t && t.decodeText) existingNames.add(t.decodeText());
  }
  let n = 1;
  while (existingNames.has(`Signatur${n}`)) n++;
  const fieldName = `Signatur${n}`;

  // Sichtbar oder unsichtbar
  const r = opts.rect && opts.rect.width > 4 && opts.rect.height > 4 ? opts.rect : null;
  const rectArr = r ? [r.x, r.y, r.x + r.width, r.y + r.height] : [0, 0, 0, 0];
  const w = r ? r.width : 0;
  const h = r ? r.height : 0;
  const apContent = r ? appearanceStream(w, h, appearanceLines(signer, now, opts.reason)) : '';

  // Seite: Annots um das Widget ergänzen
  const annots = page.node.get(PDFName.of('Annots'));
  if (annots instanceof PDFRef) {
    const arr = ctx.lookup(annots, PDFArray).clone();
    arr.push(widgetRef);
    changed.set(annots, arr);
  } else {
    const pageDict = page.node.clone();
    const arr = annots instanceof PDFArray ? annots.clone() : PDFArray.withContext(ctx);
    arr.push(widgetRef);
    pageDict.set(PDFName.of('Annots'), arr);
    changed.set(page.ref, pageDict);
  }

  // Formular: Feld eintragen, SigFlags = 3 (Signaturen vorhanden, nur anhängen)
  fields.push(widgetRef);
  if (fieldsObj instanceof PDFRef) changed.set(fieldsObj, fields);
  else acro.set(PDFName.of('Fields'), fields);
  acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  if (acroRef instanceof PDFRef) changed.set(acroRef, acro);
  else {
    const cat = catalog.clone();
    cat.set(PDFName.of('AcroForm'), acro);
    changed.set(ctx.trailerInfo.Root, cat);
  }

  // Neue Objekte als Text
  const name = (s) => PDFHexString.fromText(String(s)).toString();
  const sigDict =
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ${BR_PLACEHOLDER} ` +
    `/Contents <${'0'.repeat(SIG_BYTES * 2)}> /M ${PDFString.of(pdfDate(now)).toString()} /Name ${name(signer.name)}` +
    `${opts.reason ? ` /Reason ${name(opts.reason)}` : ''}${opts.location ? ` /Location ${name(opts.location)}` : ''}` +
    `${opts.contact ? ` /ContactInfo ${name(opts.contact)}` : ''} /Prop_Build << /App << /Name /EchoWP-Texter >> >> >>`;
  const widget =
    `<< /Type /Annot /Subtype /Widget /FT /Sig /T ${name(fieldName)} /V ${sigRef} /F 132 /P ${page.ref} ` +
    `/Rect [${rectArr.map((v) => +v.toFixed(3)).join(' ')}] /AP << /N ${apRef} >> >>`;
  const apBody = Buffer.from(apContent, 'latin1');
  const apDict =
    `<< /Type /XObject /Subtype /Form /BBox [0 0 ${+w.toFixed(3)} ${+h.toFixed(3)}] ` +
    `/Resources << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> ` +
    `/HelvB << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> >> >> /Length ${apBody.length} >>`;

  // Zusammensetzen
  const prev = prevXref;
  const head = Buffer.from(input.subarray(prev, prev + 32)).toString('latin1');
  const classic = /^\s*xref/.test(head);
  const parts = [input];
  let pos = input.length;
  if (input[input.length - 1] !== 0x0a) {
    parts.push(Buffer.from('\n'));
    pos += 1;
  }
  const offsets = new Map();
  const add = (ref, body) => {
    const b = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
    const headB = Buffer.from(`${ref.objectNumber} ${ref.generationNumber} obj\n`, 'latin1');
    const tailB = Buffer.from('\nendobj\n', 'latin1');
    offsets.set(ref, pos);
    parts.push(headB, b, tailB);
    pos += headB.length + b.length + tailB.length;
  };
  for (const [ref, obj] of changed) add(ref, obj.toString());
  add(sigRef, sigDict);
  add(widgetRef, widget);
  add(apRef, Buffer.concat([Buffer.from(`${apDict}\nstream\n`, 'latin1'), apBody, Buffer.from('\nendstream', 'latin1')]));

  const ti = ctx.trailerInfo;
  const trailerExtra = `/Root ${ti.Root}${ti.Info ? ` /Info ${ti.Info}` : ''}${ti.ID ? ` /ID ${ti.ID.toString()}` : ''} /Prev ${prev}`;
  if (classic) {
    const size = next;
    const xrefPos = pos;
    let xref = 'xref\n';
    for (const [start, refs] of runs([...offsets.keys()])) {
      xref += `${start} ${refs.length}\n`;
      for (const ref of refs) xref += `${String(offsets.get(ref)).padStart(10, '0')} ${String(ref.generationNumber).padStart(5, '0')} n\r\n`;
    }
    xref += `trailer\n<< /Size ${size} ${trailerExtra} >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    parts.push(Buffer.from(xref, 'latin1'));
  } else {
    // Querverweis-Datenstrom (wie im Original)
    const xrefRef = alloc();
    offsets.set(xrefRef, pos);
    const refs = [...offsets.keys()];
    const index = [];
    const rows = [];
    for (const [start, group] of runs(refs)) {
      index.push(start, group.length);
      for (const ref of group) {
        const row = Buffer.alloc(7);
        row[0] = 1;
        row.writeUInt32BE(offsets.get(ref), 1);
        row.writeUInt16BE(ref.generationNumber, 5);
        rows.push(row);
      }
    }
    const data = Buffer.concat(rows);
    const dict = `<< /Type /XRef /Size ${next} /W [1 4 2] /Index [${index.join(' ')}] ${trailerExtra} /Length ${data.length} >>`;
    const headB = Buffer.from(`${xrefRef.objectNumber} 0 obj\n${dict}\nstream\n`, 'latin1');
    parts.push(headB, data, Buffer.from(`\nendstream\nendobj\nstartxref\n${pos}\n%%EOF\n`, 'latin1'));
  }

  const out = Buffer.concat(parts);
  return fillSignature(out, signer);
}

/** Aufeinanderfolgende Objektnummern zu Abschnitten zusammenfassen. */
function runs(refs) {
  const sorted = [...refs].sort((a, b) => a.objectNumber - b.objectNumber);
  const out = [];
  for (const ref of sorted) {
    const last = out[out.length - 1];
    if (last && last[0] + last[1].length === ref.objectNumber) last[1].push(ref);
    else out.push([ref.objectNumber, [ref]]);
  }
  return out;
}

function fillSignature(buf, signer) {
  const text = buf.toString('latin1');
  const brPos = text.lastIndexOf(BR_PLACEHOLDER);
  const cStart = text.indexOf('/Contents <', brPos) + '/Contents '.length; // Position von „<“
  const cEnd = text.indexOf('>', cStart) + 1;
  if (brPos < 0 || cStart < brPos || cEnd <= cStart) throw new SignError('Signatur-Platzhalter nicht gefunden.');
  const range = [0, cStart, cEnd, buf.length - cEnd];
  let br = `/ByteRange [${range.join(' ')}]`;
  if (br.length > BR_PLACEHOLDER.length) throw new SignError('Datei zu groß für die Signatur.');
  br = br.padEnd(BR_PLACEHOLDER.length, ' ');
  buf.write(br, brPos, 'latin1');
  const hash = crypto.createHash('sha256').update(buf.subarray(0, cStart)).update(buf.subarray(cEnd)).digest();
  const cms = buildCms(hash, signer);
  if (cms.length > SIG_BYTES) throw new SignError('Die Zertifikatskette ist zu lang für den Signaturplatz.');
  buf.write(cms.toString('hex').toUpperCase().padEnd(SIG_BYTES * 2, '0'), cStart + 1, 'latin1');
  return new Uint8Array(buf);
}

// ---------- Prüfen ----------

function pdfTextAt(text, from, to, key) {
  const seg = text.slice(from, to);
  const m = new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`).exec(seg);
  if (!m) return '';
  const v = m[1];
  if (v.startsWith('<')) {
    const hex = Buffer.from(v.slice(1, -1).replace(/\s/g, ''), 'hex');
    if (hex[0] === 0xfe && hex[1] === 0xff) return hex.subarray(2).swap16().toString('utf16le');
    return hex.toString('latin1');
  }
  const raw = v.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[c] ?? (/^[0-7]+$/.test(c) ? String.fromCharCode(parseInt(c, 8)) : c));
  if (raw.charCodeAt(0) === 0xfe && raw.charCodeAt(1) === 0xff) return Buffer.from(raw.slice(2), 'latin1').swap16().toString('utf16le');
  return raw;
}

function parsePdfDate(s) {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?/.exec(s || '');
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', z, oh = '00', om = '00'] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}${z && z !== 'Z' ? `${z}${oh}:${om}` : 'Z'}`;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t;
}

/** Alle Signaturen prüfen. Ergebnis: [{ name, time, reason, intact, coversAll, trusted, ... }] */
function verifySignatures(bytes) {
  const buf = Buffer.from(bytes);
  const text = buf.toString('latin1');
  const out = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m;
  const seen = new Set();
  while ((m = re.exec(text))) {
    const br = m.slice(1, 5).map(Number);
    const key = br.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const res = { byteRange: br, intact: false, coversAll: false, problems: [] };
    try {
      const [a, b, c, d] = br;
      if (a !== 0 || c + d > buf.length || buf[b] !== 0x3c || buf[c - 1] !== 0x3e) throw new SignError('Signaturbereich ist beschädigt');
      res.coversAll = c + d === buf.length;
      // Wörterbuch um die Signatur herum (für Name, Datum, Grund)
      const dictStart = text.lastIndexOf('<<', Math.min(m.index, b));
      const dictEnd = text.indexOf('>>', c);
      for (const k of ['Name', 'Reason', 'Location', 'M', 'SubFilter']) {
        const v = k === 'SubFilter' ? (/\/SubFilter\s*\/([\w.]+)/.exec(text.slice(dictStart, dictEnd + 2)) || [])[1] : pdfTextAt(text, dictStart, dictEnd + 2, k);
        if (v) res[k === 'M' ? 'pdfTime' : k.toLowerCase()] = v;
      }
      const hex = buf.subarray(b + 1, c - 1).toString('latin1').replace(/\s/g, '');
      const cmsDer = Buffer.from(hex, 'hex'); // Auffüllnullen am Ende stören den DER-Leser nicht
      Object.assign(res, checkCms(cmsDer, buf.subarray(a, a + b), buf.subarray(c, c + d)));
    } catch (e) {
      res.problems.push(e.message);
    }
    if (!res.time && res.pdfTime) res.time = parsePdfDate(res.pdfTime)?.toISOString();
    out.push(res);
  }
  return out;
}

function checkCms(cmsDer, part1, part2) {
  let root;
  try {
    root = fromDer(cmsDer);
  } catch {
    throw new SignError('Signaturdaten sind nicht lesbar');
  }
  const signedData = root.value[1].value[0];
  const sdv = signedData.value;
  let i = 3;
  let certNodes = [];
  if (sdv[i] && sdv[i].tagClass === asn1.Class.CONTEXT_SPECIFIC && sdv[i].type === 0) {
    certNodes = sdv[i].value;
    i++;
  }
  if (sdv[i] && sdv[i].tagClass === asn1.Class.CONTEXT_SPECIFIC && sdv[i].type === 1) i++; // CRLs
  const si = sdv[i].value[0].value;
  const digestOid = asn1.derToOid(si[2].value[0].value);
  const hashName = HASH_BY_OID[digestOid];
  if (!hashName) throw new SignError('Unbekanntes Prüfsummenverfahren');
  const certs = certNodes.map((n) => new crypto.X509Certificate(der(n)));
  const sid = si[1];
  const sidSerial = sid.value[1] ? Buffer.from(sid.value[1].value, 'binary').toString('hex').replace(/^0+/, '').toUpperCase() : '';
  const cert = certs.find((c) => c.serialNumber.replace(/^0+/, '').toUpperCase() === sidSerial) || certs[0];
  if (!cert) throw new SignError('Kein Zertifikat in der Signatur');
  const digest = crypto.createHash(hashName).update(part1).update(part2).digest();
  let k = 3;
  let signedAttrsDer = null;
  let msgDigest = null;
  let signingTime = null;
  if (si[k].tagClass === asn1.Class.CONTEXT_SPECIFIC && si[k].type === 0) {
    const implicit = der(si[k]);
    signedAttrsDer = Buffer.concat([Buffer.from([0x31]), implicit.subarray(1)]);
    for (const at of si[k].value) {
      const o = asn1.derToOid(at.value[0].value);
      const v = at.value[1].value[0];
      if (o === OID.messageDigest) msgDigest = Buffer.from(v.value, 'binary');
      if (o === OID.signingTime) signingTime = asn1.utcTimeToDate ? (v.type === asn1.Type.UTCTIME ? asn1.utcTimeToDate(v.value) : asn1.generalizedTimeToDate(v.value)) : null;
    }
    k++;
  }
  k++; // Signaturverfahren
  const sigValue = Buffer.from(si[k].value, 'binary');
  const problems = [];
  const digestOk = signedAttrsDer ? !!msgDigest && msgDigest.equals(digest) : true;
  if (!digestOk) problems.push('Das Dokument wurde nach dem Signieren verändert');
  let sigOk = false;
  try {
    sigOk = crypto.verify(hashName, signedAttrsDer || Buffer.concat([part1, part2]), cert.publicKey, sigValue);
  } catch {
    sigOk = false;
  }
  if (!sigOk) problems.push('Die Signatur passt nicht zum Zertifikat');
  const subject = parseDn(cert.subject);
  const issuer = parseDn(cert.issuer);
  const selfSigned = cert.subject === cert.issuer && cert.verify(cert.publicKey);
  const when = signingTime || null;
  const validFrom = new Date(cert.validFrom);
  const validTo = new Date(cert.validTo);
  // Gültigkeit: zum (vom Unterzeichner angegebenen) Signaturzeitpunkt und heute. Ohne Zeitstempel einer
  // dritten Stelle ist die Signaturzeit nicht belegt – ein inzwischen abgelaufenes Zertifikat zählt daher nicht als geprüft.
  const now = new Date();
  const at = when && !Number.isNaN(when.getTime()) ? when : now;
  let certState = 'ok';
  if (at < validFrom) certState = 'notYet';
  else if (at > validTo) certState = 'expired';
  else if (now > validTo) certState = 'expiredNow';
  const trusted = certState === 'ok' && !selfSigned && chainTrusted(cert, certs, at);
  return {
    intact: digestOk && sigOk,
    problems,
    signer: subject.CN || subject.O || 'Unbekannt',
    email: subject.emailAddress || subject.E || '',
    issuer: issuer.CN || issuer.O || '',
    selfSigned,
    trusted,
    certState,
    certValidFrom: validFrom.toISOString(),
    certValidTo: validTo.toISOString(),
    time: when ? when.toISOString() : undefined,
    fingerprint: cert.fingerprint256,
  };
}

let roots = null;

/** Nur für Tests: eigene Stammzertifikate (PEM) statt der eingebauten Liste; null stellt die Liste wieder her. */
function setTrustRoots(pems) {
  roots = pems ? pems.map((pem) => new crypto.X509Certificate(pem)) : null;
}

function loadRoots() {
  if (!roots) {
    roots = [];
    for (const pem of require('node:tls').rootCertificates) {
      try {
        roots.push(new crypto.X509Certificate(pem));
      } catch {
        // ungültige Einträge überspringen
      }
    }
  }
  return roots;
}

const validAt = (c, at) => at >= new Date(c.validFrom) && at <= new Date(c.validTo);

/**
 * Vertrauenskette bis zu einer bekannten Stammzertifizierungsstelle (Mozilla-Liste in Node).
 * Jeder Aussteller muss selbst Zertifikate ausstellen dürfen (CA-Kennzeichen) und zum Zeitpunkt [at] gültig sein –
 * sonst könnte sich jeder mit einem gewöhnlichen Webseiten-Zertifikat ein Zertifikat auf fremden Namen ausstellen.
 * Eine Sperrprüfung (zurückgezogene Zertifikate) findet nicht statt.
 */
function chainTrusted(cert, embedded, at = new Date()) {
  const known = loadRoots();
  let cur = cert;
  const seen = new Set();
  for (let depth = 0; depth < 8; depth++) {
    if (!validAt(cur, at) || seen.has(cur.fingerprint256)) return false;
    seen.add(cur.fingerprint256);
    const root = known.find((r) => r.subject === cur.issuer && r.ca && validAt(r, at) && cur.verify(r.publicKey));
    if (root) return true;
    const next = embedded.find((c) => c !== cur && c.ca && c.subject === cur.issuer && cur.verify(c.publicKey));
    if (!next) return false;
    cur = next;
  }
  return false;
}

function parseDn(s) {
  const out = {};
  for (const line of String(s).split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

/** Nur Zertifikat-Infos (zum Anzeigen vor dem Signieren). */
function p12Info(data, password) {
  const { keyPem, cert, chain, ...info } = loadP12(data, password);
  void keyPem;
  void cert;
  void chain;
  return info;
}

module.exports = { signPdf, verifySignatures, createSelfSigned, p12Info, setTrustRoots, SignError, pdfDate };
