// CEAMLS: the snapshots of a system container: take one, put the disk back
// to one, delete one. Five per machine at most. The card is the one of a
// virtual machine (vms/SnapshotsCard.tsx) with another source: a snapshot
// is a VolumeSnapshot of the machine's disk, and a restore deletes the disk
// and makes it again from the snapshot. That needs a stopped machine, so
// Restore is offered only then.
//
// The restore runs in this browser tab, as the signed-in person. If the tab
// closes after the old disk is deleted and before the new one is made, the
// machine has no disk until the person restores the snapshot again. So the
// browser asks before it closes or reloads the tab while a restore runs.
import * as React from 'react';
import { SnapshotsPanel } from '#~/pages/ceamls/vms/SnapshotsCard';
import type { SnapshotSource } from '#~/pages/ceamls/vms/SnapshotsCard';
import { SNAPSHOT_NOTE, defaultSnapshotName } from '#~/pages/ceamls/vms/api';
import {
  containerName,
  containerSnapshotState,
  createContainerSnapshot,
  deleteContainerSnapshot,
  restoreContainerSnapshot,
  snapshotName,
  useContainerSnapshots,
} from './api';
import type { DeploymentKind } from './types';

type Props = {
  ns: string;
  machine: DeploymentKind;
  /** The machine is stopped: no replica asked for and no pod left. */
  stopped: boolean;
  /** The page is told while a restore runs, so it can show "Restoring". */
  onRestoring: (restoring: boolean) => void;
};

const SnapshotsCard: React.FC<Props> = ({ ns, machine, stopped, onRestoring }) => {
  const name = containerName(machine);
  const [snapshots, loaded, loadError] = useContainerSnapshots(ns, name);
  const [restoring, setRestoring] = React.useState(false);
  React.useEffect(() => {
    if (!restoring) {
      return undefined;
    }
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [restoring]);
  const tellRestoring = React.useCallback(
    (now: boolean) => {
      setRestoring(now);
      onRestoring(now);
    },
    [onRestoring],
  );
  const source: SnapshotSource = {
    items: snapshots.map((s) => ({
      id: s.metadata?.name ?? '',
      name: snapshotName(name, s),
      uid: s.metadata?.uid,
      taken: s.status?.creationTime ?? s.metadata?.creationTimestamp,
      note: s.metadata?.annotations?.[SNAPSHOT_NOTE],
      state: containerSnapshotState(s),
    })),
    loaded,
    loadError,
    // The object is named sc-<machine>-<snapshot>, so the date alone is enough.
    defaultName: (taken) => defaultSnapshotName('', taken),
    nameMax: 63,
    take: (snapshot, note) => createContainerSnapshot(ns, machine, snapshot, note),
    restore: (id) => restoreContainerSnapshot(ns, name, id),
    remove: (id) => deleteContainerSnapshot(ns, id),
    restoreBlocked: stopped ? undefined : 'To restore a snapshot, stop the machine first.',
    words: {
      empty:
        'No snapshots. Take one before a risky change: an upgrade, a script that edits the system. To restore a snapshot, stop the machine first.',
      restoreWarning:
        'What is on the disk now is lost: every file and every package from after the snapshot. The machine stays stopped. Start it when the restore is done.',
      restoring:
        'The disk is deleted and made again from the snapshot. Keep this tab open until it is done, and do not start the machine yet.',
      restored: 'The disk is restored. Start the machine to use it.',
    },
  };
  return <SnapshotsPanel machine={name} source={source} onRestoring={tellRestoring} />;
};

export default SnapshotsCard;
