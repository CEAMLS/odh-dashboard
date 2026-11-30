// CEAMLS: the state of a run or of a runner as an icon and a word. The word
// carries the meaning. The icon only repeats it.
import * as React from 'react';
import { Icon } from '@patternfly/react-core';
import {
  BanIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InProgressIcon,
  PauseCircleIcon,
  PendingIcon,
} from '@patternfly/react-icons';
import type { State } from './types';

const icons: Record<State['tone'], React.ReactNode> = {
  ok: (
    <Icon status="success" isInline>
      <CheckCircleIcon />
    </Icon>
  ),
  work: (
    <Icon status="info" isInline>
      <InProgressIcon />
    </Icon>
  ),
  wait: (
    <Icon isInline>
      <PendingIcon />
    </Icon>
  ),
  idle: (
    <Icon isInline>
      <PauseCircleIcon />
    </Icon>
  ),
  off: (
    <Icon isInline>
      <BanIcon />
    </Icon>
  ),
  bad: (
    <Icon status="danger" isInline>
      <ExclamationCircleIcon />
    </Icon>
  ),
  warn: (
    <Icon status="warning" isInline>
      <ExclamationTriangleIcon />
    </Icon>
  ),
};

const RunStateLabel: React.FC<{ state: State }> = ({ state }) => (
  <span data-testid="ceamls-run-state" style={{ whiteSpace: 'nowrap' }}>
    {icons[state.tone]} <span className="pf-v6-u-ml-xs">{state.word}</span>
  </span>
);

export default RunStateLabel;
