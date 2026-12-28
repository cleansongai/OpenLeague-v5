"""Convert the car STLs (mm; body: Z up, nose -Y, origin on the ground under the centre;
wheel: origin at hub, axle along X, rim face +X) into game-ready GLBs in OpenLeague car space
(uu = cm; +x forward, +y up, +z right), simplified for the browser.

STL has no materials, so parts are found from the shape: faces joined at less than 25 degrees form a
smooth patch, and patches are sorted into paint / glass / trim / accent / metal by size, position and
direction. Lights are small panels added on the flat nose and tail. Each part is a named GLB mesh.
Usage: python3 convert.py <dir with *.stl or *.stl.gz> <out dir>"""
import sys, os, gzip, struct, numpy as np, trimesh, fast_simplification
from scipy.spatial import cKDTree
SRC, OUT = sys.argv[1], sys.argv[2]
def load(name):
    p = os.path.join(SRC, name)
    b = open(p, 'rb').read() if os.path.exists(p) else gzip.open(p + '.gz').read()
    n = struct.unpack('<I', b[80:84])[0]
    a = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n)
    m = trimesh.Trimesh(vertices=a['v'].reshape(-1, 3).astype(np.float64), faces=np.arange(n * 3).reshape(-1, 3), process=True)
    m.merge_vertices(); return m
def patches(m, deg=25):
    keep = m.face_adjacency_angles < np.radians(deg)
    return trimesh.graph.connected_component_labels(m.face_adjacency[keep], node_count=len(m.faces))
def simplify(m, target, agg):
    r = 1 - min(1, target / len(m.faces))
    v, f = fast_simplification.simplify(m.vertices.astype(np.float32), m.faces.astype(np.int32), target_reduction=r, agg=agg) if r > 0 else (m.vertices, m.faces)
    s = trimesh.Trimesh(vertices=v, faces=f, process=True); s.update_faces(s.nondegenerate_faces()); return s
def transfer(src, labels, dst):
    """Label simplified faces from the original surface: nearest original face with a similar normal."""
    pts, idx = trimesh.sample.sample_surface(src, 200000, seed=1)
    d, k = cKDTree(np.hstack([pts, src.face_normals[idx] * 40])).query(np.hstack([dst.triangles_center, dst.face_normals * 40]), k=5)
    lab = labels[idx][k]
    return np.array([np.bincount(row).argmax() for row in lab])
def body_labels(name, m):
    lab = patches(m); area = np.bincount(lab, weights=m.area_faces); out = np.zeros(len(m.faces), int)  # 0 paint
    ymin, ymax = m.bounds[0][1], m.bounds[1][1]
    big = np.argsort(-area)[:8]
    canopy = max(big, key=lambda k: m.triangles[lab == k][..., 2].max() - 1e6 * (m.triangles[lab == k][..., 2].min() < 270 or (m.triangles[lab == k][..., 1].min() < -500)
                 or np.count_nonzero(lab == k) < 5000))
    c, n = m.triangles_center, m.face_normals
    for k in range(lab.max() + 1):
        f = lab == k; t = m.triangles[f].reshape(-1, 3); lo, hi = t.min(0), t.max(0)
        nn = (n[f] * m.area_faces[f][:, None]).sum(0) / max(area[k], 1e-9)
        if k == canopy: out[f] = 1                                                    # cabin: glass (the shader paints the roof)
        elif hi[2] < 90: out[f] = 2                                                    # floor, splitter, diffuser
        elif abs(nn[2]) > .4 and nn[2] < 0 and hi[2] < 300 and lo[2] < 100: out[f] = 2 # wheel-arch liners
        elif abs(nn[0]) > .9 and 240 < abs(t[:, 0]).max() < 360 and hi[2] < 300: out[f] = 2
        elif lo[1] > ymax - 280 and lo[2] > m.bounds[1][2] * .74 and (hi[0] - lo[0]) > 500 and name in ('slab', 'arrow'): out[f] = 3 # wing
        elif lo[1] > ymax - 90 and hi[0] - lo[0] < 200 and hi[2] < 230: out[f] = 4                       # exhausts
        elif nn[1] < .2 and hi[1] < ymin + 90 and hi[2] < 170 and hi[0] - lo[0] < 420: out[f] = 2         # grille recess
    return out
