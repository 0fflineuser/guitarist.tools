"""
Offline training & INT8 weight exporter for guitarist.tools Zero-Shot Tab Glyph CNN.
- Trains a compact 10,264-parameter ConvNet (1->12->24->24->16) strictly on synthetic
  multi-font renderings (ZERO copyrighted PDF pixels!) with staff-line stubs, rotation,
  blur, contrast, and noise augmentations.
- Fuses BatchNorm into Conv2d weights, quantizes to INT8 per-layer, and emits
  `src/audio/tabImport/tabGlyphWeights.ts` (~14 KB total, zero runtime dependencies).
"""
from __future__ import annotations

import base64
import random
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
from PIL import Image, ImageDraw, ImageFilter, ImageFont

CLASSES = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "(", ")", "X", "/", "\\", "noise"]
IMG_H, IMG_W = 28, 20

SYNTH_FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Narrow.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/System/Library/Fonts/Times.ttc",
    "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
    "/System/Library/Fonts/Supplemental/Georgia.ttf",
    "/System/Library/Fonts/Supplemental/Verdana Bold.ttf",
    "/System/Library/Fonts/Supplemental/Trebuchet MS Bold.ttf",
    "/System/Library/Fonts/Supplemental/Courier New Bold.ttf",
    "/System/Library/Fonts/Supplemental/Tahoma Bold.ttf",
]


def crop_to_tensor28x20(patch: np.ndarray) -> np.ndarray:
    ys, xs = np.where(patch > 0.22)
    if len(xs) == 0:
        return np.zeros((IMG_H, IMG_W), dtype=np.float32)
    crop = (patch[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1] * 255.0).clip(0, 255).astype(np.uint8)
    h, w = crop.shape
    scale = min((IMG_W - 2) / max(1, w), (IMG_H - 2) / max(1, h))
    nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    pil = Image.fromarray(crop, mode="L").resize((nw, nh), Image.Resampling.BILINEAR)
    canvas = np.zeros((IMG_H, IMG_W), dtype=np.float32)
    y0, x0 = (IMG_H - nh) // 2, (IMG_W - nw) // 2
    canvas[y0 : y0 + nh, x0 : x0 + nw] = np.asarray(pil, dtype=np.float32) / 255.0
    return canvas


class CompactTabGlyphNet(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.c1 = nn.Conv2d(1, 12, 3, padding=1)
        self.b1 = nn.BatchNorm2d(12)
        self.c2 = nn.Conv2d(12, 24, 3, padding=1)
        self.b2 = nn.BatchNorm2d(24)
        self.c3 = nn.Conv2d(24, 24, 3, padding=1)
        self.b3 = nn.BatchNorm2d(24)
        self.pool = nn.MaxPool2d(2)
        self.relu = nn.ReLU(inplace=True)
        self.drop = nn.Dropout(0.12)
        self.fc = nn.Linear(24 * 3 * 2, len(CLASSES))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.pool(self.relu(self.b1(self.c1(x))))
        x = self.pool(self.relu(self.b2(self.c2(x))))
        x = self.pool(self.relu(self.b3(self.c3(x))))
        x = torch.flatten(x, 1)
        return self.fc(self.drop(x))


def fuse_conv_bn(conv: nn.Conv2d, bn: nn.BatchNorm2d) -> tuple[np.ndarray, np.ndarray]:
    w = conv.weight.detach().cpu().numpy()
    b = conv.bias.detach().cpu().numpy() if conv.bias is not None else np.zeros(w.shape[0], dtype=np.float32)
    gamma = bn.weight.detach().cpu().numpy()
    beta = bn.bias.detach().cpu().numpy()
    mean = bn.running_mean.detach().cpu().numpy()
    var = bn.running_var.detach().cpu().numpy()
    scale = gamma / np.sqrt(var + bn.eps)
    fused_w = w * scale[:, None, None, None]
    fused_b = (b - mean) * scale + beta
    return fused_w.astype(np.float32), fused_b.astype(np.float32)


def quantize_int8(arr: np.ndarray) -> tuple[str, float]:
    max_abs = float(np.max(np.abs(arr)))
    scale = max(max_abs / 127.0, 1e-8)
    q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8)
    b64 = base64.b64encode(q.tobytes()).decode("ascii")
    return b64, round(scale, 8)


