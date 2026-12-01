// CEAMLS: what both pages of Runs read: the runner pods and their Jobs by a
// watch, and the records of the runs from the bucket of the project.
import * as React from 'react';
import { useUser } from '#~/redux/selectors';
import { ownerOf, useRunnerJobs, useRunnerPods, useRuns } from './api';
import type { RunsState } from './api';
import { isLive, isThere, runState, runnerOwner, runnerPerson } from './logic';
import type { Run, RunnerPod, State } from './types';

/** The time in seconds, read again every second while `fast`, else every 30 seconds. */
const useNow = (fast: boolean): number => {
  const [now, setNow] = React.useState(() => Date.now() / 1000);
  React.useEffect(() => {
    setNow(Date.now() / 1000);
    const id = setInterval(() => setNow(Date.now() / 1000), fast ? 1000 : 30000);
    return () => clearInterval(id);
  }, [fast]);
  return now;
};

export type RunsData = RunsState & {
  pods: RunnerPod[];
  /** The names of the pods a run can still work in, and of the Jobs. */
  podNames: string[];
  jobNames: string[];
  /**
   * The pods and the Jobs were read. Until then no run counts as lost, and
   * no page may call the runner that a record names: only the cluster says
   * which pods are runners.
   */
  clusterLoaded: boolean;
  clusterError?: Error;
  /** The email of a person by the short name of their records. */
  people: Record<string, string>;
  /** The short name of the records of the person who is signed in. */
  myOwner?: string;
  now: number;
  /** The state of a run, and whether it works or waits with its runner or its Job there. */
  stateOf: (run: Run) => State;
  liveOf: (run: Run) => boolean;
};

const useRunsData = (ns: string): RunsData => {
  const [pods, podsLoaded, podsError] = useRunnerPods(ns);
  const [jobs, jobsLoaded, jobsError] = useRunnerJobs(ns);
  const [busy, setBusy] = React.useState(true);
  const state = useRuns(ns, busy);
  const now = useNow(busy);
  const { username } = useUser();
  const [myOwner, setMyOwner] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    let live = true;
    void ownerOf(username).then((o) => {
      if (live) {
        setMyOwner(o);
      }
    });
    return () => {
      live = false;
    };
  }, [username]);

  const podNames = React.useMemo(
    () => pods.filter(isThere).map((p) => p.metadata?.name ?? ''),
    [pods],
  );
  const jobNames = React.useMemo(() => jobs.map((j) => j.metadata?.name ?? ''), [jobs]);
  const people = React.useMemo(() => {
    const map: Record<string, string> = {};
    pods.forEach((p) => {
      if (runnerOwner(p) && runnerPerson(p)) {
        map[runnerOwner(p)] = runnerPerson(p);
      }
    });
    if (myOwner) {
      map[myOwner] = username;
    }
    return map;
  }, [pods, myOwner, username]);

  const clusterLoaded = podsLoaded && jobsLoaded;
  // Until the pods and the Jobs were read, the runner of each run counts as there.
  const there = React.useCallback(
    (run: Run): [string[], string[]] =>
      clusterLoaded ? [podNames, jobNames] : [[run.pod ?? ''], [`run-${run.id}`]],
    [clusterLoaded, podNames, jobNames],
  );
  const stateOf = React.useCallback((run: Run) => runState(run, ...there(run), now), [there, now]);
  const liveOf = React.useCallback((run: Run) => isLive(run, ...there(run), now), [there, now]);
  const anyLive =
    pods.length > 0 || state.runs.some((r) => isLive(r, ...there(r), Date.now() / 1000));
  React.useEffect(() => {
    setBusy(anyLive);
  }, [anyLive]);

  return {
    ...state,
    pods,
    podNames,
    jobNames,
    clusterLoaded,
    clusterError: podsError ?? jobsError,
    people,
    myOwner,
    now,
    stateOf,
    liveOf,
  };
};

export default useRunsData;
