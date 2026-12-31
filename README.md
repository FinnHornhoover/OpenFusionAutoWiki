# openfusion-auto-wiki

Generated wiki for FusionFall. It reads ZIP assets from [FFInfoPacks](https://github.com/FinnHornhoover/FFInfoPacks), normalizes every build's missions / NPCs / items / monsters / areas / nanos, and emits a static React+MDX site to be hosted on Cloudflare Pages.

## Local development

Use Node.js 22 or newer.

```bash
npm install
npm run build:data    # download FFInfoPacks ZIPs + normalize (cached)
npm run dev           # vite dev server on http://localhost:5173
```

`build:data` writes to `site/public/`. Re-runs reuse `.cache/` to avoid re-downloading ZIPs.
It also reads player prices from the price guide when `google-service-account.json`
exists at the repository root or `GOOGLE_SERVICE_ACCOUNT_JSON` contains the
service-account JSON (or a path to it). Missing credentials leave prices absent
without failing the rest of the build.

Run `npm run rebuild:local` to clear InfoPacks, icon and ObjectPacks caches,
regenerate all data and local 3D assets, and start the dev server.

For the prose editor, open `http://localhost:5173/beta-20100104/npcs/buttercup`
and click the pencil, then **Login**. On the loopback Vite dev server this signs
you in as `@local-editor`. Saves and uploads live in memory until Vite restarts.
The dev server reads the generated mappings from `site/public/data/`. If the
entity data is already built, run `npm run build:prose -w build` to refresh them.

Optional env vars:

```env
FFWIKI_RELEASE=latest
FFWIKI_BASE_URL=https://fusionfall.wiki
```

Required secrets:
```env
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
GOOGLE_SERVICE_ACCOUNT_JSON=...
```

## Deployment (Cloudflare Pages)

The workflow at [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) deploys to Cloudflare Pages on pushes to `main`.

### Player prose preview

Set `PROSE_REPOSITORY` to the content repository's `owner/name` in the Cloudflare
Pages environment. For a private content repository, supply a read-only
`PROSE_READ_TOKEN` secret limited to that repository. Bind the contribution-image
bucket as `PROSE_IMAGES` in the same environment.

The data build generates `site/public/data/<build>/prose/<type>.json` for
canonical entity routes and ambiguity pages. Rebuild these maps from existing
route data with `npm run build:prose -w build`. The output is included in
`npm run build:site` for Wrangler and deployment.

Pages in the same entity type share a prose document when they have the same
topic slug. Ambiguity members share their topic's document and get their own
ID selector. Shared topic overrides live in `site/public/prose-topics/` and
build-specific route overrides live in `site/prose-mappings/`. The generator
merges both. No empty prose documents are created. The first save creates the
document on `dev`.

Listing pages have their own general prose above the filters and table.
Their documents live at `pages/listings/general/<type>.json`, shared across
builds through `prose/listings.json` mappings. Build-specific blocks apply
to these documents as they do to individual pages.

Use `::: builds beta-20100104-fixed` or `::: ids 720` followed by a closing
`:::` to restrict a block. Previously published files under `pages/<type>/specific/`
still display on mapped ID pages. New edits use the shared document at
`pages/<type>/general/<topic>.json`.

For GitHub sign-in, register a GitHub App with the callback URL
`https://fusionfall.wiki/api/auth/callback`. Set `PUBLIC_SITE_ORIGIN` to
`https://fusionfall.wiki` and `GITHUB_APP_CLIENT_ID` to the App's client ID
in the Pages environment. Add `GITHUB_APP_CLIENT_SECRET` and
`SESSION_SIGNING_KEY` as encrypted secrets. Generate an independent session
key with `openssl rand -hex 32`. For staging, use its exact HTTPS origin,
register its callback URL, and use a separate session key.

Set the GitHub App's visibility to public so players can authorize sign-in.
Players only need to authorize the app when they sign in through the wiki.
After setup, test login from `https://fusionfall.wiki` with a GitHub account
outside the app owner's account or organization.

For saves, give the App Contents read/write permission and install it only on
the prose repository. Add `GITHUB_APP_ID` and `GITHUB_APP_INSTALLATION_ID`
as text variables and the full generated PEM as the `GITHUB_APP_PRIVATE_KEY`
secret. Create `dev` from `main` if needed. The save service commits to
`dev`; maintainers handle promotions to `main`.

### Player prose releases

The prose repository releases daily at 00:15 UTC and through
**Actions → Release player prose → Run workflow**. It merges new prose from
`dev` into `main` and publishes a ZIP named for the UTC release date.
Runs skip when the branches have no new prose, attribution, or license changes.
Additional releases on the same day receive a numeric suffix.
Review redistribution rights for referenced images before publication.
Optional image credits and rights can be committed in
`image-attribution.json`. Key each record by its ZIP path
(`images/uploads/<key>` or `images/icons/<key>`) and use fields such as
`creator`, `sourceUrl`, and `license`.

The prose workflow uses its own repository's built-in Actions token to
promote the snapshot and publish the release. Release progress and errors
appear in the prose repository's Actions tab.

The exporter and local ZIP instructions live in
[OpenFusionWikiProse](https://github.com/FinnHornhoover/OpenFusionWikiProse#zip-releases).
Keep the release workflow on that repository's default branch. Set
`FFWIKI_BASE_URL` in its Actions variables if the wiki origin differs from
`https://fusionfall.wiki`.

### 3D previews (R2)

Models, textures, animations and audio share a content-addressed R2 pool across builds
and releases. Entity recipes stay with the Pages data. The viewer loads on demand;
missing client models retain their normal icon-only pages.
The Outfit Picker page has a tall viewer above animation controls, equipped-item
cards and the same card search as Combinations. Selecting an item replaces its slot.
Item and set pages can open it with their outfit preselected; their
3D dialogs show the original outfit. Gender restrictions, hat cutouts and vehicle
poses apply.
The viewer opens in a modal (full viewport on small screens), with grouped
animations, seeking and play/pause controls. Playback loops immediately at 1×.
Animation choices follow the equipped weapon or vehicle;
partial layers and body-shape controls stay internal.
Format 6 adds a Fire weapon control with muzzle flashes, projectiles and impacts,
plus Standard/Battery choices. Ordinary bullets, rockets and grenades follow their
client timing and trajectories, with a virtual target and floor for previews.
Firing uses internal attack layers, retains movement, and restores the selected
animation and playback position. Retrobution throws the equipped weapon model.
Format 7 adds opt-in animation/weapon sounds and separate map Ambience/Music controls.
Audio stops with hidden/closed viewers; seeking stays silent. Music streams, while
short sounds use a bounded decoded cache. Ogg files share the existing R2 pool.
Format 8 adds melee ribbons between the weapon's source attachment points, with
client end-event timing and Retrobution's per-weapon colours. Older packs omit ribbons.
Vehicle pages show mounted boy/girl previews with board or scooter rider motions;
vehicle models retain their own default animations and texture variants.
Vehicle trails use the client attachment points during movement animations,
with forward/backward travel simulated in place. Idle poses have no trails.
Only selected clips and required composition controls enter the shared asset pool.
Area pages preview layered terrain, grass, animated scenery, moving platforms and
mesh effects, with orbit, pan and overhead views. Format 5 packs add bounded
scripted and native particles, ribbon trails, source blend modes, curves and atlas
frames. Particle and draw-call budgets limit browser work. Both pack versions
share the existing asset pool. NPCs, monsters and eggs use InfoPacks spawn positions and facing.
Custom VFX use native scrolling, rotation, flipbooks, distortion, masks and gradients.
The world map's 3D view streams nearby terrain and one detailed tile, with lower mobile budgets.
Overview markers focus nearby idle models on tap; category toggles and bounded
loading keep mobile views usable. Patrols and combat are not simulated.
Tiles and terrain buffers share the R2 pool; terrain shader textures use lossless
PNG to preserve blend weights through the browser decoder.

After feature completion, enable production previews:

1. Create a Standard R2 bucket and connect `assets.<your-domain>` to it.
2. Allow CORS `GET`/`HEAD` from the wiki's origin. Add a cache rule making all
   assets on that hostname eligible for caching (including `.glb` and `.bin`).
3. Set repository variables `FFWIKI_OBJECTS_URL=https://assets.<your-domain>`
   and `R2_BUCKET=<bucket-name>`.
4. Set secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` using an R2 API token
   with Object Read & Write permission for that bucket. The existing
   `CLOUDFLARE_ACCOUNT_ID` supplies the account.

The workflow uses the matching FFObjectPacks release tag and validates format and
catalog revision. Identical fixed-build preview folders share the non-fixed data; differing
folders and outfit catalogs remain separate. The site passes size/file-count checks
before R2 publication. Uploads use 48 workers (override with the repository variable
`R2_UPLOAD_CONCURRENCY`), skip existing assets, and retain older deployment assets.
`npm run upload:objects` runs publication alone.

Compiled previews and terrain are cached per build in `.cache/objects/compiled-v2`.
Actions restores the latest snapshot; per-build fingerprints decide what to reuse.
After publishing assets, Actions saves a replacement and removes older preview
snapshots for that branch. Each build retains one current preview and terrain cache.
R2 stores browser assets only; missing assets rebuild affected caches. Local builds
reuse the same disk cache. The first run populates it.

Set `FFWIKI_REBUILD_PREVIEWS=true` to force compilation. Local `/objects` builds
reuse previews only when their asset files exist locally. ObjectPacks releases
contain every nonfixed build ZIP with matching InfoPacks names. ZIP-only releases
remain supported.

Publication gzip-compresses GLB/BIN/JSON files when smaller and sets `Content-Encoding`.
URLs and decoded bytes stay the same. Cached copies live in `.cache/objects/gzip-v1`;
`.cache/objects/publication.json` records upload sizes. To prepare and measure locally
without uploading: `npm run build -w build && node build/dist/objects/compress.js`.

For local iteration after generating wiki data, with extracted Format 4–8 packs:

```bash
FFWIKI_RELEASE=release-41 \
FFWIKI_OBJECT_PACKS=/tmp/ff-format4/packs \
FFWIKI_BUILDS=beta-20100104,beta-20111013,retrobution npm run build:previews
npm run dev
```

Local overrides use `/objects` and do not enforce release revision matching.
The development server serves `.cache/objects/pool` without copying assets into
Pages. Regenerate data before starting the server. Preview coverage is recorded
in `site/public/data/<build>/previews/coverage.json`, with area diagnostics under
`previews/areas/coverage.json`.
Next: coverage fixes, then production rollout.

### Cloudflare Pages config files

Two static files in `site/public/` shape Pages' behavior:

- **`_redirects`** — SPA fallback: `/* /index.html 200`. Real files are served first; this catches React Router routes like `/<build>/missions/3`.
- **`_headers`** — per-path `Cache-Control`:
  - `/assets/*`, `/icons/*`, `/minimap/*`: `max-age=31536000, immutable`
  - `/data/*`, `/builds.json`: `max-age=300, stale-while-revalidate=86400`
  - `/sitemap.xml`, `/sitemaps/*`, `/robots.txt`: `max-age=3600`
  - `/`, `/index.html`: `max-age=0, must-revalidate`

## Repo layout

```
build/                  TypeScript pipeline
  src/
    download.ts         FFInfoPacks GitHub release fetch
    icons.ts            md5-dedupe icon images
    minimap.ts          OFDropEditor minimap fetch
    manifest.ts         BuildEntry + slug derivation
    normalize/          one file per entity type
    chunk.ts            chunked per-entity emission
site/                   Vite + React + MDX
  public/               static assets + generated data (gitignored)
  src/
    components/         shared UI
    data/               hooks + typed JSON contracts
    pages/              routes
    templates/          per-entity-type MDX layouts
```
