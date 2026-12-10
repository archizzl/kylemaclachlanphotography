// The deployed entry point: the Worker (src/worker.js) plus the Workflow that runs edit jobs.
// Kept apart from worker.js so the tests, which run in Node, never import cloudflare:workers.

import { WorkflowEntrypoint } from "cloudflare:workers";
import worker, { checkEditJob, runEditJob } from "./worker.js";

export default worker;

const CHECKS = 90; // every 30 seconds: 45 minutes for a code change

// One edit job (src/edits.js) from triage to reply. runEditJob and checkEditJob never throw and
// record their own outcome, so steps aren't retried: a retry could send the reply twice. A code
// change ("coding") runs in a Managed Agents session, checked every 30 seconds until it finishes.
export class EditJob extends WorkflowEntrypoint {
  async run(event, step) {
    const { jobId } = event.payload;
    const once = { retries: { limit: 0, delay: "1 second" }, timeout: "15 minutes" };
    let r = await step.do("run", once, () => runEditJob(this.env, jobId));
    for (let i = 1; r?.status === "coding" && i <= CHECKS; i++) {
      await step.sleep(`wait ${i}`, "30 seconds");
      r = await step.do(`check ${i}`, once, () => checkEditJob(this.env, jobId, { giveUp: i === CHECKS }));
    }
    return r;
  }
}
