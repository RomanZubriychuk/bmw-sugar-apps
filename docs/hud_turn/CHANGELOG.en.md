# HUD Turn — changes

## 0.3.0 (2026-12-14)

- Exact angles from OpenStreetMap: the car's GPS on road tiles finds the junction the navigation points at and the street's real angle; a roundabout's real exits; the real streets for "3D street".
- Road tiles built monthly by GitHub Actions into the release `roads`; the car downloads the cells within 25 km (sha256).
- The arrow drawn by the GPU as a cluster-render mesh: the bend in the shader from uniforms, the chevrons by the renderer's animation; distance and text a picture under it. Back to the CPU by itself if the mesh is refused. Setting "Draw the arrow".
- The HUD's size from cluster-render (480×240 on F series), never squeezed.
- An "OSM map" row on the page; settings "Exact angles from the OSM map", "Download the road map".

## 0.2.0 (2026-12-14)

- Roundabouts: every exit up to yours on the ring, yours numbered big in a disc.
- Complex junctions, automatically: two close manoeuvres as one way with "then … in N m"; a fork with the branch not taken dimmed.
- Settings "Roundabouts and complex junctions" and "Two manoeuvres together if up to".
- New test cases.

## 0.1.0 (2026-12-13)

- First version: a perspective turn arrow on the HUD bending 15/25/35/45° and to the manoeuvre angle; 5 styles (neon band, chevrons, 3D arrow, 3D street, line); data from the BMW navigation route box (CarPlay / Android Auto included); test mode, bend chart, saving the navigation data. Not yet tested in the car.
