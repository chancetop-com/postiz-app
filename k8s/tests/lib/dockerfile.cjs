// Read logical instructions, so a continued HEALTHCHECK's CMD is never
// mistaken for the image command. These image recipes use exec-form startup.
function* instructions(source) {
  const escape = source.match(/^#\s*escape\s*=\s*([\\`])/im)?.[1] || '\\';
  let pending = '';
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const text = line.trimEnd();
    if (text.endsWith(escape)) {
      pending += text.slice(0, -1);
      continue;
    }
    const match = (pending + text).match(/^\s*(\w+)\s+(.+)$/);
    pending = '';
    if (match) yield [match[1].toUpperCase(), match[2]];
  }
}

function imageStartup(source) {
  let finalStage;
  for (const [verb, args] of instructions(source)) {
    if (verb === 'FROM') finalStage = {};
    if (finalStage && (verb === 'CMD' || verb === 'ENTRYPOINT')) {
      finalStage[verb] = args;
    }
  }

  function argv(name) {
    if (!finalStage?.[name]) throw new Error('Missing final stage ' + name);
    const values = JSON.parse(finalStage[name]);
    if (
      !Array.isArray(values) ||
      !values.length ||
      !values.every((v) => typeof v === 'string')
    ) {
      throw new Error('Expected exec form for ' + name);
    }
    return values;
  }

  return { entrypoint: argv('ENTRYPOINT'), command: argv('CMD') };
}

module.exports = { imageStartup, instructions };
