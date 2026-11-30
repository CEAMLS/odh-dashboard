// CEAMLS: what the Runs page works out from a record and from a pod. No
// React and no calls in this file, so the tests cover all of it.
import type { ChangedFile, Run, RunnerPod, State } from './types';

export const LABEL = 'ceamls.morgan.edu/';
export const RUNNER_LABEL = `${LABEL}runner`;

// ---------------------------------------------------------------------
// The frames of a runner (cli/src/wire.rs): one byte for the kind, four
// bytes for the length, then the payload. The output of a run is kept in
// these frames, in the runner and in the bucket.
// ---------------------------------------------------------------------

export const FRAME = {
  ASK: 'Q',
  BYE: '.',
  ANSWER: 'A',
  INFO: 'I',
  OUT: 'O',
  ERR: 'E',
  EXIT: 'X',
  DONE: 'Z',
  FAIL: '!',
} as const;

export type Frame = { kind: string; payload: Uint8Array };

export const frame = (kind: string, payload: Uint8Array = new Uint8Array(0)): Uint8Array => {
  const out = new Uint8Array(payload.length + 5);
  out[0] = kind.charCodeAt(0);
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
};

/** Frames out of bytes that arrive in pieces of any size. */
export class FrameDecoder {
  private buf = new Uint8Array(0);

  push(bytes: Uint8Array): Frame[] {
    const all = new Uint8Array(this.buf.length + bytes.length);
    all.set(this.buf);
    all.set(bytes, this.buf.length);
    const frames: Frame[] = [];
    let at = 0;
    while (all.length - at >= 5) {
      const len = new DataView(all.buffer, all.byteOffset + at + 1, 4).getUint32(0);
      if (all.length - at < 5 + len) {
        break;
      }
      frames.push({
        kind: String.fromCharCode(all[at]),
        payload: all.subarray(at + 5, at + 5 + len),
      });
      at += 5 + len;
    }
    this.buf = all.subarray(at);
    return frames;
  }
}

/** A frame of the output is at most this long (wire.rs, CHUNK). */
const MOST = 256 * 1024;
const OUTPUT_KINDS = [FRAME.OUT, FRAME.ERR, FRAME.INFO].map((k) => k.charCodeAt(0));

/**
 * The first place in the last bytes of an output from which whole frames
 * go on to the very end. The end of a long output is read from the bucket
 * at a byte that falls inside a frame, so the start has to be found. -1
 * when there is none.
 */
export const frameStart = (bytes: Uint8Array): number => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const most = Math.min(bytes.length, MOST + 5);
  for (let start = 0; start < most; start++) {
    let at = start;
    while (at + 5 <= bytes.length && OUTPUT_KINDS.includes(bytes[at])) {
      const len = view.getUint32(at + 1);
      if (len > MOST) {
        break;
      }
      at += 5 + len;
    }
    if (at === bytes.length) {
      return start;
    }
  }
  return -1;
};

// ---------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------

const SIGNALS = [130, 137, 143];

export const hasEnded = (run: Run): boolean => run.exit !== null && run.exit !== undefined;

/**
 * A run with no end whose runner is gone, or that waits for a runner whose
 * Job is gone. `ceamls job list` writes the end of such a run into its
 * record. The page only shows it.
 */
export const isLost = (run: Run, pods: string[], jobs: string[], now: number): boolean => {
  if (run.lost) {
    return true;
  }
  if (hasEnded(run)) {
    return false;
  }
  if (run.pod) {
    return !pods.includes(run.pod);
  }
  // A run is written down a moment before its Job is made.
  return now - (run.created ?? 0) > 30 && !jobs.includes(`run-${run.id}`);
};

/** The run works or waits, and its runner or its Job is there. */
export const isLive = (run: Run, pods: string[], jobs: string[], now: number): boolean =>
  !hasEnded(run) && !isLost(run, pods, jobs, now);

export const runState = (run: Run, pods: string[], jobs: string[], now: number): State => {
  if (isLost(run, pods, jobs, now)) {
    return { word: 'Lost', tone: 'warn' };
  }
  if (!hasEnded(run)) {
    return run.started ? { word: 'Running', tone: 'work' } : { word: 'Waiting', tone: 'wait' };
  }
  const code = run.exit ?? 0;
  if (code === 0) {
    return { word: 'Ended', tone: 'ok' };
  }
  if (SIGNALS.includes(code)) {
    return { word: 'Stopped', tone: 'off' };
  }
  return { word: `Failed (${code})`, tone: 'bad' };
};

/** Seconds as "45 s", "12 min" or "3 h 20 min", the way `ceamls job list` writes them. */
export const spanText = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  if (s < 120) {
    return `${s} s`;
  }
  if (s < 7200) {
    return `${Math.floor(s / 60)} min`;
  }
  if (s < 2 * 86400) {
    return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  }
  return `${Math.floor(s / 86400)} days`;
};

