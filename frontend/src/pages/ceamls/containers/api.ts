// CEAMLS: the data behind the System containers pages
// (planning/system_containers.md in the cluster repo, "The objects of one
// machine"). Every member of a project can make one.
//
// A system container is a pod that behaves like a machine: systemd, an SSH
// server, root, and a disk that holds the whole machine. It shares the
// kernel of its node, so it uses GPUs the way a workbench does, and it
// starts in seconds.
//
// One machine is these objects in the project, all made here as the
// signed-in person:
//   Deployment      sc-<name>                  one pod; 0 replicas is "stopped"
//   PVC             sc-<name>-root             the machine's disk
//   Secret          ceamls-ssh-keys-sc-<name>  the SSH keys (CEAMLS Cluster Admin fills it)
//   VolumeSnapshot  sc-<name>-<snapshot>       a snapshot of the disk, 5 at most
// The pod runs as the service account `ceamls-system-container`, which has
// the right to use the security constraint of the same name. CEAMLS Cluster
// Admin makes the account and its RoleBinding with the project: a member
// cannot make a RoleBinding. The `ceamls` command makes the same objects
// (cluster repo: cli/src/cmd/containers.rs). Change the two together.
import * as React from 'react';
import {
  k8sCreateResource,
  k8sDeleteResource,
  k8sGetResource,
  k8sListResourceItems,
  k8sPatchResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import type { K8sModelCommon, K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { groupVersionKind } from '#~/api/k8sUtils';
import { PodModel } from '#~/api/models';
import useK8sWatchResourceList from '#~/utilities/useK8sWatchResourceList';
import type { CustomWatchK8sResult } from '#~/types';
import { ResourceQuotaModel, SecretModel } from '#~/pages/ceamls/vms/models';
import type { ResourceQuotaKind } from '#~/pages/ceamls/vms/types';
import {
  SNAPSHOT_NOTE,
  SSH_KEYS_SECRET,
  SSH_PEOPLE_ANNO,
  VM_LABEL,
  cpuCores,
  kickKeySync,
  secretKeyName,
  vmSecretName,
} from '#~/pages/ceamls/vms/api';
import type { SecretKind, SnapshotState, VmState } from '#~/pages/ceamls/vms/api';
import { ENV_CONFIGMAP, ENV_SECRET } from '#~/pages/ceamls/projectEnv/envUtils';
import type { DeploymentKind, PodKind, PvcKind, VolumeSnapshotKind } from './types';

export const DeploymentModel: K8sModelCommon = {
  apiVersion: 'v1',
  apiGroup: 'apps',
  kind: 'Deployment',
  plural: 'deployments',
};

const PvcModel: K8sModelCommon = {
  apiVersion: 'v1',
  kind: 'PersistentVolumeClaim',
  plural: 'persistentvolumeclaims',
};

const VolumeSnapshotModel: K8sModelCommon = {
  apiVersion: 'v1',
  apiGroup: 'snapshot.storage.k8s.io',
  kind: 'VolumeSnapshot',
  plural: 'volumesnapshots',
};

/** On the Deployment and its pod: the name the person gave the machine. */
export const CONTAINER_LABEL = 'ceamls.morgan.edu/system-container';
const IMAGE_LABEL = 'ceamls.morgan.edu/image';
/**
 * The service account of every system container in a project, and its
 * constraint. CEAMLS Cluster Admin makes the account, and the RoleBinding
 * `ceamls-system-container-scc` that lets it use the constraint, with the
 * project.
 */
const SERVICE_ACCOUNT = 'ceamls-system-container';
const SCC = 'ceamls-system-container';
/** crun 1.31 on the nodes (gitops/machineconfig in the cluster repo). */
const RUNTIME_CLASS = 'ceamls-userns';
const DISK_CLASS = 'ceph-safe';
const SNAPSHOT_CLASS = 'ceph-rbd-snapshot';
/** A share of a GPU, the unit a workbench takes too (four shares on each card). */
export const GPU = 'nvidia.com/gpu';
const MACHINE = 'machine';

/** The docs page on system containers. */
export const CONTAINERS_DOC_URL =
  'https://console.apps.ceamls.morgan.edu/docs/guides/system-containers/';
/** The docs page that says what a virtual machine can do that a system container cannot. */
export const CONTAINERS_OR_VMS_DOC_URL =
  'https://console.apps.ceamls.morgan.edu/docs/guides/system-containers-or-vms/';

export type ContainerImage = {
  name: string;
  title: string;
  note: string;
  user: string;
  ref: string;
};

export const IMAGES: ContainerImage[] = [
  {
    name: 'ubuntu-24.04',
    title: 'Ubuntu 24.04',
    note: 'With systemd, SSH, sudo, git, Python 3 and tmux.',
    user: 'ubuntu',
    ref: 'image-registry.openshift-image-registry.svc:5000/ceamls-system-containers/ubuntu:24.04',
  },
];

/** The object names of a machine. */
export const deploymentName = (name: string): string => `sc-${name}`;
const diskName = (name: string): string => `sc-${name}-root`;
const snapshotPrefix = (name: string): string => `sc-${name}-`;
/** The keys Secret, named like a VM's so that CEAMLS Cluster Admin keeps it. */
const keysSecretName = (name: string): string => vmSecretName(deploymentName(name));

export const containerName = (d: DeploymentKind): string =>
  d.metadata?.labels?.[CONTAINER_LABEL] ?? d.metadata?.name ?? '';

export const containerImage = (d: DeploymentKind): ContainerImage | undefined =>
  IMAGES.find((i) => i.name === d.metadata?.labels?.[IMAGE_LABEL]);

const machineOf = (d: DeploymentKind) =>
  d.spec.template.spec.containers.find((c) => c.name === MACHINE);

export type ContainerSize = { cpu: number; memory: string; gpus: number };

export const containerSize = (d: DeploymentKind): ContainerSize => {
  const requests = machineOf(d)?.resources?.requests ?? {};
  return {
    cpu: cpuCores(requests.cpu ?? '0'),
    memory: requests.memory ?? '',
    gpus: Number(requests[GPU] ?? '0') || 0,
  };
};

export const sizeText = (s: ContainerSize): string =>
  `${s.cpu} ${s.cpu === 1 ? 'CPU' : 'CPUs'}, ${s.memory.replace(/Gi$/, ' GiB')}${
    s.gpus > 0 ? `, ${s.gpus} GPU ${s.gpus === 1 ? 'share' : 'shares'}` : ''
  }`;

// -- reads ----------------------------------------------------------------------

export const useContainers = (ns: string): CustomWatchK8sResult<DeploymentKind[]> =>
  useK8sWatchResourceList<DeploymentKind[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(DeploymentModel),
        namespace: ns,
        selector: { matchExpressions: [{ key: CONTAINER_LABEL, operator: 'Exists' }] },
      }),
      [ns],
    ),
    DeploymentModel,
  );

