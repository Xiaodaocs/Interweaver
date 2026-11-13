# -*- coding: utf-8 -*-
"""
A 套 v2（第二轮优化）：音乐从 0 秒起完整保留前奏，104s 连续不剪；
画面做更完整的重定时去适配音乐结构（开场章节卡拉长压曲目前奏，其余锚点吸附节拍）。
"""
import numpy as np, os, json, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfx_lib import SR, DUR, NS, load_wav, write_wav, build_sfx

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
PROMO = os.path.normpath(os.path.join(ROOT, ".."))
SILENT = os.path.join(PROMO, "Interweaver-promo-silent.mp4")
FPS = 30

# knots = [(影片秒, 输出秒)] —— 显式给出，前奏段落在开场章节卡上
# v1（112.35BPM, T=0.534s）：0-16s 前奏 → 章节卡拉长到 15.6s；16s 跃升 → 演示起点；
#   94.5s 的 +4dB 跃升 → 影片"知识网页陈述"（94.55s），作为音乐的第二高潮落点。
KNOTS_V1 = [
    (0.0, 0.0), (13.0, 15.6), (14.2, 16.6), (31.8, 32.3), (35.8, 35.9), (38.8, 38.6),
    (42.3, 42.3), (48.0, 48.1), (54.0, 54.0), (58.6, 58.5), (63.95, 64.0), (68.4, 68.2),
    (78.0, 78.1), (86.45, 86.5), (94.55, 94.6), (102.0, 102.1), (DUR, DUR),
]
# v2（52.2BPM 半速）：0-13s 前奏/主歌 → 章节卡拉长到 15.0s；55.5-72s 灵魂分解段 →
#   黑场(64-67)与星海(68-77)天然落在分解段；86.45 绽放压主歌律动，102 落版余韵。
KNOTS_V2 = [
    (0.0, 0.0), (13.0, 15.0), (14.2, 15.9), (31.8, 32.3), (42.3, 42.2), (48.0, 48.0),
    (54.0, 54.2), (58.6, 58.6), (63.95, 63.9), (68.4, 68.2), (78.0, 77.9), (86.45, 86.4),
    (94.55, 94.6), (102.0, 102.1), (DUR, DUR),
]

TRACKS = {
    "v1": dict(knots=KNOTS_V1, out="A2-v1.wav", video="warped2-v1.mp4",
               final="Interweaver-promo-A1-vibe-filmfit.mp4",
               timbre="bright", fade_in=0.4, fade_out=2.6,
               note="前奏 0-16s 压开场章节卡（画面拉长 1.21x）；16s 跃升=演示起点；94.5s +4dB 跃升=知识网页陈述"),
    "v2": dict(knots=KNOTS_V2, out="A2-v2.wav", video="warped2-v2.mp4",
               final="Interweaver-promo-A2-slowmotion-filmfit.mp4",
               timbre="warm", fade_in=0.4, fade_out=2.8,
               note="前奏 0-13s 压章节卡（拉长 1.15x）；55.5-72s 分解段天然压黑场+星海；86.45 绽放压主歌律动"),
}

def make_remap(knots):
    def remap(t):
        for i in range(len(knots) - 1):
            (f0, o0), (f1, o1) = knots[i], knots[i + 1]
            if f0 <= t <= f1:
                return o0 + (t - f0) * (o1 - o0) / (f1 - f0)
        return t
    return remap

def warp_video(cfg):
    knots = cfg["knots"]
    segs = []
    for i in range(len(knots) - 1):
        (f0, o0), (f1, o1) = knots[i], knots[i + 1]
        fr0, fr1 = round(f0 * FPS), round(f1 * FPS)
        if fr1 <= fr0: continue
        n_src = fr1 - fr0
        d_dst = o1 - o0
        segs.append((fr0, fr1, d_dst * FPS / n_src, d_dst))
    parts, labels = [], []
    for i, (fr0, fr1, factor, _) in enumerate(segs):
        parts.append(f"[0:v]trim=start_frame={fr0}:end_frame={fr1},setpts=(PTS-STARTPTS)*{factor:.6f}[s{i}]")
        labels.append(f"[s{i}]")
    fc = ";".join(parts) + ";" + "".join(labels) + f"concat=n={len(segs)}:v=1:a=0,fps=30,format=yuv420p[out]"
    outp = os.path.join(WORK, cfg["video"])
    r = subprocess.run(["ffmpeg", "-y", "-i", SILENT, "-filter_complex", fc, "-map", "[out]",
                        "-c:v", "libx264", "-crf", "16", "-preset", "fast", "-an", outp],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("FFMPEG FAIL:", r.stderr[-800:]); sys.exit(1)
    return segs, sum(s[3] for s in segs), outp

def build_audio(cfg, remap):
    src = load_wav(os.path.join(WORK, cfg["ref"]))
    bed = src[0: NS].copy()          # ← 前奏完整保留：从 0 秒起
    if len(bed) < NS:
        bed = np.vstack([bed, np.zeros((NS - len(bed), 2), np.float32)])
    fi = np.ones(NS, np.float32); m = int(cfg["fade_in"] * SR)
    fi[:m] = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
    fo = np.ones(NS, np.float32); m = int(cfg["fade_out"] * SR)
    fo[-m:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(m) / m)
    bed *= (fi * fo)[:, None]
    rms = float(np.sqrt((bed ** 2).mean()))
    bed *= (10 ** (-18 / 20)) / max(rms, 1e-9) * 1.6
    sfx = build_sfx(remap=remap, timbre=cfg["timbre"])
    mix = bed + sfx
    peak = float(np.abs(mix).max()); target = 10 ** (-4.0 / 20)
    if peak > target: mix *= target / peak
    outp = os.path.join(WORK, cfg["out"])
    write_wav(outp, mix)
    return outp

def mux(cfg, vp, ap):
    outp = os.path.join(PROMO, cfg["final"])
    r = subprocess.run(["ffmpeg", "-y", "-i", vp, "-i", ap, "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", outp],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("MUX FAIL:", r.stderr[-500:]); sys.exit(1)
    return outp

def main():
    which = sys.argv[1:] or ["v1", "v2"]
    for k in which:
        cfg = TRACKS[k]
        cfg["ref"] = f"ref-{k}.wav"
        remap = make_remap(cfg["knots"])
        segs, total, vp = warp_video(cfg)
        factors = [s[2] for s in segs]
        print(f"\n===== {k}: 前奏完整保留 [0,{DUR}] =====")
        print(" knots:", " ".join(f"{f:.2f}->{o:.2f}" for f, o in cfg["knots"]))
        print(f" 分段={len(segs)} 变速比=[{min(factors):.3f},{max(factors):.3f}] 时长={total:.3f}s")
        ap = build_audio(cfg, remap)
        fp = mux(cfg, vp, ap)
        print(" 交付:", fp)

if __name__ == "__main__":
    main()
