// EchoWP-Gestaltung: Gelb #FFD400, Schwarz #0A0A0A.
// Hell: schwarze Akzente, Kopfleiste Schwarz mit gelber Schrift. Dunkel: Gelb auf Schwarz.
import 'package:material_ui/material_ui.dart';

const echoYellow = Color(0xFFFFD400);
const echoBlack = Color(0xFF0A0A0A);

ThemeData echoTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: echoYellow,
    brightness: b,
    primary: dark ? echoYellow : echoBlack,
    onPrimary: dark ? echoBlack : echoYellow,
    secondary: echoYellow,
    onSecondary: echoBlack,
    surface: dark ? const Color(0xFF151515) : Colors.white,
  );
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: dark ? echoBlack : const Color(0xFFF4F4F4),
    appBarTheme: const AppBarTheme(
      backgroundColor: echoBlack,
      foregroundColor: echoYellow,
      iconTheme: IconThemeData(color: echoYellow),
      actionsIconTheme: IconThemeData(color: echoYellow),
    ),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(
      backgroundColor: echoYellow,
      foregroundColor: echoBlack,
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: dark ? echoYellow : echoBlack),
  );
}
