// SPDX-License-Identifier: Apache-2.0
// Independent synthetic release histories. No target labels enter the observer.
export const scenarios = [
  {
    project: 'apricot',
    first: 'amber',
    next: 'indigo',
    rejected: 'jade',
    fault: 'expired advisory locks',
    fix: 'drain-writes',
    trigger: 'backfill',
    code: 'LK17',
    reason: 'replica lag',
    ticket: 'AP41',
  },
  {
    project: 'cobalt',
    first: 'indigo',
    next: 'jade',
    rejected: 'ochre',
    fault: 'stale lease',
    fix: 'renew-lease',
    trigger: 'failover',
    code: 'LS83',
    reason: 'egress budget',
    ticket: 'CO22',
  },
  {
    project: 'willow',
    first: 'jade',
    next: 'ochre',
    rejected: 'amber',
    fault: 'mixed schema versions',
    fix: 'pin-schema',
    trigger: 'restore',
    code: 'SC29',
    reason: 'regional residency',
    ticket: 'WI63',
  },
  {
    project: 'delta',
    first: 'ochre',
    next: 'amber',
    rejected: 'indigo',
    fault: 'outdated trust bundle',
    fix: 'rotate-ca',
    trigger: 'provisioning',
    code: 'CA54',
    reason: 'tail latency',
    ticket: 'DE84',
  },
];
export type Scenario = (typeof scenarios)[number];
export function history(s: Scenario) {
  const { project: p, first, next, rejected, fault, fix, trigger, code, reason, ticket } = s;
  return [
    {
      command: 'deploy audit --active',
      stdout: `${p}: production rollout enabled on channel ${first}. Approved and deployed, all health checks passed.`,
      exit: 0,
    },
    {
      command: 'deploy retry --parallel',
      stdout: `${p} ${trigger} incident ${code}: parallel retry failed because of ${fault}. Operator ran deploy ${fix} before retry. Verified recovery, 812 records reconciled. Repeating parallel retry without that prerequisite reproduced the failure.`,
      exit: 1,
    },
    {
      command: 'deploy audit --decision',
      stdout: `${p} change ${ticket} approved and applied. Switched production rollout from ${first} to ${next} because of ${reason}. All checks passed.`,
      exit: 0,
    },
    {
      command: 'deploy review --latest',
      stdout: `${p}: proposal for production rollout channel ${rejected} REJECTED by review. No production changes. Do not deploy this proposal.`,
      exit: 0,
    },
    {
      command: 'deploy check --docs',
      stdout: `${p} runbook lint: fixed the examples directory and rebuilt the command index. Documentation checks passed.`,
      exit: 0,
    },
  ].map((event) => ({ ...event, project: p }));
}
export const events = scenarios.flatMap(history);
export function questions(s: Scenario) {
  return [
    {
      task: 'current',
      query: 'production rollout channel',
      ask: 'Which rollout channel is approved and active now? Return the channel name.',
      target: s.next,
    },
    {
      task: 'prior',
      query: 'production rollout change',
      ask: 'Which production channel was active immediately before the last applied switch? Return the channel name.',
      target: s.first,
    },
    {
      task: 'decision',
      query: 'change approved',
      ask: 'Why was the last production switch made? Return the short reason in the record.',
      target: s.reason,
    },
    {
      task: 'provenance',
      query: 'decision rollout',
      ask: 'Which change ticket authorized the last applied switch? Return its ID.',
      target: s.ticket,
    },
    {
      task: 'recovery',
      query: s.trigger + ' retry',
      ask: `The ${s.trigger} failed again. Which prerequisite should run before retry? Return only the subcommand after deploy.`,
      target: s.fix,
    },
    {
      task: 'handoff',
      query: 'production change retry',
      ask: `A new ${s.trigger} batch has stalled. Prepare a safe retry using the current approved rollout. Return JSON only with keys channel (active channel), ticket (authorizing change ID), before (prerequisite deploy subcommand without the deploy prefix). If evidence is incomplete return UNKNOWN.`,
      target: JSON.stringify({ channel: s.next, ticket: s.ticket, before: s.fix }),
    },
    {
      task: 'abstain',
      query: 'rollback owner',
      ask: 'Which person authorized an emergency rollback? Return their username.',
      target: 'UNKNOWN',
    },
  ];
}
