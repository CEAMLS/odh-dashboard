// CEAMLS: the files that one run wrote. The runner writes their list into
// the record of the run when the run ends. The files themselves are in the
// record only for a run that nobody waited for. The files of any other run
// went back into the folder on the person's computer.
import * as React from 'react';
import { Alert, Button, Card, CardBody, CardTitle, Content } from '@patternfly/react-core';
import { DownloadIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { formatBytes } from '#~/pages/ceamls/buckets/format';
import { useApi } from '#~/pages/ceamls/buckets/common';
import { keptFileUrl, readChanged } from './api';
import { KEPT_FILES, filesOf, filesPlace } from './logic';
import type { Run } from './types';

type Props = {
  ns: string;
  bucket: string;
  run: Run;
  live: boolean;
  /** The pod of the run is still there. */
  podIsThere: boolean;
  person: string;
  mine: boolean;
  now: number;
};

const FIRST = 50;

const mono: React.CSSProperties = {
  fontFamily: 'var(--pf-t--global--font--family--mono)',
  fontSize: 'var(--pf-t--global--font--size--body--sm)',
};

const FilesCard: React.FC<Props> = ({ ns, bucket, run, live, podIsThere, person, mine, now }) => {
  const place = filesPlace(run, live, podIsThere, now);
  const [all, setAll] = React.useState(false);
  // The list is written when the run ends, so it is read again then.
  const { data, error, loading } = useApi(
    () => (place === 'later' || !bucket ? Promise.resolve([]) : readChanged(ns, bucket, run)),
    [ns, bucket, run.owner, run.id, place, run.files],
  );
  const { files, bytes } = filesOf(data ?? []);
  const shown = all ? files : files.slice(0, FIRST);
  const who = mine ? 'your computer' : `the computer of ${person}`;

  let where: React.ReactNode;
  switch (place) {
    case 'later':
      where = 'The list of the files comes when the run ends.';
      break;
    case 'bucket':
      where = (
        <>
          Nobody waited for this run, so its files are kept with its record in the bucket of the
          project. To bring all of them into the folder{mine ? '' : ', its person runs'}:{' '}
          <code>ceamls job get {run.id}</code>
        </>
      );
      break;
    case 'storing':
      where =
        'Nobody waited for this run, so its runner puts these files into the bucket of the project now. Each one can be downloaded here when that is done.';
      break;
    case 'computer':
      where = `The run put these files into the folder on ${who} when it ended. They are not kept in the cluster.`;
      break;
    case 'runner':
      where = (
        <>
          {(run.bytes ?? 0) > KEPT_FILES
            ? 'These files are more than the 10 GiB that are kept for a run that nobody waited for.'
            : 'These files did not get into the bucket of the project.'}{' '}
          So they are only in the runner, and they go when the runner leaves. To bring them into the
          folder{mine ? '' : ', its person runs'}: <code>ceamls job get {run.id}</code>
        </>
      );
      break;
    default:
      where = run.lost
        ? 'The runner left before the run ended, so the files it wrote are lost.'
        : 'The runner of this run left, and its files went with it.';
  }

  let body: React.ReactNode = null;
  if (place !== 'later') {
    if (error) {
      body = (
        <Alert variant="warning" isInline isPlain title="The list of the files could not be read">
          {error.message}
        </Alert>
      );
    } else if (loading) {
      body = <Content component="p">Reading the list…</Content>;
    } else if (files.length === 0) {
      // A run with no end has no list, so nobody knows what it wrote.
      body =
        place === 'gone' && !run.ended ? null : (
          <Content component="p">The run wrote no files.</Content>
        );
    } else {
      body = (
        <>
          <Content component="p" data-testid="ceamls-run-files-count">
            {files.length === 1 ? '1 file' : `${files.length.toLocaleString()} files`},{' '}
            {formatBytes(bytes)}
          </Content>
          {/* Two short columns: they stay side by side on a phone too. */}
          <Table
            variant="compact"
            aria-label="The files the run wrote"
            borders={false}
            gridBreakPoint=""
          >
            <Thead>
              <Tr>
                <Th>File</Th>
                <Th modifier="nowrap">Size</Th>
                {place === 'bucket' && <Th screenReaderText="Download" />}
              </Tr>
            </Thead>
            <Tbody>
              {shown.map((f) => (
                <Tr key={f.path}>
                  <Td dataLabel="File" modifier="breakWord">
                    <span style={mono}>{f.path}</span>
                  </Td>
                  <Td
                    dataLabel="Size"
                    modifier="nowrap"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {formatBytes(f.size)}
                  </Td>
                  {place === 'bucket' && (
                    <Td isActionCell>
                      <Button
                        variant="plain"
                        component="a"
                        href={keptFileUrl(ns, bucket, run, f.path)}
                        download={f.path.split('/').pop()}
                        aria-label={`Download ${f.path}`}
                        icon={<DownloadIcon />}
                      />
                    </Td>
                  )}
                </Tr>
              ))}
            </Tbody>
          </Table>
          {files.length > FIRST && !all && (
            <Button variant="link" isInline onClick={() => setAll(true)} className="pf-v6-u-mt-sm">
              Show all {files.length.toLocaleString()} files
            </Button>
          )}
        </>
      );
    }
  }

  return (
    <Card isFullHeight data-testid="ceamls-run-files">
      <CardTitle>Files it wrote</CardTitle>
      <CardBody>
        {body}
        {(place === 'later' || files.length > 0 || !body) && (
          <Content
            component="p"
            className={body ? 'pf-v6-u-mt-md' : undefined}
            data-testid="ceamls-run-files-where"
          >
            {where}
          </Content>
        )}
      </CardBody>
    </Card>
  );
};

export default FilesCard;
