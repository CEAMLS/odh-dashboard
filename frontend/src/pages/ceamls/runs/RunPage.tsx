// CEAMLS: one run: its output as it comes, what it is, the files it wrote,
// what it used, and a stop. The page follows the page of a system
// container (containers/ContainerPage.tsx).
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Card,
  CardBody,
  CardTitle,
  ClipboardCopy,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  PageSection,
  Timestamp,
} from '@patternfly/react-core';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import { runsRoute } from '#~/pages/ceamls/routes';
import { ConfirmDeleteModal, Loading } from '#~/pages/ceamls/buckets/common';
import { errorMessage } from '#~/pages/ceamls/vms/api';
import { stopRun, stopWaitingRun } from './api';
import {
  askedAt,
  commandText,
  folderText,
  hasEnded,
  isMine,
  personOf,
  ran,
  runnerOwner,
  spanText,
  waited,
} from './logic';
import FilesCard from './FilesCard';
import OutputCard from './OutputCard';
import RunStateLabel from './RunState';
import RunUsageCard from './RunUsageCard';
import useRunsData from './useRunsData';

const mono: React.CSSProperties = {
  fontFamily: 'var(--pf-t--global--font--family--mono)',
  fontSize: 'var(--pf-t--global--font--size--body--sm)',
};

const Row: React.FC<{ term: string; children: React.ReactNode }> = ({ term, children }) => (
  <DescriptionListGroup>
    <DescriptionListTerm>{term}</DescriptionListTerm>
    <DescriptionListDescription>{children}</DescriptionListDescription>
  </DescriptionListGroup>
);

const At: React.FC<{ seconds?: number }> = ({ seconds }) =>
  seconds ? <Timestamp date={new Date(seconds * 1000)} /> : <>—</>;

