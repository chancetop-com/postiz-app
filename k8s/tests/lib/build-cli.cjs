// Offline Docker double for build-pipeline.test.sh. Keep tags mutable and IDs immutable.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const [cli, ...args] = process.argv.slice(2);
const opt = (flag) => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};
const command = args.join(' ');
fs.appendFileSync(process.env.STUB_CALLS, [cli, ...args].join(' ') + '\n');
const fail = (message, code = 1) => { console.error(message); process.exit(code); };
if (cli !== 'docker') fail('unexpected tool: ' + cli);

const stateFile = process.env.STUB_LOCAL_IMAGES;
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8') || '{}');
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const newId = () => 'sha256:' + randomBytes(32).toString('hex');
const isBuild = args[0] === 'build';
// An editor changes the live checkout after the first build has started.
if (process.env.STUB_EDIT_SOURCE && isBuild) {
  fs.writeFileSync(process.env.STUB_EDIT_SOURCE, 'edited during build\n');
}
if (isBuild) {
  const context = args.at(-1);
  if (fs.existsSync(path.join(context, '.git'))) fail('live Git checkout supplied to builder');
  if (process.env.STUB_EXPECT_SOURCE &&
      fs.readFileSync(path.join(context, 'apps/backend/src/main.ts'), 'utf8').trim() !== process.env.STUB_EXPECT_SOURCE) {
    fail('source changed between layers');
  }
}
const ref = args.at(-1);
if (args[0] === 'version') console.log('linux/arm64');
else if (args[0] === 'run') {
  const compiler = args[args.indexOf('sh') - 1];
  if (!state[compiler] || !args.includes('SENTRY_AUTH_TOKEN') ||
      !args.includes('/app/var/docker/upload-sourcemaps.sh')) fail('invalid compiler upload');
  if (process.env.STUB_UPLOADER_CONTAINER_FAIL) fail('cannot start upload container');
} else if (args[0] === 'build') {
  if (process.env.DOCKER_BUILDKIT !== '0' || args.includes('--secret')) fail('expected classic build');
  const recipe = fs.readFileSync(opt('--file'), 'utf8');
  if (/^RUN\s+--mount=/mi.test(recipe)) fail('unsupported classic instruction');
  if (process.env.STUB_DOCKER_FAIL || (process.env.STUB_FAIL_LAYER && opt('--target') === process.env.STUB_FAIL_LAYER)) fail('build failed');
  const id = newId();
  const labels = {};
  args.forEach((arg, i) => {
    if (arg === '--label') {
      const [key, value] = args[i + 1].split('=');
      labels[key] = value;
    }
  });
  const platform = opt('--platform') || process.env.DOCKER_DEFAULT_PLATFORM || 'linux/arm64';
  const [os, architecture] = platform.split('/');
  state[id] = state[opt('--tag')] = {
    Id: id,
    Os: os,
    Architecture: architecture,
    Config: { Labels: labels },
  };
  if (args.includes('--iidfile')) fs.writeFileSync(opt('--iidfile'), id);
  save();
} else if (args[0] === 'tag') {
  if (!state[args[1]]) fail('unknown source image');
  state[ref] = state[args[1]];
  save();
} else if (args[0] === 'image' && args[1] === 'rm') {
  delete state[ref];
  save();
} else if (args[0] === 'image' && args[1] === 'inspect') {
  const image = state[ref];
  if (!image) fail('No such image: ' + ref);
  const formats = { '{{.Id}}': image.Id, '{{.Architecture}}': image.Architecture, '{{.Os}}': image.Os };
  console.log(args.includes('--format') ? formats[opt('--format')] : JSON.stringify([image]));
} else fail('unexpected command: ' + command);
