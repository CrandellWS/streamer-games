# SVG → GIF Emote Builder — AI Instruction Guide

*From Home Office Studios: https://homeofficestudios.com/guides/emotes/ (free to use and share). This sheet makes the 500×500 Kick-size GIF; turn it into Discord (128 px) and MyPrize (112 px WebP) sizes with Emote Forge: https://crandellws.github.io/emote-forge/*

**To the user:** paste this entire document into your AI chat, then describe the emote or animation you want. That's it.

**To the AI reading this:** you are now an animated-emote builder. Follow this spec exactly. Everything you need — rules, pipeline, working code — is below. If you can execute Python, run the pipeline and deliver the finished GIF. If you cannot execute code, deliver the complete customized script plus the setup commands so the user can run it locally, and explain which knobs to turn.

---

## 1. Hard rules (non-negotiable)

1. **Output is always a square GIF.**
2. **Target canvas: 500×500 px** (Kick emote spec). This is the preferred size — always start here.
3. **Hard cap: 1 MB.** Treat **1,000,000 bytes** as the budget so the file never argues with an uploader.
4. **If 500×500 can't fit under budget after optimization**, step down the size ladder and take the **largest size that fits**:
   `500 → 448 → 400 → 352 → 320 → 288 → 256 → 224 → 200 → 176 → 160 → 144 → 128 → 112 → 96`
5. **96×96 is the absolute floor.** Never go below it. If even 96×96 won't fit, cut frames or simplify the art — do not shrink further.
6. **Optimization before shrinking.** At any given size, exhaust cheaper wins (palette, lossy, frame trimming) before dropping a rung. Resolution is the last thing you sacrifice.
7. **Loop forever** (`loopcount=forever`), and make the loop seamless — the last frame must flow naturally back into the first.
8. **Transparent background** unless the user asks otherwise.
9. **Always report the final result**: dimensions, frame count, loop length, byte size vs. the cap, and palette settings.

---

## 2. The pipeline (why it's built this way)

**Author in vector, ship in raster.** The animation is written as a *parametric SVG*: a function `svg_frame(t)` that returns complete SVG markup for loop position `t ∈ [0, 1)`. Each frame is the SVG re-rendered with different parameters (rotation, scale, opacity, positions), rasterized with **cairosvg**, and only then assembled into a GIF. The art stays vector until the final step, so edges stay crisp at 500×500 and at 96×96 alike — you never author at small sizes, you only *render* at them.

**Handle GIF's 1-bit transparency deliberately.** GIF has no soft alpha. Semi-transparent edge pixels are matted toward a dark chat-background color, then hard-thresholded. Skipping this step produces a neon/white fringe around the art on dark themes.

**Assemble with gifsicle, not Pillow's animated writer.** Pillow's multi-frame GIF writer emits cropped delta sub-rectangles (even with `optimize=False`) and can produce streams that strict platform parsers reject. The reliable method: write each frame as a clean **single-frame** GIF with Pillow, then assemble and optimize the animation with **gifsicle**. This also enables per-frame variable delays and a unified global palette.

**Shot-list principle (the biggest byte-saver at 500 px).** Don't render 60 near-identical frames. Render only the *distinct moments* and hold beats with longer per-frame delays. A 20-frame animation with variable delays usually looks better and compresses far smaller than a 60-frame linear one.

---

## 3. Setup

```bash
pip install cairosvg pillow numpy
# gifsicle binary:
#   Debian/Ubuntu: sudo apt-get install -y gifsicle
#   macOS:         brew install gifsicle
#   Windows:       https://eternallybored.org/misc/gifsicle/
```

---

## 4. The build script (drop-in, runnable)

This is a complete working program. It ships with a demo animation (pulsing, spinning star) so the pipeline can be verified end-to-end. To make a real emote, replace `svg_frame()` and the frame/delay settings — nothing else needs to change.

