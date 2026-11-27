#!/usr/bin/env python3
"""Generates the demo LOGOS (item photos are now real Commons photos, see seed-assets/CREDITS.md and scripts/fetch-demo-photos.py; do not regenerate them from here). Original: placeholder photos + logos for the demo seed (no external images, deterministic).
Real restaurants upload their own photos from the owner app. Output: apps/api/src/cli/seed-assets/*.jpg|png"""
import math, random, os
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'apps', 'api', 'src', 'cli', 'seed-assets')
W, H, S = 960, 720, 1

def bg(seed, warm=(46, 34, 26), cool=(20, 15, 12)):
    r = random.Random(seed); im = Image.new('RGB', (W*S, H*S))
    px = im.load()
    for y in range(0, H*S):
        t = y / (H*S)
        for x in range(0, W*S, 4):
            dx, dy = (x/(W*S)-.5), (y/(H*S)-.5)
            v = min(1, math.hypot(dx, dy) * 1.6)
            c = tuple(int(warm[i]*(1-v) + cool[i]*v) for i in range(3))
            for k in range(4):
                if x+k < W*S: px[x+k, y] = c
    # wooden-ish soft grain
    d = ImageDraw.Draw(im, 'RGBA')
    for _ in range(90):
        y = r.randint(0, H*S); d.line([(0, y), (W*S, y + r.randint(-20, 20))], fill=(255, 220, 170, r.randint(3, 8)), width=r.randint(2, 6))
    return im

def shadow(im, box, blur=26, alpha=140, off=(10, 16)):
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); d = ImageDraw.Draw(sh)
    x0, y0, x1, y1 = box; d.ellipse([x0+off[0], y0+off[1], x1+off[0], y1+off[1]], fill=(0, 0, 0, alpha))
    sh = sh.filter(ImageFilter.GaussianBlur(blur)); im.paste(sh, (0, 0), sh)

def plate(im, cx, cy, r, rim=(244, 240, 232), inner=(252, 250, 246)):
    shadow(im, (cx-r, cy-r, cx+r, cy+r)); d = ImageDraw.Draw(im, 'RGBA')
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=rim)
    d.ellipse([cx-r*.82, cy-r*.82, cx+r*.82, cy+r*.82], fill=inner, outline=(225, 220, 210, 255), width=3)
    return d

def blob(d, cx, cy, rx, ry, col, hi=True, outline=None):
    d.ellipse([cx-rx, cy-ry, cx+rx, cy+ry], fill=col, outline=outline)
    if hi: d.ellipse([cx-rx*.55, cy-ry*.75, cx+rx*.1, cy-ry*.25], fill=(255, 255, 255, 38))

def rounded(d, box, rad, col): d.rounded_rectangle(box, radius=rad, fill=col)

def rice(d, cx, cy, r, saffron=False, seed=1):
    rnd = random.Random(seed); base = (250, 244, 228) if not saffron else (246, 214, 120)
    blob(d, cx, cy, r, r*.78, base)
    for _ in range(220):
        a = rnd.random()*6.28; rr = r*math.sqrt(rnd.random())*.92
        x, y = cx+math.cos(a)*rr, cy+math.sin(a)*rr*.78; l = rnd.randint(10, 17)
        d.line([(x, y), (x+l*.8, y+l*.35)], fill=(255, 255, 250, 200) if not saffron else (255, 232, 160, 190), width=5)
    if saffron:
        for _ in range(26):
            a = rnd.random()*6.28; rr = r*rnd.random()*.7
            d.ellipse([cx+math.cos(a)*rr-6, cy+math.sin(a)*rr*.7-6, cx+math.cos(a)*rr+6, cy+math.sin(a)*rr*.7+6], fill=(214, 64, 28, 230))

