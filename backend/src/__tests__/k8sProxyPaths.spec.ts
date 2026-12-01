import http from 'http';
import { AddressInfo } from 'net';
import fastify from 'fastify';
import fastifyAccepts from '@fastify/accepts';
import fastifyWebsocket from '@fastify/websocket';
import WebSocket, { WebSocketServer } from 'ws';
import { isOwnOrigin, isSafeKubePath } from '../utils/kubePath';
import { getAccessToken, getDirectCallOptions } from '../utils/directCallUtils';
import { passThroughResource, passThroughText } from '../utils/pass-through';
import wssK8sRoutes from '../routes/wss/k8s/index';
import apiK8sRoutes from '../routes/api/k8s/index';

jest.mock('../utils/directCallUtils');
jest.mock('../utils/fileUtils', () => ({ logRequestDetails: jest.fn() }));
jest.mock('../utils/pass-through', () => ({
  ...jest.requireActual('../utils/pass-through'),
  passThroughResource: jest.fn(),
  passThroughText: jest.fn(),
}));

describe('isSafeKubePath', () => {
  it.each([
    'api/v1/namespaces/p/pods/run-abc12345-x7x2p/exec',
    'apis/rbac.authorization.k8s.io/v1/clusterroles/system:controller:job-controller',
    'apis/user.openshift.io/v1/groups/The team',
    'api/v1/namespaces/p/secrets/a..b',
    'api/',
  ])('takes %s', (path) => {
    expect(isSafeKubePath(path)).toBe(true);
  });

  it.each([
    'api/v1/namespaces/p/pods/x/../../../victim/pods/y',
    'api/v1/namespaces/p/pods/x/%2e%2e/%2E./victim',
    'api/v1/namespaces/p/pods/x\\..\\victim',
    'api/v1/namespaces/p/pods/x/exec?command=sh',
    'api/v1/namespaces/p/pods/x#y',
    'api/v1/namespaces/p/./pods',
    'api/v1/namespaces/p/pods/.. ',
    'api/v1/namespaces/p/pods/.\t./x',
    'api/v1/namespaces/p/pods/.\n./x',
  ])('refuses %j', (path) => {
    expect(isSafeKubePath(path)).toBe(false);
  });
});

describe('isOwnOrigin', () => {
  const hub = 'cloud.apps.example.com';

  it('takes a page of the hub, and a program, which sends no origin', () => {
    expect(isOwnOrigin(`https://${hub}`, 'anything', hub)).toBe(true);
    expect(isOwnOrigin(undefined, 'anything', hub)).toBe(true);
  });

  it('refuses a page of another name of the cluster, and an origin that is no address', () => {
    expect(isOwnOrigin('https://evil-proj.apps.example.com', hub, hub)).toBe(false);
    expect(isOwnOrigin(`https://${hub}.evil.example`, hub, hub)).toBe(false);
    expect(isOwnOrigin('null', hub, hub)).toBe(false);
    expect(isOwnOrigin('', hub, hub)).toBe(false);
  });

  it('compares with the host of the request when the hub has no set name', () => {
    expect(isOwnOrigin('http://localhost:4010', 'localhost:4010', undefined)).toBe(true);
    expect(isOwnOrigin('http://evil.example', 'localhost:4010', undefined)).toBe(false);
  });
});

