# Export the non-round piece parts at full Rhino resolution, with Rhino's own vertex normals.
import rhino3dm, numpy as np, json, sys
m = rhino3dm.File3dm.Read(sys.argv[1])
centers = {'pawn':0,'rook':57,'knight':114,'bishop':171,'queen':228,'king':285}
out = {}
for o in m.Objects:
    n = o.Attributes.Name
    if not n.startswith('White_') or 'magnet' in n: continue
    part = n.split('_',2)[2]
    if any(k in part for k in ['ring','collar','hub','sphere','spine']): continue
    piece = n.split('_')[1]
    g = o.Geometry; g.Faces.ConvertQuadsToTriangles()
    if len(g.Normals) != len(g.Vertices): g.Normals.ComputeNormals()
    V = np.array([[v.X,v.Y,v.Z] for v in g.Vertices]) - np.array([centers[piece],0,0])
    N = np.array([[v.X,v.Y,v.Z] for v in g.Normals])
    F = np.array([[g.Faces[i][0],g.Faces[i][1],g.Faces[i][2]] for i in range(len(g.Faces))])
    # Z-up -> Y-up: (x,y,z) -> (x,z,-y)
    V = V[:,[0,2,1]] * [1,1,-1]; N = N[:,[0,2,1]] * [1,1,-1]
    out[f"{piece}__{part}"] = {'p':[round(float(x),3) for x in V.flatten()], 'n':[round(float(x),3) for x in N.flatten()], 'i':[int(x) for x in F.flatten()]}
    print(piece, part, len(V), len(F), file=sys.stderr)
json.dump(out, open(sys.argv[2],'w'), separators=(',',':'))
