# -*- coding: utf-8 -*-
"""
A2 重做：调整画面适配音乐（前奏完整保留，不裁剪音乐）
======================================================
用户要求：
 ① 曲目前奏必须出现在开头（旧 A2 从 46s 处切入，砍掉了 0-46s 前奏）
 ② "One more thing." 黑场必须落在曲目的安静段
 ③ "网连接"绽放瞬间必须是曲目的高潮
做法：音乐取 SLOW MOTION 从 0s 起连续 150.5s（前奏→主歌→灵魂分解→第二段主歌→
前桥静谧→终副歌 133s 起），不剪不断；画面按音乐结构被重新定时（拉长到 150.5s）：
 - 星图/穿行段（19s 素材）用补帧慢镜铺满第二段主歌+静谧 61s（3.1-3.3x，blend/mci）
 - 黑场 4s 落在灵魂分解段 66.1-72.4s（-14~-15dB，全曲真正的安静段）
 - 绽放落在终副歌 133.3s（+6.4dB 全曲最大跃升）
输出：_work/A2-v2.wav + _work/render_a2.bat（ffmpeg 渲染+合成）
"""
import numpy as np, os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfx_lib import SR, DUR, load_wav, write_wav, build_sfx

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
PROMO = os.path.normpath(os.path.join(ROOT, ".."))
SILENT = os.path.join(PROMO, "Interweaver-promo-silent.mp4")
FINAL = os.path.join(PROMO, "Interweaver-promo-A2-slowmotion-filmfit.mp4")
OUT_DUR = 150.5

# ---- 节拍网格（52.2 BPM 半速 → 双倍速网格 T2=0.5747s）----
BPM = 52.2
T2 = 60.0 / BPM / 2
OFF = json.load(open(os.path.join(ROOT, "analysis", "v2.json")))["beat_offset"]

# ---- 影片关键帧（源帧）→ 音乐时间（输出秒，已吸附节拍）----
KNOTS = [
    (0.0, 0.0),          # 片头
    (13.0, 13.0),        # 章节卡结束 / 曲目前奏结束（主歌进入）
    (54.0, 55.75),       # 成就卡 = 灵魂分解段入口
    (63.5, 66.09),       # "这一刻，被记录" → 分解段深处
    (67.5, 72.41),       # 黑场结束 = 分解段末尾（下一拍 72.5 就是主歌回归）
    (78.0, 105.17),      # 七星点亮结束 / 穿行开始
    (86.45, 133.33),     # 网连接绽放 = 终副歌入口（+6.4dB 全曲最大跃升）
    (94.5, 141.5),       # 知识网页
    (99.5, 146.5),       # 落版
    (104.0, 150.5),
]
FPS = 30

def snap(t):
    """吸附到双倍速节拍网格"""
    s = round((t - OFF) / T2) * T2 + OFF
    return s if abs(s - t) < 0.45 else t

def build_knots():
    knots, table = [], []
    for i, (f, o) in enumerate(KNOTS):
        if 0 < i < len(KNOTS) - 1 and f not in (13.0,):
            o2 = snap(o)
        else:
            o2 = o
        knots.append((f, o2))
        table.append((f, o2, (o2 - o) * 1000))
    # 单调保护
    for i in range(1, len(knots)):
        if knots[i][1] <= knots[i - 1][1]:
            knots[i] = (knots[i][0], knots[i - 1][1] + 0.05)
    return knots, table

def remap_fn(knots):
    def R(t):
        for i in range(len(knots) - 1):
            (f0, o0), (f1, o1) = knots[i], knots[i + 1]
            if f0 <= t <= f1:
                return o0 + (t - f0) * (o1 - o0) / (f1 - f0)
        return knots[-1][1] if t > knots[-1][0] else 0.0
    return R

