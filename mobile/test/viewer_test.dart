// Anzeige mit echtem PDFium (wird beim ersten Lauf von pdfrx heruntergeladen).
import 'dart:io';

import 'package:echowp_texter/ai.dart';
import 'package:echowp_texter/store.dart';
import 'package:echowp_texter/viewer.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUpAll(() async {
    await pdfrxInitialize();
  });

  testWidgets('PDF anzeigen: Seitenzahl, Inhaltsverzeichnis, Suche', (t) async {
    t.view.physicalSize = const Size(1080, 2200);
    t.view.devicePixelRatio = 2.75;
    addTearDown(t.view.reset);
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final tmp = Directory.systemTemp.createTempSync('texter');
    addTearDown(() => tmp.deleteSync(recursive: true));
    final store = Store(await SharedPreferences.getInstance(), const FlutterSecureStorage(), tmp);
    final file = File('test/fixtures/beispiel.pdf');
    final bytes = file.readAsBytesSync();

    await t.pumpWidget(MaterialApp(
      home: ViewerScreen(path: file.path, name: 'beispiel.pdf', bytes: bytes, store: store, ai: Ai()),
    ));
    Future<void> settle() async {
      for (var i = 0; i < 40; i++) {
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
        await t.pump(const Duration(milliseconds: 50));
      }
    }

    await settle();
    expect(find.text('Seite 1 von 2'), findsOneWidget);

    await t.tap(find.byTooltip('Inhaltsverzeichnis'));
    await settle();
    expect(find.text('Vertrag'), findsOneWidget);
    expect(find.text('Kaution'), findsOneWidget);
    await t.tap(find.text('Kaution'));
    await settle();

    await t.tap(find.byTooltip('Suchen'));
    await settle();
    await t.enterText(find.byType(TextField), 'Miete');
    await settle();
    expect(find.text('1/3'), findsOneWidget);
    await t.tap(find.byTooltip('Nächster Treffer'));
    await settle();
    expect(find.text('2/3'), findsOneWidget);

    await t.pumpWidget(const SizedBox());
    await settle();
  });
}
