"""Lay one act's steps side by side, each with its press ringed and the keyboard drawn."""
import json
import sys

from PIL import Image, ImageDraw, ImageFont

KEYBOARD = 336


def font(size):
    for name in ("DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def keyboard(image, scale):
    """Draw a phone's keyboard over the foot of `image`."""
    draw = ImageDraw.Draw(image)
    w, h = image.size
    top = h - KEYBOARD * scale
    draw.rectangle([0, top, w, h], fill="#d1d4da")
    s = scale
    draw.line([w / 3, top + 12 * s, w / 3, top + 32 * s], fill="#b0b3ba", width=s)
    draw.line([2 * w / 3, top + 12 * s, 2 * w / 3, top + 32 * s], fill="#b0b3ba", width=s)
    y = top + 50 * s
    for row, inset in (("qwertyuiop", 3), ("asdfghjkl", 22), ("zxcvbnm", 61)):
        x = inset * s
        for letter in row:
            draw.rounded_rectangle([x, y, x + 33 * s, y + 42 * s], 5 * s, fill="white")
            draw.text((x + 16.5 * s, y + 21 * s), letter, fill="black", font=font(18 * s), anchor="mm")
            x += 39 * s
        y += 54 * s
    draw.rounded_rectangle([97 * s, y, 290 * s, y + 42 * s], 5 * s, fill="white")
    draw.rounded_rectangle([3 * s, y, 91 * s, y + 42 * s], 5 * s, fill="#adb2bd")
    draw.rounded_rectangle([296 * s, y, 387 * s, y + 42 * s], 5 * s, fill="#adb2bd")


def shot(step, phone):
    image = Image.open(step["picture"]).convert("RGB")
    scale = 2 if phone else 1
    if step["keyboard"] and phone:
        keyboard(image, scale)
    if step.get("at"):
        x, y = (v * scale for v in step["at"])
        r = 17 * scale
        ImageDraw.Draw(image).ellipse([x - r, y - r, x + r, y + r], outline="#e0218a", width=3 * scale)
    return image


def main():
    file, key, out = sys.argv[1:4]
    result = json.load(open(file))[key]
    phone = result["device"] == "phone"
    size = (390, 844) if phone else (720, 450)
    per_row = 7 if phone else 3
    steps = result["steps"]
    if not steps:
        return
    rows = -(-len(steps) // per_row)
    cap = 46
    cols = min(len(steps), per_row)
    sheet = Image.new("RGB", (cols * (size[0] + 12), rows * (size[1] + cap + 10)), "#555")
    draw = ImageDraw.Draw(sheet)
    for i, step in enumerate(steps):
        x, y = (i % per_row) * (size[0] + 12), (i // per_row) * (size[1] + cap + 10)
        sheet.paste(shot(step, phone).resize(size, Image.LANCZOS), (x, y + cap))
        draw.text((x + 4, y + 3), f"{i + 1}. {step['kind']} {step['what']}"[:58], fill="white", font=font(13))
        facts = f"leaf {step['leaf']:.0%} kb {step['keyboard']:.0%}"
        if step["subject"] is not None:
            facts += f" subj {step['subject']:.0%}"
        if step.get("hit"):
            facts += " hit {}x{}".format(*step["hit"])
        if step.get("seen") is False:
            facts += " UNSEEN"
        if step.get("px"):
            facts += f" {step['px']}px/{step['turns']}"
        draw.text((x + 4, y + 23), facts, fill="#ffd", font=font(12))
    sheet.save(out)


if __name__ == "__main__":
    main()
