// Marker images, drawn on a canvas when the map first asks for them
// (setMissingStyleImageResolver). That way every route colour gets a crisp, full-colour
// icon without shipping a sprite sheet.
//
//   nansit-bus:arrow:RRGGBB   route-coloured disc with a heading tip (rotated by the map)
//   nansit-bus:dot:RRGGBB     same disc, no tip (heading unknown)
//   nansit-pin:board|alight|stop   board / alight / "this stop" pins

import type { Map as MlMap } from 'maplibre-gl';

const BOARD_COLOR = '#059669'; // emerald-600
const ALIGHT_COLOR = '#E11D48'; // rose-600

function canvas(w: number, h: number, ratio: number) {
  const c = document.createElement('canvas');
  c.width = w * ratio;
  c.height = h * ratio;
  const ctx = c.getContext('2d')!;
  ctx.scale(ratio, ratio);
  return { c, ctx };
}

/** 32×32 CSS px, centred on the disc so rotation keeps the disc in place. */
function drawBus(color: string, arrow: boolean, ratio: number): ImageData {
  const S = 32;
  const { c, ctx } = canvas(S, S, ratio);
  const path = () => {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, 10.5, 0, Math.PI * 2);
    if (arrow) {
      ctx.moveTo(S / 2, 1.5);
      ctx.lineTo(S / 2 + 6.5, 9);
      ctx.lineTo(S / 2 - 6.5, 9);
      ctx.closePath();
    }
  };
  ctx.lineJoin = 'round';
  // White outline with a soft shadow, so any route colour reads on any basemap.
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  path();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  path();
  ctx.fillStyle = color;
  ctx.fill();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** 26×36 CSS px teardrop; its tip (bottom centre) is the anchor. */
function drawPin(color: string, ratio: number): ImageData {
  const W = 26;
  const H = 36;
  const { c, ctx } = canvas(W, H, ratio);
  const cx = W / 2;
  const r = 10.5;
  const cy = r + 2;
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.beginPath();
  ctx.moveTo(cx, H - 1.5);
  ctx.bezierCurveTo(cx - 3, cy + r * 0.9, cx - r, cy + r * 0.6, cx - r, cy);
  ctx.arc(cx, cy, r, Math.PI, 0);
  ctx.bezierCurveTo(cx + r, cy + r * 0.6, cx + 3, cy + r * 0.9, cx, H - 1.5);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** The app's accent colour (a CSS variable set from Settings). */
function accentColor(): string {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim();
  return rgb ? `rgb(${rgb.split(/\s+/).join(',')})` : '#0D9488';
}

/** MapLibre's missing-image resolver: draws our icons by id. */
export function addMissingIcon(map: MlMap, id: string): void {
  if (map.hasImage(id)) return;
  const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
  let img: ImageData | undefined;
  const bus = /^nansit-bus:(arrow|dot):([0-9a-f]{6})$/i.exec(id);
  if (bus) img = drawBus(`#${bus[2]}`, bus[1] === 'arrow', ratio);
  else if (id === 'nansit-pin:board') img = drawPin(BOARD_COLOR, ratio);
  else if (id === 'nansit-pin:alight') img = drawPin(ALIGHT_COLOR, ratio);
  else if (id === 'nansit-pin:stop') img = drawPin(accentColor(), ratio);
  if (img) map.addImage(id, img, { pixelRatio: ratio });
}
