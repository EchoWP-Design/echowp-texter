import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:echowp_texter/ai.dart';
import 'package:echowp_texter/ai_sheet.dart';
import 'package:echowp_texter/main.dart';
import 'package:echowp_texter/settings.dart';
import 'package:echowp_texter/store.dart';
import 'package:echowp_texter/updater.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late Directory tmp;
  late Store store;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    tmp = Directory.systemTemp.createTempSync('texter');
    store = Store(await SharedPreferences.getInstance(), const FlutterSecureStorage(), tmp);
  });
  tearDown(() => tmp.deleteSync(recursive: true));

  void phone(WidgetTester t) {
    t.view.physicalSize = const Size(1080, 2200);
    t.view.devicePixelRatio = 2.75;
    addTearDown(t.view.reset);
  }

  testWidgets('Startseite ohne Dateien: Hinweis und Öffnen-Knopf', (t) async {
    phone(t);
    await t.pumpWidget(TexterApp(store: store, checkUpdates: false));
    await t.pumpAndSettle();
    expect(find.text('EchoWP-Texter'), findsOneWidget);
    expect(find.text('PDF öffnen'), findsOneWidget);
    expect(find.textContaining('Öffnen mit'), findsOneWidget);
  });

  testWidgets('Startseite listet zuletzt geöffnete Dateien, Entfernen wirkt', (t) async {
    phone(t);
    await t.runAsync(() async {
      await store.remember('Mietvertrag.pdf', Uint8List.fromList([1]));
      await store.remember('Rechnung März.pdf', Uint8List.fromList([2]));
    });
    await t.pumpWidget(TexterApp(store: store, checkUpdates: false));
    await t.pumpAndSettle();
    expect(find.text('Zuletzt geöffnet'), findsOneWidget);
    expect(find.text('Rechnung März.pdf'), findsOneWidget);
    expect(find.text('Mietvertrag.pdf'), findsOneWidget);
    await t.runAsync(() async {
      await t.tap(find.byTooltip('Aus der Liste entfernen').first);
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await t.pumpAndSettle();
    expect(find.text('Rechnung März.pdf'), findsNothing);
    expect(find.text('Mietvertrag.pdf'), findsOneWidget);
  });

  testWidgets('Einstellungen: Schlüssel prüfen und speichern, Modell wählen', (t) async {
    phone(t);
    await t.pumpWidget(MaterialApp(home: SettingsScreen(store: store)));
    await t.pumpAndSettle();
    expect(find.text('Noch kein Schlüssel gespeichert.'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'falsch');
    await t.tap(find.text('Speichern'));
    await t.pump();
    expect(find.textContaining('sieht nicht nach'), findsOneWidget);
    expect(await store.apiKey(), '');
    await t.enterText(find.byType(TextField), 'sk-ant-geheim');
    await t.tap(find.text('Speichern'));
    await t.pumpAndSettle();
    expect(await store.apiKey(), 'sk-ant-geheim');
    expect(find.textContaining('Ein Schlüssel ist gespeichert'), findsOneWidget);
    expect(find.text('sk-ant-geheim'), findsNothing);
    await t.tap(find.text(models['claude-opus-5-5']!));
    await t.pumpAndSettle();
    await t.tap(find.text(models['claude-sonnet-5-5']!).last);
    await t.pumpAndSettle();
    expect(store.model, 'claude-sonnet-5-5');
  });

  testWidgets('KI-Hilfe: ohne Schlüssel Hinweis, mit Schlüssel Antwort als Text', (t) async {
    phone(t);
    Map<String, dynamic>? sent;
    final client = MockClient.streaming((req, body) async {
      sent = jsonDecode(await body.bytesToString()) as Map<String, dynamic>;
      final ev = [
        {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': '## Kernaussage\n- Miete **850 €**\n'}},
        {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}},
      ];
      return http.StreamedResponse(Stream.value(utf8.encode(ev.map((e) => 'data: ${jsonEncode(e)}\n\n').join())), 200);
    });
    final chat = <Turn>[];
    Widget sheet() => MaterialApp(
          home: Scaffold(
            body: AiSheet(
              store: store,
              ai: Ai(client: client),
              chat: chat,
              document: () async => documentBlock(pdf: Uint8List.fromList([37, 80, 68, 70]), pageCount: 1),
            ),
          ),
        );
    await t.pumpWidget(sheet());
    await t.pumpAndSettle();
    expect(find.text('Schlüssel eingeben'), findsOneWidget);

    await t.runAsync(() => store.setApiKey('sk-ant-test'));
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(sheet());
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await t.pumpAndSettle();
    expect(find.text('Zusammenfassen'), findsOneWidget);
    await t.runAsync(() async {
      await t.tap(find.text('Zusammenfassen'));
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    await t.pumpAndSettle();
    expect(find.text('Kernaussage'), findsOneWidget);
    expect(find.textContaining('850 €', findRichText: true), findsOneWidget);
    expect(sent!['model'], 'claude-opus-5-5');
    expect(sent!['messages'][0]['content'][1]['text'], tasks['summary']);
    expect(chat.length, 2);
  });

  testWidgets('Markdown: Überschrift, Liste, fett', (t) async {
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: MarkdownText('# Titel\n1. Erstens\n- **Wichtig** und normal\n|---|---|'))));
    expect(find.text('Titel'), findsOneWidget);
    expect(find.text('1.'), findsOneWidget);
    expect(find.text('•'), findsOneWidget);
    expect(find.textContaining('---'), findsNothing);
  });

  group('Version und Updates (wie EchoWP-Mail)', () {
    Map<String, dynamic> rel(String tag) => {
          'tag_name': tag,
          'body': 'Neu: Laufband',
          'assets': [
            for (final a in ['EchoWP-Texter.apk', 'EchoWP-Texter-alte-Geraete-32bit.apk', 'EchoWP-Texter-Setup.exe'])
              {'name': a, 'browser_download_url': 'https://github.com/EchoWP-Design/echowp-texter/releases/download/$tag/$a'},
          ],
        };

    testWidgets('Versionsnummer gut sichtbar in der Kopfleiste', (t) async {
      phone(t);
      await t.pumpWidget(TexterApp(store: store, checkUpdates: false));
      await t.pumpAndSettle();
      expect(find.byKey(const ValueKey('version-chip')), findsOneWidget);
      expect(find.text('v$appVersion'), findsOneWidget);
      expect(find.byKey(const ValueKey('update-ticker')), findsNothing);
    });

    testWidgets('Laufband: Antippen lädt die APK im Browser, ✕ blendet bis zur nächsten Version aus', (t) async {
      phone(t);
      final opened = <String>[];
      final c = UpdateController(
        store: store,
        client: MockClient((_) async => http.Response(jsonEncode(rel('v9.9.9')), 200)),
        opener: (u) async {
          opened.add(u);
          return true;
        },
      );
      await t.runAsync(() => c.check());
      await t.pumpWidget(TexterApp(store: store, checkUpdates: false, updates: c));
      await t.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const ValueKey('update-ticker')), findsOneWidget);
      expect(find.byWidgetPredicate((w) => w is Marquee && w.text.contains('Update verfügbar: Version 9.9.9')), findsOneWidget);

      await t.tap(find.byKey(const ValueKey('update-ticker-tap')));
      await t.pump(const Duration(milliseconds: 100));
      expect(opened.single, endsWith('/v9.9.9/EchoWP-Texter.apk'));
      expect(find.textContaining('Download läuft im Browser'), findsOneWidget);

      await t.tap(find.byKey(const ValueKey('update-ticker-close')));
      await t.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const ValueKey('update-ticker')), findsNothing);
      expect(store.skippedVersion, '9.9.9');

      // Laufband und Laufschrift sauber beenden
      await t.pumpWidget(const SizedBox());
      c.dispose();
    });

    testWidgets('Einstellungen: Version, „Nach Updates suchen“, Fehler verständlich', (t) async {
      phone(t);
      var online = false;
      final c = UpdateController(
        store: store,
        client: MockClient((_) async {
          if (!online) throw const SocketException('offline');
          return http.Response(jsonEncode(rel('v9.9.9')), 200);
        }),
        opener: (_) async => true,
      );
      await t.pumpWidget(MaterialApp(home: SettingsScreen(store: store, updates: c)));
      await t.pumpAndSettle();
      expect(find.text('EchoWP-Texter $appVersion'), findsOneWidget);
      await t.ensureVisible(find.byKey(const ValueKey('settings-update')));
      await t.pumpAndSettle();
      expect(find.text('Installiert: Version $appVersion'), findsOneWidget);

      await t.ensureVisible(find.byKey(const ValueKey('update-check')));
      await t.pumpAndSettle();
      await t.runAsync(() async {
        await t.tap(find.byKey(const ValueKey('update-check')));
        await Future<void>.delayed(const Duration(milliseconds: 50));
      });
      await t.pumpAndSettle();
      expect(find.textContaining('Keine Internetverbindung'), findsOneWidget);

      online = true;
      await t.ensureVisible(find.byKey(const ValueKey('update-check')));
      await t.pumpAndSettle();
      await t.runAsync(() async {
        await t.tap(find.byKey(const ValueKey('update-check')));
        await Future<void>.delayed(const Duration(milliseconds: 50));
      });
      await t.pumpAndSettle();
      expect(find.text('Update verfügbar: Version 9.9.9'), findsOneWidget);
      expect(find.byKey(const ValueKey('update-install')), findsOneWidget);
      c.dispose();
    });
  });
}
