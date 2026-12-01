import {
  FRAME,
  FrameDecoder,
  MOST_FRAME,
  commandText,
  filesOf,
  filesPlace,
  frame,
  frameStart,
  isLost,
  isMine,
  isPodName,
  isThere,
  readChangedFiles,
  readRun,
  ran,
  runState,
  runnerSize,
  runnerState,
  searchRuns,
  sizeText,
  spanText,
  waited,
} from '#~/pages/ceamls/runs/logic';
import { objectUrl } from '#~/pages/ceamls/buckets/api';
import type { Run, RunnerPod } from '#~/pages/ceamls/runs/types';

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const read = (b: Uint8Array): string => String.fromCharCode(...b);

const join = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  parts.forEach((p) => {
    out.set(p, at);
    at += p.length;
  });
  return out;
};

const run = (over: Partial<Run> = {}): Run => ({
  id: 'k3v9x2ab',
  owner: '0123456789abcdef',
  command: ['python', 'train.py'],
  folder: 'thesis',
  pod: 'runner-a',
  created: 1000,
  started: 1010,
  ended: 0,
  exit: null,
  ...over,
});

const runner = (over: {
  requests?: Record<string, string>;
  limits?: Record<string, string>;
  env?: { name: string; value?: string }[];
  phase?: string;
  startTime?: string;
}): RunnerPod => ({
  apiVersion: 'v1',
  kind: 'Pod',
  metadata: { name: 'runner-a' },
  spec: {
    containers: [
      {
        name: 'run',
        command: ['/opt/ceamls/ceamls', 'runner', 'serve', '--dir', '/ceamls', '--keep', '1800'],
        env: over.env ?? [{ name: 'CEAMLS_STAYS', value: '604800' }],
        resources: {
          requests: over.requests ?? { cpu: '2', memory: '8Gi' },
          limits: over.limits ?? { cpu: '2001m', memory: '8Gi' },
        },
      },
    ],
  },
  status: { phase: over.phase ?? 'Running', startTime: over.startTime ?? '1970-01-01T00:10:00Z' },
});

describe('the frames of a runner', () => {
  it('reads frames that arrive in pieces', () => {
    const bytes = join(frame(FRAME.OUT, text('hello ')), frame(FRAME.ERR, text('world')));
    const decoder = new FrameDecoder();
    const first = decoder.push(bytes.subarray(0, 7));
    const rest = decoder.push(bytes.subarray(7));
    expect(first).toHaveLength(0);
    expect(rest.map((f) => f.kind)).toEqual(['O', 'E']);
    expect(read(rest[0].payload)).toBe('hello ');
    expect(read(rest[1].payload)).toBe('world');
  });

  it('writes the length of a frame as four bytes, the high byte first', () => {
    expect(Array.from(frame(FRAME.BYE))).toEqual([46, 0, 0, 0, 0]);
    expect(Array.from(frame(FRAME.OUT, text('ab')))).toEqual([79, 0, 0, 0, 2, 97, 98]);
  });

  it('finds the first whole frame in the end of an output', () => {
    const whole = join(
      frame(FRAME.OUT, text('the first line\n')),
      frame(FRAME.OUT, text('O\u0000\u0000\u0000\u0001 looks like a frame\n')),
      frame(FRAME.INFO, text('the run ended')),
    );
    // From a byte inside the first frame, the next frame is where reading begins.
    const firstLength = 5 + 'the first line\n'.length;
    expect(frameStart(whole.subarray(3))).toBe(firstLength - 3);
    // From inside the second frame, whose text looks like the head of a frame.
    expect(frameStart(whole.subarray(firstLength + 5))).toBe(
      whole.length - (5 + 'the run ended'.length) - firstLength - 5,
    );
    expect(frameStart(whole)).toBe(0);
    expect(frameStart(text('no frame in here'))).toBe(-1);
  });
});

