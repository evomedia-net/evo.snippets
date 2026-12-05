#!/usr/bin/env bash
# evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
# Created by Kelly Michels · kelly@evomedia.net
# Licensed under the MIT License. See LICENSE.
#
# Launcher for moderate_image.py -- refuses images that Amazon Rekognition
# flags as unsafe for a workplace app (nudity, swimwear, hate symbols...).
#
# Every argument is passed straight through. Exit 0 all allowed, 1 any
# refused, 2 error.
#
#   ./run.sh photo.jpg
#   ./run.sh a.jpg b.png --min-confidence 60
#   ./run.sh photo.jpg --block "Explicit,Hate Symbols"
#   ./run.sh photo.jpg --json
#   ./run.sh --list-categories
#   ./run.sh -help

set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$DIR/moderate_image.py"

if [ ! -f "$SCRIPT" ]; then
    echo "Script not found: $SCRIPT" >&2
    exit 2
fi

PYTHON=""
for candidate in python3 python py; do
    if command -v "$candidate" >/dev/null 2>&1; then
        PYTHON="$candidate"
        break
    fi
done

if [ -z "$PYTHON" ]; then
    echo "Python 3.9+ was not found on PATH. Install it or add it to PATH." >&2
    exit 2
fi

exec "$PYTHON" "$SCRIPT" "$@"
