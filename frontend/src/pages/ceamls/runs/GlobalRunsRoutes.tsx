// CEAMLS: the Runs pages, project scoped like System containers:
// /runs/<project> and /runs/<project>/<person>/<id>. The person is the
// short name of their records in the bucket, because two people can have a
// run with the same id.
import * as React from 'react';
import { Navigate, Route } from 'react-router-dom';
import ProjectsRoutes from '@odh-dashboard/ui-core/components/ProjectsRoutes';
import ProjectScopedLoader from '#~/pages/ceamls/ProjectScopedLoader';
import { globNamespaceAll, runsRoute } from '#~/pages/ceamls/routes';
import RunsPage, { runsDescription, runsTitle } from './RunsPage';
import RunPage from './RunPage';

const GlobalRunsRoutes: React.FC = () => (
  <ProjectsRoutes>
    <Route
      path={globNamespaceAll}
      element={
        <ProjectScopedLoader
          title={runsTitle}
          description={runsDescription}
          noProjectsBody="A run works in a project. First create a project."
          getRedirectPath={runsRoute}
        />
      }
    >
      <Route index element={<RunsPage />} />
      <Route path=":owner/:id" element={<RunPage />} />
      <Route path="*" element={<Navigate to="." />} />
    </Route>
  </ProjectsRoutes>
);

export default GlobalRunsRoutes;
