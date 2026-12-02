import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:echowp_texter/ai.dart';
import 'package:echowp_texter/store.dart';
import 'package:echowp_texter/updater.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

String sse(List<Map<String, dynamic>> events) => events.map((e) => 'event: ${e['type']}\ndata: ${jsonEncode(e)}\n\n').join();

void main() {
  group('KI-Anfrage', () {
    test('kleines PDF geht ganz als Dokument mit', () {
      final b = documentBlock(pdf: Uint8List.fromList([1, 2, 3]), pageCount: 2);
      expect(b['type'], 'document');
      expect(b['source']['media_type'], 'application/pdf');
      expect(b['source']['data'], base64Encode([1, 2, 3]));
    });

    test('zu großes PDF: nur Text mit Seitenzahlen', () {
      final b = documentBlock(pdf: Uint8List(10), pageCount: 700, pageTexts: ['Erste', 'Zweite']);
      expect(b['type'], 'text');
      expect(b['text'], contains('--- Seite 2 ---\nZweite'));
      expect(() => documentBlock(pageCount: 900, pageTexts: ['x' * (maxTextChars + 1)]), throwsA(isA<AiException>()));
    });

    test('Anfrage: Modell, Rückfall, Gründlichkeit und Verlauf', () {
      final doc = documentBlock(pdf: Uint8List(1), pageCount: 1);
      final first = buildRequest(doc: doc, history: [], prompt: tasks['summary']!, model: 'claude-opus-5-5', effort: 'high');
      expect(first['model'], 'claude-opus-5-5');
      expect(first['fallbacks'], 'default');
      expect(first['output_config'], {'effort': 'high'});
      expect(first['stream'], true);
      expect((first['messages'] as List).single['content'][0], doc);

      final next = buildRequest(
        doc: doc,
        history: [Turn('user', 'Frage 1'), Turn('assistant', 'Antwort 1')],
        prompt: 'Frage 2',
        model: 'm',
        effort: 'low',
      );
      final msgs = next['messages'] as List;
      expect(msgs.length, 3);
      expect(msgs[0]['content'][1]['text'], 'Frage 1');
      expect(msgs[1], {'role': 'assistant', 'content': 'Antwort 1'});
      expect(msgs[2], {'role': 'user', 'content': 'Frage 2'});
    });

    test('Antwortstrom wird zusammengesetzt, Kürzung erkannt', () async {
      final body = sse([
        {'type': 'message_start', 'message': {}},
        {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': 'Hallo '}},
        {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': 'Jan'}},
        {'type': 'message_delta', 'delta': {'stop_reason': 'max_tokens'}},
        {'type': 'message_stop'},
      ]);
      late http.BaseRequest sent;
      final client = MockClient.streaming((req, _) async {
        sent = req;
        return http.StreamedResponse(Stream.value(utf8.encode(body)), 200);
      });
      final out = StringBuffer();
      final res = await Ai(client: client).ask(apiKey: 'sk-ant-test', request: {'x': 1}, onText: out.write);
      expect(out.toString(), 'Hallo Jan');
      expect(res.truncated, true);
      expect(sent.headers['x-api-key'], 'sk-ant-test');
      expect(sent.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
      expect(sent.url.toString(), apiUrl);
    });

    test('Fehler werden auf Deutsch gemeldet', () async {
      final client = MockClient((_) async => http.Response('{"error":{"message":"invalid x-api-key"}}', 401));
      await expectLater(
        Ai(client: client).ask(apiKey: 'sk-ant-x', request: {}, onText: (_) {}),
        throwsA(isA<AiException>().having((e) => e.message, 'message', 'Der API-Schlüssel ist ungültig.')),
      );
      await expectLater(Ai(client: client).ask(apiKey: '', request: {}, onText: (_) {}), throwsA(isA<AiException>()));
      expect(describeError(400, '{"error":{"message":"zu lang"}}'), 'Anfrage abgelehnt: zu lang');
      expect(describeError(500, 'kaputt'), 'Fehler der Claude API (500)');
    });
  });

  group('Update-Hinweis', () {
    test('Versionen vergleichen', () {
      expect(isNewer('1.0.1', '1.0.0'), true);
      expect(isNewer('v1.1', '1.0.9'), true);
      expect(isNewer('1.0.0', '1.0.0'), false);
      expect(isNewer('0.9.9', '1.0.0'), false);
      expect(isNewer('android-1', '1.0.0'), false);
    });

    Map<String, dynamic> release(String tag, List<String> assets) => {
          'tag_name': tag,
          'assets': [
            for (final a in assets) {'name': a, 'browser_download_url': 'https://github.com/EchoWP-Design/echowp-texter/releases/download/$tag/$a'},
          ],
        };

    test('neue Version mit APK wird gemeldet', () async {
      final c = MockClient((_) async => http.Response(jsonEncode(release('v1.2.0', ['EchoWP-Texter-Setup.exe', 'EchoWP-Texter.apk'])), 200));
      final u = await checkForUpdate(client: c, current: '1.0.0');
      expect(u?.version, '1.2.0');
      expect(u?.url, endsWith('/EchoWP-Texter.apk'));
    });

    test('ohne APK, gleiche Version oder Netzfehler: kein Hinweis', () async {
      final noApk = MockClient((_) async => http.Response(jsonEncode(release('v2.0.0', ['EchoWP-Texter-Setup.exe'])), 200));
      expect(await checkForUpdate(client: noApk, current: '1.0.0'), isNull);
      final same = MockClient((_) async => http.Response(jsonEncode(release('v1.0.0', ['EchoWP-Texter.apk'])), 200));
      expect(await checkForUpdate(client: same, current: '1.0.0'), isNull);
      final down = MockClient((_) async => throw const SocketException('offline'));
      expect(await checkForUpdate(client: down, current: '1.0.0'), isNull);
    });

    test('passende APK je Prozessortyp, Build-Tag, Fehler verständlich', () async {
      expect(apkFor(dartVersion: '3.10.0 (stable) on "android_arm64"'), 'EchoWP-Texter.apk');
      expect(apkFor(dartVersion: '3.10.0 (stable) on "android_arm"'), 'EchoWP-Texter-alte-Geraete-32bit.apk');
      final c = MockClient((_) async => http.Response(
          jsonEncode(release('v1.3.0-build-80', ['EchoWP-Texter.apk', 'EchoWP-Texter-alte-Geraete-32bit.apk'])), 200));
      final u = await fetchUpdate(client: c, current: '1.2.0', apkName: 'EchoWP-Texter-alte-Geraete-32bit.apk');
      expect(u?.version, '1.3.0');
      expect(u?.url, endsWith('/EchoWP-Texter-alte-Geraete-32bit.apk'));
      final limited = MockClient((_) async => http.Response('{}', 403));
      expect(() => fetchUpdate(client: limited, current: '1.0.0'), throwsA(isA<UpdateException>()));
      final down = MockClient((_) async => throw const SocketException('offline'));
      expect(
          () => fetchUpdate(client: down, current: '1.0.0'),
          throwsA(isA<UpdateException>().having((e) => e.message, 'message', contains('Internetverbindung'))));
    });

    test('App-Version stimmt mit pubspec.yaml überein', () {
      final pub = File('pubspec.yaml').readAsStringSync();
      expect(RegExp(r'^version: ([0-9.]+)\+', multiLine: true).firstMatch(pub)!.group(1), appVersion);
    });
  });

  group('Ablage', () {
    late Directory tmp;
    late Store store;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      FlutterSecureStorage.setMockInitialValues({});
      tmp = await Directory.systemTemp.createTemp('texter');
      store = Store(await SharedPreferences.getInstance(), const FlutterSecureStorage(), tmp);
    });
    tearDown(() => tmp.delete(recursive: true));

    test('sichere Dateinamen', () {
      expect(safeName('a/b:c.pdf'), 'a_b_c.pdf');
      expect(safeName('Brief'), 'Brief.pdf');
      expect(safeName(''), 'Dokument.pdf');
      expect(safeName('x' * 300).length, lessThanOrEqualTo(120));
    });

    test('zuletzt geöffnet: neueste oben, höchstens $maxRecent, alte Kopien gelöscht', () async {
      final paths = <String>[];
      for (var i = 0; i < maxRecent + 2; i++) {
        paths.add(await store.remember('Datei $i.pdf', Uint8List.fromList([i])));
      }
      final r = store.recent();
      expect(r.length, maxRecent);
      expect(r.first.name, 'Datei ${maxRecent + 1}.pdf');
      expect(File(paths.first).existsSync(), false);
      await store.touch(r.last.path, r.last.name);
      expect(store.recent().first.path, r.last.path);
      await store.forget(r.first.path);
      expect(store.recent().any((x) => x.path == r.first.path), false);
      expect(File(r.first.path).existsSync(), false);
    });

    test('API-Schlüssel und Einstellungen', () async {
      expect(await store.apiKey(), '');
      await store.setApiKey('  sk-ant-abc  ');
      expect(await store.apiKey(), 'sk-ant-abc');
      await store.setApiKey('');
      expect(await store.apiKey(), '');
      expect(store.model, 'claude-opus-5-5');
      store.model = 'unbekannt';
      expect(store.model, 'claude-opus-5-5');
      store.effort = 'high';
      expect(store.effort, 'high');
    });
  });
}
