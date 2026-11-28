import {
  IMAGES,
  containerSnapshotState,
  containerState,
  environmentVolumes,
  loadedEnv,
  newDeployment,
  snapshotName,
  sshCommand,
  usageQueries,
} from '#~/pages/ceamls/containers/api';
import type { DeploymentKind, VolumeSnapshotKind } from '#~/pages/ceamls/containers/types';

const machine = (replicas: number, failure?: string): DeploymentKind => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: 'sc-box', labels: { 'ceamls.morgan.edu/system-container': 'box' } },
  spec: {
    replicas,
    selector: { matchLabels: {} },
    template: { spec: { containers: [{ name: 'machine', image: 'ubuntu' }] } },
  },
  status: failure
    ? { conditions: [{ type: 'ReplicaFailure', status: 'True', message: failure }] }
    : {},
});

const snapshot = (
  name: string,
  status: VolumeSnapshotKind['status'],
  deletionTimestamp?: string,
): VolumeSnapshotKind => ({
  apiVersion: 'snapshot.storage.k8s.io/v1',
  kind: 'VolumeSnapshot',
  metadata: { name, deletionTimestamp },
  spec: { source: { persistentVolumeClaimName: 'sc-box-root' } },
  status,
});

describe('containerState', () => {
  it('says what to do when the project has no service account', () => {
    const state = containerState(
      machine(
        1,
        'pods "sc-box-5587c8848c-" is forbidden: error looking up service account smoke-test/ceamls-system-container: serviceaccount "ceamls-system-container" not found',
      ),
      undefined,
    );
    expect(state.word).toBe('Not running');
    expect(state.detail).toContain('Ask an administrator to check the project');
    expect(state.detail).not.toContain('forbidden');
  });

  it('says what to do when the service account may not use the constraint', () => {
    const state = containerState(
      machine(
        1,
        'pods "sc-box-5587c8848c-" is forbidden: unable to validate against any security context constraint: [provider "ceamls-system-container": Forbidden: not usable by user or serviceaccount]',
      ),
      undefined,
    );
    expect(state.detail).toContain('may not use the security constraint');
  });

  it('is stopped with no replica and no pod', () => {
    expect(containerState(machine(0), undefined)).toMatchObject({ word: 'Stopped', tone: 'off' });
  });
});

describe('usageQueries', () => {
  it('reads the container `machine` of the pod and the disk of the machine', () => {
    const q = usageQueries('smoke-test', 'box');
    expect(q.cpu).toBe(
      'sum(rate(container_cpu_usage_seconds_total{namespace="smoke-test",pod=~"sc-box-[a-z0-9]+-[a-z0-9]+",container="machine"}[5m]))',
    );
    expect(q.memory).toBe(
      'sum(container_memory_working_set_bytes{namespace="smoke-test",pod=~"sc-box-[a-z0-9]+-[a-z0-9]+",container="machine"})',
    );
    expect(q.diskUsed).toBe(
      'max(kubelet_volume_stats_used_bytes{namespace="smoke-test",persistentvolumeclaim="sc-box-root"})',
    );
    expect(q.diskSize).toBe(
      'max(kubelet_volume_stats_capacity_bytes{namespace="smoke-test",persistentvolumeclaim="sc-box-root"})',
    );
  });

  it('does not match the pods of a machine whose name starts the same', () => {
    const pattern = /pod=~"([^"]+)"/.exec(usageQueries('p', 'box').cpu)?.[1] ?? '';
    // Prometheus matches the whole value.
    const whole = new RegExp(`^(?:${pattern})$`);
    expect(whole.test('sc-box-5587c8848c-l9gd2')).toBe(true);
    expect(whole.test('sc-box-two-5587c8848c-l9gd2')).toBe(false);
  });
});

describe('snapshots', () => {
  it('shows the name the person gave, without the prefix of the machine', () => {
    expect(snapshotName('box', snapshot('sc-box-2026-11-27', {}))).toBe('2026-11-27');
    expect(snapshotName('box', snapshot('by-hand', {}))).toBe('by-hand');
  });

  it('is ready only when the cluster says it is ready to use', () => {
    expect(containerSnapshotState(snapshot('s', { readyToUse: true }))).toMatchObject({
      word: 'Ready',
      tone: 'ok',
    });
    expect(containerSnapshotState(snapshot('s', { readyToUse: false }))).toMatchObject({
      word: 'Taking',
      tone: 'wait',
    });
    expect(containerSnapshotState(snapshot('s', undefined)).word).toBe('Taking');
    expect(
      containerSnapshotState(snapshot('s', { readyToUse: false, error: { message: 'no space' } })),
    ).toMatchObject({ word: 'Failed', tone: 'bad', detail: 'no space' });
    expect(
      containerSnapshotState(snapshot('s', { readyToUse: true }, '2026-11-27T10:00:00Z')).word,
    ).toBe('Deleting');
  });
});

describe('sshCommand', () => {
  it('is the ceamls command with the project', () => {
    expect(sshCommand('smoke-test', 'box')).toBe('ceamls system-container ssh box -p smoke-test');
  });
});

describe('environmentVolumes', () => {
  // The same volumes as env_volumes in the ceamls command (cli/src/cmd/containers.rs).
  it('mounts the project environment, each connection and the machine variables', () => {
    const { volumes, mounts } = environmentVolumes({
      name: 'box',
      env: false,
      connections: ['ceamls-s3', 'registry'],
    });
    expect(volumes.map((v) => v.name)).toEqual(['connection-0', 'connection-1', 'machine-env']);
    expect(mounts.map((m) => m.mountPath)).toEqual([
      '/mnt/ceamls/connections/ceamls-s3',
      '/mnt/ceamls/connections/registry',
      '/mnt/ceamls/machine',
    ]);
    const withEnv = environmentVolumes({ name: 'box', env: true, connections: [] });
    expect(withEnv.volumes).toEqual([
      { name: 'env', configMap: { name: 'ceamls-env', optional: true, defaultMode: 0o444 } },
      {
        name: 'env-secrets',
        secret: { secretName: 'ceamls-env-secrets', optional: true, defaultMode: 0o444 },
      },
      {
        name: 'machine-env',
        secret: { secretName: 'sc-box-env', optional: true, defaultMode: 0o444 },
      },
    ]);
  });

  it('reads back what a machine loads', () => {
    const d = newDeployment(
      'proj',
      {
        name: 'box',
        image: IMAGES[0],
        cpu: 4,
        memoryGiB: 16,
        diskGiB: 30,
        gpus: 0,
        env: true,
        connections: ['ceamls-s3'],
        vars: [],
      },
      'ada@morgan.edu',
    );
    expect(loadedEnv(d)).toEqual({ env: true, connections: ['ceamls-s3'] });
  });
});
