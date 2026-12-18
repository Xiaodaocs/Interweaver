# -*- coding: utf-8 -*-
"""
B 套三首原创编曲（旋律均为新创作；只取参考曲的速度/调式/鼓组语法/织体精华）
输出 _work/B-v{1,2,3}.wav（含音效层混音）→ 由 build_set_b.py 合成视频
"""
import numpy as np, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from synth_engine import (Track, mtof, kick, snare, clap, rim, hat, shaker, bass808, sub_pulse,
                          pluck_bass, ep_chord, pad, pandrum, pluck_lead, airy_lead, stab)
from sfx_lib import SR, DUR, write_wav, build_sfx

def finalize(tk, name, timbre, reverb_time, reverb_mix, hp=250.0, bed_db=-17.0):
    bed = tk.render(reverb_time, reverb_mix, hp)
    rms = float(np.sqrt((bed ** 2).mean()))
    bed *= (10 ** (bed_db / 20)) / max(rms, 1e-9)
    sfx = build_sfx(remap=None, timbre=timbre)
    mix = bed + sfx
    mix = np.tanh(mix * 1.25) / np.tanh(1.25)          # 软饱和胶合瞬态，保住整体响度
    peak = float(np.abs(mix).max()); target = 10 ** (-4.0 / 20)
    if peak > target: mix *= target / peak
    out = os.path.join(WORK, f"B-{name}.wav")
    write_wav(out, mix)
    print(f"B-{name}: rms={20*np.log10(np.sqrt((mix**2).mean())+1e-9):.1f}dB peak={20*np.log10(np.abs(mix).max()+1e-9):.1f}dB -> {out}")

WORK = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_work"))