describe('the state of a run', () => {
  const pods = ['runner-a'];
  it('says what a run does', () => {
    expect(runState(run(), pods, [], 1020).word).toBe('Running');
    expect(runState(run({ started: 0 }), pods, [], 1020).word).toBe('Waiting');
    expect(runState(run({ exit: 0, ended: 1100 }), [], [], 2000).word).toBe('Ended');
    expect(runState(run({ exit: 130, ended: 1100 }), [], [], 2000).word).toBe('Stopped');
    expect(runState(run({ exit: 137, ended: 1100 }), [], [], 2000)).toEqual({
      word: 'Killed',
      tone: 'bad',
    });
    expect(runState(run({ exit: 2, ended: 1100 }), [], [], 2000).word).toBe('Failed (2)');
  });

  it('calls a run lost when its runner is gone and it has no end', () => {
    expect(isLost(run(), [], [], 1020)).toBe(true);
    expect(isLost(run(), pods, [], 1020)).toBe(false);
    expect(isLost(run({ lost: true, exit: 137, ended: 1100 }), pods, [], 2000)).toBe(true);
    expect(runState(run(), [], [], 1020)).toEqual({ word: 'Lost', tone: 'warn' });
  });

  it('gives a run in the queue a moment before its Job is there', () => {
    const queued = run({ pod: '', started: 0 });
    expect(isLost(queued, [], [], 1010)).toBe(false);
    expect(isLost(queued, [], ['run-k3v9x2ab'], 5000)).toBe(false);
    expect(isLost(queued, [], [], 5000)).toBe(true);
  });

  it('counts how long a run waited and worked', () => {
    expect(waited(run(), 1500)).toBe(10);
    expect(ran(run(), 1500)).toBe(490);
    expect(ran(run({ ended: 1100, exit: 0 }), 1500)).toBe(90);
    expect(waited(run({ started: 0 }), 1500)).toBe(500);
    expect(ran(run({ started: 0 }), 1500)).toBeUndefined();
  });

  it('writes a time span the way ceamls job list does', () => {
    expect(spanText(45)).toBe('45 s');
    expect(spanText(119)).toBe('119 s');
    expect(spanText(720)).toBe('12 min');
    expect(spanText(3 * 3600 + 20 * 60)).toBe('3 h 20 min');
    expect(spanText(3 * 86400)).toBe('3 days');
  });

  it('writes a command so that a shell reads the same words', () => {
    expect(commandText(run())).toBe('python train.py');
    expect(commandText(run({ command: ['sh', '-c', 'echo a b'] }))).toBe("sh -c 'echo a b'");
    expect(commandText(run({ command: ['python', '-c', "print('a b')"] }))).toBe(
      `python -c "print('a b')"`,
    );
    expect(commandText(run({ command: ['sh', '-c', "echo '$HOME'"] }))).toBe(
      "sh -c 'echo '\\''$HOME'\\'''",
    );
  });

  it('finds runs by every word of a search', () => {
    const runs = [run(), run({ id: 'zzzz0000', command: ['make', 'test'], folder: 'paper' })];
    const describe = (r: Run) => [r.id === 'zzzz0000' ? 'Failed (2)' : 'Running'];
    expect(searchRuns(runs, 'train thesis', describe).map((r) => r.id)).toEqual(['k3v9x2ab']);
    expect(searchRuns(runs, 'failed', describe).map((r) => r.id)).toEqual(['zzzz0000']);
    expect(searchRuns(runs, '  ', describe)).toHaveLength(2);
    expect(searchRuns(runs, 'train paper', describe)).toHaveLength(0);
  });

  it('knows my runs by my place in the bucket, not by the email in a record', () => {
    expect(isMine(run(), '0123456789abcdef')).toBe(true);
    expect(isMine(run({ person: 'ada@morgan.edu' }), 'ffffffffffffffff')).toBe(false);
    expect(isMine(run(), undefined)).toBe(false);
  });
});

