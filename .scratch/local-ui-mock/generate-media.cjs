// Generate local preview fixtures for the UI without downloading external media.
const sharp = require('sharp');
const { join } = require('node:path');
const { mkdirSync, existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const dir = join(__dirname, '../../tmp/ui-mock-uploads/ui-preview');
mkdirSync(dir, { recursive: true });
async function poster(file, sky, glow, far, near, land, water, accent, x, y) {
  const layers = Array.from({ length: 44 }, (_, i) => {
    const width = 14 + Math.abs(58 * Math.sin(i * 2.1));
    return (
      '<rect x="' +
      (x - width / 2 + 25 * Math.sin(i * 2.6)) +
      '" y="' +
      (515 + i * 5) +
      '" width="' +
      width +
      '" height="2" rx="1" fill="' +
      accent +
      '" opacity="' +
      (0.85 - i / 58) +
      '"/>'
    );
  }).join('');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" width="1200" height="900">' +
    '<defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop stop-color="' +
    sky +
    '"/><stop offset="1" stop-color="' +
    glow +
    '"/></linearGradient>' +
    '<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="' +
    water +
    '"/><stop offset="1" stop-color="' +
    near +
    '"/></linearGradient></defs>' +
    '<path d="M0 0H1200V530H0Z" fill="url(#a)"/><circle cx="' +
    x +
    '" cy="' +
    y +
    '" r="103" fill="' +
    accent +
    '"/>' +
    '<path fill="' +
    far +
    '" d="M0 357L157 248 180 287 255 211 450 395 506 372 573 433 687 398 706 414 964 263 1090 326 1200 206V517H0Z"/>' +
    '<path d="M0 311Q122 324 335 422T771 487Q870 476 1200 326V549H0Z" fill="' +
    near +
    '"/>' +
    '<path d="M0 514H1200V900H0Z" fill="url(#b)"/>' +
    layers +
    '<path d="M0 444Q522 534 236 546T168 604Q478 664 0 762Z M1200 473Q870 523 1013 530T1200 547Z" fill="' +
    near +
    '"/>' +
    '<path d="M1200 564Q505 651 933 714T310 850L0 862V900H1200Z" fill="' +
    land +
    '"/>' +
    '<g stroke="' +
    land +
    '" stroke-width="4" fill="none"><path d="M367 197q23 -6 34 12 10 -18 31 -13M431 157q16 -4 26 9 9 -14 25 -10M514 212q12 -3 20 7 7 -10 18 -8"/></g></svg>';
  await sharp(Buffer.from(svg))
    .png()
    .toFile(join(dir, file + '.png'));
}
(async () => {
  await poster(
    'ridge',
    '#324969',
    '#ffbda5',
    '#c38086',
    '#6b5267',
    '#342a47',
    '#ffc2a7',
    '#ffeaac',
    711,
    254
  );
  await poster(
    'coast',
    '#42b3c7',
    '#f9f5c9',
    '#93beb1',
    '#2a7e86',
    '#173f50',
    '#abdad2',
    '#fffac4',
    557,
    163
  );
  await poster(
    'light',
    '#df765a',
    '#ffd789',
    '#dc7e56',
    '#884958',
    '#402940',
    '#ffc176',
    '#fff4c9',
    654,
    321
  );
  const clip = join(dir, 'light.mp4');
  if (!existsSync(clip)) {
    const result = spawnSync(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-i',
        join(dir, 'light.png'),
        '-vf',
        "scale=2400:-1,zoompan=z='1.05+0.13*on/167':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=168:s=960x720:fps=24",
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        clip,
      ],
      { stdio: 'inherit' }
    );
    if (result.status !== 0) throw Error('Local fixture video failed');
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
