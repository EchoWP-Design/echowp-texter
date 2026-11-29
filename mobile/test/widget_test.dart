import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:echowp_texter/ai.dart';
import 'package:echowp_texter/ai_sheet.dart';
import 'package:echowp_texter/main.dart';
import 'package:echowp_texter/settings.dart';
import 'package:echowp_texter/store.dart';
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
}
