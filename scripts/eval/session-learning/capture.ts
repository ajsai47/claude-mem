// SPDX-License-Identifier: Apache-2.0
import { SessionStore } from '../../../src/services/sqlite/SessionStore';
import { SessionManager } from '../../../src/services/worker/SessionManager';
import { OpenAICompatProvider } from '../../../src/services/worker/OpenAICompatProvider';
import { ModeManager } from '../../../src/services/domain/ModeManager';
import type { DatabaseManager } from '../../../src/services/worker/DatabaseManager';
import { USER_SETTINGS_PATH } from '../../../src/shared/paths';
import { writeFileSync } from 'node:fs';

if (process.env.CLAUDE_MEM_DATA_DIR !== process.cwd() || process.env.HOME !== process.cwd())
  throw Error('Run through the isolated runner');
const port = Number(process.env.NEMOTRON_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Missing local port');
writeFileSync(
  USER_SETTINGS_PATH,
  JSON.stringify({
    CLAUDE_MEM_PROVIDER: 'openai-compatible',
    CLAUDE_MEM_OPENAI_COMPAT_PRESET: 'custom',
    CLAUDE_MEM_OPENAI_COMPAT_BASE_URL: `http://127.0.0.1:${port}/v1`,
    CLAUDE_MEM_OPENAI_COMPAT_MODEL: 'nemotron',
    CLAUDE_MEM_OPENAI_COMPAT_API_KEY: 'local',
    CLAUDE_MEM_OPENAI_COMPAT_EXTRA_BODY: JSON.stringify({
      chat_template_kwargs: { enable_thinking: false },
      seed: 17,
    }),
    CLAUDE_MEM_OBSERVE_BARE_PROMPTS: 'false',
    CLAUDE_MEM_OBSERVER_ENABLED: 'true',
    CLAUDE_MEM_TIER_ROUTING_ENABLED: 'false',
    CLAUDE_MEM_FOLDER_CLAUDEMD_ENABLED: 'false',
    CLAUDE_MEM_AUTO_UPDATE: 'false',
    CLAUDE_MEM_TELEMETRY_ENABLED: 'false',
  }),
);
ModeManager.getInstance().loadMode('code');
const store = new SessionStore('memory.db');
const db = {
  getSessionById: (id: number) => store.getSessionById(id),
  getSessionStore: () => store,
  getCloudSync: () => null,
} as unknown as DatabaseManager;

// End the stream after one observed command instead of waiting for worker idle timeout.
class SingleCommand extends SessionManager {
  override async *getMessageIterator(id: number) {
    for await (const event of super.getMessageIterator(id)) {
      yield event;
      return;
    }
  }
}
const manager = new SingleCommand(db);
const provider = new OpenAICompatProvider(db, manager);
const { events } = await import('./scenarios');
for (const [i, event] of events.entries()) {
  const prompt = 'Investigate the deployment history and verify the release procedure.';
  const id = store.createSDKSession('run-' + i, event.project, prompt);
  const session = manager.initializeSession(id, prompt, 1);
  manager.queueObservation(id, {
    tool_name: 'Bash',
    tool_input: { command: event.command },
    tool_response: { stdout: event.stdout, exitCode: event.exit },
    prompt_number: 1,
  });
  await provider.startSession(session);
  const rows = store.db
    .query('SELECT id,title,narrative,facts FROM observations WHERE memory_session_id=?')
    .all(session.memorySessionId);
  console.log(
    JSON.stringify({
      i,
      project: event.project,
      rows,
      input: session.cumulativeInputTokens,
      output: session.cumulativeOutputTokens,
    }),
  );
}
store.close();
