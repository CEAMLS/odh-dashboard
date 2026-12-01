// CEAMLS: the runs of one project, and the runners they work in. The
// runners come from a watch on the pods. The runs come from their records
// in the bucket of the project, read again every few seconds while one
// works.
import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  ClipboardCopy,
  Content,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  Flex,
  FlexItem,
  PageSection,
  Progress,
  SearchInput,
  Timestamp,
  Title,
  ToggleGroup,
  ToggleGroupItem,
  ToolbarItem,
} from '@patternfly/react-core';
import { ExternalLinkAltIcon } from '@patternfly/react-icons';
import { Td, Tr } from '@patternfly/react-table';
import { Table, getTableColumnSort } from '@odh-dashboard/ui-core';
import type { SortableData } from '@odh-dashboard/ui-core';
import RunsIcon from '#~/images/icons/RunsNavIcon';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import ProjectScopedPage from '#~/pages/ceamls/ProjectScopedPage';
import { runRoute, runsRoute } from '#~/pages/ceamls/routes';
import { ConfirmDeleteModal, Loading } from '#~/pages/ceamls/buckets/common';
import { formatBytes } from '#~/pages/ceamls/buckets/format';
import { last, useSeries } from '#~/pages/ceamls/vms/UsageCard';
import { RUNS_DOC_URL, deleteRunnerJob, runnerIsStoring, usageQueries } from './api';
import {
  commandText,
  folderText,
  isMine,
  personOf,
  ran,
  runnerJob,
  runnerPerson,
  runnerSize,
  runnerState,
  searchRuns,
  sizeText,
  sortRuns,
  spanText,
  startOrder,
  waited,
} from './logic';
import RunStateLabel from './RunState';
import useRunsData from './useRunsData';
import type { RunsData } from './useRunsData';
import type { Span } from './logic';
import type { Run, RunnerPod } from './types';

export const runsTitle = 'Runs';
export const runsDescription = (
  <>
    Commands that the people of the project started with ceamls run, from a folder on their
    computer. A run works in a runner: a pod of the project that keeps the packages of the folder
    and waits for the next command of its person.{' '}
    <a href={RUNS_DOC_URL} target="_blank" rel="noopener noreferrer">
      About ceamls run <ExternalLinkAltIcon />
    </a>
  </>
);

const mono: React.CSSProperties = {
  fontFamily: 'var(--pf-t--global--font--family--mono)',
  fontSize: 'var(--pf-t--global--font--size--body--sm)',
};

// ---------------------------------------------------------------------
// The runners
// ---------------------------------------------------------------------

const runnerColumns: SortableData<RunnerPod>[] = [
  { field: 'person', label: 'Person', sortable: false },
  { field: 'size', label: 'Size', sortable: false },
  { field: 'cpu', label: 'CPU in use', sortable: false, width: 15 },
  { field: 'memory', label: 'Memory in use', sortable: false, width: 15 },
  { field: 'state', label: 'State', sortable: false },
  { field: 'started', label: 'Started', sortable: false },
  { field: 'actions', label: '', sortable: false },
];

// The use of a runner now: the last value of the last ten minutes.
const RECENT = { label: 'Now', seconds: 600, step: 30 };

const RunnerUse: React.FC<{ ns: string; pod: RunnerPod; end: number }> = ({ ns, pod, end }) => {
  const name = pod.metadata?.name ?? '';
  const size = runnerSize(pod);
  const queries = React.useMemo(() => usageQueries(ns, name), [ns, name]);
  const [cpu] = useSeries(true, ns, queries.cpu, RECENT, end);
  const [memory] = useSeries(true, ns, queries.memory, RECENT, end);
  const cpuNow = last(cpu);
  const memoryNow = last(memory);
  return (
    <>
      <Td dataLabel="CPU in use">
        {cpuNow === undefined ? (
          '—'
        ) : (
          <Progress
            aria-label="CPU in use"
            size="sm"
            measureLocation="outside"
            value={size.cpus ? Math.min(100, (cpuNow / size.cpus) * 100) : 0}
            label={`${cpuNow.toFixed(cpuNow < 10 ? 1 : 0)} of ${size.cpus}`}
            valueText={`${cpuNow.toFixed(1)} of ${size.cpus} CPUs`}
          />
        )}
      </Td>
      <Td dataLabel="Memory in use">
        {memoryNow === undefined ? (
          '—'
        ) : (
          <Progress
            aria-label="Memory in use"
            size="sm"
            measureLocation="outside"
            value={size.memoryBytes ? Math.min(100, (memoryNow / size.memoryBytes) * 100) : 0}
            label={formatBytes(memoryNow)}
            valueText={`${formatBytes(memoryNow)} of ${formatBytes(size.memoryBytes)}`}
          />
        )}
      </Td>
    </>
  );
};

