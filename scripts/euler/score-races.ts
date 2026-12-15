// usage: node score-races.ts <data dir> — the race recordings `score.sbatch` scores, biggest first, one path per line:
// every stored race (each feed) that is complete, not in the exclude list and holds enough laps for a forecast case (the
// first predict lap is 3, `forecast-score`'s minPredictLap, so its shortest horizon needs lap 4). What it skips goes to stderr.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';

const FEWEST_LAPS = 4;
type Row = { uid: string; weekend: string; path: string | null; laps: number | null };
type Db = { prepare(sql: string): { all(): Row[] } };
const Database = createRequire(new URL('../../apps/bridge/package.json', import.meta.url))('better-sqlite3') as new (path: string, o: { readonly: boolean }) => Db;

const dir = process.argv[2];
if (dir === undefined) throw new Error('usage: score-races.ts <data dir>');
const list = join(dir, 'exclude-start-practice.json');
const excluded = new Set(existsSync(list) ? (JSON.parse(readFileSync(list, 'utf8')) as { sessions: { sessionUid: string; weekendId: string }[] }).sessions.map((s) => `${s.sessionUid}/${s.weekendId}`) : []);
const rows = new Database(join(dir, 'pitwall.db'), { readonly: true })
  .prepare(
    `select s.session_uid uid, s.weekend_id weekend, s.pwrec_path path,
       (select count(distinct json_extract(f.record, '$.lapNumber')) from facts f
        where f.session_uid = s.session_uid and f.weekend_id = s.weekend_id and f.player_car = s.player_car and f.list = 'laps') laps
     from sessions s where s.kind = 'race' and s.complete = 1 order by s.started_at, s.pwrec_path`,
  )
  .all();
const races: { path: string; bytes: number }[] = [];
let left = 0;
for (const r of rows) {
  if (excluded.has(`${r.uid}/${r.weekend}`)) {
    left += 1;
    continue;
  }
  if (r.path === null || !existsSync(r.path)) throw new Error(`the recording of race ${r.uid}/${r.weekend} is missing: ${r.path}`);
  if ((r.laps ?? 0) < FEWEST_LAPS) console.error(`skipped, ${r.laps ?? 0} laps: ${basename(r.path)}`);
  else races.push({ path: r.path, bytes: statSync(r.path).size });
}
console.error(`${races.length} races to score, ${left} in the exclude list`);
for (const r of races.sort((a, b) => b.bytes - a.bytes)) console.log(r.path);