describe('a record that anyone in the project can write', () => {
  const record = { id: 'k3v9x2ab', owner: '0123456789abcdef', exit: 0, pod: 'run-k3v9x2ab-x7x2p' };

  it('keeps what ceamls writes', () => {
    expect(readRun({ ...record, command: ['python', 'a b'], ended: 5, kept: true })).toMatchObject({
      ...record,
      command: ['python', 'a b'],
      ended: 5,
      kept: true,
      detach: false,
      person: '',
    });
    expect(readRun({ ...record, pod: '' })?.pod).toBe('');
    expect(readRun({ ...record, exit: undefined })?.exit).toBeNull();
  });

  it.each([
    null,
    [],
    'x',
    { ...record, id: '../../x' },
    { ...record, id: 'a; rm -rf ~' },
    { ...record, id: '..' },
    { ...record, owner: '..' },
    { ...record, owner: 5 },
    { ...record, pod: 'x/%2e%2e/%2e%2e/victim/pods/y/exec?command=sh&z=' },
    { ...record, pod: '..' },
    { ...record, pod: 'a"}' },
  ])('leaves out %j', (value) => {
    expect(readRun(value)).toBeUndefined();
  });

  it('gives a wrong value its default', () => {
    const got = readRun({
      ...record,
      command: { map: 1 },
      folder: {},
      created: 1e300,
      started: -5,
      ended: 'now',
      exit: 1.5,
      files: null,
      kept: 'yes',
    });
    expect(got).toMatchObject({
      command: [],
      folder: '',
      created: 0,
      started: 0,
      ended: 0,
      exit: null,
      files: 0,
      kept: false,
    });
    expect(commandText(readRun({ ...record, command: [null, 'ls', 5] }) ?? run())).toBe('ls');
  });

  it('keeps only the files that are inside the folder, each one once', () => {
    const files = readChangedFiles([
      { path: 'out/model.pt', size: 5 },
      { path: 'out/model.pt', size: 6 },
      { path: '../../../x', size: 1 },
      { path: 'a/./b' },
      { path: '/etc/passwd' },
      { path: '' },
      { path: 5 },
      null,
      { path: 'logs', dir: true },
      { path: 'b', size: 'big' },
    ]);
    expect(files).toEqual([
      { path: 'out/model.pt', size: 5, dir: false },
      { path: 'logs', size: 0, dir: true },
      { path: 'b', size: 0, dir: false },
    ]);
    expect(readChangedFiles({ path: 'x' })).toEqual([]);
  });

  it('gives no address to an object whose name leads elsewhere', () => {
    expect(objectUrl('p', 'b', 'a/b c/d..e')).toBe(
      '/ceamls/api/storage/p/buckets/b/objects/a/b%20c/d..e',
    );
    expect(() => objectUrl('p', 'b', '.ceamls/runs/x/../../../../../k8s/meta.json')).toThrow();
    expect(() => objectUrl('p', 'b', './x')).toThrow();
  });
});

describe('a runner', () => {
  it('can have a run when it starts or works, and is not leaving', () => {
    expect(isThere(runner({ phase: 'Running' }))).toBe(true);
    expect(isThere(runner({ phase: 'Pending' }))).toBe(true);
    expect(isThere(runner({ phase: 'Succeeded' }))).toBe(false);
    const leaving = runner({ phase: 'Running' });
    leaving.metadata = { ...leaving.metadata, deletionTimestamp: '2026-11-30T00:00:00Z' };
    expect(isThere(leaving)).toBe(false);
    expect(isPodName('run-k3v9x2ab-x7x2p')).toBe(true);
  });

  it('reads its size from the limits of the pod', () => {
    const size = runnerSize(
      runner({ limits: { cpu: '2001m', memory: '8Gi', 'nvidia.com/gpu': '1' } }),
    );
    expect(size).toEqual({ cpus: 2, memoryBytes: 8 * 1024 ** 3, gpus: 1, small: false });
    expect(sizeText(size)).toBe('2 CPUs, 8 GiB, 1 GPU share');
    expect(runnerSize(runner({ requests: { cpu: '10m', memory: '64Mi' } })).small).toBe(true);
  });

  it('says which run works in it', () => {
    const state = runnerState(runner({}), [run()], 1020);
    expect(state.word).toBe('Running');
    expect(state.run?.id).toBe('k3v9x2ab');
  });

  it('says that a run waits for room when it does not start', () => {
    const waiting = run({ started: 0, created: 1000 });
    expect(runnerState(runner({}), [waiting], 1005).word).toBe('Starting a run');
    const state = runnerState(runner({}), [waiting], 1060);
    expect(state.word).toBe('Waiting');
    expect(state.next).toBe('Starts when the project has room');
    expect(state.run?.id).toBe('k3v9x2ab');
  });

  it('says when an idle runner gives its size back', () => {
    // It started at 600 and its last run ended at 1100. It keeps its size for 1800 seconds.
    const state = runnerState(runner({}), [run({ exit: 0, ended: 1100 })], 1100 + 600);
    expect(state.word).toBe('Idle');
    expect(state.next).toBe('Gives its CPUs and memory back in 20 min');
  });

  it('says when a runner that gave its size back leaves', () => {
    const small = runner({ requests: { cpu: '10m', memory: '64Mi' } });
    const state = runnerState(small, [], 600 + 1800 + 86400);
    expect(state.next).toBe('Holds no CPUs and no memory of the quota. Leaves in 6 days');
  });

  it('says when a runner with a GPU share leaves', () => {
    const gpu = runner({ env: [], limits: { cpu: '4', memory: '16Gi', 'nvidia.com/gpu': '1' } });
    expect(runnerState(gpu, [], 600 + 300).next).toBe('Leaves in 25 min');
  });

  it('says why a runner does not start', () => {
    const pending: RunnerPod = {
      ...runner({ phase: 'Pending' }),
      status: {
        phase: 'Pending',
        conditions: [{ type: 'PodScheduled', status: 'False', message: 'Insufficient cpu' }],
      },
    };
    expect(runnerState(pending, [], 700)).toEqual({
      word: 'Starting',
      tone: 'wait',
      next: 'No node has room yet: Insufficient cpu',
    });
  });
});

