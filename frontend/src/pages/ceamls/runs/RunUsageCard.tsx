// CEAMLS: the CPU and the memory that one run used, over the time it
// worked. The numbers are those of the container `run` of its runner pod.
// No other run works in it at the same time, but the runner itself counts,
// and so does the memory that the runs before this one left in use. The
// tiles are those of a virtual machine (vms/UsageCard.tsx).
import * as React from 'react';
import { Card, CardBody, CardTitle, Content, Grid, GridItem } from '@patternfly/react-core';
import { formatBytes } from '#~/pages/ceamls/buckets/format';
import { SERIES_A, Sparkline, Tile, last, useSeries } from '#~/pages/ceamls/vms/UsageCard';
import type { Point } from '#~/pages/ceamls/vms/UsageCard';
import { usageQueries } from './api';
import type { Run } from './types';

type Props = {
  ns: string;
  run: Run;
  /** The command works now. */
  working: boolean;
  now: number;
};

/** The seconds that one CPU number covers: the `[2m]` of usageQueries. */
const CPU_MEAN = 120;

const peak = (points: Point[]): number | undefined =>
  points.length ? Math.max(...points.map((p) => p.y)) : undefined;

const RunUsageCard: React.FC<Props> = ({ ns, run, working, now }) => {
  const started = run.started ?? 0;
  // The window: from the start of the command to its end, or to now in steps of 30 seconds.
  const end = working ? Math.ceil(now / 30) * 30 : run.ended || started;
  const seconds = Math.max(end - started, 0);
  const range = React.useMemo(
    () => ({
      label: 'The run',
      seconds: Math.max(seconds, 120),
      step: Math.max(30, Math.ceil(seconds / 240)),
    }),
    [seconds],
  );
  const active = started > 0 && !!run.pod && seconds >= 60;
  const queries = React.useMemo(() => usageQueries(ns, run.pod ?? ''), [ns, run.pod]);
  const [cpuAll, cpuLoaded] = useSeries(active, ns, queries.cpu, range, end * 1000);
  const [memoryAll, memoryLoaded] = useSeries(active, ns, queries.memory, range, end * 1000);
  // The pod may have run other commands before this one. Each CPU number is
  // the mean of the two minutes before it, so the first that has nothing of
  // another command comes two minutes after the start.
  const cpu = React.useMemo(
    () => cpuAll.filter((p) => p.x >= (started + CPU_MEAN) * 1000),
    [cpuAll, started],
  );
  const memory = React.useMemo(
    () => memoryAll.filter((p) => p.x >= started * 1000),
    [memoryAll, started],
  );

  let note: string | undefined;
  if (!started) {
    note = run.ended ? 'The run never started.' : 'The run has not started.';
  } else if (seconds < 60) {
    note = working
      ? 'The first numbers come after a minute.'
      : 'The run was too short to measure. The cluster reads the use of a pod every 30 seconds.';
  } else if (cpuLoaded && memoryLoaded && cpu.length === 0 && memory.length === 0) {
    note = 'The cluster no longer keeps the numbers of this run.';
  }

  const cpuValue = working ? last(cpu) : peak(cpu);
  const memoryValue = working ? last(memory) : peak(memory);
  const word = working ? 'now' : 'at most';

  return (
    <Card data-testid="ceamls-run-usage">
      <CardTitle>What it used</CardTitle>
      <CardBody>
        {note ? (
          <Content component="p">{note}</Content>
        ) : (
          <>
            <Grid hasGutter>
              <GridItem md={6}>
                <Tile
                  title="CPU"
                  big={cpuValue !== undefined ? `${cpuValue.toFixed(2)} CPUs` : '—'}
                  small={word}
                >
                  <Sparkline
                    title="CPU in use"
                    series={[
                      {
                        name: 'CPU',
                        points: cpu,
                        color: SERIES_A,
                        text: (v) => `${v.toFixed(2)} CPUs`,
                      },
                    ]}
                  />
                </Tile>
              </GridItem>
              <GridItem md={6}>
                <Tile
                  title="Memory of the runner"
                  big={memoryValue !== undefined ? formatBytes(memoryValue) : '—'}
                  small={word}
                >
                  <Sparkline
                    title="Memory in use"
                    series={[
                      { name: 'Memory', points: memory, color: SERIES_A, text: formatBytes },
                    ]}
                  />
                </Tile>
              </GridItem>
            </Grid>
            <Content component="small" className="pf-v6-u-mt-sm">
              {working
                ? 'From the start of the command until now. Updates every 30 seconds.'
                : 'From the start of the command to its end.'}{' '}
              {seconds < CPU_MEAN + 30
                ? 'A CPU number is the mean of two minutes, so the first comes after that.'
                : ''}
            </Content>
          </>
        )}
      </CardBody>
    </Card>
  );
};

export default RunUsageCard;
