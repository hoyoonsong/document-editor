import { useEffect, useRef } from "react";

function isEdgeMatte(r: number, g: number, b: number, a: number) {
  if (a < 12) return true;
  if (r > 228 && g > 228 && b > 228) return true;
  if (r > 180 && b > 180 && g < 90 && a < 40) return true;
  return false;
}

/** Clear only white/matte pixels connected to the frame edge — keep panda fills. */
function clearEdgeMatte(
  data: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const visited = new Uint8Array(width * height);
  const stack: number[] = [];

  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (visited[i]) return;
    const o = i * 4;
    if (!isEdgeMatte(data[o], data[o + 1], data[o + 2], data[o + 3])) return;
    visited[i] = 1;
    stack.push(i);
  };

  for (let x = 0; x < width; x += 1) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    push(0, y);
    push(width - 1, y);
  }

  while (stack.length) {
    const i = stack.pop()!;
    const o = i * 4;
    data[o] = 0;
    data[o + 1] = 0;
    data[o + 2] = 0;
    data[o + 3] = 0;
    const x = i % width;
    const y = (i / width) | 0;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
}

function needsSafariVideoFallback() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isSafari =
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|CriOS|Edg|Firefox|Android/i.test(ua);
  return isSafari;
}

type HeroPandaProps = {
  /** Looping panda clip. Defaults to the extension waving video. */
  src?: string;
};

const DEFAULT_SRC = "/padder-transparent.webm";
/** Safari drops WebM alpha → black box; white-bg MP4 + matte clear works. */
const SAFARI_WAVE_SRC = "/padder-wave.mp4";

export function HeroPanda({ src = DEFAULT_SRC }: HeroPandaProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resolvedSrc =
    src === DEFAULT_SRC && needsSafariVideoFallback() ? SAFARI_WAVE_SRC : src;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const ctx = canvas.getContext("2d", {
      alpha: true,
      willReadFrequently: true,
    });
    if (!ctx) return;

    let frame = 0;
    let running = true;

    const draw = () => {
      if (!running) return;
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w > 0 && h > 0 && !video.paused) {
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(video, 0, 0, w, h);
        const image = ctx.getImageData(0, 0, w, h);
        clearEdgeMatte(image.data, w, h);
        ctx.clearRect(0, 0, w, h);
        ctx.putImageData(image, 0, 0);
      }
      frame = window.requestAnimationFrame(draw);
    };

    const start = () => {
      void video.play().catch(() => {});
      cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(draw);
    };

    if (video.readyState >= 2) start();
    else video.addEventListener("loadeddata", start, { once: true });

    return () => {
      running = false;
      cancelAnimationFrame(frame);
    };
  }, [resolvedSrc]);

  return (
    <div className="home-hero__mascot" aria-hidden>
      <video
        key={resolvedSrc}
        ref={videoRef}
        className="home-hero__panda-source"
        src={resolvedSrc}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
      />
      <canvas ref={canvasRef} className="home-hero__panda" />
    </div>
  );
}
