"""Derive per-car wheel placement (CAR_FIT in web/src/render.ts) from the source STLs.

Needs measure.json from measure.py (arch circle fits, fender widths, wheel radius/width).
Wheel z = middle of the wheel well: between the inner liner (outermost body skin inside
the arch circle) and the fender. `rest` comes from the sim (car origin height at rest).
"""
import gzip, json, struct, sys, numpy as np
REST = {'pivot': 16.96, 'slab': 17.04, 'blade': 18.55, 'arrow': 18.36, 'brick': 18.69}
def load(p):
    b = gzip.open(p).read() if p.endswith('.gz') else open(p, 'rb').read()
    n = struct.unpack('<I', b[80:84])[0]
    a = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n','<f4',3),('v','<f4',(3,3)),('a','<u2')]), count=n)
    return a['v'].reshape(-1, 3).astype(np.float64)
M = json.load(open('measure.json')); fit = {}
for n, rest in REST.items():
    v = load(f'{n}_body.stl.gz'); x, y, z = -v[:,1]/10, v[:,2]/10, -v[:,0]/10   # mm -> uu, game frame
    R = M[n]['wheel_radius']; lin = []; fen = []
    for k in ('front', 'back'):
        cx = M[n][k]['cx']; core = (np.hypot(x - cx, y - R) < R * 0.85) & (y > R * 0.6)
        lin.append(np.abs(z[core]).max()); fen.append(M[n][k]['fender'])
    fit[n] = dict(front=M[n]['front']['cx'], back=M[n]['back']['cx'],
                  wheelZ=round((max(lin) + min(fen)) / 2, 2), wheelRadius=R, rest=rest)
json.dump(fit, sys.stdout, indent=1)
