import math,random,wave,struct
import shutil
from pathlib import Path
random.seed(381)
RATE=24000
out=Path('public/assets/sfx')
def write(name,samples,peak):
 maximum=max(abs(v) for v in samples) or 1
 data=[max(-32767,min(32767,round(v/maximum*peak*32767))) for v in samples]
 with wave.open(str(out/(name+'.wav')),'wb') as w:
  w.setparams((1,2,RATE,len(data),'NONE','not compressed'))
  w.writeframes(struct.pack('<'+'h'*len(data),*data))
def bells(name,duration,hits,peak):
 samples=[]
 for i in range(round(RATE*duration)):
  t=i/RATE
  v=0
  for start,f,amp in hits:
   x=t-start
   if x>=0:
    env=(1-math.exp(-x*650))*math.exp(-x*18)
    v+=amp*env*(math.sin(2*math.pi*f*x)+.42*math.sin(2*math.pi*f*2.73*x)+.18*math.sin(2*math.pi*f*4.17*x))
  samples.append(v)
 write(name,samples,peak)
bells('coin-spend',.22,[(0,1900,.5),(.045,1420,.3)],.42)
# Two strikes on the same bell distinguish the shift warning from the coin chimes.
bells('shift-bell',.54,[(0,1060,.82),(.175,1060,1)],.78)
# A short, bright success chime: three clean rising notes, with no added bed.
samples=[]
duration=.62
notes=[(0,659.25,.52),(.105,783.99,.62),(.21,987.77,.78)]
for i in range(round(RATE*duration)):
 t=i/RATE
 v=0
 for start,f,amp in notes:
  x=t-start
  if x>=0:
   env=(1-math.exp(-x*240))*math.exp(-x*5.5)
   v+=amp*env*(math.sin(2*math.pi*f*x)+.19*math.sin(2*math.pi*f*2*x)+.055*math.sin(2*math.pi*f*3*x))
 samples.append(v)
write('coin-earn',samples,.56)
samples=[]
for i in range(round(RATE*.38)):
 t=i/RATE
 env=1-math.exp(-t*1400)
 # Inharmonic plate modes and a brief impact, like a light pot lid.
 v=env*sum(a*math.exp(-t*decay)*math.sin(2*math.pi*f*t) for f,a,decay in [(610,1,18),(1137,.65,23),(1783,.35,28),(2621,.2,36)])
 v+=random.uniform(-1,1)*.25*math.exp(-t*160)
 samples.append(v)
write('pot',samples,.66)
# A soft, rounded descending two-note "oh no" cue for an expired order.
# Keep it clearly negative without imitating a person or sounding like an alarm.
samples=[]
for i in range(round(RATE*.54)):
 t=i/RATE
 if t < .18:
  local=t/.18
  f=355-52*local
  env=math.sin(math.pi*local)**.75
  amount=.57
 else:
  local=(t-.18)/.36
  f=278-76*local
  env=math.sin(math.pi*local/2)**1.15 * math.exp(-local*.48)
  amount=.72
 phase=t*(355-52*(t/.18)/2) if t<.18 else .18*329+(t-.18)*(278-38*(local/2))
 fundamental=math.sin(2*math.pi*phase)
 tone=fundamental+.16*math.sin(4*math.pi*phase)
 noise=random.uniform(-1,1)*math.exp(-t*15)*.018
 samples.append((tone*env*amount)+noise)
write('customer-negative',samples,.42)
# User-approved audition choices override the two synthesized defaults.
# Keep this reproducible script from accidentally restoring the old sounds.
choices=Path('音效试听/audio')
for sample,name in [('A1','coin-earn'),('C2','customer-negative')]:
 source=choices/(sample+'.wav')
 if not source.is_file():raise FileNotFoundError('Missing approved sound: '+str(source))
 shutil.copyfile(source,out/(name+'.wav'))
for p in out.glob('*.wav'):
 with wave.open(str(p),'rb') as w:print(p.name,round(w.getnframes()/w.getframerate(),3),p.stat().st_size)
