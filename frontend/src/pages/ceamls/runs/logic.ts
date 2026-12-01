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

/**
 * No frame is longer than this. The longest is EXIT, with the list of up to
 * 100,000 files. Anyone in the project can start a pod that answers as a
 * runner does, and a length can say 4 GiB.
 */
export const MOST_FRAME = 64 * 1024 * 1024;

/** Frames out of bytes that arrive in pieces of any size. */
export class FrameDecoder {
  private pieces: Uint8Array[] = [];

  private held = 0;

  /** How many bytes the next frame needs, as far as they tell it. */
  private needed = 5;

  /** Throws when a frame is longer than any frame can be. */
  push(bytes: Uint8Array): Frame[] {
    this.pieces.push(bytes);
    this.held += bytes.length;
    // A long frame comes in many pieces. They are joined once, when all of it is there.
    if (this.held < this.needed) {
      return [];
    }
    const all = new Uint8Array(this.held);
    let end = 0;
    this.pieces.forEach((p) => {
      all.set(p, end);
      end += p.length;
    });
    const frames: Frame[] = [];
    let at = 0;
    this.needed = 5;
    while (all.length - at >= 5) {
      const len = new DataView(all.buffer, all.byteOffset + at + 1, 4).getUint32(0);
      if (len > MOST_FRAME) {
        throw new Error('The runner sent something that is not an answer.');
      }
      if (all.length - at < 5 + len) {
        this.needed = 5 + len;
        break;
      }
      frames.push({
        kind: String.fromCharCode(all[at]),
        payload: all.subarray(at + 5, at + 5 + len),
      });
      at += 5 + len;
    }
    const rest = all.subarray(at);
    this.pieces = rest.length > 0 ? [rest] : [];
    this.held = rest.length;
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
  // From the end to the start, so each place is looked at once: whole frames
  // go on from a place when its frame ends at a place from which they do.
  const good = new Uint8Array(bytes.length + 1);
  good[bytes.length] = 1;
  for (let at = bytes.length - 5; at >= 0; at--) {
    if (OUTPUT_KINDS.includes(bytes[at])) {
      const len = view.getUint32(at + 1);
      if (len <= MOST && at + 5 + len <= bytes.length) {
        good[at] = good[at + 5 + len];
      }
    }
  }
  return good.subarray(0, Math.min(bytes.length, MOST + 5)).indexOf(1);
};

// ---------------------------------------------------------------------
// What the bucket says. Anyone in the project can write any object in its
// bucket, so a record is only what somebody wrote. The page that reads it
// may belong to a person with more rights, such as an administrator. Its
// words go into addresses and into commands to copy, so each word has to
// have the form that `ceamls` gives it.
// ---------------------------------------------------------------------

const RUN_ID = /^[a-z0-9]{1,32}$/;
const OWNER = /^[0-9a-f]{16}$/;
const POD_NAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

/** A name that a pod can have. It has no `/`, `%` or `?`, and is not `..`. */
export const isPodName = (name: string): boolean => POD_NAME.test(name);

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
// The end of what a date can hold, in seconds.
const MOST_TIME = 8.64e12;
const numberOf = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
const timeOf = (v: unknown, most = MOST_TIME): number => {
  const n = numberOf(v);
  return n <= most ? n : 0;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The record of a run, or undefined when it is not one that `ceamls` writes. */
export const readRun = (v: unknown): Run | undefined => {
  if (!isObject(v)) {
    return undefined;
  }
  const id = textOf(v.id);
  const owner = textOf(v.owner);
  const pod = textOf(v.pod);
  if (!RUN_ID.test(id) || !OWNER.test(owner) || (pod && !isPodName(pod))) {
    return undefined;
  }
  const { exit } = v;
  return {
    id,
    owner,
    pod,
    command: Array.isArray(v.command)
      ? v.command.filter((w): w is string => typeof w === 'string')
      : [],
    folder: textOf(v.folder),
    inside: textOf(v.inside),
    size: textOf(v.size),
    person: textOf(v.person),
    image: textOf(v.image),
    detach: v.detach === true,
    lost: v.lost === true,
    kept: v.kept === true,
    created: timeOf(v.created),
    started: timeOf(v.started),
    ended: timeOf(v.ended),
    askedMs: timeOf(v.asked_ms, MOST_TIME * 1000),
    startedMs: timeOf(v.started_ms, MOST_TIME * 1000),
    endedMs: timeOf(v.ended_ms, MOST_TIME * 1000),
    exit: typeof exit === 'number' && Number.isInteger(exit) ? exit : null,
    files: numberOf(v.files),
    bytes: numberOf(v.bytes),
  };
};

/** A path inside the folder, as the list of the files of a run has it. */
const isInside = (path: string): boolean =>
  path !== '' && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** The files in `changed.json`, without the entries that are no files of a run. */
export const readChangedFiles = (v: unknown): ChangedFile[] => {
  if (!Array.isArray(v)) {
    return [];
  }
  const seen = new Set<string>();
  const files: ChangedFile[] = [];
  v.forEach((f: unknown) => {
    if (!isObject(f)) {
      return;
    }
    const path = textOf(f.path);
    if (isInside(path) && !seen.has(path)) {
      seen.add(path);
      files.push({ path, size: numberOf(f.size), dir: f.dir === true });
    }
  });
  return files;
};

// ---------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------

// Ctrl-C and SIGTERM: someone stopped the run.
const STOPPED = [130, 143];

// SIGKILL: most of the time the memory was full, or the command did not end
// when a person stopped it. "Stopped" would hide the first one.
const KILLED = 137;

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
  if (STOPPED.includes(code)) {
    return { word: 'Stopped', tone: 'off' };
  }
  if (code === KILLED) {
    return { word: 'Killed', tone: 'bad' };
  }
  return { word: `Failed (${code})`, tone: 'bad' };
};

/**
 * How long something took, in seconds. `exact` is false when the record has only whole
 * seconds, as an older build of ceamls writes them.
 */
export type Span = { seconds: number; exact: boolean };

/** A time that needs no parts of a second, such as how long until a runner leaves. */
const wholeText = (seconds: number): string =>
  spanText({ seconds: Math.round(seconds), exact: false });

/**
 * A time as "350 ms", "4.2 s", "45 s", "12 min" or "3 h 20 min", the way `ceamls job list`
 * writes it. A time of 0 whole seconds is "<1 s".
 */
export const spanText = ({ seconds, exact }: Span): string => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  if (exact && ms < 1000) {
    return `${ms} ms`;
  }
  if (exact && ms < 10000) {
    return `${(Math.floor(ms / 100) / 10).toFixed(1)} s`;
  }
  const s = Math.floor(ms / 1000);
  if (s === 0) {
    return '<1 s';
  }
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

type Moment = { seconds: number; exact: boolean };

// The time in milliseconds, when it is the same moment as the whole seconds. An
// older build, or a page that stops a run, changes the seconds only.
const moment = (seconds: number, ms = 0): Moment =>
  ms && Math.floor(ms / 1000) === seconds
    ? { seconds: ms / 1000, exact: true }
    : { seconds, exact: false };

const between = (from: Moment, to: Moment): Span => {
  const exact = from.exact && to.exact;
  const seconds = exact
    ? to.seconds - from.seconds
    : Math.floor(to.seconds) - Math.floor(from.seconds);
  return { seconds: Math.max(0, seconds), exact };
};

/**
 * How long the run waited, from the moment the person started the command until the run
 * started: for a runner, for room in the project, and for the files of the folder.
 * Undefined when nobody knows: the record of an older build does not say when the person
 * asked, and the end of a lost run is when someone saw that its runner was gone.
 */
export const waited = (run: Run, now: number): Span | undefined => {
  if (!run.askedMs || (run.lost && !run.started)) {
    return undefined;
  }
  const asked = { seconds: run.askedMs / 1000, exact: true };
  if (run.started) {
    return between(asked, moment(run.started, run.startedMs));
  }
  // The time of a run that still waits or works counts in whole seconds.
  return between(asked, run.ended ? moment(run.ended, run.endedMs) : moment(now));
};

/**
 * How long the run worked, with the time its packages took. Undefined when it never
 * started, and for a lost run.
 */
export const ran = (run: Run, now: number): Span | undefined => {
  if (!run.started || run.lost) {
    return undefined;
  }
  return between(
    moment(run.started, run.startedMs),
    run.ended ? moment(run.ended, run.endedMs) : moment(now),
  );
};

/** When the person started the command, in seconds, as well as the record says it. */
export const askedAt = (run: Run): number => (run.askedMs ? run.askedMs / 1000 : run.created ?? 0);

/** The place of a run in the order of the starts. A run that has not started has the time it was asked for. */
export const startOrder = (run: Run): number =>
  run.started ? moment(run.started, run.startedMs).seconds : askedAt(run);

/**
 * The runs in the order of one value. A run with no value comes last in both directions.
 * Of two runs with the same value, the newer one comes first.
 */
export const sortRuns = (
  runs: Run[],
  valueOf: (run: Run) => string | number | undefined,
  direction: 'asc' | 'desc',
): Run[] =>
  runs
    .map((run) => ({ run, value: valueOf(run) }))
    .toSorted((a, b) => {
      const newer = askedAt(b.run) - askedAt(a.run);
      if (a.value === undefined || b.value === undefined) {
        return Number(a.value === undefined) - Number(b.value === undefined) || newer;
      }
      const order =
        typeof a.value === 'number' && typeof b.value === 'number'
          ? a.value - b.value
          : String(a.value).localeCompare(String(b.value));
      return (direction === 'desc' ? -order : order) || newer;
    })
    .map(({ run }) => run);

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

/**
 * The run is one of mine: its record is in my place in the bucket, where
 * my `ceamls job` looks. The email in a record is only for reading.
 */
export const isMine = (run: Run, owner: string | undefined): boolean =>
  !!owner && run.owner === owner;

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

/**
 * A run can still work in this pod. The rule is the one of `ceamls`
 * (`is_there` in cli/src/cmd/run.rs), so both say the same about a run.
 */
export const isThere = (pod: RunnerPod): boolean =>
  !pod.metadata?.deletionTimestamp && ['Pending', 'Running'].includes(pod.status?.phase ?? '');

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
      next: left > 0 ? `Leaves in ${wholeText(left)}` : 'Leaves now',
    };
  }
  if (!size.small) {
    const left = idleSince + keep - now;
    return {
      word: 'Idle',
      tone: 'idle',
      next:
        left > 0
          ? `Gives its CPUs and memory back in ${wholeText(left)}`
          : 'Gives its CPUs and memory back now',
    };
  }
  const left = idleSince + keep + Number(stays) - now;
  return {
    word: 'Idle',
    tone: 'idle',
    next: `Holds no CPUs and no memory of the quota. ${
      left > 0 ? `Leaves in ${wholeText(left)}` : 'Leaves now'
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
