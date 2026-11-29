// Verbindung zu Android: PDFs aus anderen Apps („Öffnen mit“, „Teilen“) und Links öffnen.
import 'package:flutter/services.dart';

class IncomingFile {
  IncomingFile(this.name, this.bytes);
  final String name;
  final Uint8List bytes;
}

class AndroidBridge {
  static const channel = MethodChannel('echowp/intent');

  static IncomingFile? _parse(Object? v) {
    if (v is! Map) return null;
    final bytes = v['bytes'];
    if (bytes is! Uint8List) {
      final err = v['error'];
      if (err != null) throw PlatformException(code: 'read', message: err.toString());
      return null;
    }
    return IncomingFile((v['name'] ?? 'Dokument.pdf').toString(), bytes);
  }

  /// Datei, mit der die App gestartet wurde.
  static Future<IncomingFile?> initialFile() async {
    try {
      return _parse(await channel.invokeMethod<Object?>('initial'));
    } on MissingPluginException {
      return null;
    }
  }

  /// Dateien, die bei laufender App ankommen.
  static void listen(void Function(IncomingFile?, String? error) onFile) {
    channel.setMethodCallHandler((call) async {
      if (call.method != 'opened') return;
      try {
        onFile(_parse(call.arguments), null);
      } on PlatformException catch (e) {
        onFile(null, e.message);
      }
    });
  }

  static Future<bool> openUrl(String url) async {
    if (!url.startsWith('https://')) return false;
    try {
      return await channel.invokeMethod<bool>('openUrl', url) ?? false;
    } on MissingPluginException {
      return false;
    }
  }
}