# ======================================================================
# B1 · 开智 Vibe 风 — 112 BPM · F# 大调 · 明亮弹跳电子
# ======================================================================
def comp_v1():
    BPM = 112.0; T = 60 / BPM
    tk = Track()
    # 和弦：F#maj7 / D#m7 / Bmaj7 / C#7（I-vi-IV-V，清新上扬）
    CH = [[42, 54, 58, 61, 65], [39, 51, 54, 58, 61], [35, 47, 51, 54, 58], [37, 49, 53, 56, 60]]
    PENT = [66, 68, 70, 73, 75]          # F#4 G#4 A#4 C#5 D#5
    def B(b): return b * T               # 拍 → 秒（从段落起点）

    def groove(t0, bars, level, chord_seq):
        """level 0=只有arp 1=+kick/clap 2=+bass/hats 3=满配"""
        for bar in range(bars):
            ts = t0 + bar * 4 * T
            ch = chord_seq[bar % len(chord_seq)]
            if level >= 1:
                for b in range(4):
                    kick(tk, ts + b * T, 0.5 if b == 0 else 0.42)
                clap(tk, ts + 1 * T, 0.20); clap(tk, ts + 3 * T, 0.22)
            if level >= 2:
                pad(tk, ts, ch[1:], 4 * T, 0.07)          # 持续和声床（补体态）
                for b in range(4):                       # 反拍 bass（弹跳感）
                    pluck_bass(tk, ts + b * T + T / 2, ch[0] - 12, 0.26)
                    pluck_bass(tk, ts + b * T, ch[0] - 24, 0.20)
                for e in range(8):                       # 8 分 hat，反拍开镲
                    hat(tk, ts + e * T / 2, 0.05 + (0.03 if e % 2 else 0))
                hat(tk, ts + 1.5 * T, 0.09, open_=True); hat(tk, ts + 3.5 * T, 0.09, open_=True)
            if level >= 3:
                for e in range(16):
                    hat(tk, ts + e * T / 4, 0.028 + 0.02 * ((e % 4) == 2))
                stab(tk, ts + 1 * T, ch[1:], 0.10)
                stab(tk, ts + 2.5 * T, ch[1:], 0.09)
                stab(tk, ts + 3.5 * T, ch[1:], 0.10)

    def arp(t0, bars, pattern, vel=0.16, oct=0):
        for bar in range(bars):
            ts = t0 + bar * 4 * T
            for e in range(8):
                m = pattern[e % len(pattern)] + oct
                pluck_lead(tk, ts + e * T / 2, m, vel, 0.28, echo=T / 2)

    # 原创 hook（F# 大调五声：上-上-下-跳 的"开智"动机）
    HOOK = [(0, 77, .5), (.5, 80, .5), (1, 82, .5), (1.5, 80, .5), (2, 77, 1), (3, 73, .5), (3.5, 75, .5),
            (4, 77, 1.5), (5.5, 70, .5), (6, 73, 1), (7, 68, 1)]
    def hook(t0, vel=0.20, rep=1):
        for r in range(rep):
            for b, m, d in HOOK:
                pluck_lead(tk, t0 + r * 8 * T + b * T, m, vel, d * T + 0.18, echo=T)

    # ---- 结构 ----
    # 0-13 章节卡：稀疏琶音 + 软 kick（期待感）；11s 字标时垫入 pad
    arp(0, 2, PENT, 0.13)
    arp(2 * 4 * T, 2, PENT, 0.15)
    kick(tk, 8.0, 0.4); kick(tk, 10.0, 0.4); kick(tk, 12.0, 0.45)
    pad(tk, 10.6, CH[0][1:], 3.2, 0.10)
    # 14-25.7 演示 groove（level 2）
    groove(14.0, 5, 2, CH)
    arp(14.0, 5, PENT, 0.12)
    # 26-30 呼吸：去鼓，留 arp+pad
    arp(25.9, 2, PENT, 0.13)
    pad(tk, 25.9, CH[1][1:], 4.2, 0.10)
    # 31.8-47 STEP 四台阶：groove level 2，每台阶加一层
    groove(31.8, 6, 2, CH)
    for i, st in enumerate([31.8, 35.8, 38.8, 42.3]):
        pad(tk, st, CH[i][1:], 2.6, 0.08 + i * 0.015)     # 每步垫一层和声
        stab(tk, st, CH[i][1:], 0.13 + i * 0.02)
    arp(42.3, 2, [p + 12 for p in PENT], 0.13)            # STEP4 后琶音上八度
    # 48-53 蓄力：kick 加密 + snare 渐强滚动
    for b in range(int((53.0 - 48.0) / T)):
        kick(tk, 48.0 + b * T, 0.42)
        hat(tk, 48.0 + b * T, 0.06); hat(tk, 48.0 + b * T + T / 2, 0.045)
    for i in range(12):                                    # 53s 鼓花
        snare(tk, 53.0 + i * 0.045, 0.07 + i * 0.009)
    pad(tk, 48.0, CH[3][1:], 5.6, 0.12)
    # 54 成就：满配 + hook 首次陈述（impact/achWeave 由 SFX 层承担）
    groove(54.0, 2, 3, CH)
    hook(54.0, 0.20)
    # 58-63 余韵：薄化
    groove(58.6, 2, 1, CH)
    arp(58.6, 2, PENT, 0.11)
    # 64-67 黑场：全静默（仅 SFX 心跳/低鸣）
    # 68-77 星海：pad + 慢琶音（星音由 SFX 五声 chime 承担）
    pad(tk, 68.0, CH[0][1:], 8.0, 0.12)
    arp(69.0, 4, PENT, 0.10, oct=12)
    kick(tk, 74.0, 0.35); kick(tk, 76.0, 0.35)
    # 78-85 穿行：groove 回归渐强
    groove(78.0, 3, 2, CH)
    arp(78.0, 3, PENT, 0.14)
    pad(tk, 82.0, CH[2][1:], 4.4, 0.13)
    for i in range(8):                                     # 85.5 起鼓花入绽放
        snare(tk, 85.55 + i * 0.05, 0.07 + i * 0.011)
    # 86.45 绽放：满配 + hook 高八度重现
    groove(86.45, 3, 3, CH)
    hook(86.45, 0.22)
    arp(86.45, 3, [p + 12 for p in PENT], 0.12)
    # 94-99 陈述：hook 最后一次（原八度）
    groove(94.55, 2, 2, CH)
    hook(94.55, 0.18)
    # 102 落版：终止 stab + 主音长音
    stab(tk, 102.0, CH[0], 0.16, dur=0.5)
    pad(tk, 102.0, [54, 58, 61], 2.0, 0.12)
    finalize(tk, "v1", "bright", reverb_time=1.1, reverb_mix=0.26, bed_db=-15.5)

