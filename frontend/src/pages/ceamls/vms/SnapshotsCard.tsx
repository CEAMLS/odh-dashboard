// CEAMLS: copies of the machine's disk at a moment: take one, put the disk
// back to one, delete one. Five per machine at most; they are not in the
// project's quota.
//
// SnapshotsPanel is the card itself. It knows nothing about the objects
// behind a snapshot: a SnapshotSource gives it the rows and the three
// changes. The default export is the card of a virtual machine. The card of
// a system container (containers/SnapshotsCard.tsx) gives the same panel
// its own source.
import * as React from 'react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  TextInput,
  Timestamp,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { ContentModal } from '@odh-dashboard/ui-core';
import { ConfirmDeleteModal } from '#~/pages/ceamls/buckets/common';
import {
  NAME_RE,
  SNAPSHOT_CAP,
  SNAPSHOT_NOTE,
  createSnapshot,
  defaultSnapshotName,
  deleteSnapshot,
  errorMessage,
  restoreSnapshot,
  snapshotState,
  useSnapshots,
} from './api';
import type { SnapshotState } from './api';
import VmStateLabel from './VmState';

/** One row of the card. */
export type SnapshotItem = {
  /** The name of the object, which restore and delete take. */
  id: string;
  /** The name the person gave the snapshot. */
  name: string;
  uid?: string;
  taken?: string;
  note?: string;
  state: SnapshotState;
};

/** What the card needs from the kind of machine. */
export type SnapshotSource = {
  items: SnapshotItem[];
  loaded: boolean;
  loadError?: Error;
  /** The name the Take dialog starts with; `taken` are the names in use. */
  defaultName: (taken: string[]) => string;
  /** The longest name a snapshot may have. */
  nameMax: number;
  take: (name: string, note: string) => Promise<unknown>;
  restore: (id: string) => Promise<void>;
  remove: (id: string) => Promise<unknown>;
  /** Set when a restore cannot start now. It says what the person does first. */
  restoreBlocked?: string;
  words: {
    /** The card without a snapshot. */
    empty: string;
    /** In the Restore dialog, after "The disk goes back to <time>." */
    restoreWarning: string;
    /** While the restore runs. */
    restoring: string;
    /** When the restore is done. */
    restored: string;
  };
};

const TakeModal: React.FC<{
  machine: string;
  source: SnapshotSource;
  taken: string[];
  onClose: () => void;
}> = ({ machine, source, taken, onClose }) => {
  const [name, setName] = React.useState(() => source.defaultName(taken));
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | undefined>(undefined);
  const nameOk = NAME_RE.test(name) && name.length <= source.nameMax;
  const dup = taken.includes(name);
  const run = () => {
    setBusy(true);
    setError(undefined);
    source
      .take(name, note)
      .then(onClose)
      .catch((e: unknown) => {
        setError(errorMessage(e));
        setBusy(false);
      });
  };
  return (
    <ContentModal
      variant="small"
      title={`Take a snapshot of ${machine}`}
      onClose={onClose}
      dataTestId="ceamls-snapshot-take"
      error={error}
      alertTitle="The request failed"
      contents={
        <Form
          onSubmit={(e) => {
            e.preventDefault();
            if (nameOk && !dup && !busy) {
              run();
            }
          }}
        >
          <Content component="p">
            A copy of the disk at this moment. The machine keeps running. Restore puts the disk back
            to this copy.
          </Content>
          <FormGroup label="Name" isRequired fieldId="ceamls-snapshot-name">
            <TextInput
              id="ceamls-snapshot-name"
              value={name}
              onChange={(_e, v) => setName(v)}
              validated={nameOk && !dup ? 'default' : 'error'}
              aria-label="Snapshot name"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem variant={nameOk && !dup ? 'default' : 'error'}>
                  {dup
                    ? 'A snapshot with this name exists.'
                    : 'Lowercase letters, digits and dashes.'}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          <FormGroup label="Note" fieldId="ceamls-snapshot-note">
            <TextInput
              id="ceamls-snapshot-note"
              value={note}
              onChange={(_e, v) => setNote(v)}
              placeholder="Before the CUDA upgrade"
              aria-label="Snapshot note"
            />
          </FormGroup>
          <Content component="small">
            {taken.length + 1} of {SNAPSHOT_CAP} after this one.
            {taken.length + 1 >= SNAPSHOT_CAP ? ' Delete an old snapshot before the next.' : ''}
          </Content>
        </Form>
      }
      buttonActions={[
        {
          label: 'Take snapshot',
          onClick: run,
          variant: 'primary',
          isDisabled: !nameOk || dup || busy,
          isLoading: busy,
          dataTestId: 'ceamls-snapshot-take-confirm',
        },
        { label: 'Cancel', onClick: onClose, variant: 'link', isDisabled: busy },
      ]}
    />
  );
};

