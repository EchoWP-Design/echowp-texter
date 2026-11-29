import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'ai.dart';
import 'platform.dart';
import 'settings.dart';
import 'store.dart';
import 'theme.dart';
import 'updater.dart';
import 'viewer.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = await Store.open();
  runApp(TexterApp(store: store));
}

class TexterApp extends StatelessWidget {
  const TexterApp({super.key, required this.store, this.ai, this.checkUpdates = true});
  final Store store;
  final Ai? ai;
  final bool checkUpdates;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'EchoWP-Texter',
      debugShowCheckedModeBanner: false,
      theme: echoTheme(Brightness.light),
      darkTheme: echoTheme(Brightness.dark),
      home: HomeScreen(store: store, ai: ai ?? Ai(), checkUpdates: checkUpdates),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.store, required this.ai, this.checkUpdates = true});
  final Store store;
  final Ai ai;
  final bool checkUpdates;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  UpdateInfo? _update;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    AndroidBridge.listen((f, err) {
      if (err != null) return _error('Datei konnte nicht gelesen werden: $err');
      if (f != null) _openIncoming(f);
    });
    scheduleMicrotask(() async {
      try {
        final f = await AndroidBridge.initialFile();
        if (f != null) await _openIncoming(f);
      } catch (e) {
        _error('Datei konnte nicht gelesen werden: $e');
      }
    });
    if (widget.checkUpdates && widget.store.updateCheck) {
      checkForUpdate().then((u) {
        if (mounted && u != null && u.version != widget.store.skippedVersion) setState(() => _update = u);
      });
    }
  }

  void _error(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _openIncoming(IncomingFile f) async {
    final path = await widget.store.remember(f.name, f.bytes);
    await _show(path, safeName(f.name), f.bytes);
  }

  Future<void> _show(String path, String name, Uint8List bytes) async {
    if (!mounted) return;
    Navigator.of(context).popUntil((r) => r.isFirst);
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => ViewerScreen(path: path, name: name, bytes: bytes, store: widget.store, ai: widget.ai),
    ));
    if (mounted) setState(() {});
  }

  Future<void> _pick() async {
    setState(() => _busy = true);
    try {
      final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf']);
      if (files.isEmpty) return;
      final f = files.first;
      final bytes = await f.readAsBytes();
      final path = await widget.store.remember(f.name, bytes);
      await _show(path, safeName(f.name), bytes);
    } catch (e) {
      _error('Datei konnte nicht geöffnet werden: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openRecent(RecentFile r) async {
    try {
      final bytes = await File(r.path).readAsBytes();
      await widget.store.touch(r.path, r.name);
      await _show(r.path, r.name, bytes);
    } catch (_) {
      await widget.store.forget(r.path);
      _error('Die Datei gibt es nicht mehr.');
      setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    final recent = widget.store.recent();
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('EchoWP-Texter', style: TextStyle(fontWeight: FontWeight.w900)),
        actions: [
          IconButton(
            tooltip: 'Einstellungen',
            icon: const Icon(Icons.settings_outlined),
            onPressed: () async {
              await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SettingsScreen(store: widget.store)));
              if (mounted) setState(() {});
            },
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _busy ? null : _pick,
        icon: const Icon(Icons.folder_open),
        label: const Text('PDF öffnen'),
      ),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 96),
        children: [
          if (_update != null)
            MaterialBanner(
              leading: const Icon(Icons.system_update),
              content: Text('Version ${_update!.version} ist verfügbar (installiert: $appVersion).'),
              actions: [
                TextButton(
                  onPressed: () {
                    widget.store.skippedVersion = _update!.version;
                    setState(() => _update = null);
                  },
                  child: const Text('Später'),
                ),
                TextButton(onPressed: () => AndroidBridge.openUrl(_update!.url), child: const Text('Herunterladen')),
              ],
            ),
          if (recent.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(32, 64, 32, 0),
              child: Column(children: [
                Image.asset('assets/logo.png', width: 120, height: 120),
                const SizedBox(height: 24),
                Text('PDFs lesen, durchsuchen und mit KI zusammenfassen.',
                    textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 8),
                Text('Tippen Sie auf „PDF öffnen“ oder wählen Sie in einer anderen App „Öffnen mit → EchoWP-Texter“.',
                    textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant)),
              ]),
            )
          else ...[
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 16, 16, 4),
              child: Text('Zuletzt geöffnet', style: TextStyle(fontWeight: FontWeight.bold)),
            ),
            for (final r in recent)
              ListTile(
                leading: const Icon(Icons.picture_as_pdf_outlined),
                title: Text(r.name, maxLines: 1, overflow: TextOverflow.ellipsis),
                subtitle: Text(_date(r.opened)),
                onTap: () => _openRecent(r),
                trailing: IconButton(
                  tooltip: 'Aus der Liste entfernen',
                  icon: const Icon(Icons.close),
                  onPressed: () async {
                    await widget.store.forget(r.path);
                    setState(() {});
                  },
                ),
              ),
          ],
        ],
      ),
    );
  }
}

String _two(int n) => n.toString().padLeft(2, '0');
String _date(DateTime d) => '${_two(d.day)}.${_two(d.month)}.${d.year}, ${_two(d.hour)}:${_two(d.minute)} Uhr';