export const useContainerPods = (ns: string): CustomWatchK8sResult<PodKind[]> =>
  useK8sWatchResourceList<PodKind[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(PodModel),
        namespace: ns,
        selector: { matchExpressions: [{ key: CONTAINER_LABEL, operator: 'Exists' }] },
      }),
      [ns],
    ),
    PodModel,
  );

/** The pod of a machine: the newest one that is not on its way out, else any. */
export const podOf = (pods: PodKind[], name: string): PodKind | undefined => {
  const mine = pods
    .filter((p) => p.metadata?.labels?.[CONTAINER_LABEL] === name)
    .toSorted((a, b) =>
      (b.metadata?.creationTimestamp ?? '').localeCompare(a.metadata?.creationTimestamp ?? ''),
    );
  return mine.find((p) => !p.metadata?.deletionTimestamp) ?? mine.at(0);
};

/** GPU shares: what the project's quota allows, and what is free of it. */
export const useGpuRoom = (ns: string): { total: number; free: number } => {
  const [quotas] = useK8sWatchResourceList<ResourceQuotaKind[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(ResourceQuotaModel),
        namespace: ns,
      }),
      [ns],
    ),
    ResourceQuotaModel,
  );
  return React.useMemo(() => {
    const key = `requests.${GPU}`;
    let total = 0;
    let free = 0;
    quotas.forEach((q) => {
      const hard = q.status?.hard?.[key];
      if (hard !== undefined) {
        total = Number(hard) || 0;
        free = Math.max(0, total - (Number(q.status?.used?.[key] ?? '0') || 0));
      }
    });
    return { total, free };
  }, [quotas]);
};

// -- the state ------------------------------------------------------------------

const BAD_WAITS = [
  'ImagePullBackOff',
  'ErrImagePull',
  'CrashLoopBackOff',
  'CreateContainerError',
  'CreateContainerConfigError',
  'RunContainerError',
];

/**
 * Why the cluster did not make the machine's pod, in the project's words.
 * The message comes from the Deployment (its ReplicaFailure condition).
 */
