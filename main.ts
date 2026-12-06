// Token Radar (token-radar-01 entry). Node 22, standard library only.
//
// Reads the sealed snapshot, runs dashboard/model.js (the same file the page runs) to rank every
// pre-token protocol by implied launch value, and writes to /output (or MAKEFUN_OUTPUT_DIR):
//   board.json   the ranked board the gate checks
//   data.js      the snapshot figures the page feeds to the same model, plus board.json's values to verify
//   dashboard/   copied from this repository, screenshots/ likewise, then dossier.json last.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  return fallback;
}

function fail(msg: string): never {
  process.stderr.write(`token radar: ${msg}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

interface Protocol { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null }
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] }
interface Row { rank: number; slug: string; name: string; implied_value_usd: number; farm_steps: string[] }

const raw = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const snap: Snapshot = {
  as_of: String(raw.as_of),
  source: String(raw.source),
  floor_usd: Number(raw.floor_usd),
  watchlist: (raw.watchlist ?? []).filter((s) => typeof s === 'string'),
  protocols: (raw.protocols ?? []).filter((p) => p && typeof p.slug === 'string' && typeof p.name === 'string' && Number.isFinite(p.tvl_usd)).map((p) => ({
    slug: p.slug,
    name: p.name,
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [],
    tvl_usd: p.tvl_usd,
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  })),
};

// The page's own model file, run in a fresh context: one source of truth for the board and the page.
const sandbox: Record<string, unknown> = {};
runInNewContext(readFileSync(join(here, 'dashboard', 'model.js'), 'utf8'), sandbox, { filename: 'model.js' });
const model = sandbox.RadarModel as { build(s: Snapshot): { board: Row[] } };
const { board } = model.build(snap);

// The gate's board rows, checked before anything is written.
const slugs = new Set(board.map((r) => r.slug));
const missing = snap.watchlist.filter((s) => !slugs.has(s));
if (missing.length > 0) fail(`board misses watchlist slugs: ${missing.slice(0, 5).join(', ')}`);
if (board.length < 100 || board.length > 4000) fail(`board has ${board.length} rows`);
board.forEach((r, i) => {
  if (r.rank !== i + 1) fail(`row ${i} has rank ${r.rank}`);
  if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) fail(`${r.slug} outranks the row above it`);
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) fail(`${r.slug} implied ${r.implied_value_usd}`);
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`${r.slug} has ${r.farm_steps.length} steps`);
  for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) fail(`${r.slug} step of ${s.length} chars`);
});
if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) fail('every row has the same value');

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: 'peer-2', as_of: snap.as_of, rows: board })}\n`);
const check: Record<string, number> = {};
for (const r of board) check[r.slug] = r.implied_value_usd;
writeFileSync(join(out, 'data.js'), `window.SNAPSHOT=${JSON.stringify(snap)};\nwindow.BOARD_VALUES=${JSON.stringify(check)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images, hand in 3`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const early = board.filter((r) => !snap.watchlist.includes(r.slug)).length;
process.stdout.write(`token radar: ${snap.protocols.length} protocols, ${board.length} pre-token rows (${snap.watchlist.length} watchlist, ${early} more), top ${board[0]!.name} at $${board[0]!.implied_value_usd}\n`);