const RestoreModal: React.FC<{
  machine: string;
  source: SnapshotSource;
  snapshot: SnapshotItem;
  onStart: () => void;
  onDone: (error?: string) => void;
  onClose: () => void;
}> = ({ machine, source, snapshot, onStart, onDone, onClose }) => {
  const [typed, setTyped] = React.useState('');
  const t = snapshot.taken;
  const run = () => {
    onStart();
    onClose();
    source
      .restore(snapshot.id)
      .then(() => onDone())
      .catch((e: unknown) => onDone(errorMessage(e)));
  };
  return (
    <ContentModal
      variant="small"
      title={`Restore ${snapshot.name}?`}
      titleIconVariant="warning"
      onClose={onClose}
      dataTestId="ceamls-snapshot-restore"
      contents={
        <Form
          onSubmit={(e) => {
            e.preventDefault();
            if (typed === machine) {
              run();
            }
          }}
        >
          <Content component="p">
            The disk goes back to {t ? <Timestamp date={new Date(t)} /> : 'the snapshot'}.{' '}
            {source.words.restoreWarning}
          </Content>
          <FormGroup label="Type the machine's name to continue" fieldId="ceamls-restore-confirm">
            <TextInput
              id="ceamls-restore-confirm"
              value={typed}
              onChange={(_e, v) => setTyped(v)}
              placeholder={machine}
              aria-label="The machine's name"
            />
          </FormGroup>
        </Form>
      }
      buttonActions={[
        {
          label: 'Restore',
          onClick: run,
          variant: 'danger',
          isDisabled: typed !== machine,
          dataTestId: 'ceamls-snapshot-restore-confirm',
        },
        { label: 'Cancel', onClick: onClose, variant: 'link' },
      ]}
    />
  );
};

type PanelProps = {
  /** The machine's name, as the person knows it. */
  machine: string;
  source: SnapshotSource;
  /** The page is told while a restore runs, so it can show "Restoring". */
  onRestoring: (restoring: boolean) => void;
};