const RunPage: React.FC = () => {
  const { currentProject } = React.useContext(ProjectDetailsContext);
  const ns = currentProject.metadata.name;
  const { owner = '', id = '' } = useParams();
  const data = useRunsData(ns);
  const { reload } = data;
  const run = data.runs.find((r) => r.owner === owner && r.id === id);
  const [confirmStop, setConfirmStop] = React.useState(false);
  // The command got an interrupt and still works: the next stop ends it at once.
  const [asked, setAsked] = React.useState(false);

  React.useEffect(() => {
    setAsked(false);
  }, [ns, owner, id]);

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem render={() => <Link to={runsRoute(ns)}>Runs</Link>} />
      <BreadcrumbItem isActive>{id}</BreadcrumbItem>
    </Breadcrumb>
  );

  if (!run) {
    return (
      <ApplicationsPage title={id} breadcrumb={breadcrumb} loaded={data.loaded} empty={false}>
        {data.loaded ? (
          <PageSection hasBodyWrapper={false}>
            {data.error ? (
              <Alert variant="danger" isInline title="The run could not be read">
                {data.error.message}
              </Alert>
            ) : (
              <Content component="p">
                No run with this id in the project. The records of the 200 newest runs of each
                person are kept. <Link to={runsRoute(ns)}>Back to the list</Link>
              </Content>
            )}
          </PageSection>
        ) : (
          <Loading />
        )}
      </ApplicationsPage>
    );
  }

  const state = data.stateOf(run);
  const live = data.liveOf(run);
  const working = live && !!run.started;
  const inQueue = live && !run.pod;
  // The command has not started: the run waits for a runner, or for room in the project.
  const waiting = live && !run.started;
  const podIsThere = !!run.pod && data.podNames.includes(run.pod);
  const person = personOf(run, data.people);
  const mine = isMine(run, data.myOwner);
  const timed = !!run.ended || live;
  const waitedFor = timed || run.started ? waited(run, data.now) : undefined;
  const ranFor = timed ? ran(run, data.now) : undefined;
  const command = commandText(run);
  // A runner of the same person, to tell the store of the nodes that a run in the queue is gone.
  const helper = data.pods.find(
    (p) => runnerOwner(p) === run.owner && p.status?.phase === 'Running',
  )?.metadata?.name;

  const stop = async (): Promise<void> => {
    if (inQueue) {
      await stopWaitingRun(ns, data.bucket, run, helper);
    } else {
      await stopRun(ns, run, asked);
      setAsked(!waiting);
    }
    reload();
  };

  let line: string | undefined;
  if (!mine) {
    line = undefined;
  } else if (live) {
    line = `ceamls job attach ${run.id} -p ${ns}`;
  } else if (hasEnded(run)) {
    line = `ceamls job logs ${run.id} -p ${ns}`;
  }

  return (
    <ApplicationsPage
      title={
        <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapMd' }}>
          <FlexItem style={{ fontFamily: mono.fontFamily }}>{run.id}</FlexItem>
          <FlexItem>
            <Content component="p" className="pf-v6-u-font-size-md pf-v6-u-font-weight-normal">
              <RunStateLabel state={state} />
            </Content>
          </FlexItem>
        </Flex>
      }
      description={
        command ? (
          <span style={{ ...mono, overflowWrap: 'anywhere' }} data-testid="ceamls-run-command">
            {command}
          </span>
        ) : undefined
      }
      breadcrumb={breadcrumb}
      loaded
      empty={false}
      headerAction={
        live && data.clusterLoaded ? (
          <Button
            variant="secondary"
            isDanger
            onClick={() => setConfirmStop(true)}
            data-testid="ceamls-run-stop"
          >
            {asked ? 'Stop now' : 'Stop run'}
          </Button>
        ) : undefined
      }
    >
      <PageSection hasBodyWrapper={false}>
        <Flex direction={{ default: 'column' }} gap={{ default: 'gapLg' }}>
          {data.clusterError && !hasEnded(run) && (
            <FlexItem>
              <Alert variant="warning" isInline title="The page could not read the runners">
                {data.clusterError.message}
              </Alert>
            </FlexItem>
          )}
          {state.word === 'Lost' && (
            <FlexItem>
              <Alert
                variant="warning"
                isInline
                title="The runner left before this run ended"
                data-testid="ceamls-run-lost"
              >
                {run.pod
                  ? 'Its node restarted, or the runner was stopped. The files the run wrote are lost with the runner.'
                  : 'The run waited for a runner, and the Job that would bring one is gone.'}{' '}
                Start the command again from the folder.
              </Alert>
            </FlexItem>
          )}
          {live && asked && (
            <FlexItem>
              <Alert variant="info" isInline isPlain title="The command got an interrupt">
                It ends when it has handled the interrupt, as with Ctrl-C. If it does not end, stop
                it now.
              </Alert>
            </FlexItem>
          )}
          <FlexItem>
            <OutputCard
              ns={ns}
              bucket={data.bucket}
              run={run}
              live={live}
              known={data.clusterLoaded || hasEnded(run)}
            />
          </FlexItem>
          <FlexItem>
            <Grid hasGutter>
              <GridItem lg={6}>
                <Card isFullHeight data-testid="ceamls-run-details">
                  <CardTitle>Details</CardTitle>
                  <CardBody>
                    <DescriptionList isCompact isHorizontal>
                      <Row term="Folder">{folderText(run) || '—'}</Row>
                      <Row term="Person">
                        <span style={{ overflowWrap: 'anywhere' }}>{person}</span>
                      </Row>
                      <Row term="Size">{run.size || '—'}</Row>
                      <Row term="Image">
                        <span style={{ ...mono, overflowWrap: 'anywhere' }}>
                          {run.image || '—'}
                        </span>
                      </Row>
                      <Row term="Runner">
                        {run.pod ? (
                          <>
                            <span style={mono}>{run.pod}</span>
                            {podIsThere ? '' : ' (left)'}
                          </>
                        ) : (
                          '—'
                        )}
                      </Row>
                      <Row term="Asked for">
                        <At seconds={askedAt(run)} />
                      </Row>
                      <Row term="Started">
                        <At seconds={run.started} />
                        {waitedFor !== undefined && run.started
                          ? `, after ${spanText(waitedFor)}`
                          : ''}
                      </Row>
                      <Row term="Ended">
                        <At seconds={run.ended} />
                      </Row>
                      <Row term="Ran">{ranFor === undefined ? '—' : spanText(ranFor)}</Row>
                      {hasEnded(run) && <Row term="Exit code">{run.exit}</Row>}
                      {line && (
                        <Row term="From your computer">
                          <ClipboardCopy isReadOnly hoverTip="Copy" clickTip="Copied" isCode>
                            {line}
                          </ClipboardCopy>
                          <Content component="small">
                            {live
                              ? 'Shows the output in your terminal, takes what you type, and brings the files when the run ends.'
                              : 'Prints the whole output in your terminal.'}
                          </Content>
                        </Row>
                      )}
                    </DescriptionList>
                  </CardBody>
                </Card>
              </GridItem>
              <GridItem lg={6}>
                <FilesCard
                  ns={ns}
                  bucket={data.bucket}
                  run={run}
                  live={live}
                  podIsThere={podIsThere}
                  person={person}
                  mine={mine}
                  now={data.now}
                />
              </GridItem>
              <GridItem span={12}>
                <RunUsageCard ns={ns} run={run} working={working} now={data.now} />
              </GridItem>
            </Grid>
          </FlexItem>
        </Flex>
      </PageSection>
      {confirmStop && (
        <ConfirmDeleteModal
          title={asked ? 'Stop the run now?' : 'Stop run?'}
          body={
            waiting ? (
              <>
                The run <strong>{run.id}</strong> of <strong>{person}</strong> waits, and its
                command has not started. It will not start.
              </>
            ) : asked ? (
              <>
                This ends the command of <strong>{run.id}</strong> at once. It cannot save its work
                first.
              </>
            ) : (
              <>
                The command of <strong>{run.id}</strong>, a run of <strong>{person}</strong>, gets
                an interrupt, as Ctrl-C does. The files it wrote so far stay.
              </>
            )
          }
          confirmLabel={asked ? 'Stop now' : 'Stop run'}
          onConfirm={() =>
            stop().catch((e: unknown) => {
              throw new Error(errorMessage(e));
            })
          }
          onClose={() => setConfirmStop(false)}
        />
      )}
    </ApplicationsPage>
  );
};

export default RunPage;
