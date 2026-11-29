// PDF-Anzeige: Blättern, Zoomen, Suche, Inhaltsverzeichnis, Seite wählen, Teilen, KI-Hilfe.
import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:share_plus/share_plus.dart';

import 'ai.dart';
import 'ai_sheet.dart';
import 'platform.dart';
import 'store.dart';
import 'theme.dart';

class ViewerScreen extends StatefulWidget {
  const ViewerScreen({
    super.key,
    required this.path,
    required this.name,
    required this.bytes,
    required this.store,
    required this.ai,
  });
  final String path;
  final String name;
  final Uint8List bytes;
  final Store store;
  final Ai ai;

  @override
  State<ViewerScreen> createState() => _ViewerScreenState();
}

class _ViewerScreenState extends State<ViewerScreen> {
  final _controller = PdfViewerController();
  late final PdfTextSearcher _searcher = PdfTextSearcher(_controller)..addListener(_onSearch);
  final _query = TextEditingController();
  final _scaffold = GlobalKey<ScaffoldState>();
  final List<Turn> _chat = [];
  bool _searching = false;
  bool _ready = false;
  int _page = 1;
  List<PdfOutlineNode>? _outline;
  bool _askedPassword = false;

  @override
  void dispose() {
    _searcher.removeListener(_onSearch);
    _searcher.dispose();
    _query.dispose();
    super.dispose();
  }

  void _onSearch() {
    if (mounted) setState(() {});
  }

