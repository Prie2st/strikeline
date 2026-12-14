"""python pricing/tests/generate.py (requires mpmath)"""
from pathlib import Path
import mpmath as mp

mp.mp.dps = 70
q = 10**15
cdf = lambda x: int(q * mp.erfc(-x / mp.sqrt(2)) / 2)
with Path(__file__).with_name("reference.csv").open("w", newline="") as f:
    for i in range(-800, 801):
        print(i*q//100, cdf(mp.mpf(i)/100), sep=",", file=f)
    for s in (12350000000000, 147742000000000000, 4788679000000000000):
        for v in (5, 60, 125, 350):
            for t in (1, 120, 900, 3600, 14400, 86400):
                w = mp.mpf(v)/100 * mp.sqrt(mp.mpf(t)/31536000)
                for i in (-8000,-1000,-50,-5,-1,0,1,5,50,1000,8000):
                    k = s*(10000+i)//10000
                    print(s,k,v*q//100,t,cdf(mp.log(mp.mpf(s)/k)/w-w/2),sep=",",file=f)
