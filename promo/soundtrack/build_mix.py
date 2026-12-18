# -*- coding: utf-8 -*-
"""
Interweaver 宣传片三版配乐构建器
================================
输入：promo/_work/st-v1|v2|v3.wav（44.1kHz 立体声参考曲目）
输出：promo/_work/mix-v1|v2|v3.wav（104.0s 配乐+音效混音）

设计原则（详见 promo/SOUNDTRACK.md）：
- 每版用对应参考曲目的真实音频做"多段剪辑"：不同影片段落取用曲目中
  能量/织体匹配的不同乐段，交叉淡接；黑场段整体闪避（duck）制造留白。
- 音效层全部由代码合成（零素材），与产品自身声音 DNA 对齐：
  成就音 = app/src/sfx.js 的 achWeave 三音（523.25/783.99/1046.5 Hz）。
- 确定性：固定种子，无随机漂移。
"""
import numpy as np, wave, os, sys

SR = 44100
DUR = 104.0
NS = int(DUR * SR)
WORK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_work")

rng = np.random.default_rng(13579)

def load_wav(p):
    w = wave.open(p, 'rb')
    n, ch = w.getnframes(), w.getnchannels()
    x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768.0
    w.close()
    return x.reshape(-1, ch)

def write_wav(p, x):
    x = np.clip(x, -1, 1)
    w = wave.open(p, 'wb')
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((x * 32767).astype(np.int16).tobytes())
    w.close()

# ---------------- 音乐床 ----------------
def build_bed(src, segments, duck_depth):
    """segments: (dst_t0, dst_t1, src_t0, fade_in, fade_out) —— 重叠区自动形成等幅交叉淡接"""
    bed = np.zeros((NS, 2), dtype=np.float32)
    for (d0, d1, s0, fi, fo) in segments:
        n0, n1 = int(d0 * SR), min(NS, int(d1 * SR))
        n = n1 - n0
        if n <= 0: continue
        ss0 = int(s0 * SR)
        seg = np.zeros((n, 2), dtype=np.float32)
        avail = src[ss0:ss0 + n]
        seg[:len(avail)] = avail
        env = np.ones(n, dtype=np.float32)
        nf = int(fi * SR)
        if nf > 0:
            m = min(nf, n)
            env[:m] = 0.5 - 0.5 * np.cos(np.pi * np.arange(m) / m)
        nf2 = int(fo * SR)
        if nf2 > 0:
            m = min(nf2, n)
            env[n - m:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(m) / m)
        bed[n0:n1] += seg * env[:, None]
    # 黑场闪避：63.6 → 64.3 压到 duck_depth，66.9 → 67.7 恢复
    env = np.ones(NS, dtype=np.float32)
    t = np.arange(NS) / SR
    d0, d1, d2, d3 = 63.6, 64.3, 66.9, 67.7
    m = (t >= d0) & (t < d1); env[m] = 1 - (1 - duck_depth) * (t[m] - d0) / (d1 - d0)
    m = (t >= d1) & (t < d2); env[m] = duck_depth
    m = (t >= d2) & (t < d3); env[m] = duck_depth + (1 - duck_depth) * (t[m] - d2) / (d3 - d2)
    return bed * env[:, None]

# ---------------- 合成音效 ----------------
class SfxBus:
    def __init__(self):
        self.buf = np.zeros((NS, 2), dtype=np.float32)
    def add(self, t, dur, fn, vol, pan=0.0):
        s0 = int(t * SR); s1 = min(NS, int((t + dur) * SR))
        if s1 <= s0: return
        tt = np.arange(s1 - s0) / SR
        v = fn(tt).astype(np.float32) * vol
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        self.buf[s0:s1, 0] += v * gl
        self.buf[s0:s1, 1] += v * gr

def mk_tick(bus, t, vol=0.10):
    bus.add(t, 0.05, lambda x: np.sin(2 * np.pi * 1900 * x) * np.exp(-x * 120), vol, (rng.random() - 0.5) * 0.3)

def mk_chime(bus, t, f, vol=0.2, dur=1.1, pan=None):
    pan = (rng.random() - 0.5) * 0.6 if pan is None else pan
    def fn(x):
        env = np.exp(-x * 3.2) * np.minimum(1, x / 0.006)
        return (np.sin(2 * np.pi * f * x) + 0.16 * np.sin(2 * np.pi * f * 2.76 * x)) * env
    bus.add(t, dur, fn, vol, pan)

def mk_pluck(bus, t, f, vol=0.2, dur=0.7, pan=0.0):
    def fn(x):
        env = np.exp(-x * 6.5) * np.minimum(1, x / 0.004)
        return (0.62 * np.sin(2 * np.pi * f * x) + 0.28 * np.sin(2 * np.pi * f * 2 * x) + 0.1 * np.sin(2 * np.pi * f * 3.01 * x)) * env
    bus.add(t, dur, fn, vol, pan)

def mk_ach_weave(bus, t, vol=0.3):
    """产品成就音：achWeave 三音 C5 → G5 → C6"""
    for i, f in enumerate([523.25, 783.99, 1046.5]):
        mk_chime(bus, t + i * 0.09, f, vol * (1 - i * 0.12), dur=1.3)

