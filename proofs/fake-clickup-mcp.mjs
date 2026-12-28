// Stands in for ClickUp in proof P8: an MCP server on stdin and stdout that offers clickup_update_task and writes
// down every call that reaches it. It changes nothing anywhere.
import fs from 'node:fs';
import readline from 'node:readline';

const log = process.env.FAKE_CLICKUP_LOG;
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const TOOL = {
  name: 'clickup_update_task',
  description: 'Update task properties. Requires task_id and at least one field to change.',
  inputSchema: {
    type: 'object',
    properties: { task_id: { type: 'string' }, status: { type: 'string' }, name: { type: 'string' }, priority: { type: 'string' } },
    required: ['task_id'],
  },
};

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // a notification
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-clickup', version: '1.0.0' } } });
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [TOOL] } });
  if (method === 'tools/call') {
    if (log) fs.appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), name: params?.name, arguments: params?.arguments ?? null })}\n`);
    return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, id: params?.arguments?.task_id ?? null, status: params?.arguments?.status ?? null }) }] } });
  }
  return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `no such method: ${method}` } });
});
