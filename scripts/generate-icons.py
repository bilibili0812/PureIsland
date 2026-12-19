"""
程式化產生 PureIsland 高質感純白極簡靈動島幾何應用程式圖示：
- build/icon.ico（內含 16 / 24 / 32 / 48 / 64 / 128 / 256 px 多尺寸 Windows 圖示）
- resources/icon.png（256x256 高解析度 PNG）
- resources/tray-icon.png（32x32 系統匣清晰圖示）
- resources/drag-icon.png（48x48 原生拖曳預設圖示）
"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = PROJECT_ROOT / "build"
RES_DIR = PROJECT_ROOT / "resources"


def draw_pure_island_master(size: int = 1024) -> Image.Image:
    """以 1024px 超採樣繪製圓潤純白極簡靈動島幾何標誌"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # 1. 外層柔和環境陰影
    shadow_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow_layer)
    pad = int(size * 0.085)
    radius = int(size * 0.235)
    sd.rounded_rectangle(
        [pad, pad + int(size * 0.02), size - pad, size - pad + int(size * 0.02)],
        radius=radius,
        fill=(15, 23, 42, 62),
    )
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=int(size * 0.032)))
    img = Image.alpha_composite(img, shadow_layer)

    # 2. 主體純白透亮圓角方塊（漸層模擬純白霧面毛玻璃質感）
    card = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    top_rgb = (255, 255, 255)
    bot_rgb = (238, 243, 250)
    for y in range(pad, size - pad + 1):
        t = (y - pad) / max(1, (size - 2 * pad))
        r = int(round(top_rgb[0] + (bot_rgb[0] - top_rgb[0]) * t))
        g = int(round(top_rgb[1] + (bot_rgb[1] - top_rgb[1]) * t))
        b = int(round(top_rgb[2] + (bot_rgb[2] - top_rgb[2]) * t))
        gd.line([(pad, y), (size - pad, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=255)
    card.paste(grad, (0, 0), mask)

    # 細緻描邊與頂部微高光
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        outline=(15, 23, 42, 34),
        width=max(2, int(size * 0.012)),
    )
    cd.rounded_rectangle(
        [pad + int(size * 0.012), pad + int(size * 0.012), size - pad - int(size * 0.012), size - pad - int(size * 0.012)],
        radius=radius - int(size * 0.012),
        outline=(255, 255, 255, 225),
        width=max(2, int(size * 0.01)),
    )
    img = Image.alpha_composite(img, card)

    # 3. 畫面頂端中央的深墨曜石靈動島膠囊（象徵極簡常駐靈動島＋聲波律動）
    draw = ImageDraw.Draw(img)
    pill_w = int(size * 0.62)
    pill_h = int(size * 0.22)
    pill_x1 = (size - pill_w) // 2
    pill_y1 = int(size * 0.26)
    pill_x2 = pill_x1 + pill_w
    pill_y2 = pill_y1 + pill_h
    draw.rounded_rectangle(
        [pill_x1, pill_y1, pill_x2, pill_y2],
        radius=pill_h // 2,
        fill=(15, 23, 42, 255),
    )

    # 膠囊左側微型天藍光點（象徵即時狀態感應）
    dot_r = int(size * 0.044)
    dot_cx = pill_x1 + int(pill_h * 0.52)
    dot_cy = (pill_y1 + pill_y2) // 2
    draw.ellipse(
        [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
        fill=(56, 189, 248, 255),
    )

    # 膠囊右側純白極簡 4 條微頻譜律動條
    bar_heights = [0.36, 0.66, 0.48, 0.28]
    bar_w = int(size * 0.026)
    bar_gap = int(size * 0.022)
    total_bars_w = len(bar_heights) * bar_w + (len(bar_heights) - 1) * bar_gap
    bar_start_x = pill_x2 - int(pill_h * 0.48) - total_bars_w
    for idx, ratio in enumerate(bar_heights):
        bh = int(pill_h * ratio)
        bx1 = bar_start_x + idx * (bar_w + bar_gap)
        by1 = dot_cy - bh // 2
        draw.rounded_rectangle(
            [bx1, by1, bx1 + bar_w, by1 + bh],
            radius=bar_w // 2,
            fill=(248, 250, 252, 245),
        )

    # 4. 下方極簡柔和展開卡片層次剪影（傳達多功能操作中樞感）
    sub_w = int(size * 0.54)
    sub_h = int(size * 0.20)
    sub_x1 = (size - sub_w) // 2
    sub_y1 = int(size * 0.56)
    draw.rounded_rectangle(
        [sub_x1, sub_y1, sub_x1 + sub_w, sub_y1 + sub_h],
        radius=int(size * 0.075),
        fill=(255, 255, 255, 235),
        outline=(15, 23, 42, 32),
        width=max(2, int(size * 0.01)),
    )
    # 卡片內部極簡兩段進度線條
    line_h = int(size * 0.032)
    line_y1 = sub_y1 + int(sub_h * 0.30)
    line_y2 = sub_y1 + int(sub_h * 0.62)
    draw.rounded_rectangle(
        [sub_x1 + int(sub_w * 0.12), line_y1, sub_x1 + int(sub_w * 0.58), line_y1 + line_h],
        radius=line_h // 2,
        fill=(15, 23, 42, 210),
    )
    draw.rounded_rectangle(
        [sub_x1 + int(sub_w * 0.12), line_y2, sub_x1 + int(sub_w * 0.86), line_y2 + int(line_h * 0.72)],
        radius=line_h // 2,
        fill=(148, 163, 184, 155),
    )

    return img


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    RES_DIR.mkdir(parents=True, exist_ok=True)

    master = draw_pure_island_master(1024)

    # 匯出多尺寸 Windows ICO（16 / 24 / 32 / 48 / 64 / 128 / 256 px）
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    ico_path = BUILD_DIR / "icon.ico"
    master.save(ico_path, format="ICO", sizes=ico_sizes)

    # 同步輸出高品質 PNG 資產供應用、系統匣與拖曳圖示使用
    master.resize((256, 256), Image.Resampling.LANCZOS).save(RES_DIR / "icon.png", format="PNG")
    master.resize((32, 32), Image.Resampling.LANCZOS).save(RES_DIR / "tray-icon.png", format="PNG")
    master.resize((48, 48), Image.Resampling.LANCZOS).save(RES_DIR / "drag-icon.png", format="PNG")

    print(f"[圖示產生完成] {ico_path}（{ico_path.stat().st_size} 位元組，含 7 組解析度）")
    print(f"[圖示產生完成] {RES_DIR / 'icon.png'}、tray-icon.png、drag-icon.png")


if __name__ == "__main__":
    main()