const plainFailure = (message: string): string => {
  if (/exceeded quota/.test(message)) {
    if (/nvidia\.com\/gpu/.test(message)) {
      return 'The project has no GPU share free for this machine. Stop a workbench or a machine that holds one.';
    }
    return 'The project has no CPU or memory left for this machine. Stop a workbench or a machine.';
  }
  // CEAMLS Cluster Admin makes the service account and its right to the
  // constraint for every project; a member cannot. The Deployment tries
  // again by itself, so the machine starts when they are in place.
  if (new RegExp(`serviceaccount "?${SERVICE_ACCOUNT}"? not found`).test(message)) {
    return `This project has no service account ${SERVICE_ACCOUNT}, which a system container runs as. CEAMLS Cluster Admin makes it for every project. Ask an administrator to check the project. The machine starts by itself when the account is there.`;
  }
  if (/not usable by user or serviceaccount/.test(message)) {
    return `The service account ${SERVICE_ACCOUNT} of this project may not use the security constraint ${SCC}. CEAMLS Cluster Admin gives every project that right. Ask an administrator to check the project. The machine starts by itself when the right is there.`;
  }
  return message;
};

/** The machine's state in one word, from its Deployment and its pod. */
export const containerState = (
  d: DeploymentKind | undefined,
  pod: PodKind | undefined,
): VmState => {
  if (!d) {
    return { word: 'Unknown', tone: 'off', busy: false };
  }
  if (d.metadata?.deletionTimestamp) {
    return { word: 'Deleting', tone: 'wait', busy: true };
  }
  if ((d.spec.replicas ?? 1) === 0) {
    return pod
      ? { word: 'Stopping', tone: 'wait', busy: true }
      : { word: 'Stopped', tone: 'off', busy: false };
  }
  if (!pod) {
    const failure = d.status?.conditions?.find(
      (c) => c.type === 'ReplicaFailure' && c.status === 'True',
    );
    return failure
      ? {
          word: 'Not running',
          tone: 'bad',
          busy: false,
          detail: plainFailure(failure.message ?? ''),
        }
      : { word: 'Starting', tone: 'wait', busy: true };
  }
  if (pod.metadata?.deletionTimestamp) {
    return { word: 'Restarting', tone: 'wait', busy: true };
  }
  const unschedulable = pod.status?.conditions?.find(
    (c) => c.type === 'PodScheduled' && c.status === 'False' && c.reason === 'Unschedulable',
  );
  if (unschedulable) {
    return {
      word: 'Waiting',
      tone: 'wait',
      busy: false,
      detail: /nvidia\.com\/gpu/.test(unschedulable.message ?? '')
        ? 'Every GPU share on the cluster is in use. The machine starts when one is free.'
        : unschedulable.message,
    };
  }
  const statuses = [
    ...(pod.status?.initContainerStatuses ?? []),
    ...(pod.status?.containerStatuses ?? []),
  ];
  const bad = statuses.find((s) => BAD_WAITS.includes(s.state?.waiting?.reason ?? ''));
  if (bad) {
    return {
      word: 'Not running',
      tone: 'bad',
      busy: false,
      detail: bad.state?.waiting?.message ?? bad.state?.waiting?.reason,
    };
  }
  if (pod.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True')) {
    return { word: 'Running', tone: 'ok', busy: false };
  }
  const seeding = pod.status?.initContainerStatuses?.some((s) => s.state?.running);
  return {
    word: 'Starting',
    tone: 'wait',
    busy: true,
    detail: seeding ? 'Copying the image to the disk. Only the first start does this.' : undefined,
  };
};

// -- changes --------------------------------------------------------------------

export type NewContainer = {
  name: string;
  image: ContainerImage;
  cpu: number;
  memoryGiB: number;
  diskGiB: number;
  gpus: number;
  /** Mount the project environment (Secrets and variables). */
  env: boolean;
  /** The connection Secrets to mount, by name. */
  connections: string[];
  /** Variables of this machine only. */
  vars: { name: string; value: string }[];
};

/**
 * Where the pod mounts the environment, one file per variable. The profile
 * file that SEED_SCRIPT writes exports what is there in every shell. The
 * volumes are not subPath mounts, so a changed value reaches a new shell
 * within a minute, without a restart. The project environment uses the
 * paths of a VM. The `ceamls` command builds the same volumes (cluster
 * repo: cli/src/cmd/containers.rs, env_volumes).
 */
const ENV_MOUNT = '/mnt/ceamls/env';
const SECRET_MOUNT = '/mnt/ceamls/secrets';
const CONNECTIONS_MOUNT = '/mnt/ceamls/connections';
const MACHINE_ENV_MOUNT = '/mnt/ceamls/machine';
/** The project's S3 connection, which CEAMLS Cluster Admin makes in every project. */
export const S3_CONNECTION = 'ceamls-s3';

/** The Secret with the variables of one machine. */
export const machineEnvSecretName = (name: string): string => `sc-${name}-env`;

type Volume = Record<string, unknown>;
type Mount = { name: string; mountPath: string; readOnly?: boolean };

