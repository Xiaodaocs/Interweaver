# -*- coding: utf-8 -*-
"""
A 套修订：保留 A2；A1/A3 改为"前奏放开头 + 改画面适配"，不做乐段截断。
====================================================================
要求对照：
- 前奏放开头：音乐从曲目 0s 连续播放（A1:A1 曲目 0→110.5s；A3:Aria Math 0→97.5s），无内部跳跃/裁剪。
- 改画面而不是裁曲子：画面按分段变速重定时，总时长随音乐窗口改变（A1 110.5s / A3 97.5s / A2 保持 104.0s）。
- One more thing 一定是安静部分：画面 64s（黑场）经映射落在曲中实测 breakdown 最低点
  （A1: 曲 78s breakdown 起点；A3: 曲 55s 安静段）。
- 网连接一瞬一定是高潮：画面 86.5s（全网绽放）映射到曲中能量跃升/全织体点
  （A1: 曲 92.9s +3.9dB 跃升；A3: 曲 80.0s 全织体平台起点）。
速度变化点全部落在黑场/绽放硬切上，视觉被转场掩盖。
"""
import numpy as np, os, json, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfx_lib import SR, load_wav, write_wav, build_sfx

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
PROMO = os.path.normpath(os.path.join(ROOT, ".."))
SILENT = os.path.join(PROMO, "Interweaver-promo-silent.mp4")
FPS = 30
CONTENT_DUR = 104.0

# knots: (画面内容秒 → 输出秒/音乐秒)；speed 变化点对齐画面硬切（64s 黑场、86.5s 绽放）
REVISED = {
    "v1": dict(
        ref="ref-v1.wav", out="A-v1.wav", video="warped-v1.mp4",
        final="Interweaver-promo-A1-vibe-filmfit.mp4", timbre="bright",
        knots=[(0.0, 0.0), (64.0, 77.96), (86.5, 94.51), (104.0, 112.14)],
        fade_in=0.25, fade_out=2.6,
        note="曲0→112.14s 连续：前奏0-16垫章节卡；曲78s breakdown=黑场；曲94.5s 跃升后满段=绽放；尾自然1.0x",
    ),
    "v3": dict(
        ref="ref-v3.wav", out="A-v3.wav", video="warped-v3.mp4",
        final="Interweaver-promo-A3-ariamath-filmfit.mp4", timbre="pan",
        knots=[(0.0, 0.0), (64.0, 52.11), (86.5, 79.96), (104.0, 97.45)],
        fade_in=0.9, fade_out=2.8,
        note="曲0→97.45s 连续：Aria Math 0-20s 前奏垫片头；曲52s 最深安静段=黑场；曲80s 全织体平台=绽放；尾自然1.0x",
    ),
}

def make_remap(knots):
    def remap(t):
        if t <= knots[0][0]: return knots[0][1]
        for i in range(len(knots) - 1):
            (f0, o0), (f1, o1) = knots[i], knots[i + 1]
            if f0 <= t <= f1:
                return o0 + (t - f0) * (o1 - o0) / (f1 - f0)
        return knots[-1][1]
    return remap

def warp_video(cfg):
    knots = cfg["knots"]
    segs, parts, labels = [], [], []
    for i in range(len(knots) - 1):
        (f0, o0), (f1, o1) = knots[i], knots[i + 1]
        fr0, fr1 = round(f0 * FPS), round(f1 * FPS)
        if fr1 <= fr0: continue
        n_src, d_dst = fr1 - fr0, o1 - o0
        factor = d_dst * FPS / n_src
        parts.append(f"[0:v]trim=start_frame={fr0}:end_frame={fr1},setpts=(PTS-STARTPTS)*{factor:.6f}[s{i}]")
        labels.append(f"[s{i}]")
        segs.append((f0, f1, o1 - o0, d_dst / (f1 - f0)))
    fc = ";".join(parts) + ";" + "".join(labels) + f"concat=n={len(parts)}:v=1:a=0,fps=30,format=yuv420p[out]"
    outp = os.path.join(WORK, cfg["video"])
    r = subprocess.run(["ffmpeg", "-y", "-i", SILENT, "-filter_complex", fc, "-map", "[out]",
                        "-c:v", "libx264", "-crf", "16", "-preset", "fast", "-an", outp],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("FFMPEG FAIL:", r.stderr[-800:]); sys.exit(1)
    return segs, outp

def build_audio(cfg):
    remap = make_remap(cfg["knots"])
    out_dur = cfg["knots"][-1][1]
    ns = int(out_dur * SR)
    src = load_wav(os.path.join(WORK, cfg["ref"]))
    bed = src[:ns].copy()
    if len(bed) < ns:
        bed = np.vstack([bed, np.zeros((ns - len(bed), 2), dtype=np.float32)])
    # 首尾淡入淡出（母带处理，不动编曲）
    env = np.ones(ns, dtype=np.float32)
    m = int(cfg["fade_in"] * SR); env[:m] = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
    m = int(cfg["fade_out"] * SR); env[-m:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(m) / m)
    bed *= env[:, None]
    rms = float(np.sqrt((bed ** 2).mean()))
    bed *= (10 ** (-18 / 20)) / max(rms, 1e-9) * 1.6
    sfx = build_sfx(remap=remap, timbre=cfg["timbre"], ns=ns)
    mix = bed + sfx
    peak = float(np.abs(mix).max()); target = 10 ** (-4.0 / 20)
    if peak > target: mix *= target / peak
    outp = os.path.join(WORK, cfg["out"])
    write_wav(outp, mix)
    # 关键点实测：黑场音乐电平 vs 绽放音乐电平
    def lv(t0, t1):
        s0, s1 = int(t0 * SR), int(t1 * SR)
        seg = bed[s0:s1]
        return 20 * np.log10(np.sqrt((seg ** 2).mean()) + 1e-9)
    blk_lo, blk_hi = remap(64.0), remap(67.0)
    blm = remap(86.5)
    print(f"  黑场段 音乐 {lv(blk_lo, blk_hi):.1f}dB @{blk_lo:.1f}s | 绽放点 音乐 {lv(blm, blm + 1.5):.1f}dB @{blm:.2f}s | 对比 {lv(blm, blm + 1.5) - lv(blk_lo, blk_hi):+.1f}dB")
    return outp, out_dur

def mux(cfg, video_p, audio_p):
    outp = os.path.join(PROMO, cfg["final"])
    r = subprocess.run(["ffmpeg", "-y", "-i", video_p, "-i", audio_p, "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", outp],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("MUX FAIL:", r.stderr[-500:]); sys.exit(1)
    return outp

def main():
    only = sys.argv[1:] or list(REVISED)
    for k in only:
        cfg = REVISED[k]
        print(f"===== 修订 {k}: {cfg['note']} =====")
        segs, vp = warp_video(cfg)
        print("  分段变速: " + "  ".join(f"{a:.0f}-{b:.0f}s×{sp:.3f}" for a, b, _, sp in segs))
        ap, out_dur = build_audio(cfg)
        fp = mux(cfg, vp, ap)
        print(f"  交付 {os.path.basename(fp)} | 时长 {out_dur:.2f}s")

if __name__ == "__main__":
    main()
