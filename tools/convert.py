import rhino3dm, numpy as np, trimesh, fast_simplification, sys, json
m = rhino3dm.File3dm.Read(sys.argv[1])
centers = {'pawn':0,'rook':57,'knight':114,'bishop':171,'queen':228,'king':285}
# target face counts per part kind
def target(name, nf):
    if 'spine' in name: return 200
    if 'hub' in name: return 160
    if 'ring' in name or 'collar' in name: return 1800
    return min(nf, 3200)
scene = trimesh.Scene()
info = {}
for side in ['White']:
  for o in m.Objects:
    n = o.Attributes.Name
    if not n.startswith(side+'_') or 'magnet' in n: continue
    if any(k in n.split('_',2)[2] for k in ['ring','collar','hub','sphere','spine']): continue
    g = o.Geometry
    g.Faces.ConvertQuadsToTriangles()
    V = np.array([[v.X,v.Y,v.Z] for v in g.Vertices], dtype=np.float64)
    F = np.array([[g.Faces[i][0],g.Faces[i][1],g.Faces[i][2]] for i in range(len(g.Faces))], dtype=np.int64)
    piece = n.split('_')[1]
    part = n.split('_',2)[2]
    cy = 0 if side=='White' else 70
    V = V - np.array([centers[piece], cy, 0])
    mesh = trimesh.Trimesh(V, F, process=True)
    mesh.merge_vertices(digits_vertex=3)
    mesh.update_faces(mesh.nondegenerate_faces())
    t = target(part, len(mesh.faces))
    if len(mesh.faces) > t:
        Vs, Fs = fast_simplification.simplify(mesh.vertices.astype(np.float32), mesh.faces.astype(np.int32), target_reduction=1 - t/len(mesh.faces), agg=6)
        mesh = trimesh.Trimesh(Vs, Fs, process=True)
    # Z-up (Rhino) -> Y-up (three): (x,y,z)->(x,z,-y)
    mesh.vertices = mesh.vertices[:, [0,2,1]] * np.array([1,1,-1])
    node = f"{piece}__{part}"
    scene.add_geometry(mesh, node_name=node, geom_name=node)
    info[node] = len(mesh.faces)
import json as _j
out={}
for name,g in scene.geometry.items():
    out[name]={'p':[round(float(v),3) for v in g.vertices.flatten()],'i':[int(x) for x in g.faces.flatten()]}
_j.dump(out, open(sys.argv[2],'w'), separators=(',',':'))
print(json.dumps(info, indent=0)); print('total faces', sum(info.values()))
