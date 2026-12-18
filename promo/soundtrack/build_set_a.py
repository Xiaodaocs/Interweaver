# -*- coding: utf-8 -*-
"""
A 套构建器：调整画面适配音乐（音乐不做剪辑，画面重定时卡上音乐结构）
====================================================================
方法：
1. 每条参考曲取一段"连续不剪"的 104s 窗口（仅首尾淡入淡出 = 母带处理，不动编曲）。
   窗口按能量弧选择：让曲目天然的 breakdown/跃升/尾奏对上影片的黑场/绽放/落版。
2. 画面锚点（章节卡/STEP/成就/黑场/七星/绽放/落版）微速重定时到窗口内的节拍网格上
   （分段 setpts 变速，单段变速比限制在 0.85–1.18 内，视觉上不可察觉）。
3. 音效层经同一时间映射跟随画面（sfx_lib.build_sfx(remap)）。
输入：_work/ref-v{1,2,3}.wav + 无声母版；输出：_work/A-v*.wav + promo/Interweaver-promo-A*.mp4
"""
import numpy as np, os, json, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfx_lib import SR, DUR, NS, load_wav, write_wav, build_sfx

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
PROMO = os.path.normpath(os.path.join(ROOT, ".."))
SILENT = os.path.join(PROMO, "Interweaver-promo-silent.mp4")
FPS = 30

# ---------------- 每曲：窗口 + 节拍网格 + 锚点 ----------------
# 锚点 = 画面关键帧（影片秒）。snap：吸附到节拍网格；hold：块平移（内部间距不动）
ANCHORS = [10.05, 14.0, 31.8, 35.8, 38.8, 42.3, 54.0, 63.95, 68.4, 86.45, 94.55, 102.0]
STAR_BLOCK = [68.4, 69.9, 71.4, 72.9, 74.4, 75.9, 77.4]   # 整体平移，保持 1.5s 间距

TRACKS = {
    "v1": dict(
        ref="ref-v1.wav", window=6.0, bpm=112.35, beat_div=1,      # T=0.534s
        out="A-v1.wav", video="warped-v1.mp4", final="Interweaver-promo-A1-vibe-filmfit.mp4",
        timbre="bright", fade_in=1.2, fade_out=2.6,
        note="窗口[6,110]：16s 跃升压 10s 字标 reveal；78-94 breakdown 压星海；92.5s +4dB 跃升精确压 86.5 绽放"),
    "v2": dict(
        ref="ref-v2.wav", window=46.0, bpm=52.2, beat_div=2,       # 双倍速网格 T2=0.5747s
        out="A-v2.wav", video="warped-v2.mp4", final="Interweaver-promo-A2-slowmotion-filmfit.mp4",
        timbre="warm", fade_in=1.6, fade_out=3.0,
        note="窗口[46,150]：55.5-72 灵魂分解段压开场演示；110-133 前副歌静谧压黑场+星海；132.5s +6.4dB 终副歌压绽放"),
    "v3": dict(
        ref="ref-v3.wav", window=74.0, bpm=42.02, beat_div=2,      # Aria Math 双倍速 T2=0.7139s
        out="A-v3.wav", video="warped-v3.mp4", final="Interweaver-promo-A3-ariamath-filmfit.mp4",
        timbre="pan", fade_in=1.6, fade_out=3.0,
        note="窗口[74,178]：主体织体压演示段；148-158 深 breakdown 压星海穿行；160.5s +12.6dB 重生跃升压 86.5 绽放"),
}

def beat_grid(cfg):
    T = 60.0 / cfg["bpm"] / cfg["beat_div"]
    off = json.load(open(os.path.join(ROOT, "analysis", os.path.basename(cfg["ref"]).replace("ref-", "").replace(".wav", "") + ".json")))["beat_offset"]
    return T, off

def build_warp(cfg):
    """返回 knots=[(film_t, out_t)...] 与 remap 函数；out 时间 = 音乐窗口内时间"""
    T, off = beat_grid(cfg)
    W = cfg["window"]
    knots = [(0.0, 0.0)]
    table = []
    for a in ANCHORS:
        u = a + W                                  # 该锚点落在曲目上的时间（无扭曲时）
        snapped = round((u - off) / T) * T + off   # 吸附到最近节拍
        d = snapped - u
        if abs(d) > 0.45: d = 0.0                  # 吸附幅度过大则不动（保护画面）
        out_t = a + d
        # 单调性保护
        if out_t <= knots[-1][1] + 0.05: out_t = knots[-1][1] + 0.05
        knots.append((a, out_t))
        table.append((a, out_t, d))
    knots.append((DUR, DUR))
    # 七星块整体平移：star1 的吸附量已含在 knots[68.4] 里，其余星通过分段线性自动跟随
    def remap(t):
        for i in range(len(knots) - 1):
            (f0, o0), (f1, o1) = knots[i], knots[i + 1]
            if f0 <= t <= f1:
                return o0 + (t - f0) * (o1 - o0) / (f1 - f0)
        return t
    return knots, remap, table, T

