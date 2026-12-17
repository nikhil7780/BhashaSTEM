#!/usr/bin/env python3
"""
Builds the demo lesson videos from lessons.json, with no external services:
  - Pillow renders each slide (BhashaSTEM dark theme)
  - macOS `say` narrates each sentence in an Indian English voice
  - compose.swift (AVFoundation) stitches slides + narration into an MP4
It also writes exact English transcript segments (from the narration timing).

Usage: python3 make_videos.py OUT_DIR [--voice Rishi] [--only lesson-id]
"""
import json, os, re, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
W, H = 1280, 720
PURPLE = (168, 85, 247)
CYAN = (34, 211, 238)
SUBJECT_COLORS = {'Physics': (59, 130, 246), 'Math': (234, 179, 8), 'Chemistry': (16, 185, 129), 'Biology': (236, 72, 153)}


def font(size, bold=False):
    path = BOLD if bold else FONT
    return ImageFont.truetype(path, size)


def has_glyphs(text):
    return all(ord(c) < 128 for c in text)


def wrap(draw, text, fnt, max_w):
    words, lines, line = text.split(), [], ''
    for w in words:
        test = (line + ' ' + w).strip()
        if draw.textlength(test, font=fnt) <= max_w:
            line = test
        else:
            if line:
                lines.append(line)
            line = w
    if line:
        lines.append(line)
    return lines


def render_slide(lesson, idx, path):
    slide = lesson['slides'][idx]
    n = len(lesson['slides'])
    img = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(img)
    # vertical gradient background (#0b0c15 → #1c1238)
    for y in range(H):
        t = y / H
        d.line([(0, y), (W, y)], fill=(int(11 + 17 * t), int(12 + 6 * t), int(21 + 35 * t)))
    accent = SUBJECT_COLORS.get(lesson['subject'], PURPLE)
    # soft glow circles
    glow = Image.new('RGB', (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W - 420, -220, W + 180, 380], fill=tuple(int(c * 0.22) for c in accent))
    gd.ellipse([-260, H - 260, 300, H + 260], fill=tuple(int(c * 0.18) for c in PURPLE))
    img = Image.blend(img, Image.composite(glow, img, glow.convert('L').point(lambda v: 255 if v else 0)), 0.6)
    d = ImageDraw.Draw(img)

    # top bar: course chip + brand
    chip = f"{lesson['course']} · {lesson['subject']}"
    cf = font(24, True)
    cw = d.textlength(chip, font=cf)
    d.rounded_rectangle([60, 44, 60 + cw + 36, 88], radius=22, fill=accent)
    d.text((78, 51), chip, font=cf, fill=(255, 255, 255))
    bf = font(28, True)
    brand = 'BhashaSTEM'
    d.text((W - 60 - d.textlength(brand, font=bf), 50), brand, font=bf, fill=PURPLE)

    # heading
    hf = font(60 if idx else 66, True)
    y = 150 if idx else 210
    for line in wrap(d, slide['heading'], hf, W - 160):
        d.text((80, y), line, font=hf, fill=(255, 255, 255))
        y += 76
    d.rectangle([80, y + 8, 200, y + 14], fill=accent)
    y += 50

    # bullets
    bfnt = font(38)
    for b in slide['bullets']:
        lines = wrap(d, b, bfnt, W - 240)
        d.ellipse([86, y + 16, 102, y + 32], fill=CYAN)
        for i, line in enumerate(lines):
            d.text((126, y), line, font=bfnt, fill=(226, 232, 240))
            y += 52
        y += 18

    # footer: lesson title + progress dots
    ff = font(22)
    d.text((80, H - 62), lesson['title'], font=ff, fill=(148, 163, 184))
    for i in range(n):
        x = W - 80 - (n - i) * 26
        d.ellipse([x, H - 56, x + 14, H - 42], fill=accent if i <= idx else (51, 65, 85))
    img.save(path)


def sentences(text):
    parts = re.split(r'(?<=[.!?])\s+', text.strip())
    return [p for p in parts if p]


def mmss(sec):
    sec = int(round(sec))
    return f"{sec // 60:02d}:{sec % 60:02d}"


def build(lesson, out_dir, voice, composer):
    work = os.path.join(out_dir, lesson['id'])
    os.makedirs(work, exist_ok=True)
    segments, texts = [], []
    for i, slide in enumerate(lesson['slides']):
        png = os.path.join(work, f's{i}.png')
        render_slide(lesson, i, png)
        for j, sent in enumerate(sentences(slide['narration'])):
            aiff = os.path.join(work, f'a{i}_{j}.aiff')
            # a short pause after each sentence keeps the pacing natural
            subprocess.run(['say', '-v', voice, '-r', '172', '-o', aiff, sent + ' [[slnc 350]]'], check=True)
            segments.append({'image': png, 'audio': aiff})
            texts.append(sent)
    manifest = os.path.join(work, 'manifest.json')
    json.dump({'width': W, 'height': H, 'segments': segments}, open(manifest, 'w'))
    mp4 = os.path.join(out_dir, f"{lesson['id']}.mp4")
    res = subprocess.run([composer, manifest, mp4], capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        raise RuntimeError(res.stdout + res.stderr)
    bounds = res.stdout.strip().split()
    transcript = []
    for text, b in zip(texts, bounds):
        s, e = (float(x) for x in b.split('-'))
        transcript.append({'start': mmss(s), 'end': mmss(e), 'text': text})
    json.dump(transcript, open(os.path.join(out_dir, f"{lesson['id']}.en.json"), 'w'), ensure_ascii=False, indent=1)
    total = float(bounds[-1].split('-')[1])
    print(f"{lesson['id']}: {len(transcript)} segments, {total:.0f}s, {os.path.getsize(mp4) / 1e6:.1f} MB")


def main():
    out_dir = sys.argv[1]
    voice = sys.argv[sys.argv.index('--voice') + 1] if '--voice' in sys.argv else 'Rishi'
    only = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
    os.makedirs(out_dir, exist_ok=True)
    composer = os.path.join(out_dir, 'compose')
    if not os.path.exists(composer):
        subprocess.run(['swiftc', '-O', '-o', composer, os.path.join(HERE, 'compose.swift')], check=True)
    lessons = json.load(open(os.path.join(HERE, 'lessons.json')))
    for lesson in lessons:
        if only and lesson['id'] != only:
            continue
        build(lesson, out_dir, voice, composer)


if __name__ == '__main__':
    main()
