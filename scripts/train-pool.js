// Worker threads for train() (src/ai/learned/train.js):
//
//   const pool = await createPool(availableParallelism() - 1);
//   const net = train(data, { ...options, pool });   // the same net as without the pool, only sooner
//   await pool.close();
//
// train() posts its state (all on SharedArrayBuffers) to every worker once per call, then runs each task (a batch's
// shard gradients, the parameter updates, the held-out logits) as numbered items that the workers and the main thread
// take one at a time from a shared counter. The main thread blocks on Atomics.wait until every worker has checked in, so
// train() stays synchronous and no worker is ever still busy with one task when the next is set up.
import { Worker, MessageChannel } from 'node:worker_threads';
import { runTask } from '../src/ai/learned/train.js';

// The control words, shared by the main thread and the workers.
export const CTL = { gen: 0, task: 1, count: 2, next: 3, finished: 4, setup: 5, failed: 6, stop: 7 };
const STUCK_MS = 300000; // no task item takes this long: a worker that has not checked in by then is gone

export async function createPool(workers) {
  const ctl = new Int32Array(new SharedArrayBuffer(8 * Int32Array.BYTES_PER_ELEMENT));
  const threads = Array.from({ length: Math.max(0, workers) }, () => {
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(new URL('./train-pool-worker.js', import.meta.url),
      { workerData: { ctl, port: port2 }, transferList: [port2] });
    worker.unref();
    return { worker, port: port1 };
  });
  // Each worker says when it has loaded; a worker that fails to load fails the pool here, not in the middle of a run. A
  // worker that dies later is reported once the main thread is back in its event loop (run() times out first).
  await Promise.all(threads.map(({ worker }) => new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.on('error', error => { console.error('training worker:', error); reject(error); });
  })));
  let state = null;
  function run(task, count) {
    Atomics.store(ctl, CTL.task, task);
    Atomics.store(ctl, CTL.count, count);
    Atomics.store(ctl, CTL.next, 0);
    Atomics.store(ctl, CTL.finished, 0);
    Atomics.add(ctl, CTL.gen, 1);
    Atomics.notify(ctl, CTL.gen);
    for (let k; (k = Atomics.add(ctl, CTL.next, 1)) < count;) runTask(state, task, k);
    for (let done; (done = Atomics.load(ctl, CTL.finished)) < threads.length;) {
      if (Atomics.wait(ctl, CTL.finished, done, STUCK_MS) === 'timed-out') throw new Error('a training worker stopped answering');
    }
    if (Atomics.load(ctl, CTL.failed)) throw new Error('a training worker failed (its error is printed above)');
  }
  return {
    threads: threads.length + 1,
    // Shares train()'s state with the workers; returns what train() runs its tasks with.
    attach(next) {
      state = next;
      for (const { port } of threads) port.postMessage(state);
      Atomics.add(ctl, CTL.setup, 1);
      return { run };
    },
    async close() {
      Atomics.store(ctl, CTL.stop, 1);
      Atomics.add(ctl, CTL.gen, 1);
      Atomics.notify(ctl, CTL.gen);
      await Promise.all(threads.map(({ worker }) => worker.terminate()));
    },
  };
}