# ======================================================================
# B2 · SLOW MOTION 风 — 52 BPM 半速 · Ab 大调 · 顺滑 R&B
# ======================================================================
def comp_v2():
    BPM = 52.0; T = 60 / BPM                    # 1.154s/拍；bar=4.615s
    tk = Track()
    # Abmaj9 / Fm9 / Bbm7 / Eb9
    CH = [[32, 60, 63, 67, 70], [29, 57, 60, 63, 67], [34, 58, 61, 65, 68], [39, 55, 58, 62, 67]]
    def groove(t0, bars, level, chord_seq):
        for bar in range(bars):
            ts = t0 + bar * 4 * T
            ch = chord_seq[bar % len(chord_seq)]
            if level >= 1:                        # EP 和弦 + 三连带 shaker
                ep_chord(tk, ts, ch[1:], 3.6 * T, 0.15)
                for e in range(12):
                    shaker(tk, ts + e * T / 3, 0.05 + 0.02 * (e % 3 == 0))
            if level >= 2:                        # 半速鼓：kick 1 + 2and；rim 3
                kick(tk, ts, 0.5, deep=True)
                kick(tk, ts + 2.5 * T, 0.4, deep=True)
                rim(tk, ts + 3 * T, 0.20)
            if level >= 3:                        # 808 贝斯（带滑音）
                bass808(tk, ts, ch[0], 2.2 * T, 0.34)
                bass808(tk, ts + 2.5 * T, ch[0] - 5 if bar % 2 else ch[0], 1.4 * T, 0.30,
                        glide_from=ch[0] + 7 if bar % 2 else None)
    # 原创灵魂 lick（Ab 大调五声：68 70 72 75 77）
    LICK = [(0, 77, .66), (.66, 75, .33), (1, 72, 1.0), (2, 70, .66), (2.66, 68, 1.3)]
    def lead(t0, vel=0.16, rep=1):
        for r in range(rep):
            for b, m, d in LICK:
                airy_lead(tk, t0 + r * 4 * T + b * T, m, d * T, vel)

    # 0-13：EP + shaker + 黑胶空气感（pad 极低）
    groove(0, 3, 1, CH)
    pad(tk, 0.5, CH[0][1:], 12.5, 0.07, bright=0.4)
    # 14-25.7：level 3 全律动（慢而沉）
    groove(14.0, 3, 3, CH)
    # 26-30：去鼓留 EP
    groove(25.9, 1, 1, CH)
    # 31.8-47 STEP：groove + 每步加垫
    groove(31.8, 3, 3, CH)
    for i, st in enumerate([31.8, 35.8, 38.8, 42.3]):
        ep_chord(tk, st, CH[i][1:], 2.2, 0.13 + i * 0.015)
    # 48-53：蓄力（kick 减半速脉动 + pad 渐强）
    for b in range(4):
        kick(tk, 48.0 + b * T, 0.45, deep=True)
    pad(tk, 48.0, CH[3][1:], 5.5, 0.13, bright=0.5)
    # 54 成就：鼓全停 → 温暖和弦涌入（achWeave 由 SFX 承担）
    ep_chord(tk, 54.0, CH[0][1:] + [72], 3.4, 0.20)
    pad(tk, 54.0, CH[0][1:], 4.0, 0.15)
    # 58-63：律动轻回归
    groove(58.6, 1, 2, CH)
    ep_chord(tk, 58.6, CH[1][1:], 3.5 * T, 0.14)
    # 64-67 黑场静默
    # 68-77：稀疏 EP 单音 + 星 chime（SFX）
    ep_chord(tk, 68.15, CH[1][1:], 7.5, 0.12)
    kick(tk, 74.0, 0.3, deep=True); kick(tk, 76.5, 0.3, deep=True)
    # 78-85：808 与律动回归，渐强
    groove(78.0, 2, 3, CH)
    pad(tk, 80.0, CH[2][1:], 6.0, 0.12, bright=0.5)
    # 86.45 绽放：满配 + 灵魂 lead 陈述
    groove(86.45, 2, 3, CH)
    lead(86.45, 0.17)
    pad(tk, 86.45, CH[0][1:], 8.6, 0.14)
    # 94-99：lead 再现 + 律动
    groove(94.55, 1, 3, CH)
    lead(94.55, 0.15)
    # 102 落版：Abmaj9 长音 + 最后一下深 kick
    kick(tk, 102.0, 0.4, deep=True)
    ep_chord(tk, 102.0, CH[0][1:], 2.0, 0.16)
    finalize(tk, "v2", "warm", reverb_time=1.5, reverb_mix=0.32)