def generate_dataset(samples_per_class: int = 420) -> tuple[np.ndarray, np.ndarray]:
    rng = random.Random(2026)
    fonts: list[ImageFont.FreeTypeFont] = []
    for p in SYNTH_FONTS:
        if Path(p).exists():
            for sz in (18, 22, 26, 30, 34):
                try:
                    fonts.append(ImageFont.truetype(p, sz))
                except Exception:
                    pass
    xs_list, ys_list = [], []
    for cls_idx, ch in enumerate(CLASSES):
        for _ in range(samples_per_class):
            if ch == "noise":
                arr = np.zeros((40, 40), dtype=np.float32)
                kind = rng.randint(0, 4)
                if kind == 0:
                    y = rng.randint(15, 25)
                    arr[y : y + rng.randint(1, 3), 5:35] = rng.uniform(0.5, 1.0)
                elif kind == 1:
                    for dx in range(-12, 13):
                        dy = int(round(0.04 * dx * dx))
                        arr[10 + dy : 12 + dy, 20 + dx] = 0.85
                elif kind == 2:
                    r = rng.randint(2, 4)
                    arr[18 : 18 + r, 18 : 18 + r] = 0.9
                elif kind == 3:
                    arr[6:34, 19:21] = rng.uniform(0.4, 0.8)
                else:
                    for dx in range(26):
                        dy = int(round(3.0 * np.sin(dx * 0.7)))
                        arr[18 + dy : 20 + dy, 7 + dx] = 0.85
                tensor = crop_to_tensor28x20(arr)
            else:
                font = rng.choice(fonts)
                im = Image.new("L", (64, 64), 255)
                ImageDraw.Draw(im).text((14, 10), ch, fill=0, font=font)
                if rng.random() < 0.45:
                    im = im.rotate(rng.uniform(-4.0, 4.0), fillcolor=255, resample=Image.Resampling.BILINEAR)
                if rng.random() < 0.40:
                    im = im.filter(ImageFilter.GaussianBlur(radius=rng.uniform(0.3, 0.85)))
                inv = (255.0 - np.asarray(im, dtype=np.float32)) / 255.0
                inv = np.power(inv.clip(0, 1), rng.uniform(0.65, 1.45))
                if rng.random() < 0.35:
                    ys, xs = np.where(inv > 0.25)
                    if len(ys) > 0:
                        yc = max(1, min(62, int((ys.min() + ys.max()) // 2) + rng.randint(-2, 2)))
                        stub = rng.uniform(0.25, 0.55)
                        inv[yc - 1 : yc + 1, max(0, xs.min() - 3) : xs.min() + 1] = np.maximum(
                            inv[yc - 1 : yc + 1, max(0, xs.min() - 3) : xs.min() + 1], stub
                        )
                        inv[yc - 1 : yc + 1, xs.max() : min(64, xs.max() + 4)] = np.maximum(
                            inv[yc - 1 : yc + 1, xs.max() : min(64, xs.max() + 4)], stub
                        )
                tensor = crop_to_tensor28x20(inv)
                if rng.random() < 0.40:
                    tensor = np.roll(tensor, rng.randint(-1, 1), axis=0)
                    tensor = np.roll(tensor, rng.randint(-1, 1), axis=1)
            xs_list.append(tensor)
            ys_list.append(cls_idx)
    return np.stack(xs_list, axis=0)[:, None, :, :].astype(np.float32), np.array(ys_list, dtype=np.int64)


def main() -> None:
    torch.manual_seed(2026)
    X, y = generate_dataset(420)
    perm = np.random.default_rng(2026).permutation(len(X))
    X, y = X[perm], y[perm]
    split = int(len(X) * 0.92)
    X_tr, y_tr, X_val, y_val = X[:split], y[:split], X[split:], y[split:]

    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    model = CompactTabGlyphNet().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=20)
    loss_fn = nn.CrossEntropyLoss()

    X_t, y_t = torch.from_numpy(X_tr).to(device), torch.from_numpy(y_tr).to(device)
    model.train()
    for _ in range(20):
        idx = torch.randperm(len(X_t), device=device)
        for i in range(0, len(X_t), 128):
            bi = idx[i : i + 128]
            opt.zero_grad()
            loss = loss_fn(model(X_t[bi]), y_t[bi])
            loss.backward()
            opt.step()
        sched.step()

    model.eval().to("cpu")
    with torch.no_grad():
        val_pred = model(torch.from_numpy(X_val)).argmax(dim=1).numpy()
    val_acc = float(np.mean(val_pred == y_val)) * 100.0

    w1, b1 = fuse_conv_bn(model.c1, model.b1)
    w2, b2 = fuse_conv_bn(model.c2, model.b2)
    w3, b3 = fuse_conv_bn(model.c3, model.b3)
    wf = model.fc.weight.detach().cpu().numpy().astype(np.float32)
    bf = model.fc.bias.detach().cpu().numpy().astype(np.float32)

    q_layers = {
        "w1": quantize_int8(w1),
        "b1": quantize_int8(b1),
        "w2": quantize_int8(w2),
        "b2": quantize_int8(b2),
        "w3": quantize_int8(w3),
        "b3": quantize_int8(b3),
        "wf": quantize_int8(wf),
        "bf": quantize_int8(bf),
    }

    out_path = Path("src/audio/tabImport/tabGlyphWeights.ts")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "/* Auto-generated by scripts/train-tab-glyph-cnn.py — INT8 fused zero-shot tab glyph CNN weights (~10 KB). */",
        "",
        "export interface QuantizedTensor {",
        "  readonly b64: string;",
        "  readonly scale: number;",
        "}",
        "",
        f"export const TAB_GLYPH_CLASSES = {CLASSES!r} as const;",
        "export const TAB_GLYPH_INPUT_H = 28;",
        "export const TAB_GLYPH_INPUT_W = 20;",
        "",
        "export const TAB_GLYPH_WEIGHTS: Record<'w1' | 'b1' | 'w2' | 'b2' | 'w3' | 'b3' | 'wf' | 'bf', QuantizedTensor> = {",
    ]
    for name, (b64, scale) in q_layers.items():
        lines.append(f"  {name}: {{ scale: {scale}, b64: '{b64}' }},")
    lines.append("};")
    lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")
    total_params = sum(a.size for a in (w1, b1, w2, b2, w3, b3, wf, bf))
    print(f"Exported {out_path} ({total_params:,} params, {out_path.stat().st_size:,} bytes TS, val_acc={val_acc:.2f}%)")


if __name__ == "__main__":
    main()
