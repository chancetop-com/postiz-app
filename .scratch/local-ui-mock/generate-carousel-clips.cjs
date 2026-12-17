'use strict';
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const dir = path.resolve(__dirname, '../../tmp/ui-mock-uploads/ui-preview');
const tau = 2*Math.PI;
function scene(w, h, colors, body) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><linearGradient id="sky" x2="0" y2="1">${colors.map((c,i)=>`<stop offset="${i/(colors.length-1)}" stop-color="#${c}"/>`).join('')}</linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#sky)"/>${body}</svg>`);
}
function bay(t) {
  const wave = Math.sin(t*tau*3);
  return scene(1024,576,['3865aa','91dce4','ffebb7','28a5b9','165286'],`
  <circle cx="739" cy="197" r="84" fill="#fff5bc"/>
  <path d="M0 202L123 136 240 223 315 201 495 303 0 303Z M1024 146L908 221 864 203 688 303 1024 303Z" fill="#4e819c"/>
  <path d="M0 230L136 219 304 303H0Z M1024 211L951 224 915 269 839 303H1024Z" fill="#2d536e"/>
  <rect y="303" width="1024" height="273" fill="#099ca7" opacity=".55"/>
  ${Array.from({length:70},(_,i)=>`<path d="M${(i*277)%1024+13*Math.sin(t*tau+i)} ${310+(i*31)%267}h${15+i%8*8}" stroke="#e0ffeb" opacity=".5" stroke-width="${1+i%3}" stroke-linecap="round"/>`).join('')}
  <g transform="translate(${218+398*t} ${389+5*wave}) rotate(${wave*2})">
   <path d="M-186 4H-22 M-148 11H4" stroke="#a6eeed" stroke-width="4"/>
   <path d="M-92 -15L91 -15 59 5H-62Z" fill="#123650"/><path d="M-96 -17H95" stroke="#ff8448" stroke-width="7"/>
   <path d="M-7 -184V-24H-90Q-38 -72 -7 -184" fill="#fff5d7"/><path d="M0 -162L81 -24H0Z" fill="#ff8251"/>
   <path d="M-8 -192v17l-39 -10Z" fill="#e5533c"/>
  </g>
  <path d="M0 511Q144 ${559+7*wave} 360 540T1024 488V576H0Z" fill="#185c7c" opacity=".78"/>`);
}
function dusk(t) {
  return scene(720,900,['382e67','b7729d','ffac82','ffdb9d'],`
  <circle cx="551" cy="198" r="76" fill="#ffefca"/>
  ${Array.from({length:36},(_,i)=>`<circle cx="${(i*89)%720}" cy="${(i*83)%356}" r="${i%3+1}" fill="#ffefdd" opacity="${0.6+.4*Math.sin(t*tau+i)}"/>`).join('')}
  <path d="M0 523L184 419 389 576 477 503 539 527 720 418V900H0Z" fill="#ae607f"/>
  <path d="M0 577Q128 506 351 638T720 546V900H0Z" fill="#6b4c79"/>
  <g transform="translate(${199+176*t} ${421-189*t+9*Math.cos(t*tau)}) rotate(${3*Math.sin(t*tau)})">
  <path d="M-26 94L-16 141H16L26 94" fill="none" stroke="#452846" stroke-width="4"/>
  ${[100,68,35].map((w,i)=>`<path d="M0 -109 C${w*1.3} -109 ${w*1.34} 21 ${w*.26} 103H${-w*.26} C${-w*1.34} 21 ${-w*1.3} -109 0 -109" fill="${['#e24b49','#ffcf83','#ff7947'][i]}"/>`).join('')}
  <path d="M-21 136H21L17 161H-17Z" fill="#643244"/><path d="M-22 136H22" stroke="#ffc587" stroke-width="6"/>
  </g>
  <path d="M0 622Q280 704 401 696T720 623V900H0Z" fill="#493863"/>
  <path d="M0 819 Q264 677 528 775T720 732V900H0Z" fill="#292846"/>`);
}
async function clip(name, render) {
  const output=path.join(dir,name+'.mp4');
  const poster=path.join(dir,name+'.png');
  if (fs.existsSync(output)) {
    if(!fs.existsSync(poster)) await sharp(render(0)).png().toFile(poster);
    return;
  }
  const frames=[];
  for (let i=0;i<120;i++) frames.push(await sharp(render(i/119)).png().toBuffer());
  if(!fs.existsSync(poster)) fs.writeFileSync(poster,frames[0],{flag:'wx'});
  const result=spawnSync('ffmpeg',['-v','error','-f','image2pipe','-framerate','24','-vcodec','png','-i','pipe:0','-an','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-movflags','+faststart','-n',output],{input:Buffer.concat(frames)});
  if(result.status!==0) throw result.error || Error(result.stderr.toString());
  console.log(name,fs.statSync(output).size);
}
clip('sail-bay',bay).then(()=>clip('dusk-balloon',dusk)).catch(err=>{console.error(err);process.exitCode=1});
