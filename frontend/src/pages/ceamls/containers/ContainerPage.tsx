// CEAMLS: one system container: its state, how to connect, the details,
// who may SSH in, what it uses, the terminal, its snapshots, and the
// actions. The page follows the page of a virtual machine (vms/VmPage.tsx).
import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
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
import { ExternalLinkAltIcon } from '@patternfly/react-icons';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import { useUser } from '#~/redux/selectors';
import { containersRoute } from '#~/pages/ceamls/routes';
import { ConfirmDeleteModal, Loading } from '#~/pages/ceamls/buckets/common';
import { errorMessage, memoryBytesOf, sshPeople, useMyKeyInProject } from '#~/pages/ceamls/vms/api';
import SshAccessCard from '#~/pages/ceamls/vms/SshAccessCard';
import VmStateLabel from '#~/pages/ceamls/vms/VmState';
import useConnections from '#~/pages/projects/screens/detail/connections/useConnections';
import {
  CONTAINERS_DOC_URL,
  CONTAINERS_OR_VMS_DOC_URL,
  DeploymentModel,
  containerAction,
  containerImage,
  containerName,
  containerSize,
  containerState,
  deleteContainer,
  diskOf,
  loadedEnv,
  podOf,
  sizeText,
  sshCommand,
  useContainerPods,
  useContainers,
  useMachineVars,
} from './api';
import type { ContainerAction } from './api';
import ShellTerminal from './ShellTerminal';
import SnapshotsCard from './SnapshotsCard';
import UsageCard from './UsageCard';

