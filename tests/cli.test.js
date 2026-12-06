'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { PasteStore } = require('../src/store');
const { startServer } = require('../src/server');
const { parseArgs } = require('../src/cli');
const CLI = path.join(__dirname, '..', 'cli', 'pastelite.js');

describe('parseArgs', () => {
  it('splits positionals and --flags', () => {
    const { positional, flags } = parseArgs(['create', '--title', 'Hi', '--burn', 'file.txt']);
    assert.deepEqual(positional, ['create', 'file.txt']);
    assert.equal(flags.title, 'Hi');
    assert.equal(flags.burn, true);
  });
  it('rejects a flag without a value', () => {
    assert.throws(() => parseArgs(['create', '--title']), /requires a value/);
  });
});

describe('CLI end-to-end against a live server', () => {
  let dir;
  let server;
  let url;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pastelite-cli-'));
    const store = new PasteStore(path.join(dir, 'pastes.json')).load();
    server = await startServer({ store, port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Spawn directly instead of execFile: this sandbox never delivers
  // execFile's `input` option to the child's stdin (hangs forever).
  // Ending stdin explicitly also keeps `create -` from blocking.
  function runCli(args, input) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], {
        env: { ...process.env, PASTELITE_URL: url },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) return resolve({ stdout, stderr });
        const err = new Error(`Command failed: pastelite ${args.join(' ')}\n${stderr}`);
        err.code = code;
        reject(err);
      });
      child.stdin.end(input === undefined ? '' : input);
    });
  }

  it('creates, lists, reads and deletes a paste', async () => {
    const file = path.join(dir, 'note.txt');
    fs.writeFileSync(file, 'cli-created paste');

    const created = await runCli(['create', '--title', 'CLI Note', '--language', 'text', file]);
    const id = created.stdout.split('\n')[0].replace(`${url}/`, '');
    assert.match(id, /^[0-9A-Za-z]{8}$/);

    const listed = await runCli(['list']);
    assert.match(listed.stdout, new RegExp(id));

    const got = await runCli(['get', id]);
    assert.match(got.stdout, /CLI Note/);
    assert.match(got.stdout, /cli-created paste/);

    const stats = await runCli(['stats']);
    assert.match(stats.stdout, /total: 1/);

    const deleted = await runCli(['delete', id]);
    assert.match(deleted.stdout, new RegExp(`Deleted ${id}`));

    await assert.rejects(runCli(['get', id]));
  });

  it('creates from stdin and reports errors for unknown commands', async () => {
    const created = await runCli(['create', '--ttl', '1h', '-'], 'stdin paste body');
    assert.match(created.stdout, new RegExp(url));
    await assert.rejects(runCli(['frobnicate']));
    await assert.rejects(runCli(['create', '--ttl', 'forever', '-']), /--ttl must be/);
  });
});
