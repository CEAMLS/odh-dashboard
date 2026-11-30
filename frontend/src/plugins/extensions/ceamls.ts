import type { NavExtension, RouteExtension } from '@odh-dashboard/plugin-core/extension-points';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';

// CEAMLS: top-level, project-scoped pages (Workbenches, Virtual machines,
// Storage > Volumes and Buckets, Secrets and connections) and the CEAMLS Chat item. Kept apart from navigation.ts/routes.ts
// so a rebase onto upstream only has to carry the one group changed there
// (Projects, which is also the landing page; there is no Home entry).
// Top-level order, by group, on 3.6:
//   1 Projects, 2 Workbenches, 2_x Virtual machines, 2_y System containers, 3 AI hub, 5 Develop & train,
//   6 Observe & monitor, 6_x Storage (Volumes, Buckets),
//   6_y Secrets and connections (Secrets and variables, Connections),
//   7_x CEAMLS Chat (no Learning resources),
//   8 Applications, 8 Settings
// CEAMLS Chat is an outside address: NavItemHref renders it as a link that
// opens a new tab. Plan: planning/hub_pages.md in the cluster repo.
// System containers are for every member of a project, like Virtual
// machines, and sit next to them (planning/system_containers.md in the
// cluster repo).

const extensions: (NavExtension | RouteExtension)[] = [
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.WORKBENCHES],
    },
    properties: {
      id: 'ceamls-workbenches',
      title: 'Workbenches',
      href: '/workbenches',
      path: '/workbenches/*',
      group: '2_workbenches',
      iconRef: () => import('#~/images/icons/WorkbenchesNavIcon'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-vms',
      title: 'Virtual machines',
      href: '/vms',
      path: '/vms/*',
      group: '2_x_vms',
      iconRef: () => import('#~/images/icons/VirtualMachinesNavIcon'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-system-containers',
      title: 'System containers',
      href: '/system-containers',
      path: '/system-containers/*',
      // The machine we ask people to use first, so the item sits above
      // Virtual machines: the group sorts after 2_workbenches and before 2_x_vms.
      group: '2_wz_system_containers',
      iconRef: () => import('#~/images/icons/SystemContainersNavIcon'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-runs',
      title: 'Runs',
      href: '/runs',
      path: '/runs/*',
      // After the machines: the group sorts after 2_x_vms.
      group: '2_y_runs',
      iconRef: () => import('#~/images/icons/RunsNavIcon'),
    },
  },
  {
    type: 'app.navigation/section',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-storage',
      title: 'Storage',
      group: '6_x_storage',
      iconRef: () => import('#~/images/icons/StorageNavIcon'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-volumes',
      title: 'Volumes',
      href: '/storage/volumes',
      path: '/storage/volumes/*',
      section: 'ceamls-storage',
      group: '1_volumes',
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-buckets',
      title: 'Buckets',
      href: '/storage/buckets',
      path: '/storage/buckets/*',
      section: 'ceamls-storage',
      group: '2_buckets',
    },
  },
  {
    type: 'app.navigation/section',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-config',
      title: 'Secrets and connections',
      group: '6_y_env',
      iconRef: () => import('#~/images/icons/EnvNavIcon'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-env',
      title: 'Secrets and variables',
      href: '/env',
      path: '/env/*',
      section: 'ceamls-config',
      group: '1_env',
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      id: 'ceamls-connections',
      title: 'Connections',
      href: '/connections',
      path: '/connections/*',
      section: 'ceamls-config',
      group: '2_connections',
    },
  },
  {
    type: 'app.navigation/href',
    properties: {
      id: 'ceamls-chat',
      title: 'CEAMLS Chat',
      href: 'https://chat.apps.ceamls.morgan.edu/',
      group: '7_x_chat',
      iconRef: () => import('#~/images/icons/ChatNavIcon'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.WORKBENCHES],
    },
    properties: {
      path: '/workbenches/*',
      component: () => import('#~/pages/ceamls/workbenches/GlobalWorkbenchesRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/vms/*',
      component: () => import('#~/pages/ceamls/vms/GlobalVmsRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/system-containers/*',
      component: () => import('#~/pages/ceamls/containers/GlobalContainersRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/runs/*',
      component: () => import('#~/pages/ceamls/runs/GlobalRunsRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/storage/volumes/*',
      component: () => import('#~/pages/ceamls/storage/GlobalStorageRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/storage/buckets/*',
      component: () => import('#~/pages/ceamls/buckets/GlobalBucketsRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/env/*',
      component: () => import('#~/pages/ceamls/projectEnv/GlobalEnvRoutes'),
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/connections/*',
      component: () => import('#~/pages/ceamls/connections/GlobalConnectionsRoutes'),
    },
  },
  {
    // Old links to /storage/<project> go to /storage/volumes/<project>.
    type: 'app.route',
    flags: {
      required: [SupportedArea.DS_PROJECTS_VIEW],
    },
    properties: {
      path: '/storage/*',
      component: () => import('#~/pages/ceamls/storage/LegacyStorageRedirect'),
    },
  },
];

export default extensions;
