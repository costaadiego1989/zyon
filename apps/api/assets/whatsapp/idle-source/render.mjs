// Run with Node and FFmpeg on PATH. The sticker and GIF share the same 3s loop.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const base = fileURLToPath(new URL("../idle-v1", import.meta.url));
const frames = mkdtempSync(join(tmpdir(), "zyon-idle-"));
const tau = 2 * Math.PI;
function frame(t) {
  const lift = Math.sin(t * tau) * 5;
  const pulse = (1 - Math.cos(t * tau)) / 2;
  const bubble = (x, y, w, h, flip) =>
    '<g transform="translate('+x+' '+y+') scale('+(flip ? -1 : 1)+' 1)"><path d="M20 0 H'+(w-20)+' q20 0 20 20 V'+(h-20)+' q0 20 -20 20 H37 L12 '+(h+18)+' V'+(h-2)+' Q0 '+(h-5)+' 0 '+(h-20)+' V20 Q0 0 20 0Z" /></g>';
  const dots = [-1,0,1].map((i) => {
    const wave = Math.pow(Math.max(0, Math.cos(t * tau * 2 - i * .98)), 3);
    return '<circle cx="'+(246+23*i)+'" cy="'+(196-9*wave)+'" r="'+(5+wave)+'" opacity="'+(.55+.45*wave)+'"/>';
  }).join("");
  const rays = [0,1,2].map(i=>'<path transform="rotate('+(i*34-70)+' 322 158)" d="M340 158 h'+(6+7*pulse)+'"/>').join("");
  return '<svg width="1024" height="1024" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">'+
    '<rect width="512" height="512" fill="#f4f7f5"/><circle cx="256" cy="200" r="'+(78+pulse*5)+'" fill="#e1f0e6"/>'+
    '<g fill="#c2e2d0" stroke="#087454" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">'+
    bubble(316,185-lift*.6,84,51,true)+'<g transform="translate(0 '+lift+')"><g fill="#fff">'+bubble(196,161,100,65,false)+'</g>'+
    '<g fill="#087454" stroke="none">'+dots+'</g></g><g opacity="'+(.25+.75*pulse)+'">'+rays+'</g></g>'+
    '<g text-anchor="middle" font-family="Arial, sans-serif" fill="#10382f"><text x="256" y="332" font-size="43" font-weight="700">Estou por aqui!</text>'+
    '<text x="256" y="380" font-size="21">Podemos continuar quando quiser.</text></g></svg>';
}
try {
  for (let i=0;i<72;i++) await sharp(Buffer.from(frame(i/72))).resize(512).png().toFile(join(frames,i+".png"));
  const encode = (...args) => execFileSync("ffmpeg", ["-loglevel","error","-y","-framerate","24","-i",join(frames,"%d.png"),...args]);
  encode("-an","-pix_fmt","yuv420p","-c:v","libx264","-movflags","+faststart",base+".mp4");
  encode("-vf","fps=12","-c:v","libwebp_anim","-quality","65","-compression_level","6","-loop","0",base+".webp");
  encode("-filter_complex","fps=12,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=3","-loop","0",base+".gif");
} finally { rmSync(frames,{recursive:true,force:true}); }
