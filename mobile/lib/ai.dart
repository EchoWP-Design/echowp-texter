// KI-Hilfe über die Claude API (HTTP, gestreamt). Inhalte wie in der Windows-Version (src/main/ai.cjs).
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

const apiUrl = 'https://api.anthropic.com/v1/messages';
const maxPdfBytes = 30 * 1024 * 1024; // API-Grenze 32 MB pro Anfrage
const maxPdfPages = 600;
const maxTextChars = 1500000;

const system = 'Du bist die KI-Hilfe in „EchoWP-Texter“, einem PDF-Programm für Android.\n'
    'Antworte immer auf Deutsch, klar und knapp, mit Markdown (Überschriften, Listen) wo es hilft.\n'
    'Beziehe dich auf das mitgeschickte Dokument und nenne Seitenzahlen, wenn du Stellen zitierst.\n'
    'Wenn etwas nicht im Dokument steht, sag das offen, statt zu raten.';

const tasks = {
  'summary': 'Fasse das Dokument zusammen: zuerst 2–3 Sätze Kernaussage, dann die wichtigsten Punkte als Liste, am Ende Fristen, Beträge oder To-dos, falls vorhanden.',
  'keypoints': 'Liste alle Fristen, Termine, Beträge, Namen und Aufgaben aus dem Dokument als Tabelle (Was | Wert | Seite).',
  'simplify': 'Erkläre das Dokument in einfacher Sprache, so dass es ein Laie versteht.',
};

const taskLabels = {
  'summary': 'Zusammenfassen',
  'keypoints': 'Fristen & Beträge',
  'simplify': 'Einfach erklärt',
};

class AiException implements Exception {
  AiException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Eine Nachricht im Verlauf (role: user | assistant).
class Turn {
  Turn(this.role, this.text);
  final String role;
  String text;
}

/// Das Dokument als API-Block: ganzes PDF, bei sehr großen Dateien nur der Text.
Map<String, dynamic> documentBlock({Uint8List? pdf, int pageCount = 0, List<String>? pageTexts}) {
  if (pdf != null && pdf.length <= maxPdfBytes && pageCount <= maxPdfPages) {
    return {
      'type': 'document',
      'source': {'type': 'base64', 'media_type': 'application/pdf', 'data': base64Encode(pdf)},
      'cache_control': {'type': 'ephemeral'},
    };
  }
  final texts = pageTexts ?? const [];
  final b = StringBuffer();
  for (var i = 0; i < texts.length; i++) {
    if (i > 0) b.write('\n\n');
    b.write('--- Seite ${i + 1} ---\n${texts[i]}');
  }
  if (b.length > maxTextChars) {
    throw AiException('Das Dokument ist zu groß für eine KI-Anfrage.');
  }
  return {'type': 'text', 'text': '<dokument>\n$b\n</dokument>', 'cache_control': {'type': 'ephemeral'}};
}

/// Anfrage-Inhalt. Die erste Nutzernachricht enthält das Dokument (gecacht), danach der Verlauf.
Map<String, dynamic> buildRequest({
  required Map<String, dynamic> doc,
  required List<Turn> history,
  required String prompt,
  required String model,
  required String effort,
}) {
  final List<Map<String, dynamic>> messages;
  if (history.isEmpty) {
    messages = [
      {
        'role': 'user',
        'content': [doc, {'type': 'text', 'text': prompt}],
      },
    ];
  } else {
    messages = [
      {
        'role': 'user',
        'content': [doc, {'type': 'text', 'text': history.first.text}],
      },
      for (final t in history.skip(1)) {'role': t.role, 'content': t.text},
      {'role': 'user', 'content': prompt},
    ];
  }
  return {
    'model': model,
    'max_tokens': 64000,
    'stream': true,
    'system': system,
    'output_config': {'effort': effort},
    'fallbacks': 'default',
    'messages': messages,
  };
}

/// Fehlertext auf Deutsch zu einer HTTP-Antwort der API.
String describeError(int status, String body) {
  String msg = '';
  try {
    msg = (jsonDecode(body)['error']?['message'] ?? '').toString();
  } catch (_) {}
  switch (status) {
    case 401:
      return 'Der API-Schlüssel ist ungültig.';
    case 403:
      return 'Der API-Schlüssel hat keine Berechtigung für dieses Modell.';
    case 404:
      return 'Modell nicht gefunden – bitte in den Einstellungen prüfen.';
    case 413:
      return 'Das Dokument ist zu groß für eine KI-Anfrage.';
    case 429:
      return 'Zu viele Anfragen – bitte kurz warten.';
    case 400:
      return 'Anfrage abgelehnt: $msg';
    case 529:
      return 'Die Claude API ist gerade überlastet – bitte gleich noch einmal versuchen.';
  }
  return 'Fehler der Claude API ($status)${msg.isEmpty ? '' : ': $msg'}';
}

/// Ergebnis einer Anfrage.
class AiResult {
  AiResult({this.truncated = false, this.refused = false});
  final bool truncated;
  final bool refused;
}

/// Liest den SSE-Strom der API: liefert Textstücke an [onText], am Ende das Ergebnis.
Future<AiResult> readStream(Stream<String> lines, void Function(String) onText) async {
  String? stop;
  await for (final line in lines) {
    if (!line.startsWith('data:')) continue;
    final data = line.substring(5).trim();
    if (data.isEmpty) continue;
    final Map<String, dynamic> ev;
    try {
      ev = jsonDecode(data) as Map<String, dynamic>;
    } catch (_) {
      continue;
    }
    switch (ev['type']) {
      case 'content_block_delta':
        final d = ev['delta'];
        if (d is Map && d['type'] == 'text_delta') onText((d['text'] ?? '').toString());
      case 'message_delta':
        stop = (ev['delta']?['stop_reason'] ?? stop)?.toString();
      case 'error':
        throw AiException('Fehler der Claude API: ${ev['error']?['message'] ?? 'unbekannt'}');
    }
  }
  return AiResult(truncated: stop == 'max_tokens', refused: stop == 'refusal');
}

class Ai {
  Ai({http.Client? client}) : _client = client ?? http.Client();
  final http.Client _client;

  Future<AiResult> ask({
    required String apiKey,
    required Map<String, dynamic> request,
    required void Function(String) onText,
  }) async {
    if (apiKey.isEmpty) throw AiException('Noch kein Claude-API-Schlüssel hinterlegt (Einstellungen).');
    final req = http.Request('POST', Uri.parse(apiUrl))
      ..headers.addAll({
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
      })
      ..body = jsonEncode(request);
    final http.StreamedResponse res;
    try {
      res = await _client.send(req).timeout(const Duration(seconds: 90));
    } on TimeoutException {
      throw AiException('Keine Antwort von der Claude API (Zeitüberschreitung).');
    } catch (_) {
      throw AiException('Keine Verbindung zur Claude API (Internet prüfen).');
    }
    if (res.statusCode != 200) {
      final body = await res.stream.bytesToString();
      throw AiException(describeError(res.statusCode, body));
    }
    final lines = res.stream.transform(utf8.decoder).transform(const LineSplitter());
    return readStream(lines, onText);
  }
}
