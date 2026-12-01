// CEAMLS: the calls of the Runs page.
//
// - The runners are pods of the project, read with a watch.
// - The records of the runs are in the bucket of the project. The storage
//   API returns all of them in one call, and the output and the files of
//   one run as objects.
// - The output of a run that still works, and a stop, go through a
//   session with its runner: the hub's websocket proxy opens `ceamls
//   runner session` in the pod by exec, and the page talks to it in the
//   frames that `ceamls` uses (logic.ts).
import * as React from 'react';
import { k8sDeleteResource } from '@openshift/dynamic-plugin-sdk-utils';
import type { K8sModelCommon } from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { groupVersionKind } from '#~/api/k8sUtils';
import { PodModel } from '#~/api/models';
import useK8sWatchResourceList from '#~/utilities/useK8sWatchResourceList';
import type { CustomWatchK8sResult } from '#~/types';
import { ApiError, jsonCall, objectUrl, projectUrl, toApiError } from '#~/pages/ceamls/buckets/api';
import {
  FRAME,
  FrameDecoder,
  RUNNER_LABEL,
  frame,
  frameStart,
  hasEnded,
  isPodName,
  readChangedFiles,
  readRun,
} from './logic';
import type { Frame } from './logic';
import type { ChangedFile, Run, RunList, RunnerJob, RunnerPod } from './types';

/** The docs page on `ceamls run`. */
export const RUNS_DOC_URL = 'https://console.apps.ceamls.morgan.edu/docs/guides/run/';

export const JobModel: K8sModelCommon = {
  apiVersion: 'v1',
  apiGroup: 'batch',
  kind: 'Job',
  plural: 'jobs',
};

const runnerSelector = { matchLabels: { [RUNNER_LABEL]: 'true' } };

export const useRunnerPods = (ns: string): CustomWatchK8sResult<RunnerPod[]> =>
  useK8sWatchResourceList<RunnerPod[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(PodModel),
        namespace: ns,
        selector: runnerSelector,
      }),
      [ns],
    ),
    PodModel,
  );

/** The Jobs of the runners. A run that waits in the queue has a Job and no pod yet. */
export const useRunnerJobs = (ns: string): CustomWatchK8sResult<RunnerJob[]> =>
  useK8sWatchResourceList<RunnerJob[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(JobModel),
        namespace: ns,
        selector: runnerSelector,
      }),
      [ns],
    ),
    JobModel,
  );

/**
 * Stop a runner: without its Job, the pod goes too. The cluster keeps the
 * pods of a deleted Job unless the delete says otherwise, and it reads that
 * from the body of the call, not from its address, when there is a body.
 */
export const deleteRunnerJob = (ns: string, job: string): Promise<unknown> =>
  k8sDeleteResource({
    model: JobModel,
    payload: { kind: 'DeleteOptions', apiVersion: 'v1', propagationPolicy: 'Background' },
    queryOptions: { name: job, ns },
  });

// ---------------------------------------------------------------------
// The records in the bucket
// ---------------------------------------------------------------------

const RECORDS = '.ceamls/runs';

const recordKey = (run: Pick<Run, 'owner' | 'id'>, file: string): string =>
  `${RECORDS}/${run.owner}/${run.id}/${file}`;

export const listRuns = async (ns: string): Promise<RunList> => {
  const list = await jsonCall<{ bucket: string; runs: unknown[] }>(`${projectUrl(ns)}/runs`);
  return {
    bucket: list.bucket,
    runs: list.runs.map(readRun).filter((r): r is Run => r !== undefined),
  };
};

const FAST_MS = 3000;
const SLOW_MS = 15000;

export type RunsState = {
  runs: Run[];
  bucket: string;
  loaded: boolean;
  error?: ApiError;
  reload: () => void;
};

/**
 * The runs of the project, read again every few seconds while `busy` (a
 * run works or a runner is there), and every 15 seconds otherwise. A tab
 * in the background does not read.
 */
export const useRuns = (ns: string, busy: boolean): RunsState => {
  const [list, setList] = React.useState<RunList | undefined>(undefined);
  const [error, setError] = React.useState<ApiError | undefined>(undefined);
  const [tick, setTick] = React.useState(0);
  const reload = React.useCallback(() => setTick((n) => n + 1), []);

  React.useEffect(() => {
    setList(undefined);
    setError(undefined);
  }, [ns]);

  React.useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      if (document.hidden) {
        timer = setTimeout(read, FAST_MS);
        return;
      }
      listRuns(ns)
        .then((l) => {
          if (live) {
            setList(l);
            setError(undefined);
          }
        })
        .catch((e: unknown) => {
          if (live) {
            setError(toApiError(e));
          }
        })
        .finally(() => {
          if (live) {
            timer = setTimeout(read, busy ? FAST_MS : SLOW_MS);
          }
        });
    };
    read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ns, busy, tick]);

  return {
    runs: list?.runs ?? [],
    bucket: list?.bucket ?? '',
    loaded: list !== undefined || error !== undefined,
    error,
    reload,
  };
};

