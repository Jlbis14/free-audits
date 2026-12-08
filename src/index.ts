import { authorise } from './api/auth';
import { handle } from './api/handlers';
import { runAxe } from './crawler/axe';
import { registerAxe } from './crawler/axe-hook';
import { renderPages } from './crawler/render';
import { registerRenderer } from './crawler/render-hook';
import type { Env } from './types';

export { AuditWorkflow } from './workflows/audit';

registerAxe(runAxe);
registerRenderer(renderPages);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const denied = await authorise(req, env);
    if (denied) return denied;
    try {
      return await handle(req, env);
    } catch (err) {
      console.error(err);
      return new Response('Something went wrong', { status: 500 });
    }
  }
};