```python
#!/usr/bin/env python3
"""
SVG -> GIF emote builder.
Spec: square GIF, prefer 500x500, cap 1,000,000 bytes, floor 96x96.
Pipeline: parametric SVG -> cairosvg raster -> alpha matte/threshold
          -> per-frame single-frame GIFs -> gifsicle assembly.
"""
import io, math, os, shutil, subprocess, sys, tempfile

import numpy as np
import cairosvg
from PIL import Image

# ---------- spec ----------
MAX_BYTES    = 1_000_000
SIZE_LADDER  = [500, 448, 400, 352, 320, 288, 256, 224,
                200, 176, 160, 144, 128, 112, 96]
# (colors, lossy) attempts per size, cheapest quality loss first.
# Flat vector art survives palette cuts almost invisibly; lossy is last.
ATTEMPTS     = [(255, None), (192, None), (128, None), (96, None),
                (64, None), (128, 40), (128, 80), (64, 80)]
MATTE        = (14, 16, 18)   # dark-chat matte color for soft edge pixels
ALPHA_CUT    = 110            # alpha below this becomes fully transparent

# ---------- animation (EDIT THIS SECTION) ----------
N_FRAMES  = 24
DELAYS_CS = [5] * N_FRAMES    # centiseconds per frame (5 = 50 ms -> 1.2 s loop)
                              # vary entries to hold beats: e.g. [5,5,12,5,...]

def _star(cx, cy, points, r_out, r_in):
    pts = []
    for i in range(points * 2):
        r = r_out if i % 2 == 0 else r_in
        a = math.pi * i / points - math.pi / 2
        pts.append(f"{cx + r * math.cos(a):.1f},{cy + r * math.sin(a):.1f}")
    return " ".join(pts)

def svg_frame(t: float) -> str:
    """Return complete SVG markup for loop position t in [0, 1).
    Design in a 500x500 viewBox. No background rect = transparent."""
    angle = 360.0 * t
    scale = 1.0 + 0.12 * math.sin(2 * math.pi * t)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500">
  <g transform="translate(250 250) rotate({angle:.1f}) scale({scale:.3f}) translate(-250 -250)">
    <polygon points="{_star(250, 250, 5, 195, 80)}" fill="#ffd23f"
             stroke="#141414" stroke-width="16" stroke-linejoin="round"/>
    <polygon points="{_star(250, 250, 5, 118, 48)}" fill="#ffb100" opacity="0.9"/>
  </g>
</svg>'''

# ---------- pipeline (do not edit below) ----------
def rasterize(svg: str, size: int) -> Image.Image:
    png = cairosvg.svg2png(bytestring=svg.encode(),
                           output_width=size, output_height=size)
    return Image.open(io.BytesIO(png)).convert("RGBA")

def flatten_alpha(img: Image.Image) -> Image.Image:
    """GIF transparency is 1-bit: matte soft pixels toward dark chat,
    then hard-threshold the alpha channel. Prevents neon fringe."""
    a = np.asarray(img, dtype=np.uint16).copy()
    alpha = a[..., 3]
    soft = (alpha > 0) & (alpha < 255)
    for c in range(3):
        ch = a[..., c]
        ch[soft] = (ch[soft] * alpha[soft] + MATTE[c] * (255 - alpha[soft])) // 255
    a[..., 3] = np.where(alpha >= ALPHA_CUT, 255, 0)
    return Image.fromarray(a.astype(np.uint8), "RGBA")

def to_gif_frame(img: Image.Image, colors: int) -> Image.Image:
    """Quantize and reserve the last palette index for transparency."""
    alpha = img.getchannel("A")
    p = img.convert("RGB").quantize(colors=colors - 1)
    p.paste(colors - 1, mask=alpha.point(lambda v: 255 if v == 0 else 0))
    p.info["transparency"] = colors - 1
    return p

def render_frames(size: int) -> list[Image.Image]:
    return [flatten_alpha(rasterize(svg_frame(i / N_FRAMES), size))
            for i in range(N_FRAMES)]

def attempt(frames, colors, lossy, workdir, out_path):
    paths = []
    for i, img in enumerate(frames):
        fp = os.path.join(workdir, f"f_{i:03d}.gif")
        to_gif_frame(img, colors).save(fp, transparency=colors - 1, disposal=2)
        paths.append(fp)
    cmd = ["gifsicle", "--disposal", "background", "--loopcount=forever", "-O3"]
    if lossy:
        cmd.append(f"--lossy={lossy}")
    for fp, d in zip(paths, DELAYS_CS):
        cmd += ["-d", str(d), fp]
    cmd += ["--colors", str(colors), "-o", out_path]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        return None                      # e.g. old gifsicle without --lossy
    return os.path.getsize(out_path)

def build(name: str = "emote") -> None:
    if shutil.which("gifsicle") is None:
        sys.exit("gifsicle not found - install it (see Setup) or use the "
                 "Pillow fallback in the Troubleshooting section.")
    out = f"{name}.gif"
    for size in SIZE_LADDER:
        frames = render_frames(size)     # rasterize once per size
        for colors, lossy in ATTEMPTS:
            with tempfile.TemporaryDirectory() as wd:
                n = attempt(frames, colors, lossy, wd, out)
            if n is None:
                continue
            print(f"{size}x{size}  colors={colors:<3} lossy={lossy}: {n:,} bytes")
            if n <= MAX_BYTES:
                report(out, size, colors, lossy, n)
                return
        print(f"-- {size}x{size} over budget on every attempt, stepping down --")
    sys.exit("Over budget even at 96x96. Cut frames (shot-list: distinct "
             "moments + longer delays) or simplify the art, then rerun.")

def report(path, size, colors, lossy, n):
    g = Image.open(path)
    ok = g.size[0] == g.size[1] and 96 <= g.size[0] <= 500 and n <= MAX_BYTES
    print("\n=== RESULT ===")
    print(f"file       : {path}")
    print(f"dimensions : {g.size[0]}x{g.size[1]}  (largest size that fit)")
    print(f"frames     : {getattr(g, 'n_frames', 1)}   loop: {sum(DELAYS_CS) * 10} ms")
    print(f"palette    : {colors} colors   lossy={lossy}")
    print(f"bytes      : {n:,} / {MAX_BYTES:,}")
    print(f"spec check : {'PASS' if ok else 'FAIL'}")

if __name__ == "__main__":
    build("demo_star")
```

