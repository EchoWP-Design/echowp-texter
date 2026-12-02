// Updates wie bei EchoWP-Mail: GitHub-Releases prüfen, gelbes Laufband oben auf allen Bildschirmen,
// Antippen lädt die passende APK über den Browser (die App selbst darf bewusst nicht installieren:
// mit der Berechtigung „Andere Apps installieren“ stuft Play Protect sie als schädlich ein).
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import 'platform.dart';
import 'store.dart';

/// Version dieser App – muss zu `version:` in pubspec.yaml passen (Test prüft das).
/// Beim Release setzt die CI beides aus dem Tag.
const appVersion = '1.2.0';

/// Build-Nummer (GitHub-Lauf), wird beim Bauen per `--dart-define=TEXTER_BUILD=…` gesetzt.
const appBuild = int.fromEnvironment('TEXTER_BUILD');

/// Anzeige, z. B. „1.2.0 (Build 57)“.
String get versionLabel => appBuild > 0 ? '$appVersion (Build $appBuild)' : appVersion;

const releasesApi = 'https://api.github.com/repos/EchoWP-Design/echowp-texter/releases/latest';
const releasePage = 'https://github.com/EchoWP-Design/echowp-texter/releases/latest';
const _downloadPrefix = 'https://github.com/EchoWP-Design/echowp-texter/releases/download/';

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

/// Passende APK für dieses Gerät. [dartVersion] nur für Tests.
/// `Platform.version` endet z. B. mit `on "android_arm64"` bzw. `on "android_arm"`.
String apkFor({String? dartVersion}) {
  final v = dartVersion ?? Platform.version;
  if (v.contains('android_arm"') || v.contains('android_arm ')) return 'EchoWP-Texter-alte-Geraete-32bit.apk';
  return 'EchoWP-Texter.apk';
}

class UpdateException implements Exception {
  UpdateException(this.message);
  final String message;
  @override
  String toString() => message;
}

class UpdateInfo {
  UpdateInfo(this.version, this.url, {this.notes = ''});
  final String version;

  /// Download der APK für dieses Gerät.
  final String url;
  final String notes;
}

/// Neueste Version von GitHub. null = kein Release oder nicht neuer bzw. ohne passende APK.
/// Wirft [UpdateException] bei Netz- oder Serverfehlern.
Future<UpdateInfo?> fetchUpdate({http.Client? client, String current = appVersion, String? apkName}) async {
  final c = client ?? http.Client();
  try {
    final res = await c.get(Uri.parse(releasesApi), headers: {
      'accept': 'application/vnd.github+json',
      'user-agent': 'EchoWP-Texter/$appVersion',
    }).timeout(const Duration(seconds: 15));
    if (res.statusCode == 404) return null;
    if (res.statusCode == 403 || res.statusCode == 429) {
      throw UpdateException('GitHub lässt gerade keine Abfrage zu – später erneut versuchen.');
    }
    if (res.statusCode != 200) throw UpdateException('Update-Prüfung fehlgeschlagen (HTTP ${res.statusCode}).');
    final rel = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    if (rel['draft'] == true || rel['prerelease'] == true) return null;
    final version = (rel['tag_name'] ?? '').toString().replaceFirst(RegExp(r'^v', caseSensitive: false), '').replaceFirst(RegExp(r'-build-\d+$'), '');
    if (!isNewer(version, current)) return null;
    final assets = ((rel['assets'] as List?) ?? const []).whereType<Map>().toList();
    final want = apkName ?? apkFor();
    final apk = assets.where((a) => a['name'] == want).firstOrNull ?? assets.where((a) => a['name'] == 'EchoWP-Texter.apk').firstOrNull;
    if (apk == null) return null;
    final url = (apk['browser_download_url'] ?? '').toString();
    if (!url.startsWith(_downloadPrefix)) return null;
    return UpdateInfo(version, url, notes: (rel['body'] ?? '').toString());
  } on SocketException {
    throw UpdateException('Keine Internetverbindung – Update-Prüfung nicht möglich.');
  } on http.ClientException {
    throw UpdateException('Keine Verbindung zu GitHub – Update-Prüfung nicht möglich.');
  } on TimeoutException {
    throw UpdateException('GitHub antwortet nicht – später erneut versuchen.');
  } on FormatException {
    throw UpdateException('Unerwartete Antwort von GitHub.');
  } finally {
    if (client == null) c.close();
  }
}