  Future<String?> _password() async {
    if (!mounted) return null;
    final first = !_askedPassword;
    _askedPassword = true;
    final c = TextEditingController();
    final pw = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: const Text('Passwort'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(first ? 'Dieses PDF ist mit einem Passwort geschützt.' : 'Das Passwort ist falsch. Bitte noch einmal.'),
          TextField(
            controller: c,
            autofocus: true,
            obscureText: true,
            decoration: const InputDecoration(labelText: 'Passwort'),
            onSubmitted: (v) => Navigator.pop(ctx, v),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Abbrechen')),
          FilledButton(onPressed: () => Navigator.pop(ctx, c.text), child: const Text('Öffnen')),
        ],
      ),
    );
    c.dispose();
    return pw;
  }

  Future<void> _loadOutline(PdfDocument doc) async {
    try {
      final o = await doc.loadOutline();
      if (mounted) setState(() => _outline = o);
    } catch (_) {
      if (mounted) setState(() => _outline = const []);
    }
  }

  Future<void> _goToPage() async {
    if (!_ready) return;
    final count = _controller.pageCount;
    final c = TextEditingController(text: '$_page');
    final n = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Gehe zu Seite'),
        content: TextField(
          controller: c,
          autofocus: true,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(helperText: '1 bis $count'),
          onSubmitted: (v) => Navigator.pop(ctx, int.tryParse(v)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Abbrechen')),
          FilledButton(onPressed: () => Navigator.pop(ctx, int.tryParse(c.text)), child: const Text('Los')),
        ],
      ),
    );
    c.dispose();
    if (n != null) await _controller.goToPage(pageNumber: n.clamp(1, count));
  }

  Future<void> _share() async {
    try {
      await SharePlus.instance.share(ShareParams(files: [XFile(widget.path, mimeType: 'application/pdf')], title: widget.name));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Teilen nicht möglich: $e')));
    }
  }

  /// Text aller Seiten (nur nötig, wenn das PDF zu groß ist, um es ganz zu schicken).
  Future<List<String>> _pageTexts() async {
    final out = <String>[];
    for (final p in _controller.document.pages) {
      out.add(await p.loadSearchText(ensureLoaded: true) ?? '');
    }
    return out;
  }

  void _openAi() {
    if (!_ready) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => AiSheet(
        store: widget.store,
        ai: widget.ai,
        chat: _chat,
        document: () async {
          final pages = _controller.pageCount;
          final whole = widget.bytes.length <= maxPdfBytes && pages <= maxPdfPages;
          return documentBlock(pdf: widget.bytes, pageCount: pages, pageTexts: whole ? null : await _pageTexts());
        },
      ),
    );
  }

  Widget _outlineList(List<PdfOutlineNode> nodes, int depth) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final n in nodes) ...[
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.only(left: 16.0 + depth * 16, right: 12),
            title: Text(n.title, maxLines: 2, overflow: TextOverflow.ellipsis),
            trailing: n.dest == null ? null : Text('${n.dest!.pageNumber}'),
            onTap: n.dest == null
                ? null
                : () {
                    Navigator.pop(context);
                    _controller.goToDest(n.dest);
                  },
          ),
          if (n.children.isNotEmpty) _outlineList(n.children, depth + 1),
        ],
      ],
    );
  }

  PreferredSizeWidget _appBar() {
    if (_searching) {
      final total = _searcher.matches.length;
      final idx = _searcher.currentIndex;
      return AppBar(
        leading: IconButton(
          tooltip: 'Suche schließen',
          icon: const Icon(Icons.arrow_back),
          onPressed: () {
            _searcher.resetTextSearch();
            _query.clear();
            setState(() => _searching = false);
          },
        ),
        title: TextField(
          controller: _query,
          autofocus: true,
          style: const TextStyle(color: echoYellow),
          cursorColor: echoYellow,
          decoration: const InputDecoration(
            hintText: 'Im Dokument suchen',
            hintStyle: TextStyle(color: Color(0x99FFD400)),
            border: InputBorder.none,
          ),
          textInputAction: TextInputAction.search,
          onChanged: (v) => v.trim().length >= 2 ? _searcher.startTextSearch(v.trim()) : _searcher.resetTextSearch(),
        ),
        actions: [
          Center(
            child: Text(
              _query.text.trim().length < 2
                  ? ''
                  : total == 0
                      ? (_searcher.isSearching ? '…' : '0')
                      : '${(idx ?? 0) + 1}/$total',
            ),
          ),
          IconButton(tooltip: 'Vorheriger Treffer', icon: const Icon(Icons.keyboard_arrow_up), onPressed: total == 0 ? null : _searcher.goToPrevMatch),
          IconButton(tooltip: 'Nächster Treffer', icon: const Icon(Icons.keyboard_arrow_down), onPressed: total == 0 ? null : _searcher.goToNextMatch),
        ],
      );
    }
    return AppBar(
      title: Text(widget.name, maxLines: 1, overflow: TextOverflow.ellipsis),
      actions: [
        IconButton(tooltip: 'Suchen', icon: const Icon(Icons.search), onPressed: _ready ? () => setState(() => _searching = true) : null),
        IconButton(tooltip: 'KI-Hilfe', icon: const Icon(Icons.auto_awesome), onPressed: _ready ? _openAi : null),
        IconButton(tooltip: 'Inhaltsverzeichnis', icon: const Icon(Icons.toc), onPressed: _ready ? () => _scaffold.currentState?.openEndDrawer() : null),
        PopupMenuButton<String>(
          tooltip: 'Mehr',
          onSelected: (v) {
            if (v == 'page') _goToPage();
            if (v == 'share') _share();
          },
          itemBuilder: (_) => const [
            PopupMenuItem(value: 'page', child: Text('Gehe zu Seite …')),
            PopupMenuItem(value: 'share', child: Text('Teilen …')),
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final outline = _outline;
    return Scaffold(
      key: _scaffold,
      appBar: _appBar(),
      endDrawer: Drawer(
        child: SafeArea(
          child: ListView(children: [
            const ListTile(title: Text('Inhaltsverzeichnis', style: TextStyle(fontWeight: FontWeight.bold))),
            if (outline == null)
              const Padding(padding: EdgeInsets.all(16), child: LinearProgressIndicator())
            else if (outline.isEmpty)
              const Padding(padding: EdgeInsets.all(16), child: Text('Dieses PDF hat kein Inhaltsverzeichnis.'))
            else
              _outlineList(outline, 0),
          ]),
        ),
      ),
      body: PdfViewer.data(
        widget.bytes,
        sourceName: widget.path,
        controller: _controller,
        passwordProvider: _password,
        params: PdfViewerParams(
          backgroundColor: Theme.of(context).brightness == Brightness.dark ? const Color(0xFF262626) : const Color(0xFFD9D9D9),
          matchTextColor: echoYellow.withValues(alpha: 0.45),
          activeMatchTextColor: const Color(0xCCFF8A00),
          pagePaintCallbacks: [_searcher.pageTextMatchPaintCallback],
          textSelectionParams: const PdfTextSelectionParams(),
          linkHandlerParams: PdfLinkHandlerParams(
            onLinkTap: (link) {
              if (link.url != null) {
                AndroidBridge.openUrl(link.url.toString());
              } else if (link.dest != null) {
                _controller.goToDest(link.dest);
              }
            },
          ),
          onViewerReady: (doc, controller) {
            setState(() => _ready = true);
            _loadOutline(doc);
          },
          onPageChanged: (n) {
            if (n != null && mounted) setState(() => _page = n);
          },
          viewerOverlayBuilder: (context, size, handleLinkTap) => [
            PdfViewerScrollThumb(
              controller: _controller,
              orientation: ScrollbarOrientation.right,
              thumbSize: const Size(44, 28),
              thumbBuilder: (context, thumbSize, pageNumber, controller) => Container(
                decoration: BoxDecoration(color: echoBlack, borderRadius: BorderRadius.circular(6)),
                alignment: Alignment.center,
                child: Text('${pageNumber ?? ''}', style: const TextStyle(color: echoYellow, fontWeight: FontWeight.bold)),
              ),
            ),
            if (_ready)
              Positioned(
                left: 12,
                bottom: 12,
                child: GestureDetector(
                  onTap: _goToPage,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(color: echoBlack.withValues(alpha: 0.85), borderRadius: BorderRadius.circular(16)),
                    child: Text('Seite $_page von ${_controller.pageCount}', style: const TextStyle(color: echoYellow)),
                  ),
                ),
              ),
          ],
          errorBannerBuilder: (context, error, stackTrace, documentRef) => Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text(
                _askedPassword ? 'Das PDF konnte nicht geöffnet werden (Passwort fehlt oder ist falsch).' : 'Das PDF konnte nicht geöffnet werden:\n$error',
                textAlign: TextAlign.center,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