# ======================================================================
# B3 · Aria Math 风 — 84 BPM · G 小调 · C418 式梦幻氛围
# ======================================================================
def comp_v3():
    BPM = 84.0; T = 60 / BPM                    # 0.714s/拍
    tk = Track()
    # Gm(add9) / Ebmaj9 / Bb(add2) / Fsus
    CH = [[43, 55, 58, 62, 69], [39, 51, 55, 58, 63], [46, 58, 62, 65, 72], [41, 53, 58, 60, 65]]
    PENT = [67, 70, 72, 74, 77]                # G4 Bb4 C5 D5 F5
    def texture(t0, bars, level, chord_seq):
        for bar in range(bars):
            ts = t0 + bar * 4 * T
            ch = chord_seq[bar % len(chord_seq)]
            if level >= 1:                      # pan 鼓脉动 arp（签名织体）
                pat = [ch[1], ch[2], ch[3], ch[2], ch[1] + 12, ch[2], ch[3], ch[4]]
                for e in range(8):
                    pandrum(tk, ts + e * T / 2, pat[e % len(pat)], 0.14, 1.1)
                sub_pulse(tk, ts, ch[0] - 12, 3.4 * T, 0.26)
            if level >= 2:                      # 软闷 kick 四踩 + shaker
                for b in range(4):
                    kick(tk, ts + b * T, 0.36, deep=True)
                for e in range(8):
                    shaker(tk, ts + e * T / 2 + T / 4, 0.035)
            if level >= 3:                      # 长 pad + 高 16 分 arp
                pad(tk, ts, ch[1:], 4.2 * T, 0.11)
                for e in range(16):
                    if e % 2 == 0:
                        pandrum(tk, ts + e * T / 4, ch[1 + (e // 4) % 3] + 12, 0.08, 0.8)
    # 原创主题（G 小调五声，稀疏、漂浮——"星"动机：上行四音 + 长音留白）
    THEME = [(0, 74, 1.0), (1, 77, .75), (1.75, 79, .75), (2.5, 82, 2.2),
             (5, 79, 1.0), (6, 77, .75), (6.75, 74, 1.8)]
    def theme(t0, vel=0.20, rep=1):
        for r in range(rep):
            for b, m, d in THEME:
                pandrum(tk, t0 + r * 8 * T + b * T, m, vel, d * T + 0.9)

    # 0-13：pan 鼓单音脉冲 + 11s 深 pad 涌入（仿 Aria Math 的开场呼吸）
    for i, m in enumerate([67, 70, 72, 67, 74, 72, 70, 67]):
        pandrum(tk, 0.6 + i * 1.55, m, 0.15, 1.8)
    pad(tk, 10.6, CH[0][1:], 3.4, 0.10)
    # 14-25.7：level 2（脉动 + 软 kick）
    texture(14.0, 4, 2, CH)
    # 26-30：回到脉动本体
    texture(25.9, 2, 1, CH)
    # 31.8-47 STEP：texture + 每步 pad 换和弦
    texture(31.8, 5, 2, CH)
    for i, st in enumerate([31.8, 35.8, 38.8, 42.3]):
        pad(tk, st, CH[i][1:], 2.8, 0.09 + i * 0.02)
    # 48-53 蓄力：16 分 arp 渐密 + 高频空气
    texture(48.0, 2, 3, CH)
    for i in range(10):
        shaker(tk, 52.2 + i * 0.09, 0.03 + i * 0.008)
    # 54 成就：Gm(add9) 温暖绽放 + 主题碎片
    pad(tk, 54.0, CH[0][1:] + [67], 4.2, 0.16)
    theme(54.2, 0.16)
    texture(54.0, 2, 1, CH)
    # 58-63：薄化
    texture(58.6, 2, 1, CH)
    # 64-67 黑场静默
    # 68-77 星海：pad 长音 + 稀疏脉动（星 chime 由 SFX pan 音色承担）
    pad(tk, 68.0, CH[1][1:], 9.0, 0.13)
    texture(70.0, 3, 1, CH)
    # 78-85 穿行：kick 回归，织体渐满
    texture(78.0, 3, 2, CH)
    pad(tk, 81.0, CH[2][1:], 5.2, 0.12)
    # 86.45 绽放：满织体 + 主题完整陈述
    texture(86.45, 3, 3, CH)
    theme(86.45, 0.25)
    pad(tk, 86.45, CH[0][1:], 8.4, 0.16)
    pad(tk, 86.45, [m + 12 for m in CH[0][1:]], 8.4, 0.10)
    # 94-99 陈述：主题再现（柔）
    texture(94.55, 2, 2, CH)
    theme(94.55, 0.17)
    # 102 落版：主音 pan 长音 + pad 余韵（自然衰减到 104）
    pandrum(tk, 102.0, 67, 0.22, 2.2)
    pad(tk, 102.0, CH[0][1:], 2.0, 0.11)
    finalize(tk, "v3", "pan", reverb_time=2.0, reverb_mix=0.42, hp=180.0)

if __name__ == "__main__":
    which = sys.argv[1:] or ["v1", "v2", "v3"]
    for k in which:
        print(f"--- composing {k} ---")
        {"v1": comp_v1, "v2": comp_v2, "v3": comp_v3}[k]()
