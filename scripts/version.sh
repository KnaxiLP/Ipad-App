#!/bin/sh
# Versionsnummer hochzählen (einzige Stelle: APP_VERSION in sw.js)
#   scripts/version.sh fix      → 11.1.0 → 11.1.1   (nur Fehler behoben)
#   scripts/version.sh feature  → 11.1.3 → 11.2.0   (neue Funktion)
#   scripts/version.sh major    → 11.2.0 → 12.0.0   (großer Umbau)
set -e
cd "$(dirname "$0")/.."
cur=$(sed -n "s/^const APP_VERSION = '\([0-9]*\.[0-9]*\.[0-9]*\)';/\1/p" sw.js)
[ -n "$cur" ] || { echo "APP_VERSION in sw.js nicht gefunden" >&2; exit 1; }
IFS=. read -r a b c <<V
$cur
V
case "$1" in
  fix) c=$((c + 1)) ;;
  feature) b=$((b + 1)); c=0 ;;
  major) a=$((a + 1)); b=0; c=0 ;;
  *) echo "$cur"; exit 0 ;;
esac
new="$a.$b.$c"
sed -i "s/^const APP_VERSION = '$cur';/const APP_VERSION = '$new';/" sw.js
echo "$cur → $new"