/// Wie [fetchUpdate], aber still: Fehler ergeben null.
Future<UpdateInfo?> checkForUpdate({http.Client? client, String current = appVersion, String? apkName}) async {
  try {
    return await fetchUpdate(client: client, current: current, apkName: apkName);
  } catch (_) {
    return null;
  }
}

/// Zustand der Update-Prüfung für die ganze App (Laufband + Einstellungen).
class UpdateController extends ChangeNotifier {
  UpdateController({required this.store, this.client, Future<bool> Function(String url)? opener})
      : _open = opener ?? AndroidBridge.openUrl;

  final Store store;
  final http.Client? client;
  final Future<bool> Function(String url) _open;

  /// Neuere Version auf GitHub (null = keine bekannt).
  UpdateInfo? update;
  bool checking = false;
  String? error;
  DateTime? checkedAt;
  Timer? _timer;

  bool get showBanner => update != null && update!.version != store.skippedVersion;

  /// Beim Start und danach einmal täglich (die App kann lange im Hintergrund bleiben).
  void start() {
    _timer?.cancel();
    if (!store.updateCheck) return;
    check();
    _timer = Timer.periodic(const Duration(hours: 24), (_) => check());
  }

  /// [manual] = Knopf in den Einstellungen: Fehler anzeigen, ausgeblendete Version wieder zeigen.
  Future<void> check({bool manual = false}) async {
    if (checking) return;
    checking = true;
    error = null;
    notifyListeners();
    try {
      update = await fetchUpdate(client: client);
      checkedAt = DateTime.now();
      if (manual && update != null && store.skippedVersion == update!.version) store.skippedVersion = '';
    } on UpdateException catch (e) {
      if (manual) error = e.message;
    } finally {
      checking = false;
      notifyListeners();
    }
  }

  /// „Später“: Laufband bis zur nächsten Version ausblenden.
  void dismiss() {
    if (update == null) return;
    store.skippedVersion = update!.version;
    notifyListeners();
  }

  /// APK über den Browser laden; danach antippen und „Aktualisieren“ wählen.
  Future<bool> install() async {
    final u = update;
    if (u == null) return false;
    final ok = await _open(u.url);
    error = ok ? null : 'Browser ließ sich nicht öffnen – bitte die Download-Seite verwenden.';
    notifyListeners();
    return ok;
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}

/// Legt bei einem verfügbaren Update ein Laufband (Schwarz auf Gelb) an den oberen Rand der App.
/// Antippen = Update laden, ✕ = „Später“ (für diese Version ausblenden). Sitzt in `MaterialApp.builder`.
class UpdateTickerFrame extends StatelessWidget {
  const UpdateTickerFrame({super.key, required this.controller, required this.messenger, required this.child});
  final UpdateController controller;
  final GlobalKey<ScaffoldMessengerState> messenger;
  final Widget child;