def mk_whoosh(bus, t, dur=0.6, vol=0.15, up=True):
    n = int(dur * SR)
    noise = rng.standard_normal(n).astype(np.float32)
    # 一阶低通扫频
    u = np.arange(n) / n
    cut = (0.02 + 0.35 * u ** 2) if up else (0.37 - 0.35 * u ** 2)
    out = np.zeros(n, dtype=np.float32); lp = 0.0
    # 向量化近似：用指数滑动平均实现时变系数较繁琐，直接循环（n 很小）
    for i in range(n):
        lp += cut[i] * (noise[i] - lp)
        out[i] = lp
    env = np.sin(np.pi * np.minimum(1, u)) ** 1.2
    out = out * env
    bus_buf_add(bus, t, out, vol)

def bus_buf_add(bus, t, mono, vol, pan=0.0):
    s0 = int(t * SR); n = len(mono)
    s1 = min(NS, s0 + n)
    v = mono[:s1 - s0] * vol
    gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    bus.buf[s0:s1, 0] += v * gl
    bus.buf[s0:s1, 1] += v * gr

def mk_impact(bus, t, vol=0.5):
    def fn(x):
        env = np.exp(-x * 9)
        f = 150 * np.exp(-x * 18) + 46
        ph = 2 * np.pi * np.cumsum(f) / SR
        return np.sin(ph) * env
    bus.add(t, 0.5, fn, vol, 0)
    n = int(0.18 * SR); noise = rng.standard_normal(n).astype(np.float32)
    lp = np.zeros(n); acc = 0.0
    for i in range(n):
        acc += 0.09 * (noise[i] - acc); lp[i] = acc
    lp *= np.exp(-np.arange(n) / SR * 26)
    bus_buf_add(bus, t, lp, vol * 0.55)

def mk_boom(bus, t, vol=0.55):
    def fn(x):
        env = np.exp(-x * 2.6)
        return (0.9 * np.sin(2 * np.pi * 41 * x) + 0.35 * np.sin(2 * np.pi * 61.5 * x)) * env
    bus.add(t, 1.7, fn, vol, 0)

def mk_heartbeat(bus, t, vol=0.3):
    for dt, v in [(0, 1.0), (0.16, 0.62)]:
        def fn(x, v=v):
            f = 64 * np.exp(-x * 22) + 40
            ph = 2 * np.pi * np.cumsum(f) / SR
            return np.sin(ph) * np.exp(-x * 14) * v
        bus.add(t + dt, 0.3, fn, vol, 0)

def mk_riser(bus, t, dur=1.4, vol=0.14):
    n = int(dur * SR)
    u = np.arange(n) / n
    f0 = 300 * (1400 / 300) ** u
    ph = 2 * np.pi * np.cumsum(f0) / SR
    tone = np.sin(ph) * (u ** 1.6) * 0.5
    noise = rng.standard_normal(n).astype(np.float32)
    out = np.zeros(n); lp = 0.0
    cut = 0.015 + 0.30 * u ** 2
    for i in range(n):
        lp += cut[i] * (noise[i] - lp); out[i] = lp
    sig = (tone + out * 0.8) * np.minimum(1, (1 - u) * 12 + 0.05)
    bus_buf_add(bus, t, sig.astype(np.float32), vol)

def mk_sparkle(bus, t, vol=0.2):
    for i, f in enumerate([1568, 1318.5, 1046.5, 1568 * 1.5]):
        mk_chime(bus, t + i * 0.055, f, vol * (0.8 - i * 0.12), dur=0.9)

def mk_pad_swell(bus, t, vol=0.14, dur=2.2):
    for k, f in enumerate([440, 554.37, 659.25]):
        def fn(x, f=f):
            a = np.minimum(1, x / (dur * 0.4))
            r = np.minimum(1, np.maximum(0, (dur - x) / (dur * 0.5)))
            return np.sin(2 * np.pi * f * x * (1 + 0.0015 * np.sin(2 * np.pi * 4.5 * x))) * a * r
        bus.add(t, dur, fn, vol * 0.5, (k - 1) * 0.45)

# ---------------- 音效时间表（三版共用，与画面对齐） ----------------
STAR_T = [68.4, 69.9, 71.4, 72.9, 74.4, 75.9, 77.4]
STAR_F = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.7]   # 五声音阶上行

