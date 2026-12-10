#!/bin/sh
# Versionsnummer nach Semantic Versioning (einzige Stelle: APP_VERSION in sw.js)
#   scripts/version.sh fix      → 11.2.1-beta → 11.2.2-beta   (nur Fehler behoben)
#   scripts/version.sh feature  → 11.2.2-beta → 11.3.0-beta   (neue Funktion)
#   scripts/version.sh major    → 11.3.0-beta → 12.0.0-beta   (Altes verträgt sich nicht mehr)
#   scripts/version.sh beta     → Zusatz „-beta“ setzen   (Vorabversion)
#   scripts/version.sh stable   → Zusatz entfernen        (stabile Version)
# Der Zusatz (-beta …) bleibt beim Hochzählen erhalten.
set -e
cd "$(dirname "$0")/.."
cur=$(sed -n "s/^const APP_VERSION = '\([^']*\)';/\1/p" sw.js)
[ -n "$cur" ] || { echo "APP_VERSION in sw.js nicht gefunden" >&2; exit 1; }
num=${cur%%-*}
pre=""
case "$cur" in *-*) pre="-${cur#*-}" ;; esac
IFS=. read -r a b c <<V
$num
V
case "$1" in
  fix) c=$((c + 1)) ;;
  feature) b=$((b + 1)); c=0 ;;
  major) a=$((a + 1)); b=0; c=0 ;;
  beta) pre="-beta" ;;
  alpha) pre="-alpha" ;;
  stable) pre="" ;;
  *) echo "$cur"; exit 0 ;;
esac
new="$a.$b.$c$pre"
sed -i "s/^const APP_VERSION = '$cur';/const APP_VERSION = '$new';/" sw.js
echo "$cur → $new"
grep -q "v: '$new'" neuigkeiten.js 2>/dev/null || echo "Hinweis: Update-Log – Eintrag für $new oben in neuigkeiten.js ergänzen"
