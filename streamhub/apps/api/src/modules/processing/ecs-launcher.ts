import { ECSClient, ListTasksCommand, RunTaskCommand } from '@aws-sdk/client-ecs';
import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.ts';
import type { WorkerLauncher } from './processing.service.ts';

type LauncherConfig = Pick<
  AppConfig,
  | 'AWS_REGION'
  | 'ECS_CLUSTER'
  | 'ECS_TASK_FAMILY'
  | 'ECS_SUBNETS'
  | 'ECS_SECURITY_GROUPS'
  | 'ECS_ASSIGN_PUBLIC_IP'
  | 'ECS_MAX_TASKS'
>;

/** Marks tasks this API started, so they are easy to find and count. */
const STARTED_BY = 'streamhub-api';
/** At most one ECS check per this interval: enqueue bursts do not hammer the API. */
const MIN_INTERVAL_MS = 15_000;

/** The subset of the ECS client this launcher uses (a fake in tests). */
export type EcsSend = Pick<ECSClient, 'send'>;

/**
 * Starts worker tasks on ECS Fargate when jobs are waiting (ADR-048).
 *
 * Each task works through the queue and exits when it has been idle for a
 * while, so the launcher only has to make sure that, while jobs wait, enough
 * tasks are running or starting (up to ECS_MAX_TASKS). Fargate Spot first,
 * at about a third of the price; if Spot has no capacity (or the account's
 * Spot quota is used up), plain Fargate. Errors are logged and swallowed: the
 * job stays queued and the recovery sweep calls this again.
 */
export function createEcsLauncher(deps: {
  config: LauncherConfig;
  logger: Logger;
  ecs?: EcsSend;
  now?: () => number;
}): WorkerLauncher {
  const { config } = deps;
  const logger = deps.logger.child({ component: 'ecs-launcher' });
  const ecs = deps.ecs ?? new ECSClient({ region: config.AWS_REGION, maxAttempts: 3 });
  const now = deps.now ?? Date.now;
  let lastCheck = 0;
  let inFlight: Promise<void> | null = null;

  async function runningTasks(): Promise<number> {
    // ECS accepts startedBy only as the sole filter (no family, no
    // desiredStatus). The default desired status, RUNNING, already covers
    // PROVISIONING, PENDING and RUNNING tasks, and only this API uses the tag.
    const result = await ecs.send(
      new ListTasksCommand({ cluster: config.ECS_CLUSTER, startedBy: STARTED_BY }),
    );
    return result.taskArns?.length ?? 0;
  }

  async function runTask(capacityProvider: 'FARGATE_SPOT' | 'FARGATE'): Promise<boolean> {
    const result = await ecs.send(
      new RunTaskCommand({
        cluster: config.ECS_CLUSTER,
        taskDefinition: config.ECS_TASK_FAMILY, // family name: latest active revision
        count: 1,
        startedBy: STARTED_BY,
        capacityProviderStrategy: [{ capacityProvider, weight: 1 }],
        networkConfiguration: {
          awsvpcConfiguration: {
            subnets: config.ECS_SUBNETS!.split(','),
            securityGroups: config.ECS_SECURITY_GROUPS!.split(','),
            assignPublicIp: config.ECS_ASSIGN_PUBLIC_IP ? 'ENABLED' : 'DISABLED',
          },
        },
      }),
    );
    const started = result.tasks?.[0]?.taskArn;
    if (started) {
      logger.info(
        { event: 'worker.task_started', capacityProvider, task: started },
        'worker task started',
      );
      return true;
    }
    logger.warn(
      { capacityProvider, failures: result.failures?.map((f) => f.reason) },
      'worker task not started',
    );
    return false;
  }

  async function check(waitingJobs: number) {
    const running = await runningTasks();
    // One task per waiting job, capped: a task processes jobs one after another.
    const wanted = Math.min(config.ECS_MAX_TASKS, waitingJobs);
    for (let i = running; i < wanted; i++) {
      if (!(await runTask('FARGATE_SPOT')) && !(await runTask('FARGATE'))) break;
    }
  }

  return {
    async ensureRunning(waitingJobs: number) {
      if (waitingJobs <= 0) return;
      if (inFlight) return inFlight;
      if (now() - lastCheck < MIN_INTERVAL_MS) return;
      lastCheck = now();
      inFlight = check(waitingJobs)
        .catch((err: unknown) => {
          logger.error({ err }, 'could not start worker tasks; the job stays queued');
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
  };
}
