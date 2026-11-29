# EchoWP-Texter für Android

Flutter-App im Unterordner `mobile/`. Der Ordner `android/` wird im GitHub-Build mit `flutter create` erzeugt und von `tool/patch_android.py` angepasst (Symbol, „Öffnen mit“ für PDFs, Verkleinerung, Signatur).

- Prüfen: `flutter analyze lib test` und `flutter test`
- Symbole neu erzeugen: im Hauptordner `node tool/make-icons.mjs` (schreibt `android-res/` und `assets/logo.png`)
