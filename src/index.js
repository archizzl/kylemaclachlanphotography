// The deployed entry point: the Worker (src/worker.js) plus the Workflow that runs edit jobs.
// Kept apart from worker.js so the tests, which run in Node, never import cloudflare:workers.

import { WorkflowEntrypoint } from "cloudflare:workers";
import worker, { runEditJob } from "./worker.js";

export default worker;

// One edit job (src/edits.js) from triage to reply. runEditJob never throws and records its own
// outcome, so the step isn't retried: a retry could make the same changes and send the reply twice.
export class EditJob extends WorkflowEntrypoint {
  async run(event, step) {
    return step.do("run", { retries: { limit: 0, delay: "1 second" }, timeout: "15 minutes" }, () => runEditJob(this.env, event.payload.jobId));
  }
}
