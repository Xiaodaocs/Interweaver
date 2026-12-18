# -*- coding: utf-8 -*-
"""
B 套：三首原创合成配乐（只吸取参考曲的风格/节奏/鼓组/精华，旋律均为新创作）
============================================================================
共用影片弧线：0-13 章节卡 · 14-25 变量演示 · 31.8-47 STEP 四台阶 · 48-53 蓄力 ·
54 成就点亮 · 58-63 余韵 · 64-67 黑场(静默+心跳) · 68.4-77.4 七星点亮 ·
78-85 穿行渐强 · 86.45 全网绽放 · 94-99 陈述 · 102 落版。
参考风格来源（仅参数层）：v1=F#大调/112BPM/明亮跳脱电子；v2=Ab/52BPM 半速 R&B；v3=Gm/84BPM C418 式氛围。
"""
import numpy as np, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfx_lib import SR, DUR, NS, write_wav, build_sfx

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.normpath(os.path.join(ROOT, "..", "_work"))
rng = np.random.default_rng(20261109)

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)

class Track:
    """单首作品的合成总线：notes 列表 → 渲染；含发送混响（FFT 卷积）与简单延迟。"""
    def __init__(self, dur=DUR):
        self.n = int(dur * SR)
        self.dry = np.zeros((self.n, 2), np.float32)
        self.send = np.zeros((self.n, 2), np.float32)

    def add(self, t, sig, vol=0.3, pan=0.0, send=0.2):
        s0 = int(t * SR); s1 = min(self.n, s0 + len(sig))
        if s1 <= s0: return
        v = sig[: s1 - s0] * vol
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        self.dry[s0:s1, 0] += v * gl; self.dry[s0:s1, 1] += v * gr
        if send > 0:
            self.send[s0:s1, 0] += v * send * gl; self.send[s0:s1, 1] += v * send * gr

    def render(self, reverb_time=1.2, reverb_mix=0.30, hp=250.0):
        out = self.dry.copy()
        L = int(reverb_time * SR)
        t = np.arange(L) / SR
        for ch in range(2):
            ir = rng.standard_normal(L).astype(np.float32) * np.exp(-t * 5.0 / reverb_time)
            # 带通整形
            F = np.fft.rfft(ir); fr = np.fft.rfftfreq(L, 1 / SR)
            F[fr < hp] *= 0.15; F[fr > 6200] *= 0.25
            ir = np.fft.irfft(F)
            wet = np.fft.irfft(np.fft.rfft(self.send[:, ch], self.n + L) * np.fft.rfft(ir, self.n + L), self.n + L)[: self.n]
            wet /= (np.abs(wet).max() + 1e-9)
            out[:, ch] += wet * reverb_mix * 0.35
        return out

# ---------------- 振荡/包络工具 ----------------
def env_exp(n, decay, attack=0.004):
    x = np.arange(n) / SR
    return (np.exp(-x * decay) * np.minimum(1, x / attack)).astype(np.float32)

def osc(f, n, kind="sine", detune=0.0):
    x = np.arange(n) / SR
    ph = 2 * np.pi * f * x
    if kind == "sine": return np.sin(ph)
    if kind == "tri":  return np.sin(ph) + 0.18 * np.sin(3 * ph) / 3 + 0.08 * np.sin(5 * ph) / 5
    if kind == "sqr":  return np.sin(ph) + 0.3 * np.sin(3 * ph) + 0.15 * np.sin(5 * ph)
    if kind == "saw":  return np.sin(ph) + 0.45 * np.sin(2 * ph) + 0.25 * np.sin(3 * ph) + 0.14 * np.sin(4 * ph)
    return np.sin(ph)

# ---------------- 鼓 ----------------
def kick(tk, t, vel=0.55, deep=False):
    n = int(0.28 * SR); x = np.arange(n) / SR
    f = (170 if not deep else 120) * np.exp(-x * 30) + (46 if not deep else 38)
    ph = 2 * np.pi * np.cumsum(f) / SR
    sig = np.sin(ph) * np.exp(-x * (11 if not deep else 7))
    click = np.sin(2 * np.pi * 900 * x) * np.exp(-x * 300) * 0.25
    tk.add(t, (sig + click).astype(np.float32), vel, 0, 0.03)