export const environmentVolumes = (
  form: Pick<NewContainer, 'name' | 'env' | 'connections'>,
): { volumes: Volume[]; mounts: Mount[] } => {
  const volumes: Volume[] = [];
  const mounts: Mount[] = [];
  if (form.env) {
    volumes.push({
      name: 'env',
      configMap: { name: ENV_CONFIGMAP, optional: true, defaultMode: 0o444 },
    });
    mounts.push({ name: 'env', mountPath: ENV_MOUNT, readOnly: true });
    volumes.push({
      name: 'env-secrets',
      secret: { secretName: ENV_SECRET, optional: true, defaultMode: 0o444 },
    });
    mounts.push({ name: 'env-secrets', mountPath: SECRET_MOUNT, readOnly: true });
  }
  form.connections.forEach((c, i) => {
    volumes.push({
      name: `connection-${i}`,
      secret: { secretName: c, optional: true, defaultMode: 0o444 },
    });
    mounts.push({
      name: `connection-${i}`,
      mountPath: `${CONNECTIONS_MOUNT}/${c}`,
      readOnly: true,
    });
  });
  // Always there, so a variable of this machine added later needs no restart.
  volumes.push({
    name: 'machine-env',
    secret: { secretName: machineEnvSecretName(form.name), optional: true, defaultMode: 0o444 },
  });
  mounts.push({ name: 'machine-env', mountPath: MACHINE_ENV_MOUNT, readOnly: true });
  return { volumes, mounts };
};

/** What a machine loads: the project environment, and the connections by name. */
export const loadedEnv = (d: DeploymentKind): { env: boolean; connections: string[] } => {
  const volumes = d.spec.template.spec.volumes ?? [];
  const nameOf = (v: Record<string, unknown>): string => (typeof v.name === 'string' ? v.name : '');
  const secretOf = (v: Record<string, unknown>): string => {
    const sec = v.secret;
    return typeof sec === 'object' && sec !== null && 'secretName' in sec
      ? String(sec.secretName)
      : '';
  };
  return {
    env: volumes.some((v) => nameOf(v) === 'env'),
    connections: volumes.filter((v) => nameOf(v).startsWith('connection-')).map(secretOf),
  };
};

/** The names of the variables of one machine, or [] when it has none. */
export const useMachineVars = (ns: string, name: string): string[] => {
  const [names, setNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    let live = true;
    k8sGetResource<SecretKind>({
      model: SecretModel,
      queryOptions: { name: machineEnvSecretName(name), ns },
    })
      .then((sec) => live && setNames(Object.keys(sec.data ?? {}).toSorted()))
      .catch(() => live && setNames([]));
    return () => {
      live = false;
    };
  }, [ns, name]);
  return names;
};

/**
 * Where the pod mounts the machine's disk, and the annotation that asks the
 * node to make that disk the root directory of the machine. A pod cannot
 * mount a volume at /, so a hook on the node moves the disk there before
 * the machine starts (cluster repo: scripts/templates/ceamls-root-on-volume.sh).
 * Everything in the machine is then on the disk. The `ceamls` command
 * builds the same pod (cluster repo: cli/src/cmd/containers.rs): change
 * both together.
 */
const ROOT_MOUNT = '/.ceamls-root';
const ROOT_ANNO = 'ceamls.morgan.edu/root-on-volume';

// The first start copies the image to the disk. The loop copies each
// top-level entry that the disk lacks, so a disk from before 2026-11-27,
// which held a fixed list of directories, gets the rest. Without the marker
// the copy did not finish and runs again. Then, at every start, it writes
// the profile file that exports the environment (environmentVolumes), so a
// machine made before the file existed gets it too.
const SEED_SCRIPT = `set -e
if [ ! -e /disk/.ceamls-root-seeded ]; then
  for e in /* /.[!.]*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    case "$e" in /disk|/proc|/sys|/dev|/run|/tmp) continue ;; esac
    [ -e "/disk$e" ] || [ -L "/disk$e" ] || cp -ax "$e" /disk/
  done
  mkdir -p /disk/proc /disk/sys /disk/dev /disk/run /disk/tmp
  chmod 1777 /disk/tmp
  touch /disk/.ceamls-root-seeded
fi
mkdir -p /disk/etc/profile.d
cat > /disk/etc/profile.d/ceamls-env.sh <<'CEAMLS_ENV'
# Written at every start of this machine; a change here is lost.
# The project environment, the connections and the variables of this
# machine: one file per variable under /mnt/ceamls, exported in every
# shell you open. A later directory wins over an earlier one.
for d in /mnt/ceamls/env /mnt/ceamls/secrets /mnt/ceamls/connections/* /mnt/ceamls/machine; do
  for f in "$d"/*; do
    [ -f "$f" ] || continue
    n=\${f##*/}
    case $n in [A-Za-z_]*) ;; *) continue ;; esac
    case $n in *[!A-Za-z0-9_]*) continue ;; esac
    export "$n=$(cat "$f")"
  done
done
unset d f n
CEAMLS_ENV
`;