type RunnerRowProps = {
  ns: string;
  pod: RunnerPod;
  data: RunsData;
  end: number;
  onStop: (pod: RunnerPod) => void;
};

const RunnerRow: React.FC<RunnerRowProps> = ({ ns, pod, data, end, onStop }) => {
  const state = runnerState(pod, data.runs, data.now);
  return (
    <Tr>
      <Td dataLabel="Person" modifier="breakWord">
        {runnerPerson(pod) || '—'}
      </Td>
      <Td dataLabel="Size">{sizeText(runnerSize(pod))}</Td>
      <RunnerUse ns={ns} pod={pod} end={end} />
      <Td dataLabel="State">
        <RunStateLabel state={state} />
        {state.run && (
          <>
            {' '}
            <Link to={runRoute(ns, state.run.owner, state.run.id)} style={mono}>
              {state.run.id}
            </Link>
          </>
        )}
        {state.next && (
          <Content component="small" data-testid="ceamls-runner-next">
            {state.next}
          </Content>
        )}
      </Td>
      <Td dataLabel="Started">
        {pod.status?.startTime ? <Timestamp date={new Date(pod.status.startTime)} /> : '—'}
      </Td>
      <Td isActionCell>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onStop(pod)}
          isDisabled={!!pod.metadata?.deletionTimestamp}
          data-testid="ceamls-runner-stop"
        >
          Stop
        </Button>
      </Td>
    </Tr>
  );
};

// ---------------------------------------------------------------------
// The runs
// ---------------------------------------------------------------------

// This page sorts the runs itself (runValue), so that it opens with the newest
// run first. `sortable` only gives a column its button. Keep it `true` and not
// a function: the table would use the function of the first column too.
const runColumns: SortableData<Run>[] = [
  { field: 'state', label: 'State', sortable: true },
  { field: 'id', label: 'Run', sortable: false },
  { field: 'command', label: 'Command', sortable: true, width: 25 },
  { field: 'folder', label: 'Folder', sortable: true },
  { field: 'person', label: 'Person', sortable: true, width: 20 },
  { field: 'started', label: 'Started', sortable: true },
  {
    field: 'waited',
    label: 'Waited',
    sortable: true,
    info: {
      tooltip:
        'From the moment the person started the command until the run started. It includes the time for a runner, for room in the project and for the files of the folder. Older runs did not record it.',
    },
  },
  {
    field: 'ran',
    label: 'Ran',
    sortable: true,
    info: { tooltip: 'How long the run worked, with the time to install its packages.' },
  },
];
// The first click on one of these shows the newest or the longest first.
const TIMES = ['started', 'waited', 'ran'];

/** How long a run waited and worked. Nobody knows it for a run whose runner is gone with no end. */
const timesOf = (run: Run, data: RunsData): { waitedFor?: Span; ranFor?: Span } => {
  const timed = !!run.ended || data.liveOf(run);
  return {
    waitedFor: timed || run.started ? waited(run, data.now) : undefined,
    ranFor: timed ? ran(run, data.now) : undefined,
  };
};

/** What a column sorts by. */
const runValue = (run: Run, field: string, data: RunsData): string | number | undefined => {
  switch (field) {
    case 'state':
      return data.stateOf(run).word;
    case 'command':
      return commandText(run) || undefined;
    case 'folder':
      return folderText(run) || undefined;
    case 'person':
      return personOf(run, data.people);
    case 'waited':
      return timesOf(run, data).waitedFor?.seconds;
    case 'ran':
      return timesOf(run, data).ranFor?.seconds;
    default:
      return startOrder(run);
  }
};