  static const _yellow = Color(0xFFFFD400);
  static const _black = Color(0xFF0A0A0A);
  static const _style = TextStyle(color: _black, fontWeight: FontWeight.w800, fontSize: 14);

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        if (!controller.showBanner) return child;
        final u = controller.update!;
        final text = controller.error != null
            ? '⚠ ${controller.error}  ·  Antippen für einen neuen Versuch'
            : '⬆ Update verfügbar: Version ${u.version} (installiert: $appVersion)  ·  Antippen zum Laden  ·  '
                '✕ blendet den Hinweis bis zur nächsten Version aus';
        final mq = MediaQuery.of(context);
        return Column(children: [
          Material(
            key: const ValueKey('update-ticker'),
            color: _yellow,
            child: Padding(
              padding: EdgeInsets.only(top: mq.padding.top, left: mq.padding.left, right: mq.padding.right),
              child: SizedBox(
                height: 30,
                child: Row(children: [
                  Expanded(
                    child: InkWell(
                      key: const ValueKey('update-ticker-tap'),
                      onTap: () async {
                        final ok = await controller.install();
                        messenger.currentState?.showSnackBar(SnackBar(
                          content: Text(ok
                              ? 'Download läuft im Browser – danach die Datei antippen und „Aktualisieren“ wählen.'
                              : 'Browser ließ sich nicht öffnen – bitte die Download-Seite verwenden.'),
                        ));
                      },
                      child: Marquee(text: text, style: _style),
                    ),
                  ),
                  Semantics(
                    button: true,
                    label: 'Später',
                    child: InkResponse(
                      key: const ValueKey('update-ticker-close'),
                      onTap: controller.dismiss,
                      radius: 18,
                      child: const SizedBox(width: 40, height: 30, child: Icon(Icons.close, size: 18, color: _black)),
                    ),
                  ),
                ]),
              ),
            ),
          ),
          // Die Statusleiste ist schon vom Laufband belegt → darunter keinen oberen Rand mehr
          Expanded(child: MediaQuery.removePadding(context: context, removeTop: true, child: child)),
        ]);
      },
    );
  }
}

/// Laufschrift von rechts nach links, endlos. Bei „Animationen reduzieren“ steht der Text still.
class Marquee extends StatefulWidget {
  const Marquee({super.key, required this.text, required this.style, this.speed = 60});
  final String text;
  final TextStyle style;

  /// Geschwindigkeit in logischen Pixeln pro Sekunde.
  final double speed;

  @override
  State<Marquee> createState() => _MarqueeState();
}

class _MarqueeState extends State<Marquee> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this);
  double _distance = 0;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _setup(double width, double textWidth) {
    final distance = width + textWidth;
    if (distance == _distance && _c.isAnimating) return;
    _distance = distance;
    _c.duration = Duration(milliseconds: (distance / widget.speed * 1000).round().clamp(1000, 600000));
    _c.repeat();
  }

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return Semantics(
      label: widget.text,
      excludeSemantics: true,
      child: LayoutBuilder(builder: (context, box) {
        if (still || !box.maxWidth.isFinite) {
          _c.stop();
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(widget.text, style: widget.style, maxLines: 1, overflow: TextOverflow.ellipsis),
            ),
          );
        }
        final tp = TextPainter(
          text: TextSpan(text: widget.text, style: widget.style),
          textDirection: Directionality.of(context),
          maxLines: 1,
          textScaler: MediaQuery.textScalerOf(context),
        )..layout();
        final textWidth = tp.width;
        tp.dispose();
        final width = box.maxWidth;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _setup(width, textWidth);
        });
        return ClipRect(
          child: AnimatedBuilder(
            animation: _c,
            builder: (context, child) => Stack(children: [
              Positioned(
                left: width - _c.value * (width + textWidth),
                top: 0,
                bottom: 0,
                child: Center(child: Text(widget.text, style: widget.style, maxLines: 1, softWrap: false)),
              ),
            ]),
          ),
        );
      }),
    );
  }
}

/// Versionsnummer als gut sichtbares Schild (Gelb umrandet), z. B. in der Kopfleiste.
class VersionChip extends StatelessWidget {
  const VersionChip({super.key, this.onTap});
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Version $appVersion',
      button: onTap != null,
      excludeSemantics: true,
      child: InkWell(
        key: const ValueKey('version-chip'),
        borderRadius: BorderRadius.circular(11),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
          decoration: BoxDecoration(
            border: Border.all(color: const Color(0xFFFFD400), width: 1.5),
            borderRadius: BorderRadius.circular(11),
          ),
          child: const Text('v$appVersion',
              style: TextStyle(color: Color(0xFFFFD400), fontSize: 12, fontWeight: FontWeight.w800, letterSpacing: 0.3)),
        ),
      ),
    );
  }
}
