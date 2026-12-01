// CEAMLS: the output of one run, in a terminal that only shows (xterm.js,
// so colours and progress bars look as they do on the person's computer).
//
// While the run works, the output comes from its runner as it is written:
// a session with the runner, which first sends the end of what there is
// and then every new piece. When the run has ended, the output comes from
// its record in the bucket. A long output shows its last 4 MiB.
import * as React from 'react';
import { Button, Card, CardBody, CardTitle, Content } from '@patternfly/react-core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { formatBytes } from '#~/pages/ceamls/buckets/format';
import { errorMessage } from '#~/pages/ceamls/vms/api';
import { OUTPUT_TAIL, askRunner, readStoredOutput } from './api';
import { FRAME } from './logic';
import type { Frame } from './logic';
import type { Run } from './types';

type Props = {
  ns: string;
  bucket: string;
  run: Run;
  /** The run works or waits, and its runner or its Job is there. */
  live: boolean;
  /**
   * The cluster said whether `live` is so. The pod in a record is only
   * what somebody wrote, so nothing is asked of it before that.
   */
  known: boolean;
};

/** Where the output comes from now. */
type Source = 'unknown' | 'waiting' | 'runner' | 'record';

type Phase =
  | { at: 'reading' }
  | { at: 'waiting' }
  | { at: 'following' }
  | { at: 'shown' }
  | { at: 'none'; why: string }
  | { at: 'failed'; why: string };

const ESC = String.fromCharCode(27);
const DIM = `${ESC}[2m`;
const RESET = `${ESC}[0m`;
// Clears the terminal in its place among the writes. `reset()` acts at
// once, and what still waits to be written would come after it.
const CLEAR = `${ESC}c`;

/** The lines that the terminal keeps. */
const MOST_LINES = 100000;
/**
 * The bytes that may wait for the terminal. A command can write faster than
 * the terminal shows, and xterm.js drops all that comes after 50 MB. Over
 * this much, the page stops listening and asks for the end again.
 */
const MOST_WAITING = 16 * 1024 * 1024;

// A runner writes the record of a run into the bucket a moment after the run ends.
const RECORD_TRIES = 15;
const RECORD_WAIT_MS = 2000;
const RUNNER_TRIES = 5;
const RUNNER_WAIT_MS = 3000;