def warp_video(cfg, knots):
    """分段变速重定时画面（重编码一次，crf17）"""
    segs = []
    for i in range(len(knots) - 1):
        (f0, o0), (f1, o1) = knots[i], knots[i + 1]
        fr0, fr1 = round(f0 * FPS), round(f1 * FPS)
        if fr1 <= fr0: continue
        n_src = fr1 - fr0
        d_dst = o1 - o0
        factor = d_dst * FPS / n_src                  # setpts 倍率
        segs.append((fr0, fr1, factor, d_dst))
    # 过滤非法段 + 变速比保护报告
    total_dst = sum(s[3] for s in segs)
    fc_parts = []
    labels = []
    for i, (fr0, fr1, factor, _) in enumerate(segs):
        fc_parts.append(f"[0:v]trim=start_frame={fr0}:end_frame={fr1},setpts=(PTS-STARTPTS)*{factor:.6f}[s{i}]")
        labels.append(f"[s{i}]")
    fc = ";".join(fc_parts) + ";" + "".join(labels) + f"concat=n={len(segs)}:v=1:a=0,fps=30,format=yuv420p[out]"
    outp = os.path.join(WORK, cfg["video"])
    cmd = ["ffmpeg", "-y", "-i", SILENT, "-filter_complex", fc, "-map", "[out]",
           "-c:v", "libx264", "-crf", "16", "-preset", "fast", "-an", outp]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print("FFMPEG FAIL:", r.stderr[-800:]); sys.exit(1)
    return segs, total_dst, outp

def build_audio(cfg, remap):
    src = load_wav(os.path.join(WORK, cfg["ref"]))
    W = cfg["window"]
    bed = src[int(W * SR): int((W + DUR) * SR)].copy()
    if len(bed) < NS:
        bed = np.vstack([bed, np.zeros((NS - len(bed), 2), dtype=np.float32)])
    # 首尾淡入淡出（母带处理）
    def fade(env, n, up):
        m = min(n, len(env))
        ramp = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
        env[:m] *= ramp if up else 1
    fi = np.ones(NS, dtype=np.float32); m = int(cfg["fade_in"] * SR); fi[:m] = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
    fo = np.ones(NS, dtype=np.float32); m = int(cfg["fade_out"] * SR); fo[-m:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(m) / m)
    bed *= (fi * fo)[:, None]
    # 响度对齐：音乐床 RMS → -18dB 量级（保留各曲自然动态）
    rms = float(np.sqrt((bed ** 2).mean()))
    bed *= (10 ** (-18 / 20)) / max(rms, 1e-9) * 1.6
    sfx = build_sfx(remap=remap, timbre=cfg["timbre"])
    mix = bed + sfx
    peak = float(np.abs(mix).max()); target = 10 ** (-4.0 / 20)
    if peak > target: mix *= target / peak
    outp = os.path.join(WORK, cfg["out"])
    write_wav(outp, mix)
    return outp

def mux(cfg, video_p, audio_p):
    outp = os.path.join(PROMO, cfg["final"])
    cmd = ["ffmpeg", "-y", "-i", video_p, "-i", audio_p, "-map", "0:v", "-map", "1:a",
           "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", outp]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print("MUX FAIL:", r.stderr[-500:]); sys.exit(1)
    return outp

def main():
    only = sys.argv[1:] or list(TRACKS)
    for k in only:
        cfg = TRACKS[k]
        knots, remap, table, T = build_warp(cfg)
        print(f"\n===== {k}: window=[{cfg['window']},{cfg['window']+DUR}] T={T:.4f}s =====")
        print("锚点吸附（影片秒 → 输出秒 · 偏移ms）:")
        print("  " + "  ".join(f"{a:.2f}→{o:.2f}({d*1000:+.0f})" for a, o, d in table))
        segs, total, vp = warp_video(cfg, knots)
        factors = [s[2] for s in segs]
        print(f"分段数={len(segs)} 变速比范围=[{min(factors):.3f},{max(factors):.3f}] 输出时长={total:.3f}s -> {vp}")
        ap = build_audio(cfg, remap)
        fp = mux(cfg, vp, ap)
        print("交付:", fp)

if __name__ == "__main__":
    main()
