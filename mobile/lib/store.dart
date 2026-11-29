// Einstellungen, zuletzt geöffnete Dateien und der API-Schlüssel (verschlüsselt im Android-Keystore).
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

const models = {
  'claude-opus-5-5': 'Claude Opus 5.5 (beste Qualität)',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5 (schneller, günstiger)',
};
const efforts = {'low': 'Niedrig (schnell)', 'medium': 'Mittel', 'high': 'Hoch (gründlich)'};
const maxRecent = 12;

class RecentFile {
  RecentFile(this.path, this.name, this.opened);
  final String path;
  final String name;
  final DateTime opened;

  String encode() => '${opened.millisecondsSinceEpoch}|$name|$path';
  static RecentFile? decode(String s) {
    final p = s.split('|');
    if (p.length < 3) return null;
    final t = int.tryParse(p[0]);
    if (t == null) return null;
    return RecentFile(p.sublist(2).join('|'), p[1], DateTime.fromMillisecondsSinceEpoch(t));
  }
}

/// Dateiname, der auf dem Gerät gefahrlos verwendet werden kann.
String safeName(String name) {
  var n = name.replaceAll(RegExp(r'[\\/:*?"<>|\x00-\x1f]'), '_').trim();
  if (n.isEmpty) n = 'Dokument.pdf';
  if (!n.toLowerCase().endsWith('.pdf')) n = '$n.pdf';
  return n.length > 120 ? '${n.substring(0, 116)}.pdf' : n;
}

class Store {
  Store(this.prefs, this.secure, this.dir);
  final SharedPreferences prefs;
  final FlutterSecureStorage secure;

  /// Ordner, in dem geöffnete Dokumente für „Zuletzt geöffnet“ liegen.
  final Directory dir;

  static Future<Store> open() async {
    final prefs = await SharedPreferences.getInstance();
    final base = await getApplicationSupportDirectory();
    final dir = Directory('${base.path}/dokumente');
    await dir.create(recursive: true);
    return Store(prefs, const FlutterSecureStorage(), dir);
  }

  String get model => models.containsKey(prefs.getString('model')) ? prefs.getString('model')! : models.keys.first;
  set model(String v) => prefs.setString('model', v);
  String get effort => efforts.containsKey(prefs.getString('effort')) ? prefs.getString('effort')! : 'medium';
  set effort(String v) => prefs.setString('effort', v);
  bool get updateCheck => prefs.getBool('updateCheck') ?? true;
  set updateCheck(bool v) => prefs.setBool('updateCheck', v);
  String get skippedVersion => prefs.getString('skippedVersion') ?? '';
  set skippedVersion(String v) => prefs.setString('skippedVersion', v);

  Future<String> apiKey() async => (await secure.read(key: 'apiKey')) ?? '';
  Future<void> setApiKey(String key) async {
    final k = key.trim();
    if (k.isEmpty) {
      await secure.delete(key: 'apiKey');
    } else {
      await secure.write(key: 'apiKey', value: k);
    }
  }

  List<RecentFile> recent() => (prefs.getStringList('recent') ?? const [])
      .map(RecentFile.decode)
      .whereType<RecentFile>()
      .where((r) => File(r.path).existsSync())
      .toList();

  /// Dokument in den App-Ordner übernehmen und oben in die Liste setzen. Liefert den Pfad.
  Future<String> remember(String name, Uint8List bytes) async {
    final n = safeName(name);
    final f = File('${dir.path}/$n');
    await f.writeAsBytes(bytes, flush: true);
    await touch(f.path, n);
    return f.path;
  }

  Future<void> touch(String path, String name) async {
    final list = [RecentFile(path, name, DateTime.now()), ...recent().where((r) => r.path != path)];
    for (final old in list.skip(maxRecent)) {
      if (old.path.startsWith(dir.path)) {
        try {
          await File(old.path).delete();
        } catch (_) {}
      }
    }
    await prefs.setStringList('recent', list.take(maxRecent).map((r) => r.encode()).toList());
  }

  Future<void> forget(String path) async {
    await prefs.setStringList('recent', recent().where((r) => r.path != path).map((r) => r.encode()).toList());
    if (path.startsWith(dir.path)) {
      try {
        await File(path).delete();
      } catch (_) {}
    }
  }
}
