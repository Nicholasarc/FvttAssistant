#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fvtt-make-token.py — 把一张头像裁成 512×512 人像，再套圆环蒙版生成圆形 token PNG。

依赖: Python 3 + Pillow（PIL）。只读写本地文件，不访问网络、不碰 Foundry。

⚠ 面部居中是硬要求：必须先看原图（read_image），显式给出取景参数；脚本不再默认中心裁切。
  - 推荐 `--face "x,y,w,h"`（原图像素坐标的头部框：发顶→下巴、左右含头发/耳朵即可）：脚本把框中心放到画布正中心，
    并让框高约占 512 画布的 `--face-ratio`（默认 0.40，即约 205px；可见圆直径约 438px → 头部约占 47%）。
    对全身立绘/半身像，这张图就跑 --face：绝不要把全身图直接中心裁切。
  - **找不到脸 / 图里没有脸**（史莱姆、载具、元素、背影剪影、全盔遮挡、脸太小太糊、多张脸分不清）：不要硬猜一张脸，也不要用全身中心默认。
    有明确的单个主体时改传 `--subject "x,y,w,h"`（主体锚点框：语义同 --face——框中心=画布中心、高度占画布 --face-ratio，默认 0.40）；
    多主体或判断不了 → 问用户选哪个/要更清晰的图；用户不选 → 跳过 token 头像，保持默认占位。
  - 或 `--crop "x,y,w,h"`（原图方形像素框，w==h，自己保证脸/主体在框中心、比例合适）。
  - 或 `--focus "fx,fy" [--zoom Z]`（归一化取景中心 + 放大倍数）。
  - 只有当你确认原图已经是“脸部居中、比例合适”的方图/头图时，才用 `--center` 显式选择中心裁切。
  以上取景参数一个都不给 → 直接报错（避免又产出“脸小、偏上、被圆环压住”的错图）。

用法:
  python fvtt-make-token.py --source 立绘.png --name 半龙蓝鳞 --face 312,182,208,160
  python fvtt-make-token.py --source 立绘.png --name 半龙蓝鳞 --face 312,182,208,160 --face-ratio 0.42
  python fvtt-make-token.py --source 立绘.png --name 半龙蓝鳞 --crop 216,62,400,400
  python fvtt-make-token.py --source 立绘.png --name 半龙蓝鳞 --focus 0.48,0.225 --zoom 2.1
  python fvtt-make-token.py --source 方图头像.png --name 某某 --center          # 已确认方图脸居中
  python fvtt-make-token.py --source 立绘.png --name 某某 --face ... --no-token  # 只要方形人像

输出 JSON 里带 faceCheck（给了 --face 时）：面部框中心相对画布中心偏差、框高占比、离圆环内沿的最小余量、warnings。

输出（存到 --output-dir，默认 ./.fvtt-assistant/tokens）:
  <name>-portrait.png  512×512 方形人像（裁切+缩放，无边框；可作 Actor 头像 img）
  <name>-token.png     512×512 圆形 token：人像按圆环内沿裁成圆形，叠上边框 PNG（最终 token 用这张）
stdout 输出一行 JSON（ensure_ascii，机器可读）：ok / crop / portrait / token / tokenSha256 等。
出错时 stdout 也是 JSON: {"ok": false, "error": "...", "message": "..."}，退出码 1。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path

try:
    from PIL import Image, ImageChops, ImageDraw, ImageOps
except Exception as exc:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "NO_PILLOW", "message": "需要 Python + Pillow: pip install pillow (%s)" % exc}))
    sys.exit(1)

