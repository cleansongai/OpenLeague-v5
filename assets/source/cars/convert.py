"""Convert the car STLs (mm; body: Z up, nose -Y, origin on the ground under the centre;
wheel: origin at hub, axle along X, rim face +X) into game-ready GLBs in OpenLeague car space
(uu = cm; +x forward, +y up, +z right), simplified for the browser."""
import sys, os, struct, numpy as np, trimesh, fast_simplification
SRC, OUT = sys.argv[1], sys.argv[2]
TARGET = {'body': 14000, 'wheel': 1800}
def load(p):
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[80:84])[0]
    a = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n)
    return a['v'].reshape(-1, 3).astype(np.float64)
for name in ['arrow', 'blade', 'brick', 'pivot', 'slab']:
    for part in ['body', 'wheel']:
        v = load(os.path.join(SRC, f'{name}_{part}.stl'))
        m = trimesh.Trimesh(vertices=v, faces=np.arange(len(v)).reshape(-1, 3), process=True)  # merges duplicate vertices
        m.merge_vertices()
        n0 = len(m.faces)
        ratio = 1 - min(1, TARGET[part] / n0)
        vs, fs = fast_simplification.simplify(m.vertices.astype(np.float32), m.faces.astype(np.int32), target_reduction=ratio, agg=6)
        x, y, z = vs[:, 0], vs[:, 1], vs[:, 2]
        if part == 'body':  local = np.stack([-y, z, -x], 1) / 10.0   # nose -Y -> +x, Z up -> +y, right -> +z
        else:               local = np.stack([y, z, x], 1) / 10.0     # axle X -> +z (rim face outward on the right)
        out = trimesh.Trimesh(vertices=local, faces=fs, process=True)
        out.fix_normals()
        # Smooth shading, but keep hard edges where faces meet at > 35 degrees
        out = out.smooth_shaded if hasattr(out, 'smooth_shaded') else out
        os.makedirs(os.path.join(OUT, name), exist_ok=True)
        path = os.path.join(OUT, name, f'{part}.glb')
        out.export(path)
        mn, mx = out.bounds
        print(f'{name:6s} {part:5s} {n0:6d} -> {len(out.faces):6d} tris  {os.path.getsize(path)/1024:6.0f} KB  bounds uu {mn.round(1)} .. {mx.round(1)}')
