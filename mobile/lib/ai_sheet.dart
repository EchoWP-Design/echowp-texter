// KI-Hilfe zum geöffneten Dokument: feste Aufgaben und freie Fragen, Antwort wird live angezeigt.
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'ai.dart';
import 'settings.dart';
import 'store.dart';

class AiSheet extends StatefulWidget {
  const AiSheet({super.key, required this.store, required this.ai, required this.chat, required this.document});
  final Store store;
  final Ai ai;

  /// Verlauf, bleibt erhalten, solange das Dokument offen ist.
  final List<Turn> chat;
  final Future<Map<String, dynamic>> Function() document;

  @override
  State<AiSheet> createState() => _AiSheetState();
}

class _AiSheetState extends State<AiSheet> {
  final _question = TextEditingController();
  final _scroll = ScrollController();
  bool _busy = false;
  bool? _hasKey;
  String? _error;

  @override
  void initState() {
    super.initState();
    widget.store.apiKey().then((k) {
      if (mounted) setState(() => _hasKey = k.isNotEmpty);
    });
  }

  @override
  void dispose() {
    _question.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _ask(String prompt, String shown) async {
    if (_busy || prompt.trim().isEmpty) return;
    final history = List<Turn>.of(widget.chat);
    final answer = Turn('assistant', '');
    setState(() {
      _busy = true;
      _error = null;
      widget.chat.addAll([Turn('user', shown), answer]);
    });
    _question.clear();
    try {
      final key = await widget.store.apiKey();
      final doc = await widget.document();
      // Für die API zählt der volle Auftrag, nicht der kurze Knopftext.
      final req = buildRequest(doc: doc, history: _apiHistory(history), prompt: prompt, model: widget.store.model, effort: widget.store.effort);
      final res = await widget.ai.ask(
        apiKey: key,
        request: req,
        onText: (t) {
          if (!mounted) return;
          setState(() => answer.text += t);
          _toEnd();
        },
      );
      if (res.refused) _error = 'Claude hat diese Anfrage abgelehnt.';
      if (res.truncated) answer.text += '\n\n[Antwort gekürzt: Längengrenze erreicht]';
    } on AiException catch (e) {
      _error = e.message;
    } catch (e) {
      _error = 'Fehler: $e';
    }
    if (answer.text.isEmpty) widget.chat.removeRange(widget.chat.length - 2, widget.chat.length);
    if (mounted) setState(() => _busy = false);
  }

  /// Verlauf für die API: Knopftexte wieder durch die vollen Aufträge ersetzen.
  List<Turn> _apiHistory(List<Turn> h) => [
        for (final t in h) Turn(t.role, t.role == 'user' ? (_taskByLabel[t.text] ?? t.text) : t.text),
      ];

  static final _taskByLabel = {for (final e in taskLabels.entries) e.value: tasks[e.key]!};

  void _toEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final insets = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: insets),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.85,
        child: Column(children: [
          ListTile(
            leading: const Icon(Icons.auto_awesome),
            title: const Text('KI-Hilfe', style: TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(models[widget.store.model] ?? widget.store.model),
            trailing: IconButton(tooltip: 'Schließen', icon: const Icon(Icons.close), onPressed: () => Navigator.pop(context)),
          ),
          if (_hasKey == false)
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(children: [
                const Text('Für die KI-Hilfe wird ein eigener Claude-API-Schlüssel gebraucht. Er wird verschlüsselt auf diesem Gerät gespeichert.'),
                const SizedBox(height: 12),
                FilledButton.icon(
                  icon: const Icon(Icons.key),
                  label: const Text('Schlüssel eingeben'),
                  onPressed: () async {
                    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SettingsScreen(store: widget.store)));
                    final k = await widget.store.apiKey();
                    if (mounted) setState(() => _hasKey = k.isNotEmpty);
                  },
                ),
              ]),
            ),
          Expanded(
            child: ListView(
              controller: _scroll,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                for (final t in widget.chat)
                  Align(
                    alignment: t.role == 'user' ? Alignment.centerRight : Alignment.centerLeft,
                    child: Container(
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      padding: const EdgeInsets.all(12),
                      constraints: const BoxConstraints(maxWidth: 640),
                      decoration: BoxDecoration(
                        color: t.role == 'user' ? scheme.primary : scheme.surfaceContainerHighest,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: t.role == 'user'
                          ? Text(t.text, style: TextStyle(color: scheme.onPrimary))
                          : GestureDetector(
                              onLongPress: () {
                                Clipboard.setData(ClipboardData(text: t.text));
                                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Antwort kopiert')));
                              },
                              child: t.text.isEmpty ? const LinearProgressIndicator() : MarkdownText(t.text),
                            ),
                    ),
                  ),
                if (_error != null)
                  Padding(padding: const EdgeInsets.all(8), child: Text(_error!, style: TextStyle(color: scheme.error))),
              ],
            ),
          ),
          if (_hasKey == true) ...[
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Wrap(spacing: 8, children: [
                for (final e in taskLabels.entries)
                  ActionChip(label: Text(e.value), onPressed: _busy ? null : () => _ask(tasks[e.key]!, e.value)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 4, 12),
              child: Row(children: [
                Expanded(
                  child: TextField(
                    controller: _question,
                    minLines: 1,
                    maxLines: 4,
                    textInputAction: TextInputAction.send,
                    decoration: const InputDecoration(hintText: 'Frage zum Dokument …', border: OutlineInputBorder()),
                    onSubmitted: (v) => _ask(v, v),
                  ),
                ),
                IconButton(
                  tooltip: 'Senden',
                  icon: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.send),
                  onPressed: _busy ? null : () => _ask(_question.text, _question.text),
                ),
              ]),
            ),
          ],
        ]),
      ),
    );
  }
}

