// Einstellungen: Claude-API-Schlüssel, Modell, Gründlichkeit, Update-Hinweis.
import 'package:material_ui/material_ui.dart';

import 'store.dart';
import 'updater.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.store, this.updates});
  final Store store;

  /// Update-Prüfung (fehlt in Tests, dann ohne Knopf „Nach Updates suchen“).
  final UpdateController? updates;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _key = TextEditingController();
  bool _hasKey = false;

  @override
  void initState() {
    super.initState();
    widget.store.apiKey().then((k) {
      if (mounted) setState(() => _hasKey = k.isNotEmpty);
    });
  }

  @override
  void dispose() {
    _key.dispose();
    super.dispose();
  }

  Future<void> _saveKey() async {
    final k = _key.text.trim();
    if (k.isEmpty) return;
    if (!k.startsWith('sk-ant-')) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Das sieht nicht nach einem Claude-API-Schlüssel aus (beginnt mit „sk-ant-“).')));
      return;
    }
    await widget.store.setApiKey(k);
    _key.clear();
    if (!mounted) return;
    setState(() => _hasKey = true);
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Schlüssel gespeichert.')));
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.store;
    return Scaffold(
      appBar: AppBar(title: const Text('Einstellungen')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text('Claude-API-Schlüssel', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 4),
        Text(_hasKey ? 'Ein Schlüssel ist gespeichert (verschlüsselt auf diesem Gerät).' : 'Noch kein Schlüssel gespeichert.'),
        const SizedBox(height: 8),
        TextField(
          controller: _key,
          obscureText: true,
          autocorrect: false,
          enableSuggestions: false,
          decoration: const InputDecoration(labelText: 'Neuer Schlüssel (sk-ant-…)', border: OutlineInputBorder()),
          onSubmitted: (_) => _saveKey(),
        ),
        const SizedBox(height: 8),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: _saveKey, child: const Text('Speichern')),
          if (_hasKey)
            OutlinedButton(
              onPressed: () async {
                await s.setApiKey('');
                if (mounted) setState(() => _hasKey = false);
              },
              child: const Text('Schlüssel löschen'),
            ),
        ]),
        const Divider(height: 32),
        DropdownButtonFormField<String>(
          initialValue: s.model,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'KI-Modell', border: OutlineInputBorder()),
          items: [for (final e in models.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
          onChanged: (v) => setState(() => s.model = v!),
        ),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(
          initialValue: s.effort,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Gründlichkeit', border: OutlineInputBorder()),
          items: [for (final e in efforts.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
          onChanged: (v) => setState(() => s.effort = v!),
        ),
        const Divider(height: 32),
        Text('Version und Updates', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 8),
        Text('EchoWP-Texter $versionLabel',
            key: const ValueKey('settings-version'),
            style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w900)),
        if (widget.updates != null) _UpdateTile(widget.updates!),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Automatisch nach Updates suchen'),
          subtitle: const Text('Fragt GitHub einmal am Tag nach einer neuen Version (keine persönlichen Daten)'),
          value: s.updateCheck,
          onChanged: (v) {
            setState(() => s.updateCheck = v);
            if (v) widget.updates?.start();
          },
        ),
      ]),
    );
  }
}

/// Stand der Update-Prüfung mit „Nach Updates suchen“ bzw. „Jetzt updaten“ (wie EchoWP-Mail).
class _UpdateTile extends StatelessWidget {
  const _UpdateTile(this.c);
  final UpdateController c;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) {
        final u = c.update;
        final String status;
        if (c.checking) {
          status = 'Suche nach Updates …';
        } else if (u != null) {
          status = 'Update verfügbar: Version ${u.version}';
        } else if (c.checkedAt != null) {
          status = 'Aktuell – Version $appVersion';
        } else {
          status = 'Installiert: Version $appVersion';
        }
        return ListTile(
          key: const ValueKey('settings-update'),
          contentPadding: EdgeInsets.zero,
          leading: Icon(u != null ? Icons.system_update : Icons.verified_outlined),
          title: Text(status),
          subtitle: c.error != null ? Text(c.error!, style: TextStyle(color: Theme.of(context).colorScheme.error)) : null,
          trailing: c.checking
              ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
              : u != null
                  ? FilledButton(
                      key: const ValueKey('update-install'),
                      onPressed: () async {
                        final ok = await c.install();
                        if (!context.mounted) return;
                        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                          content: Text(ok
                              ? 'Download läuft im Browser – danach die Datei antippen und „Aktualisieren“ wählen.'
                              : 'Browser ließ sich nicht öffnen – bitte die Download-Seite verwenden.'),
                        ));
                      },
                      child: const Text('Jetzt updaten'),
                    )
                  : OutlinedButton(
                      key: const ValueKey('update-check'),
                      onPressed: () => c.check(manual: true),
                      child: const Text('Nach Updates suchen'),
                    ),
        );
      },
    );
  }
}