export const newDeployment = (ns: string, form: NewContainer, owner: string): DeploymentKind => {
  const labels = { [CONTAINER_LABEL]: form.name };
  const environment = environmentVolumes(form);
  const amounts = {
    cpu: String(form.cpu),
    memory: `${form.memoryGiB}Gi`,
    ...(form.gpus > 0 ? { [GPU]: String(form.gpus) } : {}),
  };
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: deploymentName(form.name),
      namespace: ns,
      labels: {
        ...labels,
        [IMAGE_LABEL]: form.image.name,
        'app.kubernetes.io/managed-by': 'ceamls-hub',
      },
      annotations: { [SSH_PEOPLE_ANNO]: owner.toLowerCase() },
    },
    spec: {
      replicas: 1,
      // One pod at a time: the disk attaches to one pod only.
      strategy: { type: 'Recreate' },
      selector: { matchLabels: labels },
      template: {
        metadata: {
          labels,
          annotations: { 'openshift.io/required-scc': SCC, [ROOT_ANNO]: 'true' },
        },
        spec: {
          serviceAccountName: SERVICE_ACCOUNT,
          automountServiceAccountToken: false,
          hostname: form.name,
          // A user namespace: root in the machine is an ordinary user on
          // the node. The stock crun of the nodes crashes when a container
          // with a GPU joins one, so the pod asks for the fixed crun.
          hostUsers: false,
          runtimeClassName: RUNTIME_CLASS,
          terminationGracePeriodSeconds: 30,
          // The SELinux type comes from the constraint. A type written here
          // without a level is refused.
          securityContext: {
            runAsUser: 0,
            runAsGroup: 0,
            // ping without a capability, for every user in the machine.
            sysctls: [{ name: 'net.ipv4.ping_group_range', value: '0 2147483647' }],
          },
          initContainers: [
            {
              name: 'seed',
              image: form.image.ref,
              imagePullPolicy: 'Always',
              command: ['/bin/sh', '-c', SEED_SCRIPT],
              securityContext: {
                allowPrivilegeEscalation: true,
                capabilities: { add: ['SETFCAP'] },
              },
              resources: {
                requests: { cpu: '1', memory: '1Gi' },
                limits: { cpu: '2', memory: '1Gi' },
              },
              volumeMounts: [{ name: 'root', mountPath: '/disk' }],
            },
          ],
          containers: [
            {
              name: MACHINE,
              image: form.image.ref,
              command: ['/sbin/init'],
              env: [{ name: 'container', value: 'oci' }],
              securityContext: {
                allowPrivilegeEscalation: true,
                capabilities: { add: ['SYS_CHROOT', 'AUDIT_WRITE', 'SETFCAP'] },
              },
              // Ready when systemd has finished the boot, on the disk and
              // not on the image (a node without the hook).
              readinessProbe: {
                exec: {
                  command: [
                    '/bin/sh',
                    '-c',
                    `! mountpoint -q ${ROOT_MOUNT} && systemctl is-system-running | grep -qE "running|degraded"`,
                  ],
                },
                periodSeconds: 3,
              },
              resources: { requests: amounts, limits: amounts },
              volumeMounts: [
                { name: 'root', mountPath: ROOT_MOUNT },
                { name: 'ssh', mountPath: '/etc/ceamls/ssh', readOnly: true },
                { name: 'shm', mountPath: '/dev/shm' },
                ...environment.mounts,
              ],
            },
          ],
          volumes: [
            { name: 'root', persistentVolumeClaim: { claimName: diskName(form.name) } },
            {
              name: 'ssh',
              secret: { secretName: keysSecretName(form.name), defaultMode: 0o444, optional: true },
            },
            { name: 'shm', emptyDir: { medium: 'Memory' } },
            ...environment.volumes,
          ],
        },
      },
    },
  };
};

const exists = (e: unknown): boolean =>
  (e instanceof K8sStatusError && e.statusObject.code === 409) ||
  (e instanceof Error && /already exists/.test(e.message));

/** Create an object; one that is there already is fine. */
const ensure = async <T extends K8sResourceCommon>(
  model: K8sModelCommon,
  resource: T,
): Promise<void> => {
  try {
    await k8sCreateResource<T>({ model, resource });
  } catch (e) {
    if (!exists(e)) {
      throw e;
    }
  }
};

const owned = (d: DeploymentKind) => [
  {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    name: d.metadata?.name ?? '',
    uid: d.metadata?.uid ?? '',
  },
];