def build_sfx():
    bus = SfxBus()
    # 开场章节卡：轻纸点
    for tt in (0.25, 4.05, 6.05, 10.05): mk_tick(bus, tt, 0.10)
    mk_chime(bus, 11.0, 1046.5, 0.15, dur=1.4)          # INTERWEAVER 字标成形
    mk_chime(bus, 14.0, 783.99, 0.11, dur=1.0)          # VARIABLE：关联建立
    mk_tick(bus, 22.2, 0.08)                             # 「拖动它」
    # STEP 1-4：渐强的运镜 whoosh
    mk_whoosh(bus, 31.8, 0.55, 0.13, up=True)
    mk_whoosh(bus, 35.8, 0.55, 0.13, up=True)
    mk_whoosh(bus, 38.8, 0.60, 0.14, up=True)
    mk_whoosh(bus, 42.3, 0.70, 0.15, up=True)
    mk_chime(bus, 42.4, 659.25, 0.09, dur=0.9)           # THALES 成立
    mk_riser(bus, 48.0, 1.5, 0.13)                       # INVARIANT 蓄力
    # 54s 成就：冲击 + 产品成就音（全片第一个高潮点）
    mk_impact(bus, 54.0, 0.42)
    mk_ach_weave(bus, 54.06, 0.30)
    mk_whoosh(bus, 58.6, 0.7, 0.11, up=False)            # 「这一刻，被记录」
    # 64s 黑场：低鸣 + 两次心跳
    mk_boom(bus, 63.95, 0.5)
    mk_heartbeat(bus, 65.6, 0.26)
    mk_heartbeat(bus, 67.0, 0.18)
    # 68s 起星图：铺垫和弦 + 七星依次点亮（五声上行）
    mk_pad_swell(bus, 68.15, 0.13)
    for tt, f in zip(STAR_T, STAR_F):
        mk_chime(bus, tt, f, 0.20, dur=1.2)
    # 86.45s 全网绽放：冲击 + 星光
    mk_impact(bus, 86.45, 0.40)
    mk_sparkle(bus, 86.5, 0.20)
    # 94.5s 知识网页：翻页 whoosh + 统计滴答
    mk_whoosh(bus, 94.55, 0.5, 0.12, up=True)
    for tt in (95.0, 95.35, 95.7): mk_tick(bus, tt, 0.07)
    # 102s 落版：轻落地 + 成就音变奏收尾（C6 → G5）
    mk_impact(bus, 102.0, 0.26)
    mk_chime(bus, 102.1, 1046.5, 0.16, dur=1.5)
    mk_chime(bus, 102.7, 783.99, 0.11, dur=1.6)
    return bus.buf

# ---------------- 三版剪辑地图 ----------------
VERSIONS = {
    # V1 参考《Vibe知识大赏·开智小曲》：明亮跳脱电子。intro→热段A→黑场breakdown→重建段(93.5s +5dB 跃升压 86.4s 绽放)→热段B收尾
    "v1": dict(
        src="st-v1.wav", duck=0.22,
        segments=[
            (0.0, 13.6, 0.0, 2.0, 0.8),
            (12.8, 63.925, 16.6, 0.8, 0.25),
            (63.675, 67.25, 77.375, 0.25, 0.5),
            (66.75, 86.46, 73.85, 0.5, 0.12),
            (86.34, 104.0, 93.44, 0.12, 2.6),
        ]),
    # V2 参考《SLOW MOTION》：70BPM 顺滑流行/R&B。主歌→主歌延续→55.5s 分解段压成就余韵+黑场+星海→73.5s 回归→131.5s 终副歌(+10.6dB) 压绽放
    "v2": dict(
        src="st-v2.wav", duck=0.25,
        segments=[
            (0.0, 13.7, 0.0, 2.0, 1.0),
            (12.7, 58.45, 11.0, 1.0, 0.9),
            (57.55, 77.25, 55.05, 0.9, 0.5),
            (76.75, 86.46, 73.25, 0.5, 0.12),
            (86.34, 104.0, 131.44, 0.12, 2.6),
        ]),
    # V3 参考《aria_math》：梦幻氛围电子（C418 风）。0-22s 自然淡入压暗场开场→主体→138s 柔段压星海→90s 主体回归压绽放→161.5s 原曲自然衰减收尾
    "v3": dict(
        src="st-v3.wav", duck=0.12,
        segments=[
            (0.0, 26.6, 0.0, 3.0, 1.2),
            (25.4, 67.9, 25.4, 1.2, 0.8),
            (67.1, 86.375, 137.6, 0.8, 0.15),
            (86.225, 101.9, 89.925, 0.15, 0.6),
            (101.3, 104.0, 161.5, 0.6, 2.7),
        ]),
}

def main():
    sfx = build_sfx()
    for key, cfg in VERSIONS.items():
        src = load_wav(os.path.join(WORK, cfg["src"]))
        bed = build_bed(src, cfg["segments"], cfg["duck"])
        mix = bed * 0.9 + sfx
        peak = float(np.abs(mix).max())
        target = 10 ** (-4.0 / 20)     # 峰值归一化到 -4.0 dBFS
        g = min(1.0, target / peak) if peak > 0 else 1.0
        mix *= g
        out = os.path.join(WORK, f"mix-{key}.wav")
        write_wav(out, mix)
        # 混音体检：整体 RMS 与峰值 dB
        rms = 20 * np.log10(float(np.sqrt((mix ** 2).mean())) + 1e-9)
        print(f"{key}: peak={20*np.log10(np.abs(mix).max()):.1f}dB rms={rms:.1f}dB gain={20*np.log10(g):.1f}dB -> {out}")

if __name__ == "__main__":
    main()
