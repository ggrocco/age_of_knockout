// One worker of scripts/train-pool.js: waits for a task, takes its items from the shared counter until none is left,
// checks in, and waits again. train()'s state arrives on the worker's port; it is picked up (without the event loop,
// which this loop never returns to) before the first item of a task set up after it was sent.
import { workerData, parentPort, receiveMessageOnPort } from 'node:worker_threads';
import { runTask } from '../src/ai/learned/train.js';
import { CTL } from './train-pool.js';

const { ctl, port } = workerData;
let gen = 0, setup = 0, state = null;
parentPort.postMessage('ready');
for (;;) {
  Atomics.wait(ctl, CTL.gen, gen);
  gen = Atomics.load(ctl, CTL.gen);
  if (Atomics.load(ctl, CTL.stop)) break;
  const task = Atomics.load(ctl, CTL.task), count = Atomics.load(ctl, CTL.count);
  for (let k; (k = Atomics.add(ctl, CTL.next, 1)) < count;) {
    while (setup !== Atomics.load(ctl, CTL.setup)) {
      const message = receiveMessageOnPort(port);
      if (message) { state = message.message; setup++; } else Atomics.wait(ctl, CTL.stop, 0, 1);
    }
    try { runTask(state, task, k); } catch (error) { console.error(error); Atomics.store(ctl, CTL.failed, 1); }
  }
  Atomics.add(ctl, CTL.finished, 1);
  Atomics.notify(ctl, CTL.finished);
}
port.close();