LANCZOS = getattr(Image, "Resampling", Image).LANCZOS
CLI_ROOT = Path(__file__).resolve().parent.parent.parent`nDEFAULT_BORDER = CLI_ROOT / "assets" / "fifthed_border_medium.png"


def fail(message: str, error: str = "INVALID_INPUT"):
    print(json.dumps({"ok": False, "error": error, "message": message}))
    sys.exit(1)


def parse_pair(text: str, flag: str):
    parts = [p.strip() for p in str(text).split(",")]
    if len(parts) != 2:
        fail(f"{flag} 需要两个数：{flag} 'x,y' 或 '{flag}' 'fx,fy'，收到: {text!r}")
    try:
        return float(parts[0]), float(parts[1])
    except ValueError:
        fail(f"{flag} 不是数字: {text!r}")


def parse_crop4(text: str, flag: str, allow_float: bool = False):
    parts = [p.strip() for p in str(text).split(",")]
    if len(parts) != 4:
        fail(f"{flag} 需要 4 个数 'x,y,w,h'，收到: {text!r}")
    try:
        if allow_float:
            return tuple(float(p) for p in parts)
        return tuple(int(round(float(p))) for p in parts)
    except ValueError:
        fail(f"{flag} 不是数字: {text!r}")


def choose_crop(width, height, crop, face, face_ratio, focus, zoom, center: bool):
    """返回 (x, y, side, mode)。面部居中靠调用方显式取景：face / crop / focus / center。"""
    if face is not None:
        if not (0.15 <= face_ratio <= 0.90):
            fail("--face-ratio 建议在 0.15~0.90 之间（头部框高占 512 画布的比例；默认 0.40）")
        fx, fy, fw, fh = face
        if fw < 16 or fh < 16:
            fail("--face 框太小（宽高至少 16 像素）；请框住整个头部（发顶→下巴）")
        if fx < 0 or fy < 0 or fx + fw > width or fy + fh > height:
            fail(f"--face 超出原图范围: 原图 {width}x{height}, face=({fx},{fy},{fw},{fh})")
        # 框高占画布 face_ratio；若框比这还宽则至少框住整个头部宽度（避免裁掉头发）
        side = max(fh / face_ratio, fw)
        side = int(round(min(side, min(width, height))))
        side = max(32, side)
        cx, cy = fx + fw / 2.0, fy + fh / 2.0
        x = int(round(cx - side / 2.0))
        y = int(round(cy - side / 2.0))
        x = max(0, min(width - side, x))
        y = max(0, min(height - side, y))
        return x, y, side, "face"
    if crop is not None:
        x, y, w, h = crop
        if w != h:
            fail(f"--crop 必须是正方形（w == h），收到 w={w}, h={h}")
        if w < 32:
            fail("--crop 边长太小（至少 32 像素）")
        if x < 0 or y < 0 or x + w > width or y + h > height:
            fail(f"--crop 超出原图范围: 原图 {width}x{height}, crop=({x},{y},{w},{h})")
        return x, y, w, "crop"
    if focus is not None or zoom is not None or center:
        zoom_v = 1.0 if zoom is None else float(zoom)
        if zoom_v < 1.0:
            fail("--zoom 必须 >= 1.0（1.0 = 最大方形裁切，越大取景越紧）")
        side = int(round(min(width, height) / zoom_v))
        side = max(32, min(side, min(width, height)))
        fx, fy = (0.5, 0.5) if focus is None else focus
        if not (0.0 <= fx <= 1.0 and 0.0 <= fy <= 1.0):
            fail("--focus 的两个值必须在 0~1 之间（归一化坐标）")
        x = int(round(fx * width - side / 2.0))
        y = int(round(fy * height - side / 2.0))
        x = max(0, min(width - side, x))
        y = max(0, min(height - side, y))
        return x, y, side, ("focus" if focus is not None else "center")
    fail("缺少取景参数：必须先看原图，再用 --face 'x,y,w,h'（推荐，头部框：发顶→下巴）或 --crop / --focus(+--zoom) 显式取景；"
         "只有确认原图已经脸部居中方图时才用 --center。不允许不指定就默认中心裁切（会得到脸小/偏上/被圆环压住的错图）。",
         "FRAMING_REQUIRED")


def inner_full_radius(border: Image.Image) -> int:
    """圆环内沿：从圆心往外找第一个「所有角度 alpha 都 >= 240」的半径。
    人像圆形蒙版就用这个半径——正好填满环的内孔，环的不透明部分盖住边缘，外沿保留原有半透明过渡。"""
    w, h = border.size
    if w != h:
        fail("边框 PNG 必须是正方形（脚本会等比缩放到输出尺寸）")
    alpha = border.getchannel("A")
    cx = (w - 1) / 2.0
    cy = (h - 1) / 2.0
    center_alpha = alpha.getpixel((w // 2, h // 2))
    if center_alpha > 16:
        fail("边框 PNG 的中间不是透明的（中心 alpha=%d）：它不能当圆环蒙版用。请换一张中心透明的圆环 PNG，或 --no-token 只要方形人像。" % center_alpha)
    max_r = w // 2

    def alpha_at(px: float, py: float) -> int:
        ix = max(0, min(w - 1, int(round(px))))
        iy = max(0, min(h - 1, int(round(py))))
        return alpha.getpixel((ix, iy))

    for r in range(0, max_r + 1):
        ok = True
        for k in range(0, 360, 2):
            th = math.radians(k)
            if alpha_at(cx + r * math.cos(th), cy + r * math.sin(th)) < 240:
                ok = False
                break
        if ok:
            return r
    fail("找不到不透明的圆环（边框 PNG 格式不符：需要中心透明的方形圆环）", "BAD_BORDER")
    return 0


def circle_mask(size: int, radius: float) -> Image.Image:
    ss = 4  # 4x 超采样抗锯齿
    big = Image.new("L", (size * ss, size * ss), 0)
    draw = ImageDraw.Draw(big)
    c = size * ss / 2.0
    r = max(1.0, radius) * ss
    draw.ellipse((c - r, c - r, c + r, c + r), fill=255)
    return big.resize((size, size), LANCZOS)


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def safe_name(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\s]+', "_", str(name)).strip("._ ")
    return name or "token"


def main(argv=None):
    ap = argparse.ArgumentParser(description="头像 → 512×512 方形人像 + 圆环蒙版圆形 token（本地处理，不碰 Foundry）")
    ap.add_argument("--source", required=True, help="原图路径（png/jpg/webp 等 Pillow 能读的格式）")
    ap.add_argument("--name", default="", help="输出文件名前缀；默认取原文件名")
    ap.add_argument("--output-dir", default="", help="输出目录；默认 ./.fvtt-assistant/tokens")
    ap.add_argument("--border", default=str(DEFAULT_BORDER), help="圆环 PNG；默认用技能自带 assets/fifthed_border_medium.png")
    ap.add_argument("--crop", default="", help='原图像素坐标的方形裁切区 "x,y,w,h"（w==h）')
    ap.add_argument("--face", default="", help='原图像素坐标的头部框 "x,y,w,h"（发顶→下巴，含头发宽）：自动居中并按 --face-ratio 定比例（推荐）')
    ap.add_argument("--subject", default="", help='找不到脸/无脸主体（软泥、载具、背影、剪影等）时的“主体锚点框” "x,y,w,h"：语义同 --face，与 --face 二选一')
    ap.add_argument("--face-ratio", type=float, default=0.40, help="--face 时头部框高占 512 画布的比例（默认 0.40；可见圆直径约 438px）")
    ap.add_argument("--focus", default="", help='方形裁切中心的归一化坐标 "fx,fy"（与 --zoom 配合）')
    ap.add_argument("--zoom", type=float, default=None, help="取景紧度：方形边长 = min(宽,高)/zoom（配合 --focus 或 --center）")
    ap.add_argument("--center", action="store_true", help="显式确认：原图已是脸部居中的方图/头图，按中心裁切")
    ap.add_argument("--size", type=int, default=512, help="输出边长像素（默认 512）")
    ap.add_argument("--no-token", action="store_true", help="只生成方形人像，不套圆环")
    args = ap.parse_args(argv)

    src_path = Path(args.source).expanduser()
    if not src_path.is_file():
        fail(f"原图不存在: {src_path}")
    size = int(args.size)
    if size < 64 or size > 2048:
        fail("--size 超出范围（64~2048）")

    try:
        with Image.open(src_path) as im0:
            im0.load()
            src = ImageOps.exif_transpose(im0).convert("RGBA")
    except Exception as exc:
        fail(f"读不了原图: {exc}", "SOURCE_UNREADABLE")
    width, height = src.size
    if args.face and args.subject:
        fail("--face 与 --subject 只能给一个（二者含义相同：要居中的头部/主体锚点框）")
    crop = parse_crop4(args.crop, "--crop") if args.crop else None
    face_arg = "--face" if args.face else "--subject"
    face = parse_crop4(args.face or args.subject, face_arg) if (args.face or args.subject) else None
    focus = parse_pair(args.focus, "--focus") if args.focus else None
    x, y, side, mode = choose_crop(width, height, crop, face, args.face_ratio, focus, args.zoom, args.center)
    if mode == "face" and args.subject and not args.face:
        mode = "subject"
    w = h = side

    name = safe_name(args.name or src_path.stem)
    out_dir = Path(args.output_dir).expanduser() if args.output_dir else (Path.cwd() / ".fvtt-assistant" / "tokens")
    out_dir.mkdir(parents=True, exist_ok=True)
    portrait_path = (out_dir / f"{name}-portrait.png").resolve()
    token_path = (out_dir / f"{name}-token.png").resolve()

    portrait = src.crop((x, y, x + w, y + h)).resize((size, size), LANCZOS)
    portrait.save(portrait_path, format="PNG", optimize=True)

    result = {
        "ok": True,
        "source": str(src_path.resolve()),
        "sourceSize": [width, height],
        "name": name,
        "size": size,
        "cropMode": mode,
        "crop": [x, y, w, h],
        "focus": [round((x + w / 2.0) / width, 4), round((y + h / 2.0) / height, 4)],
        "zoom": round(min(width, height) / float(w), 4),
        "portrait": str(portrait_path),
        "portraitSha256": sha256_of(portrait_path),
        "token": None,
        "tokenSha256": None,
        "maskRadius": None,
        "faceBox": None,
        "faceCheck": None,
        "warnings": [],
    }
    warnings = result["warnings"]
    face_check = None
    if face is not None:
        fx, fy, fw, fh = face
        result["faceBox"] = [fx, fy, fw, fh]
        ox = (fx + fw / 2.0 - (x + w / 2.0)) / w * size
        oy = (fy + fh / 2.0 - (y + h / 2.0)) / w * size
        fh_out = fh / w * size
        fw_out = fw / w * size
        face_check = {
            "faceBox": [fx, fy, fw, fh],
            "centerOffsetPx": [round(ox, 1), round(oy, 1)],
            "heightPx": round(fh_out, 1),
            "heightFractionOfCanvas": round(fh_out / size, 3),
        }
        if abs(ox) > size * 0.05 or abs(oy) > size * 0.05:
            warnings.append("锚点框（--face/--subject）中心偏离画布中心超过 5%%（偏移 %.1f, %.1f px，可能是贴边被裁切造成）：调整框或换大图。" % (ox, oy))
        if fh_out / size < 0.30:
            warnings.append("锚点框偏小（框高仅占画布 %.0f%%）：提高 --face-ratio 或收紧 --face/--subject 框（有脸时框到发顶→下巴）。" % (fh_out / size * 100))
        if fh_out / size > 0.60:
            warnings.append("头部偏大（框高占画布 %.0f%%）：降低 --face-ratio（默认 0.40）。" % (fh_out / size * 100))
    elif mode == "center":
        warnings.append("使用了 --center 中心裁切：请肉眼确认面部居中、比例合适（不是全身缩略图）。")

    if not args.no_token:
        border_path = Path(args.border).expanduser()
        if not border_path.is_file():
            fail(f"边框 PNG 不存在: {border_path}（可用 --border 指定，或技能自带 {DEFAULT_BORDER}）", "BORDER_NOT_FOUND")
        try:
            with Image.open(border_path) as b0:
                border = b0.convert("RGBA")
        except Exception as exc:
            fail(f"读不了边框 PNG: {exc}", "BORDER_UNREADABLE")
        border = border.resize((size, size), LANCZOS)
        r_full = inner_full_radius(border)
        if r_full <= 4:
            fail("边框 PNG 看起来没有透明的内孔（不是圆环）；用 --no-token 只要方形人像，或换边框。", "BAD_BORDER")
        mask = circle_mask(size, r_full + 0.5)
        masked_portrait = portrait.copy()
        masked_portrait.putalpha(ImageChops.multiply(portrait.getchannel("A"), mask))
        token = Image.alpha_composite(masked_portrait, border)
        token.save(token_path, format="PNG", optimize=True)
        result["token"] = str(token_path)
        result["tokenSha256"] = sha256_of(token_path)
        result["maskRadius"] = r_full
        if face is not None:
            # 面部框离画布中心最远的角，到圆心的距离
            a = fw / w * size / 2.0
            b = fh / w * size / 2.0
            far = math.hypot(abs(ox) + a, abs(oy) + b)
            clear = r_full - far
            face_check["farthestCornerPx"] = round(far, 1)
            face_check["clearanceToRingPx"] = round(clear, 1)
            face_check["clearOfRing"] = clear >= 6.0
            if clear < 6.0:
                warnings.append("锚点框角落距圆环内沿仅 %.1f px（<=6 视为压线）：收紧 --face/--subject 框 / 提高 --face-ratio（让主体大一点）/ 重新构图，别让圆环盖住关键部位。" % clear)

    result["faceCheck"] = face_check
    print(json.dumps(result, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())

