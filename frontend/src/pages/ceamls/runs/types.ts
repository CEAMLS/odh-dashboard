// CEAMLS: the objects of the Runs page. A run is a command that
// `ceamls run` started from a folder on a person's computer. Its record is
// a small JSON file in the bucket of the project. A runner is the pod that
// runs work in (the cluster repo: planning/jobs.md, cli/src/wire.rs).
import type { K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';

/** The record of a run, as the runner wrote it, with the short name of its person. */
export type Run = {
  id: string;
  /** The short name of the person in the bucket: the start of the SHA-256 of the email. */
  owner: string;
  command?: string[];
  folder?: string;
  /** Where the person stood inside the folder. */
  inside?: string;
  size?: string;
  /** Nobody waits for it. */
  detach?: boolean;
  /** Its runner left before it ended. */
  lost?: boolean;
  /** The files it wrote are in the bucket, in its record. */
  kept?: boolean;
  /** The pod it works in, "" while it waits in the queue. */
  pod?: string;
  /** The email of the person, missing in an older record. */
  person?: string;
  image?: string;
  /** Seconds since 1970; 0 when it has not happened. */
  created?: number;
  started?: number;
  ended?: number;
  /**
   * Milliseconds since 1970, 0 in the record of an older build. `asked` is when the
   * person started the command. `created` is later: it is when the record was written,
   * after the runner, the room and the files of the folder were there.
   */
  askedMs?: number;
  startedMs?: number;
  endedMs?: number;
  /** null while it waits or works. */
  exit?: number | null;
  files?: number;
  bytes?: number;
};

export type RunList = { bucket: string; runs: Run[] };

/** A file that a run wrote, from `changed.json` in its record. */
export type ChangedFile = { path: string; size: number; dir?: boolean };

type Quantities = Record<string, string | undefined>;

export type RunnerPod = K8sResourceCommon & {
  spec?: {
    nodeName?: string;
    containers?: {
      name?: string;
      image?: string;
      command?: string[];
      env?: { name: string; value?: string }[];
      resources?: { requests?: Quantities; limits?: Quantities };
    }[];
  };
  status?: {
    phase?: string;
    startTime?: string;
    conditions?: { type: string; status: string; reason?: string; message?: string }[];
  };
};

export type RunnerJob = K8sResourceCommon;

export type Tone = 'ok' | 'work' | 'wait' | 'idle' | 'off' | 'bad' | 'warn';

/** A state as a word, and the kind of icon that goes with it. */
export type State = { word: string; tone: Tone };
