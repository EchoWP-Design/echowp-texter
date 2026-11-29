// Einstellungen: Claude-API-Schlüssel, Modell, Gründlichkeit, Update-Hinweis.
import 'package:material_ui/material_ui.dart';

import 'store.dart';
import 'updater.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.store});
  final Store store;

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
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Auf neue Versionen hinweisen'),
          value: s.updateCheck,
          onChanged: (v) => setState(() => s.updateCheck = v),
        ),
        const SizedBox(height: 16),
        Text('EchoWP-Texter $appVersion', style: Theme.of(context).textTheme.bodySmall),
      ]),
    );
  }
}
