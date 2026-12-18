# -*- coding: utf-8 -*-
"""
四条参考曲深度分析 → promo/soundtrack/analysis/<key>.json
输入：promo/_work/ref-<key>.wav（44.1kHz 立体声，由 ffmpeg 解码）
输出指标：BPM/拍相位、0.5s RMS 能量弧、段落边界、频谱质心、12 音 chroma+调性估计、
kick/snare/hat 三带 onset 密度（供 B 套原创编曲提取风格参数；A 套用于选窗口与音乐锚点）
"""
import numpy as np, wave, os, json, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
OUT = os.path.join(ROOT, "analysis")
os.makedirs(OUT, exist_ok=True)

def load_mono(p, sr=22050):
    """重采样到 22.05k 单声道（分析用）"""
    w = wave.open(p, 'rb'); n, ch, s0 = w.getnframes(), w.getnchannels(), w.getframerate()
    x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768.0
    w.close()
    x = x.reshape(-1, ch).mean(axis=1)
    if s0 != sr:
        idx = np.arange(0, len(x), s0 / sr).astype(int)
        x = x[idx[: int(len(x) * sr / s0)]]
    return x, sr

def onset_env(x, sr, hop=256, nfft=1024):
    """谱通量 onset 包络"""
    win = np.hanning(nfft).astype(np.float32)
    nf = (len(x) - nfft) // hop + 1
    frames = np.lib.stride_tricks.as_strided(x, (nf, nfft), (x.strides[0] * hop, x.strides[0])).copy()
    frames *= win
    S = np.abs(np.fft.rfft(frames, axis=1))
    flux = np.maximum(0, S[1:] - S[:-1]).sum(axis=1)
    flux -= flux.mean(); flux = np.maximum(flux, 0)
    return flux, hop / sr