def light_boxes(m):
    lab = patches(m); area = np.bincount(lab, weights=m.area_faces); res = {}
    for part, sgn in (('head', -1), ('tail', 1)):
        best = None
        for k in np.argsort(-area)[:20]:
            f = lab == k; nn = (m.face_normals[f] * m.area_faces[f][:, None]).sum(0) / area[k]
            if nn[1] * sgn > .97: best = m.triangles[f].reshape(-1, 3); break
        lo, hi = best.min(0), best.max(0); w = hi[0] * .30
        z = lo[2] + (hi[2] - lo[2]) * (.66 if sgn < 0 else .62); h = 26 if sgn < 0 else 22
        res[part] = trimesh.util.concatenate([trimesh.creation.box(extents=(w, 8, h), transform=trimesh.transformations.translation_matrix((s * (hi[0] * .76 - w * .12), best[0][1], z))) for s in (-1, 1)])
    return res
def corner_normals(m, deg=32):
    """Per-corner normals: area-weighted average of the faces around a vertex that turn less than `deg`.
    Area weighting stops the thin slivers in CAD meshes from showing as streaks."""
    fn, area, cosd = m.face_normals, m.area_faces, np.cos(np.radians(deg))
    around = [[] for _ in range(len(m.vertices))]
    for fi, f in enumerate(m.faces):
        for v in f: around[v].append(fi)
    out = np.zeros((len(m.faces), 3, 3))
    for fi, f in enumerate(m.faces):
        for k, v in enumerate(f):
            fs = np.array(around[v]); fs = fs[fn[fs] @ fn[fi] > cosd]
            n = (fn[fs] * area[fs][:, None]).sum(0) if len(fs) else fn[fi]
            out[fi, k] = n / (np.linalg.norm(n) or 1)
    return out
def smooth_export(parts, path, to_local):
    scene = trimesh.Scene()
    for name, m in parts.items():
        if len(m.faces) == 0: continue
        m = trimesh.Trimesh(vertices=to_local(m.vertices), faces=m.faces, process=False)
        v, n = m.triangles.reshape(-1, 3), corner_normals(m).reshape(-1, 3)
        # weld corners that share position and normal
        key = np.round(np.hstack([v * 200, n * 60])).astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        g = trimesh.Trimesh(vertices=v[first], faces=inv.reshape(-1, 3), vertex_normals=n[first], process=False)
        scene.add_geometry(g, geom_name=name, node_name=name)
    scene.export(path, include_normals=True)
    print(f'{path:44s} {os.path.getsize(path)/1024:5.0f} KB ', {k: len(v.faces) for k, v in parts.items()})
NAMES = ['paint', 'glass', 'trim', 'accent', 'metal']
body_local = lambda v: np.stack([-v[:, 1], v[:, 2], -v[:, 0]], 1) / 10.0   # nose -Y -> +x, Z up -> +y, right -> +z
wheel_local = lambda v: np.stack([v[:, 1], v[:, 2], v[:, 0]], 1) / 10.0    # axle X -> +z (rim face outward on the right)
for name in ['arrow', 'blade', 'brick', 'pivot', 'slab']:
    os.makedirs(os.path.join(OUT, name), exist_ok=True)
    m = load(f'{name}_body.stl'); lab = body_labels(name, m)
    s = simplify(m, 16000, 4); sl = transfer(m, lab, s)
    parts = {NAMES[i]: s.submesh([np.where(sl == i)[0]], append=True) for i in range(5) if (sl == i).any()}
    parts.update(light_boxes(m))
    smooth_export(parts, os.path.join(OUT, name, 'body.glb'), body_local)
    # The wheel stays one mesh; the renderer colours rim and tyre by distance from the axle
    smooth_export({'wheel': simplify(load(f'{name}_wheel.stl'), 9000, 5.5)}, os.path.join(OUT, name, 'wheel.glb'), wheel_local)