def tomato(d, x, y, r=34): blob(d, x, y, r, r*.92, (206, 52, 40)); d.ellipse([x-8, y-r*.9, x+10, y-r*.6], fill=(70, 120, 50))
def lime(d, x, y, r=30):
    blob(d, x, y, r, r, (120, 170, 60), hi=False); d.ellipse([x-r*.82, y-r*.82, x+r*.82, y+r*.82], fill=(206, 224, 120))
    for a in range(0, 360, 45): d.line([(x, y), (x+math.cos(math.radians(a))*r*.8, y+math.sin(math.radians(a))*r*.8)], fill=(238, 244, 190), width=3)
def herb(d, x, y, n=10, seed=2):
    rnd = random.Random(seed)
    for _ in range(n):
        hx, hy = x+rnd.randint(-40, 40), y+rnd.randint(-30, 30); d.ellipse([hx, hy, hx+16, hy+10], fill=(74, 140, 60, 230))

def skewer(d, x0, y0, x1, y1, w=44, col=(150, 78, 38)):
    ang = math.atan2(y1-y0, x1-x0); L = math.hypot(x1-x0, y1-y0); nx, ny = -math.sin(ang)*w/2, math.cos(ang)*w/2
    d.polygon([(x0+nx, y0+ny), (x1+nx, y1+ny), (x1-nx, y1-ny), (x0-nx, y0-ny)], fill=col)
    d.line([(x0-20*math.cos(ang), y0-20*math.sin(ang)), (x1+40*math.cos(ang), y1+40*math.sin(ang))], fill=(190, 190, 195), width=6)
    for i in range(1, 6): t = i/6; d.line([(x0+(x1-x0)*t+nx*.8, y0+(y1-y0)*t+ny*.8), (x0+(x1-x0)*t-nx*.8, y0+(y1-y0)*t-ny*.8)], fill=(110, 52, 24), width=4)

def bowl(im, cx, cy, r, fill, rim=(250, 248, 242)):
    shadow(im, (cx-r, cy-r, cx+r, cy+r)); d = ImageDraw.Draw(im, 'RGBA')
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=rim); d.ellipse([cx-r*.86, cy-r*.86, cx+r*.86, cy+r*.86], fill=fill, outline=(225, 220, 212), width=3); return d

def cup(im, cx, cy, r, liquid=(88, 52, 30), art=None):
    shadow(im, (cx-r*1.3, cy-r*1.3, cx+r*1.3, cy+r*1.3)); d = ImageDraw.Draw(im, 'RGBA')
    d.ellipse([cx-r*1.3, cy-r*1.3, cx+r*1.3, cy+r*1.3], fill=(246, 242, 234), outline=(226, 220, 210), width=3)
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(252, 250, 246)); d.ellipse([cx+r*.9, cy-r*.35, cx+r*1.5, cy+r*.35], outline=(246, 242, 234), width=int(r*.18))
    d.ellipse([cx-r*.82, cy-r*.82, cx+r*.82, cy+r*.82], fill=liquid)
    if art == 'heart':
        d.ellipse([cx-r*.5, cy-r*.45, cx+r*.02, cy+r*.1], fill=(245, 225, 196)); d.ellipse([cx-r*.02, cy-r*.45, cx+r*.5, cy+r*.1], fill=(245, 225, 196))
        d.polygon([(cx-r*.5, cy-r*.12), (cx+r*.5, cy-r*.12), (cx, cy+r*.55)], fill=(245, 225, 196))
    if art == 'foam': d.ellipse([cx-r*.62, cy-r*.62, cx+r*.62, cy+r*.62], fill=(236, 214, 182)); d.ellipse([cx-r*.3, cy-r*.3, cx+r*.3, cy+r*.3], fill=(214, 186, 150))
    d.ellipse([cx-r*.8, cy-r*.82, cx-r*.2, cy-r*.4], fill=(255, 255, 255, 40))

