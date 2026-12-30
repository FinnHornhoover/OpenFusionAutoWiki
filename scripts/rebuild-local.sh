#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

unset FFWIKI_BUILDS FFWIKI_OBJECT_PACKS FFWIKI_RELEASE
export FFWIKI_OBJECTS_URL=/objects

rm -rf .cache/ffinfo .cache/iconmaps .cache/objects
npm run clean
FFWIKI_REBUILD_PREVIEWS=true npm run build:all
exec npm run dev
