# Regenerates every visual of the Tend X pack. python3 compose.py
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
INK=(10,11,14); LEAF=(125,151,255); COBALT=(47,91,255); CREAM=(236,235,228); MUTE=(141,149,148); DEEP=(20,34,92)
F=lambda n,s: ImageFont.truetype(f"fonts/{n}.ttf", s)

def mark(d, cx, cy, s, tile=True):
    # same geometry as public/icon.svg (32-unit box): rounded cobalt square, white arc + stem + dot
    T=lambda x,y:(cx+(x-16)*s, cy+(y-16)*s); w=max(2,int(2.6*s))
    if tile: d.rounded_rectangle([T(0,0),T(32,32)], radius=7*s, fill=COBALT)
    pts=[]
    for i in range(41):
        t=i/40; x=(1-t)**3*6+3*(1-t)**2*t*10.5+3*(1-t)*t*t*21.5+t**3*26; y=(1-t)**3*19.5+3*(1-t)**2*t*9.5+3*(1-t)*t*t*9.5+t**3*19.5; pts.append(T(x,y))
    d.line(pts, fill="white", width=w, joint="curve")
    for p in (pts[0],pts[-1],T(16,26)): d.ellipse([p[0]-w/2,p[1]-w/2,p[0]+w/2,p[1]+w/2],fill="white")
    d.line([T(16,13.5),T(16,26)], fill="white", width=w)
    c=T(16,10.5); r=2.8*s; d.ellipse([c[0]-r,c[1]-r,c[0]+r,c[1]+r], fill="white")

def glow(W,H,pts):
    g=Image.new("RGB",(W,H),INK); d=ImageDraw.Draw(g)
    for (x,y,r,c) in pts: d.ellipse([x-r,y-r,x+r,y+r], fill=c)
    return g.filter(ImageFilter.GaussianBlur(min(W,H)//5))

FOOT="tend.qubit-web.workers.dev  ·  Uniswap v4 on Elysium"
def post(name, label, l1, l2, body, W=1600, H=900):
    im=glow(W,H,[(W*0.85,H*0.2,H*0.45,DEEP),(W*0.1,H*1.0,H*0.3,(16,22,48))]); d=ImageDraw.Draw(im)
    d.text((90,80), label, font=F("inter-sb",26), fill=LEAF)
    t=F("chakra600",116); tb=F("inter",34)
    hb=2*(t.getbbox("Ag")[3]+10)+(40+len(body)*48)
    y=120+(H-120-130-hb)//2
    for s,c in ((l1,CREAM),(l2,LEAF)): d.text((90,y),s,font=t,fill=c); y+=t.getbbox("Ag")[3]+10
    y+=40
    for b in body: d.text((92,y),b,font=tb,fill=(200,204,198)); y+=48
    d.line([(90,H-110),(W-90,H-110)], fill=(34,40,58), width=2)
    d.text((90,H-82), FOOT, font=F("inter",26), fill=MUTE)
    mark(d, W-200, 170, 3.4)
    im.save(f"img/{name}.png")

os.makedirs("img",exist_ok=True)
im=Image.new("RGB",(1024,1024),COBALT); d=ImageDraw.Draw(im); mark(d,512,512,21,tile=False); im.save("img/pfp.png")
im.resize((512,512),Image.LANCZOS).save("../public/logo.png")
im=glow(1500,500,[(1200,100,260,DEEP),(300,520,200,(16,22,48))]); d=ImageDraw.Draw(im)
f=F("chakra600",112); d.text((520,110),"Liquidity that",font=f,fill=CREAM); d.text((520,225),"tends itself.",font=f,fill=LEAF)
d.text((524,370),"Uniswap v4 ranges on Elysium, recentered and HYPE hedged.",font=F("inter",28),fill=MUTE)
im.save("img/x-banner.png")
im=glow(1500,600,[(1150,120,300,DEEP)]); d=ImageDraw.Draw(im)
d.text((90,130),"Liquidity that",font=F("chakra600",150),fill=CREAM); d.text((90,290),"tends itself.",font=F("chakra600",150),fill=LEAF)
d.text((96,480),"Uniswap v4 vaults on Elysium",font=F("inter",32),fill=MUTE); mark(d,1300,300,7); im.save("img/cover.png")
post("A1-range","THE PROBLEM","A tight range earns.","Until price leaves it.",["Out of range, a Uniswap v4 position earns nothing","and sits in the token that fell."])
post("A2-recenter","THE AGENT","Price walks out.","The range follows.",["Two reads out of range and the agent pulls the position,","collects the fees, and redeploys around the price."])
post("A3-hedge","THE HEDGE","Long HYPE by accident.","Short it on Hyperliquid.",["The HYPE in the range is shorted on the perp,","resized at every recenter."])
post("A4-hooks","WHAT WE FOUND","Some pools pay","their LPs nothing.",["Their hook keeps the whole swap fee.","Tend reads the fee of every pool and skips those."])
post("T2-tests","THE VAULT","Tested against","the real PoolManager.",["9 tests on a fork of Elysium's Uniswap v4 PoolManager.","Exit in kind, any time, even if the agent stops."])
post("T3-update","[UPDATE]","[x] recenters.","[y] in the vault.",["Every recenter is public on the site,","with the hedge it resized."])
im=glow(1600,900,[(800,450,380,DEEP)]); d=ImageDraw.Draw(im); mark(d,800,300,7)
f=F("chakra600",160); d.text(((1600-d.textlength("we are live",font=f))/2,470),"we are live",font=f,fill=CREAM)
f2=F("inter",32); t="the vault is open. the agent is tending."; d.text(((1600-d.textlength(t,font=f2))/2,690),t,font=f2,fill=MUTE); im.save("img/L1-live.png")
im=glow(1600,900,[(1250,200,380,DEEP)]); d=ImageDraw.Draw(im)
logo=Image.open("shots/dexs.png").convert("RGBA").resize((96,96),Image.LANCZOS); im.paste(logo,(90,120),logo)
d.text((206,132),"DEX Screener",font=F("inter-sb",56),fill=CREAM)
d.text((90,330),"dex paid.",font=F("chakra600",220),fill=CREAM); d.text((90,560),"$TEND is listed.",font=F("chakra600",110),fill=LEAF)
d.line([(90,790),(1510,790)],fill=(34,40,58),width=2); d.text((90,818),FOOT,font=F("inter",26),fill=MUTE)
mark(d,1330,560,7); im.save("img/L2-dexpaid.png")
print("ok")
