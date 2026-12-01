"""Generate app icons from the project's simple vector shapes (requires Pillow)."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent / 'public'
image = Image.new('RGB', (1024, 1024), '#145c45')
draw = ImageDraw.Draw(image)
draw.line([(400, 430), (400, 340)], fill='white', width=48)
draw.line([(624, 430), (624, 340)], fill='white', width=48)
draw.arc((400, 220, 624, 444), 180, 360, fill='white', width=48)
draw.polygon([(274, 416), (750, 416), (698, 770), (326, 770)], fill='white')
draw.line([(420, 580), (484, 644), (614, 514)], fill='#145c45', width=44, joint='curve')
for x, y in [(420, 580), (484, 644), (614, 514)]:
    draw.ellipse((x-22, y-22, x+22, y+22), fill='#145c45')
for name, size in [('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)]:
    image.resize((size, size), Image.Resampling.LANCZOS).save(root / name)
# Extra safe area for launchers that crop a maskable icon.
mask = Image.new('RGB', (1024, 1024), '#145c45')
mask.paste(image.resize((820, 820), Image.Resampling.LANCZOS), (102, 102))
mask.resize((512, 512), Image.Resampling.LANCZOS).save(root / 'icon-maskable.png')