describe('the files of a run', () => {
  it('counts files, not empty directories', () => {
    expect(
      filesOf([
        { path: 'out/model.pt', size: 100 },
        { path: 'out/empty', size: 0, dir: true },
        { path: 'log.txt', size: 5 },
      ]),
    ).toEqual({
      files: [
        { path: 'out/model.pt', size: 100 },
        { path: 'log.txt', size: 5 },
      ],
      bytes: 105,
    });
  });

  it('says where the files are', () => {
    const ended = run({ exit: 0, ended: 1100 });
    expect(filesPlace(run(), true, true, 1000)).toBe('later');
    expect(filesPlace({ ...ended, detach: true, kept: true }, false, false, 5000)).toBe('bucket');
    expect(filesPlace(ended, false, true, 5000)).toBe('computer');
    // The runner puts the files into the bucket after it wrote the end of the run.
    expect(filesPlace({ ...ended, detach: true, bytes: 5 }, false, true, 1110)).toBe('storing');
    expect(filesPlace({ ...ended, detach: true, bytes: 5 }, false, true, 5000)).toBe('runner');
    expect(filesPlace({ ...ended, detach: true, bytes: 2 ** 40 }, false, true, 1110)).toBe(
      'runner',
    );
    expect(filesPlace({ ...ended, detach: true }, false, false, 1110)).toBe('gone');
    expect(filesPlace(run(), false, false, 5000)).toBe('gone');
  });
});

describe('output that is made to be slow or large', () => {
  it('refuses a frame that is longer than any frame', () => {
    const bytes = new Uint8Array(5);
    bytes[0] = FRAME.OUT.charCodeAt(0);
    new DataView(bytes.buffer).setUint32(1, MOST_FRAME + 1);
    expect(() => new FrameDecoder().push(bytes)).toThrow();
  });

  it('joins a frame that comes one byte at a time, with the frames around it', () => {
    const decoder = new FrameDecoder();
    const all = join(
      frame(FRAME.OUT, text('one')),
      frame(FRAME.DONE),
      frame(FRAME.ERR, text('three')),
    );
    const got = Array.from(all).flatMap((b) => decoder.push(new Uint8Array([b])));
    expect(got.map((f) => [f.kind, read(f.payload)])).toEqual([
      [FRAME.OUT, 'one'],
      [FRAME.DONE, ''],
      [FRAME.ERR, 'three'],
    ]);
  });

  it('finds the start in 4 MiB of short frames with no end in less than a second', () => {
    const one = frame(FRAME.OUT);
    const bytes = new Uint8Array(4 * 1024 * 1024);
    for (let at = 0; at + 5 <= bytes.length; at += 5) {
      bytes.set(one, at);
    }
    const before = performance.now();
    expect(frameStart(bytes)).toBe(-1);
    expect(performance.now() - before).toBeLessThan(1000);
  });
});
