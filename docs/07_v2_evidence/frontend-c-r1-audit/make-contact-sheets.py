from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path('docs/07_v2_evidence/frontend-c-r1-audit/artifacts')
font = ImageFont.load_default()


def sheet(name, paths, columns=2, thumb=(640, 400)):
    rows = (len(paths) + columns - 1) // columns
    canvas = Image.new('RGB', (columns * thumb[0], rows * (thumb[1] + 28)), '#d8dee9')
    draw = ImageDraw.Draw(canvas)
    for index, path in enumerate(paths):
        image = Image.open(path).convert('RGB')
        image.thumbnail(thumb)
        x = (index % columns) * thumb[0]
        y = (index // columns) * (thumb[1] + 28)
        px = x + (thumb[0] - image.width) // 2
        py = y + (thumb[1] - image.height) // 2
        canvas.paste(image, (px, py))
        draw.text((x + 8, y + thumb[1] + 8), f'{path.name} [{Image.open(path).size[0]}x{Image.open(path).size[1]}]', fill='#111827', font=font)
    canvas.save(root / name)


screenshots = root / 'screenshots'
sheet('contact-c-light-desktop.png', sorted(screenshots.glob('*-light-1280x800.png')))
sheet('contact-c-dark-desktop.png', sorted(screenshots.glob('*-dark-1280x800.png')))
sheet('contact-c-mobile.png', sorted(screenshots.glob('*-390x844.png')))
sheet('contact-viewpoints.png', sorted((root / 'viewpoints').glob('*.png')))
sheet('contact-rehearsal.png', sorted((root / 'rehearsal').glob('*.png')), columns=3, thumb=(420, 320))
