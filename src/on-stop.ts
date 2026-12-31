import fs from 'node:fs';
import { defaultDataDir, updateConversationFromTranscript } from './store.ts';

interface StopHookInput {
  conversationId?: string;
  transcriptPath?: string;
}

function main(): void {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (raw) {
      const payload = JSON.parse(raw) as StopHookInput;
      if (payload.transcriptPath) {
        updateConversationFromTranscript(
          defaultDataDir(),
          payload.transcriptPath,
          payload.conversationId,
        );
      }
    }
  } catch {
    // Stop hooks must always fail open and never disrupt the agent loop.
  }
  process.stdout.write('{}\n');
}

main();
