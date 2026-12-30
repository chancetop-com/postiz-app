const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('./startup.cjs');

test('the container termination signal reaches the supervisor directly', async (t) => {
  const { child, exited } = launch(t);
  let output = '';
  for await (const chunk of child.stdout) output += chunk;
  assert.deepEqual(await exited, [0, null]);
  assert.deepEqual(JSON.parse(output.trim().split('\n').at(-1)), {
    pid: child.pid,
    env: 'production',
  });
});