const ContainerPage: React.FC = () => {
  const { currentProject } = React.useContext(ProjectDetailsContext);
  const ns = currentProject.metadata.name;
  const { name = '' } = useParams();
  const navigate = useNavigate();
  const [machines, loaded] = useContainers(ns);
  const [pods] = useContainerPods(ns);
  const machine = machines.find((m) => containerName(m) === name);
  const pod = podOf(pods, name);
  const state = containerState(machine, pod);
  const running = state.tone === 'ok';
  const [acting, setActing] = React.useState(false);
  const [error, setError] = React.useState<string | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [disk, setDisk] = React.useState<string | undefined>(undefined);
  const hasKey = useMyKeyInProject(ns);
  const { username } = useUser();
  const me = username.toLowerCase();
  const machineVars = useMachineVars(ns, name);
  const { data: projectConnections } = useConnections(ns);
  // A connection by its title, as the Connections page shows it.
  const connectionTitle = (n: string): string => {
    const c = projectConnections.find((p) => p.metadata.name === n);
    return c ? getDisplayNameFromK8sResource(c) : n;
  };
  const loads = machine ? loadedEnv(machine) : { env: false, connections: [] };
  const environmentText =
    [
      loads.env ? 'The project environment' : '',
      loads.connections.length > 0
        ? `connections ${loads.connections.map(connectionTitle).join(', ')}`
        : '',
      machineVars.length > 0 ? `its own ${machineVars.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('; ') || 'Nothing loaded';

  React.useEffect(() => {
    let live = true;
    void diskOf(ns, name).then((d) => {
      if (live) {
        setDisk(d);
      }
    });
    return () => {
      live = false;
    };
  }, [ns, name, machine?.metadata?.uid]);

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem render={() => <Link to={containersRoute(ns)}>System containers</Link>} />
      <BreadcrumbItem isActive>{name}</BreadcrumbItem>
    </Breadcrumb>
  );

  if (!machine) {
    return (
      <ApplicationsPage title={name} breadcrumb={breadcrumb} loaded={loaded} empty={false}>
        {loaded ? (
          <PageSection hasBodyWrapper={false}>
            <Content component="p">
              No system container with this name.{' '}
              <Link to={containersRoute(ns)}>Back to the list</Link>
            </Content>
          </PageSection>
        ) : (
          <Loading />
        )}
      </ApplicationsPage>
    );
  }

  const image = containerImage(machine);
  const user = image?.user ?? 'ubuntu';
  const size = containerSize(machine);
  // Stopped: no replica asked for and no pod left. A restore needs this.
  const stopped = (machine.spec.replicas ?? 1) === 0 && !pod;
  const onList = (sshPeople(machine) ?? []).includes(me);
  const act = (action: ContainerAction) => {
    setActing(true);
    setError(undefined);
    containerAction(ns, name, action, pod)
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setActing(false));
  };

  return (
    <ApplicationsPage
      title={
        <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapMd' }}>
          <FlexItem>{name}</FlexItem>
          <FlexItem>
            <Content component="p" className="pf-v6-u-font-size-md pf-v6-u-font-weight-normal">
              <VmStateLabel
                state={restoring ? { word: 'Restoring', tone: 'wait', busy: true } : state}
              />
            </Content>
          </FlexItem>
        </Flex>
      }
      breadcrumb={breadcrumb}
      loaded
      empty={false}
      headerAction={
        <Flex gap={{ default: 'gapSm' }}>
          {state.tone === 'off' ? (
            <FlexItem>
              <Button
                variant="primary"
                onClick={() => act('start')}
                isDisabled={acting || restoring}
                data-testid="ceamls-sc-start"
              >
                Start
              </Button>
            </FlexItem>
          ) : (
            <>
              <FlexItem>
                <Button
                  variant="secondary"
                  onClick={() => act('restart')}
                  isDisabled={acting || state.busy || restoring}
                  data-testid="ceamls-sc-restart"
                >
                  Restart
                </Button>
              </FlexItem>
              <FlexItem>
                <Button
                  variant="secondary"
                  onClick={() => act('stop')}
                  isDisabled={acting || restoring}
                  data-testid="ceamls-sc-stop"
                >
                  Stop
                </Button>
              </FlexItem>
            </>
          )}
          <FlexItem>
            <Button
              variant="secondary"
              isDanger
              onClick={() => setConfirmDelete(true)}
              isDisabled={acting || restoring}
              data-testid="ceamls-sc-delete"
            >
              Delete
            </Button>
          </FlexItem>
        </Flex>
      }
    >
      <PageSection hasBodyWrapper={false}>
        <Flex direction={{ default: 'column' }} gap={{ default: 'gapLg' }}>
          {error && (
            <FlexItem>
              <Alert variant="danger" isInline title="The request failed">
                {error}
              </Alert>
            </FlexItem>
          )}
          {state.detail && (
            <FlexItem>
              <Alert
                variant={state.tone === 'bad' ? 'warning' : 'info'}
                isInline
                isPlain={state.tone !== 'bad'}
                title={state.tone === 'bad' ? 'The machine is not running' : state.word}
                data-testid="ceamls-sc-detail"
              >
                {state.detail}
              </Alert>
            </FlexItem>
          )}
          <FlexItem>
            <Grid hasGutter>
              <GridItem md={6}>
                <Card isFullHeight>
                  <CardTitle>Connect</CardTitle>
                  <CardBody>
                    <DescriptionList isCompact>
                      <DescriptionListGroup>
                        <DescriptionListTerm>User name</DescriptionListTerm>
                        <DescriptionListDescription>
                          <code>{user}</code> (with <code>sudo</code>, no password)
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>From your computer</DescriptionListTerm>
                        <DescriptionListDescription>
                          <ClipboardCopy isReadOnly hoverTip="Copy" clickTip="Copied" isCode>
                            {sshCommand(ns, name)}
                          </ClipboardCopy>
                          <Content component="small" data-testid="ceamls-ssh-hint">
                            {!onList ? (
                              <>
                                You are not on this machine&apos;s SSH list, so your key is not in
                                it. Add yourself under SSH access below. The terminal on this page
                                needs no key.
                              </>
                            ) : hasKey === false ? (
                              <>
                                Your profile has no SSH key yet. Run{' '}
                                <code>ceamls ssh-key setup</code> on your computer. This machine
                                gets the key within a minute.
                              </>
                            ) : (
                              <>
                                Needs the <code>ceamls</code> command signed in, and your SSH key in
                                your profile (<code>ceamls ssh-key setup</code>).
                              </>
                            )}{' '}
                            <a href={CONTAINERS_DOC_URL} target="_blank" rel="noopener noreferrer">
                              How to set them up <ExternalLinkAltIcon />
                            </a>
                          </Content>
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    </DescriptionList>
                  </CardBody>
                </Card>
              </GridItem>
              <GridItem md={6}>
                <Card isFullHeight>
                  <CardTitle>Details</CardTitle>
                  <CardBody>
                    <DescriptionList isCompact isHorizontal>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Image</DescriptionListTerm>
                        <DescriptionListDescription>
                          {image?.title ?? '—'}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Size</DescriptionListTerm>
                        <DescriptionListDescription>{sizeText(size)}</DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Disk</DescriptionListTerm>
                        <DescriptionListDescription data-testid="ceamls-sc-disk">
                          {disk ? `${disk.replace(/Gi$/, ' GiB')}. ` : ''}It holds the whole
                          machine, and everything on it stays over a stop and a start.
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Environment</DescriptionListTerm>
                        <DescriptionListDescription data-testid="ceamls-sc-environment">
                          {environmentText}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Node</DescriptionListTerm>
                        <DescriptionListDescription>
                          {pod?.spec?.nodeName ?? '—'}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Created</DescriptionListTerm>
                        <DescriptionListDescription>
                          {machine.metadata?.creationTimestamp ? (
                            <Timestamp date={new Date(machine.metadata.creationTimestamp)} />
                          ) : (
                            '—'
                          )}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    </DescriptionList>
                  </CardBody>
                </Card>
              </GridItem>
              <GridItem span={12}>
                <SshAccessCard ns={ns} machine={machine} model={DeploymentModel} me={me} />
              </GridItem>
              <GridItem span={12}>
                <UsageCard
                  ns={ns}
                  name={name}
                  running={running}
                  cpus={size.cpu || undefined}
                  memoryBytes={memoryBytesOf(size.memory) || undefined}
                />
              </GridItem>
              <GridItem span={12}>
                <Card>
                  <CardTitle>Terminal</CardTitle>
                  <CardBody>
                    <ShellTerminal
                      ns={ns}
                      pod={running ? pod?.metadata?.name : undefined}
                      running={running}
                      starting={state.tone === 'wait'}
                      user={user}
                    />
                  </CardBody>
                </Card>
              </GridItem>
              <GridItem span={12}>
                <SnapshotsCard
                  ns={ns}
                  machine={machine}
                  stopped={stopped}
                  onRestoring={setRestoring}
                />
              </GridItem>
            </Grid>
          </FlexItem>
          <FlexItem>
            <Content component="small" data-testid="ceamls-sc-note">
              This machine shares the kernel of its node. It cannot load kernel modules, and tools
              such as <code>nproc</code> and <code>free</code> show the whole node, not the size
              above.{' '}
              <a href={CONTAINERS_DOC_URL} target="_blank" rel="noopener noreferrer">
                About system containers <ExternalLinkAltIcon />
              </a>{' '}
              <a href={CONTAINERS_OR_VMS_DOC_URL} target="_blank" rel="noopener noreferrer">
                What a VM can do that a system container cannot <ExternalLinkAltIcon />
              </a>
            </Content>
          </FlexItem>
        </Flex>
      </PageSection>
      {confirmDelete && (
        <ConfirmDeleteModal
          title="Delete system container?"
          body={
            <>
              This deletes <strong>{name}</strong>, its disk and its snapshots. What is on the disk
              is lost. Files in a bucket stay.
            </>
          }
          confirmLabel="Delete"
          onConfirm={() => deleteContainer(ns, name).then(() => navigate(containersRoute(ns)))}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </ApplicationsPage>
  );
};

export default ContainerPage;