/** The address of a file that a run left in its record, for a download. */
export const keptFileUrl = (ns: string, bucket: string, run: Run, path: string): string =>
  objectUrl(ns, bucket, recordKey(run, `files/${path}`));

/** The files that a run wrote, from its record. None while the record has no list. */
export const readChanged = async (ns: string, bucket: string, run: Run): Promise<ChangedFile[]> => {
  const res = await fetch(objectUrl(ns, bucket, recordKey(run, 'changed.json')), {
    credentials: 'same-origin',
  });
  if (res.status === 404) {
    return [];
  }
  if (!res.ok || res.redirected) {
    throw new ApiError(res.status, `The list of the files could not be read (${res.status})`);
  }
  return readChangedFiles(await res.json());
};

/** The page shows at most this much of an output: its end. */
export const OUTPUT_TAIL = 4 * 1024 * 1024;

export type StoredOutput = {
  frames: Frame[];
  /** Bytes of the output that come before what was read. */
  skipped: number;
};

/**
 * The output of a run from its record in the bucket: the frames of its
 * last 4 MiB. Undefined when the record has no output (yet).
 */
export const readStoredOutput = async (
  ns: string,
  bucket: string,
  run: Run,
): Promise<StoredOutput | undefined> => {
  const res = await fetch(objectUrl(ns, bucket, recordKey(run, 'log')), {
    credentials: 'same-origin',
    headers: { Range: `bytes=-${OUTPUT_TAIL}` },
  });
  if (res.status === 404 || res.status === 416) {
    // 416: the output is empty, so there is no last byte to give.
    return res.status === 416 ? { frames: [], skipped: 0 } : undefined;
  }
  if (!res.ok || res.redirected) {
    throw new ApiError(res.status, `The output could not be read (${res.status})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  // "bytes 100-199/200": the part that came, and the size of the whole.
  const range = /bytes (\d+)-\d+\/\d+/.exec(res.headers.get('Content-Range') ?? '');
  const from = range ? Number(range[1]) : 0;
  let start = 0;
  if (from > 0) {
    start = frameStart(bytes);
    if (start < 0) {
      throw new ApiError(0, 'The end of the output could not be read.');
    }
  }
  return { frames: new FrameDecoder().push(bytes.subarray(start)), skipped: from + start };
};

// ---------------------------------------------------------------------
// A session with a runner
// ---------------------------------------------------------------------

// The exec protocol puts the stream number in the first byte of each message.
const STDIN = 0;
const STDOUT = 1;
const ERROR = 3;

const SESSION_COMMAND = ['/opt/ceamls/ceamls', 'runner', 'session', '--dir', '/ceamls'];

const sessionUrl = (ns: string, pod: string): string => {
  if (!isPodName(pod)) {
    throw new Error('The record of the run does not name a runner.');
  }
  const query = new URLSearchParams({ container: 'run', stdin: 'true', stdout: 'true' });
  SESSION_COMMAND.forEach((word) => query.append('command', word));
  return `${window.location.protocol.replace(/^http/i, 'ws')}//${
    window.location.host
  }/wss/k8s/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(
    pod,
  )}/exec?${query.toString()}`;
};

export type Ask = {
  op: 'logs' | 'cancel' | 'busy' | 'unqueue';
  id?: string;
  /** logs: stay until the run ends. cancel: end the command at once. */
  follow?: boolean;
  /** logs: begin this many bytes before the end of the output. */
  tail?: number;
};

export type Session = { close: () => void };

type SessionHandlers = {
  onFrame: (f: Frame) => void;
  /** The session is over. `error` says why, when it did not end by itself. */
  onEnd: (error?: string) => void;
};

/**
 * Ask a runner one question and hear its frames until it is done. The
 * runner ends a session with DONE and waits for our BYE, so that no
 * output is lost when its process ends.
 */
export const askRunner = (
  ns: string,
  pod: string,
  ask: Ask,
  { onFrame, onEnd }: SessionHandlers,
): Session => {
  let ws: WebSocket;
  try {
    ws = new WebSocket(sessionUrl(ns, pod), ['v4.channel.k8s.io']);
  } catch (e) {
    onEnd(e instanceof Error ? e.message : String(e));
    return { close: () => undefined };
  }
  ws.binaryType = 'arraybuffer';
  const decoder = new FrameDecoder();
  const text = new TextDecoder();
  let over = false;
  const end = (error?: string) => {
    if (over) {
      return;
    }
    over = true;
    onEnd(error);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  };
  const send = (kind: string, payload?: Uint8Array) => {
    const body = frame(kind, payload);
    const message = new Uint8Array(body.length + 1);
    message[0] = STDIN;
    message.set(body, 1);
    ws.send(message);
  };
  ws.onopen = () => send(FRAME.ASK, new TextEncoder().encode(JSON.stringify(ask)));
  ws.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
    if (typeof e.data === 'string' || over) {
      return;
    }
    const bytes = new Uint8Array(e.data);
    if (bytes.length < 2) {
      return;
    }
    if (bytes[0] === ERROR) {
      // The process in the pod ended: a Status object. Success is a plain exit.
      const status = text.decode(bytes.subarray(1));
      if (!/"status":"Success"/.test(status)) {
        end('The runner did not answer.');
      }
      return;
    }
    if (bytes[0] !== STDOUT) {
      return;
    }
    let frames: Frame[];
    try {
      frames = decoder.push(bytes.subarray(1));
    } catch (err) {
      end(err instanceof Error ? err.message : String(err));
      return;
    }
    for (const f of frames) {
      if (f.kind === FRAME.FAIL) {
        send(FRAME.BYE);
        end(text.decode(f.payload));
        return;
      }
      if (f.kind === FRAME.DONE) {
        send(FRAME.BYE);
        end();
        return;
      }
      onFrame(f);
    }
  };
  ws.onerror = () => end('The connection to the runner failed.');
  ws.onclose = () => end('The connection to the runner was lost.');
  return { close: () => end() };
};

/** One question with one answer, as a promise of the ANSWER frame's JSON. */
export const askOnce = (ns: string, pod: string, ask: Ask): Promise<unknown> =>
  new Promise((resolve, reject) => {
    let answer: unknown = {};
    askRunner(ns, pod, ask, {
      onFrame: (f) => {
        if (f.kind === FRAME.ANSWER) {
          try {
            answer = JSON.parse(new TextDecoder().decode(f.payload));
          } catch {
            answer = {};
          }
        }
      },
      onEnd: (error) => (error ? reject(new Error(error)) : resolve(answer)),
    });
  });

/** Whether a runner still copies the record of its last run into the bucket. */
export const runnerIsStoring = (ns: string, pod: string): Promise<boolean> =>
  askOnce(ns, pod, { op: 'busy' }).then(
    (a) => typeof a === 'object' && a !== null && 'storing' in a && a.storing === true,
  );

/**
 * Stop a run that works in a runner: an interrupt, as Ctrl-C does, or with
 * `now` the end of the command at once.
 */
export const stopRun = (ns: string, run: Run, now: boolean): Promise<unknown> =>
  askOnce(ns, run.pod ?? '', { op: 'cancel', id: run.id, follow: now });

/**
 * Stop a run that waits in the queue for a runner: without its Job no
 * runner comes for it, and its record gets its end, as `ceamls job cancel`
 * writes it. `helper` is a runner of the same person, which tells the
 * store of the nodes to drop the folder it carried for the run.
 */
export const stopWaitingRun = async (
  ns: string,
  bucket: string,
  run: Run,
  helper?: string,
): Promise<void> => {
  await deleteRunnerJob(ns, `run-${run.id}`).catch((e: unknown) => {
    // Without its Job the run has no runner to come, which is what a stop wants.
    if (!(e instanceof K8sStatusError && e.statusObject.code === 404)) {
      throw e;
    }
  });
  const url = objectUrl(ns, bucket, recordKey(run, 'meta.json'));
  // The record as it is now and with all it has: the list leaves out what
  // the page does not show, and the run may have got a runner meanwhile.
  const kept = await fetch(url, { credentials: 'same-origin' });
  if (!kept.ok || kept.redirected) {
    throw new ApiError(kept.status, `The record of the run could not be read (${kept.status})`);
  }
  const record: unknown = await kept.json();
  const latest = readRun(
    typeof record === 'object' && record !== null
      ? { ...record, id: run.id, owner: run.owner }
      : undefined,
  );
  if (typeof record !== 'object' || !latest) {
    throw new ApiError(0, 'The record of the run could not be read.');
  }
  if (hasEnded(latest)) {
    return;
  }
  if (latest.pod) {
    throw new ApiError(0, 'A runner took the run in this moment. Stop it again.');
  }
  const now = Date.now();
  const ended = {
    ...record,
    id: run.id,
    exit: 130,
    ended: Math.floor(now / 1000),
    // The name that the runner gives it (cli/src/wire.rs).
    // eslint-disable-next-line camelcase
    ended_ms: now,
  };
  const res = await fetch(url, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify(ended),
  });
  if (!res.ok) {
    throw new ApiError(res.status, `The end of the run could not be written (${res.status})`);
  }
  if (helper) {
    await askOnce(ns, helper, { op: 'unqueue', id: run.id }).catch(() => undefined);
  }
};

// ---------------------------------------------------------------------
// What a runner uses
// ---------------------------------------------------------------------

export const usageQueries = (ns: string, pod: string): { cpu: string; memory: string } => {
  const name = isPodName(pod) ? pod : '';
  const sel = `{namespace="${ns}",pod="${name}",container="run"}`;
  return {
    cpu: `sum(rate(container_cpu_usage_seconds_total${sel}[2m]))`,
    memory: `sum(container_memory_working_set_bytes${sel})`,
  };
};

/** The short name of a person in the bucket: the first 16 characters of the SHA-256 of the email. */
export const ownerOf = async (email: string): Promise<string | undefined> => {
  if (!email) {
    return undefined;
  }
  try {
    const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 16);
  } catch {
    // A page that is not served over HTTPS has no `subtle`.
    return undefined;
  }
};