/// Sehr einfache Markdown-Anzeige (Überschriften, Listen, **fett**), ohne zusätzliche Bibliothek.
class MarkdownText extends StatelessWidget {
  const MarkdownText(this.text, {super.key});
  final String text;

  static List<TextSpan> inline(String s, TextStyle? base) {
    final spans = <TextSpan>[];
    final re = RegExp(r'\*\*(.+?)\*\*');
    var pos = 0;
    for (final m in re.allMatches(s)) {
      if (m.start > pos) spans.add(TextSpan(text: s.substring(pos, m.start)));
      spans.add(TextSpan(text: m.group(1), style: const TextStyle(fontWeight: FontWeight.bold)));
      pos = m.end;
    }
    if (pos < s.length) spans.add(TextSpan(text: s.substring(pos)));
    return spans;
  }

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final lines = <Widget>[];
    for (final raw in text.split('\n')) {
      final l = raw.trimRight();
      final h = RegExp(r'^(#{1,4})\s+(.*)$').firstMatch(l);
      final li = RegExp(r'^\s*([-*•]|\d+\.)\s+(.*)$').firstMatch(l);
      if (h != null) {
        lines.add(Padding(
          padding: const EdgeInsets.only(top: 8, bottom: 2),
          child: Text(h.group(2)!, style: (h.group(1)!.length <= 2 ? th.titleMedium : th.titleSmall)?.copyWith(fontWeight: FontWeight.bold)),
        ));
      } else if (li != null) {
        final bullet = li.group(1)!.endsWith('.') ? li.group(1)! : '•';
        lines.add(Padding(
          padding: const EdgeInsets.only(left: 4, top: 1, bottom: 1),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(width: 22, child: Text(bullet)),
            Expanded(child: Text.rich(TextSpan(children: inline(li.group(2)!, th.bodyMedium)))),
          ]),
        ));
      } else if (RegExp(r'^\|?\s*:?-{3,}').hasMatch(l)) {
        continue; // Trennzeile einer Tabelle
      } else {
        lines.add(Text.rich(TextSpan(children: inline(l, th.bodyMedium))));
      }
    }
    return SelectionArea(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: lines));
  }
}