export const SnapshotsPanel: React.FC<PanelProps> = ({ machine, source, onRestoring }) => {
  const { items, loaded, loadError } = source;
  const [take, setTake] = React.useState(false);
  const [toRestore, setToRestore] = React.useState<SnapshotItem | undefined>(undefined);
  const [toDelete, setToDelete] = React.useState<SnapshotItem | undefined>(undefined);
  const [restoring, setRestoring] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | undefined>(undefined);
  const names = items.map((s) => s.name);
  const full = items.length >= SNAPSHOT_CAP;
  const anyBusy = items.some((s) => s.state.tone === 'wait');
  const blocked = source.restoreBlocked;

  const startRestore = () => {
    setRestoring(true);
    setNote(undefined);
    onRestoring(true);
  };
  const endRestore = (error?: string) => {
    setRestoring(false);
    onRestoring(false);
    setNote(error ? { ok: false, text: error } : { ok: true, text: source.words.restored });
  };

  return (
    <Card>
      <CardHeader
        actions={{
          actions: (
            <Button
              variant="primary"
              onClick={() => setTake(true)}
              isDisabled={full || restoring || !loaded}
              data-testid="ceamls-snapshot-new"
            >
              Take snapshot
            </Button>
          ),
          hasNoOffset: true,
        }}
      >
        <CardTitle>
          Snapshots
          <Content component="small" className="pf-v6-u-ml-sm pf-v6-u-font-weight-normal">
            {loaded ? `${items.length} of ${SNAPSHOT_CAP}` : ''}
          </Content>
        </CardTitle>
      </CardHeader>
      <CardBody>
        {note && (
          <Alert
            variant={note.ok ? 'success' : 'danger'}
            isInline
            title={note.ok ? note.text : 'The restore failed'}
            className="pf-v6-u-mb-md"
            actionClose={undefined}
          >
            {note.ok ? null : note.text}
          </Alert>
        )}
        {restoring && (
          <Alert variant="info" isInline title="Restoring" className="pf-v6-u-mb-md">
            {source.words.restoring}
          </Alert>
        )}
        {loadError ? (
          <Alert variant="warning" isInline isPlain title={errorMessage(loadError)} />
        ) : !loaded ? (
          <Content component="small">Loading…</Content>
        ) : items.length === 0 ? (
          <Content component="p">{source.words.empty}</Content>
        ) : (
          <Table variant="compact" aria-label="Snapshots" data-testid="ceamls-snapshots-table">
            <Thead>
              <Tr>
                <Th>Name</Th>
                <Th>Taken</Th>
                <Th>State</Th>
                <Th>Note</Th>
                <Th screenReaderText="Actions" />
              </Tr>
            </Thead>
            <Tbody>
              {items.map((s) => (
                <Tr key={s.uid ?? s.id}>
                  <Td dataLabel="Name">{s.name}</Td>
                  <Td dataLabel="Taken">
                    {s.taken ? <Timestamp date={new Date(s.taken)} /> : '—'}
                  </Td>
                  <Td dataLabel="State">
                    <VmStateLabel
                      state={{
                        word: s.state.word,
                        tone: s.state.tone,
                        busy: s.state.tone === 'wait',
                      }}
                    />
                    {s.state.detail ? <Content component="small">{s.state.detail}</Content> : null}
                  </Td>
                  <Td dataLabel="Note">{s.note ?? ''}</Td>
                  <Td isActionCell modifier="nowrap">
                    <Button
                      variant="link"
                      isInline
                      onClick={() => setToRestore(s)}
                      isDisabled={
                        s.state.tone !== 'ok' || restoring || anyBusy || blocked !== undefined
                      }
                      data-testid="ceamls-snapshot-restore-button"
                    >
                      Restore
                    </Button>
                    <Button
                      variant="link"
                      isInline
                      isDanger
                      className="pf-v6-u-ml-md"
                      onClick={() => setToDelete(s)}
                      isDisabled={restoring || s.state.tone === 'wait'}
                      data-testid="ceamls-snapshot-delete-button"
                    >
                      Delete
                    </Button>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
        {blocked && loaded && items.length > 0 && !restoring && (
          <Content
            component="small"
            className="pf-v6-u-mt-sm"
            data-testid="ceamls-snapshot-restore-blocked"
          >
            {blocked}
          </Content>
        )}
        {full && (
          <Content component="small" className="pf-v6-u-mt-sm">
            The machine has {SNAPSHOT_CAP} snapshots, the most it can have. Delete one to take
            another.
          </Content>
        )}
      </CardBody>
      {take && (
        <TakeModal machine={machine} source={source} taken={names} onClose={() => setTake(false)} />
      )}
      {toRestore && (
        <RestoreModal
          machine={machine}
          source={source}
          snapshot={toRestore}
          onStart={startRestore}
          onDone={endRestore}
          onClose={() => setToRestore(undefined)}
        />
      )}
      {toDelete && (
        <ConfirmDeleteModal
          title="Delete snapshot?"
          body={
            <>
              This deletes the snapshot <strong>{toDelete.name}</strong>. The machine&apos;s disk is
              not changed.
            </>
          }
          confirmLabel="Delete"
          onConfirm={() => source.remove(toDelete.id)}
          onClose={() => setToDelete(undefined)}
        />
      )}
    </Card>
  );
};

type Props = {
  ns: string;
  vm: string;
  running: boolean;
  /** The page is told while a restore runs, so it can show "Restoring". */
  onRestoring: (restoring: boolean) => void;
};

/** The snapshots of a virtual machine: VirtualMachineSnapshot objects, restored by KubeVirt. */
const SnapshotsCard: React.FC<Props> = ({ ns, vm, running, onRestoring }) => {
  const [snapshots, loaded, loadError] = useSnapshots(ns, vm);
  const source: SnapshotSource = {
    items: snapshots.map((s) => ({
      id: s.metadata?.name ?? '',
      name: s.metadata?.name ?? '',
      uid: s.metadata?.uid,
      taken: s.status?.creationTime ?? s.metadata?.creationTimestamp,
      note: s.metadata?.annotations?.[SNAPSHOT_NOTE],
      state: snapshotState(s),
    })),
    loaded,
    loadError,
    defaultName: (taken) => defaultSnapshotName(vm, taken),
    nameMax: 63,
    take: (name, note) => createSnapshot(ns, vm, name, note),
    restore: (id) => restoreSnapshot(ns, vm, id, running),
    remove: (id) => deleteSnapshot(ns, id),
    words: {
      empty:
        'No snapshots. Take one before a risky change: an upgrade, a new driver, a script that edits the system. Restore puts the disk back in about two minutes.',
      restoreWarning: `Everything written since then is lost. ${
        running
          ? 'The machine stops for the restore, and starts again when it is done. About two minutes.'
          : 'The machine stays stopped. About a minute.'
      }`,
      restoring: running
        ? 'The machine stops, the disk goes back to the snapshot, and the machine starts again. Stay on this page.'
        : 'The disk goes back to the snapshot. Stay on this page.',
      restored: running
        ? 'The disk is restored and the machine is starting.'
        : 'The disk is restored.',
    },
  };
  return <SnapshotsPanel machine={vm} source={source} onRestoring={onRestoring} />;
};

export default SnapshotsCard;
