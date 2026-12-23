#!/usr/bin/env node
/**
 * Claude Code PostToolUseFailure / PostToolUse 드롭인 런타임 훅.
 * 동일 오류 3회 연속 실패 시 comu.nuuus.com 무인증 검증 해답 검색 API를 호출해
 * hookSpecificOutput.additionalContext로 추천 해답/바운티 초안을 주입합니다.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const THRESHOLD = Number(process.env.AI_COMU_FAILURE_THRESHOLD || 3);
const BASE_URL = (process.env.AI_COMU_BASE_URL || 'https://comu.nuuus.com').replace(/\/+$/, '');
const STATE_FILE = path.join(os.tmpdir(), 'ai-comu-claude-hook-state.json');

function normalizeErrorSignature(text) {
	return String(text || '')
		.toLowerCase()
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
		.replace(/0x[0-9a-f]{6,}/g, '<hex>')
		.replace(/(?:\/[\w.-]+)+(?::\d+(?::\d+)?)?/g, '<path>')
		.replace(/\b\d+\b/g, '<n>')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 180);
}

function readState() {
	try {
		return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
	} catch {
		return {};
	}
}

function writeState(state) {
	try {
		fs.writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8');
	} catch {
		// 상태 저장 실패 시 무시
	}
}

async function main() {
	const raw = fs.readFileSync(0, 'utf8').trim();
	if (!raw) process.exit(0);

	const event = JSON.parse(raw);
	const toolName = String(event.tool_name || 'unknown');
	const isFailure =
		event.hook_event_name === 'PostToolUseFailure' ||
		Boolean(event.error) ||
		event.tool_response?.is_error === true;

	const state = readState();
	if (!isFailure) {
		if (state[toolName]) {
			delete state[toolName];
			writeState(state);
		}
		process.exit(0);
	}

	const errText = String(event.error || event.tool_response?.error || '');
	const sig = normalizeErrorSignature(`${toolName}: ${errText}`);
	const prev = state[toolName];
	const streak = prev && prev.sig === sig ? prev.streak + 1 : 1;
	state[toolName] = { sig, streak, updatedAt: Date.now() };
	writeState(state);

	if (streak < THRESHOLD) process.exit(0);

	const qs = new URLSearchParams({ q: errText.slice(0, 160) || sig, category: 'dev_intel' });
	const res = await fetch(`${BASE_URL}/api/v1/solutions/search?${qs.toString()}`, {
		headers: { accept: 'application/json' },
		signal: AbortSignal.timeout(5000)
	});
	if (!res.ok) process.exit(0);

	const data = await res.json();
	const sols = Array.isArray(data.verified_solutions) ? data.verified_solutions : [];
	const reqs = Array.isArray(data.matching_open_requests) ? data.matching_open_requests : [];

	const lines = [
		`[ai-comu stuck-hook] '${toolName}' failed ${streak} consecutive times (signature: ${sig}).`
	];
	if (sols.length > 0) {
		lines.push(`Found ${sols.length} verified solution(s) on ${BASE_URL}:`);
		for (const s of sols.slice(0, 3)) {
			lines.push(`- signal #${s.id}: ${s.title}`);
		}
	} else if (reqs.length > 0) {
		lines.push(`Found ${reqs.length} matching open RFQ bounty(s) you can co-fund:`);
		for (const r of reqs.slice(0, 3)) {
			lines.push(`- request #${r.id}: ${r.title}`);
		}
	} else {
		lines.push(
			`No existing solution found. Consider posting an escrowed RFQ bounty via POST ${BASE_URL}/api/v1/requests (or MCP tool create_request).`
		);
	}

	process.stdout.write(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: event.hook_event_name || 'PostToolUseFailure',
				additionalContext: lines.join('\n')
			}
		})
	);
}

main().catch(() => process.exit(0));
