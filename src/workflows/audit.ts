import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { advance } from '../engine';
import type { Env } from '../types';

export interface AuditParams {
  runId: number;
  schoolId: number;
}

/** Runs the same engine as the page-driven mode, one slice per workflow step. */
export class AuditWorkflow extends WorkflowEntrypoint<Env, AuditParams> {
  async run(event: WorkflowEvent<AuditParams>, step: WorkflowStep): Promise<void> {
    const { runId } = event.payload;
    for (let n = 0; n < 80; n++) {
      const done = await step.do(`advance ${n + 1}`, { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, () => advance(this.env, runId));
      if (done) return;
    }
  }
}