const RunRow: React.FC<{ ns: string; run: Run; data: RunsData }> = ({ ns, run, data }) => {
  const { waitedFor, ranFor } = timesOf(run, data);
  return (
    <Tr>
      <Td dataLabel="State">
        <RunStateLabel state={data.stateOf(run)} />
      </Td>
      <Td dataLabel="Run">
        <Link to={runRoute(ns, run.owner, run.id)} style={mono}>
          {run.id}
        </Link>
      </Td>
      <Td dataLabel="Command" modifier="truncate" title={commandText(run)}>
        <span style={mono}>{commandText(run) || '—'}</span>
      </Td>
      <Td dataLabel="Folder" modifier="truncate" title={folderText(run)}>
        {folderText(run) || '—'}
      </Td>
      <Td dataLabel="Person" modifier="truncate" title={personOf(run, data.people)}>
        {personOf(run, data.people)}
      </Td>
      <Td dataLabel="Started">
        {run.started ? <Timestamp date={new Date(run.started * 1000)} /> : '—'}
      </Td>
      <Td dataLabel="Waited" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {waitedFor === undefined ? '—' : spanText(waitedFor)}
      </Td>
      <Td dataLabel="Ran" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {ranFor === undefined ? '—' : spanText(ranFor)}
      </Td>
    </Tr>
  );
};