const OutputCard: React.FC<Props> = ({ ns, bucket, run, live, known }) => {
  const holder = React.useRef<HTMLDivElement>(null);
  const term = React.useRef<Terminal | null>(null);
  const fit = React.useRef<FitAddon | null>(null);
  // The whole output is in the terminal: nothing reads it again.
  const whole = React.useRef(false);
  const [phase, setPhase] = React.useState<Phase>({ at: 'reading' });
  const [skipped, setSkipped] = React.useState(0);
  // The terminal holds as many lines as it keeps, so the first ones are gone.
  const [full, setFull] = React.useState(false);
  // A new number reads the output again.
  const [attempt, setAttempt] = React.useState(0);
  // The tries since the last one that got something.
  const tries = React.useRef(0);
  // The bytes that wait for the terminal.
  const queued = React.useRef(0);
  // The lines of an output that is whole. The box is as tall as they need, up to its limit.
  const [lines, setLines] = React.useState<number | undefined>(undefined);

  const { id, owner } = run;
  const pod = run.pod ?? '';
  const started = !!run.started;
  let source: Source = 'unknown';
  if (known && !live) {
    source = 'record';
  } else if (known) {
    source = started && pod ? 'runner' : 'waiting';
  }
  // A run that ended a moment ago, or that was lost: its record may still be on its way.
  const fresh = !run.ended || Date.now() / 1000 - run.ended < 60;

  React.useEffect(() => {
    if (!holder.current) {
      return undefined;
    }
    const t = new Terminal({
      disableStdin: true,
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      convertEol: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      scrollback: MOST_LINES,
      theme: { background: '#061a3a', cursor: '#061a3a' },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(holder.current);
    f.fit();
    term.current = t;
    fit.current = f;
    const ro = new ResizeObserver(() => f.fit());
    ro.observe(holder.current);
    return () => {
      ro.disconnect();
      term.current = null;
      fit.current = null;
      // xterm.js sets a timer when it opens, and the timer fails in a
      // terminal that is gone already. So the terminal goes a moment later.
      setTimeout(() => t.dispose(), 200);
    };
  }, []);

  // Another run in the same page: begin again.
  React.useEffect(() => {
    whole.current = false;
    setAttempt(0);
    setSkipped(0);
    setFull(false);
    setLines(undefined);
    setPhase({ at: 'reading' });
    term.current?.write(CLEAR);
  }, [ns, owner, id]);

  // Another place to read from begins with all its tries.
  React.useEffect(() => {
    tries.current = 0;
  }, [ns, owner, id, pod, source]);

  React.useEffect(() => {
    if (whole.current) {
      return undefined;
    }
    const write = (f: Frame) => {
      if (f.kind === FRAME.OUT || f.kind === FRAME.ERR) {
        const t = term.current;
        const size = f.payload.length;
        queued.current += size;
        t?.write(f.payload, () => {
          queued.current -= size;
          if (t.buffer.active.length >= MOST_LINES + t.rows) {
            setFull(true);
          }
        });
      } else if (f.kind === FRAME.INFO) {
        // What the runner says about the run, not what the command wrote.
        term.current?.write(`${DIM}${new TextDecoder().decode(f.payload)}${RESET}\n`);
      }
    };
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (ms: number) => {
      timer = setTimeout(() => setAttempt((n) => n + 1), ms);
    };
    // The terminal shows what it has first. Then the end of the output comes again.
    const catchUp = () => {
      timer = setTimeout(() => (queued.current > 0 ? catchUp() : again(0)), 200);
    };

    if (source === 'unknown') {
      return undefined;
    }
    if (source === 'waiting') {
      setPhase({ at: 'waiting' });
      return undefined;
    }

    if (source === 'runner') {
      setPhase((p) => (p.at === 'following' ? p : { at: 'reading' }));
      let ended = false;
      let begun = false;
      const session = askRunner(
        ns,
        pod,
        { op: 'logs', id, follow: true, tail: OUTPUT_TAIL },
        {
          onFrame: (f) => {
            if (!begun) {
              // Another try before this one may have left a part in the terminal.
              begun = true;
              tries.current = 0;
              term.current?.write(CLEAR);
              setSkipped(0);
              setFull(false);
              setPhase({ at: 'following' });
            }
            if (f.kind === FRAME.ANSWER) {
              try {
                const answer: unknown = JSON.parse(new TextDecoder().decode(f.payload));
                if (
                  typeof answer === 'object' &&
                  answer !== null &&
                  'skipped' in answer &&
                  typeof answer.skipped === 'number'
                ) {
                  setSkipped(answer.skipped);
                }
              } catch {
                // An answer with no number in it: the whole output comes.
              }
            } else if (f.kind === FRAME.EXIT) {
              ended = true;
            } else if (!over) {
              write(f);
              if (queued.current > MOST_WAITING) {
                over = true;
                session.close();
                catchUp();
              }
            }
          },
          onEnd: (error) => {
            if (over) {
              return;
            }
            if (ended || !error) {
              // With no EXIT frame the run had ended already, and the runner sent all of it.
              whole.current = true;
              setPhase({ at: 'shown' });
            } else if (tries.current < RUNNER_TRIES) {
              // The runner may have left, or the run ended in this moment.
              // The record says which, and then the output comes from it.
              tries.current += 1;
              again(RUNNER_WAIT_MS);
            } else {
              setPhase({ at: 'failed', why: error });
            }
          },
        },
      );
      return () => {
        over = true;
        clearTimeout(timer);
        session.close();
      };
    }

    if (!bucket) {
      return undefined;
    }
    readStoredOutput(ns, bucket, run)
      .then((stored) => {
        if (over) {
          return;
        }
        if (!stored) {
          if (fresh && tries.current < RECORD_TRIES) {
            tries.current += 1;
            again(RECORD_WAIT_MS);
          } else {
            setPhase({
              at: 'none',
              why: run.started
                ? 'The record of this run has no output. Its runner left before it wrote the output into the bucket.'
                : 'This run never started, so it has no output.',
            });
          }
          return;
        }
        term.current?.write(CLEAR);
        stored.frames.forEach(write);
        // xterm.js writes a moment later. An empty write tells when it is done.
        term.current?.write('', () => {
          const buffer = term.current?.buffer.active;
          if (buffer && !over) {
            setLines(buffer.baseY + buffer.cursorY + 1);
          }
        });
        setSkipped(stored.skipped);
        whole.current = true;
        setPhase(
          stored.frames.length === 0
            ? { at: 'none', why: 'The command wrote nothing.' }
            : { at: 'shown' },
        );
      })
      .catch((e: unknown) => {
        if (!over) {
          setPhase({ at: 'failed', why: errorMessage(e) });
        }
      });
    return () => {
      over = true;
      clearTimeout(timer);
    };
    // `run` and `fresh` change with every read of the records. The output
    // depends only on where it comes from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ns, bucket, owner, id, pod, source, attempt]);

  let line: string;
  switch (phase.at) {
    case 'reading':
      line = 'Reading the output…';
      break;
    case 'waiting':
      line = pod
        ? 'The run waits until the project has room for its CPUs and memory. Its output shows here when the command starts.'
        : 'The run waits for a runner. Its output shows here when the command starts.';
      break;
    case 'following':
      line = 'The output shows here as the command writes it.';
      break;
    case 'shown':
      line = live ? 'The command ended.' : '';
      break;
    default:
      line = phase.why;
  }
  const readAgain = () => {
    tries.current = 0;
    setPhase({ at: 'reading' });
    setAttempt((n) => n + 1);
  };
  const hidden = phase.at === 'waiting' || phase.at === 'none';
  // 13 px letters are 17 px high in xterm.js. The box has 8 px of padding on each side.
  const fitted = lines === undefined ? undefined : Math.max(lines, 3) * 17 + 16;

  return (
    <Card data-testid="ceamls-run-output">
      <CardTitle>Output</CardTitle>
      <CardBody>
        {line && (
          <Content
            component="p"
            className="pf-v6-u-mb-sm"
            data-testid="ceamls-run-output-line"
            aria-live="polite"
          >
            {line}{' '}
            {phase.at === 'failed' && (
              <Button variant="link" isInline onClick={readAgain}>
                Read it again
              </Button>
            )}
          </Content>
        )}
        {(skipped > 0 || full) && (
          <Content component="p" className="pf-v6-u-mb-sm" data-testid="ceamls-run-output-cut">
            This is the end of a long output.{' '}
            {full
              ? `Only the last ${MOST_LINES.toLocaleString()} lines are shown.`
              : `The first ${formatBytes(skipped)} are not shown.`}{' '}
            The whole output: <code>ceamls job logs {id}</code>
          </Content>
        )}
        <div
          ref={holder}
          role="log"
          aria-label="The output of the run"
          style={{
            height: hidden ? 0 : fitted ?? 'min(60vh, 34rem)',
            maxHeight: 'min(60vh, 34rem)',
            padding: hidden ? 0 : 8,
            overflow: 'hidden',
            background: '#061a3a',
            borderRadius: 6,
          }}
        />
      </CardBody>
    </Card>
  );
};

export default OutputCard;
