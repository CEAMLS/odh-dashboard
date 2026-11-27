// CEAMLS: what a system container uses: CPU, memory and the space on its
// disk over the last hour (or 6 or 24). The card is the one of a virtual
// machine (vms/UsageCard.tsx) with other queries: the numbers come from the
// container `machine` of the pod and from the disk, not from KubeVirt.
// There is no GPU tile: no page of the hub has a GPU query for one pod yet.
import * as React from 'react';
import { GridItem } from '@patternfly/react-core';
import { formatBytes } from '#~/pages/ceamls/vms/api';
import {
  SERIES_A,
  Sparkline,
  Tile,
  UsageFrame,
  last,
  useSeries,
  useUsageView,
} from '#~/pages/ceamls/vms/UsageCard';
import { usageQueries } from './api';

type Props = {
  ns: string;
  /** The machine's name, as the person knows it. */
  name: string;
  /** The machine runs; the charts update while it does. */
  running: boolean;
  cpus?: number;
  memoryBytes?: number;
};

const UsageCard: React.FC<Props> = ({ ns, name, running, cpus, memoryBytes }) => {
  const view = useUsageView(running);
  const { range, end } = view;
  const queries = React.useMemo(() => usageQueries(ns, name), [ns, name]);
  const [cpu] = useSeries(true, ns, queries.cpu, range, end);
  const [mem] = useSeries(true, ns, queries.memory, range, end);
  const [diskUsed] = useSeries(true, ns, queries.diskUsed, range, end);
  const [diskSize] = useSeries(true, ns, queries.diskSize, range, end);

  const cpuNow = last(cpu);
  const cpuPct = cpuNow !== undefined && cpus ? Math.round((cpuNow / cpus) * 100) : undefined;
  const cpuPoints = React.useMemo(
    () => (cpus ? cpu.map((p) => ({ x: p.x, y: (p.y / cpus) * 100 })) : cpu),
    [cpu, cpus],
  );
  const memNow = last(mem);
  const usedNow = last(diskUsed);
  const sizeNow = last(diskSize);
  const diskPct =
    usedNow !== undefined && sizeNow ? Math.round((usedNow / sizeNow) * 100) : undefined;

  return (
    <UsageFrame view={view} running={running}>
      <GridItem md={4}>
        <Tile
          title="CPU"
          big={
            cpuPct !== undefined
              ? `${cpuPct} %`
              : cpuNow !== undefined
              ? `${cpuNow.toFixed(2)} CPUs`
              : '—'
          }
          small={cpus ? `of ${cpus} ${cpus === 1 ? 'CPU' : 'CPUs'}` : undefined}
        >
          <Sparkline
            title="CPU use"
            series={[
              {
                name: 'CPU',
                points: cpuPoints,
                color: SERIES_A,
                text: (v) => (cpus ? `${Math.round(v)} %` : `${v.toFixed(2)} CPUs`),
              },
            ]}
          />
        </Tile>
      </GridItem>
      <GridItem md={4}>
        <Tile
          title="Memory"
          big={memNow !== undefined ? formatBytes(memNow) : '—'}
          small={memoryBytes ? `of ${formatBytes(memoryBytes)}` : undefined}
        >
          <Sparkline
            title="Memory in use"
            series={[{ name: 'Memory', points: mem, color: SERIES_A, text: formatBytes }]}
          />
        </Tile>
      </GridItem>
      <GridItem md={4}>
        <Tile
          title="Disk"
          big={usedNow !== undefined ? formatBytes(usedNow) : '—'}
          small={
            sizeNow
              ? `of ${formatBytes(sizeNow)}${diskPct !== undefined ? ` (${diskPct} %)` : ''}`
              : undefined
          }
        >
          <Sparkline
            title="Disk space in use"
            series={[{ name: 'Disk', points: diskUsed, color: SERIES_A, text: formatBytes }]}
          />
        </Tile>
      </GridItem>
    </UsageFrame>
  );
};

export default UsageCard;