def snare(tk, t, vel=0.3):
    n = int(0.16 * SR); x = np.arange(n) / SR
    tone = np.sin(2 * np.pi * 185 * x) * np.exp(-x * 30)
    nz = rng.standard_normal(n).astype(np.float32)
    env = np.exp(-x * 38)
    hp = np.diff(np.concatenate([[0], nz])) * env
    tk.add(t, (tone * 0.5 + hp * 0.7).astype(np.float32), vel, 0.05, 0.15)

def clap(tk, t, vel=0.25):
    for i in range(3):
        n = int(0.06 * SR); x = np.arange(n) / SR
        nz = rng.standard_normal(n).astype(np.float32)
        bp = np.diff(np.concatenate([[0], nz])) * np.exp(-x * 45)
        tk.add(t + i * 0.011, bp, vel * (0.7 if i < 2 else 1.0), (i - 1) * 0.2, 0.2)

def rim(tk, t, vel=0.2):
    n = int(0.04 * SR); x = np.arange(n) / SR
    sig = (np.sin(2 * np.pi * 1720 * x) + 0.4 * np.sin(2 * np.pi * 2440 * x)) * np.exp(-x * 160)
    tk.add(t, sig.astype(np.float32), vel, 0.1, 0.1)

def hat(tk, t, vel=0.1, open_=False):
    n = int((0.32 if open_ else 0.045) * SR); x = np.arange(n) / SR
    nz = rng.standard_normal(n).astype(np.float32)
    hp2 = np.diff(np.diff(np.concatenate([[0, 0], nz])))
    sig = hp2 * np.exp(-x * (9 if open_ else 130))
    tk.add(t, sig.astype(np.float32), vel, (rng.random() - 0.5) * 0.5, 0.06)

def shaker(tk, t, vel=0.08):
    n = int(0.07 * SR); x = np.arange(n) / SR
    nz = rng.standard_normal(n).astype(np.float32)
    hp = np.diff(np.concatenate([[0], nz]))
    env = np.minimum(1, x / 0.02) * np.exp(-np.maximum(0, x - 0.02) * 60)
    tk.add(t, (hp * env).astype(np.float32), vel, (rng.random() - 0.5) * 0.6, 0.05)

# ----------------  Bass / 和声 / 旋律 ----------------
def bass808(tk, t, midi, dur, vel=0.4, glide_from=None):
    n = int(dur * SR); x = np.arange(n) / SR
    f0 = mtof(midi)
    if glide_from is not None:
        g0 = mtof(glide_from)
        f = f0 + (g0 - f0) * np.exp(-x * 14)
    else:
        f = np.full(n, f0)
    ph = 2 * np.pi * np.cumsum(f) / SR
    sig = np.sin(ph)
    sig = np.tanh(sig * 1.6) * 0.8
    a = np.minimum(1, x / 0.012); r = np.minimum(1, np.maximum(0, (dur - x) / 0.09))
    tk.add(t, (sig * a * r).astype(np.float32), vel, 0, 0.02)

def sub_pulse(tk, t, midi, dur, vel=0.3):
    n = int(dur * SR); x = np.arange(n) / SR
    sig = np.sin(2 * np.pi * mtof(midi) * x)
    a = np.minimum(1, x / 0.02); r = np.minimum(1, np.maximum(0, (dur - x) / (dur * 0.4)))
    tk.add(t, (sig * a * r).astype(np.float32), vel, 0, 0.05)

def pluck_bass(tk, t, midi, vel=0.3, dur=0.22):
    n = int(dur * SR); x = np.arange(n) / SR
    f = mtof(midi)
    sig = osc(f, n, "saw") * env_exp(n, 16) + np.sin(2 * np.pi * f * x) * env_exp(n, 10) * 0.4
    tk.add(t, sig.astype(np.float32), vel, 0, 0.05)