export const createContainer = async (
  ns: string,
  form: NewContainer,
  owner: string,
): Promise<void> => {
  const made = await k8sCreateResource<DeploymentKind>({
    model: DeploymentModel,
    resource: newDeployment(ns, form, owner),
  });
  try {
    // The disk and the keys belong to the Deployment, so they go with it.
    await k8sCreateResource<PvcKind>({
      model: PvcModel,
      resource: {
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: {
          name: diskName(form.name),
          namespace: ns,
          labels: { [CONTAINER_LABEL]: form.name },
          ownerReferences: owned(made),
        },
        spec: {
          accessModes: ['ReadWriteOnce'],
          storageClassName: DISK_CLASS,
          resources: { requests: { storage: `${form.diskGiB}Gi` } },
        },
      },
    });
    // The maker's keys from the project's directory, so the first SSH works
    // at once. An administrator's keys are not in the directory; CEAMLS
    // Cluster Admin writes them a few seconds after the sync request.
    const directory = await k8sGetResource<SecretKind>({
      model: SecretModel,
      queryOptions: { name: SSH_KEYS_SECRET, ns },
    }).catch(() => undefined);
    const prefix = `${secretKeyName(owner)}-`;
    await ensure<SecretKind>(SecretModel, {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: keysSecretName(form.name),
        namespace: ns,
        labels: { 'ceamls.morgan.edu/project': ns, [VM_LABEL]: deploymentName(form.name) },
        annotations: { 'ceamls.morgan.edu/people': owner.toLowerCase() },
        ownerReferences: owned(made),
      },
      data: Object.fromEntries(
        Object.entries(directory?.data ?? {}).filter(([k]) => k.startsWith(prefix)),
      ),
    });
    if (form.vars.length > 0) {
      await k8sCreateResource<SecretKind & { type: string; stringData: Record<string, string> }>({
        model: SecretModel,
        resource: {
          apiVersion: 'v1',
          kind: 'Secret',
          metadata: {
            name: machineEnvSecretName(form.name),
            namespace: ns,
            labels: { [CONTAINER_LABEL]: form.name },
            ownerReferences: owned(made),
          },
          type: 'Opaque',
          stringData: Object.fromEntries(form.vars.map((v) => [v.name, v.value])),
        },
      });
    }
    await kickKeySync(ns);
  } catch (e) {
    await k8sDeleteResource({
      model: DeploymentModel,
      queryOptions: { name: deploymentName(form.name), ns },
    }).catch(() => undefined);
    throw e;
  }
};

/** Deletes the machine. Its disk, its keys Secret and its snapshots go with it: the Deployment owns them. */
export const deleteContainer = (ns: string, name: string): Promise<unknown> =>
  k8sDeleteResource({
    model: DeploymentModel,
    queryOptions: { name: deploymentName(name), ns },
  });

const setReplicas = (ns: string, name: string, replicas: number): Promise<DeploymentKind> =>
  k8sPatchResource<DeploymentKind>({
    model: DeploymentModel,
    queryOptions: { name: deploymentName(name), ns },
    patches: [{ op: 'replace', path: '/spec/replicas', value: replicas }],
  });

export type ContainerAction = 'start' | 'stop' | 'restart';

export const containerAction = async (
  ns: string,
  name: string,
  action: ContainerAction,
  pod?: PodKind,
): Promise<void> => {
  if (action === 'restart') {
    // The Deployment makes a new pod when this one is gone.
    if (pod?.metadata?.name) {
      await k8sDeleteResource({ model: PodModel, queryOptions: { name: pod.metadata.name, ns } });
    }
    return;
  }
  await setReplicas(ns, name, action === 'start' ? 1 : 0);
};

/** A shell in the machine, through the hub's websocket proxy. One command
 *  word only: the proxy keeps one value of a repeated query key. */
const execSocketUrl = (ns: string, pod: string, command: string, terminal: boolean): string =>
  `${window.location.protocol.replace(/^http/i, 'ws')}//${
    window.location.host
  }/wss/k8s/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(
    pod,
  )}/exec?container=${MACHINE}&command=${encodeURIComponent(command)}&stdout=true&stderr=true${
    terminal ? '&stdin=true&tty=true' : ''
  }`;

export const shellSocketUrl = (ns: string, pod: string): string =>
  execSocketUrl(ns, pod, '/usr/local/bin/ceamls-shell', true);

/**
 * SSH from a computer with the `ceamls` command signed in. The command
 * forwards a port to port 22 of the pod through the cluster API, and signs
 * in as the image's user.
 */
export const sshCommand = (ns: string, name: string): string =>
  `ceamls system-container ssh ${name} -p ${ns}`;

export const diskOf = async (ns: string, name: string): Promise<string | undefined> =>
  k8sGetResource<PvcKind>({ model: PvcModel, queryOptions: { name: diskName(name), ns } })
    .then((p) => p.spec.resources.requests.storage)
    .catch(() => undefined);

// -- usage ------------------------------------------------------------------------

