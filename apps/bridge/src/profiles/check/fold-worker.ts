// A held-out fold thread (`profiles check --threads`; task CHECKSPEED, user 2026-11-28 Q3): builds the chain's input
// from its work module (`chainWork(args)`: estimators are functions, never structured-cloned) as soon as it starts,
// while the main thread runs the full chain; then takes its init (the statistics the main thread measured) and runs each fold it is given (`foldRows`), answering its rows; a
// closure fold (`profiles closure --threads`, CLOSURETHREADS) answers its reads (`closureFoldReads`). The sessions arrive without their
// projections: a statistic missing from the handed ones is a bug, never measured here.
import { parentPort, workerData } from 'node:worker_threads';
import type { ChainInput } from '../learn/chain.ts';
import { closureFoldReads } from './closure.ts';
import { chainOfWork, foldRows, rssMb, type FoldThreadInit, type FoldWorkerData, type FromFoldWorker, type ToFoldWorker } from './held-out.ts';

function start(data: FoldWorkerData): void {
  const port = parentPort;
  if (port === null) throw new Error('fold-worker must run as a worker thread');
  const chain = chainOfWork(data.work);
  let ready: Promise<{ input: ChainInput; init: FoldThreadInit }> | undefined;
  // messages are handled in order: each fold waits for the init before it
  let queue: Promise<void> = Promise.resolve();
  port.on('message', (m: ToFoldWorker) => {
    if (m.kind === 'init') {
      ready = chain.then((c) => {
        const stats = new Map(m.stats);
        // the sessions have no projection here: a statistic not handed over would be measured on none
        const get = (k: string): unknown => {
          if (!stats.has(k)) throw new Error(`fold thread: a statistic missing from the ones handed over: ${k}`);
          return stats.get(k);
        };
        return { input: { ...c, sessions: m.once, stats: { get, set: (k: string, v: unknown) => void stats.set(k, v) } }, init: m };
      });
      return;
    }
    const at = ready;
    queue = queue.then(async () => {
      let answer: FromFoldWorker;
      try {
        if (at === undefined) throw new Error('fold thread: a fold before its init');
        const { input, init } = await at;
        const started = performance.now();
        const result = m.job.kind === 'rows' ? foldRows(input, init.once, m.unit) : closureFoldReads(input, init.once, m.unit, m.job.levels, m.job.asOf);
        answer = { index: m.index, result, seconds: (performance.now() - started) / 1000, rssMb: rssMb() };
      } catch (error) {
        answer = { index: m.index, error: error instanceof Error ? (error.stack ?? error.message) : String(error) };
      }
      port.postMessage(answer);
    });
  });
}

if ((workerData as Partial<FoldWorkerData> | null)?.foldWorker === true) start(workerData as FoldWorkerData);