/** How long the run waited before it started, in seconds. Undefined for a record with no times. */
export const waited = (run: Run, now: number): number | undefined => {
  if (!run.created) {
    return undefined;
  }
  return (run.started || run.ended || now) - run.created;
};

/** How long the command worked, in seconds. Undefined when it never started. */
export const ran = (run: Run, now: number): number | undefined => {
  if (!run.started) {
    return undefined;
  }
  return (run.ended || now) - run.started;
};

const PLAIN = /^[A-Za-z0-9_@%+=:,./-]+$/;
// What a shell changes between double quotes.
const CHANGES = /["$`\\!]/;

const quoted = (word: string): string => {
  if (PLAIN.test(word)) {
    return word;
  }
  if (!word.includes("'")) {
    return `'${word}'`;
  }
  return CHANGES.test(word) ? `'${word.replace(/'/g, `'\\''`)}'` : `"${word}"`;
};

/** The command as one line that a shell reads the same way. */
export const commandText = (run: Run): string => (run.command ?? []).map(quoted).join(' ');

/** The folder of the run, with the place inside it where the person stood. */
export const folderText = (run: Run): string => {
  if (!run.folder) {
    return '';
  }
  return run.inside ? `${run.folder}/${run.inside}` : run.folder;
};

/** The person of a run: the email when the record has it, else what a runner says, else the short name. */
export const personOf = (run: Run, people: Record<string, string>): string =>
  run.person || people[run.owner] || run.owner;

/** The run is one of mine: by the email in the record, or by my short name. */
export const isMine = (run: Run, email: string, owner: string | undefined): boolean =>
  (!!run.person && run.person.toLowerCase() === email.toLowerCase()) ||
  (!!owner && run.owner === owner);

/** The runs that have every word of the search in their id, command, folder, person or state. */
export const searchRuns = (runs: Run[], text: string, describe: (run: Run) => string[]): Run[] => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return runs;
  }
  return runs.filter((run) => {
    const hay = [run.id, commandText(run), folderText(run), ...describe(run)]
      .join('\n')
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
};

// ---------------------------------------------------------------------
// A runner
// ---------------------------------------------------------------------

/** "5615m" as 5.615, "2" as 2. */
const cores = (q: string | undefined): number => {
  const m = /^(\d+(?:\.\d+)?)(m?)$/.exec((q ?? '').trim());
  if (!m) {
    return 0;
  }
  return m[2] ? Number(m[1]) / 1000 : Number(m[1]);
};

const UNITS: Record<string, number> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
};

const bytesOf = (q: string | undefined): number => {
  const m = /^(\d+(?:\.\d+)?)([A-Za-z]*)$/.exec((q ?? '').trim());
  if (!m) {
    return 0;
  }
  return Number(m[1]) * (UNITS[m[2]] ?? 1);
};

export type RunnerSize = {
  /** What a run in it may use: the limits of the pod. */
  cpus: number;
  memoryBytes: number;
  gpus: number;
  /** It holds less than that of the project quota now: it gave its CPUs and memory back. */
  small: boolean;
};

export const runnerSize = (pod: RunnerPod): RunnerSize => {
  const res = pod.spec?.containers?.[0]?.resources;
  // 2001m is the limit of a runner of 2 CPUs that changes its size.
  const cpus = Math.round(cores(res?.limits?.cpu));
  const memoryBytes = bytesOf(res?.limits?.memory);
  return {
    cpus,
    memoryBytes,
    gpus: Number(res?.limits?.['nvidia.com/gpu'] ?? 0) || 0,
    small:
      cores(res?.requests?.cpu) < cpus * 0.5 && bytesOf(res?.requests?.memory) < memoryBytes * 0.5,
  };
};

export const sizeText = (size: RunnerSize): string => {
  const gib = Math.round((size.memoryBytes / 1024 ** 3) * 10) / 10;
  const gpus =
    size.gpus === 0 ? '' : size.gpus === 1 ? ', 1 GPU share' : `, ${size.gpus} GPU shares`;
  return `${size.cpus} ${size.cpus === 1 ? 'CPU' : 'CPUs'}, ${gib} GiB${gpus}`;
};

const envOf = (pod: RunnerPod, name: string): string | undefined =>
  pod.spec?.containers?.[0]?.env?.find((e) => e.name === name)?.value;

/** The seconds a runner keeps its size after its last run: `--keep` in its command. */
const keepSeconds = (pod: RunnerPod): number => {
  const command = pod.spec?.containers?.[0]?.command ?? [];
  const at = command.indexOf('--keep');
  return at >= 0 ? Number(command[at + 1]) || 0 : 0;
};

export const runnerPerson = (pod: RunnerPod): string =>
  pod.metadata?.annotations?.[`${LABEL}runner-person`] ?? '';

export const runnerOwner = (pod: RunnerPod): string =>
  pod.metadata?.labels?.[`${LABEL}runner-owner`] ?? '';

/** The Job of the runner. Deleting it stops the runner. */
export const runnerJob = (pod: RunnerPod): string | undefined =>
  pod.metadata?.ownerReferences?.find((o) => o.kind === 'Job')?.name ??
  pod.metadata?.labels?.['job-name'];

const seconds = (iso: string | undefined): number => (iso ? Date.parse(iso) / 1000 : 0);

export type RunnerState = State & {
  /** The run that works in it. */
  run?: Run;
  /** What happens next, as a sentence. */
  next?: string;
};

/**
 * What a runner does now, and when it gives its size back or leaves. The
 * runner counts its idle time from the end of its last run, and from its
 * own start when it has had no run.
 */
const STARTING = 15;

export const runnerState = (pod: RunnerPod, runs: Run[], now: number): RunnerState => {
  const name = pod.metadata?.name ?? '';
  if (pod.metadata?.deletionTimestamp) {
    return { word: 'Leaving', tone: 'wait' };
  }
  const phase = pod.status?.phase;
  if (phase === 'Pending') {
    const unplaced = pod.status?.conditions?.find(
      (c) => c.type === 'PodScheduled' && c.status === 'False',
    );
    return {
      word: 'Starting',
      tone: 'wait',
      next: unplaced?.message ? `No node has room yet: ${unplaced.message}` : undefined,
    };
  }
  if (phase !== 'Running') {
    return { word: phase === 'Succeeded' ? 'Left' : 'Failed', tone: 'off' };
  }
  const mine = runs.filter((r) => r.pod === name);
  const working = mine.find((r) => !hasEnded(r) && !r.lost);
  if (working) {
    if (working.started) {
      return { word: 'Running', tone: 'work', run: working };
    }
    // A runner starts a run in a few seconds. A run that does not start waits
    // until the project has room for the CPUs and the memory of the runner.
    return now - (working.created ?? now) < STARTING
      ? { word: 'Starting a run', tone: 'work', run: working }
      : { word: 'Waiting', tone: 'wait', run: working, next: 'Starts when the project has room' };
  }
  const idleSince = Math.max(seconds(pod.status?.startTime), ...mine.map((r) => r.ended ?? 0));
  const keep = keepSeconds(pod);
  const stays = envOf(pod, 'CEAMLS_STAYS');
  const size = runnerSize(pod);
  if (stays === undefined) {
    // It never changes its size: a runner with a GPU share.
    const left = idleSince + keep - now;
    return {
      word: 'Idle',
      tone: 'idle',
      next: left > 0 ? `Leaves in ${spanText(left)}` : 'Leaves now',
    };
  }
  if (!size.small) {
    const left = idleSince + keep - now;
    return {
      word: 'Idle',
      tone: 'idle',
      next:
        left > 0
          ? `Gives its CPUs and memory back in ${spanText(left)}`
          : 'Gives its CPUs and memory back now',
    };
  }
  const left = idleSince + keep + Number(stays) - now;
  return {
    word: 'Idle',
    tone: 'idle',
    next: `Holds no CPUs and no memory of the quota. ${
      left > 0 ? `Leaves in ${spanText(left)}` : 'Leaves now'
    }`,
  };
};

// ---------------------------------------------------------------------
// The files of a run
// ---------------------------------------------------------------------

/** The files without the empty directories, and their bytes. */
export const filesOf = (changed: ChangedFile[]): { files: ChangedFile[]; bytes: number } => {
  const files = changed.filter((f) => !f.dir);
  return { files, bytes: files.reduce((n, f) => n + (f.size || 0), 0) };
};

export type FilesPlace = 'bucket' | 'storing' | 'computer' | 'runner' | 'gone' | 'later';

/** The bytes of files that a runner keeps for a run that nobody waited for (cli/src/runner.rs, KEPT_FILES). */
export const KEPT_FILES = 10 * 1024 * 1024 * 1024;
/** The seconds a runner may need to put that much into the bucket. */
const STORING = 900;

/** Where the files of a run are, which decides what the page offers. */
export const filesPlace = (
  run: Run,
  live: boolean,
  podIsThere: boolean,
  now: number,
): FilesPlace => {
  if (live) {
    return 'later';
  }
  if (run.kept) {
    return 'bucket';
  }
  if (run.lost || !hasEnded(run)) {
    return 'gone';
  }
  if (!run.detach) {
    return 'computer';
  }
  if (!podIsThere) {
    return 'gone';
  }
  // The runner writes the end of the run first, then it puts the files into the bucket.
  const fits = (run.bytes ?? 0) <= KEPT_FILES;
  return fits && now - (run.ended ?? 0) < STORING ? 'storing' : 'runner';
};