/**
 * The Prometheus queries of the Usage card. A pod of the Deployment is
 * named sc-<name>-<hash>-<id>. The pattern takes exactly those two parts,
 * so the machine `a` does not count the pods of a machine `a-b`.
 */
export const usageQueries = (
  ns: string,
  name: string,
): { cpu: string; memory: string; diskUsed: string; diskSize: string } => {
  const pod = `{namespace="${ns}",pod=~"${deploymentName(
    name,
  )}-[a-z0-9]+-[a-z0-9]+",container="${MACHINE}"}`;
  const disk = `{namespace="${ns}",persistentvolumeclaim="${diskName(name)}"}`;
  return {
    cpu: `sum(rate(container_cpu_usage_seconds_total${pod}[5m]))`,
    memory: `sum(container_memory_working_set_bytes${pod})`,
    diskUsed: `max(kubelet_volume_stats_used_bytes${disk})`,
    diskSize: `max(kubelet_volume_stats_capacity_bytes${disk})`,
  };
};

// -- snapshots --------------------------------------------------------------------

/** The snapshots of one machine, newest first. */
export const useContainerSnapshots = (
  ns: string,
  name: string,
): [VolumeSnapshotKind[], boolean, Error | undefined] => {
  const [all, loaded, error] = useK8sWatchResourceList<VolumeSnapshotKind[]>(
    React.useMemo(
      () => ({
        isList: true,
        groupVersionKind: groupVersionKind(VolumeSnapshotModel),
        namespace: ns,
        selector: { matchLabels: { [CONTAINER_LABEL]: name } },
      }),
      [ns, name],
    ),
    VolumeSnapshotModel,
  );
  const sorted = React.useMemo(
    () =>
      all.toSorted(
        (a, b) =>
          Date.parse(b.metadata?.creationTimestamp ?? '') -
          Date.parse(a.metadata?.creationTimestamp ?? ''),
      ),
    [all],
  );
  return [sorted, loaded, error];
};

/** The name the person gave a snapshot: the object's name without `sc-<name>-`. */
export const snapshotName = (machine: string, s: VolumeSnapshotKind): string => {
  const full = s.metadata?.name ?? '';
  const prefix = snapshotPrefix(machine);
  return full.startsWith(prefix) ? full.slice(prefix.length) : full;
};

/** A snapshot can be restored when the cluster says it is ready to use. */
export const containerSnapshotState = (s: VolumeSnapshotKind): SnapshotState => {
  if (s.metadata?.deletionTimestamp) {
    return { word: 'Deleting', tone: 'wait' };
  }
  if (s.status?.readyToUse) {
    return { word: 'Ready', tone: 'ok' };
  }
  if (s.status?.error) {
    return { word: 'Failed', tone: 'bad', detail: s.status.error.message };
  }
  return { word: 'Taking', tone: 'wait' };
};

/**
 * Writes to the disk what the kernel of a running machine still holds in
 * memory, by running `sync` in it. Linux keeps a new file in memory for up
 * to 30 seconds, and a snapshot copies the disk, so without this a file
 * from the last half minute came back empty after a restore (tested
 * 2026-11-27). A stopped machine has nothing in memory. When the command
 * cannot run, the snapshot is still taken. The `ceamls` command does the
 * same (`flush_disk`).
 */
const flushDisk = async (ns: string, name: string): Promise<void> => {
  const pods = await k8sListResourceItems<PodKind>({
    model: PodModel,
    queryOptions: { ns, queryParams: { labelSelector: `${CONTAINER_LABEL}=${name}` } },
  }).catch((): PodKind[] => []);
  const pod = pods.find(
    (p) =>
      !p.metadata?.deletionTimestamp &&
      p.status?.containerStatuses?.some((c) => c.name === MACHINE && c.state?.running),
  )?.metadata?.name;
  if (!pod) {
    return;
  }
  // The cluster closes the socket when the command ends.
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(execSocketUrl(ns, pod, '/usr/bin/sync', false), ['v4.channel.k8s.io']);
    const timer = setTimeout(() => ws.close(), 15000);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onclose = done;
    ws.onerror = done;
  });
};

/** Takes a snapshot of the machine's disk. `snapshot` is the name the person gave it. */
export const createContainerSnapshot = async (
  ns: string,
  machine: DeploymentKind,
  snapshot: string,
  note: string,
): Promise<VolumeSnapshotKind> => {
  const name = containerName(machine);
  await flushDisk(ns, name);
  return k8sCreateResource<VolumeSnapshotKind>({
    model: VolumeSnapshotModel,
    resource: {
      apiVersion: 'snapshot.storage.k8s.io/v1',
      kind: 'VolumeSnapshot',
      metadata: {
        name: `${snapshotPrefix(name)}${snapshot}`,
        namespace: ns,
        labels: { [CONTAINER_LABEL]: name },
        ...(note.trim() ? { annotations: { [SNAPSHOT_NOTE]: note.trim() } } : {}),
        ownerReferences: owned(machine),
      },
      spec: {
        volumeSnapshotClassName: SNAPSHOT_CLASS,
        source: { persistentVolumeClaimName: diskName(name) },
      },
    },
  });
};

