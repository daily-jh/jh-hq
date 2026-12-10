# V4.10 floor collision geometry

- Source: assets/plush-v34/2_floorplan_all_raw.webp and the three 856×330 raw floor crops, visually inspected. Coordinates are manually calibrated conservative rectangles, not pixel-perfect masks.
- 3F 14, 2F 16, 1F 19 rectangles: 24 wall/structure cores, 25 furniture cores. Movable chairs, plants and shadows are excluded. Front circulation is the existing **virtual** strip below the visible rooms, not an actual continuous hallway in the artwork. The lift transfer uses the existing virtual shaft waypoint. Do not infer real-world architectural measurements.
- Same-floor route segments are validated against walls with no endpoint exceptions. Furniture permits initial exit and final entry for existing seat/work anchors; original destinations are preserved. No route means stop rather than passing through a registered wall.
- Upper overview and lower role routes use the same canonical floor geometry; lower role traffic recovery also checks it, but plan recovery remains corridor-limited. Legacy 3D geometry is unchanged. Section view projects canonical points and is not independently calibrated.
- Debug: open the existing `?debug=1` mode, choose overall plan or floor-plan view. Red translucent rectangles are wall/structure cores; amber rectangles are furniture. Normal mode is unchanged.
- Before expanding footprints, compare the source crop and run `node --test tests/office-geometry-v410.test.js`. Live browser, real devices, art occlusion and all-actor traffic remain separate QA items.
