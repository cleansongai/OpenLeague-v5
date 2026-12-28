import numpy as np, struct, json
def load(p):
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[80:84])[0]
    a = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n','<f4',3),('v','<f4',(3,3)),('a','<u2')]), count=n)
    return a['v'].reshape(-1, 3).astype(np.float64)
def fit_circle(x, y):
    A = np.c_[2*x, 2*y, np.ones_like(x)]; b = x**2 + y**2
    (cx, cy, c), *_ = np.linalg.lstsq(A, b, rcond=None)
    return cx, cy, np.sqrt(c + cx**2 + cy**2)
out = {}
for n in ['pivot', 'slab', 'blade', 'arrow', 'brick']:
    v = load(f'view/{n}_body.stl'); x, y, z = -v[:,1]/10, v[:,2]/10, -v[:,0]/10   # game frame, uu
    w = load(f'view/{n}_wheel.stl'); wr = np.hypot(w[:,1], w[:,2]).max()/10; ww = (w[:,0].max()-w[:,0].min())/10
    res = {'wheel_radius': round(wr, 2), 'wheel_width': round(ww, 2)}
    for key, sgn in [('front', 1), ('back', -1)]:
        sides = []
        for side in [1, -1]:
            # outer skin on this side
            zs = z * side; zmax = zs.max()
            m = (zs > zmax - 6) & (np.sign(x) == sgn) & (y < 40)
            xs, ys = x[m], y[m]
            bins = np.arange(xs.min(), xs.max(), 0.5)
            env = []
            for b0 in bins:
                s = (xs >= b0) & (xs < b0 + 0.5)
                if s.any(): env.append((b0 + 0.25, ys[s].min()))
            env = np.array(env)
            sill = np.percentile(env[:,1], 15)
            arch = env[env[:,1] > sill + 4]                 # the opening above the sill line
            # keep the largest contiguous run (the arch), then fit a circle to its edge
            gaps = np.where(np.diff(arch[:,0]) > 1.6)[0]
            runs = np.split(arch, gaps + 1); a = max(runs, key=len)
            cx, cy, r = fit_circle(a[:,0], a[:,1])
            # fender outer width at the arch (skin within the arch's x span, below the arch top)
            near = (np.abs(x - cx) < r) & (y < cy + r + 2) & (np.sign(z) == side)
            fender = np.abs(z[near]).max()
            # inner wall of the wheel well: lowest |z| of skin inside the arch circle, above the hub
            sides.append(dict(cx=cx, cy=cy, r=r, fender=fender, span=(a[0,0], a[-1,0]), top=a[:,1].max()))
        L, R = sides
        res[key] = {k: round(float((L[k] + R[k]) / 2), 2) for k in ['cx', 'cy', 'r', 'fender', 'top']}
        res[key]['lr_diff_x'] = round(float(abs(L['cx'] - R['cx'])), 2)
    res['body_min_y'] = round(float(y.min()), 2); res['halfwidth'] = round(float(np.abs(z).max()), 2)
    out[n] = res
    f, bk = res['front'], res['back']
    print(f"{n:6s} wheel R {wr:5.2f} w {ww:4.1f} | front arch x {f['cx']:6.2f} hub-y {f['cy']:5.2f} arch r {f['r']:5.2f} top {f['top']:5.2f} fender {f['fender']:5.2f} | back x {bk['cx']:6.2f} hub-y {bk['cy']:5.2f} r {bk['r']:5.2f} fender {bk['fender']:5.2f} | L/R x diff {f['lr_diff_x']}/{bk['lr_diff_x']}")
json.dump(out, open('measure.json', 'w'), indent=1)