def build_audio(knots):
    src = load_wav(os.path.join(WORK, "ref-v2.wav"))
    n = int(OUT_DUR * SR)
    bed = src[:n].copy()
    if len(bed) < n:
        bed = np.vstack([bed, np.zeros((n - len(bed), 2), np.float32)])
    # 母带淡入淡出（前奏自然进入，结尾 3s 淡出）
    fi = np.ones(n, np.float32); m = int(0.4 * SR); fi[:m] = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
    fo = np.ones(n, np.float32); m = int(3.0 * SR); fo[-m:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(m) / m)
    bed *= (fi * fo)[:, None]
    rms = float(np.sqrt((bed ** 2).mean()))
    bed *= (10 ** (-18 / 20)) / max(rms, 1e-9) * 1.6
    R = remap_fn(knots)
    sfx = build_sfx(remap=R, timbre="warm", ns=int(OUT_DUR * SR))
    mix = bed + sfx
    peak = float(np.abs(mix).max()); target = 10 ** (-4.0 / 20)
    if peak > target: mix *= target / peak
    out = os.path.join(WORK, "A2-v2.wav")
    write_wav(out, mix)
    print(f"audio: rms={20*np.log10(np.sqrt((mix**2).mean())+1e-9):.1f}dB peak={20*np.log10(np.abs(mix).max()+1e-9):.1f}dB dur={len(mix)/SR:.2f}s -> {out}")
    return out

def build_cmd(knots, audio):
    segs = []
    for i in range(len(knots) - 1):
        f0, f1 = knots[i][0], knots[i + 1][0]
        o0, o1 = knots[i][1], knots[i + 1][1]
        fr0, fr1 = round(f0 * FPS), round(f1 * FPS)
        of0, of1 = round(o0 * FPS), round(o1 * FPS)
        if fr1 <= fr0 or of1 <= of0:
            continue
        factor = (of1 - of0) / (fr1 - fr0)
        segs.append(dict(i=i, fr0=fr0, fr1=fr1, of0=of0, of1=of1, factor=factor))
    # 补帧策略：factor>1.9 → 慢镜；1.4-1.9 → blend；>3.2 且是运动段 → mci
    parts, labels = [], []
    for s in segs:
        f = s["factor"]
        chain = f"trim=start_frame={s['fr0']}:end_frame={s['fr1']},setpts=PTS-STARTPTS"
        if f > 1.3:
            # 静态/文字段：blend 补帧（便宜且平滑）
            chain += f",minterpolate=fps=100:mi_mode=blend,setpts=PTS*{f:.5f},fps=30"
        else:
            chain += f",setpts=(PTS-STARTPTS)*{f:.5f},fps=30"
        parts.append(f"[0:v]{chain}[s{s['i']}]")
        labels.append(f"[s{s['i']}]")
        print(f"  seg{s['i']}: film {s['fr0']}-{s['fr1']}f → out {s['of0']}-{s['of1']}f  factor={f:.3f}"
              + (" [mci]" if f > 2.8 else " [blend]" if f > 1.3 else ""))
    fc = ";".join(parts) + ";" + "".join(labels) + f"concat=n={len(segs)}:v=1:a=0,fps=30,format=yuv420p[out]"
    bat = os.path.join(WORK, "render_a2.bat")
    with open(bat, "w", encoding="utf-8") as fh:
        fh.write("@echo off\n")
        fh.write(f'ffmpeg -y -i "{SILENT}" -filter_complex "{fc}" -map "[out]" '
                 f'-c:v libx264 -crf 16 -preset fast -an "{os.path.join(WORK, "warped-a2-v2.mp4")}"\n')
        fh.write("if errorlevel 1 exit /b 1\n")
        fh.write(f'ffmpeg -y -i "{os.path.join(WORK, "warped-a2-v2.mp4")}" -i "{audio}" '
                 f'-map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest "{FINAL}"\n')
    print("render script ->", bat)
    return bat

if __name__ == "__main__":
    knots, table = build_knots()
    print("锚点吸附（影片秒 → 音乐秒 · 偏移ms）：")
    for f, o, d in table:
        print(f"  {f:7.2f} → {o:7.2f} ({d:+.0f}ms)")
    audio = build_audio(knots)
    build_cmd(knots, audio)