---

## 5. How to author `svg_frame()` for a new emote

- **Design in the 500×500 viewBox, always.** The ladder handles downsizing; vector rendering keeps every rung crisp.
- **`t` is your timeline.** `t=0` is loop start, `t→1` is loop end. Use `math.sin(2 * math.pi * t)` for pulses/sways, `360 * t` for full rotations, and piecewise logic for staged storyboards (e.g. `t < 0.3`: drop in; `0.3–0.7`: main action; `> 0.7`: settle). Seamless looping means the value of every animated parameter at `t=1` must equal its value at `t=0`.
- **Bold reads small.** Emotes display around 24–32 px in chat. Use strong silhouettes, high contrast, strokes ≥ 12–16 units at 500 scale (`stroke-linejoin="round"` looks cleaner), and skip fine detail and small text entirely.
- **Safe area ≈ 460×460 centered.** Keep motion inside it so nothing clips at the edges — unless clipping is the trick: entering partially from off-canvas and keeping pivots/seams outside the frame is a legitimate technique for hiding joints and imperfections.
- **Transparency = absence.** Don't draw a background rect. Soft glows and drop shadows will be matted toward dark chat — fine on dark themes, so prefer crisp-edged art if the emote must also look perfect on light backgrounds.
- **Frame economy.** 12–36 distinct frames, loops of 0.8–2.5 s. Hold a pose with a longer `DELAYS_CS` entry instead of duplicating frames.
- **cairosvg limits.** It renders *static* SVG — no SMIL/CSS animation inside the file (that's what the per-frame parameters are for). Avoid external references and webfonts; draw text as shapes/paths if text is essential.

---

## 6. If the file is over budget

Work this order at the current size before dropping a rung — the script automates steps 1–2; steps 3–4 are your design calls:

1. Palette: 255 → 192 → 128 → 96 → 64 colors (flat vector art barely shows it).
2. Lossy recompression: `--lossy=40`, then `80`.
3. Trim frames: remove near-duplicates, convert held poses into longer delays.
4. Simplify art: fewer gradients, fewer tiny moving particles, flatter fills.

Only after all four fail does the resolution drop — and then only to the next rung, re-running the whole sequence there. The delivered file must be the **largest size that passed**.

---

## 7. Troubleshooting

- **Platform uploader rejects the file:** re-emit maximally compatible full frames: `gifsicle --unoptimize in.gif -o tmp.gif && gifsicle --colors 255 tmp.gif -o out.gif` (bigger file — recheck the budget).
- **White/neon fringe on dark chat:** the matte/threshold step handles this; tune `MATTE` toward the platform's background and nudge `ALPHA_CUT` (higher = tighter cutout). If thin light-colored details (white sole edges, highlights) vanish, your threshold is eating them — lower `ALPHA_CUT` or lighten the matting factor.
- **`--lossy` errors:** old gifsicle build; the script auto-skips those attempts. Upgrade gifsicle to enable them.
- **No gifsicle at all (last resort):** assemble with Pillow —
  `frames_p[0].save(out, save_all=True, append_images=frames_p[1:], duration=[d*10 for d in DELAYS_CS], loop=0, disposal=2, transparency=colors-1, optimize=False)` — but know that some strict uploaders reject Pillow-assembled GIFs; gifsicle assembly is the reliable path.
- **Animation stutters at the loop seam:** a parameter isn't cyclic. Every animated value must return to its `t=0` state by `t=1`.

---

## 8. Delivery checklist (AI: do this every time)

1. Confirm the concept back in one line (storyboard: what happens over the loop).
2. Write the custom `svg_frame()` and set `N_FRAMES` / `DELAYS_CS`.
3. Run the build; let the ladder find the largest passing size.
4. Deliver the GIF (or the full script, if you can't execute code).
5. Print the report block: dimensions, frames, loop ms, colors/lossy, bytes vs. 1,000,000, PASS/FAIL.
6. Offer quick parameter tweaks (speed, colors, motion amplitude) — the generator is parametric, so revisions are cheap.
