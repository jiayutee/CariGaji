#!/usr/bin/env bash
# Measure the CariGaji app shell and its assets. Read-only: GET requests only.
# Usage: probe.sh <base-url>     e.g. probe.sh https://carigaji.jiayutee.workers.dev
set -u
BASE="${1:?usage: probe.sh <base-url>}"
BASE="${BASE%/}"
ORIGIN="$(printf '%s' "$BASE" | sed -E 's#^(https?://[^/]+).*#\1#')"
CURL=(curl -sS -m 20 -H 'Accept-Encoding: gzip, br' -A 'carigaji-watcher-probe/1')
FMT='%{http_code} redirects=%{num_redirects} ttfb=%{time_starttransfer}s total=%{time_total}s bytes=%{size_download}'

echo "== probe $BASE  $(date -u +%FT%TZ)"
for p in "" "/en" "/bm" "/ch"; do
  printf '%-8s ' "${p:-/}"
  "${CURL[@]}" -L -o /dev/null -w "$FMT\n" "$BASE$p" || echo "FAILED"
done

# plain fetch (no Accept-Encoding) so the HTML arrives uncompressed and can be parsed
html="$(curl -sS -m 20 -L -A 'carigaji-watcher-probe/1' "$BASE/" || true)"
echo "== index.html headers"
"${CURL[@]}" -I -L "$BASE/" | grep -i -E '^(HTTP/|cache-control|content-encoding|content-length|etag|age|cf-cache-status)' || true

assets="$(printf '%s' "$html" | grep -o -E '(src|href)="[^"]+\.(js|css)"' | sed -E 's/^(src|href)="//; s/"$//' | sort -u)"
total=0
echo "== assets"
for a in $assets; do
  case "$a" in http*) url="$a" ;; /*) url="$ORIGIN$a" ;; *) url="$BASE/$a" ;; esac
  line="$("${CURL[@]}" -o /dev/null -D /tmp/probe.h -w "$FMT" "$url" || echo FAILED)"
  size="$(printf '%s' "$line" | sed -E 's/.*bytes=([0-9]+).*/\1/')"
  case "$size" in ''|*[!0-9]*) size=0 ;; esac
  total=$((total + size))
  cc="$(grep -i '^cache-control' /tmp/probe.h | tr -d '\r' | head -1)"
  ce="$(grep -i '^content-encoding' /tmp/probe.h | tr -d '\r' | head -1)"
  printf '%s\n   %s | %s | %s\n' "$url" "$line" "${cc:-cache-control: (none)}" "${ce:-content-encoding: (none)}"
done
echo "== total JS+CSS transferred for entry route: $total bytes"