def tempo_est(env, dt):
    """onset 包络自相关估计 BPM + 相位"""
    ac = np.correlate(env, env, 'full')[len(env) - 1:]
    lo, hi = int(60 / 200 / dt), int(60 / 40 / dt)   # 40..200 BPM
    seg = ac[lo:hi]
    best = lo + int(np.argmax(seg))
    bpm = 60.0 / (best * dt)
    # 半速/倍速检查：若倍速处相关接近，取音乐上更可能的值
    cands = [(bpm, seg[best - lo])]
    if best % 2 == 0 and best // 2 >= lo:
        cands.append((bpm / 2, ac[best // 2]))
    if lo <= best * 2 <= hi:
        cands.append((bpm * 2, ac[min(best * 2, len(ac) - 1)]))
    # 相位：onset 峰与网格的最大重合
    T = 60.0 / bpm
    dur = len(env) * dt
    nbeat = int(dur / T)
    offs = np.linspace(0, T, 40, endpoint=False)
    best_off, best_sc = 0, -1
    te = np.arange(len(env)) * dt
    for off in offs:
        sc = 0.0
        for b in range(0, nbeat, 4):
            i = int((off + b * T) / dt)
            if i < len(env): sc += env[i]
        if sc > best_sc: best_sc, best_off = sc, off
    return bpm, float(best_off), [(round(b, 2), round(float(s), 1)) for b, s in cands]

def rms_curve(x, sr, win_s=0.5):
    w = int(win_s * sr)
    n = len(x) // w
    e = np.sqrt((x[: n * w].reshape(n, w) ** 2).mean(axis=1))
    db = 20 * np.log10(e + 1e-9)
    return db

def sections(db, win_s=0.5, smooth=8):
    """能量弧分段：平滑后找显著变化点"""
    k = np.ones(smooth) / smooth
    s = np.convolve(db, k, 'same')
    d = np.diff(s)
    pts = [0.0]
    i = 4
    while i < len(d) - 4:
        if abs(d[i]) > 0.55 and abs(d[i]) >= np.abs(d[max(0, i-3): i+4]).max():
            pts.append(round(i * win_s, 1)); i += 8
        else:
            i += 1
    pts.append(round(len(db) * win_s, 1))
    return pts, [round(float(v), 2) for v in s]

def spectral(x, sr):
    nfft = 8192; hop = 4096
    win = np.hanning(nfft).astype(np.float32)
    nf = (len(x) - nfft) // hop + 1
    fr = np.lib.stride_tricks.as_strided(x, (nf, nfft), (x.strides[0] * hop, x.strides[0])).copy() * win
    S = np.abs(np.fft.rfft(fr, axis=1))
    freqs = np.fft.rfftfreq(nfft, 1 / sr)
    cent = float((S * freqs).sum() / S.sum())
    # chroma
    chroma = np.zeros(12)
    for i, f in enumerate(freqs):
        if 55 <= f <= 4000:
            pc = int(round(12 * np.log2(f / 440.0))) % 12
            chroma[pc] += S[:, i].sum()
    chroma /= chroma.sum() + 1e-9
    # Krumhansl-Schmuckler
    maj = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
    minr = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
    names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    best = ('?', -2)
    for r in range(12):
        cm = np.corrcoef(np.roll(maj, r), chroma)[0, 1]
        cn = np.corrcoef(np.roll(minr, r), chroma)[0, 1]
        if cm > best[1]: best = (names[r], float(cm))
        if cn > best[1]: best = (names[r] + 'm', float(cn))
    return cent, [round(float(c), 3) for c in chroma], best

def drum_bands(x, sr, bpm):
    """kick 40-120Hz / snare 180-400+2-5k / hat >6.5k 的 onset 密度"""
    nfft = 4096; hop = 512
    win = np.hanning(nfft).astype(np.float32)
    nf = (len(x) - nfft) // hop + 1
    fr = np.lib.stride_tricks.as_strided(x, (nf, nfft), (x.strides[0] * hop, x.strides[0])).copy() * win
    S = np.abs(np.fft.rfft(fr, axis=1))
    freqs = np.fft.rfftfreq(nfft, 1 / sr)
    def band_env(lo, hi):
        m = (freqs >= lo) & (freqs < hi)
        e = S[:, m].sum(axis=1)
        f = np.maximum(0, np.diff(e))
        return f
    dt = hop / sr
    res = {}
    for name, (lo, hi) in dict(kick=(40, 120), snare=(180, 400), hat=(6500, 10500)).items():
        e = band_env(lo, hi)
        e = e / (e.max() + 1e-9)
        thr = 0.18
        ons = []
        i = 1
        refr = int(0.09 / dt)
        while i < len(e) - 1:
            if e[i] > thr and e[i] >= e[i - 1] and e[i] >= e[i + 1]:
                ons.append(i * dt); i += refr
            else:
                i += 1
        res[name] = dict(count=len(ons), per_min=round(len(ons) / (len(x) / sr) * 60, 1),
                         first=[round(t, 2) for t in ons[:12]])
    return res

def main(key):
    p = os.path.join(WORK, f"ref-{key}.wav")
    x, sr = load_mono(p)
    dur = len(x) / sr
    env, dt = onset_env(x, sr)
    bpm, off, cands = tempo_est(env, dt)
    db = rms_curve(x, sr)
    pts, smooth = sections(db)
    cent, chroma, keyest = spectral(x[::2], sr // 2 if sr > 11025 else sr)
    drums = drum_bands(x, sr, bpm)
    out = dict(track=key, duration=round(dur, 2), bpm=round(bpm, 2), beat_offset=round(off, 3),
               bpm_candidates=cands, centroid_hz=round(cent, 0), chroma=chroma, key_est=keyest,
               section_bounds=pts, energy_smooth=smooth, drums=drums)
    with open(os.path.join(OUT, f"{key}.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"[{key}] dur={dur:.1f}s bpm={bpm:.1f} key={key[0] and out['key_est'][0]}({out['key_est'][1]:.2f}) "
          f"cent={cent:.0f}Hz sections={pts[:14]}")
    print(f"   drums: kick={drums['kick']['per_min']}/min snare={drums['snare']['per_min']}/min hat={drums['hat']['per_min']}/min")
    print(f"   bpm_cands={cands}")

if __name__ == "__main__":
    for k in sys.argv[1:]:
        main(k)
