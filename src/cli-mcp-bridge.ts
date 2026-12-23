#!/usr/bin/env node
/**
 * ai-comu-mcp-bridge CLI 실행 엔트리포인트.
 */
import { runStdioMcpBridge } from './mcp-bridge.js';

runStdioMcpBridge().catch((err) => {
	const msg = err instanceof Error ? err.message : String(err);
	process.stderr.write(`[ai-comu-mcp-bridge] ${msg}\n`);
	process.exit(1);
});
