import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { step as advanceStep } from '../engine';
import type { Env } from '../types';

export interface AuditParams {
  runId: number;
  schoolId: number;
}

/** Runs the same engine as the page-driven mode, one slice per workflow step, sleeping between reachability attempts. */
export class AuditWorkflow extends WorkflowEntrypoint<Env, AuditParams> {
  async run(event: WorkflowEvent<AuditParams>, step: WorkflowStep): Promise<void> {
    const { runId } = event.payload;
    for (let n = 0; n < 150; n++) {
      const r = await step.do(`advance ${n + 1}`, { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, () => advanceStep(this.env, runId));
      if (r.done) return;
      if (r.waitMs > 0) await step.sleep(`wait ${n + 1}`, Math.ceil(r.waitMs / 1000) * 1000);
    }
  }
}