describe('The proxies to the cluster, with real addresses', () => {
  let cluster: http.Server;
  let clusterSockets: WebSocketServer;
  let app: ReturnType<typeof fastify>;
  let port: number;
  let opened: string[];
  const domain = process.env.GATEWAY_DOMAIN;

  beforeEach(async () => {
    opened = [];
    jest.clearAllMocks();
    (getDirectCallOptions as jest.Mock).mockResolvedValue({});
    (getAccessToken as jest.Mock).mockReturnValue('test-token');
    (passThroughResource as jest.Mock).mockResolvedValue({ ok: true });
    (passThroughText as jest.Mock).mockResolvedValue('ok');
    cluster = http.createServer();
    clusterSockets = new WebSocketServer({
      server: cluster,
      handleProtocols: (asked) => Array.from(asked).pop() ?? false,
    });
    clusterSockets.on('connection', (socket, req) => {
      opened.push(req.url ?? '');
      socket.send('hello');
    });
    await new Promise<void>((resolve) => {
      cluster.listen(0, '127.0.0.1', resolve);
    });
    const server = `http://127.0.0.1:${(cluster.address() as AddressInfo).port}`;
    process.env.GATEWAY_DOMAIN = 'cloud.apps.example.com';
    app = fastify();
    app.decorate('kube', { config: { getCurrentCluster: () => ({ server }) } } as never);
    await app.register(fastifyAccepts);
    await app.register(fastifyWebsocket);
    await app.register(wssK8sRoutes as never, { prefix: '/wss/k8s' });
    await app.register(apiK8sRoutes as never, { prefix: '/api/k8s' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    clusterSockets.clients.forEach((c) => c.terminate());
    await app.close();
    await new Promise((resolve) => {
      cluster.close(resolve);
    });
    if (domain === undefined) {
      delete process.env.GATEWAY_DOMAIN;
    } else {
      process.env.GATEWAY_DOMAIN = domain;
    }
  });

  /** The first message, or the code of the close. */
  const connect = (path: string, origin?: string): Promise<string | number> =>
    new Promise((resolve, reject) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}/wss/k8s/${path}`,
        ['v4.channel.k8s.io'],
        {
          origin,
        },
      );
      socket.on('message', (data) => {
        resolve(String(data));
        socket.terminate();
      });
      socket.on('close', (code) => resolve(code));
      socket.on('error', reject);
    });

  it('should open the exec that was asked for', async () => {
    const path = 'api/v1/namespaces/p/pods/runner/exec?command=a&command=b';
    expect(await connect(path, 'https://cloud.apps.example.com')).toBe('hello');
    expect(opened).toEqual(['/api/v1/namespaces/p/pods/runner/exec?command=a&command=b']);
  });

  it('should refuse the name of a pod that leads to another pod', async () => {
    const pod = 'x/%2e%2e/%2e%2e/%2e%2e/victim/pods/y/exec?container=main&command=sh&z=';
    const path = `api/v1/namespaces/p/pods/${encodeURIComponent(pod)}/exec?command=a`;
    expect(await connect(path, 'https://cloud.apps.example.com')).toBe(1008);
    expect(opened).toEqual([]);
  });

  it('should refuse a page of another name of the cluster', async () => {
    const path = 'api/v1/namespaces/p/pods/runner/exec?command=a';
    expect(await connect(path, 'https://evil-proj.apps.example.com')).toBe(1008);
    expect(opened).toEqual([]);
  });

  it('should pass on a plain call and refuse one that leads elsewhere', async () => {
    const good = await app.inject({
      method: 'GET',
      url: '/api/k8s/api/v1/namespaces/p/pods',
      headers: { accept: 'application/json' },
    });
    expect(good.statusCode).toBe(200);
    expect(passThroughResource).toHaveBeenCalledTimes(1);

    const name = encodeURIComponent('x/%2e%2e/%2e%2e/%2e%2e/victim/pods/y?z=');
    const bad = await app.inject({
      method: 'DELETE',
      url: `/api/k8s/api/v1/namespaces/p/pods/${name}`,
      headers: { accept: 'application/json' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ kind: 'Status', status: 'Failure' });
    expect(passThroughResource).toHaveBeenCalledTimes(1);
    expect(passThroughText).not.toHaveBeenCalled();
  });

  it('should make the cluster wait for a client that does not read', async () => {
    const piece = Buffer.alloc(1024 * 1024);
    const most = 200;
    let sent = 0;
    clusterSockets.on('connection', (socket) => {
      const more = () => {
        if (sent < most) {
          sent += 1;
          socket.send(piece, () => setImmediate(more));
        }
      };
      more();
    });
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/wss/k8s/api/v1/namespaces/p/pods/runner/exec`,
      ['v4.channel.k8s.io'],
    );
    let got = 0;
    socket.on('message', (data: Buffer) => {
      got += data.length;
    });
    await new Promise((resolve) => {
      socket.on('open', resolve);
    });
    socket.pause();
    await new Promise((resolve) => {
      setTimeout(resolve, 1500);
    });
    expect(sent).toBeLessThan(most / 2);
    socket.resume();
    const whole = most * piece.length + 'hello'.length;
    for (let i = 0; i < 100 && got < whole; i++) {
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
    }
    expect(got).toBe(whole);
    socket.terminate();
  }, 20000);
});
