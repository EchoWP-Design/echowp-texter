"""Passt die von `flutter create` erzeugten Android-Dateien an (läuft im GitHub-Build).

Der Ordner android/ liegt nicht im Repo, er entsteht im Build neu (wie bei EchoWP-Mail und -Trainer).
"""
import os
import pathlib
import re
import shutil

root = pathlib.Path(__file__).resolve().parent.parent
KEYSTORE = root / "keystore" / "echowp-release.jks"
PW = os.environ.get("ANDROID_KEYSTORE_PASSWORD", "")
_alias_file = root / "keystore" / "alias.txt"
ALIAS = _alias_file.read_text().strip() if _alias_file.exists() else "echowp"

# PDFs aus anderen Apps: „Öffnen mit“ (VIEW) und „Teilen“ (SEND)
INTENT_FILTERS = """<intent-filter>
                <action android:name="android.intent.action.VIEW"/>
                <category android:name="android.intent.category.DEFAULT"/>
                <category android:name="android.intent.category.BROWSABLE"/>
                <data android:mimeType="application/pdf"/>
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND"/>
                <category android:name="android.intent.category.DEFAULT"/>
                <data android:mimeType="application/pdf"/>
            </intent-filter>
        </activity>"""

MAIN_ACTIVITY = """package {pkg}

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// Kanal „echowp/intent“: PDF, mit dem die App geöffnet wurde, und Links im Browser öffnen.
class MainActivity : FlutterActivity() {{
    private var channel: MethodChannel? = null
    private var pending: Uri? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {{
        super.configureFlutterEngine(flutterEngine)
        pending = uriOf(intent)
        val ch = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "echowp/intent")
        ch.setMethodCallHandler {{ call, result ->
            when (call.method) {{
                "initial" -> {{
                    val u = pending
                    pending = null
                    result.success(if (u == null) null else read(u))
                }}
                "openUrl" -> {{
                    val url = call.arguments as? String
                    if (url == null || !url.startsWith("https://")) {{
                        result.success(false)
                    }} else {{
                        try {{
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                            result.success(true)
                        }} catch (e: Exception) {{
                            result.success(false)
                        }}
                    }}
                }}
                else -> result.notImplemented()
            }}
        }}
        channel = ch
    }}

    override fun onNewIntent(intent: Intent) {{
        super.onNewIntent(intent)
        setIntent(intent)
        val u = uriOf(intent) ?: return
        channel?.invokeMethod("opened", read(u))
    }}

    private fun uriOf(i: Intent?): Uri? {{
        if (i == null) return null
        return when (i.action) {{
            Intent.ACTION_VIEW -> i.data
            Intent.ACTION_SEND -> streamOf(i)
            else -> null
        }}
    }}

    @Suppress("DEPRECATION")
    private fun streamOf(i: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)

    private fun displayName(u: Uri): String {{
        try {{
            contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {{ c ->
                if (c.moveToFirst() && !c.isNull(0)) return c.getString(0)
            }}
        }} catch (e: Exception) {{
        }}
        return u.lastPathSegment?.substringAfterLast('/')?.takeIf {{ it.isNotBlank() }} ?: "Dokument.pdf"
    }}

    private fun read(u: Uri): Map<String, Any?> = try {{
        val bytes = contentResolver.openInputStream(u)?.use {{ it.readBytes() }}
        if (bytes == null) mapOf("error" to "Datei nicht lesbar")
        else mapOf("name" to displayName(u), "bytes" to bytes)
    }} catch (e: Exception) {{
        mapOf("error" to (e.message ?: e.toString()))
    }}
}}
"""


def patch(path: pathlib.Path, fn):
    if not path.exists():
        raise SystemExit(f"fehlt: {path}")
    old = path.read_text(encoding="utf-8")
    new = fn(old)
    if new != old:
        path.write_text(new, encoding="utf-8")
        print(f"angepasst: {path.relative_to(root)}")


def manifest(t: str) -> str:
    t = re.sub(r'android:label="[^"]*"', 'android:label="EchoWP-Texter"', t, count=1)
    if "android:allowBackup" not in t:
        # Keine Android-Cloud-/ADB-Sicherung (API-Schlüssel, Dokumente)
        t = t.replace("<application", '<application\n        android:allowBackup="false"\n        android:fullBackupContent="false"', 1)
    if "android:roundIcon" not in t:
        t = t.replace('android:icon="@mipmap/ic_launcher"', 'android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher_round"', 1)
    if "android.permission.INTERNET" not in t:
        t = t.replace("<application", '<uses-permission android:name="android.permission.INTERNET"/>\n    <application', 1)
    if "application/pdf" not in t:
        t = re.sub(r"\n\s*</activity>", "\n            " + INTENT_FILTERS, t, count=1)
    return t


def gradle_kts(t: str) -> str:
    t = re.sub(r"minSdk\s*=\s*[^\n]+", "minSdk = 24", t)
    # Native Bibliotheken komprimiert ins APK: deutlich kleinerer Download
    if "useLegacyPackaging" not in t:
        t = re.sub(r"(\nandroid\s*\{)", r"\1\n    packaging {\n        jniLibs {\n            useLegacyPackaging = true\n        }\n    }", t, count=1)
    # Code und ungenutzte Ressourcen entfernen (R8)
    if "isShrinkResources" not in t:
        t = re.sub(r'(release\s*\{)', r'\1\n            isMinifyEnabled = true\n            isShrinkResources = true', t, count=1)
    if KEYSTORE.exists() and PW:
        if 'create("release")' not in t:
            signing = (
                "    signingConfigs {\n"
                '        create("release") {\n'
                '            storeFile = file("../../keystore/echowp-release.jks")\n'
                '            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")\n'
                f'            keyAlias = "{ALIAS}"\n'
                '            keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")\n'
                "        }\n"
                "    }\n"
            )
            t = re.sub(r"(\n\s*buildTypes\s*\{)", "\n" + signing.rstrip("\n") + r"\1", t, count=1)
        t = t.replace('signingConfigs.getByName("debug")', 'signingConfigs.getByName("release")')
        print("Signatur: EchoWP-Release-Schlüssel")
    else:
        print("::warning::Kein Release-Schlüssel (Secrets ANDROID_KEYSTORE_B64/ANDROID_KEYSTORE_PASSWORD fehlen): "
              "Testversion mit Debug-Signatur, Updates nur nach Deinstallation möglich.")
    return t


def main_activity(t: str) -> str:
    pkg = re.search(r"^package\s+([\w.]+)", t, re.M).group(1)
    return MAIN_ACTIVITY.format(pkg=pkg)


def icons():
    src = root / "android-res"
    dst = root / "android/app/src/main/res"
    for f in src.rglob("*"):
        if f.is_file():
            target = dst / f.relative_to(src)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(f, target)
    print("App-Symbole übernommen")


if __name__ == "__main__":
    patch(root / "android/app/src/main/AndroidManifest.xml", manifest)
    patch(root / "android/app/build.gradle.kts", gradle_kts)
    acts = list((root / "android/app/src/main/kotlin").rglob("MainActivity.kt"))
    if not acts:
        raise SystemExit("fehlt: MainActivity.kt")
    patch(acts[0], main_activity)
    icons()
    print("Plattform-Anpassungen abgeschlossen.")