const RunsPage: React.FC = () => {
  const { currentProject } = React.useContext(ProjectDetailsContext);
  const ns = currentProject.metadata.name;
  const data = useRunsData(ns);
  const [search, setSearch] = React.useState('');
  const [mine, setMine] = React.useState(false);
  const [sortField, setSortField] = React.useState('started');
  const [sortDirection, setSortDirection] = React.useState<'asc' | 'desc'>('desc');
  const [toStop, setToStop] = React.useState<RunnerPod | undefined>(undefined);
  // The charts of the runners read again every 30 seconds.
  const [end, setEnd] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setEnd(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const pods = React.useMemo(
    () =>
      data.pods.toSorted((a, b) =>
        (b.metadata?.creationTimestamp ?? '').localeCompare(a.metadata?.creationTimestamp ?? ''),
      ),
    [data.pods],
  );
  const { runs, people, myOwner, stateOf } = data;
  const shown = React.useMemo(
    () =>
      searchRuns(mine ? runs.filter((r) => isMine(r, myOwner)) : runs, search, (r) => [
        personOf(r, people),
        stateOf(r).word,
      ]),
    [runs, mine, myOwner, search, people, stateOf],
  );
  const sorted = sortRuns(shown, (run) => runValue(run, sortField, data), sortDirection);
  const columnSort = getTableColumnSort<Run>({
    columns: runColumns,
    sortField,
    setSortField,
    sortDirection,
    setSortDirection,
  });
  const stopState = toStop ? runnerState(toStop, runs, data.now) : undefined;

  let body: React.ReactNode;
  if (!data.loaded) {
    body = <Loading />;
  } else if (data.error && runs.length === 0) {
    body = (
      <Alert variant="danger" isInline title="The runs could not be listed">
        {data.error.message}
      </Alert>
    );
  } else if (runs.length === 0 && pods.length === 0) {
    body = (
      <EmptyState
        headingLevel="h2"
        icon={RunsIcon}
        titleText="No runs in this project yet"
        variant="lg"
        data-testid="ceamls-runs-empty"
      >
        <EmptyStateBody>
          A run starts on your computer. In a folder with your code, put ceamls run in front of the
          command. The folder goes to the cluster, the command works there, and the files it writes
          come back.
        </EmptyStateBody>
        <EmptyStateFooter>
          <Flex
            direction={{ default: 'column' }}
            alignItems={{ default: 'alignItemsCenter' }}
            gap={{ default: 'gapMd' }}
          >
            <FlexItem style={{ width: 'min(28rem, 80vw)' }}>
              <ClipboardCopy isReadOnly hoverTip="Copy" clickTip="Copied" isCode>
                {`ceamls run -p ${ns} python train.py`}
              </ClipboardCopy>
            </FlexItem>
            <FlexItem>
              <a href={RUNS_DOC_URL} target="_blank" rel="noopener noreferrer">
                How to install ceamls and start a run <ExternalLinkAltIcon />
              </a>
            </FlexItem>
          </Flex>
        </EmptyStateFooter>
      </EmptyState>
    );
  } else {
    body = (
      <Flex direction={{ default: 'column' }} gap={{ default: 'gapLg' }}>
        {(data.error || data.clusterError) && (
          <FlexItem>
            <Alert variant="warning" isInline title="The page could not read everything again">
              {data.error?.message ?? data.clusterError?.message}
            </Alert>
          </FlexItem>
        )}
        <FlexItem>
          <Title headingLevel="h2" size="lg" className="pf-v6-u-mb-sm">
            Runners
          </Title>
          {pods.length === 0 ? (
            <Content component="p" data-testid="ceamls-runners-none">
              No runner now. The next ceamls run starts one.
            </Content>
          ) : (
            <Table
              data={pods}
              columns={runnerColumns}
              data-testid="ceamls-runners-table"
              rowRenderer={(pod) => (
                <RunnerRow
                  key={pod.metadata?.uid ?? pod.metadata?.name}
                  ns={ns}
                  pod={pod}
                  data={data}
                  end={end}
                  onStop={setToStop}
                />
              )}
            />
          )}
        </FlexItem>
        <FlexItem>
          <Title headingLevel="h2" size="lg" className="pf-v6-u-mb-sm">
            Runs
          </Title>
          <Table
            data={sorted}
            columns={runColumns}
            getColumnSort={(index) => {
              const sort = columnSort(index);
              return sort && TIMES.includes(runColumns[index].field)
                ? { ...sort, sortBy: { ...sort.sortBy, defaultDirection: 'desc' } }
                : sort;
            }}
            data-testid="ceamls-runs-table"
            enablePagination
            emptyTableView={
              <Content component="p">
                No run matches.{' '}
                <Button
                  variant="link"
                  isInline
                  onClick={() => {
                    setSearch('');
                    setMine(false);
                  }}
                >
                  Show every run
                </Button>
              </Content>
            }
            toolbarContent={
              <>
                <ToolbarItem>
                  <SearchInput
                    aria-label="Search the runs"
                    placeholder="Search by command, folder, person or state"
                    value={search}
                    onChange={(_e, value) => setSearch(value)}
                    onClear={() => setSearch('')}
                    style={{ minWidth: 'min(22rem, 70vw)' }}
                    data-testid="ceamls-runs-search"
                  />
                </ToolbarItem>
                <ToolbarItem>
                  <ToggleGroup aria-label="Whose runs">
                    <ToggleGroupItem
                      text="Everyone"
                      buttonId="ceamls-runs-everyone"
                      isSelected={!mine}
                      onChange={() => setMine(false)}
                    />
                    <ToggleGroupItem
                      text="Mine"
                      buttonId="ceamls-runs-mine"
                      isSelected={mine}
                      onChange={() => setMine(true)}
                    />
                  </ToggleGroup>
                </ToolbarItem>
              </>
            }
            rowRenderer={(run) => (
              <RunRow key={`${run.owner}/${run.id}`} ns={ns} run={run} data={data} />
            )}
          />
        </FlexItem>
      </Flex>
    );
  }

  return (
    <ProjectScopedPage title={runsTitle} description={runsDescription} getRedirectPath={runsRoute}>
      <PageSection hasBodyWrapper={false}>{body}</PageSection>
      {toStop && (
        <ConfirmDeleteModal
          title="Stop runner?"
          body={
            <>
              This stops the runner of <strong>{runnerPerson(toStop) || 'a person'}</strong>.{' '}
              {stopState?.run ? (
                <>
                  The run <strong>{stopState.run.id}</strong> works in it and ends with it, and the
                  files it wrote so far are lost.{' '}
                </>
              ) : null}
              The copies of the folders in the runner go with it. The next ceamls run of this person
              starts a new runner.
            </>
          }
          confirmLabel="Stop runner"
          onConfirm={async () => {
            const name = toStop.metadata?.name ?? '';
            const storing = await runnerIsStoring(ns, name).catch(() => false);
            if (storing) {
              throw new Error(
                'The runner still writes the record of its last run into the bucket. Try again in a moment.',
              );
            }
            await deleteRunnerJob(ns, runnerJob(toStop) ?? name);
          }}
          onClose={() => setToStop(undefined)}
        />
      )}
    </ProjectScopedPage>
  );
};

export default RunsPage;