def ep_chord(tk, t, midis, dur, vel=0.16, pan_spread=0.4):
    """Rhodes 类电钢：基音+柔泛音+起音 tine 瞬态 + 轻颤音"""
    for k, m in enumerate(midis):
        f = mtof(m)
        n = int((dur + 0.8) * SR); x = np.arange(n) / SR
        vib = 1 + 0.003 * np.sin(2 * np.pi * 4.2 * x)
        body = np.sin(2 * np.pi * f * vib * x) + 0.35 * np.sin(2 * np.pi * f * 2 * vib * x)
        tine = np.sin(2 * np.pi * f * 3.98 * x) * np.exp(-x * 18) * 0.5
        a = np.minimum(1, x / 0.015); r = np.minimum(1, np.maximum(0, (dur + 0.8 - x) / 0.8))
        tk.add(t, ((body + tine) * a * r).astype(np.float32), vel * (0.9 if k == 0 else 0.62), (k - (len(midis) - 1) / 2) * pan_spread / max(1, len(midis) - 1), 0.22)

def pad(tk, t, midis, dur, vel=0.12, bright=1.0):
    for k, m in enumerate(midis):
        f = mtof(m)
        n = int((dur + 1.5) * SR); x = np.arange(n) / SR
        ph1 = rng.random() * 7; ph2 = rng.random() * 7
        w = (np.sin(2 * np.pi * f * (1 + 0.0018 * np.sin(2 * np.pi * 0.4 * x + ph1)) * x)
             + np.sin(2 * np.pi * f * 1.004 * x + ph2) * 0.7)
        if bright > 0.6:
            w += 0.25 * np.sin(2 * np.pi * f * 2 * x)
        a = np.minimum(1, x / (dur * 0.35 + 0.4)); r = np.minimum(1, np.maximum(0, (dur + 1.5 - x) / 1.5))
        tk.add(t, (w * a * r).astype(np.float32), vel * 0.55, (k - (len(midis) - 1) / 2) * 0.5, 0.4)

def pandrum(tk, t, midi, vel=0.25, dur=1.4, pan=None):
    f = mtof(midi)
    pan = (rng.random() - 0.5) * 0.7 if pan is None else pan
    n = int(dur * SR); x = np.arange(n) / SR
    env = np.exp(-x * 2.4) * np.minimum(1, x / 0.004)
    sig = (np.sin(2 * np.pi * f * x) + 0.34 * np.sin(2 * np.pi * f * 2.01 * x)
           + 0.18 * np.sin(2 * np.pi * f * 2.76 * x) + 0.07 * np.sin(2 * np.pi * f * 4.16 * x)) * env
    tk.add(t, sig.astype(np.float32), vel, pan, 0.5)

def pluck_lead(tk, t, midi, vel=0.22, dur=0.5, echo=0.0):
    f = mtof(midi)
    n = int(dur * SR); x = np.arange(n) / SR
    sig = osc(f, n, "sqr") * env_exp(n, 7) + 0.3 * np.sin(2 * np.pi * f * 2 * x) * env_exp(n, 10)
    sig = sig.astype(np.float32)
    tk.add(t, sig, vel, 0, 0.18)
    if echo > 0:  # 拍速回声
        tk.add(t + echo, sig * 0.4, vel * 0.5, 0.35, 0.2)
        tk.add(t + echo * 2, sig * 0.18, vel * 0.28, -0.35, 0.22)

def airy_lead(tk, t, midi, dur, vel=0.2, vib_rate=5.2, vib_depth=0.006):
    f = mtof(midi)
    n = int(dur * SR); x = np.arange(n) / SR
    vib = 1 + vib_depth * np.sin(2 * np.pi * vib_rate * x)
    ph = 2 * np.pi * f * np.cumsum(vib) / SR
    sig = np.sin(ph) + 0.22 * np.sin(2 * ph)
    a = np.minimum(1, x / 0.09); r = np.minimum(1, np.maximum(0, (dur - x) / 0.25))
    tk.add(t, (sig * a * r).astype(np.float32), vel, 0.1, 0.45)

def stab(tk, t, midis, vel=0.18, dur=0.18, bright=True):
    for k, m in enumerate(midis):
        f = mtof(m)
        n = int(dur * SR)
        sig = osc(f, n, "saw" if bright else "tri") * env_exp(n, 22, 0.003)
        tk.add(t, sig.astype(np.float32), vel * 0.6, (k - 1) * 0.3, 0.15)
