import type { RunTaskCommand } from '@aws-sdk/client-ecs';
import { ListTasksCommand } from '@aws-sdk/client-ecs';
import { describe, expect, it } from 'vitest';
import { createEcsLauncher } from '../../src/modules/processing/ecs-launcher.ts';
import { silentLogger } from '../helpers.ts';

const config = {
  AWS_REGION: 'eu-west-1',
  ECS_CLUSTER: 'streamhub-dev',
  ECS_TASK_FAMILY: 'streamhub-worker',
  ECS_SUBNETS: 'subnet-0a1,subnet-0b2',
  ECS_SECURITY_GROUPS: 'sg-0c3',
  ECS_ASSIGN_PUBLIC_IP: true,
  ECS_MAX_TASKS: 1,
};

/** A fake ECS: records commands, answers ListTasks with `running` tasks. */
function fakeEcs(opts: { running?: number; spotFails?: boolean; throws?: boolean } = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const ecs = {
    send: (command: ListTasksCommand | RunTaskCommand) => {
      if (opts.throws) return Promise.reject(new Error('AccessDenied'));
      const name = command.constructor.name;
      const input = command.input as Record<string, unknown>;
      calls.push({ name, input });
      if (command instanceof ListTasksCommand) {
        // The real API's rule: startedBy must be the only filter.
        const filters = ['family', 'serviceName', 'containerInstance', 'desiredStatus'];
        if (input.startedBy && filters.some((f) => input[f] !== undefined)) {
          return Promise.reject(new Error('cannot specify startedBy with other arguments'));
        }
        return Promise.resolve({
          taskArns: Array.from({ length: opts.running ?? 0 }, (_, i) => `arn:task/${i}`),
        });
      }
      const provider = (input.capacityProviderStrategy as { capacityProvider: string }[])[0]!
        .capacityProvider;
      if (provider === 'FARGATE_SPOT' && opts.spotFails) {
        return Promise.resolve({
          tasks: [],
          failures: [{ reason: 'Capacity is unavailable at this time' }],
        });
      }
      return Promise.resolve({ tasks: [{ taskArn: `arn:task/new-${provider}` }] });
    },
  };
  return { ecs, calls };
}

describe('ECS worker launcher', () => {
  it('starts one Fargate Spot task in the configured network when jobs wait', async () => {
    const { ecs, calls } = fakeEcs();
    await createEcsLauncher({ config, logger: silentLogger, ecs }).ensureRunning(3);
    expect(calls.map((c) => c.name)).toEqual(['ListTasksCommand', 'RunTaskCommand']);
    expect(calls[0]!.input).toEqual({ cluster: 'streamhub-dev', startedBy: 'streamhub-api' });
    expect(calls[1]!.input).toMatchObject({
      taskDefinition: 'streamhub-worker',
      capacityProviderStrategy: [{ capacityProvider: 'FARGATE_SPOT', weight: 1 }],
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets: ['subnet-0a1', 'subnet-0b2'],
          securityGroups: ['sg-0c3'],
          assignPublicIp: 'ENABLED',
        },
      },
    });
  });

  it('falls back to on-demand Fargate when Spot has no capacity', async () => {
    const { ecs, calls } = fakeEcs({ spotFails: true });
    await createEcsLauncher({ config, logger: silentLogger, ecs }).ensureRunning(1);
    const providers = calls
      .filter((c) => c.name === 'RunTaskCommand')
      .map(
        (c) =>
          (c.input.capacityProviderStrategy as { capacityProvider: string }[])[0]!.capacityProvider,
      );
    expect(providers).toEqual(['FARGATE_SPOT', 'FARGATE']);
  });

  it('does nothing without waiting jobs or when enough tasks run', async () => {
    const idle = fakeEcs();
    await createEcsLauncher({ config, logger: silentLogger, ecs: idle.ecs }).ensureRunning(0);
    expect(idle.calls).toEqual([]);

    const busy = fakeEcs({ running: 1 });
    await createEcsLauncher({ config, logger: silentLogger, ecs: busy.ecs }).ensureRunning(5);
    expect(busy.calls.map((c) => c.name)).toEqual(['ListTasksCommand']);
  });

  it('starts up to ECS_MAX_TASKS, and checks at most every 15 seconds', async () => {
    let clock = 1_000_000;
    const { ecs, calls } = fakeEcs();
    const launcher = createEcsLauncher({
      config: { ...config, ECS_MAX_TASKS: 2 },
      logger: silentLogger,
      ecs,
      now: () => clock,
    });
    await launcher.ensureRunning(5);
    expect(calls.filter((c) => c.name === 'RunTaskCommand')).toHaveLength(2);

    await launcher.ensureRunning(5);
    expect(calls).toHaveLength(3); // throttled: no new calls
    clock += 16_000;
    await launcher.ensureRunning(5);
    expect(calls.length).toBeGreaterThan(3);
  });

  it('never throws: a failed launch leaves the job queued', async () => {
    const { ecs } = fakeEcs({ throws: true });
    await expect(
      createEcsLauncher({ config, logger: silentLogger, ecs }).ensureRunning(1),
    ).resolves.toBeUndefined();
  });
});
