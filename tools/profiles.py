import rhino3dm, numpy as np, trimesh, json, sys
m = rhino3dm.File3dm.Read(sys.argv[1])
centers = {'pawn':0,'rook':57,'knight':114,'bishop':171,'queen':228,'king':285}
REV = ['ring','collar','hub','sphere','spine']
out = {}
for o in m.Objects:
    n=o.Attributes.Name
    if not n.startswith('White_') or 'magnet' in n: continue
    piece=n.split('_')[1]; part=n.split('_',2)[2]
    if not any(k in part for k in REV): continue
    g=o.Geometry; g.Faces.ConvertQuadsToTriangles()
    V=np.array([[v.X,v.Y,v.Z] for v in g.Vertices]); V[:,0]-=centers[piece]
    F=np.array([[g.Faces[i][0],g.Faces[i][1],g.Faces[i][2]] for i in range(len(g.Faces))])
    mesh=trimesh.Trimesh(V,F,process=True); mesh.merge_vertices(digits_vertex=3)
    sec=mesh.section(plane_origin=[0,0,0], plane_normal=[0,1,0])
    best=None
    for ent in sec.entities:
        P=sec.vertices[ent.points]
        if P[:,0].max()>0 and (best is None or P[:,0].max()>best[:,0].max() or (P[:,0].mean()>0 and best[:,0].mean()<=0)): best=P
    # also a full-disk profile (section crosses axis): clip x>=0
    loops=[sec.vertices[e.points] for e in sec.entities]
    P=best
    if P[:,0].min() < -1e-3:   # loop spans axis: keep the longest cyclic run with x>=0, close on the axis
        if np.allclose(P[0],P[-1]): P=P[:-1]
        pos=P[:,0]>=-1e-6; n=len(P)
        start=[i for i in range(n) if pos[i] and not pos[i-1]][0]
        run=[]; i=start
        while pos[i % n] and len(run)<n: run.append(P[i % n]); i+=1
        P=np.array(run)
        P=np.vstack([[0,0,P[0,2]],P,[0,0,P[-1,2]]])
        # order bottom to top on the axis
        if P[0,2] > P[-1,2]: P=P[::-1]
    prof=[[round(float(p[0]),3), round(float(p[2]),3)] for p in P]
    # dedupe consecutive
    d=[prof[0]]+[q for a,q in zip(prof,prof[1:]) if q!=a]
    if d[0]==d[-1]: d=d[:-1]
    out[f"{piece}__{part}"]=d
    print(n, len(d), 'loops', len(loops), 'rmin', min(p[0] for p in d), file=sys.stderr)
json.dump(out, open(sys.argv[2],'w'))
