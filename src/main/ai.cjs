'use strict';
// KI-Hilfe über die Claude API (offizielles Anthropic-SDK).
// Das PDF geht direkt als Dokument an Claude (versteht so auch Scans und Tabellen);
// bei sehr großen Dateien nur der ausgelesene Text.

const Anthropic = require('@anthropic-ai/sdk');

const MAX_PDF_BYTES = 30 * 1024 * 1024; // API-Grenze 32 MB pro Anfrage
const MAX_PDF_PAGES = 600;
const MAX_TEXT_CHARS = 1_500_000;

const SYSTEM = [
  'Du bist die KI-Hilfe in „EchoWP-Texter“, einem PDF-Programm für Windows.',
  'Antworte immer auf Deutsch, klar und knapp, mit Markdown (Überschriften, Listen) wo es hilft.',
  'Beziehe dich auf das mitgeschickte Dokument und nenne Seitenzahlen, wenn du Stellen zitierst.',
  'Wenn etwas nicht im Dokument steht, sag das offen, statt zu raten.',
].join('\n');

const TASKS = {
  summary: 'Fasse das Dokument zusammen: zuerst 2–3 Sätze Kernaussage, dann die wichtigsten Punkte als Liste, am Ende Fristen, Beträge oder To-dos, falls vorhanden.',
  keypoints: 'Liste alle Fristen, Termine, Beträge, Namen und Aufgaben aus dem Dokument als Tabelle (Was | Wert | Seite).',
  simplify: 'Erkläre das Dokument in einfacher Sprache, so dass es ein Laie versteht.',
};

const STYLES = {
  besser: 'Formuliere den Text klarer und flüssiger, Inhalt unverändert.',
  formell: 'Formuliere den Text formell und höflich (Geschäftsbrief-Stil).',
  kuerzer: 'Kürze den Text auf etwa die Hälfte, ohne wichtige Inhalte zu verlieren.',
  einfach: 'Formuliere den Text in einfacher Sprache.',
  korrektur: 'Korrigiere nur Rechtschreibung, Grammatik und Zeichensetzung.',
  englisch: 'Übersetze den Text ins Englische.',
  deutsch: 'Übersetze den Text ins Deutsche.',
};

function documentBlock({ pdfBytes, pageCount, pageTexts }) {
  if (pdfBytes && pdfBytes.length <= MAX_PDF_BYTES && (pageCount || 0) <= MAX_PDF_PAGES) {
    return {
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(pdfBytes).toString('base64') },
      cache_control: { type: 'ephemeral' },
    };
  }
  let text = (pageTexts || []).map((t, i) => `--- Seite ${i + 1} ---\n${t}`).join('\n\n');
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error('Das Dokument ist zu groß für eine KI-Anfrage. Bitte vorher Seiten extrahieren.');
  }
  return { type: 'text', text: `<dokument>\n${text}\n</dokument>`, cache_control: { type: 'ephemeral' } };
}

class Ai {
  constructor(getKey, getOptions) {
    this.getKey = getKey;
    this.getOptions = getOptions;
    this.running = new Map();
  }

  client() {
    const apiKey = this.getKey();
    if (!apiKey) throw new Error('Noch kein Claude-API-Schlüssel hinterlegt (Registerkarte KI → API-Schlüssel).');
    return new Anthropic({ apiKey });
  }

  /**
   * Streamt eine Antwort. onText(delta) bekommt Textstücke.
   * req: { id, kind: 'task'|'chat'|'rewrite', task, style, text, history, doc }
   */
  async run(req, onText) {
    let client;
    try {
      client = this.client();
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const { model, effort } = this.getOptions();
    let messages;
    if (req.kind === 'rewrite') {
      const style = STYLES[req.style] || STYLES.besser;
      messages = [
        {
          role: 'user',
          content: `${style}\nGib nur den neuen Text aus, ohne Einleitung oder Erklärung.\n\n<text>\n${req.text}\n</text>`,
        },
      ];
    } else {
      const doc = documentBlock(req.doc || {});
      const first = req.kind === 'task' ? TASKS[req.task] || TASKS.summary : String(req.question || '');
      const history = Array.isArray(req.history) ? req.history : [];
      // Erste Nutzernachricht enthält das Dokument (gecacht), danach der Verlauf.
      if (history.length) {
        messages = [
          { role: 'user', content: [doc, { type: 'text', text: history[0].text }] },
          ...history.slice(1).map((h) => ({ role: h.role, content: h.text })),
          { role: 'user', content: first },
        ];
      } else {
        messages = [{ role: 'user', content: [doc, { type: 'text', text: first }] }];
      }
    }

    const controller = new AbortController();
    if (req.id) this.running.set(req.id, controller);
    try {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 64000,
          system: SYSTEM,
          output_config: { effort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          messages,
        },
        { signal: controller.signal },
      );
      stream.on('text', (t) => onText(t));
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') {
        return { ok: false, error: 'Claude hat diese Anfrage abgelehnt.' };
      }
      return {
        ok: true,
        truncated: msg.stop_reason === 'max_tokens',
        usage: { input: msg.usage?.input_tokens, output: msg.usage?.output_tokens, cached: msg.usage?.cache_read_input_tokens },
      };
    } catch (e) {
      return { ok: false, error: describeError(e) };
    } finally {
      if (req.id) this.running.delete(req.id);
    }
  }

  cancel(id) {
    this.running.get(id)?.abort();
  }

  /** Schlüssel prüfen mit einer Mini-Anfrage. */
  async test() {
    try {
      const client = this.client();
      await client.models.retrieve(this.getOptions().model);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeError(e) };
    }
  }
}

function describeError(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'Der API-Schlüssel ist ungültig.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'Der API-Schlüssel hat keine Berechtigung für dieses Modell.';
  if (e instanceof Anthropic.NotFoundError) return 'Modell nicht gefunden – bitte in den Einstellungen prüfen.';
  if (e instanceof Anthropic.RateLimitError) return 'Zu viele Anfragen – bitte kurz warten.';
  if (e instanceof Anthropic.BadRequestError) return `Anfrage abgelehnt: ${e.message}`;
  if (e instanceof Anthropic.APIUserAbortError) return 'Abgebrochen.';
  if (e instanceof Anthropic.APIConnectionError) return 'Keine Verbindung zur Claude API (Internet prüfen).';
  if (e instanceof Anthropic.APIError) return `Fehler der Claude API (${e.status}): ${e.message}`;
  return e?.message || String(e);
}

module.exports = { Ai, documentBlock, STYLES, TASKS };
