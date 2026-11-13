# -*- coding: utf-8 -*-
"""
共享音效合成库（A/B 两套共用）
- 零素材程序合成；成就音 = 产品 app/src/sfx.js 的 achWeave 三音（523.25/783.99/1046.5 Hz）
- timbre 变体：bright（清亮）/ warm（柔暖）/ pan（钢鼓），适配三版音乐性格
- remap：时间映射函数（画面重定时后，音效跟随画面）
"""
import numpy as np, wave, os

SR = 44100
DUR = 104.0
NS = int(DUR * SR)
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

class SfxBus:
    def __init__(self, ns=NS):
        self.buf = np.zeros((ns, 2), dtype=np.float32)
    def add(self, t, dur, fn, vol, pan=0.0):
        s0 = int(t * SR); s1 = min(len(self.buf), int((t + dur) * SR))
        if s1 <= s0: return
        tt = np.arange(s1 - s0) / SR
        v = fn(tt).astype(np.float32) * vol
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        self.buf[s0:s1, 0] += v * gl
        self.buf[s0:s1, 1] += v * gr
    def add_mono(self, t, mono, vol, pan=0.0):
        s0 = int(t * SR); n = len(mono)
        s1 = min(len(self.buf), s0 + n)
        v = mono[:s1 - s0] * vol
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        self.buf[s0:s1, 0] += v * gl
        self.buf[s0:s1, 1] += v * gr

# ---- 音色参数：partials = [(倍频, 幅度)...]，decay = 衰减率 ----
TIMBRE = {
    "bright": dict(partials=[(1, 1.0), (2.76, 0.16)], decay=3.2, lp=1.0),
    "warm":   dict(partials=[(1, 1.0), (2.0, 0.22), (3.0, 0.06)], decay=2.6, lp=0.8),
    "pan":    dict(partials=[(1, 1.0), (2.01, 0.34), (2.76, 0.18), (4.16, 0.07)], decay=2.2, lp=0.9),
}

def mk_tick(bus, t, vol=0.10):
    bus.add(t, 0.05, lambda x: np.sin(2 * np.pi * 1900 * x) * np.exp(-x * 120), vol, (rng.random() - 0.5) * 0.3)

def mk_chime(bus, t, f, vol=0.2, dur=1.1, pan=None, timbre="bright"):
    pan = (rng.random() - 0.5) * 0.6 if pan is None else pan
    tb = TIMBRE[timbre]
    def fn(x):
        env = np.exp(-x * tb["decay"]) * np.minimum(1, x / 0.006)
        s = sum(a * np.sin(2 * np.pi * f * m * x) for m, a in tb["partials"])
        return s * env
    bus.add(t, dur, fn, vol, pan)

def mk_pluck(bus, t, f, vol=0.2, dur=0.7, pan=0.0):
    def fn(x):
        env = np.exp(-x * 6.5) * np.minimum(1, x / 0.004)
        return (0.62 * np.sin(2 * np.pi * f * x) + 0.28 * np.sin(2 * np.pi * f * 2 * x) + 0.1 * np.sin(2 * np.pi * f * 3.01 * x)) * env
    bus.add(t, dur, fn, vol, pan)

def mk_ach_weave(bus, t, vol=0.3, timbre="bright"):
    for i, f in enumerate([523.25, 783.99, 1046.5]):
        mk_chime(bus, t + i * 0.09, f, vol * (1 - i * 0.12), dur=1.3, timbre=timbre)

def mk_whoosh(bus, t, dur=0.6, vol=0.15, up=True):
    n = int(dur * SR)
    noise = rng.standard_normal(n).astype(np.float32)
    u = np.arange(n) / n
    cut = (0.02 + 0.35 * u ** 2) if up else (0.37 - 0.35 * u ** 2)
    out = np.zeros(n, dtype=np.float32); lp = 0.0
    for i in range(n):
        lp += cut[i] * (noise[i] - lp)
        out[i] = lp
    env = np.sin(np.pi * np.minimum(1, u)) ** 1.2
    bus.add_mono(t, (out * env).astype(np.float32), vol)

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
    bus.add_mono(t, lp.astype(np.float32), vol * 0.55)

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
    bus.add_mono(t, sig.astype(np.float32), vol)

def mk_sparkle(bus, t, vol=0.2, timbre="bright"):
    for i, f in enumerate([1568, 1318.5, 1046.5, 1568 * 1.5]):
        mk_chime(bus, t + i * 0.055, f, vol * (0.8 - i * 0.12), dur=0.9, timbre=timbre)

def mk_pad_swell(bus, t, vol=0.14, dur=2.2, freqs=(440, 554.37, 659.25)):
    for k, f in enumerate(freqs):
        def fn(x, f=f):
            a = np.minimum(1, x / (dur * 0.4))
            r = np.minimum(1, np.maximum(0, (dur - x) / (dur * 0.5)))
            return np.sin(2 * np.pi * f * x * (1 + 0.0015 * np.sin(2 * np.pi * 4.5 * x))) * a * r
        bus.add(t, dur, fn, vol * 0.5, (k - 1) * 0.45)

# ---------------- 全片音效时间表 ----------------
STAR_T = [68.4, 69.9, 71.4, 72.9, 74.4, 75.9, 77.4]
STAR_F = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.7]

def build_sfx(remap=None, timbre="bright", ns=NS):
    """remap: film_t -> out_t 的分段线性映射（A 套画面重定时用）；None = 恒等；ns=输出总样本数"""
    R = remap or (lambda t: t)
    bus = SfxBus(ns)
    for tt in (0.25, 4.05, 6.05, 10.05): mk_tick(bus, R(tt), 0.10)
    mk_chime(bus, R(11.0), 1046.5, 0.15, dur=1.4, timbre=timbre)
    mk_chime(bus, R(14.0), 783.99, 0.11, dur=1.0, timbre=timbre)
    mk_tick(bus, R(22.2), 0.08)
    for i, tt in enumerate((31.8, 35.8, 38.8, 42.3)):
        mk_whoosh(bus, R(tt), 0.55 + i * 0.05, 0.13 + i * 0.007, up=True)
    mk_chime(bus, R(42.4), 659.25, 0.09, dur=0.9, timbre=timbre)
    mk_riser(bus, R(48.0), 1.5, 0.13)
    mk_impact(bus, R(54.0), 0.42)
    mk_ach_weave(bus, R(54.06), 0.30, timbre=timbre)
    mk_whoosh(bus, R(58.6), 0.7, 0.11, up=False)
    mk_boom(bus, R(63.95), 0.5)
    mk_heartbeat(bus, R(65.6), 0.26)
    mk_heartbeat(bus, R(67.0), 0.18)
    mk_pad_swell(bus, R(68.15), 0.13)
    for tt, f in zip(STAR_T, STAR_F):
        mk_chime(bus, R(tt), f, 0.20, dur=1.2, timbre=timbre)
    mk_impact(bus, R(86.45), 0.40)
    mk_sparkle(bus, R(86.5), 0.20, timbre=timbre)
    mk_whoosh(bus, R(94.55), 0.5, 0.12, up=True)
    for tt in (95.0, 95.35, 95.7): mk_tick(bus, R(tt), 0.07)
    mk_impact(bus, R(102.0), 0.26)
    mk_chime(bus, R(102.1), 1046.5, 0.16, dur=1.5, timbre=timbre)
    mk_chime(bus, R(102.7), 783.99, 0.11, dur=1.6, timbre=timbre)
    return bus.buf
