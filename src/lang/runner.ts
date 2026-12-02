// Drives the execution of a compiled program in slices of steps.
import type { Pos } from './ast';
import { type CompiledProgram, type Execution, StopSignal } from './compiler';
import { EosError, msg } from './errors';
import type { Host } from '../runtime/library';

export type RunState = 'running' | 'paused' | 'finished' | 'error';

export class Runner {
  state: RunState = 'running';
  /** Statement that is executed next. */
  current: Pos | null = null;
  error: EosError | null = null;
  stepCount = 0;
  readonly breakpoints = new Set<number>();
  readonly execution: Execution;

  constructor(program: CompiledProgram, host: Host) {
    this.execution = program.start(host);
  }

  /** Executes up to `budget` steps while running. */
  run(budget: number): void {
    for (let i = 0; i < budget && this.state === 'running'; i++) this.advance(true);
  }

  /** Executes exactly one statement (also when paused). */
  step(): void {
    if (this.state === 'paused' || this.state === 'running') {
      this.state = 'running';
      this.advance(false);
      if (this.state === 'running') this.state = 'paused';
    }
  }

  pause(): void {
    if (this.state === 'running') this.state = 'paused';
  }

  resume(): void {
    if (this.state === 'paused') {
      this.state = 'running';
      // leave the current statement before breakpoints are checked again
      this.advance(false);
    }
  }

  stop(): void {
    if (this.state === 'running' || this.state === 'paused') {
      this.execution.gen.return();
      this.state = 'finished';
    }
  }

  get done(): boolean {
    return this.state === 'finished' || this.state === 'error';
  }

  private advance(checkBreakpoints: boolean): void {
    try {
      const r = this.execution.gen.next();
      this.stepCount++;
      if (r.done) {
        this.state = 'finished';
        this.current = null;
        return;
      }
      const step = r.value;
      this.current = step.pos;
      if (step.breakpoint || (checkBreakpoints && this.breakpoints.has(step.pos.line))) this.state = 'paused';
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown): void {
    if (e instanceof StopSignal) {
      this.state = 'finished';
      return;
    }
    this.state = 'error';
    const pos = this.current;
    if (e instanceof EosError) {
      this.error = new EosError(e.message, e.pos ?? pos, 'runtime');
    } else if (e instanceof RangeError) {
      this.error = new EosError('Zu viele verschachtelte Aufrufe (Endlosrekursion?).', pos, 'runtime');
    } else {
      const text = e instanceof Error ? e.message : String(e);
      this.error = new EosError(msg('Exception', pos?.line ?? '?', text), pos, 'runtime');
      console.error(e);
    }
  }
}