def glass_top(im, cx, cy, r, liquid, lemon=False):
    shadow(im, (cx-r, cy-r, cx+r, cy+r)); d = ImageDraw.Draw(im, 'RGBA')
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(255, 255, 255, 70), outline=(255, 255, 255, 170), width=5)
    d.ellipse([cx-r*.88, cy-r*.88, cx+r*.88, cy+r*.88], fill=liquid)
    for a in range(0, 360, 36): d.ellipse([cx+math.cos(math.radians(a))*r*.4-9, cy+math.sin(math.radians(a))*r*.4-9, cx+math.cos(math.radians(a))*r*.4+9, cy+math.sin(math.radians(a))*r*.4+9], fill=(255, 255, 255, 60))
    if lemon: lime(d, cx+r*.15, cy-r*.1, r*.42)
    d.ellipse([cx-r*.7, cy-r*.8, cx-r*.1, cy-r*.35], fill=(255, 255, 255, 50))

def scene(name, seed, tint=None):
    im = bg(seed).convert('RGBA'); cx, cy = W*S//2, H*S//2 + 10
    d = None
    if name in ('koobideh', 'joojeh', 'zereshk', 'tahchin'):
        d = plate(im, cx, cy, 300*S//2*2 // 2 * 1 + 190*S//2)  # r
    return im

def make(name, fn, seed):
    im = bg(seed).convert('RGBA'); fn(im); im = im.convert('RGB').resize((W, H), Image.LANCZOS)
    im.save(os.path.join(OUT, name + '.jpg'), quality=84, optimize=True, progressive=True)

C = lambda: (W*S//2, H*S//2 + 8)

def koobideh(im):
    cx, cy = C(); d = plate(im, cx, cy, 330); rice(d, cx-110, cy+10, 160, True, 3)
    skewer(d, cx-20, cy-120, cx+250, cy-70); skewer(d, cx-10, cy-20, cx+260, cy+30); tomato(d, cx+170, cy+150, 42); lime(d, cx-210, cy-170, 34)
def joojeh(im):
    cx, cy = C(); d = plate(im, cx, cy, 330); rice(d, cx-120, cy+30, 150, True, 5)
    for i, (x, y) in enumerate([(70, -110), (170, -70), (110, 10), (230, 40), (130, 110)]): rounded(d, (cx+x-62, cy+y-38, cx+x+62, cy+y+38), 34, (222, 134, 42)); rounded(d, (cx+x-50, cy+y-30, cx+x+30, cy+y-6), 12, (240, 168, 76, 160))
    tomato(d, cx-40, cy-180, 38)
def zereshk(im):
    cx, cy = C(); d = plate(im, cx, cy, 330); rice(d, cx-70, cy+10, 170, True, 7)
    rz = random.Random(9)
    for _ in range(40): a = rz.random()*6.28; rr = rz.random()*150; d.ellipse([cx-70+math.cos(a)*rr-7, cy+math.sin(a)*rr*.7-7, cx-70+math.cos(a)*rr+7, cy+math.sin(a)*rr*.7+7], fill=(176, 28, 40, 240))
    rounded(d, (cx+80, cy-70, cx+270, cy+60), 60, (214, 120, 44)); rounded(d, (cx+100, cy-50, cx+210, cy-10), 20, (236, 160, 78, 170))
def stew(green):
    def f(im):
        cx, cy = C(); d = plate(im, cx, cy, 330); rice(d, cx-120, cy+20, 150, False, 9)
        d = bowl(im, cx+150, cy-10, 150, (58, 84, 36) if green else (120, 62, 28))
        rnd = random.Random(4)
        for _ in range(26): x, y = cx+150+rnd.randint(-100, 100), cy-10+rnd.randint(-90, 90); d.ellipse([x-18, y-14, x+18, y+14], fill=(142, 82, 46) if green else (206, 160, 60))
    return f
def tahchin(im):
    cx, cy = C(); d = plate(im, cx, cy, 330)
    rounded(d, (cx-190, cy-120, cx+190, cy+120), 26, (232, 170, 54)); rounded(d, (cx-170, cy-100, cx+170, cy-30), 18, (246, 204, 96)); rounded(d, (cx-170, cy-20, cx+170, cy+100), 18, (240, 196, 90))
    for i in range(7): rounded(d, (cx-150+i*46, cy-90, cx-120+i*46, cy+90), 14, (218, 150, 40, 120))
    herb(d, cx+130, cy-130, 9, 3)
def burger(im):
    cx, cy = C(); d = plate(im, cx, cy, 330, rim=(70, 56, 46), inner=(84, 68, 56))
    blob(d, cx, cy+84, 190, 54, (214, 150, 80)); blob(d, cx, cy+34, 200, 40, (120, 200, 60), hi=False); rounded(d, (cx-180, cy-10, cx+180, cy+56), 30, (92, 46, 26)); rounded(d, (cx-190, cy-34, cx+190, cy+2), 14, (248, 196, 56))
    blob(d, cx, cy-70, 196, 84, (222, 160, 84)); rnd = random.Random(2)
    for _ in range(18): x, y = cx+rnd.randint(-120, 120), cy-110+rnd.randint(-30, 30); d.ellipse([x-8, y-4, x+8, y+4], fill=(250, 236, 200))
def salad(im):
    cx, cy = C(); d = plate(im, cx, cy, 320); rnd = random.Random(8)
    for _ in range(90): a = rnd.random()*6.28; rr = 210*math.sqrt(rnd.random()); x, y = cx+math.cos(a)*rr, cy+math.sin(a)*rr; w = rnd.randint(18, 34); d.rounded_rectangle([x-w, y-w*.7, x+w, y+w*.7], radius=8, fill=rnd.choice([(236, 232, 214), (208, 62, 48), (90, 160, 66), (240, 240, 230)]))
    lime(d, cx+210, cy+160, 36)
def yogurt(im):
    cx, cy = C(); d = bowl(im, cx, cy, 300, (250, 248, 240)); herb(d, cx, cy, 16, 5)
    for i in range(6): a = i*1.05; d.ellipse([cx+math.cos(a)*110-20, cy+math.sin(a)*110-20, cx+math.cos(a)*110+20, cy+math.sin(a)*110+20], fill=(150, 196, 110))
def kashk(im):
    cx, cy = C(); d = bowl(im, cx, cy, 300, (78, 52, 40))
    for r, c in [(180, (96, 68, 52)), (120, (110, 78, 60))]: d.ellipse([cx-r, cy-r*.8, cx+r, cy+r*.8], fill=c)
    d.arc([cx-110, cy-80, cx+110, cy+80], 20, 330, fill=(248, 242, 226), width=14); herb(d, cx, cy-10, 8, 6)
    for i in range(10): d.ellipse([cx-150+i*30, cy+60, cx-136+i*30, cy+72], fill=(210, 150, 40))
def mirza(im):
    cx, cy = C(); d = bowl(im, cx, cy, 300, (96, 44, 24)); d.ellipse([cx-190, cy-150, cx+190, cy+150], fill=(120, 58, 32)); d.ellipse([cx-60, cy-60, cx+60, cy+60], fill=(240, 196, 70)); herb(d, cx+60, cy-120, 8, 2)
def soup(im):
    cx, cy = C(); d = bowl(im, cx, cy, 300, (206, 160, 98)); rnd = random.Random(3)
    for _ in range(50): a = rnd.random()*6.28; rr = 190*math.sqrt(rnd.random()); x, y = cx+math.cos(a)*rr, cy+math.sin(a)*rr; d.ellipse([x-12, y-9, x+12, y+9], fill=rnd.choice([(244, 232, 200), (140, 170, 80), (222, 190, 120)]))
def tea(im):
    cx, cy = C(); shadow(im, (cx-250, cy-250, cx+250, cy+250)); d = ImageDraw.Draw(im, 'RGBA')
    d.ellipse([cx-250, cy-250, cx+250, cy+250], fill=(240, 232, 218)); glass_top(im, cx, cy, 150, (176, 78, 24))
    d.ellipse([cx+170, cy+120, cx+250, cy+200], fill=(255, 255, 255, 230)); d.rounded_rectangle([cx+150, cy+150, cx+260, cy+180], radius=10, fill=(255, 255, 255, 220))
def espresso(im): cx, cy = C(); cup(im, cx, cy, 150, (52, 30, 18), 'foam')
def latte(im): cx, cy = C(); cup(im, cx, cy, 190, (176, 120, 78), 'heart')
def cappuccino(im): cx, cy = C(); cup(im, cx, cy, 190, (150, 100, 64), 'foam')
def herbal(im):
    cx, cy = C(); glass_top(im, cx, cy, 190, (232, 180, 70)); d = ImageDraw.Draw(im, 'RGBA'); lime(d, cx-30, cy-10, 70); rounded(d, (cx+120, cy-190, cx+150, cy+20), 12, (90, 150, 60))
def doogh(im): cx, cy = C(); glass_top(im, cx, cy, 200, (240, 236, 214)); d = ImageDraw.Draw(im, 'RGBA'); herb(d, cx, cy, 20, 4)
def soda(im): cx, cy = C(); glass_top(im, cx, cy, 190, (120, 50, 30))
def lemonade(im): cx, cy = C(); glass_top(im, cx, cy, 200, (236, 224, 120), lemon=True); d = ImageDraw.Draw(im, 'RGBA'); herb(d, cx-110, cy+90, 10, 8)
def water(im): cx, cy = C(); glass_top(im, cx, cy, 190, (190, 220, 235, 190))
def cake(im):
    cx, cy = C(); d = plate(im, cx, cy, 320); d.polygon([(cx-170, cy+90), (cx+170, cy+10), (cx+170, cy+130), (cx-170, cy+190)], fill=(52, 28, 20))
    d.polygon([(cx-170, cy+90), (cx+170, cy+10), (cx+130, cy-60), (cx-150, cy-10)], fill=(78, 42, 28)); d.polygon([(cx-150, cy-10), (cx+130, cy-60), (cx+160, cy-20), (cx-160, cy+50)], fill=(46, 24, 18))
    for i in range(5): d.ellipse([cx-100+i*50, cy-34-i*8, cx-70+i*50, cy-8-i*8], fill=(176, 30, 44))
def icecream(im):
    cx, cy = C(); d = bowl(im, cx, cy+30, 260, (250, 246, 238)); rnd = random.Random(1)
    for ox, oy, c in [(-70, -30, (246, 224, 160)), (70, -30, (250, 232, 196)), (0, -110, (238, 210, 140))]: blob(d, cx+ox, cy+oy, 100, 96, c)
    for _ in range(26): x, y = cx+rnd.randint(-110, 110), cy+rnd.randint(-190, 20); d.ellipse([x-7, y-5, x+7, y+5], fill=(112, 150, 70))
    d.ellipse([cx-8, cy-120, cx+8, cy-104], fill=(210, 64, 40))
def firni(im):
    cx, cy = C(); d = bowl(im, cx, cy, 290, (252, 248, 240)); d.ellipse([cx-150, cy-130, cx+150, cy+130], fill=(255, 252, 246))
    for a in range(0, 360, 60): x, y = cx+math.cos(math.radians(a))*60, cy+math.sin(math.radians(a))*60; d.ellipse([x-30, y-18, x+30, y+18], fill=(226, 120, 140, 230))
    rr = random.Random(5)
    for _ in range(18): px, py = cx+rr.randint(-110, 110), cy+rr.randint(-100, 100); d.ellipse([px-5, py-4, px+5, py+4], fill=(120, 160, 80))
def tiramisu(im):
    cx, cy = C(); d = plate(im, cx, cy, 320)
    layers = [(40, (250, 240, 214)), (96, (96, 58, 36)), (150, (250, 240, 214)), (206, (96, 58, 36)), (260, (60, 38, 26))]
    y0 = cy+110
    for h, c in layers[::-1]: pass
    ys = [cy+100, cy+54, cy+8, cy-38, cy-84]; cols = [(250, 240, 214), (110, 68, 42), (250, 240, 214), (110, 68, 42), (62, 40, 28)]
    for y, c in zip(ys, cols): rounded(d, (cx-170, y, cx+170, y+46), 10, c)
    herb(d, cx, cy-150, 4, 1)

ITEMS = dict(koobideh=koobideh, joojeh=joojeh, zereshk=zereshk, ghormeh=stew(True), gheymeh=stew(False), tahchin=tahchin, burger=burger, shirazi=salad,
  mast=yogurt, kashk=kashk, mirza=mirza, soup=soup, tea=tea, espresso=espresso, latte=latte, cappuccino=cappuccino, herbal=herbal, doogh=doogh,
  soda=soda, lemonade=lemonade, water=water, cake=cake, icecream=icecream, firni=firni, tiramisu=tiramisu)

def logo_narenj(path):
    S2 = 4; sz = 512*S2; im = Image.new('RGBA', (sz, sz), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    c = sz//2; d.ellipse([20*S2, 20*S2, sz-20*S2, sz-20*S2], outline=(212, 175, 105, 255), width=10*S2)
    d.ellipse([34*S2, 34*S2, sz-34*S2, sz-34*S2], outline=(212, 175, 105, 120), width=3*S2)
    r = 118*S2; d.ellipse([c-r, c-r+14*S2, c+r, c+r+14*S2], fill=(232, 120, 24, 255)); d.ellipse([c-r*.78, c-r*.74+14*S2, c-r*.1, c-r*.2+14*S2], fill=(255, 255, 255, 60))
    d.polygon([(c, c-r+10*S2), (c+84*S2, c-r-30*S2), (c+46*S2, c-r+36*S2)], fill=(92, 150, 60, 255)); d.line([(c, c-r+16*S2), (c+6*S2, c-r-24*S2)], fill=(70, 110, 46, 255), width=8*S2)
    for a in range(0, 360, 45): d.line([(c, c+14*S2), (c+math.cos(math.radians(a))*r*.62, c+14*S2+math.sin(math.radians(a))*r*.62)], fill=(255, 255, 255, 70), width=3*S2)
    im.resize((512, 512), Image.LANCZOS).save(path, optimize=True)

def logo_aram(path):
    S2 = 4; sz = 512*S2; im = Image.new('RGBA', (sz, sz), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = sz//2; col = (110, 70, 52, 255)
    d.rounded_rectangle([40*S2, 40*S2, sz-40*S2, sz-40*S2], radius=120*S2, outline=col, width=10*S2)
    d.rounded_rectangle([150*S2, 200*S2, 330*S2, 340*S2], radius=30*S2, fill=col); d.arc([300*S2, 220*S2, 400*S2, 310*S2], -90, 90, fill=col, width=18*S2)
    d.rounded_rectangle([120*S2, 350*S2, 360*S2, 372*S2], radius=11*S2, fill=col)
    for x in (200, 240, 280): d.arc([x*S2-18*S2, 110*S2, x*S2+18*S2, 190*S2], 200, 340, fill=(176, 128, 96, 255), width=8*S2)
    im.resize((512, 512), Image.LANCZOS).save(path, optimize=True)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for i, (k, fn) in enumerate(ITEMS.items()): make(k, fn, 100 + i)
    logo_narenj(os.path.join(OUT, 'logo-narenj.png')); logo_aram(os.path.join(OUT, 'logo-aram.png'))
    print(len(ITEMS), 'photos + 2 logos ->', os.path.abspath(OUT))
