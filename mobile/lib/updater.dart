// Hinweis auf neue Versionen (nur Hinweis, Installation macht der Nutzer selbst).
import 'dart:convert';

import 'package:http/http.dart' as http;

const appVersion = '1.0.1';
const releasesApi = 'https://api.github.com/repos/EchoWP-Design/echowp-texter/releases/latest';
const releasePage = 'https://github.com/EchoWP-Design/echowp-texter/releases/latest';

List<int>? parseVersion(String v) {
  final m = RegExp(r'^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?').firstMatch(v.trim());
  if (m == null) return null;
  return [for (var i = 1; i <= 3; i++) int.parse(m.group(i) ?? '0')];
}

bool isNewer(String remote, String local) {
  final a = parseVersion(remote), b = parseVersion(local);
  if (a == null || b == null) return false;
  for (var i = 0; i < 3; i++) {
    if (a[i] != b[i]) return a[i] > b[i];
  }
  return false;
}

class UpdateInfo {
  UpdateInfo(this.version, this.url);
  final String version;
  final String url;
}

/// Neue Version mit Android-APK? Sonst null (auch bei Netzfehlern).
Future<UpdateInfo?> checkForUpdate({http.Client? client, String current = appVersion}) async {
  final c = client ?? http.Client();
  try {
    final res = await c
        .get(Uri.parse(releasesApi), headers: {'accept': 'application/vnd.github+json'})
        .timeout(const Duration(seconds: 15));
    if (res.statusCode != 200) return null;
    final rel = jsonDecode(res.body) as Map<String, dynamic>;
    if (rel['draft'] == true || rel['prerelease'] == true) return null;
    final version = (rel['tag_name'] ?? '').toString().replaceFirst(RegExp('^v', caseSensitive: false), '');
    if (!isNewer(version, current)) return null;
    final assets = (rel['assets'] as List?) ?? const [];
    final apk = assets.cast<Map>().where((a) => a['name'] == 'EchoWP-Texter.apk').firstOrNull;
    if (apk == null) return null;
    final url = (apk['browser_download_url'] ?? '').toString();
    if (!url.startsWith('https://github.com/')) return null;
    return UpdateInfo(version, url);
  } catch (_) {
    return null;
  } finally {
    if (client == null) c.close();
  }
}