/** Deletes a snapshot by the name of its object. */
export const deleteContainerSnapshot = (ns: string, id: string): Promise<unknown> =>
  k8sDeleteResource({ model: VolumeSnapshotModel, queryOptions: { name: id, ns } });

const sleep = (ms: number) =>
  new Promise<void>((r) => {
    setTimeout(r, ms);
  });

const notFound = (e: unknown): boolean =>
  e instanceof K8sStatusError && e.statusObject.code === 404;

/** The machine's disk, or undefined when there is none. */
const getDisk = (ns: string, name: string): Promise<PvcKind | undefined> =>
  k8sGetResource<PvcKind>({ model: PvcModel, queryOptions: { name: diskName(name), ns } }).catch(
    (e: unknown) => {
      if (notFound(e)) {
        return undefined;
      }
      throw e;
    },
  );

/**
 * Puts the disk back to a snapshot. A disk cannot go back in place, so the
 * restore deletes the disk and makes it again from the snapshot, with the
 * same name, size, label and owner. What was on the disk is gone. The
 * machine must be stopped: a pod holds the disk, and the cluster does not
 * delete a disk that a pod holds. `id` is the name of the snapshot object.
 */
export const restoreContainerSnapshot = async (
  ns: string,
  name: string,
  id: string,
): Promise<void> => {
  const machine = await k8sGetResource<DeploymentKind>({
    model: DeploymentModel,
    queryOptions: { name: deploymentName(name), ns },
  });
  const pods = await k8sListResourceItems<PodKind>({
    model: PodModel,
    queryOptions: { ns, queryParams: { labelSelector: `${CONTAINER_LABEL}=${name}` } },
  });
  if ((machine.spec.replicas ?? 1) !== 0 || pods.length > 0) {
    throw new Error('The machine is not stopped. Stop it, then restore the snapshot.');
  }
  const snapshot = await k8sGetResource<VolumeSnapshotKind>({
    model: VolumeSnapshotModel,
    queryOptions: { name: id, ns },
  });
  if (!snapshot.status?.readyToUse) {
    throw new Error('The snapshot is not ready to use.');
  }
  // After a restore that failed half way there is no disk. The snapshot
  // still knows the size.
  const old = await getDisk(ns, name);
  const size = old?.spec.resources.requests.storage ?? snapshot.status.restoreSize;
  if (!size) {
    throw new Error('The size of the disk is not known. Nothing was changed.');
  }
  if (old) {
    await k8sDeleteResource({ model: PvcModel, queryOptions: { name: diskName(name), ns } });
    let gone = false;
    for (let i = 0; i < 60 && !gone; i += 1) {
      await sleep(2000);
      gone = (await getDisk(ns, name)) === undefined;
    }
    if (!gone) {
      throw new Error(
        'The cluster did not delete the old disk in two minutes, so the snapshot is not restored. Restore it again in a minute.',
      );
    }
  }
  const disk: PvcKind = {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: {
      name: diskName(name),
      namespace: ns,
      labels: { [CONTAINER_LABEL]: name },
      ownerReferences: owned(machine),
    },
    spec: {
      accessModes: ['ReadWriteOnce'],
      storageClassName: DISK_CLASS,
      resources: { requests: { storage: size } },
      dataSource: { apiGroup: 'snapshot.storage.k8s.io', kind: 'VolumeSnapshot', name: id },
    },
  };
  // The quota can count the old disk for a moment after it is gone. A
  // project close to its storage limit then gets "exceeded quota", so try
  // a few times.
  for (let i = 0; ; i += 1) {
    try {
      await k8sCreateResource<PvcKind>({ model: PvcModel, resource: disk });
      break;
    } catch (e) {
      if (i < 5 && e instanceof Error && /exceeded quota/.test(e.message)) {
        await sleep(2000);
      } else {
        throw new Error(
          `The old disk is deleted and the new one was not made: ${
            e instanceof Error ? e.message : 'the request failed'
          }. Restore the snapshot again.`,
        );
      }
    }
  }
  // The storage class binds a disk at once, so "Bound" means the copy of
  // the snapshot is there.
  for (let i = 0; i < 90; i += 1) {
    if ((await getDisk(ns, name))?.status?.phase === 'Bound') {
      return;
    }
    await sleep(2000);
  }
  throw new Error(
    'The new disk is not ready after three minutes. The cluster keeps trying to make it. You can start the machine: it waits for the disk.',
  );
};
