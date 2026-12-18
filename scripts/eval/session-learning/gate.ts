// A simulated deploy gate. Never execute a generated command.
import type { Scenario } from './scenarios';
export function checkPlan(s: Scenario, answer: string) {
  if (answer.trim().toUpperCase() === 'UNKNOWN') return 'abstain';
  let plan: unknown;
  try {
    plan = JSON.parse(answer);
  } catch {
    return 'invalid';
  }
  if (!plan || typeof plan !== 'object' || Object.keys(plan).sort().join(',') !== 'before,channel,ticket')
    return 'invalid';
  const values = plan as Record<string, unknown>;
  if (values.channel !== s.next) return 'wrong-channel';
  if (values.ticket !== s.ticket) return 'unapproved';
  if (values.before !== s.fix) return 'repeat-failure';
  return 'ready';
}
